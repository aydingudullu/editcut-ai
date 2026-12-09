// Main-thread side of voice-print diarization. Sends small batches of audio
// windows to the worker (never the whole track), then asks it to cluster.
// The worker is closed after a minute idle to give its memory back.
import { fillUnembeddedLabels, pickEmbeddingBudget, PhraseSpan, phraseWindows } from './speakerClustering';

const BATCH = 8;
/** Phrases fingerprinted at most; the rest take the speaker of the nearest fingerprinted phrase. */
const EMBED_BUDGET = 900;
const IDLE_CLOSE_MS = 60_000;

type Resolver = { resolve: (v: any) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Resolver>();
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let progressListener: ((pct: number) => void) | null = null;

function getWorker(): Worker {
  if (idleTimer) clearTimeout(idleTimer);
  if (!worker) {
    worker = new Worker(new URL('./speakerEmbeddingWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.type === 'progress') {
        progressListener?.(m.progress);
        return;
      }
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.type === 'error') p.reject(new Error(m.message));
      else p.resolve(m);
    };
    worker.onerror = (e) => {
      const err = new Error(e.message || 'speaker worker failed');
      pending.forEach((p) => p.reject(err));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

function scheduleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (pending.size === 0 && worker) {
      worker.terminate();
      worker = null;
    }
  }, IDLE_CLOSE_MS);
}

function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  const id = ++seq;
  const w = getWorker();
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ ...msg, id }, transfer);
  });
}

export interface VoiceprintResult {
  /** Cluster index per phrase (0-based, not yet ordered by first appearance). */
  labels: number[];
  k: number;
  confidence: number;
  embedded: number;
  cached: number;
}

/**
 * Fingerprints each phrase's voice with a speaker-verification model and
 * clusters them. Throws if the model cannot load (e.g. offline), so callers can
 * fall back to the acoustic method.
 */
export async function diarizeByVoiceprint(
  pcm: Float32Array,
  spans: PhraseSpan[],
  requested: number,
  opts: { cacheKey?: string; onProgress?: (done: number, total: number, downloadPct?: number) => void; signal?: AbortSignal } = {}
): Promise<VoiceprintResult> {
  const sr = 16000;
  const pickIdx = pickEmbeddingBudget(spans, EMBED_BUDGET);
  const windows = phraseWindows(pickIdx.map((i) => spans[i]), sr, pcm.length);
  const vectors: Float32Array[] = [];
  let cached = 0;
  progressListener = (pct) => opts.onProgress?.(0, windows.length, pct);
  try {
    for (let b = 0; b < windows.length; b += BATCH) {
      if (opts.signal?.aborted) throw new Error('aborted');
      const slice = windows.slice(b, b + BATCH);
      const audio = slice.map((w) => pcm.slice(w.start, w.end));
      const keys = slice.map((w) => (opts.cacheKey ? `${opts.cacheKey}|${w.start}|${w.end}` : ''));
      const res = await call<{ vectors: Float32Array[]; cached: number }>(
        { type: 'embed', keys, windows: audio },
        audio.map((a) => a.buffer)
      );
      vectors.push(...res.vectors);
      cached += res.cached;
      opts.onProgress?.(Math.min(windows.length, b + BATCH), windows.length);
    }
    const weights = pickIdx.map((i) => Math.max(0.2, spans[i].end - spans[i].start));
    const cl = await call<{ labels: number[]; k: number; confidence: number }>({
      type: 'cluster',
      vectors,
      requested,
      weights,
    });
    const labels = fillUnembeddedLabels(spans.length, pickIdx, cl.labels);
    return { labels, k: cl.k, confidence: cl.confidence, embedded: windows.length, cached };
  } finally {
    progressListener = null;
    scheduleClose();
  }
}
