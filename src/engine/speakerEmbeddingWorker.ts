/// <reference lib="webworker" />
// Background worker for voice-print diarization: loads a speaker-verification
// model (WavLM x-vector) once, turns 16 kHz audio windows into speaker
// embeddings, and clusters them, all off the main thread. Embeddings are cached
// in IndexedDB so running diarization again on the same media is instant.
import { clusterSpeakerEmbeddings } from './speakerClustering';

export const SPEAKER_MODEL_ID = 'Xenova/wavlm-base-plus-sv';

type InMsg =
  | { type: 'embed'; id: number; keys: string[]; windows: Float32Array[] }
  | { type: 'cluster'; id: number; vectors: Float32Array[]; requested: number; weights: number[] };

type OutMsg =
  | { type: 'progress'; progress: number; status: string }
  | { type: 'embedded'; id: number; vectors: Float32Array[]; cached: number }
  | { type: 'clustered'; id: number; labels: number[]; k: number; confidence: number }
  | { type: 'error'; id: number; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: OutMsg, transfer: Transferable[] = []) => ctx.postMessage(m, transfer);

type Tensor = { data: Float32Array };
type Model = (inputs: unknown) => Promise<{ embeddings: Tensor }>;
type Processor = (audio: Float32Array) => Promise<unknown>;
let loaded: Promise<{ model: Model; processor: Processor }> | null = null;

function load() {
  if (!loaded) {
    loaded = (async () => {
      const t = await import('@huggingface/transformers');
      t.env.allowLocalModels = false;
      t.env.useBrowserCache = true;
      const wasm = t.env.backends?.onnx?.wasm as { numThreads?: number } | undefined;
      if (wasm) wasm.numThreads = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) - 2));
      const progress_callback = (raw: unknown) => {
        const info = raw as { progress?: number };
        if (typeof info.progress === 'number') post({ type: 'progress', progress: Math.round(info.progress), status: 'download' });
      };
      const processor = await t.AutoProcessor.from_pretrained(SPEAKER_MODEL_ID, { progress_callback });
      let model: unknown;
      try {
        model = await t.AutoModel.from_pretrained(SPEAKER_MODEL_ID, { device: 'wasm', dtype: 'q8', progress_callback });
      } catch {
        // Some exports ship only full-precision weights.
        model = await t.AutoModel.from_pretrained(SPEAKER_MODEL_ID, { device: 'wasm', dtype: 'fp32', progress_callback });
      }
      return { model: model as Model, processor: processor as unknown as Processor };
    })();
    loaded.catch(() => {
      loaded = null;
    });
  }
  return loaded;
}

// ---------- IndexedDB cache ----------
const DB = 'clipcut_speaker_v1';
const STORE = 'vectors';
let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

async function cacheGet(keys: string[]): Promise<(Float32Array | null)[]> {
  const out: (Float32Array | null)[] = keys.map(() => null);
  const db = await openDb();
  if (!db) return out;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    keys.forEach((k, i) => {
      if (!k) return;
      const r = store.get(`${SPEAKER_MODEL_ID}|${k}`);
      r.onsuccess = () => {
        if (r.result instanceof Float32Array) out[i] = r.result;
      };
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  return out;
}

async function cachePut(entries: Array<[string, Float32Array]>) {
  const db = await openDb();
  if (!db || entries.length === 0) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const [k, v] of entries) if (k) store.put(v, `${SPEAKER_MODEL_ID}|${k}`);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

ctx.onmessage = async (ev: MessageEvent<InMsg>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'embed') {
      const cached = await cacheGet(msg.keys);
      const vectors: Float32Array[] = [];
      const fresh: Array<[string, Float32Array]> = [];
      let hits = 0;
      for (let i = 0; i < msg.windows.length; i++) {
        const c = cached[i];
        if (c) {
          vectors.push(c);
          hits++;
          continue;
        }
        const { model, processor } = await load();
        const inputs = await processor(msg.windows[i]);
        const out = await model(inputs);
        const v = new Float32Array(out.embeddings.data);
        vectors.push(v);
        fresh.push([msg.keys[i], v]);
      }
      await cachePut(fresh);
      post({ type: 'embedded', id: msg.id, vectors, cached: hits });
    } else if (msg.type === 'cluster') {
      const res = clusterSpeakerEmbeddings(msg.vectors, { requested: msg.requested, weights: msg.weights });
      post({ type: 'clustered', id: msg.id, labels: res.labels, k: res.k, confidence: res.confidence });
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
