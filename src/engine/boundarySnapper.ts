import type { CaptionWord } from '../types/studio';
import type { EnergyEnvelope } from './speechEnergy';

/**
 * Audio-aware & sentence-aware clip boundary snapper.
 *
 * Adapted from claude-shorts `snap_boundaries.py`:
 * Adjusts AI-proposed clip start/end times so clips NEVER cut mid-word or mid-sentence:
 *   1. Snaps start to nearest sentence start (within search window), else nearest word start.
 *   2. Extends end to the next complete sentence boundary (. ? ! …) within +3.0s + 300ms tail.
 *   3. When an audio EnergyEnvelope is provided, snaps start/end to the nearest silence midpoint.
 *   4. Clamps safely to media duration and min/max duration bounds.
 */

export interface BoundarySnapInput {
  startTime: number;
  endTime: number;
  words: CaptionWord[];
  totalDuration: number;
  energy?: EnergyEnvelope | null;
  startWindowSec?: number;
  endExtendWindowSec?: number;
  endPadSec?: number;
  minDurationSec?: number;
  maxDurationSec?: number;
}

export interface BoundarySnapResult {
  startTime: number;
  endTime: number;
  snappedToSentenceStart: boolean;
  snappedToSentenceEnd: boolean;
  snappedToSilence: boolean;
  transcriptExcerpt: string;
}

const SENTENCE_END_RE = /[.!?…]["'”’)\]]*$/;

function endsSentence(wordText: string): boolean {
  return SENTENCE_END_RE.test(wordText.trim());
}

/** Detect contiguous low-energy silence regions from a timeline EnergyEnvelope. */
export function detectSilenceRegionsFromEnvelope(
  env: EnergyEnvelope,
  minSilenceSec = 0.28,
  thresholdOffsetDb = 0.25
): Array<{ start: number; end: number; midpoint: number }> {
  if (!env || env.db.length < 4) return [];
  const sortedDb = Array.from(env.db).sort((a, b) => a - b);
  const noiseFloor = sortedDb[Math.floor(sortedDb.length * 0.12)] ?? -60;
  const speechLevel = sortedDb[Math.floor(sortedDb.length * 0.72)] ?? -20;
  if (speechLevel - noiseFloor < 7) return [];

  const silenceThresh = noiseFloor + (speechLevel - noiseFloor) * thresholdOffsetDb;
  const regions: Array<{ start: number; end: number; midpoint: number }> = [];
  let runStart: number | null = null;

  for (let i = 0; i < env.db.length; i++) {
    const t = env.start + i * env.hop;
    const isSilent = env.db[i] <= silenceThresh;
    if (isSilent && runStart === null) {
      runStart = t;
    } else if (!isSilent && runStart !== null) {
      const dur = t - runStart;
      if (dur >= minSilenceSec) {
        regions.push({ start: runStart, end: t, midpoint: (runStart + t) / 2 });
      }
      runStart = null;
    }
  }
  if (runStart !== null) {
    const end = env.start + env.db.length * env.hop;
    if (end - runStart >= minSilenceSec) {
      regions.push({ start: runStart, end, midpoint: (runStart + end) / 2 });
    }
  }
  return regions;
}

function findNearestSilenceMidpoint(
  silences: Array<{ start: number; end: number; midpoint: number }>,
  targetTime: number,
  windowSec: number,
  direction: 'before' | 'after'
): number | null {
  let best: number | null = null;
  let bestDist = Infinity;
  for (const s of silences) {
    const d = Math.abs(s.midpoint - targetTime);
    if (d > windowSec) continue;
    if (direction === 'before' && s.midpoint > targetTime + 0.08) continue;
    if (direction === 'after' && s.midpoint < targetTime - 0.35) continue;
    if (d < bestDist) {
      bestDist = d;
      best = s.midpoint;
    }
  }
  return best;
}

export function snapClipBoundaries(input: BoundarySnapInput): BoundarySnapResult {
  const {
    startTime: rawStart,
    endTime: rawEnd,
    totalDuration,
    energy = null,
    startWindowSec = 2.0,
    endExtendWindowSec = 3.2,
    endPadSec = 0.3,
    minDurationSec = 5.0,
    maxDurationSec = 75.0,
  } = input;

  const active = input.words
    .filter((w) => !w.cut && w.text.trim().length > 0 && w.endTime > w.startTime)
    .sort((a, b) => a.startTime - b.startTime);

  let newStart = Math.max(0, Math.min(totalDuration, rawStart));
  let newEnd = Math.max(newStart, Math.min(totalDuration, rawEnd));
  let snappedToSentenceStart = false;
  let snappedToSentenceEnd = false;
  let snappedToSilence = false;

  if (active.length > 0) {
    // 1. Snap Start to nearest sentence start within startWindowSec, else nearest word start
    const startCandidates: Array<{ idx: number; w: CaptionWord; isSentence: boolean; dist: number }> = [];
    for (let i = 0; i < active.length; i++) {
      const w = active[i];
      const dist = Math.abs(w.startTime - rawStart);
      if (dist > startWindowSec) continue;
      const isSentence =
        i === 0 ||
        endsSentence(active[i - 1].text) ||
        w.startTime - active[i - 1].endTime > 0.42 ||
        Boolean(w.speakerId && active[i - 1].speakerId && w.speakerId !== active[i - 1].speakerId);
      startCandidates.push({ idx: i, w, isSentence, dist });
    }
    const sentenceStarts = startCandidates.filter((c) => c.isSentence);
    if (sentenceStarts.length > 0) {
      sentenceStarts.sort((a, b) => a.dist - b.dist);
      newStart = Math.max(0, sentenceStarts[0].w.startTime - 0.1);
      snappedToSentenceStart = true;
    } else if (startCandidates.length > 0) {
      startCandidates.sort((a, b) => a.dist - b.dist);
      newStart = Math.max(0, startCandidates[0].w.startTime - 0.08);
    }

    // 2. Snap End to sentence completion (+ endExtendWindowSec) + natural tail pad
    let lastWordIdx = -1;
    for (let i = 0; i < active.length; i++) {
      if (active[i].endTime <= rawEnd + 0.2) {
        lastWordIdx = i;
      }
    }
    if (lastWordIdx >= 0) {
      const lastW = active[lastWordIdx];
      if (endsSentence(lastW.text)) {
        newEnd = lastW.endTime + endPadSec;
        snappedToSentenceEnd = true;
      } else {
        // Look forward up to endExtendWindowSec for sentence completion
        let foundNextEnd: CaptionWord | null = null;
        for (let i = lastWordIdx + 1; i < active.length; i++) {
          const w = active[i];
          if (w.startTime > rawEnd + endExtendWindowSec) break;
          if (
            endsSentence(w.text) ||
            (i + 1 < active.length && active[i + 1].startTime - w.endTime > 0.55)
          ) {
            foundNextEnd = w;
            break;
          }
        }
        if (foundNextEnd) {
          newEnd = foundNextEnd.endTime + endPadSec;
          snappedToSentenceEnd = true;
        } else {
          // Otherwise avoid cutting mid-word: snap to nearest word end
          const nearEnd = active
            .filter((w) => Math.abs(w.endTime - rawEnd) <= 1.2)
            .sort((a, b) => Math.abs(a.endTime - rawEnd) - Math.abs(b.endTime - rawEnd))[0];
          if (nearEnd) {
            newEnd = nearEnd.endTime + endPadSec;
          }
        }
      }
    }
  }

  // 3. Refine with audio silence midpoints when EnergyEnvelope is available
  if (energy && energy.db.length >= 4) {
    const silences = detectSilenceRegionsFromEnvelope(energy);
    if (silences.length > 0) {
      const sStart = findNearestSilenceMidpoint(silences, newStart, 1.4, 'before');
      if (sStart !== null) {
        newStart = sStart;
        snappedToSilence = true;
      }
      const sEnd = findNearestSilenceMidpoint(silences, newEnd, 1.8, 'after');
      if (sEnd !== null) {
        newEnd = sEnd;
        snappedToSilence = true;
      }
    }
  }

  // 4. Clamp to media duration and enforce min/max duration bounds
  newStart = Math.max(0, Math.min(totalDuration, newStart));
  newEnd = Math.max(newStart, Math.min(totalDuration, newEnd));

  if (newEnd - newStart < minDurationSec) {
    newEnd = Math.min(totalDuration, newStart + minDurationSec);
    if (newEnd - newStart < minDurationSec) {
      newStart = Math.max(0, newEnd - minDurationSec);
    }
  }
  if (newEnd - newStart > maxDurationSec) {
    newEnd = Math.min(totalDuration, newStart + maxDurationSec);
  }

  const transcriptExcerpt = active
    .filter((w) => w.endTime >= newStart && w.startTime <= newEnd)
    .map((w) => w.text.trim())
    .join(' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();

  return {
    startTime: Number(newStart.toFixed(3)),
    endTime: Number(newEnd.toFixed(3)),
    snappedToSentenceStart,
    snappedToSentenceEnd,
    snappedToSilence,
    transcriptExcerpt,
  };
}
