import type { CameraTrackKeyframe, CaptionWord } from '../types/studio';

/**
 * Best-Take Selector (Smith-Waterman fuzzy alignment + stumble/pause + face stability scoring).
 *
 * Adapted from ghost-editor `takes.py`:
 * Identifies repeated attempts / false starts of the same spoken sentence—even when
 * the speaker adds a stumble word, changes a Turkish/English suffix, or pauses—and keeps
 * the cleanest take while flagging superseded attempts for non-destructive removal.
 *
 * Supports two modes:
 *   1. Script-guided mode: aligns each script sentence against the full transcript.
 *   2. Script-free talking-head mode: clusters nearby phrases with high fuzzy token overlap
 *      and scores every attempt to pick the cleanest delivery.
 */

export interface TakeAttempt {
  wordIds: string[];
  startTime: number;
  endTime: number;
  text: string;
  coverage: number;
  maxInternalGapSec: number;
  stumblePenalty: number;
  faceStabilityScore: number;
  totalScore: number;
  selected: boolean;
}

export interface TakeGroup {
  groupIndex: number;
  referenceText: string;
  attempts: TakeAttempt[];
  bestAttemptIndex: number;
}

export interface BestTakeResult {
  updatedWords: CaptionWord[];
  groups: TakeGroup[];
  cutWordIds: string[];
  retakeGroupsFound: number;
  cutWordCount: number;
}

export interface BestTakeOptions {
  /** Optional written script; when omitted, script-free phrase clustering is used. */
  scriptText?: string;
  /** Optional face-tracking keyframes to prefer takes where the speaker looks steady. */
  focalTrack?: CameraTrackKeyframe[];
  /** Maximum seconds between two attempts of the same line in script-free mode (default 14s). */
  maxAttemptWindowSec?: number;
}

const TURKISH_LOWER_MAP: Record<string, string> = {
  İ: 'i',
  I: 'ı',
  Ş: 'ş',
  Ğ: 'ğ',
  Ü: 'ü',
  Ö: 'ö',
  Ç: 'ç',
};

export function normalizeTakeToken(raw: string): string {
  const lowered = raw
    .replace(/[İIŞĞÜÖÇ]/g, (ch) => TURKISH_LOWER_MAP[ch] ?? ch.toLowerCase())
    .toLowerCase();
  return lowered.replace(/[^\p{L}\p{N}-]+/gu, '').replace(/^-+|-+$/g, '');
}

/** Inflection-tolerant fuzzy word similarity (exact = 1.0, 4-char stem = 0.8, Dice >= 0.72). */
export function takeWordSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1.0;
  if (a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4)) {
    return 0.82;
  }
  if (a.length < 3 || b.length < 3) return 0;
  const bigrams = (s: string): Map<string, number> => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2);
      m.set(bg, (m.get(bg) ?? 0) + 1);
    }
    return m;
  };
  const ba = bigrams(a);
  const bb = bigrams(b);
  let overlap = 0;
  for (const [bg, countA] of ba) {
    overlap += Math.min(countA, bb.get(bg) ?? 0);
  }
  const dice = (2 * overlap) / (a.length - 1 + (b.length - 1));
  return dice >= 0.72 ? dice : 0;
}

export interface SwAlignmentResult {
  score: number;
  matchedUnitCount: number;
  matchedSpokenIndices: number[];
  startSpokenIdx: number;
  endSpokenIdx: number;
}

/** Smith-Waterman local alignment on normalized tokens (adapted from ghost-editor takes.py). */
export function smithWatermanAlign(
  unitTokens: string[],
  spokenTokens: string[],
  masked: boolean[] = []
): SwAlignmentResult {
  const n = unitTokens.length;
  const m = spokenTokens.length;
  if (n === 0 || m === 0) {
    return { score: 0, matchedUnitCount: 0, matchedSpokenIndices: [], startSpokenIdx: 0, endSpokenIdx: 0 };
  }

  const H = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  const T = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  const S = Array.from({ length: n }, (_, i) =>
    Float32Array.from({ length: m }, (_, j) =>
      masked[j] ? 0 : takeWordSimilarity(unitTokens[i], spokenTokens[j])
    )
  );

  let bestScore = 0;
  let bestI = 0;
  let bestJ = 0;

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sim = S[i - 1][j - 1];
      const diag = H[i - 1][j - 1] + (sim > 0 ? 2.0 * sim : -1.0);
      const up = H[i - 1][j] - 0.8; // script word missing
      const left = H[i][j - 1] - 0.6; // extra spoken word (stumble/filler)
      let best = 0;
      let dir = 0;
      if (diag > best) {
        best = diag;
        dir = 1;
      }
      if (up > best) {
        best = up;
        dir = 2;
      }
      if (left > best) {
        best = left;
        dir = 3;
      }
      H[i][j] = best;
      T[i][j] = dir;
      if (best > bestScore) {
        bestScore = best;
        bestI = i;
        bestJ = j;
      }
    }
  }

  let i = bestI;
  let j = bestJ;
  const matchedSpoken: number[] = [];
  let matchedUnits = 0;
  let minJ = m;
  let maxJ = -1;

  while (i > 0 && j > 0 && T[i][j] !== 0) {
    const dir = T[i][j];
    if (dir === 1) {
      if (S[i - 1][j - 1] > 0) {
        matchedUnits++;
        matchedSpoken.push(j - 1);
      }
      minJ = Math.min(minJ, j - 1);
      maxJ = Math.max(maxJ, j - 1);
      i--;
      j--;
    } else if (dir === 2) {
      i--;
    } else {
      minJ = Math.min(minJ, j - 1);
      maxJ = Math.max(maxJ, j - 1);
      j--;
    }
  }

  return {
    score: bestScore,
    matchedUnitCount: matchedUnits,
    matchedSpokenIndices: matchedSpoken.reverse(),
    startSpokenIdx: maxJ >= 0 ? minJ : 0,
    endSpokenIdx: maxJ >= 0 ? maxJ : 0,
  };
}

function scoreFaceStability(
  focalTrack: CameraTrackKeyframe[] | undefined,
  startTime: number,
  endTime: number
): number {
  if (!focalTrack || focalTrack.length === 0) return 0.5;
  const slice = focalTrack.filter((k) => k.time >= startTime - 0.15 && k.time <= endTime + 0.15);
  if (slice.length < 2) return 0.5;
  let jitter = 0;
  let missingCount = 0;
  for (let i = 1; i < slice.length; i++) {
    jitter += Math.hypot(slice[i].focalX - slice[i - 1].focalX, slice[i].focalY - slice[i - 1].focalY);
    if (slice[i].faces.length === 0) missingCount++;
  }
  const avgJitter = jitter / (slice.length - 1);
  const missingRatio = missingCount / slice.length;
  return Math.max(0, Math.min(1, 1 - avgJitter * 4 - missingRatio * 0.6));
}

function buildAttempt(
  words: CaptionWord[],
  coverage: number,
  focalTrack?: CameraTrackKeyframe[],
  laterOrderBonus = 0
): TakeAttempt {
  let maxGap = 0;
  for (let i = 1; i < words.length; i++) {
    const gap = Math.max(0, words[i].startTime - words[i - 1].endTime);
    if (gap > maxGap) maxGap = gap;
  }
  const stumblePenalty = Math.min(0.45, Math.max(0, maxGap - 0.35) * 0.45);
  const faceStabilityScore = scoreFaceStability(
    focalTrack,
    words[0].startTime,
    words[words.length - 1].endTime
  );
  // Completeness (coverage) + natural length + fluidity + visual stability + slight later-take preference
  const lengthFactor = Math.min(1, words.length / 6) * 0.18;
  const totalScore =
    coverage * 0.52 +
    lengthFactor +
    (1 - stumblePenalty) * 0.16 +
    faceStabilityScore * 0.08 +
    laterOrderBonus * 0.06;

  return {
    wordIds: words.map((w) => w.id),
    startTime: words[0].startTime,
    endTime: words[words.length - 1].endTime,
    text: words.map((w) => w.text.trim()).join(' '),
    coverage: Number(coverage.toFixed(2)),
    maxInternalGapSec: Number(maxGap.toFixed(2)),
    stumblePenalty: Number(stumblePenalty.toFixed(2)),
    faceStabilityScore: Number(faceStabilityScore.toFixed(2)),
    totalScore: Number(totalScore.toFixed(3)),
    selected: false,
  };
}

function splitScriptSentences(scriptText: string): string[] {
  return scriptText
    .split(/\n+/)
    .flatMap((line) => line.replace(/^\d+\.\s*/, '').split(/(?<=[.!?…])\s+/))
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).map(normalizeTakeToken).filter(Boolean).length >= 3);
}

function groupIntoPhrases(words: CaptionWord[]): CaptionWord[][] {
  const phrases: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (
      cur.length > 0 &&
      (w.startTime - prev.endTime > 0.45 || /[.!?…]$/.test(prev.text.trim()))
    ) {
      phrases.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length > 0) phrases.push(cur);
  return phrases;
}

/**
 * Select the best take for every repeated sentence in a transcript and mark
 * superseded retakes as `cut: true` (non-destructive).
 */
export function selectBestTakes(
  words: CaptionWord[],
  opts: BestTakeOptions = {}
): BestTakeResult {
  const active = words
    .filter((w) => !w.cut && w.text.trim().length > 0)
    .sort((a, b) => a.startTime - b.startTime);

  const cutSet = new Set<string>();
  const groups: TakeGroup[] = [];

  if (opts.scriptText && opts.scriptText.trim().length > 0) {
    // Mode 1: Script-guided Smith-Waterman multi-attempt extraction
    const spokenTokens = active.map((w) => normalizeTakeToken(w.text));
    const units = splitScriptSentences(opts.scriptText);
    units.forEach((sentence, uIdx) => {
      const unitTokens = sentence.split(/\s+/).map(normalizeTakeToken).filter(Boolean);
      const mask = new Array<boolean>(spokenTokens.length).fill(false);
      const rawAttempts: Array<{ slice: CaptionWord[]; cov: number }> = [];

      while (true) {
        const res = smithWatermanAlign(unitTokens, spokenTokens, mask);
        const minScore = Math.max(2.6, 0.85 * unitTokens.length);
        const minMatched = Math.max(2, Math.ceil(0.35 * unitTokens.length));
        if (res.score < minScore || res.matchedUnitCount < minMatched) break;
        for (let j = res.startSpokenIdx; j <= res.endSpokenIdx; j++) mask[j] = true;
        rawAttempts.push({
          slice: active.slice(res.startSpokenIdx, res.endSpokenIdx + 1),
          cov: res.matchedUnitCount / unitTokens.length,
        });
      }

      if (rawAttempts.length >= 2) {
        rawAttempts.sort((a, b) => a.slice[0].startTime - b.slice[0].startTime);
        const attempts = rawAttempts.map((a, idx) =>
          buildAttempt(
            a.slice,
            a.cov,
            opts.focalTrack,
            idx / Math.max(1, rawAttempts.length - 1)
          )
        );
        let bestIdx = 0;
        for (let i = 1; i < attempts.length; i++) {
          if (attempts[i].totalScore > attempts[bestIdx].totalScore) bestIdx = i;
        }
        attempts[bestIdx].selected = true;
        attempts.forEach((att, idx) => {
          if (idx !== bestIdx) att.wordIds.forEach((id) => cutSet.add(id));
        });
        groups.push({
          groupIndex: uIdx,
          referenceText: sentence,
          attempts,
          bestAttemptIndex: bestIdx,
        });
      }
    });
  } else {
    // Mode 2: Script-free talking-head phrase clustering with fuzzy Smith-Waterman matching
    const maxWindow = opts.maxAttemptWindowSec ?? 14.0;
    const phrases = groupIntoPhrases(active);
    const phraseTokens = phrases.map((p) => p.map((w) => normalizeTakeToken(w.text)).filter(Boolean));
    const visited = new Array<boolean>(phrases.length).fill(false);

    for (let i = 0; i < phrases.length; i++) {
      if (visited[i] || phraseTokens[i].length < 2) continue;
      const clusterIndices = [i];
      let lastEnd = phrases[i][phrases[i].length - 1].endTime;

      for (let j = i + 1; j < phrases.length; j++) {
        if (visited[j] || phraseTokens[j].length < 2) continue;
        const gap = phrases[j][0].startTime - lastEnd;
        if (gap > maxWindow) break;

        // Compare opening stem overlap OR Smith-Waterman fuzzy similarity against cluster anchor
        const anchor = phraseTokens[clusterIndices[clusterIndices.length - 1]];
        const cand = phraseTokens[j];
        const openerSim =
          (takeWordSimilarity(anchor[0], cand[0]) + takeWordSimilarity(anchor[1], cand[1])) / 2;
        const shorter = anchor.length <= cand.length ? anchor : cand;
        const longer = anchor.length <= cand.length ? cand : anchor;
        const sw = smithWatermanAlign(shorter, longer, new Array(longer.length).fill(false));
        const swCov = sw.matchedUnitCount / Math.max(1, shorter.length);

        const isFalseStartRepeat = openerSim >= 0.8 && shorter.length >= 2;
        const isFuzzyRetake = swCov >= 0.62 && sw.matchedUnitCount >= 2;
        if (isFalseStartRepeat || isFuzzyRetake) {
          clusterIndices.push(j);
          visited[j] = true;
          lastEnd = phrases[j][phrases[j].length - 1].endTime;
        }
      }

      if (clusterIndices.length >= 2) {
        visited[i] = true;
        const maxLen = Math.max(...clusterIndices.map((idx) => phraseTokens[idx].length));
        const attempts = clusterIndices.map((pIdx, orderIdx) =>
          buildAttempt(
            phrases[pIdx],
            phraseTokens[pIdx].length / Math.max(1, maxLen),
            opts.focalTrack,
            orderIdx / Math.max(1, clusterIndices.length - 1)
          )
        );
        let bestIdx = 0;
        for (let k = 1; k < attempts.length; k++) {
          if (attempts[k].totalScore > attempts[bestIdx].totalScore) bestIdx = k;
        }
        attempts[bestIdx].selected = true;
        attempts.forEach((att, k) => {
          if (k !== bestIdx) att.wordIds.forEach((id) => cutSet.add(id));
        });
        groups.push({
          groupIndex: groups.length,
          referenceText: attempts[bestIdx].text,
          attempts,
          bestAttemptIndex: bestIdx,
        });
      }
    }
  }

  const cutWordIds = Array.from(cutSet);
  const updatedWords = words.map((w) => (cutSet.has(w.id) ? { ...w, cut: true } : w));
  return {
    updatedWords,
    groups,
    cutWordIds,
    retakeGroupsFound: groups.length,
    cutWordCount: cutWordIds.length,
  };
}
