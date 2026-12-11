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

/**
 * Selects an H.264 AVC level compatible with the target pixel area & max dimension
 * so WebCodecs VideoEncoder.configure() succeeds cleanly on 720p, 1080p, and 4K UHD.
 */
export function selectAvcCodecForResolution(width: number, height: number): string {
  const maxDim = Math.max(width, height);
  const pixelArea = width * height;
  // 4K UHD / > 1080p requires H.264 High Profile Level 5.1 (0x33)
  if (maxDim > 2048 || pixelArea > 2_304_000) {
    return 'avc1.640033';
  }
  // 1080p uses H.264 High Profile Level 4.0 (0x28)
  if (maxDim > 1280 || pixelArea > 1_000_000) {
    return 'avc1.640028';
  }
  // 720p and below uses H.264 High Profile Level 3.1 (0x1f)
  return 'avc1.64001f';
}

export async function exportVideoWithWebCodecsMp4(params: {
  project: ProjectState;
  assets: Map<string, MediaAsset>;
  mediaElements: Map<string, HTMLVideoElement | HTMLImageElement>;
  startSec: number;
  endSec: number;
  resolution: ExportResolution;
  onProgress: (pct: number, stage: string) => void;
  signal?: AbortSignal;
  writableStream?: FileSystemWritableFileStream | null;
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
  } = params;

  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('WebCodecs VideoEncoder is not available in this browser.');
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

  onProgress(0.04, 'Ses ve bip kanalları miksleniyor...');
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

  const canEncodeAudio =
    typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined';

  // mp4-muxer is only needed while exporting, so it is loaded on demand.
  const { Muxer, ArrayBufferTarget, StreamTarget } = await import('mp4-muxer');

  const isStreamingToDisk = Boolean(writableStream);
  const arrayTarget = isStreamingToDisk ? null : new ArrayBufferTarget();
  let streamWriteChain = Promise.resolve();
  const streamTarget = isStreamingToDisk
    ? new StreamTarget({
        onData: (data, position) => {
          if (!writableStream) return;
          // Copy chunk because mp4-muxer may reuse internal buffers
          const copy = new Uint8Array(data.byteLength);
          copy.set(data);
          streamWriteChain = streamWriteChain.then(() =>
            writableStream.write({ type: 'write', position, data: copy })
          );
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

  const bitrate =
    resolution === '4k' ? 16_000_000 : resolution === '1080p' ? 8_000_000 : 4_000_000;
  const codec = selectAvcCodecForResolution(width, height);

  videoEncoder.configure({
    codec,
    width,
    height,
    bitrate,
    framerate: fps,
  });

  let audioEncoder: AudioEncoder | null = null;

  try {
    // Encode Audio Track via WebCodecs AudioEncoder (AAC)
    if (canEncodeAudio) {
      onProgress(0.12, 'AAC ses ve 1 kHz bip kodlanıyor...');
      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (e) => console.error('AudioEncoder error:', e),
      });

      audioEncoder.configure({
        codec: 'mp4a.40.2',
        numberOfChannels: 2,
        sampleRate,
        bitrate: 192_000,
      });

      const chunkSamples = 4096;
      for (let offset = 0; offset < left.length; offset += chunkSamples) {
        checkAborted();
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
        audioEncoder.encode(audioData);
        audioData.close();
      }
      await audioEncoder.flush();
      audioEncoder.close();
      audioEncoder = null;
    }

    // Deterministic frame-by-frame offscreen Canvas render
    const offCanvas = document.createElement('canvas');
    offCanvas.width = width;
    offCanvas.height = height;
    const ctx = offCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    const customLutMap = new Map(project.customLuts.map((l) => [l.id, l]));

    for (let f = 0; f < totalFrames; f++) {
      checkAborted();
      if (videoEncoderError) throw videoEncoderError;

      const tSec = startSec + f / fps;

      // Seek real <video> elements precisely for this frame
      for (const clip of project.clips) {
        if (clip.type !== 'video') continue;
        if (tSec < clip.startTime || tSec > clip.startTime + clip.duration) continue;
        const vid = mediaElements.get(clip.assetId);
        if (vid instanceof HTMLVideoElement) {
          const local = tSec - clip.startTime;
          const targetSrc =
            clip.frozenAt != null
              ? clip.frozenAt
              : clip.reversed
                ? Math.max(0, clip.sourceOffset + (clip.duration - local) * clip.speed)
                : clip.sourceOffset + computeSpeedRampTime(local, clip.duration, clip.speed, clip.speedRamp);
          if (Math.abs(vid.currentTime - targetSrc) > 0.025) {
            vid.currentTime = Math.min(vid.duration || targetSrc, Math.max(0, targetSrc));
            await new Promise<void>((res) => {
              const onSeeked = () => {
                vid.removeEventListener('seeked', onSeeked);
                res();
              };
              vid.addEventListener('seeked', onSeeked, { once: true });
              setTimeout(res, 60);
            });
          }
        }
      }

      renderStudioFrame({
        ctx,
        width,
        height,
        currentTime: tSec,
        tracks: project.tracks,
        clips: project.clips,
        assets,
        mediaElements,
        captions: project.captions,
        translatedCaptions: project.translatedCaptions,
        speakers: project.speakers,
        logoOverlay: project.logoOverlay,
        captionStyle: project.captionStyle,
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

      // Apply encoder backpressure so long exports do not spike memory
      while (videoEncoder.encodeQueueSize > 12) {
        checkAborted();
        await new Promise((r) => setTimeout(r, 8));
      }

      videoEncoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
      frame.close();

      if (f % 6 === 0) {
        const modeTag = isStreamingToDisk ? ' · Diske Akış' : '';
        onProgress(
          0.15 + (f / totalFrames) * 0.82,
          `Kare ${f + 1} / ${totalFrames} (${width}×${height}${modeTag})`
        );
        // Yield briefly to keep UI responsive
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    checkAborted();
    onProgress(0.98, 'MP4 paketi sonlandırılıyor...');
    await videoEncoder.flush();
    videoEncoder.close();
    muxer.finalize();

    if (isStreamingToDisk && writableStream) {
      await streamWriteChain;
      await writableStream.close();
      return null;
    }

    return new Blob([arrayTarget!.buffer], { type: 'video/mp4' });
  } catch (err) {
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
  }
}
