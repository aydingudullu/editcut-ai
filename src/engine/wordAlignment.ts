/**
 * Word timing from audio, not from a language model.
 *
 * A transcript can come from a source that has good text but no trustworthy timing
 * (Gemini, or a Whisper model without word timestamps). A second, small Whisper model
 * with word-level timestamps (cross-attention DTW, the "_timestamped" ONNX exports)
 * listens to the same audio; this module aligns the good text onto those timed words
 * and moves their times across. Words that the timing model heard differently get
 * times interpolated inside the gap between their matched neighbours.
 */

export interface TimedToken {
  text: string;
  start: number;
  end: number;
}

export type WordTimingSource = 'asr' | 'aligned' | 'interpolated' | 'estimated';

export interface AlignedToken {
  text: string;
  start: number;
  end: number;
  timing: WordTimingSource;
}

/** Lower-cases (Turkish-aware), strips accents and punctuation: "İşte," -> "iste". */
export function normalizeToken(token: string): string {
  return token
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** 1 for identical normalised words, 0 for unrelated ones. */
export function tokenSimilarity(a: string, b: string): number {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  if (a === b) return 1;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

const MATCH_MIN_SIMILARITY = 0.55;
const GAP_PENALTY = -0.45;

/**
 * Global alignment (Needleman-Wunsch) of two token lists inside a diagonal band.
 * Returns, for every token of `a`, the index in `b` it is paired with, or -1.
 */
export function alignTokenSequences(a: string[], b: string[], band?: number): Int32Array {
  const n = a.length;
  const m = b.length;
  const pairs = new Int32Array(n).fill(-1);
  if (n === 0 || m === 0) return pairs;

  const width = Math.max(48, band ?? Math.ceil(Math.abs(n - m) + 0.15 * Math.max(n, m)));
  const centre = (i: number) => Math.round((i * m) / n);
  const lo = (i: number) => Math.max(0, centre(i) - width);
  const hi = (i: number) => Math.min(m, centre(i) + width);

  // score[i][j] stored per row as a window [lo(i), hi(i)]; out-of-band cells are -Infinity.
  const rowLo = new Int32Array(n + 1);
  const rowHi = new Int32Array(n + 1);
  const scores: Float64Array[] = [];
  const moves: Uint8Array[] = []; // 0 = diag, 1 = up (skip a), 2 = left (skip b)
  for (let i = 0; i <= n; i += 1) {
    rowLo[i] = lo(i);
    rowHi[i] = hi(i);
    scores.push(new Float64Array(rowHi[i] - rowLo[i] + 1).fill(-Infinity));
    moves.push(new Uint8Array(rowHi[i] - rowLo[i] + 1));
  }
  const get = (i: number, j: number) =>
    j < rowLo[i] || j > rowHi[i] ? -Infinity : scores[i][j - rowLo[i]];

  for (let j = rowLo[0]; j <= rowHi[0]; j += 1) {
    scores[0][j - rowLo[0]] = j * GAP_PENALTY;
    moves[0][j - rowLo[0]] = 2;
  }
  for (let i = 1; i <= n; i += 1) {
    for (let j = rowLo[i]; j <= rowHi[i]; j += 1) {
      let best = get(i - 1, j) + GAP_PENALTY;
      let move = 1;
      if (j > 0) {
        const sim = tokenSimilarity(a[i - 1], b[j - 1]);
        const diag = get(i - 1, j - 1) + (sim >= MATCH_MIN_SIMILARITY ? sim : sim - 1);
        if (diag > best) {
          best = diag;
          move = 0;
        }
        const left = get(i, j - 1) + GAP_PENALTY;
        if (left > best) {
          best = left;
          move = 2;
        }
      }
      scores[i][j - rowLo[i]] = best;
      moves[i][j - rowLo[i]] = move;
    }
  }

  let i = n;
  let j = Math.min(m, rowHi[n]);
  while (i > 0 && j >= 0) {
    if (j < rowLo[i] || j > rowHi[i]) {
      // Fell outside the band (only possible with a tiny band): skip `a` tokens.
      i -= 1;
      continue;
    }
    const move = moves[i][j - rowLo[i]];
    if (move === 0 && j > 0) {
      if (tokenSimilarity(a[i - 1], b[j - 1]) >= MATCH_MIN_SIMILARITY) pairs[i - 1] = j - 1;
      i -= 1;
      j -= 1;
    } else if (move === 2 && j > 0) {
      j -= 1;
    } else {
      i -= 1;
    }
  }
  return pairs;
}

function letterWeight(token: string): number {
  return Math.max(1, normalizeToken(token).length);
}

/**
 * Gives every token of `tokens` (the text to keep) a start and end time taken from
 * `timed` (words with real timestamps from an ASR model heard on the same audio).
 */
export function alignTextToTimedWords(tokens: string[], timed: TimedToken[]): AlignedToken[] {
  const n = tokens.length;
  if (n === 0) return [];
  const sortedTimed = timed
    .filter((t) => Number.isFinite(t.start) && Number.isFinite(t.end))
    .map((t) => ({ ...t, end: Math.max(t.end, t.start) }))
    .sort((x, y) => x.start - y.start);
  if (sortedTimed.length === 0) {
    throw new Error('alignTextToTimedWords: no timed words to align against');
  }

  const normA = tokens.map(normalizeToken);
  const normB = sortedTimed.map((t) => normalizeToken(t.text));
  const pairs = alignTokenSequences(normA, normB);

  const out: AlignedToken[] = tokens.map((text) => ({ text, start: NaN, end: NaN, timing: 'interpolated' }));
  for (let i = 0; i < n; i += 1) {
    const j = pairs[i];
    if (j >= 0) {
      out[i].start = sortedTimed[j].start;
      out[i].end = sortedTimed[j].end;
      out[i].timing = 'aligned';
    }
  }

  // Split / merged words: "hoş geldiniz" heard as "hoşgeldiniz", or the other way round.
  const usedTimed = new Set<number>();
  for (let k = 0; k < n; k += 1) if (pairs[k] >= 0) usedTimed.add(pairs[k]);
  for (let k = 0; k < n; k += 1) {
    const j = pairs[k];
    if (j < 0) continue;
    const base = tokenSimilarity(normA[k], normB[j]);
    if (base >= 1) continue;
    // Several text words in one timed word.
    let groupStart = k;
    let groupEnd = k + 1;
    let best = base;
    for (;;) {
      let improved = false;
      if (groupStart > 0 && pairs[groupStart - 1] < 0) {
        const sim = tokenSimilarity(normA.slice(groupStart - 1, groupEnd).join(''), normB[j]);
        if (sim > best + 0.02) {
          best = sim;
          groupStart -= 1;
          improved = true;
        }
      }
      if (groupEnd < n && pairs[groupEnd] < 0) {
        const sim = tokenSimilarity(normA.slice(groupStart, groupEnd + 1).join(''), normB[j]);
        if (sim > best + 0.02) {
          best = sim;
          groupEnd += 1;
          improved = true;
        }
      }
      if (!improved) break;
    }
    if (groupEnd - groupStart > 1) {
      const span = sortedTimed[j];
      const weights = [];
      for (let g = groupStart; g < groupEnd; g += 1) weights.push(letterWeight(tokens[g]));
      const total = weights.reduce((sum, w) => sum + w, 0);
      let acc = 0;
      for (let g = groupStart; g < groupEnd; g += 1) {
        out[g].start = span.start + ((span.end - span.start) * acc) / total;
        acc += weights[g - groupStart];
        out[g].end = span.start + ((span.end - span.start) * acc) / total;
        out[g].timing = 'aligned';
        pairs[g] = j;
      }
      continue;
    }
    // One text word heard as several timed words.
    let lo = j;
    let hi = j;
    best = base;
    for (;;) {
      let improved = false;
      if (lo > 0 && !usedTimed.has(lo - 1)) {
        const sim = tokenSimilarity(normB.slice(lo - 1, hi + 1).join(''), normA[k]);
        if (sim > best + 0.02) {
          best = sim;
          lo -= 1;
          improved = true;
        }
      }
      if (hi + 1 < normB.length && !usedTimed.has(hi + 1)) {
        const sim = tokenSimilarity(normB.slice(lo, hi + 2).join(''), normA[k]);
        if (sim > best + 0.02) {
          best = sim;
          hi += 1;
          improved = true;
        }
      }
      if (!improved) break;
    }
    if (hi > lo) {
      for (let t = lo; t <= hi; t += 1) usedTimed.add(t);
      out[k].start = sortedTimed[lo].start;
      out[k].end = sortedTimed[hi].end;
    }
  }

  // Fill each run of unmatched tokens between two anchors.
  const firstTime = sortedTimed[0].start;
  const lastTime = sortedTimed[sortedTimed.length - 1].end;
  let i = 0;
  while (i < n) {
    if (out[i].timing === 'aligned') {
      i += 1;
      continue;
    }
    const runStart = i;
    while (i < n && out[i].timing !== 'aligned') i += 1;
    const runEnd = i; // exclusive
    const prevIdx = runStart - 1;
    const nextIdx = runEnd < n ? runEnd : -1;
    const prevJ = prevIdx >= 0 ? pairs[prevIdx] : -1;
    const nextJ = nextIdx >= 0 ? pairs[nextIdx] : sortedTimed.length;

    // Timed words heard in the same gap mark where the unmatched speech actually is.
    const gapTimed = sortedTimed.slice(prevJ + 1, nextJ);
    let spanStart: number;
    let spanEnd: number;
    if (gapTimed.length > 0) {
      spanStart = gapTimed[0].start;
      spanEnd = gapTimed[gapTimed.length - 1].end;
    } else {
      spanStart = prevIdx >= 0 ? out[prevIdx].end : firstTime;
      spanEnd = nextIdx >= 0 ? out[nextIdx].start : lastTime;
    }
    if (prevIdx >= 0) spanStart = Math.max(spanStart, out[prevIdx].end);
    if (nextIdx >= 0) spanEnd = Math.min(spanEnd, out[nextIdx].start);
    if (!(spanEnd > spanStart)) {
      // No room between neighbours: share time with the previous word.
      const anchorEnd = prevIdx >= 0 ? out[prevIdx].end : spanStart;
      const anchorStart = prevIdx >= 0 ? out[prevIdx].start : spanStart;
      spanStart = Math.max(anchorStart, (anchorStart + anchorEnd) / 2);
      spanEnd = Math.max(spanStart + 0.05, anchorEnd);
      if (prevIdx >= 0) out[prevIdx].end = spanStart;
    }

    const weights = [];
    for (let k = runStart; k < runEnd; k += 1) weights.push(letterWeight(tokens[k]));
    const total = weights.reduce((s, w) => s + w, 0);
    let acc = 0;
    for (let k = runStart; k < runEnd; k += 1) {
      const w = weights[k - runStart];
      out[k].start = spanStart + ((spanEnd - spanStart) * acc) / total;
      acc += w;
      out[k].end = spanStart + ((spanEnd - spanStart) * acc) / total;
    }
  }

  // Monotonic, non-overlapping, with a minimum visible length.
  for (let k = 0; k < n; k += 1) {
    if (k > 0 && out[k].start < out[k - 1].end) out[k].start = out[k - 1].end;
    if (out[k].end < out[k].start + 0.04) out[k].end = out[k].start + 0.04;
  }
  for (let k = 0; k < n - 1; k += 1) {
    if (out[k].end > out[k + 1].start && out[k + 1].start > out[k].start) out[k].end = out[k + 1].start;
  }
  return out;
}

/** Share of tokens that found a partner in the timed words (0..1). */
export function alignmentCoverage(aligned: AlignedToken[]): number {
  if (aligned.length === 0) return 0;
  return aligned.filter((t) => t.timing === 'aligned').length / aligned.length;
}

/** Splits transcript text into the words captions will show (keeps punctuation on the word). */
export function tokenizeTranscript(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && /[\p{L}\p{N}]/u.test(t));
}
