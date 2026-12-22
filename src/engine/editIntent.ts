// Shared reading of what an editing request asks for. The server's intent guard,
// the MCP planner, the browser's local parser and the auto-cut runner all use these
// rules, so one request never means "match highlights" in one place and "video
// summary" in another.
import type { TrailerTemplateId } from '../types/studio';

export function normalizeRequest(text: string): string {
  return text.toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
}

// \b does not know Turkish letters, so word edges are spelled out.
const word = (source: string) => new RegExp(`(?<!\\p{L})(?:${source})(?!\\p{L})`, 'u');

const MATCH_SUBJECT = word(
  [
    'maç\\p{L}*',
    'mac(?:i|in|ta|tan|taki|lar|lari|larin|inin)?',
    'futbol\\p{L}*',
    'basketbol\\p{L}*',
    'derbi\\p{L}*',
    'penalt[ıiy]\\p{L}*',
    'gol(?:ü|u|ün|un|lü|lu|de|den|deki|ler\\p{L}*)?',
    'football',
    'soccer',
    'basketball',
    'match(?:es)?(?=.*(?:highlight|summary|recap|goal))',
    'goals?(?=.*(?:highlight|penalt))',
  ].join('|')
);
const SUMMARY_NOUN = word(
  '[öo]zet(?:i|ini|leri|lerini|le|ler)?|kurgu(?:su|sunu|la|layıp)?|montaj(?:ı|ını)?|highlights?|summary|recap|reels?|shorts|klip(?:i|ler|leri)?|clips?'
);
const GOAL_MOMENTS = word('gol(?:ü|leri|lerini|ler)|pozisyon(?:ları|larını|lar)|penaltı(?:ları|larını|lar)|goals?');
const COLLECT_VERB = word('kes\\p{L}*|çıkar\\p{L}*|cikar\\p{L}*|derle\\p{L}*|topla\\p{L}*|birleştir\\p{L}*|cut|extract|collect');
const BUILD_VERB = word(
  'haz[ıi]rla\\p{L}*|olu[şs]tur\\p{L}*|[çc][ıi]kar\\p{L}*|yap(?:ıp|ar|alım|sana)?|kurgula\\p{L}*|[öo]zetle\\p{L}*|kes(?:ip|er|erek)?|derle\\p{L}*|istiyorum|create|make|build|generate|assemble|produce|edit|cut'
);
const FILM_SUBJECT = word('fragman\\p{L}*|trailer|teaser|film\\p{L}*|dizi(?:nin|yi|si)?|movie|series|sinema\\p{L}*|belgesel\\p{L}*|documentary');
const QUESTION = new RegExp(
  '(?<!\\p{L})(?:nasıl|neden|niye|niçin|nedir|kaça?|kim|nerede|hangi|ne zaman|how many)(?!\\p{L})|^\\s*(?:how|why|what|when|which|who|where|does|did|is|are)(?!\\p{L})',
  'u'
);

/** A question about the video or the app ("maç kaç kaç bitti", "how do I add captions"), not a request to edit. */
export function isQuestion(text: string): boolean {
  return QUESTION.test(normalizeRequest(text));
}

/**
 * True when the request asks to build a match highlight cut. That action replaces the
 * whole timeline, so mentioning a match ("maç videosunun altyazısını oluştur") is not enough.
 */
export function isMatchHighlightRequest(text: string): boolean {
  const t = normalizeRequest(text);
  if (!MATCH_SUBJECT.test(t) || FILM_SUBJECT.test(t) || isQuestion(t)) return false;
  return (SUMMARY_NOUN.test(t) && BUILD_VERB.test(t)) || (GOAL_MOMENTS.test(t) && COLLECT_VERB.test(t));
}

/** Requested output length: "90 saniyelik", "45-second", "1 dk 30 sn". Match minutes ("34. dakikadaki") do not count. */
export function parseTargetDuration(text: string): number | undefined {
  const t = normalizeRequest(text);
  const num = '(?<![\\d.,:])(\\d+(?:[.,]\\d+)?)[\\s-]*';
  const notRelative = '(?<!(?:ilk|son|first|last)\\s+)';
  const min = t.match(
    new RegExp(`${notRelative}${num}(?:dk|dakika(?!daki|dan|sı)\\p{L}*|min|mins|minutes?)(?!\\p{L})(?:\\s*(\\d+)\\s*(?:sn|saniye\\p{L}*))?`, 'u')
  );
  if (min) return Math.round(parseFloat(min[1].replace(',', '.')) * 60) + (min[2] ? Number(min[2]) : 0);
  const sec = t.match(new RegExp(`${notRelative}${num}(?:sn|saniye(?!deki|den)\\p{L}*|secs?|seconds?|s)(?!\\p{L})`, 'u'));
  return sec ? Math.round(parseFloat(sec[1].replace(',', '.'))) : undefined;
}

export interface AssemblyOptions {
  targetDurationSec?: number;
  pacing?: 'fast' | 'balanced' | 'cinematic';
  includeReplays?: boolean;
}

/** Options the user spelled out for an automatic cut; anything not mentioned is left out. */
export function parseAssemblyOptions(text: string): AssemblyOptions {
  const t = normalizeRequest(text);
  const targetDurationSec = parseTargetDuration(t);
  return {
    ...(targetDurationSec ? { targetDurationSec } : {}),
    ...(word('hızlı|tempolu|fast|fast-paced').test(t)
      ? { pacing: 'fast' as const }
      : word('sinematik|cinematic').test(t)
        ? { pacing: 'cinematic' as const }
        : {}),
    ...(/tekrars[ıi]z|tekrar(?:lar)?\s+olmasın|(?:no|without) replays?/.test(t) ? { includeReplays: false } : {}),
  };
}

/** Which themed cut a "make me a trailer / summary / montage" request names, or null. */
export function detectThemeTemplate(text: string): Exclude<TrailerTemplateId, 'match_highlights'> | null {
  const t = normalizeRequest(text);
  // "Teaser" first: "gizemli teaser fragmanı" asks for a teaser.
  if (word('teaser\\p{L}*').test(t)) return 'teaser';
  if (word('fragman\\p{L}*|trailer').test(t)) return 'trailer';
  if (!word('[öo]zet\\p{L}*|recap|summary|highlights?|montaj\\p{L}*|montage|belgesel\\p{L}*|documentary|tan[ıi]t[ıi]m\\p{L}*|promo').test(t))
    return null;
  if (word('film\\p{L}*|dizi\\p{L}*|movie|series|sinema\\p{L}*|hikaye\\p{L}*').test(t)) return 'movie_summary';
  if (word('reels?|shorts|tiktok|dikey').test(t)) return 'reels';
  if (word('belgesel\\p{L}*|documentary').test(t)) return 'documentary';
  if (word('montaj\\p{L}*|montage').test(t)) return 'music_montage';
  if (word('ürün\\p{L}*|urun\\p{L}*|promo|lansman\\p{L}*|product|tan[ıi]t[ıi]m\\p{L}*').test(t)) return 'product_promo';
  return 'video_summary';
}

/** The request says to write a new transcript, as opposed to using the one that exists ("transkriptteki dolgu kelimeler"). */
export function asksForNewTranscript(text: string): boolean {
  const t = normalizeRequest(text);
  if (/deşifre et|desifre et|yazıya dök|yaziya dok|sesi metne|transcribe|speech to text/.test(t)) return true;
  if (word('bölüm\\p{L}*|chapters?').test(t)) return false;
  return /(?<!\p{L})transk(?:ri|i)pt?(?:i|ini)?\s+(?:\p{L}+\s+){0,2}(?:oluştur|olustur|çıkar|cikar|üret|uret|hazırla|hazirla|yap)/u.test(t);
}
