import { CaptionWord, Language, SpeakerProfile } from '../types/studio';

// Dubbing provider/voice catalog and option types. Kept separate from
// transcriptDubbingEngine so the Inspector UI can render them without loading the
// synthesis engine up front. transcriptDubbingEngine re-exports everything here.

export type DubProviderId =
  | 'harfiyen_local'
  | 'edge'
  | 'gemini'
  | 'voxcpm2'
  | 'openai'
  | 'elevenlabs'
  | 'fishaudio';
export type TtsVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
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
  harfiyen_local: [
    {
      id: 'ema-lightning-tr',
      labelTr: 'EMA Lightning 48kHz (Türkçe Yerel ONNX · Çevrimdışı)',
      labelEn: 'EMA Lightning 48kHz (Turkish On-Device ONNX · Offline)',
    },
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
      id: 'gemini-3.8-flash-lite-tts',
      labelTr: 'Gemini 3.8 Flash Lite TTS (Hızlı Dublaj)',
      labelEn: 'Gemini 3.8 Flash Lite TTS (Fast Dubbing)',
    },
    {
      id: 'gemini-3.8-flash-tts',
      labelTr: 'Gemini 3.8 Flash TTS (Duygusal & Çoklu Konuşmacı)',
      labelEn: 'Gemini 3.8 Flash TTS (Expressive & Dual Speaker)',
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
  { id: 'fr-FR-HenriNeural', tr: 'Henri · Fransızca (Erkek)', en: 'Henri · French (M)' },
  { id: 'es-ES-AlvaroNeural', tr: 'Alvaro · İspanyolca (Erkek)', en: 'Alvaro · Spanish (M)' },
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

export interface DubProviderStatusInfo {
  id: DubProviderId;
  label: string;
  configured: boolean;
  supportsEmotion: boolean;
  supportsVoiceClone?: boolean;
  isLocal?: boolean;
  defaultBaseUrl?: string;
  models: string[];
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
  // VoxCPM2
  voxcpm2BaseUrl?: string;
  refAudioBase64?: string;
  refText?: string;
  // ElevenLabs
  elevenVoiceId?: string;
  stability?: number;
  similarityBoost?: number;
  styleExaggeration?: number;
  // Fish Audio
  fishReferenceId?: string;
}

export interface DubbingSegment {
  index: number;
  startTime: number;
  endTime: number;
  text: string;
  speakerId?: string;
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
}
