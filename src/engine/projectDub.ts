import type { CaptionWord, TargetLangCode, TranscriptionLangCode } from '../types/studio';
import type { DubSynthesisOptions, OriginalAudioHandling } from './dubbingCatalog';
import { DUB_PROVIDER_MODELS } from './dubbingCatalog';

/**
 * One-step "dub this project into <language>" planning, used by the chat agent's
 * `dub_project` action. Pure helpers: the App wires them to translate + dub.
 */

export type DubVoiceGender = 'male' | 'female';

/**
 * Edge Neural voices the server allowlists (server.ts, provider 'edge').
 * Languages without a native allowlisted voice fall back to the multilingual
 * Andrew / Ava voices, which read most languages natively.
 */
const MULTI_MALE = 'en-US-AndrewMultilingualNeural';
const MULTI_FEMALE = 'en-US-AvaMultilingualNeural';

export const PROJECT_DUB_VOICES: Partial<Record<TargetLangCode, { male: string; female: string }>> = {
  tr: { male: 'tr-TR-AhmetNeural', female: 'tr-TR-EmelNeural' },
  en: { male: MULTI_MALE, female: MULTI_FEMALE },
  de: { male: 'de-DE-ConradNeural', female: 'de-DE-KatjaNeural' },
  fr: { male: 'fr-FR-HenriNeural', female: 'fr-FR-DeniseNeural' },
  es: { male: 'es-ES-AlvaroNeural', female: MULTI_FEMALE },
  ar: { male: 'ar-SA-HamedNeural', female: MULTI_FEMALE },
};

export function pickDubVoice(target: TargetLangCode, gender: DubVoiceGender = 'male'): string {
  const entry = PROJECT_DUB_VOICES[target];
  if (entry) return entry[gender];
  return gender === 'female' ? MULTI_FEMALE : MULTI_MALE;
}

/** Free Edge Neural defaults, the same provider the Inspector starts with. */
export function buildAutoDubOptions(target: TargetLangCode, gender: DubVoiceGender = 'male'): DubSynthesisOptions {
  const voice = pickDubVoice(target, gender);
  return {
    provider: 'edge',
    model: DUB_PROVIDER_MODELS.edge[0]?.id ?? voice,
    voiceName: 'Kore',
    edgeVoiceId: voice,
    tone: 'normal',
    emotion: 'neutral',
  };
}

const TR_SPECIFIC = /[ğışçöüĞİŞÇÖÜ]/g;
const TR_WORDS = new Set(['ve', 'bir', 'bu', 'da', 'de', 'çok', 'için', 'ama', 'ne', 'ben', 'sen', 'gibi', 'var', 'yok', 'mi', 'şey']);
const EN_WORDS = new Set(['the', 'and', 'is', 'to', 'of', 'you', 'that', 'it', 'in', 'this', 'what', 'for', 'are', 'was', 'with']);

/** Cheap TR/EN guess for captions transcribed with language "auto". */
export function guessCaptionLang(words: CaptionWord[]): TargetLangCode | null {
  const live = words.filter((w) => !w.cut && w.text.trim());
  if (live.length < 4) return null;
  const text = live.map((w) => w.text).join(' ');
  const letters = text.replace(/[^\p{L}]/gu, '').length || 1;
  const trChars = (text.match(TR_SPECIFIC) ?? []).length;
  let trHits = 0;
  let enHits = 0;
  for (const w of live) {
    const t = w.text.toLocaleLowerCase('tr').replace(/[^\p{L}]/gu, '');
    if (TR_WORDS.has(t)) trHits++;
    if (EN_WORDS.has(w.text.toLowerCase().replace(/[^a-z]/g, ''))) enHits++;
  }
  const trScore = trChars / letters + trHits / live.length;
  const enScore = enHits / live.length;
  if (trScore >= 0.04 && trScore > enScore) return 'tr';
  if (enScore >= 0.06 && trChars / letters < 0.01) return 'en';
  return null;
}

export type ProjectDubPlan =
  | { kind: 'error'; reason: 'no_captions' }
  | {
      kind: 'dub';
      source: 'original' | 'translation';
      translateFirst: boolean;
      targetLang: TargetLangCode | null;
      /** Language the dub voice speaks: the target, else the detected spoken language. */
      voiceLang: TargetLangCode | null;
      originalAudioHandling: OriginalAudioHandling;
    };

/**
 * Decide whether the dub needs a fresh translation first.
 * - no target, or target equals the spoken language → dub the original transcript
 * - a translation already exists in the target language → reuse it
 * - otherwise translate first, then dub the translation
 */
export function planProjectDub(args: {
  targetLang?: TargetLangCode;
  captions: CaptionWord[];
  translatedCaptions?: CaptionWord[];
  transcriptionLang: TranscriptionLangCode;
  translationLang: TargetLangCode;
  originalAudioHandling?: OriginalAudioHandling;
}): ProjectDubPlan {
  const hasLive = (ws?: CaptionWord[]) => !!ws && ws.some((w) => !w.cut && w.text.trim());
  if (!hasLive(args.captions)) return { kind: 'error', reason: 'no_captions' };

  const handling = args.originalAudioHandling ?? 'duck';
  const target = args.targetLang ?? null;
  const spoken =
    args.transcriptionLang !== 'auto' ? args.transcriptionLang : guessCaptionLang(args.captions);

  if (!target || target === spoken) {
    return {
      kind: 'dub',
      source: 'original',
      translateFirst: false,
      targetLang: target,
      voiceLang: target ?? spoken,
      originalAudioHandling: handling,
    };
  }
  const canReuse = hasLive(args.translatedCaptions) && args.translationLang === target;
  return {
    kind: 'dub',
    source: 'translation',
    translateFirst: !canReuse,
    targetLang: target,
    voiceLang: target,
    originalAudioHandling: handling,
  };
}
