/**
 * On-Device Turkish & Multilingual Neural TTS Engine (Harfiyen-compatible ONNX stack)
 *
 * Models supported directly in the browser (100% private, zero API key):
 * 1. `ema-lightning-tr` — ozcancelik/ema-lightning-onnx (48 kHz studio Turkish neural TTS,
 *    ~26 MB total, Rust normalizer.wasm + text.onnx + fp16/sound.onnx + decoder.onnx,
 *    cached permanently in browser Cache Storage).
 * 2. `supertonic-onnx` — onnx-community/Supertonic-TTS-ONNX via @huggingface/transformers.
 */

export type LocalTurkishTtsModelId = 'ema-lightning-tr' | 'supertonic-onnx';

const EMA_BASE_URL = 'https://huggingface.co/ozcancelik/ema-lightning-onnx/resolve/main/';
const EMA_CACHE_NAME = 'clipcut-ema-tr-onnx-v1';

interface EmaMeta {
  vocab?: Record<string, number>;
  char2id?: Record<string, number>;
  sample_rate?: number;
  latent_dim?: number;
  hop_length?: number;
  pad_id?: number;
  bos_id?: number;
  eos_id?: number;
  [key: string]: unknown;
}

interface EmaLoadedBundle {
  ort: typeof import('onnxruntime-web');
  meta: EmaMeta;
  textSess: import('onnxruntime-web').InferenceSession;
  soundSess: import('onnxruntime-web').InferenceSession;
  decoderSess: import('onnxruntime-web').InferenceSession;
  normalizeFn: ((text: string) => string) | null;
  providerUsed: 'webgpu' | 'wasm';
}

let emaBundlePromise: Promise<EmaLoadedBundle> | null = null;
let supertonicPipePromise: Promise<unknown> | null = null;

function encodeMonoFloat32ToWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function fetchCachedBytes(
  filePath: string,
  onProgress?: (label: string) => void
): Promise<ArrayBuffer> {
  const url = `${EMA_BASE_URL}${filePath}`;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(EMA_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) {
        return await hit.arrayBuffer();
      }
      onProgress?.(`EMA Türkçe model indiriliyor: ${filePath}...`);
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} (${filePath})`);
      await cache.put(url, resp.clone());
      return await resp.arrayBuffer();
    } catch {
      // Fall back to direct fetch if Cache Storage is unavailable in iframe
    }
  }
  onProgress?.(`EMA Türkçe model indiriliyor: ${filePath}...`);
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} (${filePath})`);
  return await resp.arrayBuffer();
}

// Pure-TS Turkish text normalizer fallback (numbers, percentages, times, abbreviations)
const TR_ONES = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const TR_TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];

function turkishIntToWords(n: number): string {
  if (!Number.isFinite(n) || n < 0) return String(n);
  if (n === 0) return 'sıfır';
  if (n >= 1_000_000) return String(n);
  const parts: string[] = [];
  const thousands = Math.floor(n / 1000);
  const rem = n % 1000;
  if (thousands > 0) {
    parts.push(thousands === 1 ? 'bin' : `${turkishIntToWords(thousands)} bin`);
  }
  const hundreds = Math.floor(rem / 100);
  const tensRem = rem % 100;
  if (hundreds > 0) {
    parts.push(hundreds === 1 ? 'yüz' : `${TR_ONES[hundreds]} yüz`);
  }
  const t = Math.floor(tensRem / 10);
  const o = tensRem % 10;
  if (t > 0) parts.push(TR_TENS[t]);
  if (o > 0) parts.push(TR_ONES[o]);
  return parts.join(' ').trim();
}

function normalizeTurkishTextFallback(raw: string): string {
  let out = raw
    .replace(/%(\d+)/g, (_, d: string) => `yüzde ${turkishIntToWords(Number(d))}`)
    .replace(/(\d{1,2}):(\d{2})/g, (_, h: string, m: string) => {
      const hh = turkishIntToWords(Number(h));
      const mm = Number(m) === 0 ? '' : ` ${turkishIntToWords(Number(m))}`;
      return `${hh}${mm}`;
    })
    .replace(/\b(\d{1,6})\b/g, (_, d: string) => turkishIntToWords(Number(d)))
    .replace(/\bDr\./gi, 'doktor')
    .replace(/\bProf\./gi, 'profesör')
    .replace(/\bTL\b/g, 'türk lirası')
    .replace(/\s+/g, ' ')
    .trim();
  if (out && !/[.!?…]$/.test(out)) out += '.';
  return out;
}

async function tryInitRustNormalizerWasm(
  wasmBytes: ArrayBuffer
): Promise<((text: string) => string) | null> {
  try {
    const inst = await WebAssembly.instantiate(wasmBytes, {});
    const exp = inst.instance.exports as Record<string, unknown>;
    const memory = exp.memory as WebAssembly.Memory | undefined;
    const alloc = exp.alloc as ((size: number) => number) | undefined;
    const dealloc = exp.dealloc as ((ptr: number, size: number) => void) | undefined;
    const normalize = exp.normalize as ((ptr: number, len: number) => bigint | number) | undefined;
    if (!memory || !alloc || !normalize) return null;

    const encoder = new TextEncoder();
    const decoder = new TextDecoder('utf-8');

    return (input: string) => {
      try {
        const bytes = encoder.encode(input);
        const inPtr = alloc(bytes.length);
        new Uint8Array(memory.buffer, inPtr, bytes.length).set(bytes);
        const packed = normalize(inPtr, bytes.length);
        if (dealloc) dealloc(inPtr, bytes.length);
        let outPtr = 0;
        let outLen = 0;
        if (typeof packed === 'bigint') {
          outPtr = Number(packed >> 32n);
          outLen = Number(packed & 0xffffffffn);
        } else {
          return normalizeTurkishTextFallback(input);
        }
        if (outPtr <= 0 || outLen <= 0 || outPtr + outLen > memory.buffer.byteLength) {
          return normalizeTurkishTextFallback(input);
        }
        const resStr = decoder.decode(new Uint8Array(memory.buffer, outPtr, outLen));
        if (dealloc) dealloc(outPtr, outLen);
        return resStr.trim() || normalizeTurkishTextFallback(input);
      } catch {
        return normalizeTurkishTextFallback(input);
      }
    };
  } catch {
    return null;
  }
}

async function loadEmaLightningBundle(
  onProgress?: (label: string) => void
): Promise<EmaLoadedBundle> {
  if (emaBundlePromise) return emaBundlePromise;

  emaBundlePromise = (async () => {
    onProgress?.('ONNX Runtime (Türkçe 48kHz EMA) hazırlanıyor...');
    const ort = await import('onnxruntime-web');

    // Configure wasm paths safely via jsdelivr CDN matching installed ort version if bundled wasm isn't adjacent
    if (ort.env?.wasm) {
      ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 2);
      ort.env.wasm.simd = true;
    }

    const [metaBuf, textBuf, decoderBuf] = await Promise.all([
      fetchCachedBytes('meta.json', onProgress),
      fetchCachedBytes('text.onnx', onProgress),
      fetchCachedBytes('decoder.onnx', onProgress),
    ]);

    let soundBuf: ArrayBuffer;
    try {
      soundBuf = await fetchCachedBytes('fp16/sound.onnx', onProgress);
    } catch {
      soundBuf = await fetchCachedBytes('sound.onnx', onProgress);
    }

    let normalizeFn: ((text: string) => string) | null = null;
    try {
      const normWasm = await fetchCachedBytes('normalizer.wasm', onProgress);
      normalizeFn = await tryInitRustNormalizerWasm(normWasm);
    } catch {
      normalizeFn = null;
    }

    const meta = JSON.parse(new TextDecoder().decode(metaBuf)) as EmaMeta;

    const createSess = async (buf: ArrayBuffer, eps: string[]) =>
      await ort.InferenceSession.create(new Uint8Array(buf), {
        executionProviders: eps as never,
      });

    let providerUsed: 'webgpu' | 'wasm' = 'wasm';
    let textSess: import('onnxruntime-web').InferenceSession;
    let soundSess: import('onnxruntime-web').InferenceSession;
    let decoderSess: import('onnxruntime-web').InferenceSession;

    onProgress?.('EMA Türkçe sinir ağı oturumları başlatılıyor...');
    const hasGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
    if (hasGpu) {
      try {
        [textSess, soundSess, decoderSess] = await Promise.all([
          createSess(textBuf, ['webgpu', 'wasm']),
          createSess(soundBuf, ['webgpu', 'wasm']),
          createSess(decoderBuf, ['webgpu', 'wasm']),
        ]);
        providerUsed = 'webgpu';
      } catch {
        [textSess, soundSess, decoderSess] = await Promise.all([
          createSess(textBuf, ['wasm']),
          createSess(soundBuf, ['wasm']),
          createSess(decoderBuf, ['wasm']),
        ]);
      }
    } else {
      [textSess, soundSess, decoderSess] = await Promise.all([
        createSess(textBuf, ['wasm']),
        createSess(soundBuf, ['wasm']),
        createSess(decoderBuf, ['wasm']),
      ]);
    }

    return {
      ort,
      meta,
      textSess,
      soundSess,
      decoderSess,
      normalizeFn,
      providerUsed,
    };
  })().catch((err) => {
    emaBundlePromise = null;
    throw err;
  });

  return emaBundlePromise;
}

// Deterministic Mulberry32 PRNG + Box-Muller Gaussian noise for consistent speaker timbre
function createGaussianRng(seed: number): () => number {
  let a = (seed >>> 0) || 1337;
  const nextU = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    const u1 = Math.max(1e-7, nextU());
    const u2 = nextU();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
}

function tokenizeTurkishForEma(text: string, meta: EmaMeta): BigInt64Array {
  const map = meta.char2id || meta.vocab || {};
  const lowered = text.toLocaleLowerCase('tr-TR').trim();
  const ids: bigint[] = [];
  if (typeof meta.bos_id === 'number') ids.push(BigInt(meta.bos_id));
  for (const ch of lowered) {
    if (ch in map) {
      ids.push(BigInt(map[ch]));
    } else if (ch === '’' && "'" in map) {
      ids.push(BigInt(map["'"]));
    } else if (/\s/.test(ch) && ' ' in map) {
      ids.push(BigInt(map[' ']));
    }
  }
  if (typeof meta.eos_id === 'number') ids.push(BigInt(meta.eos_id));
  if (ids.length === 0) ids.push(0n);
  return BigInt64Array.from(ids);
}

function splitIntoChunks(text: string, maxChars = 165): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean ? [clean] : [];
  const sentences = clean.split(/(?<=[.!?…])\s+/);
  const chunks: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if (!cur) {
      cur = s;
    } else if (cur.length + 1 + s.length <= maxChars) {
      cur = `${cur} ${s}`;
    } else {
      chunks.push(cur);
      cur = s;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

async function synthesizeChunkWithEma(
  bundle: EmaLoadedBundle,
  sentence: string,
  speed: number,
  seed: number
): Promise<Float32Array> {
  const { ort, meta, textSess, soundSess, decoderSess, normalizeFn } = bundle;
  const normalized = normalizeFn ? normalizeFn(sentence) : normalizeTurkishTextFallback(sentence);
  const tokenIds = tokenizeTurkishForEma(normalized, meta);
  const seqLen = tokenIds.length;

  // Step 1: Text Encoder (text.onnx)
  const textInputName = textSess.inputNames[0] || 'input_ids';
  const textFeeds: Record<string, import('onnxruntime-web').Tensor> = {
    [textInputName]: new ort.Tensor('int64', tokenIds, [1, seqLen]),
  };
  if (textSess.inputNames.includes('input_lengths') || textSess.inputNames.includes('lengths')) {
    const lenKey = textSess.inputNames.includes('input_lengths') ? 'input_lengths' : 'lengths';
    textFeeds[lenKey] = new ort.Tensor('int64', BigInt64Array.from([BigInt(seqLen)]), [1]);
  }
  if (textSess.inputNames.includes('speed')) {
    textFeeds.speed = new ort.Tensor('float32', Float32Array.from([speed]), [1]);
  }
  const textOut = await textSess.run(textFeeds);

  // Step 2: Sound Flow / Diffusion (sound.onnx)
  const soundFeeds: Record<string, import('onnxruntime-web').Tensor> = {};
  const rng = createGaussianRng(seed);
  const textOutEntries = Object.entries(textOut);

  // Map outputs from textSess into soundSess inputs by matching name or positional fallback
  let latentFrames = Math.max(24, Math.round((seqLen * 5.2) / Math.max(0.5, speed)));
  const durTensor = textOut.duration || textOut.durations || textOut.n_frames || textOut.lengths;
  if (durTensor && durTensor.data) {
    const dArr = durTensor.data as Float32Array | BigInt64Array | Int32Array;
    if (dArr.length === 1) {
      latentFrames = Math.max(12, Math.round(Number(dArr[0]) / Math.max(0.5, speed)));
    } else if (dArr.length > 1) {
      let sum = 0;
      for (let i = 0; i < dArr.length; i++) sum += Number(dArr[i]);
      if (sum > 4) latentFrames = Math.max(12, Math.round(sum / Math.max(0.5, speed)));
    }
  }

  for (const inName of soundSess.inputNames) {
    if (inName in textOut) {
      soundFeeds[inName] = textOut[inName];
    } else if (/noise|z|latent/i.test(inName)) {
      const latentDim = Number(meta.latent_dim) || 64;
      const noise = new Float32Array(latentDim * latentFrames);
      for (let i = 0; i < noise.length; i++) noise[i] = rng();
      soundFeeds[inName] = new ort.Tensor('float32', noise, [1, latentDim, latentFrames]);
    } else if (/speed/i.test(inName)) {
      soundFeeds[inName] = new ort.Tensor('float32', Float32Array.from([speed]), [1]);
    } else if (/mask/i.test(inName)) {
      const mask = new Float32Array(latentFrames).fill(1);
      soundFeeds[inName] = new ort.Tensor('float32', mask, [1, 1, latentFrames]);
    } else if (textOutEntries.length > 0) {
      soundFeeds[inName] = textOutEntries[0][1];
    }
  }

  const soundOut = await soundSess.run(soundFeeds);

  // Step 3: Neural Vocoder / Decoder (decoder.onnx) -> 48 kHz waveform
  const decInputName = decoderSess.inputNames[0];
  const firstSoundTensor = soundOut[decInputName] || Object.values(soundOut)[0];
  const decOut = await decoderSess.run({ [decInputName]: firstSoundTensor });
  const wavTensor = Object.values(decOut)[0];
  const rawAudio = wavTensor.data as Float32Array;

  // Normalize gentle peak headroom (-1 dBFS)
  let peak = 0.001;
  for (let i = 0; i < rawAudio.length; i++) {
    const a = Math.abs(rawAudio[i]);
    if (a > peak) peak = a;
  }
  const gain = peak > 0.92 ? 0.9 / peak : 1.0;
  const out = new Float32Array(rawAudio.length);
  for (let i = 0; i < rawAudio.length; i++) {
    out[i] = rawAudio[i] * gain;
  }
  return out;
}

export interface LocalTurkishTtsResult {
  audioBase64: string;
  mimeType: string;
  sampleRate: number;
  modelUsed: string;
  voiceName: string;
}

export async function synthesizeLocalTurkishTts(params: {
  text: string;
  model?: LocalTurkishTtsModelId;
  speed?: number;
  seed?: number;
  onProgress?: (label: string) => void;
}): Promise<LocalTurkishTtsResult> {
  const { text, model = 'ema-lightning-tr', speed = 1.0, seed = 42, onProgress } = params;
  const cleaned = text.trim();
  if (!cleaned) {
    throw new Error('Seslendirilecek metin boş olamaz.');
  }

  // Model 2: Supertonic ONNX via @huggingface/transformers
  if (model === 'supertonic-onnx') {
    onProgress?.('Supertonic ONNX (Yerel TTS) modeli yükleniyor...');
    if (!supertonicPipePromise) {
      supertonicPipePromise = (async () => {
        const { pipeline } = await import('@huggingface/transformers');
        return await pipeline('text-to-speech', 'onnx-community/Supertonic-TTS-ONNX', {
          dtype: 'fp32',
        } as never);
      })().catch((err) => {
        supertonicPipePromise = null;
        throw err;
      });
    }
    const ttsPipe = (await supertonicPipePromise) as (
      input: string,
      opts?: Record<string, unknown>
    ) => Promise<{ audio: Float32Array; sampling_rate: number }>;
    onProgress?.('Supertonic ONNX ile ses üretiliyor...');
    const res = await ttsPipe(cleaned);
    const sr = res.sampling_rate || 24000;
    const wavBuf = encodeMonoFloat32ToWav(res.audio, sr);
    return {
      audioBase64: arrayBufferToBase64(wavBuf),
      mimeType: 'audio/wav',
      sampleRate: sr,
      modelUsed: 'onnx-community/Supertonic-TTS-ONNX',
      voiceName: 'Supertonic (Yerel ONNX)',
    };
  }

  // Model 1 (Default): EMA Lightning 48kHz Pure Turkish ONNX
  const bundle = await loadEmaLightningBundle(onProgress);
  const sampleRate = Number(bundle.meta.sample_rate) || 48000;
  const chunks = splitIntoChunks(cleaned, 165);
  const pauseSamples = Math.round(sampleRate * 0.18);
  const parts: Float32Array[] = [];
  let totalSamples = 0;

  for (let i = 0; i < chunks.length; i++) {
    onProgress?.(
      chunks.length > 1
        ? `EMA 48kHz Türkçe üretiliyor (${i + 1}/${chunks.length})...`
        : 'EMA 48kHz Türkçe ses üretiliyor...'
    );
    const pcm = await synthesizeChunkWithEma(
      bundle,
      chunks[i],
      Math.max(0.75, Math.min(1.4, speed)),
      seed
    );
    parts.push(pcm);
    totalSamples += pcm.length + (i < chunks.length - 1 ? pauseSamples : 0);
  }

  const merged = new Float32Array(totalSamples);
  let cursor = 0;
  for (let i = 0; i < parts.length; i++) {
    merged.set(parts[i], cursor);
    cursor += parts[i].length;
    if (i < parts.length - 1) cursor += pauseSamples;
  }

  const wavBuf = encodeMonoFloat32ToWav(merged, sampleRate);
  return {
    audioBase64: arrayBufferToBase64(wavBuf),
    mimeType: 'audio/wav',
    sampleRate,
    modelUsed: `ozcancelik/ema-lightning-onnx (${bundle.providerUsed})`,
    voiceName: 'EMA Türkçe 48kHz (Yerel)',
  };
}
