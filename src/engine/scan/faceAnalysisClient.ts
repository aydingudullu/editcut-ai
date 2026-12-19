// Main-thread client for the dedicated background ML face analysis Web Worker.
// Transfers ImageBitmaps zero-copy to the worker, receives lightweight detections,
// and terminates the worker on close() so 100% of WASM heap & GPU VRAM is freed.
import type { CameraTrackMode } from '../../types/studio';
import type {
  FaceAnalysisOutMsg,
  WorkerEmbedCropRequest,
  WorkerEmbedCropResult,
} from './faceAnalysisWorker';
import type { RawFaceDetection } from './faceVisionHelpers';

const OPEN_TIMEOUT_MS = 25_000;
const CALL_TIMEOUT_MS = 20_000;

export interface FaceAnalysisWorkerInfo {
  engineLabel: string;
  delegate: 'GPU' | 'CPU';
  hasLandmarker: boolean;
  hasDetector: boolean;
  hasEmbedder: boolean;
}

export interface WorkerFrameAnalysisResult {
  frameCutDelta: number;
  rawFaces: RawFaceDetection[];
  mouthMotions: number[];
  ranSearch: boolean;
  lastSearchAdded: number;
  searchCouldHelpFlag: boolean;
}

export function canUseFaceAnalysisWorker(): boolean {
  return (
    typeof Worker !== 'undefined' &&
    typeof (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas !== 'undefined' &&
    typeof (globalThis as { createImageBitmap?: unknown }).createImageBitmap !== 'undefined' &&
    typeof window !== 'undefined' &&
    Boolean(window.location?.origin)
  );
}

export class FaceAnalysisWorkerClient {
  private seq = 0;
  private closed = false;
  private frameWaiters = new Map<
    number,
    { resolve: (r: WorkerFrameAnalysisResult) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private embedWaiters = new Map<
    number,
    { resolve: (r: WorkerEmbedCropResult[]) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();

  private constructor(private worker: Worker, readonly info: FaceAnalysisWorkerInfo) {
    worker.onmessage = (ev: MessageEvent<FaceAnalysisOutMsg>) => this.onMessage(ev.data);
    worker.onerror = (e) => this.failAll(new Error(e.message || 'Face analysis worker crashed'));
  }

  static async open(opts: {
    preferGpu: boolean;
    trackingMode: Exclude<CameraTrackMode, 'off'>;
    needBlendshapes: boolean;
  }): Promise<FaceAnalysisWorkerClient | null> {
    if (!canUseFaceAnalysisWorker()) return null;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./faceAnalysisWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      return null;
    }

    const opened = await new Promise<FaceAnalysisOutMsg | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), OPEN_TIMEOUT_MS);
      worker.onmessage = (ev: MessageEvent<FaceAnalysisOutMsg>) => {
        if (ev.data.type === 'opened') {
          clearTimeout(timer);
          resolve(ev.data);
        }
      };
      worker.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      worker.postMessage({
        type: 'open',
        origin: window.location.origin,
        preferGpu: opts.preferGpu,
        trackingMode: opts.trackingMode,
        needBlendshapes: opts.needBlendshapes,
      });
    });

    if (!opened || opened.type !== 'opened' || !opened.ok) {
      worker.terminate();
      return null;
    }

    return new FaceAnalysisWorkerClient(worker, {
      engineLabel: opened.engineLabel,
      delegate: opened.delegate,
      hasLandmarker: opened.hasLandmarker,
      hasDetector: opened.hasDetector,
      hasEmbedder: opened.hasEmbedder,
    });
  }

  analyzeFrame(params: {
    bitmap: ImageBitmap;
    width: number;
    height: number;
    videoTsMs: number;
    clipChanged: boolean;
    trackingMode: Exclude<CameraTrackMode, 'off'>;
    framesSinceSearch: number;
    lastSearchAdded: number;
    searchEveryFrames: number;
  }): Promise<WorkerFrameAnalysisResult> {
    if (this.closed) {
      try {
        params.bitmap.close();
      } catch {
        // ignore
      }
      return Promise.reject(new Error('Face analysis worker closed'));
    }
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.frameWaiters.delete(seq);
        reject(new Error('Face analysis worker frame timeout'));
      }, CALL_TIMEOUT_MS);
      this.frameWaiters.set(seq, { resolve, reject, timer });
      this.worker.postMessage(
        {
          type: 'frame',
          seq,
          bitmap: params.bitmap,
          width: params.width,
          height: params.height,
          videoTsMs: params.videoTsMs,
          clipChanged: params.clipChanged,
          trackingMode: params.trackingMode,
          framesSinceSearch: params.framesSinceSearch,
          lastSearchAdded: params.lastSearchAdded,
          searchEveryFrames: params.searchEveryFrames,
        },
        [params.bitmap]
      );
    });
  }

  embedCrops(requests: WorkerEmbedCropRequest[]): Promise<WorkerEmbedCropResult[]> {
    if (this.closed || requests.length === 0) return Promise.resolve([]);
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.embedWaiters.delete(seq);
        resolve([]);
      }, CALL_TIMEOUT_MS);
      this.embedWaiters.set(seq, { resolve, reject, timer });
      this.worker.postMessage({ type: 'embedCrops', seq, requests });
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.worker.postMessage({ type: 'close' });
    } catch {
      // ignore
    }
    const w = this.worker;
    setTimeout(() => {
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }, 120);
    this.failAll(new Error('Face analysis worker closed'));
  }

  private onMessage(m: FaceAnalysisOutMsg) {
    if (m.type === 'frameResult') {
      const w = this.frameWaiters.get(m.seq);
      if (w) {
        clearTimeout(w.timer);
        this.frameWaiters.delete(m.seq);
        w.resolve({
          frameCutDelta: m.frameCutDelta,
          rawFaces: m.rawFaces,
          mouthMotions: m.mouthMotions,
          ranSearch: m.ranSearch,
          lastSearchAdded: m.lastSearchAdded,
          searchCouldHelpFlag: m.searchCouldHelpFlag,
        });
      }
    } else if (m.type === 'embedResult') {
      const w = this.embedWaiters.get(m.seq);
      if (w) {
        clearTimeout(w.timer);
        this.embedWaiters.delete(m.seq);
        w.resolve(m.results);
      }
    } else if (m.type === 'error') {
      const err = new Error(m.message);
      if (m.seq != null) {
        const fw = this.frameWaiters.get(m.seq);
        if (fw) {
          clearTimeout(fw.timer);
          this.frameWaiters.delete(m.seq);
          fw.reject(err);
        }
        const ew = this.embedWaiters.get(m.seq);
        if (ew) {
          clearTimeout(ew.timer);
          this.embedWaiters.delete(m.seq);
          ew.resolve([]);
        }
      }
    }
  }

  private failAll(err: Error) {
    this.frameWaiters.forEach((w) => {
      clearTimeout(w.timer);
      w.reject(err);
    });
    this.frameWaiters.clear();
    this.embedWaiters.forEach((w) => {
      clearTimeout(w.timer);
      w.resolve([]);
    });
    this.embedWaiters.clear();
  }
}
