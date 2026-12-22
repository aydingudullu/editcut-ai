// Script-aware caption text: splitting into words, joining back, sentence ends,
// reading width and right-to-left order. Chinese and Japanese have no spaces between
// words, and Arabic runs right to left, so plain split(' ') / join(' ') is wrong for them.

const CJK_CHAR = /[\u3040-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF66-\uFF9F々〆ー]/u;
const CJK_PUNCT = /[\u3000-\u3004\u3008-\u301F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/u;
const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** A word that ends a sentence, in Latin, Arabic, Chinese or Japanese punctuation. */
export const SENTENCE_END = /[.!?…。！？؟]["'”’)\]」』）]*$/;
/** A word that ends a clause. */
export const CLAUSE_END = /[,;:–—、，；：،؛]["'”’)\]」』）]*$/;

export function hasCjk(text: string): boolean {
  return CJK_CHAR.test(text);
}

/** True when the text holds any Arabic or Hebrew letter. */
export function hasRtl(text: string): boolean {
  return RTL_CHAR.test(text);
}

/** True when the first letter with a direction is Arabic or Hebrew. */
export function isRtlText(text: string): boolean {
  for (const ch of text) {
    if (RTL_CHAR.test(ch)) return true;
    if (/\p{L}/u.test(ch)) return false;
  }
  return false;
}

let segmenter: Intl.Segmenter | null | undefined;
function wordSegmenter(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;
  }
  return segmenter;
}

const OPENING = /^[(\[{“‘「『（【《〈]+$/u;

function splitCjkRun(run: string): string[] {
  const seg = wordSegmenter();
  const parts = seg ? Array.from(seg.segment(run), (s) => s.segment) : Array.from(run);
  const out: string[] = [];
  let opening = '';
  for (const part of parts) {
    if (OPENING.test(part)) opening += part;
    else if (!LETTER_OR_DIGIT.test(part) && out.length > 0 && !opening) out[out.length - 1] += part;
    else {
      out.push(opening + part);
      opening = '';
    }
  }
  if (opening) {
    if (out.length > 0) out[out.length - 1] += opening;
    else out.push(opening);
  }
  return out;
}

/** The words captions show. Punctuation stays on its word. */
export function tokenizeCaptionText(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((run) => (hasCjk(run) ? splitCjkRun(run) : [run]));
}

/** Whether a space goes between two neighbouring words. */
export function needsSpaceBetween(left: string, right: string): boolean {
  const a = Array.from(left).pop() ?? '';
  const b = Array.from(right)[0] ?? '';
  if (!a || !b) return false;
  if (CJK_PUNCT.test(a) || CJK_PUNCT.test(b)) return false;
  return !(hasCjk(left) && CJK_CHAR.test(b)) && !(CJK_CHAR.test(a) && hasCjk(right));
}

/** Joins words into text, without spaces inside Chinese or Japanese. */
export function joinCaptionTexts(texts: string[]): string {
  let out = '';
  let prev = '';
  for (const raw of texts) {
    const t = raw.trim();
    if (!t) continue;
    out += prev && needsSpaceBetween(prev, t) ? ` ${t}` : t;
    prev = t;
  }
  return out;
}

/** Reading width: a Chinese or Japanese character counts as two. */
export function textWidth(text: string): number {
  let n = 0;
  for (const ch of text) n += CJK_CHAR.test(ch) || CJK_PUNCT.test(ch) ? 2 : 1;
  return n;
}

/**
 * Left-to-right drawing order of one row of words. In a right-to-left row the words run
 * from the right, while Latin words and numbers next to each other keep their own order.
 */
export function visualWordOrder(words: string[], rtl: boolean): number[] {
  const order = words.map((_, i) => i);
  if (!rtl) return order;
  const isLtr = (i: number) => !RTL_CHAR.test(words[i]) && LETTER_OR_DIGIT.test(words[i]);
  const out: number[] = [];
  let i = words.length - 1;
  while (i >= 0) {
    if (!isLtr(i)) {
      out.push(i--);
      continue;
    }
    let from = i;
    while (from > 0 && isLtr(from - 1)) from--;
    for (let k = from; k <= i; k++) out.push(k);
    i = from - 1;
  }
  return out;
}
