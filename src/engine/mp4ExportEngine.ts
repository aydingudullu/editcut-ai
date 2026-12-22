import {
  AspectRatio,
  CropFrame,
  ExportResolution,
  MediaAsset,
  ProjectState,
} from '../types/studio';
import { computeSpeedRampTime, renderStudioFrame } from './compositor';
import { mixTimelineAudioToStereoPcm } from './audioAnalysisEngine';
import { collectProjectFontFamilies, ensureFontsReady } from './fontLoader';
import { SeamFrameCache } from './clipSeams';
import { seekVideoAndWait, videoClipsByAssetAt, videoFrameReady } from './playbackSync';
import {
  AssetFastDecoder,
  canFastDecodeClip,
  computeExportFpsAndEta,
  type ExportEngineMode,
  type ExportTelemetry,
  type FastDecoderDiagnostics,
  type HardwareMode,
} from './fastDemuxDecoder';

export type { ExportEngineMode, ExportTelemetry, HardwareMode };

export interface NegotiatedVideoEncoderConfig {
  config: VideoEncoderConfig;
  mode: HardwareMode;
}

export function getExportPixelDimensions(
  aspectRatio: AspectRatio,
  resolution: ExportResolution,
  cropFrame: CropFrame
): { width: number; height: number } {
  // Base short-edge dimensions (even numbers required by H.264 WebCodecs!)
  const shortEdge = resolution === '4k' ? 2160 : resolution === '1080p' ? 1080 : 720;
  const makeEven = (n: number) => Math.max(2, Math.round(n / 2) * 2);

  if (aspectRatio === '9:16') {
    const w = resolution === '4k' ? 2160 : resolution === '1080p' ? 1080 : 720;
    const h = makeEven((w * 16) / 9);
    return { width: makeEven(w), height: h };
  }
  if (aspectRatio === '4:5') {
    const w = shortEdge;
    return { width: makeEven(w), height: makeEven((w * 5) / 4) };
  }
  if (aspectRatio === '1:1') {
    return { width: makeEven(shortEdge), height: makeEven(shortEdge) };
  }
  if (aspectRatio === 'free') {
    const baseW = Math.round((shortEdge * 16) / 9);
    return {
      width: makeEven(baseW * cropFrame.freeWidthRatio),
      height: makeEven(shortEdge * cropFrame.freeHeightRatio),
    };
  }
  // 16:9
  return { width: makeEven((shortEdge * 16) / 9), height: makeEven(shortEdge) };
}

export function getAvcCandidateCodecs(width: number, height: number): string[] {
  const maxDim = Math.max(width, height);
  const pixelArea = width * height;
  // 4K UHD / > 1080p: High → Main → Baseline Level 5.1 / 5.2
  if (maxDim > 2048 || pixelArea > 2_304_000) {
    return [
      'avc1.640033',
      'avc1.640034',
      'avc1.4d0033',
      'avc1.42e033',
      'avc1.420033',
    ];
  }
  // 1080p: High → Main → Baseline Level 4.0 / 4.1 / 4.2
  if (maxDim > 1280 || pixelArea > 1_000_000) {
    return [
      'avc1.640028',
      'avc1.640029',
      'avc1.64002a',
      'avc1.4d0028',
      'avc1.4d0029',
      'avc1.42e028',
      'avc1.420028',
    ];
  }
  // 720p and below: High → Main → Baseline Level 3.1 / 3.2
  return [
    'avc1.64001f',
    'avc1.640020',
    'avc1.4d001f',
    'avc1.4d0020',
    'avc1.42e01f',
    'avc1.42001f',
  ];
}

/**
 * Selects an H.264 AVC level compatible with the target pixel area & max dimension
 * so WebCodecs VideoEncoder.configure() succeeds cleanly on 720p, 1080p, and 4K UHD.
 */
export function selectAvcCodecForResolution(width: number, height: number): string {
  return getAvcCandidateCodecs(width, height)[0];
}

/**
 * Negotiates a supported H.264 VideoEncoderConfig + actual HardwareMode via
 * VideoEncoder.isConfigSupported, preferring GPU first:
 * prefer-hardware ('gpu') → no-preference ('unknown') → prefer-software ('cpu').
 */
export async function resolveSupportedVideoEncoderConfigWithMode(params: {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  preferredHardware?: HardwareAcceleration[];
}): Promise<NegotiatedVideoEncoderConfig> {
  const { width, height, fps, bitrate, preferredHardware } = params;
  const candidates = getAvcCandidateCodecs(width, height);
  const hwPrefs: HardwareAcceleration[] = preferredHardware ?? [
    'prefer-hardware',
    'no-preference',
    'prefer-software',
  ];
  const hasProbe =
    typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function';

  if (!hasProbe) {
    return {
      config: {
        codec: candidates[0],
        width,
        height,
        bitrate,
        framerate: fps,
        avc: { format: 'avc' },
      },
      mode: 'unknown',
    };
  }

  for (const hardwareAcceleration of hwPrefs) {
    for (const codec of candidates) {
      const cfg: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration,
        avc: { format: 'avc' },
      };
      try {
        const support = await VideoEncoder.isConfigSupported(cfg);
        if (support?.supported) {
          const effectiveHw = support.config?.hardwareAcceleration ?? hardwareAcceleration;
          const mode: HardwareMode =
            effectiveHw === 'prefer-software'
              ? 'cpu'
              : effectiveHw === 'prefer-hardware'
                ? 'gpu'
                : 'unknown';
          return {
            config: {
              ...cfg,
              ...(support.config ?? {}),
              hardwareAcceleration: effectiveHw,
              avc: { format: 'avc' },
            },
            mode,
          };
        }
      } catch {
        // try next candidate
      }
    }
  }

  throw new Error(
    `Bu tarayıcı H.264 MP4 kodlamayı (${width}×${height}, ${fps} fps) desteklemiyor. WebM formatını kullanabilirsiniz.`
  );
}

/**
 * Backwards-compatible wrapper returning only VideoEncoderConfig.
 */
export async function resolveSupportedVideoEncoderConfig(params: {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
}): Promise<VideoEncoderConfig> {
  const res = await resolveSupportedVideoEncoderConfigWithMode(params);
  return res.config;
}

/**
 * Negotiates a supported AAC AudioEncoderConfig via AudioEncoder.isConfigSupported.
 * Returns null if AAC encoding is unavailable in this browser.
 */
export async function resolveSupportedAudioEncoderConfig(
  sampleRate: number
): Promise<AudioEncoderConfig | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return null;
  }
  const hasProbe = typeof AudioEncoder.isConfigSupported === 'function';
  if (!hasProbe) {
    return {
      codec: 'mp4a.40.2',
      numberOfChannels: 2,
      sampleRate,
      bitrate: 192_000,
    };
  }

  for (const bitrate of [192_000, 128_000]) {
    const cfg: AudioEncoderConfig = {
      codec: 'mp4a.40.2',
      numberOfChannels: 2,
      sampleRate,
      bitrate,
    };
    try {
      const support = await AudioEncoder.isConfigSupported(cfg);
      if (support?.supported) {
        return {
          ...cfg,
          ...(support.config ?? {}),
        };
      }
    } catch {
      // try next bitrate
    }
  }

  return null;
}

/**
 * Picks the best supported WebM MIME type for MediaRecorder.
 */
export function selectSupportedWebmMimeType(
  isTypeSupported?: (mime: string) => boolean
): string {
  const check =
    isTypeSupported ??
    (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : () => false);
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    try {
      if (check(mime)) return mime;
    } catch {
      // ignore probe errors
    }
  }
  return 'video/webm';
}

export interface Mp4ExportResult {
  blob: Blob | null;
  telemetry: ExportTelemetry;
  decoderDiagnostics: FastDecoderDiagnostics[];
}

const MAX_VIDEO_ENCODE_QUEUE = 8;

export async function exportVideoWithWebCodecsMp4(params: {
  project: ProjectState;
  assets: Map<string, MediaAsset>;
  mediaElements: Map<string, HTMLVideoElement | HTMLImageElement>;
  startSec: number;
  endSec: number;
  resolution: ExportResolution;
  onProgress: (pct: number, stage: string, telemetry?: ExportTelemetry) => void;
  signal?: AbortSignal;
  writableStream?: FileSystemWritableFileStream | null;
  /** Allows forcing the legacy <video> seek path (used for testing/benchmarking or emergency override). */
  forceLegacySeek?: boolean;
}): Promise<Blob | null> {
  const {
    project,
    assets,
    mediaElements,
    startSec,
    endSec,
    resolution,
    onProgress,
    signal,
    writableStream,
    forceLegacySeek = false,
  } = params;

  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('Bu tarayıcıda WebCodecs MP4 kodlayıcı bulunmuyor. WebM formatını kullanabilirsiniz.');
  }

  const checkAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Export cancelled by user.', 'AbortError');
    }
  };

  checkAborted();

  onProgress(0.02, 'Fontlar yükleniyor...');
  await ensureFontsReady(collectProjectFontFamilies(project));
  checkAborted();

  const { width, height } = getExportPixelDimensions(
    project.aspectRatio,
    resolution,
    project.cropFrame
  );
  const fps = project.fps;
  const duration = Math.max(0.5, endSec - startSec);
  const totalFrames = Math.ceil(duration * fps);
  const bitrate =
    resolution === '4k' ? 16_000_000 : resolution === '1080p' ? 8_000_000 : 4_000_000;

  onProgress(0.03, 'H.264 / AAC kodlayıcı uyumluluğu kontrol ediliyor...');
  let negotiatedEncoder = await resolveSupportedVideoEncoderConfigWithMode({
    width,
    height,
    fps,
    bitrate,
  });
  let encoderMode: HardwareMode = negotiatedEncoder.mode;
  let decoderMode: HardwareMode = 'unknown';
  let fallbackReason: string | undefined;
  checkAborted();

  onProgress(0.05, 'Ses ve bip kanalları miksleniyor...');
  const { left, right, sampleRate } = await mixTimelineAudioToStereoPcm({
    startSec,
    endSec,
    sampleRate: 48000,
    tracks: project.tracks,
    clips: project.clips,
    assets,
    captions: project.captions,
    captionStyle: project.captionStyle,
    targetLufs: project.targetLufs,
  });

  checkAborted();

  let hasAudioSignal = false;
  for (let i = 0; i < left.length; i += 64) {
    if (Math.abs(left[i]) > 1e-5 || Math.abs(right[i]) > 1e-5) {
      hasAudioSignal = true;
      break;
    }
  }

  const audioEncoderConfig = await resolveSupportedAudioEncoderConfig(sampleRate);
  if (hasAudioSignal && !audioEncoderConfig) {
    throw new Error(
      'Bu tarayıcı MP4 (AAC) ses kodlamayı desteklemiyor. Sesli video dışa aktarmak için WebM formatını kullanabilirsiniz.'
    );
  }

  const canEncodeAudio = Boolean(audioEncoderConfig) && left.length > 0;

  // mp4-muxer is only needed while exporting, so it is loaded on demand.
  const { Muxer, ArrayBufferTarget, StreamTarget } = await import('mp4-muxer');

  const isStreamingToDisk = Boolean(writableStream);
  const arrayTarget = isStreamingToDisk ? null : new ArrayBufferTarget();
  let streamError: Error | null = null;
  let streamWriteChain = Promise.resolve();
  const streamTarget = isStreamingToDisk
    ? new StreamTarget({
        onData: (data, position) => {
          if (!writableStream || streamError) return;
          // Copy chunk because mp4-muxer may reuse internal buffers
          const copy = new Uint8Array(data.byteLength);
          copy.set(data);
          streamWriteChain = streamWriteChain
            .then(() => writableStream.write({ type: 'write', position, data: copy }))
            .catch((e) => {
              if (!streamError) {
                streamError = e instanceof Error ? e : new Error(String(e));
              }
            });
        },
        chunked: true,
        chunkSize: 1024 * 1024 * 4, // 4 MB chunks keep RAM flat even on 4K exports
      })
    : null;

  const muxer = new Muxer({
    target: (streamTarget ?? arrayTarget)!,
    video: {
      codec: 'avc',
      width,
      height,
    },
    audio: canEncodeAudio
      ? {
          codec: 'aac',
          numberOfChannels: 2,
          sampleRate,
        }
      : undefined,
    fastStart: isStreamingToDisk ? false : 'in-memory',
  });

  let videoEncoderError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      videoEncoderError = e instanceof Error ? e : new Error(String(e));
      console.error('VideoEncoder error:', e);
    },
  });

  try {
    videoEncoder.configure(negotiatedEncoder.config);
  } catch (cfgErr) {
    // Immediate GPU -> CPU fallback if hardware configure throws synchronously
    if (encoderMode !== 'cpu') {
      negotiatedEncoder = await resolveSupportedVideoEncoderConfigWithMode({
        width,
        height,
        fps,
        bitrate,
        preferredHardware: ['prefer-software', 'no-preference'],
      });
      encoderMode = negotiatedEncoder.mode === 'unknown' ? 'cpu' : negotiatedEncoder.mode;
      fallbackReason =
        cfgErr instanceof Error
          ? `GPU kodlayıcı CPU yedeğine geçti: ${cfgErr.message}`
          : 'GPU kodlayıcı başlatılamadı, CPU moduna geçildi.';
      videoEncoder.configure(negotiatedEncoder.config);
    } else {
      throw cfgErr;
    }
  }

  let audioEncoder: AudioEncoder | null = null;
  let audioEncoderError: Error | null = null;
  const fastDecoders = new Map<string, AssetFastDecoder>();
  const failedFastAssets = new Set<string>();
  const seamFrames = new SeamFrameCache(Math.max(width, height), 8);
  let usedFastPath = false;
  let usedLegacyPath = false;

  const disposeFastDecoders = async () => {
    seamFrames.dispose();
    const entries = [...fastDecoders.values()];
    fastDecoders.clear();
    await Promise.all(entries.map((d) => d.dispose().catch(() => {})));
  };

  try {
    // Encode Audio Track via WebCodecs AudioEncoder (AAC)
    if (canEncodeAudio && audioEncoderConfig) {
      onProgress(0.1, 'AAC ses ve 1 kHz bip kodlanıyor...', {
        engine: forceLegacySeek ? 'legacy_video_seek' : 'mediabunny_webcodecs',
        decoderMode,
        encoderMode,
        currentFrame: 0,
        totalFrames,
        fps: 0,
        etaSec: null,
        fallbackReason,
      });
      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (e) => {
          audioEncoderError = e instanceof Error ? e : new Error(String(e));
          console.error('AudioEncoder error:', e);
        },
      });

      audioEncoder.configure(audioEncoderConfig);

      const chunkSamples = 4096;
      for (let offset = 0; offset < left.length; offset += chunkSamples) {
        checkAborted();
        if (audioEncoderError) throw audioEncoderError;
        if (streamError) throw streamError;
        const len = Math.min(chunkSamples, left.length - offset);
        // Planar Float32 buffer: [L0..Ln, R0..Rn]
        const planar = new Float32Array(len * 2);
        planar.set(left.subarray(offset, offset + len), 0);
        planar.set(right.subarray(offset, offset + len), len);

        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: len,
          numberOfChannels: 2,
          timestamp: Math.round((offset / sampleRate) * 1_000_000),
          data: planar,
        });

        try {
          while (audioEncoder.encodeQueueSize > 32) {
            checkAborted();
            if (audioEncoderError) throw audioEncoderError;
            await new Promise((r) => setTimeout(r, 4));
          }
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }
      }
      await audioEncoder.flush();
      if (audioEncoderError) throw audioEncoderError;
      audioEncoder.close();
      audioEncoder = null;
    }

    // Deterministic frame-by-frame offscreen Canvas render
    const offCanvas = document.createElement('canvas');
    offCanvas.width = width;
    offCanvas.height = height;
    const ctx = offCanvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    const customLutMap = new Map(project.customLuts.map((l) => [l.id, l]));
    const frameOverrides = new Map<string, VideoFrame | HTMLCanvasElement | OffscreenCanvas>();

    const renderStartMs = performance.now();
    let lastEmitMs = 0;
    let smoothedFps = 0;

    const resolveEngineMode = (): ExportEngineMode => {
      if (usedFastPath && usedLegacyPath) return 'hybrid';
      if (usedFastPath) return 'mediabunny_webcodecs';
      return 'legacy_video_seek';
    };

    const emitTelemetry = (framesDone: number, force = false) => {
      const now = performance.now();
      if (!force && framesDone < totalFrames && now - lastEmitMs < 120) return;
      lastEmitMs = now;
      const elapsedSec = (now - renderStartMs) / 1000;
      const stats = computeExportFpsAndEta({
        framesDone,
        totalFrames,
        elapsedSec,
        prevFps: smoothedFps,
      });
      smoothedFps = stats.fps;
      const modeTag = isStreamingToDisk ? ' · Diske Akış' : '';
      const pct = 0.12 + (framesDone / Math.max(1, totalFrames)) * 0.85;
      onProgress(
        pct,
        `Kare ${framesDone} / ${totalFrames} (${width}×${height}${modeTag})`,
        {
          engine: resolveEngineMode(),
          decoderMode,
          encoderMode,
          currentFrame: framesDone,
          totalFrames,
          fps: stats.fps,
          etaSec: stats.etaSec,
          fallbackReason,
        }
      );
    };

    for (let f = 0; f < totalFrames; f++) {
      checkAborted();
      if (videoEncoderError) throw videoEncoderError;
      if (streamError) throw streamError;

      const tSec = startSec + f / fps;
      frameOverrides.clear();

      for (const [assetId, clip] of videoClipsByAssetAt(project.clips, tSec)) {
        const local = tSec - clip.startTime;
        const targetSrc =
          clip.frozenAt != null
            ? clip.frozenAt
            : clip.reversed
              ? Math.max(0, clip.sourceOffset + (clip.duration - local) * clip.speed)
              : clip.sourceOffset + computeSpeedRampTime(local, clip.duration, clip.speed, clip.speedRamp);

        const asset = assets.get(assetId);
        const eligibility = forceLegacySeek
          ? { ok: false, reason: 'Klasik mod seçildi' }
          : canFastDecodeClip(clip, asset);

        let gotFastFrame = false;
        if (eligibility.ok && asset?.file && !failedFastAssets.has(assetId)) {
          let decoder = fastDecoders.get(assetId);
          if (!decoder) {
            decoder = new AssetFastDecoder(assetId, asset.file);
            fastDecoders.set(assetId, decoder);
          }
          try {
            const decodedFrame = await decoder.getFrame(targetSrc, clip.id, signal);
            if (decodedFrame) {
              frameOverrides.set(assetId, decodedFrame);
              gotFastFrame = true;
              usedFastPath = true;
              decoderMode = decoder.mode;
            }
          } catch (decodeErr) {
            if ((decodeErr as { name?: string })?.name === 'AbortError') {
              throw decodeErr;
            }
            failedFastAssets.add(assetId);
            fallbackReason =
              decodeErr instanceof Error
                ? `Klasik <video> yedeğine geçildi: ${decodeErr.message}`
                : 'Hızlı çözücü başarısız oldu, klasik <video> yedeğine geçildi.';
            fastDecoders.delete(assetId);
            await decoder.dispose().catch(() => {});
          }
        } else if (!eligibility.ok && eligibility.reason && !fallbackReason) {
          fallbackReason = eligibility.reason;
        }

        if (!gotFastFrame) {
          usedLegacyPath = true;
          const vid = mediaElements.get(assetId);
          if (vid instanceof HTMLVideoElement) {
            if (vid.seeking || Math.abs(vid.currentTime - targetSrc) > 0.4 / fps || !videoFrameReady(vid)) {
              await seekVideoAndWait(vid, targetSrc);
            }
          }
        }
      }

      await seamFrames.prepare(project.clips, assets, tSec, tSec);
      renderStudioFrame({
        ctx,
        width,
        height,
        currentTime: tSec,
        tracks: project.tracks,
        clips: project.clips,
        assets,
        mediaElements,
        frameOverrides: frameOverrides.size > 0 ? frameOverrides : undefined,
        seamFrames,
        captions: project.captions,
        translatedCaptions: project.translatedCaptions,
        speakers: project.speakers,
        logoOverlay: project.logoOverlay,
        captionStyle: project.captionStyle,
        aspectRatio: project.aspectRatio,
        cropFrame: project.cropFrame,
        customLuts: customLutMap,
        matchScorebug: project.matchScorebug,
        showFaceTrackingOverlay: false,
        showSafeMargins: false,
        splitCompare: false,
        splitCompareX: 0.5,
      });

      const frame = new VideoFrame(offCanvas, {
        timestamp: Math.round((f / fps) * 1_000_000),
        duration: Math.round((1 / fps) * 1_000_000),
      });

      try {
        // Strict encoder queue bound keeps RAM usage flat on long 1080p/4K exports
        while (videoEncoder.encodeQueueSize > MAX_VIDEO_ENCODE_QUEUE) {
          checkAborted();
          if (videoEncoderError) throw videoEncoderError;
          if (streamError) throw streamError;
          await new Promise((r) => setTimeout(r, 4));
        }
        videoEncoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
      } finally {
        frame.close();
      }

      const framesDone = f + 1;
      if (f === 0 || framesDone === totalFrames || f % 4 === 0) {
        emitTelemetry(framesDone, f === 0 || framesDone === totalFrames);
        if (f % 8 === 0) {
          // Yield briefly so UI renders progress smoothly and Cancel responds instantly
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    }

    frameOverrides.clear();
    await disposeFastDecoders();

    checkAborted();
    if (videoEncoderError) throw videoEncoderError;
    if (streamError) throw streamError;
    onProgress(0.98, 'MP4 paketi sonlandırılıyor...', {
      engine: resolveEngineMode(),
      decoderMode,
      encoderMode,
      currentFrame: totalFrames,
      totalFrames,
      fps: smoothedFps,
      etaSec: 0,
      fallbackReason,
    });
    await videoEncoder.flush();
    if (videoEncoderError) throw videoEncoderError;
    videoEncoder.close();
    muxer.finalize();

    if (isStreamingToDisk && writableStream) {
      await streamWriteChain;
      if (streamError) throw streamError;
      await writableStream.close();
      return null;
    }

    return new Blob([arrayTarget!.buffer], { type: 'video/mp4' });
  } catch (err) {
    await disposeFastDecoders();
    try {
      if (videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {
      // ignore cleanup error
    }
    try {
      if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
    } catch {
      // ignore cleanup error
    }
    if (isStreamingToDisk && writableStream) {
      try {
        await writableStream.abort();
      } catch {
        // ignore abort error
      }
    }
    throw err;
  } finally {
    await disposeFastDecoders();
  }
}
