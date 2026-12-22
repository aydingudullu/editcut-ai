import { describe, expect, it } from 'vitest';
import { trackBeats } from '../beatTracker';

const SR = 16000;
/** Decaying kicks at the given tempo over a quiet pad. */
function kicks(bpm: number, gain: number, sec = 12, offset = 0.3): Float32Array {
  const out = new Float32Array(SR * sec);
  for (let i = 0; i < out.length; i++) out[i] = gain * 0.1 * Math.sin((2 * Math.PI * 220 * i) / SR);
  for (let t = offset; t < sec; t += 60 / bpm) {
    for (let i = 0; i < SR * 0.12 && Math.round(t * SR) + i < out.length; i++) {
      out[Math.round(t * SR) + i] += gain * Math.exp(-i / (SR * 0.03)) * Math.sin((2 * Math.PI * 70 * i) / SR);
    }
  }
  return out;
}

describe('beat tracking', () => {
  it.each([[88, 0.8], [120, 0.8], [120, 0.02], [140, 0.4]])('follows %i BPM at level %f', (bpm, gain) => {
    const res = trackBeats(kicks(bpm, gain), SR);
    expect(Math.abs(res.bpm - bpm)).toBeLessThanOrEqual(2);
    const period = 60 / bpm;
    for (const b of res.beatTimes.slice(1, -1)) {
      const off = (((b - 0.3) % period) + period) % period;
      expect(Math.min(off, period - off)).toBeLessThan(0.05);
    }
  });

  it('finds none in a steady tone, silence or irregular noises', () => {
    const tone = new Float32Array(SR * 10).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 300 * i) / SR));
    expect(trackBeats(tone, SR).beatTimes).toEqual([]);
    expect(trackBeats(new Float32Array(SR * 10), SR).beatTimes).toEqual([]);
    const uneven = new Float32Array(SR * 14);
    for (const t of [0.4, 1.13, 3.02, 3.61, 5.9, 7.04, 7.33, 9.87, 11.2, 13.1]) {
      for (let i = 0; i < 1500; i++) uneven[Math.round(t * SR) + i] = Math.exp(-i / 400) * Math.sin(i * 0.05);
    }
    expect(trackBeats(uneven, SR).beatTimes).toEqual([]);
  });
});
