// Main-thread side of the sequential frame decoder. The face scan asks for
// all the frames of a file up front, in the order it will use them, and takes
// them one by one; the worker decodes ahead only as far as it has credit, so
// at most a few small frames wait in memory.
import type {
  ScanDemuxerMode,
  ScanHardwareMode,
  SequentialFrameOutMsg,
} from './sequentialFrameWorker';

const AHEAD = 12;
const OPEN_TIMEOUT_MS = 20_000;
/** Longest silence from the worker while a frame is awaited. It reports in while it decodes. */
const SILENCE_TIMEOUT_MS = 20_000;

export interface SequentialFrame {
  /** The time asked for (source seconds). */
  time: number;
  /** Presentation time of the frame given, null when none could be decoded. */
  pts: number | null;
  bitmap: ImageBitmap | null;
}

export interface SequentialSourceInfo {
  codec: string;
  width: number;
  height: number;
  rotation: number;
  durationSec: number;
  hardware: boolean;
  decoderMode: ScanHardwareMode;
  demuxer: ScanDemuxerMode;
}

/** True when this browser has what the sequential decoder needs. */
export function canDecodeSequentially(): boolean {
  return (
    typeof Worker !== 'undefined' &&
    typeof (globalThis as { VideoDecoder?: unknown }).VideoDecoder !== 'undefined' &&
    typeof (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas !== 'undefined'
  );
}

export class SequentialFrameSource {
  private queue: SequentialFrame[] = [];
  private waiters: Array<(f: SequentialFrame) => void> = [];
  private requested = 0;
  private taken = 0;
  private dead = false;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  lastError: string | null = null;

  private constructor(private worker: Worker, readonly info: SequentialSourceInfo) {
    worker.onmessage = (ev: MessageEvent<SequentialFrameOutMsg>) => this.onMessage(ev.data);
    worker.onerror = (e) => this.fail(e.message || 'frame worker failed');
    worker.postMessage({ type: 'credit', n: AHEAD });
  }

  /**
   * Open a file for sequential decoding. Resolves null when the browser, the
   * container or the codec is not supported; the caller then seeks a <video>.
   */
  static async open(src: Blob | string): Promise<SequentialFrameSource | null> {
    if (!canDecodeSequentially()) return null;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./sequentialFrameWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      return null;
    }
    const opened = await new Promise<SequentialFrameOutMsg | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), OPEN_TIMEOUT_MS);
      worker.onmessage = (ev: MessageEvent<SequentialFrameOutMsg>) => {
        if (ev.data.type === 'opened') {
          clearTimeout(timer);
          resolve(ev.data);
        }
      };
      worker.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      worker.postMessage({ type: 'open', src });
    });
    if (!opened || opened.type !== 'opened' || !opened.ok) {
      worker.terminate();
      return null;
    }
    const { codec, width, height, rotation, durationSec, hardware, decoderMode, demuxer } = opened;
    return new SequentialFrameSource(worker, {
      codec,
      width,
      height,
      rotation,
      durationSec,
      hardware,
      decoderMode,
      demuxer,
    });
  }

  /** Ask for frames at these source times, in this order, scaled to width x height. */
  request(times: number[], width: number, height: number): void {
    if (times.length === 0) return;
    this.requested += times.length;
    if (this.dead) {
      for (const t of times) this.deliver({ time: t, pts: null, bitmap: null });
      return;
    }
    this.worker.postMessage({ type: 'frames', times, width, height });
  }

  /** The next requested frame, in request order. The caller closes the bitmap. */
  take(): Promise<SequentialFrame> {
    if (this.taken >= this.requested) {
      return Promise.resolve({ time: NaN, pts: null, bitmap: null });
    }
    this.taken++;
    if (!this.dead) this.worker.postMessage({ type: 'credit', n: 1 });
    const ready = this.queue.shift();
    if (ready) return Promise.resolve(ready);
    if (this.dead) return Promise.resolve({ time: NaN, pts: null, bitmap: null });
    return new Promise((resolve) => {
      this.waiters.push(resolve);
      this.armWatchdog();
    });
  }

  close(): void {
    for (const f of this.queue) f.bitmap?.close();
    this.queue = [];
    if (!this.dead) {
      this.worker.postMessage({ type: 'close' });
      setTimeout(() => this.worker.terminate(), 1000);
    }
    this.dead = true;
    this.flushWaitersEmpty();
  }

  /** While someone waits for a frame, a silent worker is given up on. */
  private armWatchdog() {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog =
      this.waiters.length > 0 && !this.dead
        ? setTimeout(() => this.fail('frame worker stopped responding'), SILENCE_TIMEOUT_MS)
        : null;
  }

  private onMessage(m: SequentialFrameOutMsg) {
    if (m.type === 'frame') {
      this.deliver({ time: m.time, pts: m.pts, bitmap: m.bitmap });
    } else if (m.type === 'error') {
      this.lastError = m.message;
    }
    this.armWatchdog();
  }

  private deliver(f: SequentialFrame) {
    const w = this.waiters.shift();
    if (w) w(f);
    else this.queue.push(f);
  }

  private fail(message: string) {
    this.lastError = message;
    this.dead = true;
    this.worker.terminate();
    this.flushWaitersEmpty();
  }

  /** Answer every waiting take with an empty frame so the scan can fall back per frame. */
  private flushWaitersEmpty() {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = null;
    while (this.waiters.length) this.waiters.shift()!({ time: NaN, pts: null, bitmap: null });
  }
}
