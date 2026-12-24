// Main-thread side of the meaning index. Owns the worker, keeps vectors in
// memory, indexes new text in small batches when the browser is idle, and
// answers meaning-based searches for the chat agent.
import { buildSemanticDocs, hashText, IndexLine, IndexScene, rankDocs, SemanticDoc, SemanticHit } from './semanticIndex';

export type SemanticStatus = 'off' | 'idle' | 'downloading' | 'indexing' | 'ready' | 'error';

export interface SemanticState {
  enabled: boolean;
  status: SemanticStatus;
  /** Model download percent while status is 'downloading'. */
  progress: number;
  indexed: number;
  total: number;
  error?: string;
}

const ENABLED_KEY = 'clipcut_semantic_enabled';
const BATCH = 12;
const SYNC_DEBOUNCE_MS = 2500;

type Pending = { resolve: (v: { keys: string[]; vectors: Float32Array[] }) => void; reject: (e: Error) => void };

function readEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== '0';
  } catch {
    return true;
  }
}

function whenIdle(): Promise<void> {
  return new Promise((resolve) => {
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
    if (w.requestIdleCallback) w.requestIdleCallback(() => resolve(), { timeout: 1500 });
    else setTimeout(resolve, 50);
  });
}

class SemanticIndexClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private docs: SemanticDoc[] = [];
  private vectors = new Map<string, Float32Array>();
  private listeners = new Set<(s: SemanticState) => void>();
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private needsResync = false;
  private generation = 0;
  state: SemanticState = { enabled: readEnabled(), status: 'idle', progress: 0, indexed: 0, total: 0 };

  constructor() {
    if (!this.state.enabled) this.state.status = 'off';
  }

  subscribe(fn: (s: SemanticState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<SemanticState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l(this.state));
  }

  setEnabled(enabled: boolean) {
    try {
      localStorage.setItem(ENABLED_KEY, enabled ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (!enabled) {
      this.generation++;
      this.worker?.terminate();
      this.worker = null;
      this.pending.forEach((p) => p.reject(new Error('disabled')));
      this.pending.clear();
      this.set({ enabled: false, status: 'off' });
    } else {
      this.set({ enabled: true, status: 'idle', error: undefined });
      this.scheduleIndexing(0);
    }
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./semanticWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent) => {
        const m = ev.data as
          | { type: 'progress'; progress: number }
          | { type: 'ready' }
          | { type: 'result'; id: number; keys: string[]; vectors: Float32Array[] }
          | { type: 'error'; id: number; message: string };
        if (m.type === 'progress') this.set({ status: 'downloading', progress: m.progress });
        else if (m.type === 'ready') this.set({ status: this.running ? 'indexing' : 'ready', progress: 100 });
        else if (m.type === 'result') {
          this.pending.get(m.id)?.resolve(m);
          this.pending.delete(m.id);
        } else if (m.type === 'error') {
          this.pending.get(m.id)?.reject(new Error(m.message));
          this.pending.delete(m.id);
        }
      };
      this.worker.onerror = (e) => {
        this.pending.forEach((p) => p.reject(new Error(e.message || 'worker error')));
        this.pending.clear();
      };
    }
    return this.worker;
  }

  private embed(kind: 'query' | 'passage', keys: string[], texts: string[]) {
    const id = ++this.seq;
    const worker = this.ensureWorker();
    return new Promise<{ keys: string[]; vectors: Float32Array[] }>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ type: 'embed', id, kind, keys, texts });
    });
  }

  /** Vectors for any texts, for analyses that search by meaning on their own. */
  async embedTexts(kind: 'query' | 'passage', texts: string[]): Promise<Float32Array[]> {
    if (!this.state.enabled) throw new Error('Meaning search is turned off.');
    const vectors: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const part = texts.slice(i, i + BATCH);
      const r = await this.embed(kind, part.map((t) => hashText(`${kind}|${t}`)), part);
      vectors.push(...r.vectors);
    }
    return vectors;
  }

  /** Called whenever the transcript or scene analyses change. Cheap: real work is debounced. */
  sync(lines: IndexLine[], scenes: IndexScene[]) {
    const docs = buildSemanticDocs(lines, scenes);
    const seen = new Set<string>();
    this.docs = docs.filter((d) => (seen.has(d.key) ? false : (seen.add(d.key), true)));
    const keys = new Set(this.docs.map((d) => d.key));
    for (const k of [...this.vectors.keys()]) if (!keys.has(k)) this.vectors.delete(k);
    const indexedCount = this.docs.filter((d) => this.vectors.has(d.key)).length;
    if (!this.state.enabled) {
      this.set({ total: this.docs.length, indexed: indexedCount, status: 'off' });
      return;
    }
    if (this.docs.length === 0) {
      this.set({ total: 0, indexed: 0, status: 'idle', error: undefined });
      return;
    }
    if (indexedCount === this.docs.length) {
      this.set({ total: this.docs.length, indexed: indexedCount, status: 'ready', error: undefined });
      return;
    }
    this.set({ total: this.docs.length, indexed: indexedCount });
    this.scheduleIndexing(SYNC_DEBOUNCE_MS);
  }

  /** Immediately trigger indexing (used by manual "Şimdi İndeksle" button in UI). */
  reindexNow(forceReset = false) {
    if (!this.state.enabled) {
      this.setEnabled(true);
    }
    if (forceReset) {
      this.vectors.clear();
      this.set({ indexed: 0, error: undefined });
    } else {
      this.set({ error: undefined });
    }
    if (this.docs.length === 0) {
      this.set({ status: 'idle', total: 0, indexed: 0 });
      return;
    }
    this.scheduleIndexing(0);
  }

  private scheduleIndexing(delay: number) {
    if (!this.state.enabled || this.docs.length === 0) {
      if (this.state.enabled && this.docs.length === 0) this.set({ status: 'idle' });
      return;
    }
    if (this.running) {
      this.needsResync = true;
      return;
    }
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.runIndexing(), delay);
  }

  private async runIndexing() {
    if (this.running || !this.state.enabled) return;
    this.running = true;
    this.needsResync = false;
    const gen = this.generation;
    try {
      for (;;) {
        const todo = this.docs.filter((d) => !this.vectors.has(d.key)).slice(0, BATCH);
        if (todo.length === 0) break;
        if (this.state.status !== 'downloading') this.set({ status: 'indexing' });
        await whenIdle();
        const r = await this.embed('passage', todo.map((d) => d.key), todo.map((d) => d.text));
        if (gen !== this.generation) return;
        r.keys.forEach((k, i) => this.vectors.set(k, r.vectors[i]));
        this.set({ indexed: this.docs.filter((d) => this.vectors.has(d.key)).length });
      }
      if (gen === this.generation) {
        this.set({ status: this.docs.length > 0 ? 'ready' : 'idle', error: undefined });
      }
    } catch (err) {
      if (gen === this.generation) this.set({ status: 'error', error: err instanceof Error ? err.message : String(err) });
    } finally {
      this.running = false;
      if (this.needsResync && gen === this.generation && this.state.enabled) {
        this.needsResync = false;
        this.scheduleIndexing(150);
      }
    }
  }

  /** Meaning search; returns what is indexed so far plus coverage so the agent knows. */
  async search(query: string, k = 12): Promise<{ hits: SemanticHit[]; indexed: number; total: number; status: SemanticStatus; error?: string }> {
    const base = { indexed: this.state.indexed, total: this.state.total, status: this.state.status };
    if (!this.state.enabled) return { hits: [], ...base };
    if (this.vectors.size === 0) {
      // Nothing indexed yet: kick indexing and report, rather than blocking the chat.
      this.scheduleIndexing(0);
      return { hits: [], ...base, error: this.state.error };
    }
    const r = await this.embed('query', [`q:${query}`], [query]);
    const ranked = rankDocs(r.vectors[0], this.docs, this.vectors, { k, minScore: 0.7 });
    // e5 scores sit in a narrow band: keep only hits close to the best one.
    const best = ranked[0]?.score ?? 0;
    return { hits: ranked.filter((h) => h.score >= best - 0.08), ...base };
  }

  /** Whether meaning search can answer right now without waiting on indexing. */
  isReady(): boolean {
    return this.state.enabled && this.vectors.size > 0;
  }

  /** Meaning search over scene documents only (one per analyzed asset); raw cosine scores. */
  async searchScenes(query: string, k = 6): Promise<SemanticHit[]> {
    if (!this.isReady()) return [];
    const scenes = this.docs.filter((d) => d.kind === 'scene');
    if (scenes.length === 0) return [];
    const r = await this.embed('query', [`q:${query}`], [query]);
    return rankDocs(r.vectors[0], scenes, this.vectors, { k, minScore: 0.6 });
  }
}

let instance: SemanticIndexClient | null = null;
export function getSemanticIndex(): SemanticIndexClient {
  if (!instance) instance = new SemanticIndexClient();
  return instance;
}
