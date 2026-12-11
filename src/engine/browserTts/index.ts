/**
 * Free Turkish voices that run entirely in the browser (onnxruntime-web, WebAssembly).
 * Each model downloads once on first use, is kept in Cache Storage, and then works offline.
 *
 * - EMA Lightning (ozcancelik/ema-lightning-onnx, Apache-2.0)
 * - Antalia-2 Mini (PatientDesk AI, Hugging Face Space cloud0day3/antalia-mini, Apache-2.0)
 * - Ahenk Cep (ozgurguler/ahenk-cep-tr, weights CC BY 4.0, code Apache-2.0)
 *
 * All three are single-voice models: speakers are told apart by pitch (semitones) and seed.
 * Sources and licenses: NOTICE.md in this folder.
 */

import type { InferenceSession } from 'onnxruntime-web';
import type { AhenkManifest } from './ahenkCep';
import type { EmaMeta } from './ema';
import type { Ort } from './types';

export {
  BROWSER_TTS_MODELS,
  browserTtsModelInfo,
  isBrowserTtsModel,
  type BrowserTtsModelId,
  type BrowserTtsModelInfo,
} from './models';
import { browserTtsModelInfo, type BrowserTtsModelId } from './models';

const EMA_BASE = 'https://huggingface.co/ozcancelik/ema-lightning-onnx/resolve/main/';
const ANTALIA_BASE = 'https://huggingface.co/spaces/cloud0day3/antalia-mini/resolve/main/';
const AHENK_BASE = 'https://huggingface.co/ozgurguler/ahenk-cep-tr/resolve/main/onnx/';
const CACHE_NAME = 'clipcut-browser-tts-v2';

export type ProgressFn = (label: string) => void;

const mb = (n: number) => (n / 1e6).toFixed(1);

async function openCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null; // private mode or blocked storage: download every time
  }
}

/** Download progress for several files at once, reported as "x / y MB". */
class DownloadMeter {
  private loaded = 0;
  private lastReport = 0;
  constructor(
    private readonly name: string,
    private readonly total: number,
    private readonly onProgress?: ProgressFn
  ) {}

  add(n: number) {
    this.loaded += n;
    const now = Date.now();
    if (now - this.lastReport < 250 && this.loaded < this.total) return;
    this.lastReport = now;
    if (this.total > 0) {
      this.onProgress?.(`${this.name} indiriliyor (ilk kullanım): ${mb(Math.min(this.loaded, this.total))} / ${mb(this.total)} MB`);
    }
  }
}

/** One file: from Cache Storage when present, otherwise downloaded once and stored. */
async function fetchFile(cache: Cache | null, url: string, meter?: DownloadMeter): Promise<Uint8Array> {
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit) return new Uint8Array(await hit.arrayBuffer());
    } catch {
      /* fall through to the network */
    }
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url.split('/').pop()}`);
  const parts: Uint8Array[] = [];
  let size = 0;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
      meter?.add(value.length);
    }
  } else {
    const all = new Uint8Array(await res.arrayBuffer());
    parts.push(all);
    size = all.length;
    meter?.add(size);
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const p of parts) {
    buf.set(p, off);
    off += p.length;
  }
  if (cache) {
    try {
      await cache.put(url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } }));
    } catch {
      /* storage full: works, just not cached */
    }
  }
  return buf;
}

async function fetchJson<T>(cache: Cache | null, url: string): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await fetchFile(cache, url))) as T;
}

let ortPromise: Promise<Ort> | null = null;
function loadOrt(): Promise<Ort> {
  if (!ortPromise) {
    ortPromise = import('onnxruntime-web')
      .then((ort) => {
        if (ort.env?.wasm) {
          ort.env.wasm.numThreads = Math.min(4, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2);
        }
        return ort as Ort;
      })
      .catch((err) => {
        ortPromise = null;
        throw err;
      });
  }
  return ortPromise;
}

const SESSION_OPTIONS = {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
  logSeverityLevel: 3,
} as const;

async function session(ort: Ort, bytes: Uint8Array): Promise<InferenceSession> {
  return ort.InferenceSession.create(bytes, SESSION_OPTIONS as unknown as InferenceSession.SessionOptions);
}

export interface BrowserVoice {
  /** The text as 48 kHz mono audio. `speed` above 1 speaks faster. */
  speak(text: string, speed: number, seed: number, onProgress?: ProgressFn): Promise<Float32Array>;
  sampleRate: number;
  modelUsed: string;
}

// ---------- EMA Lightning ----------

async function loadEma(onProgress?: ProgressFn): Promise<BrowserVoice> {
  const [ort, { Ema, loadNormalizer }] = await Promise.all([loadOrt(), import('./ema')]);
  const cache = await openCache();
  const files = ['text.onnx', 'fp16/sound.onnx', 'decoder.onnx', 'normalizer.wasm'];
  const meter = new DownloadMeter('EMA Lightning', 27_700_000, onProgress);
  const meta = await fetchJson<EmaMeta>(cache, `${EMA_BASE}meta.json`);
  const [text, sound, decoder, normalizer] = await Promise.all(files.map((f) => fetchFile(cache, EMA_BASE + f, meter)));
  onProgress?.('EMA Lightning hazırlanıyor...');
  const engine = new Ema(
    ort,
    meta,
    { text: await session(ort, text), sound: await session(ort, sound), decoder: await session(ort, decoder) },
    await loadNormalizer(normalizer)
  );
  return {
    speak: (t, speed, seed) => engine.speak(t, speed, seed),
    sampleRate: 48000,
    modelUsed: 'ozcancelik/ema-lightning-onnx',
  };
}

// ---------- Antalia-2 Mini ----------

async function loadAntalia(onProgress?: ProgressFn): Promise<BrowserVoice> {
  const ort = await loadOrt();
  const cache = await openCache();
  const [{ Engine, PRECISIONS, speak }, { createFrontend, decodeAsset }] = await Promise.all([
    import('./antaliaMini/tts.js'),
    import('./antaliaMini/frontend.js'),
  ]);
  const manifest = await fetchJson<import('./antaliaMini/tts.js').AntaliaManifest>(
    cache,
    `${ANTALIA_BASE}models/manifest.json`
  );
  const precision = PRECISIONS.mixed;
  const graphs = ['text', 'cond', 'flow', 'vocoder'] as const;
  const names = graphs.map((g) => `${g}${precision[g]}.onnx`);
  const total = names.reduce((n, name) => n + (manifest.files[name]?.bytes ?? 0), 0) + 561_000;
  const meter = new DownloadMeter('Antalia Mini', total, onProgress);
  const url = (name: string) => {
    const sha = manifest.files[name]?.sha256;
    return `${ANTALIA_BASE}models/${name}${sha ? `?v=${sha}` : ''}`;
  };
  const [buffers, feBytes] = await Promise.all([
    Promise.all(names.map((n) => fetchFile(cache, url(n), meter))),
    fetchFile(cache, `${ANTALIA_BASE}assets/frontend-data.json.gz`, meter),
  ]);
  onProgress?.('Antalia Mini hazırlanıyor...');
  const fe = createFrontend(await decodeAsset(feBytes));
  fe.warmup();
  const engine = await Engine.create(
    ort,
    { text: buffers[0], cond: buffers[1], flow: buffers[2], vocoder: buffers[3] },
    manifest,
    ['wasm']
  );
  return {
    async speak(t, speed, seed, progress) {
      const out: Float32Array[] = [];
      for await (const piece of speak(engine, fe.modelText(t), { seed, speed: engine.defaults.speed * speed })) {
        out.push(piece.audio);
        if (piece.count > 1) progress?.(`Antalia Mini: ${piece.index + 1} / ${piece.count}`);
      }
      return concat(out);
    },
    sampleRate: 48000,
    modelUsed: 'PatientDesk AI Antalia-2 Mini',
  };
}

// ---------- Ahenk Cep ----------

interface AhenkManifestFiles extends AhenkManifest {
  files: Record<string, Record<string, { file: string; bytes: number; sha256: string }>>;
}

async function loadAhenk(onProgress?: ProgressFn): Promise<BrowserVoice> {
  const [ort, { Ahenk }] = await Promise.all([loadOrt(), import('./ahenkCep')]);
  const cache = await openCache();
  const manifest = await fetchJson<AhenkManifestFiles>(cache, `${AHENK_BASE}ahenk-cep.json`);
  const graphs = ['text', 'cond', 'step', 'decoder'] as const;
  const picks = graphs.map((g) => manifest.files[g].f16);
  const meter = new DownloadMeter('Ahenk Cep', picks.reduce((n, f) => n + f.bytes, 0), onProgress);
  const buffers = await Promise.all(picks.map((f) => fetchFile(cache, `${AHENK_BASE}${f.file}?sha256=${f.sha256}`, meter)));
  onProgress?.('Ahenk Cep hazırlanıyor...');
  const [text, cond, step, decoder] = await Promise.all(buffers.map((b) => session(ort, b)));
  const engine = new Ahenk(ort, manifest, { text, cond, step, decoder });
  return {
    speak: (t, speed, seed) => engine.speak(t, speed, seed),
    sampleRate: manifest.sample_rate || 48000,
    modelUsed: 'ozgurguler/ahenk-cep-tr (CC BY 4.0)',
  };
}

function concat(parts: Float32Array[]): Float32Array {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  return all;
}

const loaders: Record<BrowserTtsModelId, (onProgress?: ProgressFn) => Promise<BrowserVoice>> = {
  'ema-lightning-tr': loadEma,
  'antalia-mini-tr': loadAntalia,
  'ahenk-cep-tr': loadAhenk,
};

const voices = new Map<BrowserTtsModelId, Promise<BrowserVoice>>();

/** The model, loaded once per page; the first call downloads it if it is not cached yet. */
export function loadBrowserVoice(id: BrowserTtsModelId, onProgress?: ProgressFn): Promise<BrowserVoice> {
  let p = voices.get(id);
  if (!p) {
    onProgress?.(`${browserTtsModelInfo(id).name} yükleniyor...`);
    p = loaders[id](onProgress).catch((err) => {
      voices.delete(id);
      throw err;
    });
    voices.set(id, p);
  }
  return p;
}
