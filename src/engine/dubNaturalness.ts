// Natural-sounding dubbing helpers, kept free of browser APIs so they can be unit tested.
//
// 1. A speaker's continuing speech (consecutive transcript segments with the same voice and
//    short gaps) is synthesized as one utterance, because every vendor's guidance says more text
//    context gives more natural prosody than sentence-by-sentence requests.
// 2. The utterance audio is split back into the original segments so each one still starts at
//    its own time: by the vendor's character timestamps when available (ElevenLabs), otherwise
//    at the quietest point near the text-proportional boundary.
// 3. A piece that runs into the next segment is shortened with a pitch-preserving time stretch
//    (WSOLA) instead of resampling, which would raise the voice's pitch.

import type { DubbingSegment } from './dubbingCatalog';

export interface UtteranceGroupOptions {
  /** Longest silence between two segments that still counts as continuing speech (seconds). */
  maxGapSec: number;
  /** Text length cap per request. Several vendors limit a request to 600–2000 characters. */
  maxChars: number;
  /** Longest utterance, so a split never has to search a very long take (seconds). */
  maxDurationSec: number;
}

export const DEFAULT_UTTERANCE_OPTIONS: UtteranceGroupOptions = {
  maxGapSec: 0.9,
  maxChars: 480,
  maxDurationSec: 22,
};

export interface DubUtterance {
  /** Positions in the input segment list, in order. */
  members: number[];
  text: string;
  speakerId?: string;
  /** Voice/config key shared by every member. */
  key: string;
  startTime: number;
  endTime: number;
}

/**
 * Groups consecutive segments into utterances. Two segments join only when they have the same
 * speaker and the same voice key, the gap between them is short, and the result stays under
 * the length caps. A per-segment voice override changes the key, so it always starts a new one.
 */
export function groupSegmentsIntoUtterances(
  segments: DubbingSegment[],
  keys: string[],
  opts: UtteranceGroupOptions = DEFAULT_UTTERANCE_OPTIONS
): DubUtterance[] {
  const out: DubUtterance[] = [];
  let cur: DubUtterance | null = null;
  segments.forEach((seg, i) => {
    const key = keys[i] ?? '';
    const text = seg.text.trim();
    if (cur) {
      const last = segments[cur.members[cur.members.length - 1]];
      const sameVoice = cur.key === key && (cur.speakerId ?? '') === (seg.speakerId ?? '');
      const gap = seg.startTime - last.endTime;
      const fits =
        cur.text.length + 1 + text.length <= opts.maxChars && seg.endTime - cur.startTime <= opts.maxDurationSec;
      if (sameVoice && gap <= opts.maxGapSec && fits) {
        cur.members.push(i);
        cur.text = `${cur.text} ${text}`;
        cur.endTime = seg.endTime;
        return;
      }
      out.push(cur);
    }
    cur = { members: [i], text, speakerId: seg.speakerId, key, startTime: seg.startTime, endTime: seg.endTime };
  });
  if (cur) out.push(cur);
  return out;
}

/** Character spans of each member text inside the utterance text (joined with single spaces). */
export function memberSpans(texts: string[]): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  let pos = 0;
  for (const t of texts) {
    const s = t.trim();
    spans.push({ start: pos, end: pos + s.length });
    pos += s.length + 1;
  }
  return spans;
}

/**
 * Text the same speaker says just before and after this utterance, for vendors that take
 * surrounding text as context (ElevenLabs previous_text / next_text).
 */
export function neighbourTexts(utterances: DubUtterance[], index: number): { previousText?: string; nextText?: string } {
  const me = utterances[index];
  const sameSpeaker = (u: DubUtterance) => (u.speakerId ?? '') === (me.speakerId ?? '');
  let previousText: string | undefined;
  for (let i = index - 1; i >= 0; i--) {
    if (sameSpeaker(utterances[i])) {
      previousText = utterances[i].text;
      break;
    }
  }
  let nextText: string | undefined;
  for (let i = index + 1; i < utterances.length; i++) {
    if (sameSpeaker(utterances[i])) {
      nextText = utterances[i].text;
      break;
    }
  }
  return { previousText, nextText };
}

/** Stable 32-bit seed per speaker (FNV-1a), so one speaker sounds the same on every request. */
export function speakerSeed(speakerId: string | undefined): number {
  const s = speakerId || 'default-speaker';
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface CharAlignment {
  characters: string[];
  startTimes: number[];
  endTimes: number[];
}

/**
 * Cut times (seconds) between members, from vendor character timestamps. The alignment covers
 * the text that was sent, which may start with an audio tag, so the utterance text is located
 * inside it first. Returns null when it cannot be matched.
 */
export function cutTimesFromAlignment(
  alignment: CharAlignment,
  utteranceText: string,
  spans: Array<{ start: number; end: number }>
): number[] | null {
  const aligned = alignment.characters.join('');
  if (aligned.length !== alignment.startTimes.length) return null;
  const offset = aligned.indexOf(utteranceText);
  if (offset < 0) return null;
  const cuts: number[] = [];
  for (let i = 0; i < spans.length - 1; i++) {
    const lastChar = offset + Math.max(spans[i].start, spans[i].end - 1);
    const firstNext = offset + spans[i + 1].start;
    const endT = alignment.endTimes[lastChar];
    const startT = alignment.startTimes[firstNext];
    if (!Number.isFinite(endT) || !Number.isFinite(startT)) return null;
    const cut = (endT + Math.max(endT, startT)) / 2;
    if (cuts.length > 0 && cut <= cuts[cuts.length - 1]) return null;
    cuts.push(cut);
  }
  return cuts;
}

/**
 * Cut times (seconds) for audio without timestamps: each boundary starts at the position its
 * share of the text predicts and moves to the quietest 20 ms frame nearby.
 */
export function cutTimesBySilence(
  samples: Float32Array,
  sampleRate: number,
  spans: Array<{ start: number; end: number }>
): number[] {
  if (spans.length < 2 || samples.length === 0) return [];
  const totalChars = Math.max(1, spans[spans.length - 1].end);
  const durSec = samples.length / sampleRate;
  const frame = Math.max(1, Math.round(sampleRate * 0.02));
  const frames = Math.floor(samples.length / frame);
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const base = f * frame;
    for (let j = 0; j < frame; j++) sum += samples[base + j] * samples[base + j];
    energy[f] = sum / frame;
  }
  const avgPieceSec = durSec / spans.length;
  const windowSec = Math.min(0.7, Math.max(0.15, avgPieceSec * 0.35));
  const cuts: number[] = [];
  let minFrame = 1;
  for (let i = 0; i < spans.length - 1; i++) {
    const boundaryChar = (spans[i].end + spans[i + 1].start) / 2;
    const estimate = (boundaryChar / totalChars) * durSec;
    const lo = Math.max(minFrame, Math.floor((estimate - windowSec) * sampleRate / frame));
    const hi = Math.min(frames - 2, Math.ceil((estimate + windowSec) * sampleRate / frame));
    let best = Math.min(Math.max(lo, Math.round((estimate * sampleRate) / frame)), Math.max(lo, hi));
    let bestE = Number.POSITIVE_INFINITY;
    for (let f = lo; f <= hi; f++) {
      // Prefer quiet frames, and among equally quiet ones the one closest to the estimate.
      const e = energy[f] + 1e-9 * Math.abs(f * frame / sampleRate - estimate);
      if (e < bestE) {
        bestE = e;
        best = f;
      }
    }
    const cut = ((best + 0.5) * frame) / sampleRate;
    cuts.push(cut);
    minFrame = best + 1;
  }
  return cuts;
}

/** Slices samples at the given cut times into spans.length pieces. */
export function sliceAt(samples: Float32Array, sampleRate: number, cutTimes: number[]): Float32Array[] {
  const pieces: Float32Array[] = [];
  let from = 0;
  for (const t of cutTimes) {
    const to = Math.min(samples.length, Math.max(from, Math.round(t * sampleRate)));
    pieces.push(samples.subarray(from, to));
    from = to;
  }
  pieces.push(samples.subarray(from));
  return pieces;
}

/**
 * Pitch-preserving time stretch (WSOLA). rate > 1 makes the audio shorter (faster speech) with
 * the voice's pitch unchanged. Very short clips are returned as they are.
 */
export function timeStretchWsola(input: Float32Array, rate: number, sampleRate: number): Float32Array {
  if (!Number.isFinite(rate) || Math.abs(rate - 1) < 0.005) return input;
  const frame = Math.max(64, Math.round(sampleRate * 0.03));
  const hopOut = Math.floor(frame / 2);
  const hopIn = hopOut * rate;
  const tol = Math.max(4, Math.round(sampleRate * 0.008));
  if (input.length < frame * 3) return input;

  const outLen = Math.max(1, Math.round(input.length / rate));
  const out = new Float32Array(outLen + frame);
  const norm = new Float32Array(outLen + frame);
  const win = new Float32Array(frame);
  for (let i = 0; i < frame; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame - 1));

  const maxPos = input.length - frame;
  let prevPos = 0;
  for (let k = 0; k * hopOut < outLen; k++) {
    const nominal = Math.min(maxPos, Math.round(k * hopIn));
    let pos = nominal;
    if (k > 0) {
      // Pick the frame near the nominal position that best continues the previous frame.
      const target = prevPos + hopOut;
      let bestScore = Number.NEGATIVE_INFINITY;
      for (let d = -tol; d <= tol; d += 2) {
        const p = nominal + d;
        if (p < 0 || p > maxPos) continue;
        let score = 0;
        for (let j = 0; j < hopOut && target + j < input.length; j += 2) score += input[target + j] * input[p + j];
        if (score > bestScore) {
          bestScore = score;
          pos = p;
        }
      }
    }
    const outPos = k * hopOut;
    for (let j = 0; j < frame; j++) {
      out[outPos + j] += input[pos + j] * win[j];
      norm[outPos + j] += win[j];
    }
    prevPos = pos;
  }
  const result = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) result[i] = norm[i] > 1e-3 ? out[i] / norm[i] : out[i];
  return result;
}

/** Most a dubbed line is sped up while the dub keeps pace: hardly noticeable. */
export const MAX_FIT_SPEEDUP = 1.25;
/** Most it is sped up to stop the dub from falling behind. Audibly fast, but in its place. */
export const MAX_CATCHUP_SPEEDUP = 1.5;
/** How far a line may run into the next one's time before the catch-up speed is used. */
export const LATE_TOLERANCE_SEC = 0.4;

/**
 * Speed-up for a line that has `availableSec` until the next one. Up to MAX_FIT_SPEEDUP it
 * fits exactly. A longer line may run over by LATE_TOLERANCE_SEC; past that it is sped up
 * further, because an overrun repeated on every line adds up to many seconds.
 */
export function fitSpeedup(clipSec: number, availableSec: number): number {
  if (clipSec <= availableSec) return 1;
  if (availableSec > 0 && clipSec / availableSec <= MAX_FIT_SPEEDUP) return clipSec / availableSec;
  const room = Math.max(0.01, availableSec + LATE_TOLERANCE_SEC);
  return Math.min(MAX_CATCHUP_SPEEDUP, Math.max(MAX_FIT_SPEEDUP, clipSec / room));
}

/** Largest pitch change, in semitones either way, that the local voices allow. */
export const MAX_PITCH_SEMITONES = 3;

/**
 * Raises or lowers the pitch by whole or half semitones and keeps the length:
 * a WSOLA stretch by 2^(n/12), then a resample back to the original length.
 * Single-voice local models use it to tell speakers apart.
 */
export function pitchShiftSemitones(input: Float32Array, semitones: number, sampleRate: number): Float32Array {
  const n = Math.max(-MAX_PITCH_SEMITONES, Math.min(MAX_PITCH_SEMITONES, Number(semitones) || 0));
  if (Math.abs(n) < 0.01 || input.length === 0) return input;
  const ratio = Math.pow(2, n / 12);
  // Longer by `ratio` at the same pitch, then read `ratio` times faster.
  const stretched = timeStretchWsola(input, 1 / ratio, sampleRate);
  if (stretched === input) return input;
  const out = new Float32Array(input.length);
  const last = stretched.length - 1;
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    const i0 = Math.min(last, Math.floor(pos));
    const i1 = Math.min(last, i0 + 1);
    const t = pos - Math.floor(pos);
    out[i] = stretched[i0] * (1 - t) + stretched[i1] * t;
  }
  return out;
}
