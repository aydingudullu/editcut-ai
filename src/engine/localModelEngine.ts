import {
  AccuracyMode,
  CaptionWord,
  ComputeDeviceMode,
  LocalModelId,
  ProfanitySensitivity,
  TargetLangCode,
  TranscriptionLangCode,
  TranslationModelId,
} from '../types/studio';
import { isProfaneWord } from './harfiyenEngine';
import { extractMp4AudioTrackTo16kPcm } from './mp4AudioStreamExtractor';
import {
  getLanguageSpec,
  HARFIYEN_MODEL_SPECS,
  HARFIYEN_TRANSLATION_MODELS,
  SUPPORTED_LANGUAGES,
} from './localModelCatalog';
import {
  alignTextToTimedWords,
  alignmentCoverage,
  type AlignedToken,
  type TimedToken,
} from './wordAlignment';
import { tokenizeCaptionText } from './captionText';
import { groupCaptionWordsIntoSentences, spreadTranslationOverSentences } from './translationSentences';
import {
  detectWhisperHardware,
  planWhisperExecution,
  resolveWhisperDtype,
  type WhisperExecutionPlan,
  type WhisperTelemetry,
} from './whisperHardware';
import {
  disposeWarmWhisperWorker,
  runWhisperWorkerPool,
  type WhisperSegmentOutput,
} from './whisperWorkerPool';
import {
  detectSpeechSegmentsWithSileroVad,
  type ActiveVadEngine,
  type VadMode,
} from './sileroVad';
export type { ActiveVadEngine, VadMode };
import {
  buildWhisperCheckpointKey,
  deleteWhisperCheckpoint,
  loadWhisperCheckpoint,
  saveWhisperCheckpoint,
} from './whisperCheckpoint';

export * from './localModelCatalog';
export type { WhisperExecutionPlan, WhisperTelemetry };


export interface CachedModelStatus {
  modelId: LocalModelId;
  cached: boolean;
  cachedBytes: number;
}

export interface CachedTranslationModelStatus {
  modelId: TranslationModelId;
  cached: boolean;
  cachedBytes: number;
}

interface WhisperModelLike {
  generation_config?: {
    is_multilingual?: boolean;
    decoder_start_token_id?: number;
    lang_to_id?: Record<string, number>;
  };
  generate: (options: Record<string, unknown>) => Promise<unknown>;
}

type AsrPipeline = ((
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{
  text?: string;
  chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
}>) & {
  model?: WhisperModelLike;
  processor?: (audio: Float32Array) => Promise<{ input_features: unknown }>;
};

type TranslationPipeline = (
  text: string,
  options?: Record<string, unknown>
) => Promise<Array<{ translation_text?: string }> | { translation_text?: string }>;

const loadedPipelines = new Map<string, AsrPipeline>();
const loadedTranslationPipelines = new Map<string, TranslationPipeline>();

export function clearLoadedPipelines(): void {
  loadedPipelines.clear();
  loadedTranslationPipelines.clear();
  disposeWarmWhisperWorker();
}

export async function inspectCachedModels(): Promise<Record<LocalModelId, CachedModelStatus>> {
  const result: Record<LocalModelId, CachedModelStatus> = {
    whisper_large_v3_turbo: { modelId: 'whisper_large_v3_turbo', cached: false, cachedBytes: 0 },
    whisper_medium: { modelId: 'whisper_medium', cached: false, cachedBytes: 0 },
    whisper_turbo: { modelId: 'whisper_turbo', cached: false, cachedBytes: 0 },
    seda: { modelId: 'seda', cached: false, cachedBytes: 0 },
    mihu: { modelId: 'mihu', cached: false, cachedBytes: 0 },
    duyu: { modelId: 'duyu', cached: false, cachedBytes: 0 },
    gemini: { modelId: 'gemini', cached: true, cachedBytes: 0 },
  };

  if (typeof caches !== 'undefined') {
    try {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        if (!/transformers|onnx|huggingface|whisper|harfiyen/i.test(name)) continue;
        const cache = await caches.open(name);
        const keys = await cache.keys();
        for (const req of keys) {
          const url = req.url;
          const resp = await cache.match(req);
          const lenHeader = resp?.headers.get('content-length');
          const bytes = lenHeader ? parseInt(lenHeader, 10) || 0 : 0;

          for (const spec of HARFIYEN_MODEL_SPECS) {
            if (spec.hfModelId && url.includes(spec.hfModelId)) {
              result[spec.id].cached = true;
              result[spec.id].cachedBytes += bytes;
            }
          }
        }
      }
    } catch {
      // Cache API restricted
    }
  }

  try {
    const raw = localStorage.getItem('harfiyen_downloaded_models');
    if (raw) {
      const ids = JSON.parse(raw) as LocalModelId[];
      for (const id of ids) {
        if (result[id]) result[id].cached = true;
      }
    }
  } catch {
    // ignore
  }

  return result;
}

export async function inspectCachedTranslationModels(): Promise<
  Record<TranslationModelId, CachedTranslationModelStatus>
> {
  const result: Record<TranslationModelId, CachedTranslationModelStatus> = {
    nllb_200: { modelId: 'nllb_200', cached: false, cachedBytes: 0 },
    m2m100: { modelId: 'm2m100', cached: false, cachedBytes: 0 },
    ai_cloud: { modelId: 'ai_cloud', cached: true, cachedBytes: 0 },
  };

  if (typeof caches !== 'undefined') {
    try {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        if (!/transformers|onnx|huggingface|harfiyen/i.test(name)) continue;
        const cache = await caches.open(name);
        const keys = await cache.keys();
        for (const req of keys) {
          const url = req.url;
          const resp = await cache.match(req);
          const lenHeader = resp?.headers.get('content-length');
          const bytes = lenHeader ? parseInt(lenHeader, 10) || 0 : 0;

          for (const spec of HARFIYEN_TRANSLATION_MODELS) {
            if (spec.hfModelId && url.includes(spec.hfModelId)) {
              result[spec.id].cached = true;
              result[spec.id].cachedBytes += bytes;
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  try {
    const raw = localStorage.getItem('harfiyen_downloaded_translation_models');
    if (raw) {
      const ids = JSON.parse(raw) as TranslationModelId[];
      for (const id of ids) {
        if (result[id]) result[id].cached = true;
      }
    }
  } catch {
    // ignore
  }

  return result;
}

function markModelDownloaded(modelId: LocalModelId, downloaded: boolean) {
  try {
    const raw = localStorage.getItem('harfiyen_downloaded_models');
    const set = new Set<LocalModelId>(raw ? (JSON.parse(raw) as LocalModelId[]) : []);
    if (downloaded) set.add(modelId);
    else set.delete(modelId);
    localStorage.setItem('harfiyen_downloaded_models', JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

function markTranslationModelDownloaded(modelId: TranslationModelId, downloaded: boolean) {
  try {
    const raw = localStorage.getItem('harfiyen_downloaded_translation_models');
    const set = new Set<TranslationModelId>(raw ? (JSON.parse(raw) as TranslationModelId[]) : []);
    if (downloaded) set.add(modelId);
    else set.delete(modelId);
    localStorage.setItem('harfiyen_downloaded_translation_models', JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

export interface ModelCacheSummary {
  totalCachedBytes: number;
  totalCachedFiles: number;
  browserUsageBytes: number | null;
  browserQuotaBytes: number | null;
  cachedModelsCount: number;
}

export async function getModelCacheSummary(): Promise<ModelCacheSummary> {
  let totalCachedBytes = 0;
  let totalCachedFiles = 0;
  const cachedIds = new Set<string>();

  if (typeof caches !== 'undefined') {
    try {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        if (!/transformers|onnx|huggingface|whisper|harfiyen/i.test(name)) continue;
        const cache = await caches.open(name);
        const keys = await cache.keys();
        totalCachedFiles += keys.length;
        for (const req of keys) {
          const resp = await cache.match(req);
          const lenHeader = resp?.headers.get('content-length');
          let bytes = lenHeader ? parseInt(lenHeader, 10) || 0 : 0;
          if (!bytes && resp) {
            try {
              const blob = await resp.clone().blob();
              bytes = blob.size;
            } catch {
              bytes = 0;
            }
          }
          totalCachedBytes += bytes;
          for (const spec of HARFIYEN_MODEL_SPECS) {
            if (spec.hfModelId && req.url.includes(spec.hfModelId)) cachedIds.add(spec.id);
          }
          for (const tspec of HARFIYEN_TRANSLATION_MODELS) {
            if (tspec.hfModelId && req.url.includes(tspec.hfModelId)) cachedIds.add(tspec.id);
          }
        }
      }
    } catch {
      // Cache API restricted
    }
  }

  let browserUsageBytes: number | null = null;
  let browserQuotaBytes: number | null = null;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      browserUsageBytes = typeof est.usage === 'number' ? est.usage : null;
      browserQuotaBytes = typeof est.quota === 'number' ? est.quota : null;
    } catch {
      // ignore
    }
  }

  try {
    const raw = localStorage.getItem('harfiyen_downloaded_models');
    if (raw) {
      for (const id of JSON.parse(raw) as LocalModelId[]) {
        if (id !== 'gemini') cachedIds.add(id);
      }
    }
    const traw = localStorage.getItem('harfiyen_downloaded_translation_models');
    if (traw) {
      for (const id of JSON.parse(traw) as TranslationModelId[]) {
        if (id !== 'ai_cloud') cachedIds.add(id);
      }
    }
  } catch {
    // ignore
  }

  return {
    totalCachedBytes,
    totalCachedFiles,
    browserUsageBytes,
    browserQuotaBytes,
    cachedModelsCount: cachedIds.size,
  };
}

export async function deleteLocalModelCache(modelId: LocalModelId): Promise<void> {
  const spec = HARFIYEN_MODEL_SPECS.find((m) => m.id === modelId);
  if (!spec || !spec.hfModelId) return;

  for (const key of Array.from(loadedPipelines.keys())) {
    if (key.startsWith(`${modelId}:`)) loadedPipelines.delete(key);
  }
  disposeWarmWhisperWorker();
  markModelDownloaded(modelId, false);

  if (typeof caches === 'undefined') return;
  try {
    const cacheNames = await caches.keys();
    for (const name of cacheNames) {
      if (!/transformers|onnx|huggingface|whisper|harfiyen/i.test(name)) continue;
      const cache = await caches.open(name);
      const keys = await cache.keys();
      for (const req of keys) {
        if (req.url.includes(spec.hfModelId)) {
          await cache.delete(req);
        }
      }
    }
  } catch {
    // ignore
  }
}

export async function deleteTranslationModelCache(modelId: TranslationModelId): Promise<void> {
  const spec = HARFIYEN_TRANSLATION_MODELS.find((m) => m.id === modelId);
  if (!spec || !spec.hfModelId) return;

  for (const key of Array.from(loadedTranslationPipelines.keys())) {
    if (key.startsWith(`${modelId}:`)) loadedTranslationPipelines.delete(key);
  }
  markTranslationModelDownloaded(modelId, false);

  if (typeof caches === 'undefined') return;
  try {
    const cacheNames = await caches.keys();
    for (const name of cacheNames) {
      if (!/transformers|onnx|huggingface|harfiyen/i.test(name)) continue;
      const cache = await caches.open(name);
      const keys = await cache.keys();
      for (const req of keys) {
        if (req.url.includes(spec.hfModelId)) {
          await cache.delete(req);
        }
      }
    }
  } catch {
    // ignore
  }
}

export async function clearAllLocalModelCaches(): Promise<{ deletedCaches: number; deletedEntries: number }> {
  loadedPipelines.clear();
  loadedTranslationPipelines.clear();
  disposeWarmWhisperWorker();
  try {
    localStorage.removeItem('harfiyen_downloaded_models');
    localStorage.removeItem('harfiyen_downloaded_translation_models');
  } catch {
    // ignore
  }

  let deletedCaches = 0;
  let deletedEntries = 0;

  if (typeof caches !== 'undefined') {
    try {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        if (/transformers|onnx|huggingface|whisper|harfiyen/i.test(name)) {
          const cache = await caches.open(name);
          const keys = await cache.keys();
          deletedEntries += keys.length;
          const ok = await caches.delete(name);
          if (ok) deletedCaches++;
        }
      }
    } catch {
      // ignore
    }
  }

  return { deletedCaches, deletedEntries };
}

function resolvePreferredDevice(
  computeDevice: ComputeDeviceMode,
  hasWebGpu: boolean,
  forceWasm = false
): 'webgpu' | 'wasm' {
  if (forceWasm || computeDevice === 'wasm') return 'wasm';
  if (computeDevice === 'webgpu') {
    return hasWebGpu ? 'webgpu' : 'wasm';
  }
  return hasWebGpu ? 'webgpu' : 'wasm';
}

export async function loadLocalAsrPipeline(
  modelId: LocalModelId,
  hasWebGpu: boolean,
  onProgress?: (pct: number, statusText: string) => void,
  computeDevice: ComputeDeviceMode = 'auto'
): Promise<AsrPipeline> {
  const preferredDevice = resolvePreferredDevice(computeDevice, hasWebGpu, modelId === 'duyu');
  const cacheKey = `${modelId}:${preferredDevice}`;
  const cached = loadedPipelines.get(cacheKey);
  if (cached) return cached;

  const spec = HARFIYEN_MODEL_SPECS.find((m) => m.id === modelId);
  if (!spec || !spec.hfModelId) {
    throw new Error('Selected model is not a local ONNX model.');
  }

  onProgress?.(
    5,
    `ONNX Runtime (${preferredDevice === 'webgpu' ? 'Ekran kartı WebGPU' : 'İşlemci WASM'}) · ${spec.name}...`
  );

  const transformers = await import('@huggingface/transformers');
  transformers.env.allowLocalModels = false;
  transformers.env.useBrowserCache = true;

  const hardware = await detectWhisperHardware();
  const wasmCfg = transformers.env.backends?.onnx?.wasm as
    | { numThreads?: number }
    | undefined;
  if (wasmCfg) {
    wasmCfg.numThreads = hardware.crossOriginIsolated
      ? Math.max(1, Math.min(4, hardware.cpuCores - 1))
      : 1;
  }

  const createPipe = async (dev: 'webgpu' | 'wasm', allowFp16 = true) => {
    const { dtype } = resolveWhisperDtype(modelId, dev, allowFp16);

    return (await transformers.pipeline(
      'automatic-speech-recognition',
      spec.hfModelId!,
      {
        device: dev,
        dtype,
        progress_callback: (info: { status?: string; progress?: number; file?: string }) => {
          if (typeof info.progress === 'number') {
            onProgress?.(
              Math.max(5, Math.min(99, Math.round(info.progress))),
              info.file ? `${info.file} (${Math.round(info.progress)}%)` : `${Math.round(info.progress)}%`
            );
          } else if (info.status) {
            onProgress?.(12, info.status);
          }
        },
      } as Record<string, unknown>
    )) as unknown as AsrPipeline;
  };

  let asr: AsrPipeline;
  let actualDevice: 'webgpu' | 'wasm' = preferredDevice;
  const canUseFp16 = preferredDevice === 'webgpu' ? hardware.hasShaderF16 : false;
  try {
    asr = await createPipe(preferredDevice, canUseFp16);
  } catch (err) {
    if (preferredDevice === 'webgpu' && canUseFp16) {
      try {
        console.warn('[whisper] WebGPU fp16 init failed, retrying q8/q4:', err);
        onProgress?.(10, 'WebGPU fp16 başarısız oldu, q8/q4 deneniyor...');
        asr = await createPipe('webgpu', false);
      } catch (err2) {
        if (computeDevice === 'auto') {
          console.warn('[whisper] WebGPU init failed, falling back to WASM:', err2);
          onProgress?.(10, 'WebGPU başlatılamadı, İşlemci (WASM) moduna geçiliyor...');
          actualDevice = 'wasm';
          asr = await createPipe('wasm', false);
        } else {
          throw err2;
        }
      }
    } else if (preferredDevice === 'webgpu' && computeDevice === 'auto') {
      console.warn('[whisper] WebGPU init failed, falling back to WASM:', err);
      onProgress?.(10, 'WebGPU başlatılamadı, İşlemci (WASM) moduna geçiliyor...');
      actualDevice = 'wasm';
      asr = await createPipe('wasm', false);
    } else {
      throw err;
    }
  }

  loadedPipelines.set(`${modelId}:${actualDevice}`, asr);
  markModelDownloaded(modelId, true);
  onProgress?.(100, 'Hazır');
  return asr;
}

export interface SpeechSegmentWindow {
  startSec: number;
  endSec: number;
}

interface CachedAudio16kEntry {
  pcm16: Int16Array;
  fullDuration: number;
}

// In-memory 16kHz mono Int16 PCM cache (~1.9 MB/min) keyed by assetId / blob URL.
// Supports up to 180-minute matches (~345 MB Int16) while capping total cache memory at ~400 MB.
const cachedAudio16kMap = new Map<string, CachedAudio16kEntry>();
const MAX_CACHED_AUDIO_ENTRIES = 6;
const MAX_CACHED_AUDIO_SAMPLES = 16000 * 60 * 180; // up to 180 min mono (~345 MB Int16)
const MAX_CACHED_AUDIO_TOTAL_BYTES = 400 * 1024 * 1024; // 400 MB total budget across entries

function computeCachedAudioBytes(): number {
  const seen = new Set<Int16Array>();
  let total = 0;
  for (const entry of cachedAudio16kMap.values()) {
    if (!seen.has(entry.pcm16)) {
      seen.add(entry.pcm16);
      total += entry.pcm16.byteLength;
    }
  }
  return total;
}

function putCachedAudio16k(keys: Array<string | undefined>, entry: CachedAudio16kEntry): void {
  if (entry.pcm16.length === 0 || entry.pcm16.length > MAX_CACHED_AUDIO_SAMPLES) return;
  const validKeys = keys.filter((k): k is string => Boolean(k && k.trim()));
  if (validKeys.length === 0) return;

  const incomingBytes = entry.pcm16.byteLength;
  while (
    cachedAudio16kMap.size > 0 &&
    (cachedAudio16kMap.size >= MAX_CACHED_AUDIO_ENTRIES * 2 ||
      computeCachedAudioBytes() + incomingBytes > MAX_CACHED_AUDIO_TOTAL_BYTES)
  ) {
    const oldestKey = cachedAudio16kMap.keys().next().value;
    if (!oldestKey) break;
    const oldestEntry = cachedAudio16kMap.get(oldestKey);
    for (const [k, v] of Array.from(cachedAudio16kMap.entries())) {
      if (v === oldestEntry) cachedAudio16kMap.delete(k);
    }
  }

  for (const k of validKeys) {
    cachedAudio16kMap.set(k, entry);
  }
}

function getCachedAudio16k(keys: Array<string | undefined>): CachedAudio16kEntry | null {
  for (const k of keys) {
    if (k && cachedAudio16kMap.has(k)) {
      return cachedAudio16kMap.get(k)!;
    }
  }
  return null;
}

/** Decoded 16 kHz mono audio already in memory for an asset (by id or URL), without decoding anything. */
export function peekCachedAudio16k(keys: Array<string | undefined>): { pcm16: Int16Array; sampleRate: number } | null {
  const hit = getCachedAudio16k(keys);
  return hit ? { pcm16: hit.pcm16, sampleRate: 16000 } : null;
}

function float32ToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

function int16SliceToFloat32(input: Int16Array, start: number, length: number): Float32Array {
  const safeStart = Math.max(0, Math.min(input.length, start));
  const safeLen = Math.max(0, Math.min(input.length - safeStart, length));
  const out = new Float32Array(safeLen);
  for (let i = 0; i < safeLen; i++) {
    out[i] = input[safeStart + i] / 32768;
  }
  return out;
}

/**
 * Downmix & cache an already-decoded AudioBuffer at 16kHz mono Int16 right when a file is imported,
 * while the browser's OS file-read permission is fresh.
 */
export function cacheDecodedAudioBuffer16k(
  assetId: string,
  audioBuffer: AudioBuffer,
  fallbackUrl?: string
): void {
  try {
    const srcRate = audioBuffer.sampleRate;
    const numChannels = audioBuffer.numberOfChannels;
    const totalLen = audioBuffer.length;
    if (totalLen === 0 || numChannels === 0) return;

    const targetRate = 16000;
    const ratio = srcRate / targetRate;
    const targetLen = Math.max(1, Math.round(totalLen / ratio));
    if (targetLen > MAX_CACHED_AUDIO_SAMPLES) return;

    const channels: Float32Array[] = [];
    for (let ch = 0; ch < numChannels; ch++) {
      channels.push(audioBuffer.getChannelData(ch));
    }
    const scale = 1 / numChannels;
    const pcm16 = new Int16Array(targetLen);

    for (let i = 0; i < targetLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const nextIdx = Math.min(totalLen - 1, idx + 1);
      const frac = pos - idx;
      let sum = 0;
      for (let ch = 0; ch < numChannels; ch++) {
        const c = channels[ch];
        sum += (c[idx] + (c[nextIdx] - c[idx]) * frac) * scale;
      }
      const clamped = Math.max(-1, Math.min(1, sum));
      pcm16[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }

    putCachedAudio16k([assetId, fallbackUrl], {
      pcm16,
      fullDuration: audioBuffer.duration,
    });
  } catch {
    // Non-fatal: transcription will still decode on demand
  }
}

async function readBlobViaFileReader(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error('FileReader did not return ArrayBuffer'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

async function readBlobArrayBufferResilient(
  fileOrBlob: Blob,
  fallbackUrl?: string
): Promise<ArrayBuffer> {
  let primaryErr: unknown = null;
  try {
    return await fileOrBlob.arrayBuffer();
  } catch (err) {
    primaryErr = err;
  }

  // Fallback 1: Sliced FileReader (works around stale Chromium Blob handle wrappers)
  try {
    return await readBlobViaFileReader(fileOrBlob.slice(0, fileOrBlob.size));
  } catch {
    // continue to fallback 2
  }

  // Fallback 2: Active blob: URL fetch
  if (fallbackUrl) {
    try {
      const resp = await fetch(fallbackUrl);
      if (resp.ok) {
        return await resp.arrayBuffer();
      }
    } catch {
      // continue to friendly error
    }
  }

  const rawMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr ?? '');
  if (/NotReadableError|permission|could not be read/i.test(rawMsg)) {
    throw new Error(
      'Tarayıcı dosya okuma iznini kaybetti (NotReadableError). Dosya diskte taşındıysa/kilitlendiyse veya eski sekmeden kaldıysa videoyu yeniden içe aktarın — içe aktarıldığında ses otomatik belleğe alınır ve Whisper hatasız çalışır.'
    );
  }
  throw primaryErr instanceof Error ? primaryErr : new Error(rawMsg || 'Ses dosyası okunamadı.');
}

export async function resampleTo16kMonoFloat32(
  fileOrBlob: Blob,
  sliceRange?: {
    startSec?: number;
    durationSec?: number;
    cacheKey?: string;
    fallbackUrl?: string;
  }
): Promise<{
  pcm: Float32Array;
  duration: number;
  fullDuration: number;
}> {
  const targetRate = 16000;

  // Fast Path: Use in-memory 16kHz PCM cached at import time (immune to NotReadableError!)
  const cached = getCachedAudio16k([sliceRange?.cacheKey, sliceRange?.fallbackUrl]);
  if (cached) {
    const fullDuration = cached.fullDuration;
    const reqStart = Math.max(0, Math.min(fullDuration, sliceRange?.startSec ?? 0));
    const available = Math.max(0.05, fullDuration - reqStart);
    const reqDur =
      sliceRange?.durationSec != null && sliceRange.durationSec > 0
        ? Math.min(available, sliceRange.durationSec)
        : available;
    const startSample = Math.min(cached.pcm16.length - 1, Math.floor(reqStart * targetRate));
    const sliceSamples = Math.max(
      1,
      Math.min(cached.pcm16.length - startSample, Math.round(reqDur * targetRate))
    );
    const pcm = int16SliceToFloat32(cached.pcm16, startSample, sliceSamples);
    return {
      pcm,
      duration: pcm.length / targetRate,
      fullDuration,
    };
  }

  // Large-file Fast Path (> 80 MB, e.g. 90-minute 3-6 GB match MP4s):
  // Never call file.arrayBuffer() on multi-GB files — stream ONLY the AAC audio track via file.slice()!
  const LARGE_FILE_THRESHOLD = 80 * 1024 * 1024;
  if (fileOrBlob.size > LARGE_FILE_THRESHOLD) {
    try {
      const streamed = await extractMp4AudioTrackTo16kPcm(fileOrBlob, {
        startSec: sliceRange?.startSec,
        durationSec: sliceRange?.durationSec,
      });
      if (streamed && streamed.pcm.length > 0) {
        if (
          !sliceRange?.startSec &&
          !sliceRange?.durationSec &&
          (sliceRange?.cacheKey || sliceRange?.fallbackUrl)
        ) {
          putCachedAudio16k([sliceRange.cacheKey, sliceRange.fallbackUrl], {
            pcm16: float32ToInt16(streamed.pcm),
            fullDuration: streamed.fullDuration,
          });
        }
        return streamed;
      }
    } catch {
      // Fall through to resilient reader if container isn't standard AAC MP4
    }
  }

  let buf: ArrayBuffer;
  try {
    buf = await readBlobArrayBufferResilient(fileOrBlob, sliceRange?.fallbackUrl);
  } catch (readErr) {
    // Last-resort streaming MP4 fallback even for files <= 80 MB if direct arrayBuffer failed
    try {
      const streamed = await extractMp4AudioTrackTo16kPcm(fileOrBlob, {
        startSec: sliceRange?.startSec,
        durationSec: sliceRange?.durationSec,
      });
      if (streamed && streamed.pcm.length > 0) {
        return streamed;
      }
    } catch {
      // ignore and rethrow clear message below
    }
    throw readErr;
  }
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  let decoded: AudioBuffer;
  try {
    // Pass buf directly (no buf.slice(0) copy) so multi-GB non-MP4 files don't double RAM usage.
    // decodeAudioData takes ownership of the ArrayBuffer so GC reclaims it once decoded.
    decoded = await ctx.decodeAudioData(buf);
  } finally {
    await ctx.close().catch(() => undefined);
  }

  // Immediately cache full 16kHz mono PCM so future Whisper/Gemini runs never hit disk again
  if (sliceRange?.cacheKey || sliceRange?.fallbackUrl) {
    cacheDecodedAudioBuffer16k(
      sliceRange.cacheKey || sliceRange.fallbackUrl!,
      decoded,
      sliceRange.fallbackUrl
    );
  }

  const fullDuration = decoded.duration;
  const srcRate = decoded.sampleRate;
  const numChannels = decoded.numberOfChannels;

  const reqStart = Math.max(0, Math.min(fullDuration, sliceRange?.startSec ?? 0));
  const available = Math.max(0.05, fullDuration - reqStart);
  const reqDur =
    sliceRange?.durationSec != null && sliceRange.durationSec > 0
      ? Math.min(available, sliceRange.durationSec)
      : available;

  const startSample = Math.min(decoded.length - 1, Math.floor(reqStart * srcRate));
  const sliceSamples = Math.max(1, Math.min(decoded.length - startSample, Math.round(reqDur * srcRate)));

  // Mix all channels evenly to mono for the exact requested slice
  const monoSlice = new Float32Array(sliceSamples);
  for (let ch = 0; ch < numChannels; ch++) {
    const chData = decoded.getChannelData(ch);
    const scale = 1 / numChannels;
    for (let i = 0; i < sliceSamples; i++) {
      monoSlice[i] += chData[startSample + i] * scale;
    }
  }

  const targetLen = Math.max(1, Math.round((sliceSamples / srcRate) * targetRate));
  let pcm: Float32Array;

  if (srcRate === targetRate) {
    pcm = monoSlice;
  } else if (typeof OfflineAudioContext !== 'undefined') {
    try {
      const offline = new OfflineAudioContext(1, targetLen, targetRate);
      const srcBuf = offline.createBuffer(1, sliceSamples, srcRate);
      srcBuf.copyToChannel(monoSlice, 0);
      const srcNode = offline.createBufferSource();
      srcNode.buffer = srcBuf;
      srcNode.connect(offline.destination);
      srcNode.start(0);
      const rendered = await offline.startRendering();
      pcm = new Float32Array(rendered.getChannelData(0));
    } catch {
      pcm = linearResampleMono(monoSlice, srcRate, targetRate);
    }
  } else {
    pcm = linearResampleMono(monoSlice, srcRate, targetRate);
  }

  // If this was a full-file decode without a prior cache entry, cache the resampled slice too
  if (!sliceRange?.startSec && !sliceRange?.durationSec && (sliceRange?.cacheKey || sliceRange?.fallbackUrl)) {
    putCachedAudio16k([sliceRange.cacheKey, sliceRange.fallbackUrl], {
      pcm16: float32ToInt16(pcm),
      fullDuration,
    });
  }

  return {
    pcm,
    duration: pcm.length / targetRate,
    fullDuration,
  };
}

function linearResampleMono(input: Float32Array, srcRate: number, targetRate: number): Float32Array {
  const ratio = srcRate / targetRate;
  const targetLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(targetLen);
  for (let i = 0; i < targetLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[Math.min(input.length - 1, idx)];
    const b = input[Math.min(input.length - 1, idx + 1)];
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Adaptive RMS Voice Activity Detection (VAD) on 16 kHz mono PCM.
 * Finds exact spoken-audio islands so silent intros, music beds, and pauses never shift captions out of sync,
 * and splits any continuous speech block > 22s at natural low-energy troughs to prevent Whisper 30s chunk drift.
 */
export function detectSpeechSegmentsFromPcm(
  pcm: Float32Array,
  sampleRate = 16000,
  maxSegmentSec = 22
): SpeechSegmentWindow[] {
  const totalSec = pcm.length / sampleRate;
  if (totalSec <= 0.25) {
    return totalSec > 0 ? [{ startSec: 0, endSec: totalSec }] : [];
  }

  const frameSec = 0.02; // 20ms analysis window
  const frameLen = Math.max(1, Math.floor(sampleRate * frameSec));
  const frameCount = Math.floor(pcm.length / frameLen);
  if (frameCount < 4) {
    return [{ startSec: 0, endSec: totalSec }];
  }

  const rms = new Float32Array(frameCount);
  let maxRms = 0;
  for (let f = 0; f < frameCount; f++) {
    let sumSq = 0;
    const offset = f * frameLen;
    for (let i = 0; i < frameLen; i++) {
      const s = pcm[offset + i];
      sumSq += s * s;
    }
    const r = Math.sqrt(sumSq / frameLen);
    rms[f] = r;
    if (r > maxRms) maxRms = r;
  }

  if (maxRms < 0.002) {
    return [{ startSec: 0, endSec: totalSec }];
  }

  // Estimate noise floor from 15th percentile RMS and active level from 80th percentile RMS
  const sortedRms = Float32Array.from(rms).sort();
  const noiseFloor = sortedRms[Math.floor(frameCount * 0.15)] ?? 0.004;
  const activeRef = sortedRms[Math.floor(frameCount * 0.8)] ?? maxRms * 0.35;
  const enterThresh = Math.max(0.01, Math.min(activeRef * 0.36, Math.max(noiseFloor * 2.8, maxRms * 0.075)));
  const exitThresh = enterThresh * 0.65;

  // Hysteresis speech detection
  const rawSegments: SpeechSegmentWindow[] = [];
  let inSpeech = false;
  let segStartFrame = 0;
  let quietFrames = 0;
  const maxQuietBridge = Math.round(0.36 / frameSec); // merge pauses < 0.36s

  for (let f = 0; f < frameCount; f++) {
    const val = rms[f];
    if (!inSpeech) {
      if (val >= enterThresh) {
        inSpeech = true;
        segStartFrame = f;
        quietFrames = 0;
      }
    } else {
      if (val < exitThresh) {
        quietFrames++;
        if (quietFrames >= maxQuietBridge) {
          const endFrame = Math.max(segStartFrame + 1, f - quietFrames + 1);
          rawSegments.push({
            startSec: Math.max(0, segStartFrame * frameSec - 0.1),
            endSec: Math.min(totalSec, endFrame * frameSec + 0.14),
          });
          inSpeech = false;
          quietFrames = 0;
        }
      } else {
        quietFrames = 0;
      }
    }
  }
  if (inSpeech) {
    rawSegments.push({
      startSec: Math.max(0, segStartFrame * frameSec - 0.1),
      endSec: totalSec,
    });
  }

  // Merge overlapping padded segments and drop tiny noise blips (< 0.22s)
  const merged: SpeechSegmentWindow[] = [];
  for (const seg of rawSegments) {
    if (seg.endSec - seg.startSec < 0.22) continue;
    const prev = merged[merged.length - 1];
    if (prev && seg.startSec <= prev.endSec + 0.16) {
      prev.endSec = Math.max(prev.endSec, seg.endSec);
    } else {
      merged.push({ ...seg });
    }
  }

  if (merged.length === 0) {
    return [{ startSec: 0, endSec: totalSec }];
  }

  // Split any segment > maxSegmentSec at its lowest-energy pause trough so Whisper stays inside 1 window
  const finalSegments: SpeechSegmentWindow[] = [];
  for (const seg of merged) {
    let curStart = seg.startSec;
    while (seg.endSec - curStart > maxSegmentSec) {
      const searchStartF = Math.min(frameCount - 1, Math.floor((curStart + maxSegmentSec * 0.55) / frameSec));
      const searchEndF = Math.min(frameCount - 1, Math.floor((curStart + maxSegmentSec) / frameSec));
      let bestF = searchEndF;
      let minEnergy = Infinity;
      for (let f = searchStartF; f <= searchEndF; f++) {
        // 3-frame smoothed energy
        const e = (rms[Math.max(0, f - 1)] + rms[f] + rms[Math.min(frameCount - 1, f + 1)]) / 3;
        if (e < minEnergy) {
          minEnergy = e;
          bestF = f;
        }
      }
      const splitSec = Math.min(seg.endSec - 0.3, Math.max(curStart + 2.0, bestF * frameSec));
      finalSegments.push({ startSec: curStart, endSec: splitSec });
      curStart = splitSec;
    }
    if (seg.endSec - curStart >= 0.2) {
      finalSegments.push({ startSec: curStart, endSec: seg.endSec });
    }
  }

  return finalSegments;
}

/**
 * Energy-locked token distribution across [spanStartSec, spanEndSec]:
 * Uses 20ms RMS active-vocal weights when PCM is provided so words land directly on spoken syllables
 * and never drift into silent pauses inside a segment.
 */
function distributeTokensIntoSpan(params: {
  tokens: string[];
  spanStartSec: number;
  spanEndSec: number;
  timeOffsetSec: number;
  speed: number;
  autoPunctuate: boolean;
  customProfanity: string[];
  profanitySensitivity?: ProfanitySensitivity;
  idPrefix: string;
  pcm16k?: Float32Array;
}): CaptionWord[] {
  const {
    tokens,
    spanStartSec,
    spanEndSec,
    timeOffsetSec,
    speed,
    autoPunctuate,
    customProfanity,
    profanitySensitivity = 'medium',
    idPrefix,
    pcm16k,
  } = params;

  const cleaned = tokens
    .map((tok) => (autoPunctuate ? tok : tok.replace(/[.,!?;:]/g, '')).trim())
    .filter(Boolean);
  if (cleaned.length === 0) return [];

  const safeSpeed = Math.max(0.25, speed || 1);
  const spanDur = Math.max(0.14, spanEndSec - spanStartSec);
  const weights = cleaned.map((tok) => {
    const base = Math.max(2, tok.replace(/[.,!?;:]/g, '').length);
    const pauseBonus = /[.!?…]$/.test(tok) ? 1.8 : /[,;:]$/.test(tok) ? 0.8 : 0;
    return base + pauseBonus;
  });
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;

  // Build cumulative vocal-energy timeline inside [spanStartSec, spanEndSec]
  const mapFracToSec = (frac: number): number => spanStartSec + frac * spanDur;
  let cumEnergy: Float32Array | null = null;
  let energyFrames = 0;
  const frameSec = 0.02;

  if (pcm16k && spanDur > 0.35 && cleaned.length > 1) {
    const startSample = Math.max(0, Math.floor(spanStartSec * 16000));
    const endSample = Math.min(pcm16k.length, Math.ceil(spanEndSec * 16000));
    const frameLen = 320; // 20ms at 16kHz
    energyFrames = Math.floor((endSample - startSample) / frameLen);
    if (energyFrames >= 6) {
      const rmsArr = new Float32Array(energyFrames);
      let maxR = 0;
      for (let f = 0; f < energyFrames; f++) {
        let sumSq = 0;
        const off = startSample + f * frameLen;
        for (let j = 0; j < frameLen; j++) {
          const s = pcm16k[off + j];
          sumSq += s * s;
        }
        const r = Math.sqrt(sumSq / frameLen);
        rmsArr[f] = r;
        if (r > maxR) maxR = r;
      }
      if (maxR > 0.004) {
        const floor = maxR * 0.14;
        cumEnergy = new Float32Array(energyFrames + 1);
        for (let f = 0; f < energyFrames; f++) {
          // Spoken frames get high weight; quiet gaps get minimal weight so words jump across silences
          const activeW = rmsArr[f] >= floor ? 0.25 + (rmsArr[f] / maxR) : 0.04;
          cumEnergy[f + 1] = cumEnergy[f] + activeW;
        }
        const totalE = cumEnergy[energyFrames] || 1;
        for (let f = 0; f <= energyFrames; f++) {
          cumEnergy[f] /= totalE;
        }
      }
    }
  }

  const lookupEnergySec = (frac: number): number => {
    if (!cumEnergy || energyFrames < 6) return mapFracToSec(frac);
    const target = Math.max(0, Math.min(1, frac));
    let lo = 0;
    let hi = energyFrames;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumEnergy[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const secOffset = Math.min(spanDur, lo * frameSec);
    return spanStartSec + secOffset;
  };

  const words: CaptionWord[] = [];
  let accWeight = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const startFrac = accWeight / totalWeight;
    accWeight += weights[i];
    const endFrac = accWeight / totalWeight;

    const srcStart = lookupEnergySec(startFrac);
    const srcEnd = Math.max(srcStart + 0.07, lookupEnergySec(endFrac));

    const tlStart = timeOffsetSec + srcStart / safeSpeed;
    const tlEnd = timeOffsetSec + Math.max(srcStart + 0.07, srcEnd - 0.01) / safeSpeed;

    words.push({
      id: `${idPrefix}_${i}`,
      text: cleaned[i],
      startTime: Number(tlStart.toFixed(2)),
      endTime: Number(Math.max(tlEnd, tlStart + 0.07).toFixed(2)),
      censored: isProfaneWord(cleaned[i], customProfanity, profanitySensitivity),
      timing: 'estimated',
    });
  }
  return words;
}

/** Extracts a normalized 2-3 letter ISO code from a Whisper language token like "<|tr|>". */
export function extractWhisperLangCodeFromToken(token: string): string | null {
  const m = /^<\|([a-z]{2,3})\|>$/i.exec(token.trim());
  return m ? m[1].toLowerCase() : null;
}

/**
 * Selects up to 3 representative spoken audio windows (early, middle, later) for robust
 * spoken-language identification, avoiding silent intros or brief sound effects.
 */
export function selectLanguageDetectionSamples(
  pcm: Float32Array,
  speechSegments: Array<{ startSec: number; endSec: number }>,
  sampleRate = 16000
): Float32Array[] {
  const maxWindowSamples = Math.round(14 * sampleRate);
  const minWindowSamples = Math.round(0.6 * sampleRate);

  if (!speechSegments || speechSegments.length === 0) {
    if (pcm.length < minWindowSamples) return [];
    return [pcm.subarray(0, Math.min(pcm.length, maxWindowSamples))];
  }

  // Prefer segments with meaningful speech length (>= 1.2s); fall back to all segments.
  const substantial = speechSegments.filter((s) => s.endSec - s.startSec >= 1.2);
  const pool = substantial.length > 0 ? substantial : speechSegments;

  const pickedIndices: number[] = [];
  if (pool.length <= 3) {
    for (let i = 0; i < pool.length; i++) pickedIndices.push(i);
  } else {
    pickedIndices.push(
      Math.floor(pool.length * 0.12),
      Math.floor(pool.length * 0.5),
      Math.min(pool.length - 1, Math.floor(pool.length * 0.82))
    );
  }

  const uniqueIndices = Array.from(new Set(pickedIndices)).sort((a, b) => a - b);
  const samples: Float32Array[] = [];
  for (const idx of uniqueIndices) {
    const seg = pool[idx];
    const startSample = Math.max(0, Math.floor(seg.startSec * sampleRate));
    // Include up to 14s starting from this spoken segment (can span adjacent speech cleanly)
    const endSample = Math.min(
      pcm.length,
      Math.max(Math.ceil(seg.endSec * sampleRate), Math.min(pcm.length, startSample + maxWindowSamples))
    );
    const cappedEnd = Math.min(endSample, startSample + maxWindowSamples);
    if (cappedEnd - startSample >= minWindowSamples) {
      samples.push(pcm.subarray(startSample, cappedEnd));
    }
  }

  if (samples.length === 0 && pcm.length >= minWindowSamples) {
    samples.push(pcm.subarray(0, Math.min(pcm.length, maxWindowSamples)));
  }
  return samples;
}

/**
 * Computes softmax probabilities strictly over Whisper language token logits
 * (equivalent to OpenAI Whisper's official `detect_language` step).
 */
export function pickBestWhisperLanguageFromLogits(
  logitsData: ArrayLike<number>,
  langTokenEntries: Array<{ code: string; tokenId: number }>
): { code: string; prob: number; scores: Record<string, number> } | null {
  if (!logitsData || logitsData.length === 0 || langTokenEntries.length === 0) return null;

  let maxLogit = -Infinity;
  const validEntries: Array<{ code: string; logit: number }> = [];
  for (const entry of langTokenEntries) {
    if (entry.tokenId >= 0 && entry.tokenId < logitsData.length) {
      const val = Number(logitsData[entry.tokenId]);
      if (Number.isFinite(val)) {
        validEntries.push({ code: entry.code, logit: val });
        if (val > maxLogit) maxLogit = val;
      }
    }
  }
  if (validEntries.length === 0 || !Number.isFinite(maxLogit)) return null;

  let sumExp = 0;
  const exps = validEntries.map((e) => {
    const v = Math.exp(e.logit - maxLogit);
    sumExp += v;
    return v;
  });
  if (sumExp <= 0) return null;

  const scores: Record<string, number> = {};
  let bestCode = validEntries[0].code;
  let bestProb = -1;
  for (let i = 0; i < validEntries.length; i++) {
    const prob = exps[i] / sumExp;
    const code = validEntries[i].code;
    scores[code] = prob;
    if (prob > bestProb) {
      bestProb = prob;
      bestCode = code;
    }
  }

  return { code: bestCode, prob: bestProb, scores };
}

/**
 * Runs Whisper's single-step language identification on representative speech windows
 * so `language: 'auto'` detects the actual spoken language instead of Transformers.js
 * silently defaulting to English (`en`).
 */
async function detectSpokenLanguageWithWhisper(
  asr: AsrPipeline,
  pcm: Float32Array,
  speechSegments: Array<{ startSec: number; endSec: number }>
): Promise<{ code: string; whisperName: string; confidence: number } | null> {
  const model = asr.model;
  const processor = asr.processor;
  const genConfig = model?.generation_config;
  if (!model || !processor || !genConfig) return null;
  if (genConfig.is_multilingual === false) {
    return { code: 'en', whisperName: 'english', confidence: 1 };
  }

  const decoderStartId = genConfig.decoder_start_token_id;
  const langToId = genConfig.lang_to_id;
  if (typeof decoderStartId !== 'number' || !langToId) return null;

  const langEntries: Array<{ code: string; tokenId: number }> = [];
  const validTokenIds = new Set<number>();
  const idToCode = new Map<number, string>();
  for (const [tok, id] of Object.entries(langToId)) {
    const code = extractWhisperLangCodeFromToken(tok);
    if (code && typeof id === 'number') {
      langEntries.push({ code, tokenId: id });
      validTokenIds.add(id);
      idToCode.set(id, code);
    }
  }
  if (langEntries.length === 0) return null;

  const samples = selectLanguageDetectionSamples(pcm, speechSegments, 16000);
  if (samples.length === 0) return null;

  try {
    const transformers = await import('@huggingface/transformers');
    const aggregateScores: Record<string, number> = {};
    let windowsScored = 0;

    for (const sample of samples) {
      const processed = await processor(sample);
      const inputFeatures = processed?.input_features;
      if (!inputFeatures) continue;

      let capturedScores: Record<string, number> | null = null;
      const procList = new transformers.LogitsProcessorList();
      class WhisperLangCaptureProcessor extends transformers.LogitsProcessor {
        _call(_input_ids: bigint[][], logits: { data?: ArrayLike<number> & Record<number, number> }) {
          const data = logits?.data;
          if (data && data.length > 0) {
            const best = pickBestWhisperLanguageFromLogits(data, langEntries);
            if (best) capturedScores = best.scores;
            // Mask non-language tokens so generate() picks strictly among language tokens
            for (let i = 0; i < data.length; i++) {
              if (!validTokenIds.has(i)) {
                data[i] = -Infinity;
              }
            }
          }
          return logits;
        }
      }
      procList.push(new WhisperLangCaptureProcessor());

      const seq = (await model.generate({
        inputs: inputFeatures,
        decoder_input_ids: [decoderStartId],
        max_new_tokens: 1,
        return_timestamps: false,
        logits_processor: procList,
      })) as { tolist?: () => Array<Array<number | bigint>> } | null;

      const scoredWindow = capturedScores as Record<string, number> | null;
      if (scoredWindow) {
        for (const [code, prob] of Object.entries(scoredWindow)) {
          aggregateScores[code] = (aggregateScores[code] ?? 0) + prob;
        }
        windowsScored += 1;
      } else if (seq?.tolist) {
        const rows = seq.tolist();
        const predictedId = Number(rows?.[0]?.[1]);
        const code = idToCode.get(predictedId);
        if (code) {
          aggregateScores[code] = (aggregateScores[code] ?? 0) + 1;
          windowsScored += 1;
        }
      }
    }

    if (windowsScored === 0) return null;
    let winnerCode = '';
    let winnerSum = -1;
    for (const [code, sum] of Object.entries(aggregateScores)) {
      if (sum > winnerSum) {
        winnerSum = sum;
        winnerCode = code;
      }
    }
    if (!winnerCode) return null;
    const spec = getLanguageSpec(winnerCode);
    return {
      code: winnerCode,
      whisperName: spec?.whisperName ?? winnerCode,
      confidence: Math.max(0, Math.min(1, winnerSum / windowsScored)),
    };
  } catch (err) {
    console.warn('[whisper] automatic language detection failed:', err);
    return null;
  }
}

/** Whisper hears at most 30 s at a time, so a word cannot move further than that when it is timed. */
const MAX_WHISPER_WINDOW_SEC = 30;
const MAX_WORD_SEC = 3;

export async function transcribePcmWithLocalOnnxModel(params: {
  modelId: LocalModelId;
  pcm: Float32Array;
  durationSec?: number;
  cacheKey?: string;
  targetWindows?: Array<{ startSec: number; endSec: number }>;
  hasWebGpu: boolean;
  computeDevice?: ComputeDeviceMode;
  language: TranscriptionLangCode;
  accuracyMode: AccuracyMode;
  autoPunctuate: boolean;
  customProfanity?: string[];
  profanitySensitivity?: ProfanitySensitivity;
  timeOffsetSec: number;
  speed?: number;
  uiLang?: 'tr' | 'en';
  signal?: AbortSignal;
  /** Persist segment checkpoints to IndexedDB on >= 3 min media so reloads resume seamlessly. */
  enableCheckpoint?: boolean;
  /** Keep the checkpoint when the transcription is done, so asking again within a day returns at once. */
  keepCheckpoint?: boolean;
  onProgress?: (pct: number, statusText: string) => void;
  onTelemetry?: (telemetry: WhisperTelemetry) => void;
  onPartialWords?: (words: CaptionWord[]) => void;
  onLanguageDetected?: (langCode: string) => void;
  /** Prefer dedicated off-main-thread Web Worker pool (auto-scales on WASM CPU). Defaults to true. */
  useWorkerPool?: boolean;
  /** Speech activity filter mode: 'silero' (neural ONNX, best for stadium noise; auto-falls back to RMS) or 'rms'. */
  vadMode?: VadMode;
  /**
   * When the model gives no word timestamps, a small word-timestamp Whisper model listens again
   * and the text is aligned onto its words. Set false to skip that pass (used by the pass itself).
   */
  wordTimingPass?: boolean;
}): Promise<CaptionWord[]> {
  const {
    modelId,
    pcm,
    durationSec,
    cacheKey,
    targetWindows,
    hasWebGpu,
    computeDevice = 'auto',
    language,
    accuracyMode,
    autoPunctuate,
    customProfanity = [],
    profanitySensitivity = 'medium',
    timeOffsetSec,
    speed = 1,
    uiLang = 'tr',
    signal,
    enableCheckpoint = true,
    keepCheckpoint = false,
    onProgress,
    onTelemetry,
    onPartialWords,
    onLanguageDetected,
    useWorkerPool = true,
    vadMode = 'silero',
  } = params;

  const safeSpeed = Math.max(0.25, speed || 1);
  const SR = 16000;
  const duration = durationSec && durationSec > 0 ? durationSec : pcm.length / SR;
  if (pcm.length < SR * 0.2) return [];

  const hardware = await detectWhisperHardware();
  const effectiveHardware = {
    ...hardware,
    hasWebGpu: hardware.hasWebGpu || hasWebGpu,
  };
  const preliminaryPlan = planWhisperExecution({
    hardware: effectiveHardware,
    modelId,
    computeDevice,
    accuracyMode,
    durationSec: duration,
  });

  let activeVadEngine: ActiveVadEngine = vadMode === 'rms' ? 'rms' : 'silero';
  onProgress?.(
    55,
    vadMode === 'silero'
      ? uiLang === 'tr'
        ? 'Konuşma aralıkları (Silero VAD) tespit ediliyor...'
        : 'Detecting speech intervals (Silero VAD)...'
      : uiLang === 'tr'
        ? 'Konuşma aralıkları (RMS VAD) tespit ediliyor...'
        : 'Detecting speech intervals (RMS VAD)...'
  );
  let speechSegments: Array<{ startSec: number; endSec: number }>;
  if (Array.isArray(targetWindows) && targetWindows.length > 0) {
    speechSegments = [];
    for (const [winIdx, win] of targetWindows.entries()) {
      const s0 = Math.max(0, win.startSec);
      const e0 = Math.min(duration, win.endSec);
      if (e0 - s0 < 0.25) continue;
      const startSample = Math.floor(s0 * SR);
      const endSample = Math.min(pcm.length, Math.ceil(e0 * SR));
      if (endSample - startSample < SR * 0.2) continue;
      const slice = pcm.subarray(startSample, endSample);
      const silero =
        vadMode === 'silero'
          ? await detectSpeechSegmentsWithSileroVad(slice, SR, {
              maxSegmentSec: preliminaryPlan.maxSegmentSec,
              signal,
              onProgress: (vadPct) =>
                onProgress?.(
                  55 + Math.round(((winIdx + vadPct / 100) / targetWindows.length) * 2),
                  uiLang === 'tr'
                    ? `Konuşma aralıkları aranıyor (${winIdx + 1}/${targetWindows.length} · %${vadPct})...`
                    : `Finding speech (${winIdx + 1}/${targetWindows.length} · ${vadPct}%)...`
                ),
            })
          : null;
      const subSegs =
        silero && silero.segments.length > 0
          ? silero.segments
          : detectSpeechSegmentsFromPcm(slice, SR, Math.min(20, preliminaryPlan.maxSegmentSec));
      if (subSegs.length > 0) {
        for (const sub of subSegs) {
          speechSegments.push({
            startSec: s0 + sub.startSec,
            endSec: Math.min(e0, s0 + sub.endSec),
          });
        }
      } else {
        speechSegments.push({ startSec: s0, endSec: e0 });
      }
    }
    activeVadEngine = 'rms';
  } else if (vadMode === 'silero') {
    const sileroResult = await detectSpeechSegmentsWithSileroVad(pcm, SR, {
      maxSegmentSec: preliminaryPlan.maxSegmentSec,
      signal,
      onProgress: (vadPct) => {
        onProgress?.(
          55 + Math.round((vadPct / 100) * 2),
          uiLang === 'tr'
            ? `Konuşma aralıkları (Silero VAD · %${vadPct})...`
            : `Detecting speech intervals (Silero VAD · ${vadPct}%)...`
        );
      },
    });
    if (sileroResult && sileroResult.segments.length > 0) {
      speechSegments = sileroResult.segments;
      activeVadEngine = 'silero';
    } else {
      activeVadEngine = 'rms-fallback';
      onProgress?.(
        56,
        uiLang === 'tr'
          ? 'Silero VAD kullanılamadı, hızlı RMS VAD ile devam ediliyor...'
          : 'Silero VAD unavailable, continuing with fast RMS VAD...'
      );
      speechSegments = detectSpeechSegmentsFromPcm(pcm, SR, preliminaryPlan.maxSegmentSec);
    }
  } else {
    // Hardware-tuned window size (12s short, 18s medium, 24s long match) minimizes encoder overhead
    // while keeping whisper_timestamped cleanly within Whisper's 30s attention context.
    speechSegments = detectSpeechSegmentsFromPcm(pcm, SR, preliminaryPlan.maxSegmentSec);
  }
  void activeVadEngine;

  const finalPlan = planWhisperExecution({
    hardware: effectiveHardware,
    modelId,
    computeDevice,
    accuracyMode,
    durationSec: duration,
    totalSegments: speechSegments.length,
  });

  const baseOptions: Record<string, unknown> = {
    chunk_length_s: finalPlan.chunkLengthSec,
    stride_length_s: finalPlan.strideLengthSec,
    task: 'transcribe',
    num_beams: finalPlan.numBeams,
    // Prevents Whisper hallucination loops on crowd/music (e.g. repeating one name 50+ times)
    no_repeat_ngram_size: 3,
    repetition_penalty: 1.05,
  };
  let resolvedDetectedCode: string | null = null;
  if (language !== 'auto') {
    const langSpec = getLanguageSpec(language);
    if (langSpec) {
      baseOptions.language = langSpec.whisperName;
    }
  }

  const specForTs = HARFIYEN_MODEL_SPECS.find((m) => m.id === modelId);
  const modelLabel = specForTs?.name ?? modelId;
  let timestampMode: 'word' | 'chunk' | 'none' =
    specForTs?.hfModelId && specForTs.hfModelId.includes('_timestamped') ? 'word' : 'chunk';
  const allWords: CaptionWord[] = [];
  const runStamp = Date.now();

  const appendSegmentOutput = (
    segIdx: number,
    seg: { startSec: number; endSec: number },
    output: {
      text?: string;
      chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
    },
    segTimestampMode: 'word' | 'chunk' | 'none'
  ) => {
    const segDur = Math.max(0.2, seg.endSec - seg.startSec);
    const rawChunks = Array.isArray(output.chunks)
      ? output.chunks.filter((c) => (c.text ?? '').trim().length > 0)
      : [];

    const hasValidChunks =
      rawChunks.length > 0 &&
      rawChunks.some((c) => typeof c.timestamp?.[0] === 'number' && Number.isFinite(c.timestamp[0]));

    if (hasValidChunks) {
      let lastEndLocal = 0;
      for (let ci = 0; ci < rawChunks.length; ci++) {
        const ch = rawChunks[ci];
        const rawText = (ch.text ?? '').trim();
        if (!rawText) continue;

        const t0Raw = typeof ch.timestamp?.[0] === 'number' ? ch.timestamp[0] : lastEndLocal;
        const t0 = Math.max(lastEndLocal, Math.min(segDur - 0.08, t0Raw));
        const nextT0 = rawChunks[ci + 1]?.timestamp?.[0];
        const t1Raw =
          typeof ch.timestamp?.[1] === 'number' && ch.timestamp[1] > t0
            ? ch.timestamp[1]
            : typeof nextT0 === 'number' && nextT0 > t0
              ? nextT0
              : segDur;
        const t1 = Math.max(t0 + 0.08, Math.min(segDur, t1Raw));
        lastEndLocal = t1;

        const chunkTokens = tokenizeCaptionText(rawText);
        if (chunkTokens.length === 1) {
          const tok = autoPunctuate ? chunkTokens[0] : chunkTokens[0].replace(/[.,!?;:]/g, '');
          if (tok) {
            const tlStart = timeOffsetSec + (seg.startSec + t0) / safeSpeed;
            const tlEnd = timeOffsetSec + (seg.startSec + t1) / safeSpeed;
            allWords.push({
              id: `w_onnx_${runStamp}_${segIdx}_${ci}`,
              text: tok,
              startTime: Number(tlStart.toFixed(2)),
              endTime: Number(Math.max(tlEnd, tlStart + 0.07).toFixed(2)),
              censored: isProfaneWord(tok, customProfanity, profanitySensitivity),
              timing: segTimestampMode === 'word' ? 'asr' : 'estimated',
            });
          }
        } else {
          const chunkWords = distributeTokensIntoSpan({
            tokens: chunkTokens,
            spanStartSec: seg.startSec + t0,
            spanEndSec: seg.startSec + t1,
            timeOffsetSec,
            speed: safeSpeed,
            autoPunctuate,
            customProfanity,
            profanitySensitivity,
            idPrefix: `w_onnx_${runStamp}_${segIdx}_${ci}`,
            pcm16k: pcm,
          });
          allWords.push(...chunkWords);
        }
      }
    } else if (output.text && output.text.trim()) {
      const segWords = distributeTokensIntoSpan({
        tokens: tokenizeCaptionText(output.text),
        spanStartSec: seg.startSec,
        spanEndSec: Math.min(duration, seg.endSec),
        timeOffsetSec,
        speed: safeSpeed,
        autoPunctuate,
        customProfanity,
        profanitySensitivity,
        idPrefix: `w_onnx_${runStamp}_${segIdx}`,
        pcm16k: pcm,
      });
      allWords.push(...segWords);
    }
  };

  const buildWordsFromOutputs = (
    outputs: Array<{
      segIdx: number;
      text?: string;
      chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
      timestampMode: 'word' | 'chunk' | 'none';
    }>
  ): CaptionWord[] => {
    const built: CaptionWord[] = [];
    for (const r of outputs) {
      const seg = speechSegments[r.segIdx];
      if (!seg) continue;
      const prevLen = allWords.length;
      appendSegmentOutput(r.segIdx, seg, r, r.timestampMode);
      for (let i = prevLen; i < allWords.length; i++) built.push(allWords[i]);
      allWords.length = prevLen;
    }
    built.sort((a, b) => a.startTime - b.startTime);
    for (let i = 1; i < built.length; i++) {
      if (built[i].startTime < built[i - 1].endTime) {
        built[i - 1].endTime = Number(
          Math.max(built[i - 1].startTime + 0.06, built[i].startTime - 0.01).toFixed(2)
        );
      }
    }
    return built;
  };

  // IndexedDB checkpoint & resume for medium/long videos (>= 3 minutes)
  const shouldCheckpoint = enableCheckpoint && duration >= 180 && speechSegments.length >= 6;
  const checkpointKey = shouldCheckpoint
    ? buildWhisperCheckpointKey({
        cacheKey: keepCheckpoint ? `keep:${accuracyMode}:${cacheKey ?? ''}` : cacheKey,
        modelId,
        language,
        durationSec: duration,
        segmentCount: speechSegments.length,
        pcm,
      })
    : null;

  let preCompletedResults: WhisperSegmentOutput[] = [];
  if (checkpointKey && !signal?.aborted) {
    const saved = await loadWhisperCheckpoint(checkpointKey, speechSegments.length);
    if (saved && saved.segments.length > 0 && (keepCheckpoint || saved.segments.length < speechSegments.length)) {
      preCompletedResults = saved.segments;
      if (saved.detectedLanguageCode) {
        resolvedDetectedCode = saved.detectedLanguageCode;
        const langSpec = getLanguageSpec(saved.detectedLanguageCode);
        if (langSpec) baseOptions.language = langSpec.whisperName;
      }
      onProgress?.(
        55,
        uiLang === 'tr'
          ? `Önceki kayıttan devam ediliyor (${saved.segments.length}/${speechSegments.length} bölüm hazır)...`
          : `Resuming from checkpoint (${saved.segments.length}/${speechSegments.length} segments ready)...`
      );
      if (onPartialWords) {
        const resumedWords = buildWordsFromOutputs(preCompletedResults);
        if (resumedWords.length > 0) onPartialWords(resumedWords);
      }
    }
  }

  let handledByWorkerPool = false;
  let wasAborted = Boolean(signal?.aborted);
  const canUseWorkers =
    useWorkerPool &&
    typeof Worker !== 'undefined' &&
    Boolean(specForTs?.hfModelId) &&
    speechSegments.length > 0;

  if (!wasAborted && canUseWorkers && specForTs?.hfModelId) {
    try {
      const jobs = speechSegments
        .map((seg, segIdx) => {
          const sStart = Math.max(0, Math.floor(seg.startSec * SR));
          const sEnd = Math.min(pcm.length, Math.ceil(seg.endSec * SR));
          if (sEnd - sStart < 1600) return null;
          return {
            segIdx,
            startSec: seg.startSec,
            endSec: seg.endSec,
            pcm: pcm.subarray(sStart, sEnd),
          };
        })
        .filter((j): j is NonNullable<typeof j> => j !== null);

      if (jobs.length > 0) {
        const langSamples =
          language === 'auto' && !baseOptions.language
            ? selectLanguageDetectionSamples(pcm, speechSegments, SR)
            : undefined;
        let lastCheckpointSavedCount = preCompletedResults.length;
        let lastCheckpointSavedAt = Date.now();
        let lastPartialEmittedCount = preCompletedResults.length;

        const poolRes = await runWhisperWorkerPool({
          modelId,
          hfModelId: specForTs.hfModelId,
          isLargeTier: modelId === 'whisper_large_v3_turbo' || modelId === 'whisper_medium',
          isTinyQuant: modelId === 'mihu' || modelId === 'duyu',
          hardware: effectiveHardware,
          plan: finalPlan,
          allowFallbackToWasm: computeDevice === 'auto',
          segments: jobs,
          preCompletedResults,
          languageSamplesForDetect: langSamples,
          resolveWhisperLanguageName: (code) => getLanguageSpec(code)?.whisperName ?? code,
          baseOptions,
          initialTimestampMode: timestampMode,
          modelLabel,
          uiLang,
          signal,
          onProgress,
          onTelemetry,
          onLanguageDetected: (code) => {
            resolvedDetectedCode = code;
            onLanguageDetected?.(code);
          },
          onSegmentsCompleted: (soFar, detLang) => {
            const now = Date.now();
            if (
              checkpointKey &&
              (soFar.length - lastCheckpointSavedCount >= 4 || now - lastCheckpointSavedAt >= 7000)
            ) {
              lastCheckpointSavedCount = soFar.length;
              lastCheckpointSavedAt = now;
              void saveWhisperCheckpoint({
                key: checkpointKey,
                modelId,
                language,
                segmentCount: speechSegments.length,
                durationSec: duration,
                detectedLanguageCode: detLang ?? resolvedDetectedCode,
                updatedAt: now,
                segments: soFar,
              });
            }
            if (onPartialWords && soFar.length - lastPartialEmittedCount >= 6) {
              lastPartialEmittedCount = soFar.length;
              const liveWords = buildWordsFromOutputs(soFar);
              if (liveWords.length > 0) onPartialWords(liveWords);
            }
          },
        });

        wasAborted = poolRes.aborted;
        if (poolRes.detectedLanguageCode) {
          resolvedDetectedCode = poolRes.detectedLanguageCode;
        }
        for (const r of poolRes.results) {
          const seg = speechSegments[r.segIdx];
          if (seg) appendSegmentOutput(r.segIdx, seg, r, r.timestampMode);
        }
        if (checkpointKey) {
          if (keepCheckpoint || (wasAborted && poolRes.results.length > 0 && poolRes.results.length < jobs.length)) {
            await saveWhisperCheckpoint({
              key: checkpointKey,
              modelId,
              language,
              segmentCount: speechSegments.length,
              durationSec: duration,
              detectedLanguageCode: resolvedDetectedCode,
              updatedAt: Date.now(),
              segments: poolRes.results,
            });
          } else if (!wasAborted) {
            await deleteWhisperCheckpoint(checkpointKey);
          }
        }
        handledByWorkerPool = true;
      }
    } catch (workerErr) {
      if (signal?.aborted) {
        wasAborted = true;
        handledByWorkerPool = true;
      } else {
        console.warn('[whisper] Worker pool failed; falling back to main-thread pipeline.', workerErr);
      }
    }
  }

  if (!handledByWorkerPool && !wasAborted) {
    const asr = await loadLocalAsrPipeline(modelId, hasWebGpu, onProgress, computeDevice);
    if (language === 'auto' && !baseOptions.language) {
      onProgress?.(56, 'Videonun konuşma dili tespit ediliyor...');
      const detected = await detectSpokenLanguageWithWhisper(asr, pcm, speechSegments);
      if (detected) {
        resolvedDetectedCode = detected.code;
        baseOptions.language = detected.whisperName;
        onLanguageDetected?.(detected.code);
        const spec = getLanguageSpec(detected.code);
        onProgress?.(
          57,
          `Konuşma dili tespit edildi: ${spec ? `${spec.labelTr} (${spec.badge})` : detected.code.toUpperCase()}`
        );
      }
    }

    const completedSet = new Set(preCompletedResults.map((r) => r.segIdx));
    for (const r of preCompletedResults) {
      const seg = speechSegments[r.segIdx];
      if (seg) appendSegmentOutput(r.segIdx, seg, r, r.timestampMode);
    }

    const totalSegAudio = speechSegments.reduce((s, seg) => s + Math.max(0.2, seg.endSec - seg.startSec), 0);
    let doneSegAudio = 0;
    const inferStartMs = performance.now();

    for (let segIdx = 0; segIdx < speechSegments.length; segIdx++) {
      if (signal?.aborted) {
        wasAborted = true;
        break;
      }
      if (completedSet.has(segIdx)) {
        doneSegAudio += Math.max(0.2, speechSegments[segIdx].endSec - speechSegments[segIdx].startSec);
        continue;
      }
      const seg = speechSegments[segIdx];
      const sStartSample = Math.max(0, Math.floor(seg.startSec * SR));
      const sEndSample = Math.min(pcm.length, Math.ceil(seg.endSec * SR));
      if (sEndSample - sStartSample < 1600) continue;

      const segPcm = pcm.subarray(sStartSample, sEndSample);
      const pct = 58 + Math.round(((segIdx + 1) / Math.max(1, speechSegments.length)) * 38);
      const status = `${modelLabel} çözümlüyor (${segIdx + 1}/${speechSegments.length} konuşma bölümü)...`;
      onProgress?.(pct, status);

      let output: {
        text?: string;
        chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
      };

      if (timestampMode === 'word') {
        try {
          output = await asr(segPcm, { ...baseOptions, return_timestamps: 'word' });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/cross attention|output_attentions|timestamp/i.test(msg)) {
            timestampMode = 'chunk';
            try {
              output = await asr(segPcm, { ...baseOptions, return_timestamps: true });
            } catch {
              timestampMode = 'none';
              output = await asr(segPcm, { ...baseOptions, return_timestamps: false });
            }
          } else {
            throw err;
          }
        }
      } else if (timestampMode === 'chunk') {
        try {
          output = await asr(segPcm, { ...baseOptions, return_timestamps: true });
        } catch {
          timestampMode = 'none';
          output = await asr(segPcm, { ...baseOptions, return_timestamps: false });
        }
      } else {
        output = await asr(segPcm, { ...baseOptions, return_timestamps: false });
      }

      appendSegmentOutput(segIdx, seg, output, timestampMode);
      doneSegAudio += Math.max(0.2, seg.endSec - seg.startSec);
      const elapsedSec = Math.max(0.05, (performance.now() - inferStartMs) / 1000);
      const speedXrt = doneSegAudio / elapsedSec;
      const etaSec = speedXrt > 0.05 ? Math.max(0, totalSegAudio - doneSegAudio) / speedXrt : null;
      onTelemetry?.({
        hardwareTier: finalPlan.hardwareTier,
        hardwareTierLabel:
          uiLang === 'tr' ? finalPlan.hardwareTierLabelTr : finalPlan.hardwareTierLabelEn,
        device: finalPlan.preferredDevice,
        dtypeLabel: finalPlan.dtypeLabel,
        gpuLabel: finalPlan.preferredDevice === 'webgpu' ? effectiveHardware.gpuLabel : undefined,
        cpuCores: effectiveHardware.cpuCores,
        deviceMemoryGb: effectiveHardware.deviceMemoryGb,
        workerCount: 1,
        activeWorkers: 1,
        batchSize: 1,
        batchBackoff: false,
        wasmThreadsPerWorker: effectiveHardware.crossOriginIsolated
          ? Math.max(1, Math.min(4, effectiveHardware.cpuCores - 1))
          : 1,
        crossOriginIsolated: effectiveHardware.crossOriginIsolated,
        segmentsDone: segIdx + 1,
        segmentsTotal: speechSegments.length,
        audioSecDone: doneSegAudio,
        audioSecTotal: totalSegAudio,
        speedXrt,
        etaSec,
        elapsedSec,
        fallbackUsed: true,
        statusText: status,
      });
    }
    if (checkpointKey && !wasAborted) {
      await deleteWhisperCheckpoint(checkpointKey);
    }
  }

  // Guarantee strictly non-overlapping chronological order
  allWords.sort((a, b) => a.startTime - b.startTime);
  for (let i = 1; i < allWords.length; i++) {
    if (allWords[i].startTime < allWords[i - 1].endTime) {
      allWords[i - 1].endTime = Number(
        Math.max(allWords[i - 1].startTime + 0.06, allWords[i].startTime - 0.01).toFixed(2)
      );
    }
  }

  if (
    !wasAborted &&
    params.wordTimingPass !== false &&
    !finalPlan.skipSecondTimingPass &&
    allWords.some((w) => w.timing === 'estimated')
  ) {
    const timingModelId = pickWordTimingModel(modelId);
    if (timingModelId && timingModelId !== modelId) {
      try {
        onProgress?.(97, 'Kelime zamanları ses üzerinden ölçülüyor...');
        const timingLang: TranscriptionLangCode =
          language !== 'auto'
            ? language
            : resolvedDetectedCode && getLanguageSpec(resolvedDetectedCode)
              ? (resolvedDetectedCode as TranscriptionLangCode)
              : 'auto';
        const timed = await transcribePcmWithLocalOnnxModel({
          ...params,
          modelId: timingModelId,
          language: timingLang,
          accuracyMode: 'fast',
          autoPunctuate: false,
          wordTimingPass: false,
          enableCheckpoint: false,
          onProgress: undefined,
          onTelemetry: undefined,
          onPartialWords: undefined,
          onLanguageDetected: undefined,
        });
        const asrTimed = timed.filter((w) => w.timing === 'asr');
        if (asrTimed.length >= Math.max(2, timed.length * 0.5)) {
          const aligned = alignTextToTimedWords(
            allWords.map((w) => w.text),
            asrTimed.map((w) => ({ text: w.text, start: w.startTime, end: w.endTime }))
          );
          if (alignmentCoverage(aligned) >= 0.3) {
            aligned.forEach((a, i) => {
              // A word stays in the piece of audio it was heard in. Words without a match are spread
              // between their neighbours, which can be many minutes apart across a silent stretch.
              if (Math.abs(a.start - allWords[i].startTime) > MAX_WHISPER_WINDOW_SEC) return;
              if (a.end - a.start > MAX_WORD_SEC) a.end = a.start + MAX_WORD_SEC;
              allWords[i].startTime = Number(a.start.toFixed(2));
              allWords[i].endTime = Number(Math.max(a.end, a.start + 0.04).toFixed(2));
              allWords[i].timing = a.timing === 'aligned' ? 'aligned' : 'interpolated';
            });
          }
        }
      } catch (err) {
        console.warn('[word-timing] timing pass failed; keeping loudness-based estimates.', err);
      }
    }
  }

  onProgress?.(100, 'Tamamlandı');
  return allWords;
}

/** Local Whisper models whose ONNX export returns word-level timestamps. */
export function isWordTimestampModel(modelId: LocalModelId): boolean {
  const spec = HARFIYEN_MODEL_SPECS.find((m) => m.id === modelId);
  return Boolean(spec?.hfModelId && spec.hfModelId.includes('_timestamped'));
}

/** The model used to time words for a transcript whose text came from `modelId`. */
export function pickWordTimingModel(modelId: LocalModelId | 'gemini'): LocalModelId | null {
  if (modelId !== 'gemini' && isWordTimestampModel(modelId as LocalModelId)) return modelId as LocalModelId;
  // whisper-base_timestamped: small download, multilingual, good enough for timing.
  const preferred = HARFIYEN_MODEL_SPECS.find((m) => m.id === 'seda' && isWordTimestampModel(m.id));
  if (preferred) return preferred.id;
  const any = HARFIYEN_MODEL_SPECS.find((m) => isWordTimestampModel(m.id));
  return any ? any.id : null;
}

/**
 * Times the words of `tokens` (text from Gemini or any other source) against the audio in
 * `pcm` (16 kHz mono). Returns times in seconds from the start of `pcm`. Uses a local
 * word-timestamp Whisper model; if that model cannot run, falls back to loudness-based
 * estimates inside the detected speech windows and marks every word 'estimated'.
 */
export async function timeTranscriptAgainstAudio(params: {
  tokens: string[];
  pcm: Float32Array;
  language: TranscriptionLangCode;
  hasWebGpu: boolean;
  computeDevice?: ComputeDeviceMode;
  onProgress?: (pct: number, statusText: string) => void;
}): Promise<{ words: AlignedToken[]; source: 'aligned' | 'estimated'; error?: string }> {
  const { tokens, pcm, language, hasWebGpu, computeDevice, onProgress } = params;
  if (tokens.length === 0) return { words: [], source: 'aligned' };
  const timingModelId = pickWordTimingModel('gemini');
  let failure = 'no word-timestamp model in the catalog';
  if (timingModelId) {
    try {
      const timed = await transcribePcmWithLocalOnnxModel({
        modelId: timingModelId,
        pcm,
        hasWebGpu,
        computeDevice,
        language,
        accuracyMode: 'fast',
        autoPunctuate: false,
        timeOffsetSec: 0,
        speed: 1,
        wordTimingPass: false,
        onProgress,
      });
      const asrTimed: TimedToken[] = timed
        .filter((w) => w.timing === 'asr')
        .map((w) => ({ text: w.text, start: w.startTime, end: w.endTime }));
      if (asrTimed.length >= 2) {
        const words = alignTextToTimedWords(tokens, asrTimed);
        if (alignmentCoverage(words) >= 0.3) return { words, source: 'aligned' };
        failure = 'the timing model heard too few of the transcript words';
      } else {
        failure = 'the timing model returned no word timestamps';
      }
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
    }
  }
  return { words: estimateTokenTimesFromPcm(tokens, pcm), source: 'estimated', error: failure };
}

/** Loudness-based placement of `tokens` across the speech windows of `pcm` (no ASR). */
export function estimateTokenTimesFromPcm(tokens: string[], pcm: Float32Array): AlignedToken[] {
  const SR = 16000;
  const duration = pcm.length / SR;
  let segments = detectSpeechSegmentsFromPcm(pcm, SR, 10);
  if (segments.length === 0) segments = [{ startSec: 0, endSec: duration }];
  const totalSpeech = segments.reduce((s, seg) => s + (seg.endSec - seg.startSec), 0) || 1;
  const letters = tokens.map((t) => Math.max(1, t.replace(/[^\p{L}\p{N}]/gu, '').length));
  const totalLetters = letters.reduce((s, n) => s + n, 0);
  const out: AlignedToken[] = [];
  let tokenIdx = 0;
  let lettersUsed = 0;
  let speechUsed = 0;
  for (let s = 0; s < segments.length && tokenIdx < tokens.length; s += 1) {
    const seg = segments[s];
    speechUsed += seg.endSec - seg.startSec;
    const lettersHere = s === segments.length - 1 ? totalLetters : Math.round((speechUsed / totalSpeech) * totalLetters);
    const group: string[] = [];
    while (tokenIdx < tokens.length && (lettersUsed < lettersHere || group.length === 0)) {
      lettersUsed += letters[tokenIdx];
      group.push(tokens[tokenIdx]);
      tokenIdx += 1;
    }
    if (s === segments.length - 1) {
      while (tokenIdx < tokens.length) group.push(tokens[tokenIdx++]);
    }
    const placed = distributeTokensIntoSpan({
      tokens: group,
      spanStartSec: seg.startSec,
      spanEndSec: seg.endSec,
      timeOffsetSec: 0,
      speed: 1,
      autoPunctuate: true,
      customProfanity: [],
      idPrefix: 'est',
      pcm16k: pcm,
    });
    for (const w of placed) out.push({ text: w.text, start: w.startTime, end: w.endTime, timing: 'estimated' });
  }
  return out;
}

export async function transcribeWithLocalOnnxModel(params: {
  modelId: LocalModelId;
  audioBlob: Blob;
  cacheKey?: string;
  fallbackUrl?: string;
  hasWebGpu: boolean;
  computeDevice?: ComputeDeviceMode;
  language: TranscriptionLangCode;
  accuracyMode: AccuracyMode;
  autoPunctuate: boolean;
  customProfanity: string[];
  profanitySensitivity?: ProfanitySensitivity;
  timeOffsetSec: number;
  sourceOffsetSec?: number;
  clipDurationSec?: number;
  speed?: number;
  uiLang?: 'tr' | 'en';
  signal?: AbortSignal;
  vadMode?: VadMode;
  onProgress?: (pct: number, statusText: string) => void;
  onTelemetry?: (telemetry: WhisperTelemetry) => void;
  onPartialWords?: (words: CaptionWord[]) => void;
  onLanguageDetected?: (langCode: string) => void;
}): Promise<CaptionWord[]> {
  const {
    modelId,
    audioBlob,
    cacheKey,
    fallbackUrl,
    hasWebGpu,
    computeDevice = 'auto',
    language,
    accuracyMode,
    autoPunctuate,
    customProfanity,
    profanitySensitivity = 'medium',
    timeOffsetSec,
    sourceOffsetSec = 0,
    clipDurationSec,
    speed = 1,
    uiLang = 'tr',
    signal,
    vadMode = 'silero',
    onProgress,
    onTelemetry,
    onPartialWords,
    onLanguageDetected,
  } = params;

  const safeSpeed = Math.max(0.25, speed || 1);

  // Extract & cache 16kHz PCM FIRST while the browser's File read permission is fresh,
  // before waiting potentially minutes for Whisper ONNX model weights to download!
  onProgress?.(6, 'Ses 16kHz mono formatına çözülüyor ve belleğe alınıyor...');
  const sourceSliceDur =
    clipDurationSec != null && clipDurationSec > 0 ? clipDurationSec * safeSpeed : undefined;
  const { pcm, duration } = await resampleTo16kMonoFloat32(audioBlob, {
    startSec: sourceOffsetSec,
    durationSec: sourceSliceDur,
    cacheKey,
    fallbackUrl,
  });

  if (signal?.aborted) return [];

  return transcribePcmWithLocalOnnxModel({
    modelId,
    pcm,
    durationSec: duration,
    cacheKey: cacheKey ?? fallbackUrl,
    hasWebGpu,
    computeDevice,
    language,
    accuracyMode,
    autoPunctuate,
    customProfanity,
    profanitySensitivity,
    timeOffsetSec,
    speed: safeSpeed,
    uiLang,
    signal,
    vadMode,
    onProgress,
    onTelemetry,
    onPartialWords,
    onLanguageDetected,
  });
}


function guessSourceLanguageFromText(text: string): TargetLangCode {
  if (/[ğüşöçıİĞÜŞÖÇ]/.test(text)) return 'tr';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u3040-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(text)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
  if (/[äöüßÄÖÜ]/.test(text)) return 'de';
  if (/[éèêëàâçôûùïî]/i.test(text)) return 'fr';
  if (/[ñ¿¡áíóú]/i.test(text)) return 'es';
  return 'en';
}

export async function loadLocalTranslationPipeline(
  modelId: TranslationModelId,
  hasWebGpu: boolean,
  onProgress?: (pct: number, statusText: string) => void,
  computeDevice: ComputeDeviceMode = 'auto'
): Promise<TranslationPipeline> {
  const spec = HARFIYEN_TRANSLATION_MODELS.find((m) => m.id === modelId);
  if (!spec || !spec.hfModelId) {
    throw new Error('Selected translation engine is not a local ONNX model.');
  }

  // Seq2seq NLLB / M2M100 ONNX decoders run most reliably on wasm or webgpu with automatic fallback
  const preferredDevice = resolvePreferredDevice(computeDevice, hasWebGpu, false);
  const cacheKey = `${modelId}:${preferredDevice}`;
  const cached = loadedTranslationPipelines.get(cacheKey);
  if (cached) return cached;

  onProgress?.(
    6,
    `Yerel çeviri modeli yükleniyor (${spec.name} · ${preferredDevice === 'webgpu' ? 'WebGPU' : 'WASM'})...`
  );

  const transformers = await import('@huggingface/transformers');
  transformers.env.allowLocalModels = false;
  transformers.env.useBrowserCache = true;

  const createPipe = async (dev: 'webgpu' | 'wasm') => {
    return (await transformers.pipeline(
      'translation',
      spec.hfModelId!,
      {
        device: dev,
        dtype: 'q8',
        progress_callback: (info: { status?: string; progress?: number; file?: string }) => {
          if (typeof info.progress === 'number') {
            onProgress?.(
              Math.max(6, Math.min(92, Math.round(info.progress * 0.85))),
              info.file ? `${info.file} (${Math.round(info.progress)}%)` : `${Math.round(info.progress)}%`
            );
          } else if (info.status) {
            onProgress?.(12, info.status);
          }
        },
      } as Record<string, unknown>
    )) as unknown as TranslationPipeline;
  };

  let pipe: TranslationPipeline;
  let actualDevice: 'webgpu' | 'wasm' = preferredDevice;
  try {
    pipe = await createPipe(preferredDevice);
  } catch (err) {
    if (preferredDevice === 'webgpu' && computeDevice === 'auto') {
      onProgress?.(12, 'Çeviri modeli WASM (CPU) moduna geçiyor...');
      actualDevice = 'wasm';
      pipe = await createPipe('wasm');
    } else {
      throw err;
    }
  }

  loadedTranslationPipelines.set(`${modelId}:${actualDevice}`, pipe);
  markTranslationModelDownloaded(modelId, true);
  onProgress?.(100, 'Hazır');
  return pipe;
}

export async function translateCaptionsWithLocalOnnx(params: {
  modelId: TranslationModelId;
  words: CaptionWord[];
  sourceLang: TranscriptionLangCode;
  targetLang: TargetLangCode;
  hasWebGpu: boolean;
  computeDevice: ComputeDeviceMode;
  customProfanity: string[];
  onProgress?: (pct: number, statusText: string) => void;
}): Promise<CaptionWord[]> {
  const {
    modelId,
    words,
    sourceLang,
    targetLang,
    hasWebGpu,
    computeDevice,
    customProfanity,
    onProgress,
  } = params;

  const phrases = groupCaptionWordsIntoSentences(words);
  if (phrases.length === 0) return [];

  const resolvedSourceCode: TargetLangCode =
    sourceLang === 'auto'
      ? guessSourceLanguageFromText(phrases.map((p) => p.text).join(' '))
      : sourceLang;

  const srcSpec = getLanguageSpec(resolvedSourceCode) ?? SUPPORTED_LANGUAGES[0];
  const tgtSpec = getLanguageSpec(targetLang) ?? SUPPORTED_LANGUAGES[1];

  const translator = await loadLocalTranslationPipeline(
    modelId,
    hasWebGpu,
    onProgress,
    computeDevice
  );

  const translatedTexts: string[] = [];

  for (let i = 0; i < phrases.length; i++) {
    const ph = phrases[i];
    const pct = 50 + Math.round(((i + 1) / phrases.length) * 46);
    onProgress?.(pct, `Çevriliyor (${i + 1}/${phrases.length}): ${srcSpec.badge} → ${tgtSpec.badge}`);

    const opts =
      modelId === 'm2m100'
        ? { src_lang: srcSpec.m2mCode, tgt_lang: tgtSpec.m2mCode, max_new_tokens: 128 }
        : { src_lang: srcSpec.nllbCode, tgt_lang: tgtSpec.nllbCode, max_new_tokens: 128 };

    const res = await translator(ph.text, opts);
    const outText = (Array.isArray(res) ? res[0]?.translation_text : res?.translation_text) ?? '';
    translatedTexts.push(outText.trim());
  }

  onProgress?.(100, 'Çeviri tamamlandı');
  return spreadTranslationOverSentences(phrases, translatedTexts, customProfanity);
}
