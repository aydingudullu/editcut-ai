import { CaptionWord, Language, SpeakerProfile } from '../types/studio';
import {
  LocalTurkishTtsModelId,
  synthesizeLocalTurkishTts,
} from './localTurkishTtsEngine';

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

const VOICE_POOL: TtsVoiceName[] = ['Kore', 'Charon', 'Puck', 'Fenrir', 'Zephyr'];

export function isLocalEndpointUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl.trim());
    const h = u.hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1';
  } catch {
    return false;
  }
}

export function buildStyleFromTone(tone: DubTonePreset, customStyle?: string): string {
  if (customStyle && customStyle.trim()) return customStyle.trim();
  if (tone === 'deep') {
    return 'Deep, rich, low-pitched studio dubbing voice with crisp diction';
  }
  if (tone === 'bright') {
    return 'Crisp, bright, energetic creator dubbing with natural pacing';
  }
  return 'Natural, balanced, clear studio dubbing narrator';
}

/**
 * Group word-level captions into natural spoken sentence/phrase chunks for
 * time-aligned full-transcript TTS dubbing (skipping cut words).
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
    const text = bucket
      .map((w) => w.text.trim())
      .join(' ')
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
      const sentenceEnded = /[.!?…]$/.test(prev.text.trim());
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

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcPos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function trimEdgeSilence(samples: Float32Array, sampleRate: number): Float32Array {
  const threshold = 0.005;
  const padHead = Math.round(sampleRate * 0.035);
  const padTail = Math.round(sampleRate * 0.055);
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) start++;
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end--;
  if (end <= start) return samples;
  const s = Math.max(0, start - padHead);
  const e = Math.min(samples.length, end + padTail);
  return samples.subarray(s, e);
}

function encodeMonoWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Single-segment synthesis across Gemini, VoxCPM2 (direct localhost or server proxy),
 * ElevenLabs, and Fish Audio (FishAI).
 */
export async function synthesizeDubSegment(params: {
  text: string;
  secondText?: string;
  mode?: 'single' | 'dual';
  speakerOneName?: string;
  speakerTwoName?: string;
  options: DubSynthesisOptions;
  signal?: AbortSignal;
  onLocalStatus?: (label: string) => void;
}): Promise<{
  arrayBuffer: ArrayBuffer;
  blob: Blob;
  mimeType: string;
  modelUsed: string;
  voiceName: string;
}> {
  const {
    text,
    secondText = '',
    mode = 'single',
    speakerOneName,
    speakerTwoName,
    options,
    signal,
    onLocalStatus,
  } = params;

  // On-Device Harfiyen Local Turkish ONNX Engine (EMA Lightning 48kHz / Supertonic ONNX)
  if (options.provider === 'harfiyen_local') {
    const localInput =
      mode === 'dual' && secondText.trim() ? `${text.trim()} ${secondText.trim()}` : text.trim();
    const localModel: LocalTurkishTtsModelId =
      options.model === 'supertonic-onnx' ? 'supertonic-onnx' : 'ema-lightning-tr';
    const res = await synthesizeLocalTurkishTts({
      text: localInput,
      model: localModel,
      speed: options.localSpeed ?? (options.tone === 'bright' ? 1.06 : options.tone === 'deep' ? 0.94 : 1.0),
      seed: options.localSeed ?? 42,
      onProgress: onLocalStatus,
    });
    const arrayBuffer = base64ToArrayBuffer(res.audioBase64);
    return {
      arrayBuffer,
      blob: new Blob([arrayBuffer], { type: res.mimeType }),
      mimeType: res.mimeType,
      modelUsed: res.modelUsed,
      voiceName: res.voiceName,
    };
  }

  const styleStr = buildStyleFromTone(options.tone, options.customStyle);

  // Direct browser-to-localhost path for VoxCPM2 running on user's own GPU PC!
  if (options.provider === 'voxcpm2' && isLocalEndpointUrl(options.voxcpm2BaseUrl)) {
    const emoSpec = DUB_EMOTIONS.find((e) => e.id === options.emotion) ?? DUB_EMOTIONS[0];
    const styleParts = [emoSpec.voxcpmPrompt, options.customStyle?.trim() || ''].filter(Boolean);
    const prefix = styleParts.length > 0 ? `(${styleParts.join(', ')}) ` : '';
    const voxInput =
      mode === 'dual' && secondText.trim()
        ? `${prefix}${text.trim()} ${secondText.trim()}`
        : `${prefix}${text.trim()}`;

    const base = options.voxcpm2BaseUrl!.trim().replace(/\/+$/, '');
    const payload: Record<string, unknown> = {
      model: options.model || 'openbmb/VoxCPM2',
      input: voxInput,
      voice: 'default',
      response_format: 'wav',
      stream: false,
    };
    if (options.refAudioBase64 && options.refAudioBase64.startsWith('data:audio/')) {
      payload.ref_audio = options.refAudioBase64;
      if (options.refText?.trim()) payload.ref_text = options.refText.trim();
    }

    let resp: Response;
    try {
      resp = await fetch(`${base}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify(payload),
      });
    } catch {
      throw new Error(
        `Yerel VoxCPM2 sunucusuna (${base}) bağlanılamadı. Bilgisayarınızda "vllm serve openbmb/VoxCPM2 --omni --port 8000" çalıştığından emin olun veya Cloudflare tünel adresi kullanın.`
      );
    }
    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => '');
      throw new Error(`VoxCPM2 HTTP ${resp.status}: ${errTxt.slice(0, 220)}`);
    }
    const arrayBuffer = await resp.arrayBuffer();
    const mimeType = resp.headers.get('content-type')?.split(';')[0] || 'audio/wav';
    return {
      arrayBuffer,
      blob: new Blob([arrayBuffer], { type: mimeType }),
      mimeType,
      modelUsed: String(payload.model),
      voiceName: options.refAudioBase64 ? 'VoxCPM2 (Klon)' : 'VoxCPM2',
    };
  }

  // Resolve voiceName field cleanly for Edge & OpenAI vs Gemini
  const resolvedVoiceName =
    options.provider === 'edge'
      ? options.edgeVoiceId || options.model || 'tr-TR-AhmetNeural'
      : options.provider === 'openai'
        ? options.openaiVoiceId || 'coral'
        : options.voiceName;

  // Unified server proxy route for Edge Neural, OpenAI, Gemini, ElevenLabs, Fish Audio, and tunnel VoxCPM2
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          provider: options.provider,
          model: options.model,
          text: text.trim(),
          secondText: mode === 'dual' ? secondText.trim() : '',
          mode,
          voiceName: resolvedVoiceName,
          secondVoiceName: options.secondVoiceName || 'Puck',
          style: styleStr,
          emotion: options.emotion,
          speakerOneName,
          speakerTwoName,
          voxcpm2BaseUrl: options.voxcpm2BaseUrl,
          refAudioBase64: options.refAudioBase64,
          refText: options.refText,
          elevenVoiceId: options.elevenVoiceId,
          stability: options.stability,
          similarityBoost: options.similarityBoost,
          styleExaggeration: options.styleExaggeration,
          fishReferenceId: options.fishReferenceId,
        }),
      });
      const data = (await resp.json()) as {
        audioBase64?: string;
        mimeType?: string;
        modelUsed?: string;
        voiceName?: string;
        error?: string;
      };
      if (!resp.ok || !data.audioBase64) {
        const msg = data.error || `Dublaj HTTP ${resp.status}`;
        if ((resp.status === 429 || resp.status >= 500) && attempt === 0) {
          lastErr = new Error(msg);
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        throw new Error(msg);
      }
      const arrayBuffer = base64ToArrayBuffer(data.audioBase64);
      const mimeType = data.mimeType || 'audio/wav';
      return {
        arrayBuffer,
        blob: new Blob([arrayBuffer], { type: mimeType }),
        mimeType,
        modelUsed: data.modelUsed || options.model,
        voiceName: data.voiceName || options.voiceName,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }
  throw lastErr || new Error('Dubbing request failed');
}

/**
 * Synthesize an entire timestamped transcript (original or translation) into one
 * single time-aligned 24kHz WAV dubbing track ready for Track A1.
 */
export async function synthesizeTimeAlignedTranscriptDub(
  params: DubFullTranscriptParams
): Promise<DubFullTranscriptResult> {
  const {
    words,
    speakers,
    voiceName,
    autoMultiSpeaker,
    lang,
    signal,
    onProgress,
  } = params;

  const segments = groupCaptionWordsForDubbing(words);
  if (segments.length === 0) {
    throw new Error(
      lang === 'tr'
        ? 'Dublajlanacak aktif transkript cümlesi bulunamadı.'
        : 'No active transcript sentences found to dub.'
    );
  }

  // Build deterministic voice maps across ALL providers when multi-speaker dubbing is enabled
  const speakerVoiceMap = new Map<string, TtsVoiceName>();
  const speakerElevenMap = new Map<string, string>();
  const speakerEdgeMap = new Map<string, string>();
  const speakerOpenAiMap = new Map<string, string>();
  const speakerIndexMap = new Map<string, number>();

  const orderedPool: TtsVoiceName[] = [
    voiceName,
    ...VOICE_POOL.filter((v) => v !== voiceName),
  ];
  const orderedElevenPool: string[] = [
    params.elevenVoiceId || ELEVENLABS_VOICE_PRESETS[0].id,
    ...ELEVENLABS_VOICE_PRESETS.map((v) => v.id).filter(
      (id) => id !== (params.elevenVoiceId || ELEVENLABS_VOICE_PRESETS[0].id)
    ),
  ];
  const orderedEdgePool: string[] = [
    params.edgeVoiceId || EDGE_VOICE_PRESETS[0].id,
    ...EDGE_VOICE_PRESETS.map((v) => v.id).filter(
      (id) => id !== (params.edgeVoiceId || EDGE_VOICE_PRESETS[0].id)
    ),
  ];
  const orderedOpenAiPool: string[] = [
    params.openaiVoiceId || OPENAI_VOICE_PRESETS[0].id,
    ...OPENAI_VOICE_PRESETS.map((v) => v.id).filter(
      (id) => id !== (params.openaiVoiceId || OPENAI_VOICE_PRESETS[0].id)
    ),
  ];

  const speakerById = new Map<string, SpeakerProfile>();
  for (const sp of speakers) {
    if (sp.id) speakerById.set(sp.id, sp);
  }

  const distinctIds: string[] = [];
  for (const sp of speakers) {
    if (sp.id && !distinctIds.includes(sp.id)) distinctIds.push(sp.id);
  }
  for (const seg of segments) {
    if (seg.speakerId && !distinctIds.includes(seg.speakerId)) {
      distinctIds.push(seg.speakerId);
    }
  }
  distinctIds.forEach((id, idx) => {
    speakerIndexMap.set(id, idx);
    speakerVoiceMap.set(id, orderedPool[idx % orderedPool.length]);
    speakerElevenMap.set(id, orderedElevenPool[idx % orderedElevenPool.length]);
    speakerEdgeMap.set(id, orderedEdgePool[idx % orderedEdgePool.length]);
    speakerOpenAiMap.set(id, orderedOpenAiPool[idx % orderedOpenAiPool.length]);
  });

  const TARGET_SR = 24000;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();

  interface DecodedSegment {
    segment: DubbingSegment;
    samples: Float32Array;
  }

  const decoded: DecodedSegment[] = [];
  let modelUsed = params.model || 'edge';
  const usedVoices = new Set<string>();

  try {
    for (let i = 0; i < segments.length; i++) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const seg = segments[i];
      const spProfile = seg.speakerId ? speakerById.get(seg.speakerId) : undefined;
      const spIdx = seg.speakerId ? (speakerIndexMap.get(seg.speakerId) ?? 0) : 0;

      // Respect explicit per-speaker provider / voice / cloned reference audio overrides!
      const segProvider: DubProviderId = spProfile?.dubProvider ?? params.provider;
      const segModel =
        spProfile?.dubProvider && spProfile.dubProvider !== params.provider
          ? DUB_PROVIDER_MODELS[spProfile.dubProvider]?.[0]?.id || params.model
          : params.model;
      const segEmotion = (spProfile?.dubEmotion as DubEmotionId | undefined) ?? params.emotion;
      const segRefAudio = spProfile?.cloneRefAudioBase64 || params.refAudioBase64;

      let segVoice: TtsVoiceName =
        autoMultiSpeaker && seg.speakerId && speakerVoiceMap.has(seg.speakerId)
          ? speakerVoiceMap.get(seg.speakerId)!
          : voiceName;
      let segElevenVoice =
        autoMultiSpeaker && seg.speakerId && speakerElevenMap.has(seg.speakerId)
          ? speakerElevenMap.get(seg.speakerId)!
          : params.elevenVoiceId;
      let segEdgeVoice =
        autoMultiSpeaker && seg.speakerId && speakerEdgeMap.has(seg.speakerId)
          ? speakerEdgeMap.get(seg.speakerId)!
          : params.edgeVoiceId || params.model;
      let segOpenAiVoice =
        autoMultiSpeaker && seg.speakerId && speakerOpenAiMap.has(seg.speakerId)
          ? speakerOpenAiMap.get(seg.speakerId)!
          : params.openaiVoiceId || 'coral';
      let segFishRef = params.fishReferenceId;

      if (spProfile?.dubVoiceId) {
        if (segProvider === 'gemini' && VOICE_POOL.includes(spProfile.dubVoiceId as TtsVoiceName)) {
          segVoice = spProfile.dubVoiceId as TtsVoiceName;
        } else if (segProvider === 'edge') {
          segEdgeVoice = spProfile.dubVoiceId;
        } else if (segProvider === 'openai') {
          segOpenAiVoice = spProfile.dubVoiceId;
        } else if (segProvider === 'elevenlabs') {
          segElevenVoice = spProfile.dubVoiceId;
        } else if (segProvider === 'fishaudio') {
          segFishRef = spProfile.dubVoiceId;
        }
      }

      const labelVoice =
        spProfile?.name
          ? `${spProfile.name}${spProfile.cloneRefAudioBase64 ? ' (Klon)' : ''}`
          : segProvider === 'harfiyen_local'
            ? 'EMA TR 48kHz'
            : segProvider === 'edge'
              ? EDGE_VOICE_PRESETS.find((v) => v.id === segEdgeVoice)?.tr.split(' · ')[0] || 'Edge TR'
              : segProvider === 'openai'
                ? `OpenAI ${segOpenAiVoice}`
                : segProvider === 'gemini'
                  ? segVoice
                  : segProvider === 'voxcpm2'
                    ? segRefAudio
                      ? 'VoxCPM2 (Klon)'
                      : 'VoxCPM2'
                    : segProvider === 'elevenlabs'
                      ? ELEVENLABS_VOICE_PRESETS.find((v) => v.id === segElevenVoice)?.tr.split(' · ')[0] ||
                        'ElevenLabs'
                      : 'Fish Audio';
      usedVoices.add(labelVoice);

      onProgress?.({
        completed: i,
        total: segments.length,
        currentText: seg.text,
        stage:
          lang === 'tr'
            ? `Cümle ${i + 1} / ${segments.length} dublajlanıyor (${labelVoice})...`
            : `Dubbing line ${i + 1} / ${segments.length} (${labelVoice})...`,
      });

      const res = await synthesizeDubSegment({
        text: seg.text,
        mode: 'single',
        options: {
          ...params,
          provider: segProvider,
          model: segModel,
          emotion: segEmotion,
          voiceName: segVoice,
          edgeVoiceId: segEdgeVoice,
          openaiVoiceId: segOpenAiVoice,
          elevenVoiceId: segElevenVoice,
          fishReferenceId: segFishRef,
          refAudioBase64: segRefAudio,
          localSeed: 42 + spIdx * 97,
          localSpeed: spIdx % 2 === 1 ? 1.03 : 0.98,
        },
        signal,
        onLocalStatus: (lbl) =>
          onProgress?.({
            completed: i,
            total: segments.length,
            currentText: seg.text,
            stage: lbl,
          }),
      });

      modelUsed = res.modelUsed;
      const audioBuf = await decodeCtx.decodeAudioData(res.arrayBuffer.slice(0));
      const ch0 = audioBuf.getChannelData(0);
      const resampled = resampleLinear(ch0, audioBuf.sampleRate, TARGET_SR);
      const trimmed = trimEdgeSilence(resampled, TARGET_SR);

      decoded.push({
        segment: seg,
        samples: trimmed,
      });
    }

    onProgress?.({
      completed: segments.length,
      total: segments.length,
      stage:
        lang === 'tr'
          ? 'Zaman hizalı 24kHz WAV dublaj kanalı birleştiriliyor...'
          : 'Assembling time-aligned 24kHz WAV dub track...',
    });

    interface Placement {
      startSample: number;
      samples: Float32Array;
    }

    const placements: Placement[] = [];
    let cursorSec = 0;

    for (let i = 0; i < decoded.length; i++) {
      const item = decoded[i];
      const nextSeg = decoded[i + 1]?.segment;
      const startSec = Math.max(item.segment.startTime, cursorSec);
      let clipSamples = item.samples;
      let clipDurSec = clipSamples.length / TARGET_SR;

      if (nextSeg) {
        const availableSec = Math.max(0.45, nextSeg.startTime - startSec - 0.05);
        if (clipDurSec > availableSec && availableSec > 0.45) {
          const neededFactor = clipDurSec / availableSec;
          const appliedFactor = Math.min(1.25, neededFactor);
          clipSamples = resampleLinear(clipSamples, TARGET_SR * appliedFactor, TARGET_SR);
          clipDurSec = clipSamples.length / TARGET_SR;
        }
      }

      const startSample = Math.round(startSec * TARGET_SR);
      placements.push({ startSample, samples: clipSamples });
      cursorSec = startSec + clipDurSec + 0.05;
    }

    const lastTranscriptEnd = segments[segments.length - 1].endTime + 0.35;
    const totalDurationSec = Math.max(lastTranscriptEnd, cursorSec + 0.25);
    const totalSamples = Math.max(TARGET_SR, Math.ceil(totalDurationSec * TARGET_SR));
    const master = new Float32Array(totalSamples);

    const fadeSamples = Math.round(TARGET_SR * 0.012);

    for (const p of placements) {
      const len = p.samples.length;
      for (let j = 0; j < len; j++) {
        const idx = p.startSample + j;
        if (idx >= totalSamples) break;
        let gain = 1;
        if (j < fadeSamples) gain = j / fadeSamples;
        else if (j > len - fadeSamples) gain = Math.max(0, (len - j) / fadeSamples);
        const mixed = master[idx] + p.samples[j] * gain;
        master[idx] = Math.max(-0.98, Math.min(0.98, mixed));
      }
    }

    const wavBlob = encodeMonoWavBlob(master, TARGET_SR);
    const spokenText = segments.map((s) => s.text).join(' ');

    return {
      wavBlob,
      durationSec: totalSamples / TARGET_SR,
      segmentsCount: segments.length,
      spokenText,
      modelUsed,
      voiceSummary: Array.from(usedVoices).join(' + '),
    };
  } finally {
    await decodeCtx.close().catch(() => {});
  }
}
