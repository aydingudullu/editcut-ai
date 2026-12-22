// Correcting one subtitle line: which words belong to it, putting new text in without
// losing the timing and look of the words that did not change, and which stretch of
// the recording to listen to again.
import type { CaptionWord, TimelineClip } from '../types/studio';
import { tokenizeCaptionText } from './captionText';
import { isDubClip } from './dubMix';
import { clipEditList, editListForAsset, type EditSegment } from './editList';
import { isProfaneWord } from './harfiyenEngine';
import type { CaptionPhraseSegment } from './localModelCatalog';
import { alignTextToTimedWords, alignTokenSequences, normalizeToken } from './wordAlignment';

const EDGE_TOLERANCE_SEC = 0.12;

/**
 * The words of the line [startTime, endTime]. A word just outside it still counts, unless
 * another line is closer: without that check, saving a line deleted the first short word
 * of the next one.
 */
export function wordsOfLine(
  words: CaptionWord[],
  startTime: number,
  endTime: number,
  lines: Array<Pick<CaptionPhraseSegment, 'startTime' | 'endTime'>>
): CaptionWord[] {
  const distance = (mid: number, a: number, b: number) => Math.max(a - mid, mid - b, 0);
  return words.filter((w) => {
    if (w.cut) return false;
    const mid = (w.startTime + w.endTime) / 2;
    const own = distance(mid, startTime, endTime);
    if (own > EDGE_TOLERANCE_SEC) return false;
    return own === 0 || !lines.some((l) => distance(mid, l.startTime, l.endTime) < own);
  });
}

/**
 * New text for one line. Words that stay keep their id, time, speaker, colour and emoji;
 * a changed word takes the time of the one it replaces. The line keeps its start and end.
 */
export function rewriteLineWords(
  old: CaptionWord[],
  newText: string,
  line: { startTime: number; endTime: number; speakerId?: string },
  customProfanity: string[]
): CaptionWord[] {
  const tokens = tokenizeCaptionText(newText);
  if (tokens.length === 0) return [];
  const before = [...old].sort((a, b) => a.startTime - b.startTime);
  const speakerId = before.find((w) => w.speakerId)?.speakerId ?? line.speakerId;
  const lineEnd = Math.max(line.endTime, line.startTime + 0.25);
  const stamp = Date.now();

  const timed =
    before.length > 0
      ? before.map((w) => ({ text: w.text, start: w.startTime, end: w.endTime }))
      : [{ text: '', start: line.startTime, end: lineEnd }];
  const times = alignTextToTimedWords(tokens, timed);
  const pairs = alignTokenSequences(
    tokens.map(normalizeToken),
    before.map((w) => normalizeToken(w.text))
  );

  return tokens.map((text, i): CaptionWord => {
    const kept = pairs[i] >= 0 ? before[pairs[i]] : undefined;
    const startTime = i === 0 ? Math.min(line.startTime, times[i].start) : times[i].start;
    const endTime = i === tokens.length - 1 ? Math.max(lineEnd, times[i].end) : times[i].end;
    const time = { startTime: Number(startTime.toFixed(3)), endTime: Number(endTime.toFixed(3)) };
    if (kept && kept.text === text) return { ...kept, ...time };
    const censored = isProfaneWord(text, customProfanity);
    if (kept) return { ...kept, ...time, text, censored };
    return {
      id: `w_ed_${stamp}_${i}_${Math.random().toString(36).slice(2, 6)}`,
      text,
      ...time,
      censored,
      ...(speakerId ? { speakerId } : {}),
    };
  });
}

/** Words heard again on a line, with the look and speaker of the words they match. */
export function mergeHeardWords(old: CaptionWord[], heard: CaptionWord[]): CaptionWord[] {
  const before = [...old].sort((a, b) => a.startTime - b.startTime);
  const speakerId = before.find((w) => w.speakerId)?.speakerId;
  const pairs = alignTokenSequences(
    heard.map((w) => normalizeToken(w.text)),
    before.map((w) => normalizeToken(w.text))
  );
  return heard.map((w, i) => {
    const kept = pairs[i] >= 0 ? before[pairs[i]] : undefined;
    if (!kept) return speakerId ? { ...w, speakerId } : w;
    return { ...kept, text: w.text, startTime: w.startTime, endTime: w.endTime, timing: w.timing, censored: w.censored };
  });
}

/** Puts the corrected words of one line into the track. */
export function replaceLine(track: CaptionWord[], old: CaptionWord[], next: CaptionWord[]): CaptionWord[] {
  const gone = new Set(old);
  return [...track.filter((w) => !gone.has(w)), ...next].sort((a, b) => a.startTime - b.startTime);
}

/**
 * The recording behind a subtitle line, never a generated dub: the file the subtitle was
 * made from when it plays there, else the video, else any other sound.
 */
export function speechPiecesForLine(
  clips: TimelineClip[],
  startTime: number,
  endTime: number,
  opts: { preferredAssetId?: string; hasFile: (assetId: string) => boolean }
): { assetId: string; pieces: EditSegment[] } | null {
  const playing = clips.filter(
    (c) =>
      (c.type === 'video' || c.type === 'audio') &&
      !isDubClip(c) &&
      opts.hasFile(c.assetId) &&
      c.startTime < endTime &&
      c.startTime + c.duration > startTime
  );
  const rank = (c: TimelineClip) => (c.assetId === opts.preferredAssetId ? 0 : c.type === 'video' ? 1 : 2);
  for (const c of [...playing].sort((a, b) => rank(a) - rank(b))) {
    const pieces = clipEditList(editListForAsset(clips, c.assetId), startTime, endTime);
    if (pieces.length > 0) return { assetId: c.assetId, pieces };
  }
  return null;
}

/** Timeline time of a moment in the pieces' audio joined end to end. */
export function joinedAudioToTimeline(sec: number, pieces: EditSegment[]): number {
  let left = Math.max(0, sec);
  for (const p of pieces) {
    const length = p.sourceEnd - p.sourceStart;
    if (left <= length) return p.timelineStart + left / p.speed;
    left -= length;
  }
  return pieces.length > 0 ? pieces[pieces.length - 1].timelineEnd : 0;
}
