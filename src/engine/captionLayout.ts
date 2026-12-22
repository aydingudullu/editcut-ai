import type { CaptionWord } from '../types/studio';
import type { CaptionCaseLocale } from './captionLocale';
import { CLAUSE_END, joinCaptionTexts, SENTENCE_END, textWidth } from './captionText';

/**
 * Semantic caption line breaking and keyword emphasis.
 *
 * Short-form captions read best as cards of 1-2 short lines that end where the
 * speaker's phrase ends: after a sentence or a comma, at a pause, or before a
 * conjunction, never after an article or a word that leans on the next one,
 * and never leaving a lonely one-word card.
 */

export interface SemanticBreakOptions {
  /** Characters per rendered row (about 22 for 9:16, 42 for 16:9). */
  maxCharsPerLine: number;
  /** Rows a card may use. */
  maxLines: number;
  /** A silence at least this long always ends a card. */
  hardPauseSec?: number;
}

/** Words a card should not end on, because they lean on the word after them. */
const LEANS_FORWARD = new Set([
  // English
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'into', 'about',
  'my', 'your', 'his', 'her', 'its', 'our', 'their', 'this', 'that', 'these', 'those',
  'very', 'so', 'too', 'more', 'most', 'and', 'or', 'but', 'if', 'i', "i'm", 'we', 'you',
  'is', 'are', 'was', 'were', 'be', 'not', "don't", "can't", 'just', 'really',
  // Turkish (pre-modifiers; postpositions such as "için", "ile" end phrases fine)
  'bir', 'bu', 'şu', 'çok', 'en', 'daha', 'pek', 'hem', 'ne', 'her', 'hiç', 'gayet', 'oldukça',
  've', 'ama', 'fakat', 'ya', 'veya', 'ile', 'eğer', 'sanki', 'bütün', 'tüm', 'bazı', 'birkaç',
]);

/** Words that attach to the word before them (Turkish postpositions and clitics). */
const LEANS_BACK = new Set([
  'için', 'ile', 'gibi', 'kadar', 'göre', 'rağmen', 'beri', 'dolayı', 'karşı', 'doğru',
  'da', 'de', 'mi', 'mı', 'mu', 'mü', 'misin', 'mısın', 'musun', 'müsün', 'değil', 'bile',
]);

/** Words that start a new phrase, so a break right before them reads naturally. */
const STARTS_PHRASE = new Set([
  'and', 'but', 'because', 'so', 'or', 'which', 'who', 'when', 'while', 'if', 'then', 'that',
  'although', 'though', 'until', 'unless', 'after', 'before',
  've', 'ama', 'fakat', 'ancak', 'çünkü', 'yani', 'sonra', 'ki', 'eğer', 'ya', 'veya', 'oysa',
  'halbuki', 'üstelik', 'ayrıca', 'mesela', 'örneğin', 'aslında', 'sonuçta',
]);

const bare = (text: string, locale?: CaptionCaseLocale): string =>
  (locale ? text.toLocaleLowerCase(locale) : text.toLowerCase()).replace(
    /^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu,
    ''
  );

const textLength = (words: CaptionWord[], i: number, j: number): number =>
  textWidth(joinCaptionTexts(words.slice(i, j + 1).map((w) => w.text)));

/** How good it is to end a card after word i (higher is better). */
function breakQuality(words: CaptionWord[], i: number, locale?: CaptionCaseLocale): number {
  const w = words[i];
  const next = words[i + 1];
  if (!next) return 4;
  let q = 0;
  const t = w.text.trim();
  if (SENTENCE_END.test(t)) q += 4;
  else if (CLAUSE_END.test(t)) q += 2.2;
  const gap = Math.max(0, next.startTime - w.endTime);
  q += Math.min(2.5, gap * 6);
  const nextBare = bare(next.text, locale);
  if (STARTS_PHRASE.has(nextBare)) q += 1.4;
  if (LEANS_BACK.has(nextBare) && !CLAUSE_END.test(t) && !SENTENCE_END.test(t)) q -= 2.5;
  if (next.speakerId && w.speakerId && next.speakerId !== w.speakerId) q += 5;
  if (LEANS_FORWARD.has(bare(t, locale)) && !CLAUSE_END.test(t) && !SENTENCE_END.test(t)) q -= 3;
  return q;
}

/**
 * Split words into caption cards. Uses dynamic programming so each card ends
 * at the best nearby phrase boundary instead of a fixed word count.
 */
export function semanticLineBreak(
  input: CaptionWord[],
  opts: SemanticBreakOptions,
  locale?: CaptionCaseLocale
): CaptionWord[][] {
  const words = [...input].sort((a, b) => a.startTime - b.startTime);
  const n = words.length;
  if (n === 0) return [];
  const perLine = Math.max(8, Math.round(opts.maxCharsPerLine));
  const budget = perLine * Math.max(1, Math.round(opts.maxLines));
  const target = Math.min(budget, Math.max(perLine * 0.8, budget * 0.62));
  const hardPause = opts.hardPauseSec ?? 0.8;
  const minChars = Math.max(6, Math.round(perLine * 0.4));

  const quality = words.map((_, i) => breakQuality(words, i, locale));

  const best = new Array<number>(n + 1).fill(Infinity);
  const from = new Array<number>(n + 1).fill(-1);
  best[0] = 0;

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(best[i])) continue;
    for (let j = i; j < n; j++) {
      const chars = textLength(words, i, j);
      if (j > i && chars > budget) break;
      // A long silence or a speaker change inside the card is not allowed.
      if (j > i) {
        const gap = words[j].startTime - words[j - 1].endTime;
        const speakerChange =
          words[j].speakerId && words[j - 1].speakerId && words[j].speakerId !== words[j - 1].speakerId;
        if (gap >= hardPause || speakerChange) break;
      }

      let cost = 0;
      // Prefer cards near the target length.
      const fill = (chars - target) / target;
      cost += fill * fill * 4;
      // Lonely short cards read badly unless a pause or sentence isolates them.
      if (chars < minChars) {
        const isolatedBefore = i === 0 || quality[i - 1] >= 3.5;
        const isolatedAfter = quality[j] >= 3.5;
        cost += isolatedBefore && isolatedAfter ? 1 : 6;
      }
      // Ending a card mid-sentence costs; good boundaries pay back.
      cost -= quality[j];
      // A sentence that ends inside the card and keeps going is a missed break.
      for (let k = i; k < j; k++) {
        if (SENTENCE_END.test(words[k].text.trim())) cost += 2.5;
      }
      const total = best[i] + cost + 3; // +3 per card keeps cards from getting needlessly small
      if (total < best[j + 1]) {
        best[j + 1] = total;
        from[j + 1] = i;
      }
    }
  }

  const cards: CaptionWord[][] = [];
  let end = n;
  while (end > 0) {
    const start = from[end];
    if (start < 0) break;
    cards.push(words.slice(start, end));
    end = start;
  }
  return cards.reverse();
}

/** Default row length for semantic captions at a canvas aspect ratio. */
export function defaultCharsPerLine(width: number, height: number): number {
  const aspect = width / Math.max(1, height);
  if (aspect <= 0.68) return 22;
  if (aspect <= 0.85) return 26;
  if (aspect < 1.15) return 30;
  return 42;
}

// ---------------------------------------------------------------- emphasis

const STOPWORDS = new Set([
  ...LEANS_FORWARD,
  ...STARTS_PHRASE,
  'it', 'he', 'she', 'they', 'them', 'me', 'us', 'him', 'have', 'has', 'had', 'do', 'does', 'did',
  'will', 'would', 'can', 'could', 'should', 'there', 'here', 'what', 'how', 'yeah', 'okay', 'ok',
  'like', 'um', 'uh', 'also', 'only', 'some', 'any', 'all', 'one', 'it’s', "it's", 'thing', 'things',
  'ben', 'sen', 'biz', 'siz', 'onlar', 'o', 'da', 'de', 'mi', 'mı', 'mu', 'mü', 'için', 'gibi',
  'kadar', 'olan', 'olarak', 'diye', 'şey', 'şeyi', 'şeyler', 'evet', 'hayır', 'tamam', 'işte',
  'yok', 'var', 'bunu', 'şunu', 'onu', 'bana', 'sana', 'bize', 'size', 'artık', 'zaten', 'bile',
]);

const INTENSIFIERS = new Set([
  'never', 'always', 'insane', 'crazy', 'huge', 'best', 'worst', 'free', 'secret', 'biggest',
  'every', 'nobody', 'everyone', 'everything', 'nothing', 'impossible', 'million', 'billion',
  'asla', 'mutlaka', 'inanılmaz', 'müthiş', 'harika', 'büyük', 'dev', 'tamamen', 'kesinlikle',
  'gerçekten', 'herkes', 'hiçkimse', 'imkansız', 'milyon', 'milyar', 'bedava', 'ücretsiz', 'gizli',
  'sır', 'en', 'süper', 'korkunç', 'muhteşem', 'çılgın',
]);

interface EmojiRule {
  emoji: string;
  /** Prefixes matched against the bare lowercase word (4+ letters each). */
  stems?: string[];
  /** Whole words that must match exactly. */
  exact?: string[];
}

const EMOJI_RULES: EmojiRule[] = [
  { emoji: '💰', stems: ['money', 'para', 'dolar', 'dollar', 'cash', 'zengin', 'rich'], exact: ['tl', 'lira', 'euro'] },
  { emoji: '🔥', stems: ['fire', 'ateş', 'yangın', 'hot'], exact: ['sıcak'] },
  { emoji: '❤️', stems: ['love', 'sevgi', 'sevi', 'heart', 'kalp'], exact: ['aşk', 'aşkım'] },
  { emoji: '😂', stems: ['funny', 'laugh', 'komik', 'gülü', 'güldü', 'kahkaha'] },
  { emoji: '🤯', stems: ['insane', 'crazy', 'inanılmaz', 'çılgın', 'shock', 'şok'] },
  { emoji: '⚡', stems: ['fast', 'quick', 'hızlı', 'speed', 'enerji', 'energy'], exact: ['hız'] },
  { emoji: '🏆', stems: ['win', 'winner', 'kazan', 'başarı', 'success', 'şampiyon', 'champion'] },
  { emoji: '💡', stems: ['idea', 'fikir', 'tip', 'ipucu'] },
  { emoji: '⏰', stems: ['time', 'zaman', 'saat', 'minute', 'dakika', 'deadline'] },
  { emoji: '⚠️', stems: ['warning', 'dikkat', 'uyarı', 'danger', 'tehlike', 'careful'] },
  { emoji: '🎯', stems: ['goal', 'hedef', 'target', 'amaç'] },
  { emoji: '📈', stems: ['grow', 'growth', 'büyü', 'artış', 'arttı', 'yüksel', 'increase'] },
  { emoji: '📉', stems: ['drop', 'düşüş', 'düştü', 'kayıp', 'loss', 'decline'] },
  { emoji: '🚀', stems: ['rocket', 'roket', 'launch', 'lansman'] },
  { emoji: '💪', stems: ['strong', 'güçlü', 'power', 'kuvvet'], exact: ['güç'] },
  { emoji: '✅', stems: ['correct', 'doğru', 'right'] },
  { emoji: '❌', stems: ['wrong', 'yanlış', 'mistake', 'hata'] },
  { emoji: '🤫', stems: ['secret', 'gizli'], exact: ['sır', 'sırrı'] },
  { emoji: '🌍', stems: ['world', 'dünya', 'global'] },
  { emoji: '🎵', stems: ['music', 'müzik', 'şarkı', 'song'] },
  { emoji: '☕', stems: ['coffee', 'kahve'] },
  { emoji: '🚗', stems: ['araba', 'otomobil'], exact: ['car', 'cars'] },
  { emoji: '🧠', stems: ['brain', 'beyin', 'akıl', 'smart', 'akıllı', 'zeka'] },
  { emoji: '👀', stems: ['look', 'watch', 'bak', 'izle'] },
];

/** Find an emoji for a word, or undefined. */
export function emojiForWord(text: string, locale?: CaptionCaseLocale): string | undefined {
  const w = bare(text, locale);
  if (w.length < 2) return undefined;
  for (const rule of EMOJI_RULES) {
    if (rule.exact?.includes(w)) return rule.emoji;
    if (rule.stems?.some((s) => (s.length >= 4 ? w.startsWith(s) : w === s))) return rule.emoji;
  }
  return undefined;
}

/** How much a word stands out as a keyword (0 = never emphasize). */
export function emphasisScore(
  words: CaptionWord[],
  i: number,
  locale?: CaptionCaseLocale
): number {
  const raw = words[i].text.trim();
  const w = bare(raw, locale);
  if (!w || (STOPWORDS.has(w) && !INTENSIFIERS.has(w))) return 0;
  let s = 0;
  const letters = [...w].length;
  if (letters >= 5) s += 1;
  if (letters >= 8) s += 0.5;
  if (/\p{N}/u.test(w)) s += 2.2;
  if (/!["'”’)]*$/.test(raw)) s += 1.5;
  if (INTENSIFIERS.has(w)) s += 1.6;
  if (emojiForWord(raw, locale)) s += 1;
  const prev = words[i - 1];
  const sentenceStart = !prev || SENTENCE_END.test(prev.text.trim());
  const first = [...raw.replace(/^[^\p{L}\p{N}]+/u, '')][0] ?? '';
  const isUpper = first !== '' && first === first.toLocaleUpperCase(locale) && first !== first.toLocaleLowerCase(locale);
  if (isUpper && !sentenceStart) s += 1.2;
  if (letters >= 2 && raw === raw.toLocaleUpperCase(locale) && /\p{L}/u.test(raw) && letters <= 12) s += 0.6;
  return s;
}

const EMPHASIS_THRESHOLD = 1.9;

/**
 * Pick the keywords to emphasize in each card: up to maxPerLine words whose
 * score clears the threshold. word.emphasis true forces a word, false blocks it.
 */
export function pickEmphasisWords(
  cards: CaptionWord[][],
  maxPerLine: number,
  locale?: CaptionCaseLocale
): Set<string> {
  const picked = new Set<string>();
  for (const card of cards) {
    const forced = card.filter((w) => w.emphasis === true);
    forced.forEach((w) => picked.add(w.id));
    let room = Math.max(0, maxPerLine - forced.length);
    if (room === 0 || card.length < 2) continue;
    const scored = card
      .map((w, i) => ({ w, s: w.emphasis === false || w.emphasis === true ? 0 : emphasisScore(card, i, locale) }))
      .filter((x) => x.s >= EMPHASIS_THRESHOLD)
      .sort((a, b) => b.s - a.s || b.w.text.length - a.w.text.length);
    for (const { w } of scored) {
      if (room-- <= 0) break;
      picked.add(w.id);
    }
  }
  return picked;
}

/**
 * Grouping for subtitle files (SRT/VTT) that matches the on-screen captions:
 * semantic cards when the style uses them (42 characters a row, the usual
 * subtitle limit, unless the style sets its own), otherwise the word count.
 */
export function subtitleGroupingFor(style: {
  wordsPerLine: number;
  effects?: { layout?: { lineBreak: 'semantic' | 'words'; maxCharsPerLine?: number; maxLines: number } };
}): number | SemanticBreakOptions {
  const layout = style.effects?.layout;
  if (layout?.lineBreak === 'semantic') {
    return { maxCharsPerLine: layout.maxCharsPerLine ?? 42, maxLines: layout.maxLines ?? 2 };
  }
  return style.wordsPerLine || 4;
}

/** Shortest time a caption card stays on screen when no other card needs the space. */
const MIN_CARD_SEC = 0.83;

/**
 * The caption card to show at time t. A card appears `lead` seconds before its
 * first word and stays `tail` seconds after its last, so neighbouring cards'
 * windows overlap when speech runs on (always, after a silence cut). Picking
 * the first match then kept the old card, with its last word highlighted, on
 * screen while the next words were already being spoken. The card whose words
 * have started most recently wins; before any has started, the next one shows.
 * A card too short to read stays longer when nothing follows it.
 */
export function pickActiveCaptionCard<T extends { startTime: number; endTime: number }>(
  cards: T[][],
  t: number,
  lead = 0.08,
  tail = 0.18
): T[] | undefined {
  let started: T[] | undefined;
  let upcoming: T[] | undefined;
  for (const card of cards) {
    if (card.length === 0) continue;
    const first = card[0].startTime;
    const last = card[card.length - 1].endTime;
    if (t < first - lead || t > Math.max(last + tail, first + MIN_CARD_SEC)) continue;
    if (t >= first) {
      if (!started || first >= started[0].startTime) started = card;
    } else if (!upcoming) {
      upcoming = card;
    }
  }
  if (!started) return upcoming;
  // A card that is only lingering after its last word gives way to the next one.
  if (upcoming && t > started[started.length - 1].endTime) return upcoming;
  return started;
}
