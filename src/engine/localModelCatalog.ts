import { CaptionWord, LocalModelId, TargetLangCode, TranslationModelId } from '../types/studio';
import { isProfaneWord } from './harfiyenEngine';

// Lightweight model/language catalog and pure caption helpers. Kept separate from
// localModelEngine so UI code can use them without pulling the ONNX/ASR runtime
// into the initial bundle. localModelEngine re-exports everything here.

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
    name: 'Whisper Medium (Kelime Zamanlı)',
    hfModelId: 'onnx-community/whisper-medium_timestamped',
    sizeLabel: '~750 MB',
    approxMb: 750,
    requiresWebGpu: true,
    languagesTr: '99 Dil · Dengeli yüksek doğruluk + kelime zamanı',
    languagesEn: '99 Languages · Balanced high accuracy + word timestamps',
    descTr: 'Whisper Medium çok dilli yerel ONNX modeli ve gerçek cross-attention kelime zaman damgası. Small ile Large v3 Turbo arasında dengeli VRAM ve güçlü Türkçe tanıma.',
    descEn: 'Whisper Medium multilingual local ONNX model with native cross-attention word-level timestamps. Balanced VRAM footprint and strong accuracy between Small and Large v3 Turbo.',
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
    descTr: 'Whisper Tiny düşük gecikmeli kelime zamanlı profil (WebGPU’da fp16, işlemcide q8).',
    descEn: 'Fastest Whisper Tiny local profile with native word timestamps (fp16 on WebGPU, q8 on CPU/WASM).',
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

export interface CaptionPhraseSegment {
  text: string;
  startTime: number;
  endTime: number;
  speakerId?: string;
}

/** Phrases to translate: words cut from the edit are left out and speakers are never mixed. */
export function groupCaptionWordsIntoPhrases(words: CaptionWord[]): CaptionPhraseSegment[] {
  const sorted = words.filter((w) => !w.cut).sort((a, b) => a.startTime - b.startTime);
  const phrases: CaptionPhraseSegment[] = [];
  let bucket: CaptionWord[] = [];

  const flush = () => {
    if (bucket.length === 0) return;
    const speakerId = bucket.find((w) => w.speakerId)?.speakerId;
    phrases.push({
      text: bucket.map((w) => w.text).join(' '),
      startTime: bucket[0].startTime,
      endTime: bucket[bucket.length - 1].endTime,
      ...(speakerId ? { speakerId } : {}),
    });
    bucket = [];
  };

  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i];
    const prev = bucket[bucket.length - 1];
    const speakerChanged = Boolean(prev?.speakerId && w.speakerId && prev.speakerId !== w.speakerId);
    if (prev && (speakerChanged || w.startTime - prev.endTime > 0.65)) {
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
  segments: CaptionPhraseSegment[],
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
        ...(seg.speakerId ? { speakerId: seg.speakerId } : {}),
      });
    });
  });
  return words;
}

/**
 * Gives translated words without a speaker the speaker of the original words spoken at the
 * same time, for translations made before the speakers were detected.
 */
export function inheritSpeakers(translated: CaptionWord[], original: CaptionWord[]): CaptionWord[] {
  const spoken = original
    .filter((w) => !w.cut && w.speakerId)
    .sort((a, b) => a.startTime - b.startTime);
  if (spoken.length === 0) return translated;
  let i = 0;
  const speakerByWord = new Map<CaptionWord, string>();
  for (const w of [...translated].sort((a, b) => a.startTime - b.startTime)) {
    if (w.speakerId) continue;
    const mid = (w.startTime + w.endTime) / 2;
    const distance = (o: CaptionWord) => Math.max(o.startTime - mid, mid - o.endTime, 0);
    while (i + 1 < spoken.length && distance(spoken[i + 1]) <= distance(spoken[i])) i++;
    if (distance(spoken[i]) <= 1) speakerByWord.set(w, spoken[i].speakerId!);
  }
  return translated.map((w) => {
    const speakerId = speakerByWord.get(w);
    return speakerId ? { ...w, speakerId } : w;
  });
}
