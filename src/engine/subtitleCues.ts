// Turns caption cards into readable subtitle cues for SRT and VTT files: long enough to
// read, never overlapping, at most two rows, and with every translated word in one cue.
import type { CaptionWord } from '../types/studio';
import { semanticLineBreak } from './captionLayout';
import type { CaptionCaseLocale } from './captionLocale';
import { CLAUSE_END, joinCaptionTexts, needsSpaceBetween, SENTENCE_END, textWidth, tokenizeCaptionText } from './captionText';

/** Shortest time a cue stays on screen (20 frames at 24 fps). */
export const MIN_CUE_SEC = 0.83;
const MAX_CUE_SEC = 7;
/** Characters a viewer reads per second; a Chinese or Japanese character counts as two. */
const READING_CPS = 17;
export const MAX_ROW_CHARS = 42;
const MAX_ROWS = 2;
/** Cues closer than this are read as one stretch and may be merged. */
const MERGE_GAP_SEC = 0.6;

export interface SubtitleCue {
  words: CaptionWord[];
  secondary: CaptionWord[];
  startTime: number;
  endTime: number;
}

const wordsWidth = (words: CaptionWord[]) => textWidth(joinCaptionTexts(words.map((w) => w.text)));
const startOf = (words: CaptionWord[]) => words[0].startTime;
const endOf = (words: CaptionWord[]) => Math.max(...words.map((w) => w.endTime));
const readingSec = (width: number) => Math.min(MAX_CUE_SEC, Math.max(MIN_CUE_SEC, width / READING_CPS));

function canMerge(a: CaptionWord[] | undefined, b: CaptionWord[] | undefined): boolean {
  if (!a || !b) return false;
  const speakerA = a[a.length - 1].speakerId;
  const speakerB = b[0].speakerId;
  return (
    !(speakerA && speakerB && speakerA !== speakerB) &&
    startOf(b) - endOf(a) <= MERGE_GAP_SEC &&
    endOf(b) - startOf(a) <= MAX_CUE_SEC &&
    wordsWidth([...a, ...b]) <= MAX_ROW_CHARS * MAX_ROWS
  );
}

/** Joins a card that would flash by with a neighbour of the same speaker. */
function mergeFlashes(cards: CaptionWord[][]): CaptionWord[][] {
  const out = [...cards];
  let i = 0;
  while (i < out.length) {
    const until = out[i + 1] ? startOf(out[i + 1]) : Number.POSITIVE_INFINITY;
    if (until - startOf(out[i]) >= MIN_CUE_SEC) {
      i++;
      continue;
    }
    // A finished sentence belongs with what came before it, an unfinished one with what follows.
    const endsSentence = SENTENCE_END.test(out[i][out[i].length - 1].text.trim());
    const withPrev = canMerge(out[i - 1], out[i]);
    const withNext = canMerge(out[i], out[i + 1]);
    if (withPrev && (endsSentence || !withNext)) {
      out.splice(i - 1, 2, [...out[i - 1], ...out[i]]);
      i--;
    } else if (withNext) {
      out.splice(i, 2, [...out[i], ...out[i + 1]]);
    } else {
      i++;
    }
  }
  return out;
}

/** Every secondary word goes to the one cue it is closest to, so none is repeated or lost. */
function assignSecondary(cards: CaptionWord[][], secondary: CaptionWord[]): CaptionWord[][] {
  const out: CaptionWord[][] = cards.map(() => []);
  if (cards.length === 0) return out;
  for (const w of [...secondary].sort((a, b) => a.startTime - b.startTime)) {
    const mid = (w.startTime + w.endTime) / 2;
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    cards.forEach((card, i) => {
      const distance = Math.max(startOf(card) - mid, mid - endOf(card), 0);
      if (distance < bestDistance) {
        best = i;
        bestDistance = distance;
      }
    });
    out[best].push(w);
  }
  return out;
}

export function buildSubtitleCues(
  cards: CaptionWord[][],
  secondary: CaptionWord[] = [],
  locale?: CaptionCaseLocale
): SubtitleCue[] {
  const fitting = cards
    .filter((c) => c.length > 0)
    .flatMap((c) =>
      wordsWidth(c) > MAX_ROW_CHARS * MAX_ROWS
        ? semanticLineBreak(c, { maxCharsPerLine: MAX_ROW_CHARS, maxLines: MAX_ROWS }, locale)
        : [c]
    );
  const merged = mergeFlashes(fitting);
  const below = assignSecondary(merged, secondary);
  return merged.map((words, i) => {
    const startTime = startOf(words);
    const spokenEnd = endOf(words);
    const next = merged[i + 1] ? startOf(merged[i + 1]) : Number.POSITIVE_INFINITY;
    const wanted = Math.max(spokenEnd, startTime + readingSec(Math.max(wordsWidth(words), wordsWidth(below[i]))));
    // The next cue always starts on time; a cue may only fill the silence before it.
    const endTime = next > startTime ? Math.min(wanted, next) : spokenEnd;
    return { words, secondary: below[i], startTime, endTime };
  });
}

/** Breaks a cue's text into two even rows when it is too long for one. */
export function wrapCueText(text: string, maxRowChars = MAX_ROW_CHARS): string {
  if (textWidth(text) <= maxRowChars) return text;
  const tokens = tokenizeCaptionText(text);
  let best = text;
  let bestCost = Number.POSITIVE_INFINITY;
  for (let i = 1; i < tokens.length; i++) {
    const top = joinCaptionTexts(tokens.slice(0, i));
    const bottom = joinCaptionTexts(tokens.slice(i));
    const a = textWidth(top);
    const b = textWidth(bottom);
    const overflow = Math.max(0, a - maxRowChars) + Math.max(0, b - maxRowChars);
    const atClause = CLAUSE_END.test(tokens[i - 1]) || SENTENCE_END.test(tokens[i - 1]);
    const cost = overflow * 100 + Math.abs(a - b) - (atClause ? 12 : 0) + (needsSpaceBetween(tokens[i - 1], tokens[i]) ? 0 : 2);
    if (cost < bestCost) {
      bestCost = cost;
      best = `${top}\n${bottom}`;
    }
  }
  return best;
}
