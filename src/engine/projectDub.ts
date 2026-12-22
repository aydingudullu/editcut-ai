import type { CaptionWord, TargetLangCode, TranscriptionLangCode } from '../types/studio';
import type { DubSynthesisOptions, OriginalAudioHandling } from './dubbingCatalog';
import { isBrowserTtsModel } from './browserTts/models';
import { DUB_PROVIDER_MODELS } from './dubbingCatalog';
import { voiceGenderOf } from './speakerVoices';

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

/** Every Edge voice the server allowlists, so a speaker pool never asks for one it refuses. */
export const EDGE_ALLOWED_VOICES = [
  'tr-TR-AhmetNeural',
  'tr-TR-EmelNeural',
  MULTI_MALE,
  MULTI_FEMALE,
  'de-DE-ConradNeural',
  'de-DE-KatjaNeural',
  'fr-FR-HenriNeural',
  'fr-FR-DeniseNeural',
  'es-ES-AlvaroNeural',
  'ar-SA-HamedNeural',
];

/**
 * Voice order for multi-speaker Edge dubs: the chosen voice, then others in the same
 * language, then the multilingual voices, and other languages only as a last resort.
 * Without this, speaker 2 of a German dub could get a Turkish voice.
 */
export function orderEdgeVoicePool(primary: string): string[] {
  const lang = primary.slice(0, 2).toLowerCase();
  const rank = (id: string) =>
    id === primary ? 0 : id.toLowerCase().startsWith(`${lang}-`) ? 1 : /Multilingual/.test(id) ? 2 : 3;
  const all = [...new Set([primary, ...EDGE_ALLOWED_VOICES])];
  return all
    .map((id, i) => ({ id, i, r: rank(id) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.id);
}

export function pickDubVoice(target: TargetLangCode, gender: DubVoiceGender = 'male'): string {
  const entry = PROJECT_DUB_VOICES[target];
  if (entry) return entry[gender];
  return gender === 'female' ? MULTI_FEMALE : MULTI_MALE;
}

/**
 * Whether a voice can read `target` without a foreign accent. Only Edge voices tied to one
 * language and the Turkish browser voices are limited; every other service follows the text.
 */
export function voiceSpeaksLang(provider: string | undefined, voiceId: string | undefined, target: TargetLangCode): boolean {
  if (!voiceId) return true;
  if (provider === 'edge') return voiceId.toLowerCase().startsWith(`${target}-`) || /Multilingual/.test(voiceId);
  if (provider === 'clipcut_local') return target === 'tr' || !isBrowserTtsModel(voiceId);
  return true;
}

/**
 * The Edge voice for a dub in `target`: the one picked for that language, else a native one
 * of the same gender as the last pick. With an unknown language the last pick stays.
 */
export function edgeVoiceForLang(
  target: TargetLangCode | null,
  picks: Partial<Record<TargetLangCode, string>>,
  lastPick: string
): string {
  if (!target) return lastPick;
  return picks[target] ?? pickDubVoice(target, voiceGenderOf(lastPick));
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
