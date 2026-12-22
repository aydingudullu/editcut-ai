import { CaptionWord, Language, SpeakerProfile } from '../types/studio';
import { BROWSER_TTS_MODELS, isBrowserTtsModel } from './browserTts/models';
import { joinCaptionTexts, SENTENCE_END } from './captionText';
import type { DubCorrection } from './dubRevision';

// Dubbing provider/voice catalog and option types. Kept separate from
// transcriptDubbingEngine so the Inspector UI can render them without loading the
// synthesis engine up front. transcriptDubbingEngine re-exports everything here.

export type DubProviderId =
  | 'clipcut_local'
  | 'edge'
  | 'gemini'
  | 'voxcpm2'
  | 'openai'
  | 'elevenlabs'
  | 'fishaudio'
  | 'minimax'
  | 'cartesia'
  | 'qwen'
  | 'inworld'
  | 'speechify';

/** Cloud providers whose voices are listed by the server (GET /api/tts/voices). */
export const CLOUD_VOICE_PROVIDERS: DubProviderId[] = [
  'elevenlabs',
  'fishaudio',
  'gemini',
  'minimax',
  'cartesia',
  'qwen',
  'inworld',
  'speechify',
];

/** Providers that take a plain voice id in `voiceId` (no legacy field of their own). */
export const GENERIC_VOICE_PROVIDERS: DubProviderId[] = ['minimax', 'cartesia', 'qwen', 'inworld', 'speechify'];

export function isGenericVoiceProvider(provider: DubProviderId): boolean {
  return GENERIC_VOICE_PROVIDERS.includes(provider);
}

/** All prebuilt Gemini TTS voices (Google AI docs, speech generation). */
export const GEMINI_TTS_VOICES = [
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe',
  'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi',
  'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird',
  'Zubenelgenubi', 'Sadachbia', 'Sadaltager', 'Sulafat', 'Vindemiatrix',
] as const;
export type TtsVoiceName = (typeof GEMINI_TTS_VOICES)[number];

export function isGeminiVoiceName(value: string | undefined): value is TtsVoiceName {
  return Boolean(value) && (GEMINI_TTS_VOICES as readonly string[]).includes(value as string);
}
export type DubTonePreset = 'deep' | 'normal' | 'bright';
export type OriginalAudioHandling = 'mute' | 'duck' | 'keep';

export type DubEmotionId =
  | 'neutral'
  | 'excited'
  | 'dramatic'
  | 'serious'
  | 'sad'
  | 'angry'
  | 'whisper'
  | 'cheerful';

export interface DubEmotionSpec {
  id: DubEmotionId;
  tr: string;
  en: string;
  voxcpmPrompt: string;
}

export const DUB_EMOTIONS: DubEmotionSpec[] = [
  { id: 'neutral', tr: 'Doğal', en: 'Natural', voxcpmPrompt: '' },
  {
    id: 'excited',
    tr: 'Heyecanlı',
    en: 'Excited',
    voxcpmPrompt: 'energetic, excited, enthusiastic tone, slightly faster',
  },
  {
    id: 'dramatic',
    tr: 'Dramatik',
    en: 'Dramatic',
    voxcpmPrompt: 'deep, dramatic, cinematic, intense authoritative narrator',
  },
  {
    id: 'serious',
    tr: 'Ciddi / Haber',
    en: 'Serious / News',
    voxcpmPrompt: 'calm, serious, professional news anchor tone',
  },
  {
    id: 'cheerful',
    tr: 'Neşeli',
    en: 'Cheerful',
    voxcpmPrompt: 'warm, cheerful, friendly smiling tone',
  },
  {
    id: 'sad',
    tr: 'Duygusal / Hüzünlü',
    en: 'Emotional / Sad',
    voxcpmPrompt: 'soft, sad, emotional, gentle slow pace',
  },
  {
    id: 'angry',
    tr: 'Öfkeli / Sert',
    en: 'Angry / Intense',
    voxcpmPrompt: 'angry, intense, firm forceful tone',
  },
  {
    id: 'whisper',
    tr: 'Fısıltı / Gizemli',
    en: 'Whisper / Suspense',
    voxcpmPrompt: 'low, soft whisper, mysterious suspenseful tone',
  },
];

export interface DubProviderModelSpec {
  id: string;
  labelTr: string;
  labelEn: string;
}

export const DUB_PROVIDER_MODELS: Record<DubProviderId, DubProviderModelSpec[]> = {
  clipcut_local: [
    ...BROWSER_TTS_MODELS.map((m) => ({
      id: m.id,
      labelTr: `${m.name} · ${m.sizeMb} MB (tarayıcıda, ücretsiz)`,
      labelEn: `${m.name} · ${m.sizeMb} MB (in the browser, free)`,
    })),
    {
      id: 'supertonic-onnx',
      labelTr: 'Supertonic ONNX (Çok Dilli Yerel Tarayıcı TTS)',
      labelEn: 'Supertonic ONNX (Multilingual Local Browser TTS)',
    },
  ],
  edge: [
    {
      id: 'tr-TR-AhmetNeural',
      labelTr: 'Ahmet Neural · Doğal Türkçe (Erkek · Ücretsiz)',
      labelEn: 'Ahmet Neural · Native Turkish (Male · Free)',
    },
    {
      id: 'tr-TR-EmelNeural',
      labelTr: 'Emel Neural · Doğal Türkçe (Kadın · Ücretsiz)',
      labelEn: 'Emel Neural · Native Turkish (Female · Free)',
    },
    {
      id: 'en-US-AndrewMultilingualNeural',
      labelTr: 'Andrew Multilingual · Çok Dilli / TR+EN (Erkek)',
      labelEn: 'Andrew Multilingual · Global / TR+EN (Male)',
    },
    {
      id: 'en-US-AvaMultilingualNeural',
      labelTr: 'Ava Multilingual · Çok Dilli / TR+EN (Kadın)',
      labelEn: 'Ava Multilingual · Global / TR+EN (Female)',
    },
  ],
  gemini: [
    {
      id: 'gemini-3.8-flash-tts',
      labelTr: 'Gemini 3.8 Flash TTS (Önerilen · Duygusal & Çoklu Konuşmacı)',
      labelEn: 'Gemini 3.8 Flash TTS (Recommended · Expressive & Dual Speaker)',
    },
    {
      id: 'gemini-3.8-flash-lite-tts',
      labelTr: 'Gemini 3.8 Flash Lite TTS (Hızlı Dublaj)',
      labelEn: 'Gemini 3.8 Flash Lite TTS (Fast Dubbing)',
    },
  ],
  voxcpm2: [
    {
      id: 'openbmb/VoxCPM2',
      labelTr: 'openbmb/VoxCPM2 (2B · Duygu + Ses Klonlama)',
      labelEn: 'openbmb/VoxCPM2 (2B · Emotion + Voice Clone)',
    },
  ],
  openai: [
    {
      id: 'gpt-4o-mini-tts',
      labelTr: 'GPT-4o Mini TTS (Duygu Aktarımı & Doğal Türkçe)',
      labelEn: 'GPT-4o Mini TTS (Emotion Control & Natural)',
    },
    {
      id: 'tts-1-hd',
      labelTr: 'OpenAI TTS-1 HD (Stüdyo Kalite)',
      labelEn: 'OpenAI TTS-1 HD (Studio Quality)',
    },
    {
      id: 'tts-1',
      labelTr: 'OpenAI TTS-1 (Hızlı)',
      labelEn: 'OpenAI TTS-1 (Fast)',
    },
  ],
  elevenlabs: [
    {
      id: 'eleven_v4',
      labelTr: 'Eleven v4 (Önerilen · En Doğal · Ses Etiketleri)',
      labelEn: 'Eleven v4 (Recommended · Most Natural · Audio Tags)',
    },
    {
      id: 'eleven_v4_turbo',
      labelTr: 'Eleven v4 Turbo (Hızlı · Ses Etiketleri)',
      labelEn: 'Eleven v4 Turbo (Fast · Audio Tags)',
    },
    {
      id: 'eleven_v3',
      labelTr: 'Eleven v3 (En Duygusal · [excited] / [whispers])',
      labelEn: 'Eleven v3 (Most Expressive · Audio Tags)',
    },
    {
      id: 'eleven_multilingual_v2',
      labelTr: 'Multilingual v2 (Türkçe Yüksek Doğallık)',
      labelEn: 'Multilingual v2 (High Naturalness)',
    },
    {
      id: 'eleven_flash_v2_5',
      labelTr: 'Flash v2.5 (Ultra Hızlı · 32 Dil)',
      labelEn: 'Flash v2.5 (Ultra Low Latency · 32 Langs)',
    },
  ],
  fishaudio: [
    {
      id: 's3-pro',
      labelTr: 'Fish S3 Pro (Önerilen · 68 Dil · ~100ms)',
      labelEn: 'Fish S3 Pro (Recommended · 68 Langs)',
    },
    {
      id: 'drama-3',
      labelTr: 'Fish Drama 3 (Duygusal Sahne & Diyalog)',
      labelEn: 'Fish Drama 3 (Expressive Scenes & Dialogue)',
    },
    {
      id: 's3-pro-free',
      labelTr: 'Fish S3 Pro Free (Ücretsiz Katman)',
      labelEn: 'Fish S3 Pro Free (Free Tier)',
    },
    {
      id: 's2.1-pro',
      labelTr: 'Fish S2.1 Pro (Stüdyo)',
      labelEn: 'Fish S2.1 Pro (Studio)',
    },
  ],
  minimax: [
    { id: 'speech-2.8-hd', labelTr: 'MiniMax Speech 2.8 HD (Önerilen · Stüdyo)', labelEn: 'MiniMax Speech 2.8 HD (Recommended · Studio)' },
    { id: 'speech-2.8-turbo', labelTr: 'MiniMax Speech 2.8 Turbo (Hızlı)', labelEn: 'MiniMax Speech 2.8 Turbo (Fast)' },
  ],
  cartesia: [
    { id: 'sonic-3.6', labelTr: 'Cartesia Sonic 3.6 (Önerilen · Gerçek Zamanlı)', labelEn: 'Cartesia Sonic 3.6 (Recommended · Realtime)' },
    { id: 'sonic-3.5', labelTr: 'Cartesia Sonic 3.5', labelEn: 'Cartesia Sonic 3.5' },
  ],
  qwen: [
    { id: 'qwen-audio-3.0-tts-plus', labelTr: 'Qwen Audio 3.0 TTS Plus (Önerilen)', labelEn: 'Qwen Audio 3.0 TTS Plus (Recommended)' },
    { id: 'qwen3-tts-flash', labelTr: 'Qwen3 TTS Flash (Hızlı · 600 karakter)', labelEn: 'Qwen3 TTS Flash (Fast · 600 chars)' },
  ],
  inworld: [
    { id: 'inworld-tts-2', labelTr: 'Inworld Realtime TTS-2 (Önerilen)', labelEn: 'Inworld Realtime TTS-2 (Recommended)' },
  ],
  speechify: [
    { id: 'simba-3.0', labelTr: 'Speechify Simba 3.0 (Çok Dilli)', labelEn: 'Speechify Simba 3.0 (Multilingual)' },
    { id: 'simba-3.2', labelTr: 'Speechify Simba 3.2 (Yalnız İngilizce)', labelEn: 'Speechify Simba 3.2 (English only)' },
  ],
};

export interface VoicePresetItem {
  id: string;
  tr: string;
  en: string;
}

export type ElevenLabsVoicePreset = VoicePresetItem;

export const EDGE_VOICE_PRESETS: VoicePresetItem[] = [
  { id: 'tr-TR-AhmetNeural', tr: 'Ahmet · Türkçe Stüdyo (Erkek)', en: 'Ahmet · Turkish Studio (M)' },
  { id: 'tr-TR-EmelNeural', tr: 'Emel · Türkçe Doğal (Kadın)', en: 'Emel · Turkish Natural (F)' },
  { id: 'en-US-AndrewMultilingualNeural', tr: 'Andrew · Çok Dilli TR/EN (Erkek)', en: 'Andrew · Multilingual (M)' },
  { id: 'en-US-AvaMultilingualNeural', tr: 'Ava · Çok Dilli TR/EN (Kadın)', en: 'Ava · Multilingual (F)' },
  { id: 'de-DE-ConradNeural', tr: 'Conrad · Almanca (Erkek)', en: 'Conrad · German (M)' },
  { id: 'de-DE-KatjaNeural', tr: 'Katja · Almanca (Kadın)', en: 'Katja · German (F)' },
  { id: 'fr-FR-HenriNeural', tr: 'Henri · Fransızca (Erkek)', en: 'Henri · French (M)' },
  { id: 'fr-FR-DeniseNeural', tr: 'Denise · Fransızca (Kadın)', en: 'Denise · French (F)' },
  { id: 'es-ES-AlvaroNeural', tr: 'Alvaro · İspanyolca (Erkek)', en: 'Alvaro · Spanish (M)' },
  { id: 'ar-SA-HamedNeural', tr: 'Hamed · Arapça (Erkek)', en: 'Hamed · Arabic (M)' },
];

export const OPENAI_VOICE_PRESETS: VoicePresetItem[] = [
  { id: 'coral', tr: 'Coral · Sıcak & Doğal (Kadın)', en: 'Coral · Warm & Natural (F)' },
  { id: 'ash', tr: 'Ash · Net Sunucu (Erkek)', en: 'Ash · Crisp Host (M)' },
  { id: 'onyx', tr: 'Onyx · Derin Belgesel (Erkek)', en: 'Onyx · Deep Doc (M)' },
  { id: 'nova', tr: 'Nova · Dinamik Anlatıcı (Kadın)', en: 'Nova · Dynamic Narrator (F)' },
  { id: 'echo', tr: 'Echo · Yumuşak Bariton (Erkek)', en: 'Echo · Smooth Baritone (M)' },
  { id: 'sage', tr: 'Sage · Sakin & Dengeli (Kadın)', en: 'Sage · Calm & Balanced (F)' },
  { id: 'alloy', tr: 'Alloy · Nötr Stüdyo', en: 'Alloy · Neutral Studio' },
];

export const ELEVENLABS_VOICE_PRESETS: ElevenLabsVoicePreset[] = [
  { id: '21m00Tcm4TlvDq8ikWAM', tr: 'Rachel · Sıcak Anlatıcı (Kadın)', en: 'Rachel · Warm Narrator (F)' },
  { id: 'pNInz6obpgDQGcFmaJgB', tr: 'Adam · Derin Stüdyo (Erkek)', en: 'Adam · Deep Studio (M)' },
  { id: 'EXAVITQu4vr4xnSDxMaL', tr: 'Bella · Yumuşak & Doğal (Kadın)', en: 'Bella · Soft & Natural (F)' },
  { id: 'TxGEqnHWrfWFTfGW9XjX', tr: 'Josh · Enerjik Genç (Erkek)', en: 'Josh · Energetic Young (M)' },
  { id: 'ErXwobaYiN019PkySvjV', tr: 'Antoni · Dengeli Sunucu (Erkek)', en: 'Antoni · Balanced Host (M)' },
  { id: 'XB0fDUnXU5powFXDhCwa', tr: 'Charlotte · Sinematik (Kadın)', en: 'Charlotte · Cinematic (F)' },
  { id: 'onwK4e9ZLuTAKqWW03F9', tr: 'Daniel · Haber & Belgesel (Erkek)', en: 'Daniel · News & Doc (M)' },
];

/** One model as the server catalog describes it (GET /api/tts-providers). */
export interface DubModelDetail {
  id: string;
  label: string;
  description?: string;
  tier?: string;
  languages?: string[];
  supportsAudioTags?: boolean;
  maxChars?: number;
  recommended?: boolean;
  verified?: boolean;
  source?: 'registry' | 'live' | 'env';
}

export interface DubProviderCapabilities {
  voiceList?: boolean;
  voiceClone?: boolean;
  voiceDesign?: boolean;
  voiceChanger?: boolean;
  emotion?: boolean;
  voiceSettings?: boolean;
  multiSpeaker?: boolean;
}

export interface DubProviderStatusInfo {
  id: DubProviderId;
  label: string;
  configured: boolean;
  supportsEmotion: boolean;
  supportsVoiceClone?: boolean;
  isLocal?: boolean;
  defaultBaseUrl?: string;
  models: string[];
  envKey?: string;
  capabilities?: DubProviderCapabilities;
  defaultModel?: string;
  defaultVoiceId?: string;
  modelDetails?: DubModelDetail[];
}

/** A voice as GET /api/tts/voices returns it. */
export interface DubVoiceInfo {
  id: string;
  name: string;
  description?: string;
  gender?: string;
  language?: string;
  category?: string;
  previewUrl?: string;
  isCustom?: boolean;
}

/**
 * Model choices for a provider: the server catalog when it has one (live list,
 * registry and TTS_EXTRA_MODELS), otherwise the built-in list.
 */
export function modelOptionsFor(
  provider: DubProviderId,
  status?: DubProviderStatusInfo,
  lang: 'tr' | 'en' = 'tr'
): Array<{ id: string; label: string; recommended?: boolean; verified?: boolean; supportsAudioTags?: boolean }> {
  const details = status?.modelDetails;
  if (details && details.length > 0) {
    return details.map((m) => ({
      id: m.id,
      label: m.label || m.id,
      recommended: m.recommended,
      verified: m.verified,
      supportsAudioTags: m.supportsAudioTags,
    }));
  }
  return (DUB_PROVIDER_MODELS[provider] ?? []).map((m, i) => ({
    id: m.id,
    label: lang === 'tr' ? m.labelTr : m.labelEn,
    recommended: i === 0,
    verified: true,
  }));
}

/** The model a provider should start on: server default, else first recommended, else first. */
export function defaultModelFor(provider: DubProviderId, status?: DubProviderStatusInfo): string {
  const options = modelOptionsFor(provider, status);
  if (status?.defaultModel && options.some((m) => m.id === status.defaultModel)) return status.defaultModel;
  return options.find((m) => m.recommended)?.id ?? options[0]?.id ?? '';
}

export interface DubSynthesisOptions {
  provider: DubProviderId;
  model: string;
  voiceName: TtsVoiceName;
  secondVoiceName?: TtsVoiceName;
  tone: DubTonePreset;
  emotion: DubEmotionId;
  customStyle?: string;
  // Edge / OpenAI / Local overrides
  edgeVoiceId?: string;
  openaiVoiceId?: string;
  localSeed?: number;
  localSpeed?: number;
  /** Browser voices: pitch change in semitones (-3..3). */
  localPitch?: number;
  // VoxCPM2
  voxcpm2BaseUrl?: string;
  refAudioBase64?: string;
  refText?: string;
  // ElevenLabs
  elevenVoiceId?: string;
  stability?: number;
  similarityBoost?: number;
  styleExaggeration?: number;
  useSpeakerBoost?: boolean;
  /** ElevenLabs v4+ only: how closely a cloned voice follows its samples (0..1). */
  cloneStrength?: number;
  // Fish Audio
  fishReferenceId?: string;
  // Generic cloud voice (MiniMax, Cartesia, Qwen, Inworld, Speechify)
  voiceId?: string;
  /** BCP-47 / ISO language of the spoken text, e.g. "tr". */
  language?: string;
  /** Speaking rate multiplier (1 = normal). */
  speed?: number;
}

export interface DubbingSegment {
  index: number;
  startTime: number;
  endTime: number;
  text: string;
  speakerId?: string;
}

export interface DubSegmentOverride {
  provider?: DubProviderId;
  voiceId?: string;
  emotion?: DubEmotionId;
  tone?: DubTonePreset;
  customStyle?: string;
}

export interface DubbingProgress {
  completed: number;
  total: number;
  stage: string;
  currentText?: string;
}

export interface DubFullTranscriptParams extends DubSynthesisOptions {
  words: CaptionWord[];
  speakers: SpeakerProfile[];
  autoMultiSpeaker: boolean;
  segmentOverrides?: Record<number, DubSegmentOverride>;
  /**
   * Voice ids loaded for a MiniMax, Cartesia, Qwen, Inworld or Speechify
   * provider. With auto multi-speaker on, each speaker gets the next one.
   */
  genericVoicePool?: string[];
  /** What the provider says about the gender of those voices, by voice id. */
  genericVoiceGenders?: Record<string, string | undefined>;
  /** Lines of the last dub the user corrected; they are kept where the subtitle is the same. */
  corrections?: DubCorrection[];
  lang: Language;
  signal?: AbortSignal;
  onProgress?: (progress: DubbingProgress) => void;
}

export interface DubFullTranscriptResult {
  wavBlob: Blob;
  durationSec: number;
  segmentsCount: number;
  spokenText: string;
  modelUsed: string;
  voiceSummary: string;
  /** Per line: what was read, where it sits in the WAV and with which options. */
  segments: DubbingSegment[];
  placements: Array<{ start: number; end: number; speedup: number }>;
  options: DubSynthesisOptions[];
  /** Corrections that were carried over, by line. */
  readings: Array<{ text: string; take: number } | undefined>;
  /** Lines the voice service refused; they are silent and can be read again one by one. */
  failedLines: number[];
  failureReason?: string;
  /** Lines that had to be read audibly fast or start late. */
  rushedLines: number[];
}

/**
 * Group word-level captions into natural spoken sentence/phrase chunks for
 * time-aligned full-transcript TTS dubbing (skipping cut words).
 * Kept in dubbingCatalog.ts so Inspector UI can preview/assign per-segment
 * voice & tone without eagerly loading the full synthesis engine.
 */
export function groupCaptionWordsForDubbing(words: CaptionWord[]): DubbingSegment[] {
  const active = [...words]
    .filter((w) => !w.cut && w.text.trim().length > 0)
    .sort((a, b) => a.startTime - b.startTime);

  if (active.length === 0) return [];

  const segments: DubbingSegment[] = [];
  let bucket: CaptionWord[] = [];
  let charCount = 0;

  const flush = () => {
    if (bucket.length === 0) return;
    const text = joinCaptionTexts(bucket.map((w) => w.text))
      .replace(/\s+([.,!?;:])/g, '$1')
      .trim();
    if (text) {
      segments.push({
        index: segments.length,
        startTime: Math.max(0, bucket[0].startTime),
        endTime: Math.max(bucket[0].startTime + 0.25, bucket[bucket.length - 1].endTime),
        text,
        speakerId: bucket[0].speakerId,
      });
    }
    bucket = [];
    charCount = 0;
  };

  for (let i = 0; i < active.length; i++) {
    const w = active[i];
    const prev = bucket[bucket.length - 1];
    if (prev) {
      const gap = w.startTime - prev.endTime;
      const speakerChanged =
        Boolean(w.speakerId && prev.speakerId && w.speakerId !== prev.speakerId);
      const sentenceEnded = SENTENCE_END.test(prev.text.trim());
      const tooLong = bucket.length >= 22 || charCount + w.text.length > 220;

      if (
        speakerChanged ||
        gap > 0.78 ||
        (sentenceEnded && (bucket.length >= 4 || gap > 0.25)) ||
        tooLong
      ) {
        flush();
      }
    }
    bucket.push(w);
    charCount += w.text.length + 1;
  }
  flush();

  return segments;
}


export interface ResolvedSegmentDubConfig {
  provider: DubProviderId;
  model: string;
  emotion: DubEmotionId;
  tone: DubTonePreset;
  customStyle?: string;
  voiceName: TtsVoiceName;
  edgeVoiceId: string;
  openaiVoiceId: string;
  elevenVoiceId?: string;
  fishReferenceId?: string;
  /** Plain voice id for MiniMax, Cartesia, Qwen, Inworld and Speechify. */
  voiceId?: string;
  refAudioBase64?: string;
  /** Browser voices: the speaker's own pitch (semitones) and seed, when set. */
  localPitch?: number;
  localSeed?: number;
}

/** Pitch steps that tell speakers apart on a single-voice browser model, by speaker order. */
const AUTO_LOCAL_PITCH = [0, -2, 2, -3, 3, -1, 1];

/** The pitch a speaker gets on a browser voice when they have not picked one. */
export function autoLocalPitch(speakerIndex: number, speakerCount: number): number {
  if (speakerCount <= 1 || speakerIndex < 0) return 0;
  return AUTO_LOCAL_PITCH[speakerIndex % AUTO_LOCAL_PITCH.length];
}

/** The seed a speaker gets on a browser voice when they have not picked one. */
export function autoLocalSeed(speakerIndex: number, base = 42): number {
  return Math.max(0, Math.floor(base)) + Math.max(0, speakerIndex) * 97;
}

/**
 * Pitch and seed for one speaker on a browser voice: the speaker's own choice when set,
 * otherwise the panel's base value plus a per-speaker step so speakers sound different.
 */
export function localVoiceFor(args: {
  speakerPitch?: number;
  speakerSeed?: number;
  basePitch?: number;
  baseSeed?: number;
  speakerIndex: number;
  speakerCount: number;
}): { pitch: number; seed: number } {
  const { speakerPitch, speakerSeed, basePitch = 0, baseSeed = 42, speakerIndex, speakerCount } = args;
  const pitch =
    typeof speakerPitch === 'number'
      ? speakerPitch
      : Math.max(-3, Math.min(3, basePitch + autoLocalPitch(speakerIndex, speakerCount)));
  const seed = typeof speakerSeed === 'number' ? speakerSeed : autoLocalSeed(speakerIndex, baseSeed);
  return { pitch, seed };
}

/**
 * Pure precedence resolver for a single dubbing segment:
 *   Per-segment override > Speaker profile assignment > Auto multi-speaker pool > Global defaults.
 */
export function resolveDubSegmentConfig(args: {
  segment: DubbingSegment;
  segmentOverride?: DubSegmentOverride;
  speaker?: SpeakerProfile;
  autoMultiSpeaker: boolean;
  defaults: DubSynthesisOptions;
  pools: {
    gemini: Map<string, TtsVoiceName>;
    edge: Map<string, string>;
    openai: Map<string, string>;
    eleven: Map<string, string>;
    /** Per-speaker voice ids for the default generic provider. */
    generic?: Map<string, string>;
  };
}): ResolvedSegmentDubConfig {
  const { segment, segmentOverride, speaker, autoMultiSpeaker, defaults, pools } = args;

  const provider: DubProviderId =
    segmentOverride?.provider ?? speaker?.dubProvider ?? defaults.provider;

  let model =
    provider !== defaults.provider
      ? defaultModelFor(provider) || defaults.model
      : defaults.model;

  const emotion: DubEmotionId =
    segmentOverride?.emotion ??
    (speaker?.dubEmotion as DubEmotionId | undefined) ??
    defaults.emotion;

  const tone: DubTonePreset =
    segmentOverride?.tone ?? speaker?.dubTone ?? defaults.tone;

  const customStyle =
    segmentOverride?.customStyle?.trim() || defaults.customStyle;

  const refAudioBase64 = speaker?.cloneRefAudioBase64 || defaults.refAudioBase64;

  let voiceName: TtsVoiceName =
    autoMultiSpeaker && segment.speakerId && pools.gemini.has(segment.speakerId)
      ? pools.gemini.get(segment.speakerId)!
      : defaults.voiceName;
  let elevenVoiceId =
    autoMultiSpeaker && segment.speakerId && pools.eleven.has(segment.speakerId)
      ? pools.eleven.get(segment.speakerId)!
      : defaults.elevenVoiceId;
  let edgeVoiceId =
    autoMultiSpeaker && segment.speakerId && pools.edge.has(segment.speakerId)
      ? pools.edge.get(segment.speakerId)!
      : defaults.edgeVoiceId || defaults.model;
  let openaiVoiceId =
    autoMultiSpeaker && segment.speakerId && pools.openai.has(segment.speakerId)
      ? pools.openai.get(segment.speakerId)!
      : defaults.openaiVoiceId || 'coral';
  let fishReferenceId = defaults.fishReferenceId;
  // A generic voice id only carries over when the provider is the default one,
  // because a MiniMax id means nothing to Cartesia.
  let voiceId = provider === defaults.provider ? defaults.voiceId : undefined;
  if (
    provider === defaults.provider &&
    autoMultiSpeaker &&
    segment.speakerId &&
    pools.generic?.has(segment.speakerId)
  ) {
    voiceId = pools.generic.get(segment.speakerId);
  }

  const applyVoiceId = (vid?: string) => {
    if (!vid) return;
    if (provider === 'gemini' && isGeminiVoiceName(vid)) {
      voiceName = vid as TtsVoiceName;
    } else if (provider === 'edge') {
      edgeVoiceId = vid;
    } else if (provider === 'openai') {
      openaiVoiceId = vid;
    } else if (provider === 'elevenlabs') {
      elevenVoiceId = vid;
    } else if (provider === 'fishaudio') {
      fishReferenceId = vid;
    } else if (isGenericVoiceProvider(provider)) {
      voiceId = vid;
    } else if (provider === 'clipcut_local' && (isBrowserTtsModel(vid) || vid === 'supertonic-onnx')) {
      model = vid;
    }
  };

  if (speaker?.dubVoiceId && (!segmentOverride?.provider || segmentOverride.provider === speaker.dubProvider)) {
    applyVoiceId(speaker.dubVoiceId);
  }
  if (segmentOverride?.voiceId) {
    applyVoiceId(segmentOverride.voiceId);
  }

  return {
    provider,
    model,
    emotion,
    tone,
    customStyle,
    voiceName,
    edgeVoiceId,
    openaiVoiceId,
    elevenVoiceId,
    fishReferenceId,
    voiceId,
    refAudioBase64,
    ...(provider === 'clipcut_local'
      ? {
          localPitch: clampPitch(speaker?.dubLocalPitch),
          localSeed: cleanSeed(speaker?.dubLocalSeed),
        }
      : {}),
  };
}

function clampPitch(v: number | undefined): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  return Math.max(-3, Math.min(3, Math.round(v * 2) / 2));
}

function cleanSeed(v: number | undefined): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  return Math.max(0, Math.min(2 ** 31 - 1, Math.floor(v)));
}


const PROVIDER_DISPLAY_NAMES: Record<DubProviderId, string> = {
  clipcut_local: 'Türkçe Yerel',
  edge: 'Edge',
  gemini: 'Gemini',
  voxcpm2: 'VoxCPM2',
  openai: 'OpenAI',
  elevenlabs: 'ElevenLabs',
  fishaudio: 'Fish Audio',
  minimax: 'MiniMax',
  cartesia: 'Cartesia',
  qwen: 'Qwen',
  inworld: 'Inworld',
  speechify: 'Speechify',
};

export function providerDisplayName(provider: DubProviderId): string {
  return PROVIDER_DISPLAY_NAMES[provider] ?? provider;
}

/** Puts the chosen voice first and drops duplicates and blanks. */
export function orderGenericVoicePool(first: string | undefined, pool: string[] | undefined): string[] {
  const out: string[] = [];
  for (const id of [first, ...(pool ?? [])]) {
    const v = id?.trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * The cloud-provider fields of a POST /api/tts body. Keys stay on the server;
 * this only carries voice and delivery choices.
 */
export function buildCloudTtsFields(options: DubSynthesisOptions): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    elevenVoiceId: options.elevenVoiceId,
    stability: options.stability,
    similarityBoost: options.similarityBoost,
    styleExaggeration: options.styleExaggeration,
    useSpeakerBoost: options.useSpeakerBoost,
    cloneStrength: options.cloneStrength,
    fishReferenceId: options.fishReferenceId,
    language: options.language?.trim() || undefined,
    speed:
      typeof options.speed === 'number' && Number.isFinite(options.speed) && options.speed !== 1
        ? options.speed
        : undefined,
  };
  // The server takes `voiceId` before any legacy field, so only send it when
  // it belongs to this provider.
  if (isGenericVoiceProvider(options.provider) && options.voiceId?.trim()) {
    fields.voiceId = options.voiceId.trim();
  }
  return fields;
}


/** Synthesis options for one segment: the panel defaults with the segment's resolved voice on top. */
export function resolvedToSynthesisOptions(
  defaults: DubSynthesisOptions,
  resolved: ResolvedSegmentDubConfig
): DubSynthesisOptions {
  return {
    ...defaults,
    provider: resolved.provider,
    model: resolved.model,
    emotion: resolved.emotion,
    tone: resolved.tone,
    customStyle: resolved.customStyle,
    voiceName: resolved.voiceName,
    edgeVoiceId: resolved.edgeVoiceId,
    openaiVoiceId: resolved.openaiVoiceId,
    elevenVoiceId: resolved.elevenVoiceId,
    fishReferenceId: resolved.fishReferenceId,
    voiceId: resolved.voiceId,
    refAudioBase64: resolved.refAudioBase64,
    localPitch: resolved.localPitch,
    localSeed: resolved.localSeed,
  };
}

export interface VoicePickerGroup {
  key: string;
  provider: DubProviderId;
  label: string;
  voices: DubVoiceInfo[];
}

/**
 * Account voices grouped for a voice menu: each provider's own clones and
 * designed voices first, then the rest of the account, in a stable order.
 */
export function groupVoicesForPicker(
  voices: Partial<Record<DubProviderId, DubVoiceInfo[]>>,
  lang: 'tr' | 'en' = 'tr'
): VoicePickerGroup[] {
  const groups: VoicePickerGroup[] = [];
  for (const provider of CLOUD_VOICE_PROVIDERS) {
    const list = voices[provider];
    if (!list || list.length === 0 || provider === 'gemini') continue;
    const name = providerDisplayName(provider);
    const custom = list.filter((v) => v.isCustom);
    const rest = list.filter((v) => !v.isCustom);
    if (custom.length > 0) {
      groups.push({
        key: `${provider}_custom`,
        provider,
        label: `${name} · ${lang === 'tr' ? 'klonların ve tasarladıkların' : 'your clones and designs'}`,
        voices: custom,
      });
    }
    if (rest.length > 0) {
      groups.push({
        key: `${provider}_account`,
        provider,
        label: `${name} · ${lang === 'tr' ? 'hesaptaki sesler' : 'account voices'}`,
        voices: rest,
      });
    }
  }
  return groups;
}

/** Finds a loaded voice by provider and id. */
export function findLoadedVoice(
  voices: Partial<Record<DubProviderId, DubVoiceInfo[]>>,
  provider: DubProviderId | undefined,
  id: string | undefined
): DubVoiceInfo | undefined {
  if (!provider || !id) return undefined;
  return (voices[provider] ?? []).find((v) => v.id === id);
}
