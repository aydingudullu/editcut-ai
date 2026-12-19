import {
  ALL_FORMATS,
  BlobSource,
  EncodedPacketSink,
  Input,
  type EncodedPacket,
  type InputVideoTrack,
} from 'mediabunny';
import type { MediaAsset, TimelineClip } from '../types/studio';

export type HardwareMode = 'gpu' | 'cpu' | 'unknown';
export type ExportEngineMode = 'mediabunny_webcodecs' | 'legacy_video_seek' | 'hybrid';

export interface ExportTelemetry {
  engine: ExportEngineMode;
  decoderMode: HardwareMode;
  encoderMode: HardwareMode;
  currentFrame: number;
  totalFrames: number;
  fps: number;
  etaSec: number | null;
  fallbackReason?: string;
}

export interface FastDecoderLimits {
  maxDecodeQueue: number;
  maxBufferedFrames: number;
  forwardSeekGapSec: number;
}

export const DEFAULT_FAST_DECODER_LIMITS: FastDecoderLimits = {
  maxDecodeQueue: 6,
  maxBufferedFrames: 8,
  forwardSeekGapSec: 1.5,
};

export interface FrameLike {
  timestamp: number; // microseconds
  duration?: number | null;
  displayWidth?: number;
  displayHeight?: number;
  codedWidth?: number;
  codedHeight?: number;
  close(): void;
}

export interface OrderedFrameBufferStats {
  allocatedFrames: number;
  closedFrames: number;
  peakBufferedFrames: number;
  currentBufferedFrames: number;
}

const TS_EPSILON_SEC = 0.002;

/**
 * Bounded, PTS-sorted frame window with strict ownership tracking.
 * Handles B-frame out-of-order arrivals and VFR frame selection while
 * guaranteeing every evicted/replaced VideoFrame is closed immediately.
 */
export class OrderedFrameBuffer<T extends FrameLike = VideoFrame> {
  private frames: T[] = [];
  private allocated = 0;
  private closed = 0;
  private peak = 0;
  private readonly maxFrames: number;

  constructor(maxFrames = DEFAULT_FAST_DECODER_LIMITS.maxBufferedFrames) {
    this.maxFrames = Math.max(2, Math.floor(maxFrames));
  }

  get size(): number {
    return this.frames.length;
  }

  getStats(): OrderedFrameBufferStats {
    return {
      allocatedFrames: this.allocated,
      closedFrames: this.closed,
      peakBufferedFrames: this.peak,
      currentBufferedFrames: this.frames.length,
    };
  }

  getLatestTimestampSec(): number | null {
    if (this.frames.length === 0) return null;
    return this.frames[this.frames.length - 1].timestamp / 1_000_000;
  }

  getEarliestTimestampSec(): number | null {
    if (this.frames.length === 0) return null;
    return this.frames[0].timestamp / 1_000_000;
  }

  hasFrameAfter(targetSec: number): boolean {
    const latest = this.getLatestTimestampSec();
    return latest !== null && latest > targetSec + TS_EPSILON_SEC;
  }

  private closeFrame(frame: T): void {
    try {
      frame.close();
    } catch {
      // ignore double-close errors from aborted decoders
    }
    this.closed++;
  }

  /**
   * Inserts a decoded frame in ascending PTS order (handles B-frame reordering).
   * Closes obsolete older frames immediately when exceeding maxFrames.
   */
  push(frame: T, currentTargetSec?: number): void {
    this.allocated++;
    let insertAt = this.frames.length;
    while (insertAt > 0 && this.frames[insertAt - 1].timestamp > frame.timestamp) {
      insertAt--;
    }
    // Replace exact duplicate timestamp cleanly
    if (insertAt > 0 && this.frames[insertAt - 1].timestamp === frame.timestamp) {
      const dup = this.frames[insertAt - 1];
      this.frames[insertAt - 1] = frame;
      this.closeFrame(dup);
    } else {
      this.frames.splice(insertAt, 0, frame);
    }

    // Enforce strict memory ceiling
    while (this.frames.length > this.maxFrames) {
      const targetUs =
        currentTargetSec !== undefined ? (currentTargetSec + TS_EPSILON_SEC) * 1_000_000 : null;
      // Always prefer evicting frames strictly older than target (keeping the newest <= target)
      if (targetUs !== null && this.frames.length >= 2 && this.frames[1].timestamp <= targetUs) {
        const evicted = this.frames.shift()!;
        this.closeFrame(evicted);
      } else {
        const evicted = this.frames.shift()!;
        this.closeFrame(evicted);
      }
    }

    if (this.frames.length > this.peak) {
      this.peak = this.frames.length;
    }
  }

  /**
   * Selects the VFR-accurate frame whose PTS is the latest timestamp <= targetSec.
   * Closes all frames strictly older than the selected frame to keep memory flat.
   * Returns null only when the buffer is completely empty.
   */
  pickForTime(targetSec: number): T | null {
    if (this.frames.length === 0) return null;
    const targetUs = (targetSec + TS_EPSILON_SEC) * 1_000_000;

    let bestIdx = -1;
    for (let i = 0; i < this.frames.length; i++) {
      if (this.frames[i].timestamp <= targetUs) {
        bestIdx = i;
      } else {
        break;
      }
    }

    // Before the very first frame in the track (e.g. slight positive start PTS)
    if (bestIdx === -1) {
      return this.frames[0];
    }

    if (bestIdx > 0) {
      const stale = this.frames.splice(0, bestIdx);
      for (const f of stale) this.closeFrame(f);
      return this.frames[0];
    }

    return this.frames[0];
  }

  clear(): void {
    const all = this.frames.splice(0, this.frames.length);
    for (const f of all) this.closeFrame(f);
  }
}

/**
 * Pure rolling FPS & ETA calculator for export telemetry.
 */
export function computeExportFpsAndEta(params: {
  framesDone: number;
  totalFrames: number;
  elapsedSec: number;
  prevFps?: number;
}): { fps: number; etaSec: number | null } {
  const { framesDone, totalFrames, elapsedSec, prevFps = 0 } = params;
  if (framesDone <= 0 || elapsedSec <= 0.05) {
    return { fps: 0, etaSec: null };
  }
  const avgFps = framesDone / elapsedSec;
  const fps = prevFps > 0 ? prevFps * 0.65 + avgFps * 0.35 : avgFps;
  const remaining = Math.max(0, totalFrames - framesDone);
  const etaSec = fps > 0.01 ? remaining / fps : null;
  return { fps, etaSec };
}

/**
 * Decides whether a clip is eligible for the mediabunny + WebCodecs VideoDecoder fast path.
 * Complex cases (reversed clips, speed ramps, remote-only assets) safely use the legacy path.
 */
export function canFastDecodeClip(
  clip: TimelineClip,
  asset: MediaAsset | undefined
): { ok: boolean; reason?: string } {
  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') {
    return { ok: false, reason: 'VideoDecoder desteklenmiyor' };
  }
  if (!asset?.file) {
    return { ok: false, reason: 'Yerel dosya bulunamadı' };
  }
  if (clip.reversed) {
    return { ok: false, reason: 'Ters oynatma (güvenli yedek)' };
  }
  if (clip.speedRamp && clip.speedRamp !== 'constant') {
    return { ok: false, reason: 'Hız eğrisi (güvenli yedek)' };
  }
  return { ok: true };
}

export interface NegotiatedDecoderConfig {
  config: VideoDecoderConfig;
  mode: HardwareMode;
}

/**
 * Probes VideoDecoder support with explicit GPU-first priority and honest mode detection:
 * prefer-hardware ('gpu') -> prefer-software ('cpu') -> no-preference ('unknown').
 */
export async function resolveSupportedVideoDecoderConfig(
  baseConfig: VideoDecoderConfig
): Promise<NegotiatedDecoderConfig | null> {
  if (typeof VideoDecoder === 'undefined') return null;

  const hasProbe = typeof VideoDecoder.isConfigSupported === 'function';
  if (!hasProbe) {
    return {
      config: { ...baseConfig, optimizeForLatency: false },
      mode: 'unknown',
    };
  }

  const attempts: Array<{ pref: HardwareAcceleration; reported: HardwareMode }> = [
    { pref: 'prefer-hardware', reported: 'gpu' },
    { pref: 'prefer-software', reported: 'cpu' },
    { pref: 'no-preference', reported: 'unknown' },
  ];

  for (const { pref, reported } of attempts) {
    const candidate: VideoDecoderConfig = {
      ...baseConfig,
      hardwareAcceleration: pref,
      optimizeForLatency: false,
    };
    try {
      const support = await VideoDecoder.isConfigSupported(candidate);
      if (support?.supported) {
        const effectivePref = support.config?.hardwareAcceleration ?? pref;
        const mode: HardwareMode =
          effectivePref === 'prefer-software'
            ? 'cpu'
            : effectivePref === 'prefer-hardware'
              ? 'gpu'
              : reported;
        return {
          config: {
            ...candidate,
            ...(support.config ?? {}),
            hardwareAcceleration: effectivePref,
            optimizeForLatency: false,
          },
          mode,
        };
      }
    } catch {
      // try next acceleration preference
    }
  }

  return null;
}

export class FastDecodeUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FastDecodeUnavailableError';
  }
}

export interface FastDecoderDiagnostics {
  assetId: string;
  decoderMode: HardwareMode;
  rotation: number;
  flip: boolean;
  frameStats: OrderedFrameBufferStats;
  seeks: number;
  packetsDecoded: number;
  cpuFallbacks: number;
}

/**
 * Per-asset streaming demuxer (mediabunny BlobSource) + WebCodecs VideoDecoder.
 * - Reads only the needed byte ranges via file.slice() (flat RAM on multi-GB videos)
 * - Skips discarded jump-cut segments cleanly (keyframe seek on seams only)
 * - Reorders B-frames & preserves exact VFR timestamps via OrderedFrameBuffer
 * - Caps both decodeQueueSize and buffered VideoFrames
 * - Automatically retries on CPU (prefer-software) if GPU decode fails mid-stream
 * - Guarantees zero leaked VideoFrames on seek, error, or dispose()
 */
export class AssetFastDecoder {
  private readonly assetId: string;
  private readonly file: File | Blob;
  private readonly limits: FastDecoderLimits;

  private input: Input | null = null;
  private videoTrack: InputVideoTrack | null = null;
  private packetSink: EncodedPacketSink | null = null;
  private baseDecoderConfig: VideoDecoderConfig | null = null;
  private decoder: VideoDecoder | null = null;
  private decoderError: Error | null = null;
  private decoderMode: HardwareMode = 'unknown';
  private hasTriedSoftwareFallback = false;
  private permanentlyFailed = false;
  private failReason = '';

  private rotation = 0;
  private flip = false;
  private scratchCanvas: HTMLCanvasElement | null = null;
  private scratchCtx: CanvasRenderingContext2D | null = null;

  private packetIterator: AsyncGenerator<EncodedPacket, void, unknown> | null = null;
  private pendingPacket: EncodedPacket | null = null;
  private streamEof = false;
  private lastRequestedSrcSec: number | null = null;
  private lastClipId: string | null = null;
  private currentTargetSec = 0;

  private readonly frameBuffer: OrderedFrameBuffer<VideoFrame>;
  private seeks = 0;
  private packetsDecoded = 0;
  private cpuFallbacks = 0;

  constructor(
    assetId: string,
    file: File | Blob,
    limits: Partial<FastDecoderLimits> = {}
  ) {
    this.assetId = assetId;
    this.file = file;
    this.limits = { ...DEFAULT_FAST_DECODER_LIMITS, ...limits };
    this.frameBuffer = new OrderedFrameBuffer<VideoFrame>(this.limits.maxBufferedFrames);
  }

  get mode(): HardwareMode {
    return this.decoderMode;
  }

  get isFailed(): boolean {
    return this.permanentlyFailed;
  }

  get failureReason(): string {
    return this.failReason;
  }

  getDiagnostics(): FastDecoderDiagnostics {
    return {
      assetId: this.assetId,
      decoderMode: this.decoderMode,
      rotation: this.rotation,
      flip: this.flip,
      frameStats: this.frameBuffer.getStats(),
      seeks: this.seeks,
      packetsDecoded: this.packetsDecoded,
      cpuFallbacks: this.cpuFallbacks,
    };
  }

  async init(): Promise<HardwareMode> {
    if (this.input && this.packetSink && this.baseDecoderConfig) {
      return this.decoderMode;
    }
    try {
      this.input = new Input({
        source: new BlobSource(this.file),
        formats: ALL_FORMATS,
      });

      const track = await this.input.getPrimaryVideoTrack();
      if (!track) {
        throw new FastDecodeUnavailableError('Video akışı bulunamadı.');
      }
      this.videoTrack = track;

      const baseCfg = await track.getDecoderConfig();
      if (!baseCfg) {
        throw new FastDecodeUnavailableError('Video codec yapılandırması okunamadı.');
      }
      this.baseDecoderConfig = baseCfg;

      try {
        this.rotation = (await track.getRotation()) || 0;
        this.flip = Boolean(await track.getFlip());
      } catch {
        this.rotation = 0;
        this.flip = false;
      }

      const negotiated = await resolveSupportedVideoDecoderConfig(baseCfg);
      if (!negotiated) {
        throw new FastDecodeUnavailableError('Video codec WebCodecs VideoDecoder ile desteklenmiyor.');
      }

      this.packetSink = new EncodedPacketSink(track);
      this.decoderMode = negotiated.mode;
      this.hasTriedSoftwareFallback = negotiated.mode === 'cpu';
      this.createDecoder(negotiated.config);
      return this.decoderMode;
    } catch (err) {
      this.permanentlyFailed = true;
      this.failReason = err instanceof Error ? err.message : String(err);
      await this.dispose();
      throw err instanceof FastDecodeUnavailableError
        ? err
        : new FastDecodeUnavailableError(this.failReason);
    }
  }

  private createDecoder(config: VideoDecoderConfig): void {
    this.closeDecoder();
    this.decoderError = null;

    this.decoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        this.frameBuffer.push(frame, this.currentTargetSec);
      },
      error: (err: unknown) => {
        this.decoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    this.decoder.configure(config);
  }

  private closeDecoder(): void {
    if (this.decoder) {
      try {
        if (this.decoder.state !== 'closed') this.decoder.close();
      } catch {
        // ignore close errors
      }
      this.decoder = null;
    }
  }

  private async closeIterator(): Promise<void> {
    if (this.packetIterator) {
      const it = this.packetIterator;
      this.packetIterator = null;
      try {
        await it.return(undefined);
      } catch {
        // ignore iterator cleanup errors
      }
    }
    this.pendingPacket = null;
    this.streamEof = false;
  }

  private async trySoftwareFallback(targetSec: number): Promise<boolean> {
    if (this.hasTriedSoftwareFallback || !this.baseDecoderConfig || !this.packetSink) {
      return false;
    }
    this.hasTriedSoftwareFallback = true;
    const swCfg: VideoDecoderConfig = {
      ...this.baseDecoderConfig,
      hardwareAcceleration: 'prefer-software',
      optimizeForLatency: false,
    };
    try {
      const support = await VideoDecoder.isConfigSupported(swCfg);
      if (!support?.supported) return false;
      this.decoderMode = 'cpu';
      this.cpuFallbacks++;
      this.frameBuffer.clear();
      this.createDecoder({
        ...swCfg,
        ...(support.config ?? {}),
        hardwareAcceleration: 'prefer-software',
        optimizeForLatency: false,
      });
      await this.seekStreamTo(targetSec);
      return true;
    } catch {
      return false;
    }
  }

  private async seekStreamTo(targetSec: number): Promise<void> {
    if (!this.packetSink || !this.baseDecoderConfig) {
      throw new FastDecodeUnavailableError('Demuxer hazır değil.');
    }
    this.seeks++;
    await this.closeIterator();
    this.frameBuffer.clear();

    // Flush/reset decoder state cleanly so no stale GOP references remain
    if (this.decoder && this.decoder.state === 'configured') {
      try {
        this.decoder.reset();
        const negotiated = await resolveSupportedVideoDecoderConfig({
          ...this.baseDecoderConfig,
          hardwareAcceleration: this.decoderMode === 'cpu' ? 'prefer-software' : 'prefer-hardware',
        });
        const cfg = negotiated?.config ?? {
          ...this.baseDecoderConfig,
          optimizeForLatency: false,
        };
        this.decoder.configure(cfg);
      } catch {
        const cfg: VideoDecoderConfig = {
          ...this.baseDecoderConfig,
          hardwareAcceleration: this.decoderMode === 'cpu' ? 'prefer-software' : 'no-preference',
          optimizeForLatency: false,
        };
        this.createDecoder(cfg);
      }
    } else if (!this.decoder || this.decoder.state === 'closed') {
      const cfg: VideoDecoderConfig = {
        ...this.baseDecoderConfig,
        hardwareAcceleration: this.decoderMode === 'cpu' ? 'prefer-software' : 'no-preference',
        optimizeForLatency: false,
      };
      this.createDecoder(cfg);
    }

    const safeTarget = Math.max(0, targetSec);
    let keyPacket = await this.packetSink.getKeyPacket(safeTarget, { verifyKeyPackets: true });
    if (!keyPacket) {
      keyPacket = await this.packetSink.getKeyPacket(safeTarget);
    }
    if (!keyPacket) {
      keyPacket = await this.packetSink.getFirstKeyPacket();
    }
    if (!keyPacket) {
      keyPacket = await this.packetSink.getFirstPacket();
    }
    if (!keyPacket) {
      this.streamEof = true;
      return;
    }

    this.packetIterator = this.packetSink.packets(keyPacket);
    this.streamEof = false;
  }

  private async pullNextPacket(): Promise<EncodedPacket | null> {
    if (this.pendingPacket) {
      const p = this.pendingPacket;
      this.pendingPacket = null;
      return p;
    }
    if (!this.packetIterator || this.streamEof) return null;
    const next = await this.packetIterator.next();
    if (next.done || !next.value) {
      this.streamEof = true;
      return null;
    }
    return next.value;
  }

  /**
   * Returns a live CanvasImageSource (VideoFrame directly when unrotated, or a single
   * reusable canvas when rotation/flip metadata is present) for the requested source time.
   * Caller MUST NOT close the returned VideoFrame; AssetFastDecoder owns its lifecycle.
   */
  async getFrame(
    targetSrcSec: number,
    clipId: string,
    signal?: AbortSignal
  ): Promise<VideoFrame | HTMLCanvasElement | null> {
    if (this.permanentlyFailed) {
      throw new FastDecodeUnavailableError(this.failReason || 'VideoDecoder devre dışı.');
    }

    await this.init();
    this.currentTargetSec = Math.max(0, targetSrcSec);

    const clipChanged = this.lastClipId !== null && this.lastClipId !== clipId;
    const jumpedBackward =
      this.lastRequestedSrcSec !== null &&
      this.currentTargetSec < this.lastRequestedSrcSec - 0.05;
    const jumpedFarForward =
      this.lastRequestedSrcSec !== null &&
      this.currentTargetSec - this.lastRequestedSrcSec > this.limits.forwardSeekGapSec;

    // Also avoid seeking when moving inside a single GOP after a small clip seam
    const latestTs = this.frameBuffer.getLatestTimestampSec();
    const earliestTs = this.frameBuffer.getEarliestTimestampSec();
    const alreadyCovered =
      earliestTs !== null &&
      latestTs !== null &&
      this.currentTargetSec >= earliestTs - TS_EPSILON_SEC &&
      this.currentTargetSec <= latestTs + 0.05;

    const needSeek =
      this.packetIterator === null ||
      jumpedBackward ||
      jumpedFarForward ||
      (clipChanged && !alreadyCovered);

    try {
      if (needSeek) {
        await this.seekStreamTo(this.currentTargetSec);
      }

      // Decode sequentially until we hold a frame strictly after targetSrcSec
      // (guarantees B-frame reordering & VFR exactness), or reach EOF.
      let stallGuard = 0;
      while (!this.frameBuffer.hasFrameAfter(this.currentTargetSec) && !this.streamEof) {
        if (signal?.aborted) {
          throw new DOMException('Export cancelled by user.', 'AbortError');
        }
        if (this.decoderError) {
          throw this.decoderError;
        }
        if (!this.decoder || this.decoder.state !== 'configured') {
          throw new FastDecodeUnavailableError('VideoDecoder yapılandırılamadı.');
        }

        // Backpressure: wait briefly if decoder queue is full
        while (this.decoder.decodeQueueSize >= this.limits.maxDecodeQueue) {
          if (signal?.aborted) {
            throw new DOMException('Export cancelled by user.', 'AbortError');
          }
          if (this.decoderError) throw this.decoderError;
          await new Promise((r) => setTimeout(r, 2));
        }

        const pkt = await this.pullNextPacket();
        if (!pkt) break;

        try {
          const chunk = pkt.toEncodedVideoChunk();
          this.decoder.decode(chunk);
          this.packetsDecoded++;
        } catch (decodeErr) {
          throw decodeErr instanceof Error ? decodeErr : new Error(String(decodeErr));
        }

        // Give decoder a micro-yield when queue grows or we've waited several frames
        stallGuard++;
        if (
          this.decoder.decodeQueueSize >= Math.max(2, this.limits.maxDecodeQueue - 1) ||
          stallGuard % 4 === 0
        ) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      // Flush tail packets at EOF so final B-frames are emitted
      if (
        this.streamEof &&
        !this.frameBuffer.hasFrameAfter(this.currentTargetSec) &&
        this.decoder &&
        this.decoder.state === 'configured' &&
        this.decoder.decodeQueueSize > 0
      ) {
        await this.decoder.flush();
      }

      if (this.decoderError) {
        throw this.decoderError;
      }

      const frame = this.frameBuffer.pickForTime(this.currentTargetSec);
      this.lastRequestedSrcSec = this.currentTargetSec;
      this.lastClipId = clipId;

      if (!frame) return null;
      return this.applyMetadataTransform(frame);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        throw err;
      }
      // One clean GPU -> CPU retry before handing asset back to legacy <video> path
      const retried = await this.trySoftwareFallback(this.currentTargetSec);
      if (retried) {
        return this.getFrame(this.currentTargetSec, clipId, signal);
      }
      this.permanentlyFailed = true;
      this.failReason = err instanceof Error ? err.message : String(err);
      this.frameBuffer.clear();
      throw new FastDecodeUnavailableError(this.failReason);
    }
  }

  private applyMetadataTransform(frame: VideoFrame): VideoFrame | HTMLCanvasElement {
    const normRot = ((this.rotation % 360) + 360) % 360;
    if (normRot === 0 && !this.flip) {
      return frame;
    }
    if (typeof document === 'undefined') {
      return frame;
    }
    const fw = frame.displayWidth || frame.codedWidth || 1;
    const fh = frame.displayHeight || frame.codedHeight || 1;
    const swapped = normRot === 90 || normRot === 270;
    const outW = swapped ? fh : fw;
    const outH = swapped ? fw : fh;

    if (!this.scratchCanvas) {
      this.scratchCanvas = document.createElement('canvas');
      this.scratchCtx = this.scratchCanvas.getContext('2d');
    }
    if (!this.scratchCtx) return frame;

    if (this.scratchCanvas.width !== outW || this.scratchCanvas.height !== outH) {
      this.scratchCanvas.width = outW;
      this.scratchCanvas.height = outH;
    }
    const ctx = this.scratchCtx;
    ctx.save();
    ctx.clearRect(0, 0, outW, outH);
    ctx.translate(outW / 2, outH / 2);
    if (this.flip) ctx.scale(-1, 1);
    if (normRot !== 0) ctx.rotate((normRot * Math.PI) / 180);
    ctx.drawImage(frame, -fw / 2, -fh / 2, fw, fh);
    ctx.restore();
    return this.scratchCanvas;
  }

  async dispose(): Promise<void> {
    this.frameBuffer.clear();
    await this.closeIterator();
    this.closeDecoder();
    if (this.input) {
      try {
        this.input.dispose();
      } catch {
        // ignore dispose errors
      }
      this.input = null;
    }
    this.videoTrack = null;
    this.packetSink = null;
    this.scratchCanvas = null;
    this.scratchCtx = null;
  }
}
