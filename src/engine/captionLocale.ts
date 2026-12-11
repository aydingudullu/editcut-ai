import type { CaptionWord } from '../types/studio';

/**
 * Caption case conversion must follow the language of the caption text.
 * Turkish and Azerbaijani map i -> İ and ı -> I; every other language maps i -> I.
 * Using 'tr-TR' for all captions turns English "this" into "THİS".
 */
export type CaptionCaseLocale = 'tr' | 'az' | undefined;

const TURKISH_MARKERS = /[ıİğĞşŞ]/g;
const AZERBAIJANI_MARKERS = /[əƏ]/;

const localeCache = new WeakMap<readonly CaptionWord[], CaptionCaseLocale>();

/** Guess whether caption text needs Turkish/Azerbaijani dotted-i casing. */
export function detectCaptionLocaleFromText(text: string, wordCount?: number): CaptionCaseLocale {
  if (!text) return undefined;
  if (AZERBAIJANI_MARKERS.test(text)) return 'az';
  const markers = text.match(TURKISH_MARKERS)?.length ?? 0;
  const words = wordCount ?? text.split(/\s+/).filter(Boolean).length;
  const needed = words < 20 ? 1 : 2;
  return markers >= needed ? 'tr' : undefined;
}

/** Detect the casing locale for a whole caption track (cached per array). */
export function detectCaptionLocale(words: readonly CaptionWord[]): CaptionCaseLocale {
  if (localeCache.has(words)) return localeCache.get(words);
  const sample = words
    .slice(0, 400)
    .map((w) => w.text)
    .join(' ');
  const locale = detectCaptionLocaleFromText(sample, Math.min(words.length, 400));
  localeCache.set(words, locale);
  return locale;
}

/** Map a caller-supplied language code (e.g. transcriptionLang) to a casing locale. */
export function captionLocaleFromLang(lang: string | undefined | null): CaptionCaseLocale | null {
  if (!lang || lang === 'auto') return null;
  const base = lang.toLowerCase().split(/[-_]/)[0];
  if (base === 'tr') return 'tr';
  if (base === 'az') return 'az';
  return undefined;
}

export function toCaptionCase(
  text: string,
  transform: string | undefined,
  locale: CaptionCaseLocale
): string {
  if (transform === 'uppercase') {
    return locale ? text.toLocaleUpperCase(locale) : text.toUpperCase();
  }
  if (transform === 'lowercase') {
    return locale ? text.toLocaleLowerCase(locale) : text.toLowerCase();
  }
  return text;
}
