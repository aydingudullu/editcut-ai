/// <reference lib="webworker" />
// Background worker for the unified MobileCLIP-S2 meaning index: loads the
// text projection encoder of Xenova/mobileclip_s2 once (shared browser cache
// with visual frame analysis), embeds text in small batches, and caches
// passage vectors in IndexedDB so a reopened project does not recompute them.

export const SEMANTIC_MODEL_ID = 'Xenova/mobileclip_s2';

type InMsg =
  | { type: 'embed'; id: number; kind: 'query' | 'passage'; keys: string[]; texts: string[] };

type OutMsg =
  | { type: 'progress'; progress: number; status: string }
  | { type: 'ready' }
  | { type: 'result'; id: number; keys: string[]; vectors: Float32Array[]; cached: number }
  | { type: 'error'; id: number; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: OutMsg, transfer: Transferable[] = []) => ctx.postMessage(m, transfer);

type MobileClipTextBundle = {
  tokenizer: (texts: string[], opts?: Record<string, unknown>) => Record<string, unknown>;
  textModel: (inputs: Record<string, unknown>) => Promise<{
    text_embeds: { normalize?: () => { tolist: () => number[][] }; tolist: () => number[][] };
  }>;
};

let bundlePromise: Promise<MobileClipTextBundle> | null = null;

function extractNormalizedRows(tensorLike: {
  normalize?: () => { tolist: () => number[][] };
  tolist: () => number[][];
}): Float32Array[] {
  const normalized = typeof tensorLike.normalize === 'function' ? tensorLike.normalize() : tensorLike;
  const rows = normalized.tolist();
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const matrix = Array.isArray(rows[0]) ? rows : [rows as unknown as number[]];
  return matrix.map((row) => {
    const arr = new Float32Array(row.length);
    let normSq = 0;
    for (let i = 0; i < row.length; i++) {
      const v = Number(row[i]) || 0;
      arr[i] = v;
      normSq += v * v;
    }
    const norm = Math.sqrt(normSq);
    if (norm > 0 && Math.abs(norm - 1) > 1e-3) {
      for (let i = 0; i < arr.length; i++) arr[i] /= norm;
    }
    return arr;
  });
}

function loadTextBundle(): Promise<MobileClipTextBundle> {
  if (!bundlePromise) {
    bundlePromise = (async () => {
      post({ type: 'progress', progress: 1, status: 'download' });
      const t = await import('@huggingface/transformers');
      t.env.allowLocalModels = false;
      t.env.useBrowserCache = true;
      // Keep CPU free for playback and the UI: at most 2 inference threads.
      const wasm = t.env.backends?.onnx?.wasm as { numThreads?: number } | undefined;
      if (wasm) wasm.numThreads = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) - 2));

      const progress_callback = (info: { status?: string; progress?: number }) => {
        if (typeof info.progress === 'number') {
          post({ type: 'progress', progress: Math.max(1, Math.round(info.progress)), status: 'download' });
        }
      };

      const [tokenizer, textModel] = await Promise.all([
        t.AutoTokenizer.from_pretrained(SEMANTIC_MODEL_ID, { progress_callback }),
        t.CLIPTextModelWithProjection.from_pretrained(SEMANTIC_MODEL_ID, {
          device: 'wasm',
          dtype: 'q8',
          progress_callback,
        } as Record<string, unknown>),
      ]);
      post({ type: 'ready' });
      return {
        tokenizer: tokenizer as unknown as MobileClipTextBundle['tokenizer'],
        textModel: textModel as unknown as MobileClipTextBundle['textModel'],
      };
    })();
    bundlePromise.catch(() => {
      bundlePromise = null; // allow a retry later (e.g. offline at first)
    });
  }
  return bundlePromise;
}

// ---------- IndexedDB vector cache ----------
const DB = 'clipcut_semantic_v1';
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

async function cacheGet(keys: string[]): Promise<Map<string, Float32Array>> {
  const out = new Map<string, Float32Array>();
  const db = await openDb();
  if (!db) return out;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    for (const k of keys) {
      const r = store.get(`${SEMANTIC_MODEL_ID}|${k}`);
      r.onsuccess = () => {
        if (r.result instanceof Float32Array) out.set(k, r.result);
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  return out;
}

async function cachePut(entries: Array<[string, Float32Array]>): Promise<void> {
  const db = await openDb();
  if (!db || entries.length === 0) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const [k, v] of entries) store.put(v, `${SEMANTIC_MODEL_ID}|${k}`);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

ctx.onmessage = async (ev: MessageEvent<InMsg>) => {
  const msg = ev.data;
  if (msg.type !== 'embed') return;
  try {
    const cached = msg.kind === 'passage' ? await cacheGet(msg.keys) : new Map<string, Float32Array>();
    const missingIdx = msg.keys.map((k, i) => (cached.has(k) ? -1 : i)).filter((i) => i >= 0);
    const fresh = new Map<string, Float32Array>();
    if (missingIdx.length) {
      const bundle = await loadTextBundle();
      const texts = missingIdx.map((i) => msg.texts[i]);
      const inputs = bundle.tokenizer(texts, { padding: 'max_length', truncation: true });
      const out = await bundle.textModel(inputs);
      const rows = extractNormalizedRows(out.text_embeds);
      missingIdx.forEach((idx, row) => {
        if (rows[row]) fresh.set(msg.keys[idx], rows[row]);
      });
      if (msg.kind === 'passage') await cachePut([...fresh.entries()]);
    }
    const vectors = msg.keys.map((k) => cached.get(k) ?? fresh.get(k) ?? new Float32Array(0));
    post(
      { type: 'result', id: msg.id, keys: msg.keys, vectors, cached: cached.size },
      vectors.map((v) => v.buffer)
    );
  } catch (err) {
    post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
