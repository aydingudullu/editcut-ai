// Finds the beat of a piece of music: where the sound jumps up, how regularly
// that happens, and the steady run of beats that fits best (dynamic
// programming after Ellis, 2007). Quiet and loud recordings work the same.

const HOP_SEC = 0.01;
const WINDOW_HOPS = 4;
/** A jump is strongest once the window has filled, this long after the sound starts. */
const ONSET_DELAY_SEC = 0.03;
const MIN_BPM = 60;
const MAX_BPM = 180;
/** How much of the onset energy must repeat at the beat period to call it a rhythm. */
const MIN_REGULARITY = 0.2;

/** How suddenly the sound gets louder, every 10 ms, in the bass and in the treble. */
function onsetStrength(samples: Float32Array, sampleRate: number): Float32Array {
  const hop = Math.max(1, Math.round(sampleRate * HOP_SEC));
  const frames = Math.floor(samples.length / hop);
  const bassPole = Math.exp((-2 * Math.PI * 110) / sampleRate);
  const treblePole = Math.exp((-2 * Math.PI * 4000) / sampleRate);
  const bass = new Float32Array(frames);
  const treble = new Float32Array(frames);
  let b1 = 0;
  let b2 = 0;
  let t1 = 0;
  let t2 = 0;
  let peak = 0;
  for (let f = 0; f < frames; f++) {
    let sumBass = 0;
    let sumTreble = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) {
      const x = samples[i];
      b1 = bassPole * b1 + (1 - bassPole) * x;
      b2 = bassPole * b2 + (1 - bassPole) * b1;
      t1 = treblePole * t1 + (1 - treblePole) * x;
      sumBass += b2 * b2;
      const y = x - t1;
      t2 = treblePole * t2 + (1 - treblePole) * y;
      sumTreble += (y - t2) * (y - t2);
    }
    bass[f] = sumBass / hop;
    treble[f] = sumTreble / hop;
  }
  // Levels over 40 ms: shorter windows see the waves of a held note as jumps.
  for (const band of [bass, treble]) {
    for (let f = frames - 1; f >= 0; f--) {
      let sum = 0;
      for (let k = 0; k < WINDOW_HOPS; k++) sum += band[f - k] ?? 0;
      band[f] = Math.sqrt(sum / WINDOW_HOPS);
      peak = Math.max(peak, band[f]);
    }
  }

  const onset = new Float32Array(frames);
  if (peak < 1e-4) return onset;
  // Each band is judged against its own loudest moment: a soft hi-hat marks the
  // beat as well as a kick does.
  for (const band of [bass, treble]) {
    const top = band.reduce((m, v) => Math.max(m, v), 0);
    if (top < peak * 0.003) continue;
    const loud = (v: number) => Math.log1p((20 * v) / top);
    // Compared with a full window earlier, so a slow attack still counts as one jump.
    for (let f = WINDOW_HOPS; f < frames; f++) {
      onset[f] += Math.max(0, loud(band[f]) - loud(band[f - WINDOW_HOPS]));
    }
  }
  const smooth = new Float32Array(frames);
  let mean = 0;
  for (let f = 0; f < frames; f++) {
    smooth[f] =
      (onset[f] * 2 + (onset[f - 1] ?? 0) + (onset[f + 1] ?? 0)) / 4;
    mean += smooth[f] / frames;
  }
  let variance = 0;
  for (let f = 0; f < frames; f++) variance += (smooth[f] - mean) ** 2 / frames;
  const spread = Math.sqrt(variance);
  if (spread < 1e-3) return new Float32Array(frames);
  for (let f = 0; f < frames; f++) smooth[f] = (smooth[f] - mean) / spread;
  return smooth;
}

export function trackBeats(samples: Float32Array, sampleRate: number): { bpm: number; beatTimes: number[] } {
  const none = { bpm: 0, beatTimes: [] };
  const onset = onsetStrength(samples, sampleRate);
  const n = onset.length;
  const maxLag = Math.round(60 / MIN_BPM / HOP_SEC);
  if (n < maxLag * 3) return none;

  const repeat = (lag: number) => {
    let sum = 0;
    for (let i = lag; i < n; i++) sum += onset[i] * onset[i - lag];
    return sum / (n - lag);
  };
  let period = 0;
  let best = 0;
  let regularity = 0;
  for (let lag = Math.round(60 / MAX_BPM / HOP_SEC); lag <= maxLag; lag++) {
    // Twice the beat repeats too; prefer tempos near 110 BPM, where people tap.
    const octaves = Math.log2(60 / (lag * HOP_SEC) / 110);
    const r = repeat(lag);
    const score = r * Math.exp(-0.5 * (octaves / 0.9) ** 2);
    if (score > best) {
      best = score;
      period = lag;
      regularity = r;
    }
  }
  if (period === 0 || regularity < MIN_REGULARITY) return none;

  const score = new Float32Array(n);
  const from = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let bestPrev = 0;
    for (let j = Math.max(0, i - 2 * period); j <= i - Math.round(period / 2); j++) {
      const s = score[j] - 100 * Math.log((i - j) / period) ** 2;
      if (s > bestPrev) {
        bestPrev = s;
        from[i] = j;
      }
    }
    score[i] = onset[i] + bestPrev;
  }
  let at = n - 1;
  for (let i = Math.max(0, n - period); i < n; i++) if (score[i] > score[at]) at = i;
  const beats: number[] = [];
  while (at >= 0) {
    beats.push(Number(Math.max(0, at * HOP_SEC - ONSET_DELAY_SEC).toFixed(2)));
    at = from[at];
  }
  beats.reverse();
  if (beats.length < 3) return none;
  const bpm = Math.round((60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0]));
  return { bpm, beatTimes: beats };
}
