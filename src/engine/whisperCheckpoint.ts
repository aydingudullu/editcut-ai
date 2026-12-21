// Lightweight IndexedDB checkpoint store for long local Whisper transcriptions.
// Allows 2-hour match videos to resume right where they left off after a tab reload or crash.

export interface WhisperCheckpointSegment {
  segIdx: number;
  text?: string;
  chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
  timestampMode: 'word' | 'chunk' | 'none';
}

export interface WhisperCheckpointRecord {
  key: string;
  modelId: string;
  language: string;
  segmentCount: number;
  durationSec: number;
  detectedLanguageCode: string | null;
  updatedAt: number;
  segments: WhisperCheckpointSegment[];
}

const DB_NAME = 'clipcut_whisper_checkpoints_v1';
const STORE_NAME = 'checkpoints';
const CHECKPOINT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CHECKPOINTS = 8;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCheckpointDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

/** Builds a fast, deterministic audio + model + segment-layout signature for checkpoint matching. */
export function buildWhisperCheckpointKey(params: {
  cacheKey?: string;
  modelId: string;
  language: string;
  durationSec: number;
  segmentCount: number;
  pcm: Float32Array;
}): string {
  const { cacheKey, modelId, language, durationSec, segmentCount, pcm } = params;
  // Sample 16 deterministic points across PCM so even unnamed blobs get a reliable fingerprint.
  let hash = 2166136261;
  const len = pcm.length;
  const stride = Math.max(1, Math.floor(len / 16));
  for (let i = 0; i < len; i += stride) {
    const q = Math.round(pcm[i] * 32767) & 0xffff;
    hash ^= q;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const idPart = (cacheKey ?? 'pcm').slice(0, 64);
  return `wcp:${idPart}:${modelId}:${language}:${Math.round(durationSec * 10)}:${segmentCount}:${hash.toString(36)}`;
}

export async function loadWhisperCheckpoint(
  key: string,
  expectedSegmentCount: number
): Promise<WhisperCheckpointRecord | null> {
  const db = await openCheckpointDb();
  if (!db) return null;
  try {
    const rec = await new Promise<WhisperCheckpointRecord | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as WhisperCheckpointRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    if (!rec) return null;
    if (Date.now() - rec.updatedAt > CHECKPOINT_TTL_MS) {
      await deleteWhisperCheckpoint(key);
      return null;
    }
    if (rec.segmentCount !== expectedSegmentCount || !Array.isArray(rec.segments)) {
      return null;
    }
    return rec;
  } catch {
    return null;
  }
}

export async function saveWhisperCheckpoint(record: WhisperCheckpointRecord): Promise<void> {
  const db = await openCheckpointDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });

    // Evict stale or excess checkpoints to keep IndexedDB tidy.
    const all = await new Promise<WhisperCheckpointRecord[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as WhisperCheckpointRecord[]) ?? []);
      req.onerror = () => resolve([]);
    });
    const now = Date.now();
    const toDelete = all
      .filter((r) => now - r.updatedAt > CHECKPOINT_TTL_MS)
      .map((r) => r.key);
    const fresh = all
      .filter((r) => now - r.updatedAt <= CHECKPOINT_TTL_MS)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    if (fresh.length > MAX_CHECKPOINTS) {
      for (const extra of fresh.slice(MAX_CHECKPOINTS)) {
        toDelete.push(extra.key);
      }
    }
    if (toDelete.length > 0) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const k of toDelete) store.delete(k);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch {
    // Checkpoint persistence is best-effort; never fail transcription over quota/privacy errors.
  }
}

export async function deleteWhisperCheckpoint(key: string): Promise<void> {
  const db = await openCheckpointDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
