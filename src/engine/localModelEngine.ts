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

export interface LanguageOptionSpec {
  code: TargetLangCode;
  badge: string;
  labelTr: string;
  labelEn: string;
  whisperName: string;
  nllbCode: string;
  m2mCode: string;
}

export const SUPPORTED_LANGUAGES: LanguageOptionSpec[] = [
  { code: 'tr', badge: 'TR', labelTr: 'Türkçe', labelEn: 'Turkish', whisperName: 'turkish', nllbCode: 'tur_Latn', m2mCode: 'tr' },
  { code: 'en', badge: 'EN', labelTr: 'İngilizce', labelEn: 'English', whisperName: 'english', nllbCode: 'eng_Latn', m2mCode: 'en' },
  { code: 'de', badge: 'DE', labelTr: 'Almanca', labelEn: 'German', whisperName: 'german', nllbCode: 'deu_Latn', m2mCode: 'de' },
  { code: 'fr', badge: 'FR', labelTr: 'Fransızca', labelEn: 'French', whisperName: 'french', nllbCode: 'fra_Latn', m2mCode: 'fr' },
  { code: 'es', badge: 'ES', labelTr: 'İspanyolca', labelEn: 'Spanish', whisperName: 'spanish', nllbCode: 'spa_Latn', m2mCode: 'es' },
  { code: 'it', badge: 'IT', labelTr: 'İtalyanca', labelEn: 'Italian', whisperName: 'italian', nllbCode: 'ita_Latn', m2mCode: 'it' },
  { code: 'pt', badge: 'PT', labelTr: 'Portekizce', labelEn: 'Portuguese', whisperName: 'portuguese', nllbCode: 'por_Latn', m2mCode: 'pt' },
  { code: 'ru', badge: 'RU', labelTr: 'Rusça', labelEn: 'Russian', whisperName: 'russian', nllbCode: 'rus_Cyrl', m2mCode: 'ru' },
  { code: 'ar', badge: 'AR', labelTr: 'Arapça', labelEn: 'Arabic', whisperName: 'arabic', nllbCode: 'arb_Arab', m2mCode: 'ar' },
  { code: 'ja', badge: 'JA', labelTr: 'Japonca', labelEn: 'Japanese', whisperName: 'japanese', nllbCode: 'jpn_Jpan', m2mCode: 'ja' },
  { code: 'ko', badge: 'KO', labelTr: 'Korece', labelEn: 'Korean', whisperName: 'korean', nllbCode: 'kor_Hang', m2mCode: 'ko' },
  { code: 'zh', badge: 'ZH', labelTr: 'Çince', labelEn: 'Chinese', whisperName: 'chinese', nllbCode: 'zho_Hans', m2mCode: 'zh' },
  { code: 'nl', badge: 'NL', labelTr: 'Felemenkçe', labelEn: 'Dutch', whisperName: 'dutch', nllbCode: 'nld_Latn', m2mCode: 'nl' },
  { code: 'az', badge: 'AZ', labelTr: 'Azerice', labelEn: 'Azerbaijani', whisperName: 'azerbaijani', nllbCode: 'azj_Latn', m2mCode: 'az' },
];

export function getLanguageSpec(code: string): LanguageOptionSpec | undefined {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code);
}

export interface LocalModelSpec {
  id: LocalModelId;
  name: string;
  hfModelId: string | null;
  sizeLabel: string;
  approxMb: number;
  requiresWebGpu: boolean;
  languagesTr: string;
  languagesEn: string;
  descTr: string;
  descEn: string;
  recommendedForCpu: boolean;
}

export const HARFIYEN_MODEL_SPECS: LocalModelSpec[] = [
  {
    id: 'whisper_large_v3_turbo',
    name: 'Whisper Large v3 Turbo (ONNX)',
    hfModelId: 'onnx-community/whisper-large-v3-turbo',
    sizeLabel: '~820 MB',
    approxMb: 820,
    requiresWebGpu: true,
    languagesTr: '99 Dil · Stüdyo doğruluk + yüksek hız',
    languagesEn: '99 Languages · Studio accuracy + Turbo speed',
    descTr: 'OpenAI Whisper Large v3 Turbo (809M, 4 decoder katmanı). Türkçe ve çok dilli zorlu kayıtlarda en yüksek yerel doğruluk; RTX/WebGPU için fp16+q4 optimize.',
    descEn: 'OpenAI Whisper Large v3 Turbo (809M). Highest local Turkish & multilingual accuracy with fp16+q4 WebGPU optimization.',
    recommendedForCpu: false,
  },
  {
    id: 'whisper_medium',
    name: 'Whisper Medium (ONNX)',
    hfModelId: 'onnx-community/whisper-medium',
    sizeLabel: '~520 MB',
    approxMb: 520,
    requiresWebGpu: true,
    languagesTr: '99 Dil · Dengeli yüksek doğruluk',
    languagesEn: '99 Languages · Balanced high accuracy',
    descTr: 'Whisper Medium çok dilli yerel ONNX modeli. Small ile Large v3 Turbo arasında dengeli VRAM tüketimi ve güçlü Türkçe tanıma.',
    descEn: 'Whisper Medium multilingual local ONNX model. Balanced VRAM footprint and strong accuracy between Small and Large v3 Turbo.',
    recommendedForCpu: false,
  },
  {
    id: 'whisper_turbo',
    name: 'Whisper Small (Kelime Zamanlı)',
    hfModelId: 'onnx-community/whisper-small_timestamped',
    sizeLabel: '~460 MB',
    approxMb: 460,
    requiresWebGpu: true,
    languagesTr: '99 Dil · Yüksek doğruluk + kelime zamanı',
    languagesEn: '99 Languages · High accuracy + word timestamps',
    descTr: 'Whisper Small yüksek doğruluklu çok dilli konuşma tanıma ve gerçek cross-attention kelime zaman damgası. Ekran kartı (WebGPU) için önerilir.',
    descEn: 'Whisper Small multilingual ASR with native cross-attention word-level timestamps. Recommended for WebGPU GPUs.',
    recommendedForCpu: false,
  },
  {
    id: 'seda',
    name: 'Whisper Base (Kelime Zamanlı)',
    hfModelId: 'onnx-community/whisper-base_timestamped',
    sizeLabel: '~195 MB',
    approxMb: 195,
    requiresWebGpu: false,
    languagesTr: '99 Dil · Varsayılan hızlı + kelime zamanı',
    languagesEn: '99 Languages · Default fast + word timestamps',
    descTr: 'Whisper Base cross-attention kelime zaman damgalı varsayılan ClipCut profili. Hem WebGPU hem WASM uyumlu hızlı model.',
    descEn: 'Default Whisper Base profile exported with cross-attention word-level timestamps (WebGPU & WASM).',
    recommendedForCpu: true,
  },
  {
    id: 'mihu',
    name: 'Whisper Tiny (Ultra Hızlı)',
    hfModelId: 'onnx-community/whisper-tiny_timestamped',
    sizeLabel: '~105 MB',
    approxMb: 105,
    requiresWebGpu: false,
    languagesTr: 'TR / EN · En düşük gecikme + kelime zamanı',
    languagesEn: 'TR / EN · Lowest latency + word timestamps',
    descTr: 'Whisper Tiny anlık taslak altyazı ve düşük RAM tüketimi için kuantalama (q8) odaklı en hızlı kelime zamanlı profil.',
    descEn: 'Fastest quantized Whisper Tiny local profile with native word timestamps for minimal RAM usage.',
    recommendedForCpu: true,
  },
  {
    id: 'duyu',
    name: 'Whisper Tiny CPU / WASM (Hafif)',
    hfModelId: 'onnx-community/whisper-tiny_timestamped',
    sizeLabel: '~105 MB',
    approxMb: 105,
    requiresWebGpu: false,
    languagesTr: 'Ekran kartsız cihazlar · WASM kelime zamanı',
    languagesEn: 'No-GPU devices · WASM word timestamps',
    descTr: 'WebGPU olmayan bilgisayarlarda kararlı çalışan saf WebAssembly (WASM) Whisper Tiny konuşma tanıma profili.',
    descEn: 'Pure WebAssembly (WASM) Whisper Tiny word-timestamped ASR profile for systems without WebGPU.',
    recommendedForCpu: true,
  },
  {
    id: 'gemini',
    name: 'Gemini AI Hibrit (Bulut)',
    hfModelId: null,
    sizeLabel: '0 MB (Bulut)',
    approxMb: 0,
    requiresWebGpu: false,
    languagesTr: '100+ Dil · Bulut tabanlı noktalama',
    languagesEn: '100+ Languages · Cloud punctuation accuracy',
    descTr: 'Yerel model indirmeden sunucu taraflı Gemini ile deşifre ve küfür tespiti.',
    descEn: 'Zero local disk footprint using server-side Gemini for high-accuracy transcription.',
    recommendedForCpu: true,
  },
];

export interface TranslationModelSpec {
  id: TranslationModelId;
  name: string;
  hfModelId: string | null;
  sizeLabel: string;
  descTr: string;
  descEn: string;
  isLocal: boolean;
}

export const HARFIYEN_TRANSLATION_MODELS: TranslationModelSpec[] = [
  {
    id: 'nllb_200',
    name: 'NLLB-200 Distilled (Yerel ONNX)',
    hfModelId: 'Xenova/nllb-200-distilled-600M',
    sizeLabel: '~360 MB (q8)',
    descTr: 'Meta NLLB-200 yerel sinirsel çeviri modeli. 200 dil arasında (TR↔EN, DE, FR, ES, AR, RU vb.) internet olmadan tarayıcıda çalışır.',
    descEn: 'Meta NLLB-200 local neural translation model across 200 languages directly in-browser (WebGPU / WASM).',
    isLocal: true,
  },
  {
    id: 'm2m100',
    name: 'M2M100 418M (Yerel ONNX)',
    hfModelId: 'Xenova/m2m100_418M',
    sizeLabel: '~290 MB (q8)',
    descTr: '100 dil destekli çoktan-çoğa yerel ONNX çeviri modeli. Ekran kartı veya işlemci ile çevrimdışı altyazı çevirisi.',
    descEn: '100-language many-to-many local ONNX translation model for offline subtitle translation.',
    isLocal: true,
  },
  {
    id: 'ai_cloud',
    name: 'AI Çeviri (Gemini / OpenAI / Claude / Ollama)',
    hfModelId: null,
    sizeLabel: '0 MB (Anında)',
    descTr: 'Model indirmeden seçili AI kurgu sağlayıcısıyla bağlam duyarlı, doğal deyimli ve zaman damgalı altyazı çevirisi.',
    descEn: 'Zero download, context-aware subtitle translation using your active AI provider (Gemini, OpenAI, Claude, or Ollama).',
    isLocal: false,
  },
];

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

type AsrPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{
  text?: string;
  chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
}>;

type TranslationPipeline = (
  text: string,
  options?: Record<string, unknown>
) => Promise<Array<{ translation_text?: string }> | { translation_text?: string }>;

const loadedPipelines = new Map<string, AsrPipeline>();
const loadedTranslationPipelines = new Map<string, TranslationPipeline>();

export function clearLoadedPipelines(): void {
  loadedPipelines.clear();
  loadedTranslationPipelines.clear();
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

  const isLargeTier = modelId === 'whisper_large_v3_turbo' || modelId === 'whisper_medium';

  const detectShaderF16 = async (): Promise<boolean> => {
    try {
      const nav = navigator as unknown as {
        gpu?: { requestAdapter: () => Promise<{ features?: { has: (f: string) => boolean } } | null> };
      };
      const adapter = await nav.gpu?.requestAdapter();
      return Boolean(adapter?.features?.has('shader-f16'));
    } catch {
      return false;
    }
  };

  const createPipe = async (dev: 'webgpu' | 'wasm', allowFp16 = true) => {
    let dtype: string | Record<string, string>;
    if (isLargeTier) {
      if (dev === 'webgpu') {
        dtype = {
          encoder_model: allowFp16 ? 'fp16' : 'fp32',
          decoder_model_merged: 'q4',
        };
      } else {
        dtype = {
          encoder_model: 'q8',
          decoder_model_merged: 'q4',
        };
      }
    } else {
      dtype = modelId === 'mihu' || modelId === 'duyu' ? 'q8' : dev === 'webgpu' ? 'fp32' : 'q8';
    }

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
  const canUseFp16 = preferredDevice === 'webgpu' && isLargeTier ? await detectShaderF16() : false;
  try {
    asr = await createPipe(preferredDevice, canUseFp16);
  } catch (err) {
    if (preferredDevice === 'webgpu' && isLargeTier && canUseFp16) {
      try {
        onProgress?.(10, 'WebGPU fp16 başarısız oldu, fp32+q4 deneniyor...');
        asr = await createPipe('webgpu', false);
      } catch (err2) {
        if (computeDevice === 'auto') {
          onProgress?.(10, 'WebGPU başlatılamadı, İşlemci (WASM) moduna geçiliyor...');
          actualDevice = 'wasm';
          asr = await createPipe('wasm', false);
        } else {
          throw err2;
        }
      }
    } else if (preferredDevice === 'webgpu' && computeDevice === 'auto') {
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
// Prevents Chromium NotReadableError when a File handle expires while Whisper weights download.
const cachedAudio16kMap = new Map<string, CachedAudio16kEntry>();
const MAX_CACHED_AUDIO_ENTRIES = 6;
const MAX_CACHED_AUDIO_SAMPLES = 16000 * 60 * 90; // up to 90 min mono (~172 MB Int16)

function putCachedAudio16k(keys: Array<string | undefined>, entry: CachedAudio16kEntry): void {
  if (entry.pcm16.length === 0 || entry.pcm16.length > MAX_CACHED_AUDIO_SAMPLES) return;
  const validKeys = keys.filter((k): k is string => Boolean(k && k.trim()));
  if (validKeys.length === 0) return;
  while (cachedAudio16kMap.size >= MAX_CACHED_AUDIO_ENTRIES * 2) {
    const oldestKey = cachedAudio16kMap.keys().next().value;
    if (!oldestKey) break;
    cachedAudio16kMap.delete(oldestKey);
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
  const decoded = await ctx.decodeAudioData(buf.slice(0));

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
  await ctx.close();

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
    });
  }
  return words;
}

export async function transcribePcmWithLocalOnnxModel(params: {
  modelId: LocalModelId;
  pcm: Float32Array;
  durationSec?: number;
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
  onProgress?: (pct: number, statusText: string) => void;
}): Promise<CaptionWord[]> {
  const {
    modelId,
    pcm,
    durationSec,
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
    onProgress,
  } = params;

  const safeSpeed = Math.max(0.25, speed || 1);
  const SR = 16000;
  const duration = durationSec && durationSec > 0 ? durationSec : pcm.length / SR;
  if (pcm.length < SR * 0.2) return [];

  const asr = await loadLocalAsrPipeline(modelId, hasWebGpu, onProgress, computeDevice);

  onProgress?.(55, 'Konuşma aralıkları (VAD) tespit ediliyor...');
  let speechSegments: Array<{ startSec: number; endSec: number }>;
  if (Array.isArray(targetWindows) && targetWindows.length > 0) {
    speechSegments = [];
    for (const win of targetWindows) {
      const s0 = Math.max(0, win.startSec);
      const e0 = Math.min(duration, win.endSec);
      if (e0 - s0 < 0.25) continue;
      const startSample = Math.floor(s0 * SR);
      const endSample = Math.min(pcm.length, Math.ceil(e0 * SR));
      if (endSample - startSample < SR * 0.2) continue;
      const slice = pcm.subarray(startSample, endSample);
      const subSegs = detectSpeechSegmentsFromPcm(slice, SR, 12);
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
  } else {
    // Tight 10s speech windows prevent long-segment drift and give whisper_timestamped crisp boundaries
    speechSegments = detectSpeechSegmentsFromPcm(pcm, SR, 10);
  }

  const numBeams = accuracyMode === 'accurate' ? 4 : accuracyMode === 'balanced' ? 2 : 1;
  const baseOptions: Record<string, unknown> = {
    chunk_length_s: 30,
    stride_length_s: 5,
    task: 'transcribe',
    num_beams: numBeams,
  };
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

  for (let segIdx = 0; segIdx < speechSegments.length; segIdx++) {
    const seg = speechSegments[segIdx];
    const segDur = Math.max(0.2, seg.endSec - seg.startSec);
    const sStartSample = Math.max(0, Math.floor(seg.startSec * SR));
    const sEndSample = Math.min(pcm.length, Math.ceil(seg.endSec * SR));
    if (sEndSample - sStartSample < 1600) continue; // skip < 0.1s slices

    const segPcm = pcm.subarray(sStartSample, sEndSample);
    const pct = 58 + Math.round(((segIdx + 1) / Math.max(1, speechSegments.length)) * 38);
    onProgress?.(
      pct,
      `${modelLabel} çözümlüyor (${segIdx + 1}/${speechSegments.length} konuşma bölümü)...`
    );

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

        const chunkTokens = rawText.split(/\s+/).filter(Boolean);
        if (chunkTokens.length === 1) {
          // Exact native word-level timestamp from whisper_*_timestamped!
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
        tokens: output.text.trim().split(/\s+/).filter(Boolean),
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

  onProgress?.(100, 'Tamamlandı');
  return allWords;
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
  onProgress?: (pct: number, statusText: string) => void;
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
    onProgress,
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

  return transcribePcmWithLocalOnnxModel({
    modelId,
    pcm,
    durationSec: duration,
    hasWebGpu,
    computeDevice,
    language,
    accuracyMode,
    autoPunctuate,
    customProfanity,
    profanitySensitivity,
    timeOffsetSec,
    speed: safeSpeed,
    onProgress,
  });
}

export interface CaptionPhraseSegment {
  text: string;
  startTime: number;
  endTime: number;
}

export function groupCaptionWordsIntoPhrases(words: CaptionWord[]): CaptionPhraseSegment[] {
  const sorted = [...words].sort((a, b) => a.startTime - b.startTime);
  const phrases: CaptionPhraseSegment[] = [];
  let bucket: CaptionWord[] = [];

  const flush = () => {
    if (bucket.length === 0) return;
    phrases.push({
      text: bucket.map((w) => w.text).join(' '),
      startTime: bucket[0].startTime,
      endTime: bucket[bucket.length - 1].endTime,
    });
    bucket = [];
  };

  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i];
    const prev = bucket[bucket.length - 1];
    if (prev && w.startTime - prev.endTime > 0.65) {
      flush();
    }
    bucket.push(w);
    if (/[.!?]$/.test(w.text) || bucket.length >= 10) {
      flush();
    }
  }
  flush();
  return phrases;
}

export function redistributeTranslatedPhrasesToWords(
  segments: Array<{ text: string; startTime: number; endTime: number }>,
  customProfanity: string[]
): CaptionWord[] {
  const words: CaptionWord[] = [];
  segments.forEach((seg, segIdx) => {
    const tokens = (seg.text || '').trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return;
    const totalChars = tokens.reduce((sum, tok) => sum + Math.max(2, tok.length), 0);
    const span = Math.max(0.25, seg.endTime - seg.startTime);
    let cursor = seg.startTime;

    tokens.forEach((tok, tokIdx) => {
      const weight = Math.max(2, tok.length) / Math.max(1, totalChars);
      const wDur = Math.max(0.12, span * weight);
      const wStart = cursor;
      const wEnd = Math.min(seg.endTime, cursor + wDur);
      cursor += wDur;
      words.push({
        id: `w_tr_${Date.now()}_${segIdx}_${tokIdx}`,
        text: tok,
        startTime: Number(wStart.toFixed(2)),
        endTime: Number(Math.max(wEnd, wStart + 0.12).toFixed(2)),
        censored: isProfaneWord(tok, customProfanity),
      });
    });
  });
  return words;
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

  const phrases = groupCaptionWordsIntoPhrases(words);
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

  const translatedSegments: Array<{ text: string; startTime: number; endTime: number }> = [];

  for (let i = 0; i < phrases.length; i++) {
    const ph = phrases[i];
    const pct = 50 + Math.round(((i + 1) / phrases.length) * 46);
    onProgress?.(pct, `Çevriliyor (${i + 1}/${phrases.length}): ${srcSpec.badge} → ${tgtSpec.badge}`);

    const opts =
      modelId === 'm2m100'
        ? { src_lang: srcSpec.m2mCode, tgt_lang: tgtSpec.m2mCode, max_new_tokens: 128 }
        : { src_lang: srcSpec.nllbCode, tgt_lang: tgtSpec.nllbCode, max_new_tokens: 128 };

    const res = await translator(ph.text, opts);
    const outText = Array.isArray(res)
      ? res[0]?.translation_text ?? ph.text
      : res?.translation_text ?? ph.text;

    translatedSegments.push({
      text: outText.trim() || ph.text,
      startTime: ph.startTime,
      endTime: ph.endTime,
    });
  }

  onProgress?.(100, 'Çeviri tamamlandı');
  return redistributeTranslatedPhrasesToWords(translatedSegments, customProfanity);
}
