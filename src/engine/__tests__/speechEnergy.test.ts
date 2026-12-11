import { describe, expect, it } from 'vitest';
import type { TimelineClip } from '../../types/studio';
import { computeRmsEnvelope, timelineEnergyEnvelope } from '../speechEnergy';

describe('speech loudness envelope', () => {
  it('measures loud and quiet stretches', () => {
    const sr = 1000;
    const samples = new Float32Array(2 * sr);
    for (let i = 0; i < sr; i++) samples[i] = Math.sin(i) * 0.5;
    const env = computeRmsEnvelope(samples, sr, 0.01);
    expect(env.length).toBe(200);
    expect(env[50]).toBeGreaterThan(-12);
    expect(env[150]).toBeLessThan(-80);
  });

  it('lays source loudness out on the timeline through the clips', () => {
    // Source is loud only at 5–6 s; the clip plays source 4–8 s from timeline 1 s.
    const db = new Float32Array(1000).fill(-70);
    for (let f = 500; f < 600; f++) db[f] = -20;
    const clip = { id: 'c', assetId: 'a', type: 'video', startTime: 1, duration: 4, sourceOffset: 4, speed: 1 } as TimelineClip;
    const env = timelineEnergyEnvelope([clip], new Map([['a', { hop: 0.01, db }]]))!;
    expect(env.db[150]).toBeLessThan(-60); // timeline 1.5 s = source 4.5 s
    expect(env.db[250]).toBe(-20); // timeline 2.5 s = source 5.5 s
    expect(env.db[50]).toBeLessThan(-90); // before the clip: nothing plays
  });

  it('returns null without decoded audio', () => {
    const clip = { id: 'c', assetId: 'a', type: 'video', startTime: 0, duration: 4, sourceOffset: 0 } as TimelineClip;
    expect(timelineEnergyEnvelope([clip], new Map())).toBeNull();
  });
});
