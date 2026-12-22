// The sentences of a transcript that get translated, and putting a translation back on the
// timeline. Whole sentences are translated, never fixed runs of words: half a sentence has
// no verb in Turkish, so its translation could only be a guess.
import type { CaptionWord } from '../types/studio';
import { CLAUSE_END, joinCaptionTexts, SENTENCE_END, textWidth, tokenizeCaptionText } from './captionText';
import { isProfaneWord } from './harfiyenEngine';

export interface TranslationSentence {
  text: string;
  startTime: number;
  endTime: number;
  speakerId?: string;
  /** Stretches where the sentence is spoken; pauses between them stay silent. */
  spoken: Array<{ start: number; end: number }>;
}

/** A silence this long ends a sentence even without punctuation. */
const SENTENCE_PAUSE_SEC = 1.2;
const MAX_SENTENCE_WORDS = 32;
const MAX_SENTENCE_SEC = 14;

const liveWords = (words: CaptionWord[]) =>
  words.filter((w) => !w.cut && w.text.trim()).sort((a, b) => a.startTime - b.startTime);

function toSentence(words: CaptionWord[]): TranslationSentence {
  const spoken: TranslationSentence['spoken'] = [];
  for (const w of words) {
    const last = spoken[spoken.length - 1];
    if (last && w.startTime - last.end <= 0.4) last.end = Math.max(last.end, w.endTime);
    else spoken.push({ start: w.startTime, end: w.endTime });
  }
  const speakerId = words.find((w) => w.speakerId)?.speakerId;
  return {
    text: joinCaptionTexts(words.map((w) => w.text)),
    startTime: words[0].startTime,
    endTime: Math.max(...words.map((w) => w.endTime)),
    ...(speakerId ? { speakerId } : {}),
    spoken,
  };
}

/** Splits an overlong run at its best comma or pause, away from the ends. */
function splitLongRun(words: CaptionWord[]): CaptionWord[][] {
  const seconds = words[words.length - 1].endTime - words[0].startTime;
  if (words.length <= MAX_SENTENCE_WORDS && (seconds <= MAX_SENTENCE_SEC || words.length < 8)) return [words];
  let best = Math.floor(words.length / 2) - 1;
  let bestScore = Number.NEGATIVE_INFINITY;
  const edge = Math.max(2, Math.floor(words.length * 0.2));
  for (let i = edge - 1; i < words.length - edge; i++) {
    const gap = Math.max(0, words[i + 1].startTime - words[i].endTime);
    const offCentre = Math.abs((i + 1) / words.length - 0.5);
    const score = (CLAUSE_END.test(words[i].text.trim()) ? 1.5 : 0) + Math.min(2, gap * 4) - offCentre * 2;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return [...splitLongRun(words.slice(0, best + 1)), ...splitLongRun(words.slice(best + 1))];
}

/** Whole sentences to translate: cut words are left out and speakers are never mixed. */
export function groupCaptionWordsIntoSentences(words: CaptionWord[]): TranslationSentence[] {
  const runs: CaptionWord[][] = [];
  let run: CaptionWord[] = [];
  for (const w of liveWords(words)) {
    const prev = run[run.length - 1];
    if (
      prev &&
      (SENTENCE_END.test(prev.text.trim()) ||
        w.startTime - prev.endTime > SENTENCE_PAUSE_SEC ||
        Boolean(prev.speakerId && w.speakerId && prev.speakerId !== w.speakerId))
    ) {
      runs.push(run);
      run = [];
    }
    run.push(w);
  }
  if (run.length > 0) runs.push(run);
  return runs.flatMap(splitLongRun).map(toSentence);
}

/** Translated words over the time the sentence is spoken, by length, keeping its pauses. */
export function spreadTranslationOverSentences(
  sentences: TranslationSentence[],
  texts: string[],
  customProfanity: string[]
): CaptionWord[] {
  const stamp = Date.now();
  return sentences.flatMap((s, si) => {
    const tokens = tokenizeCaptionText(texts[si] ?? '');
    if (tokens.length === 0) return [];
    const spoken = s.spoken.length > 0 ? s.spoken : [{ start: s.startTime, end: s.endTime }];
    const total = Math.max(0.25, spoken.reduce((n, p) => n + (p.end - p.start), 0));
    // A moment of the spoken time on the timeline. A word never starts at the end of a stretch.
    const at = (sec: number, isStart: boolean) => {
      let left = sec;
      for (let i = 0; i < spoken.length; i++) {
        const len = spoken[i].end - spoken[i].start;
        const last = i === spoken.length - 1;
        if (last || (isStart ? left < len - 0.02 : left <= len + 0.02)) return spoken[i].start + left;
        left = Math.max(0, left - len);
      }
      return s.endTime;
    };
    const weights = tokens.map((t) => Math.max(2, textWidth(t)));
    const sum = weights.reduce((a, b) => a + b, 0);
    let cursor = 0;
    return tokens.map((text, ti): CaptionWord => {
      const start = at(cursor, true);
      cursor += (weights[ti] / sum) * total;
      const end = Math.max(at(cursor, false), start + 0.06);
      return {
        id: `w_tr_${stamp}_${si}_${ti}`,
        text,
        startTime: Number(start.toFixed(3)),
        endTime: Number(end.toFixed(3)),
        censored: isProfaneWord(text, customProfanity),
        ...(s.speakerId ? { speakerId: s.speakerId } : {}),
      };
    });
  });
}
