/**
 * Talking-face score: how likely a face on screen is the one speaking.
 *
 * Two cues, both measured over a short window around each frame:
 *  - lip modulation: speech opens and closes the mouth a few times a second
 *    (syllables run at about 3 to 7 per second), so the mouth-openness signal
 *    varies. A held smile or a closed mouth does not.
 *  - audio-visual sync: when this face speaks, mouth openness rises and falls
 *    with the loudness of the soundtrack. A listener who nods or chews moves
 *    their mouth out of step with it.
 *
 * Seeing syllables needs frames close together. At 2 to 5 frames a second the
 * mouth signal aliases and the score is not computed (returns null); at 15 a
 * second it is.
 *
 * Pure code: no DOM, testable in node.
 */

export interface MouthSample {
  /** Timeline seconds. */
  t: number;
  /** Mouth openness in 0..1 (lip aspect ratio and jaw blendshape), null when unknown for this frame. */
  openness: number | null;
  /** Soundtrack loudness at this frame in 0..1, null when no audio is known. */
  audio: number | null;
}

export interface TalkingFaceOptions {
  /** Half window in seconds. */
  halfWindowSec?: number;
  /** Fewest samples with openness in a window before a score is given. */
  minSamples?: number;
  /** Largest gap between frames (seconds) at which syllables can still be seen. */
  maxFrameGapSec?: number;
  /** Openness standard deviation that counts as full lip modulation. */
  fullModulationSd?: number;
  /** Audio lag (seconds) searched each way when lining lips up with sound. */
  maxLagSec?: number;
}

const DEFAULTS: Required<TalkingFaceOptions> = {
  halfWindowSec: 0.6,
  minSamples: 8,
  maxFrameGapSec: 0.12,
  fullModulationSd: 0.05,
  maxLagSec: 0.1,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Mouth openness in 0..1 from a lip aspect ratio and an ARKit jawOpen blendshape. */
export function mouthOpenness(mar: number, jawOpen: number): number {
  return clamp(clamp(mar, 0, 1) * 0.55 + clamp(jawOpen, 0, 1) * 0.45, 0, 1);
}

function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  if (da < 1e-9 || db < 1e-9) return 0;
  return num / Math.sqrt(da * db);
}

function standardDeviation(v: number[]): number {
  if (v.length < 2) return 0;
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  return Math.sqrt(v.reduce((s, x) => s + (x - m) * (x - m), 0) / v.length);
}

/** Median gap between consecutive sample times. */
export function medianFrameGap(samples: Array<{ t: number }>): number {
  if (samples.length < 2) return Infinity;
  const gaps: number[] = [];
  for (let i = 1; i < samples.length; i++) gaps.push(samples[i].t - samples[i - 1].t);
  gaps.sort((x, y) => x - y);
  return gaps[gaps.length >> 1];
}

/**
 * Talking-face score in 0..1 for each sample of one face track (samples in
 * time order, one shot). Null where the frames are too sparse or the window
 * has too little mouth data.
 */
export function talkingFaceScores(samples: MouthSample[], options: TalkingFaceOptions = {}): Array<number | null> {
  const o = { ...DEFAULTS, ...options };
  const out: Array<number | null> = new Array(samples.length).fill(null);
  if (samples.length < o.minSamples) return out;
  const gap = medianFrameGap(samples);
  if (!(gap <= o.maxFrameGapSec)) return out;
  const lagSteps = Math.max(0, Math.round(o.maxLagSec / gap));

  let lo = 0;
  let hi = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = samples[i].t;
    while (samples[lo].t < t - o.halfWindowSec) lo++;
    while (hi + 1 < samples.length && samples[hi + 1].t <= t + o.halfWindowSec) hi++;

    const open: number[] = [];
    const sound: Array<number | null> = [];
    for (let j = lo; j <= hi; j++) {
      const s = samples[j];
      if (s.openness == null) continue;
      open.push(s.openness);
      sound.push(s.audio);
    }
    if (open.length < o.minSamples) continue;

    const modulation = clamp(standardDeviation(open) / o.fullModulationSd, 0, 1);
    const audioKnown = sound.filter((a): a is number => a != null);
    if (audioKnown.length < open.length * 0.8) {
      // No soundtrack to line up with: lip modulation alone, held below a full score.
      out[i] = Number((modulation * 0.65).toFixed(3));
      continue;
    }
    const audio = sound.map((a) => a ?? 0);
    const loudness = audio.reduce((s, x) => s + x, 0) / audio.length;
    const presence = clamp(loudness / 0.3, 0, 1);

    // Best positive correlation of openness with loudness, audio shifted a little either way.
    let sync = 0;
    for (let lag = -lagSteps; lag <= lagSteps; lag++) {
      const a: number[] = [];
      const b: number[] = [];
      for (let k = 0; k < open.length; k++) {
        const m = k + lag;
        if (m < 0 || m >= audio.length) continue;
        a.push(open[k]);
        b.push(audio[m]);
      }
      sync = Math.max(sync, pearson(a, b));
    }

    const score = modulation * (0.3 + 0.7 * clamp(sync, 0, 1)) * (0.35 + 0.65 * presence);
    out[i] = Number(clamp(score, 0, 1).toFixed(3));
  }
  return out;
}

/** Loudness envelope of 16 kHz mono PCM: one value in 0..1 per 1/hz seconds. */
export interface AudioEnvelope {
  hz: number;
  values: Float32Array;
}

/**
 * RMS loudness per frame in dB, mapped to 0..1 between the file's quiet floor
 * (10th percentile) and its loud speech (97th percentile), so room tone reads
 * near 0 whatever the recording level.
 */
export function buildAudioEnvelope(pcm: Int16Array | Float32Array, sampleRate = 16000, hz = 100): AudioEnvelope {
  const hop = Math.max(1, Math.round(sampleRate / hz));
  const n = Math.floor(pcm.length / hop);
  const db = new Float32Array(n);
  const scale = pcm instanceof Int16Array ? 1 / 32768 : 1;
  for (let f = 0; f < n; f++) {
    let sum = 0;
    const base = f * hop;
    for (let k = 0; k < hop; k++) {
      const v = pcm[base + k] * scale;
      sum += v * v;
    }
    db[f] = 10 * Math.log10(sum / hop + 1e-10);
  }
  const sorted = Array.from(db).sort((a, b) => a - b);
  const floor = sorted.length ? sorted[Math.floor(sorted.length * 0.1)] : -90;
  const loud = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.97))] : -20;
  const span = Math.max(6, loud - floor);
  const values = new Float32Array(n);
  for (let f = 0; f < n; f++) values[f] = clamp((db[f] - floor) / span, 0, 1);
  return { hz, values };
}

/** Mean envelope value over [t - halfSec, t + halfSec] (source seconds). */
export function envelopeAt(env: AudioEnvelope, tSec: number, halfSec = 0.04): number {
  if (env.values.length === 0) return 0;
  const a = clamp(Math.floor((tSec - halfSec) * env.hz), 0, env.values.length - 1);
  const b = clamp(Math.ceil((tSec + halfSec) * env.hz), 0, env.values.length - 1);
  let s = 0;
  for (let i = a; i <= b; i++) s += env.values[i];
  return s / (b - a + 1);
}
