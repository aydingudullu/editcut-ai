import { describe, expect, it, vi } from 'vitest';
import type { MediaAsset, ProjectState, TimelineClip } from '../../types/studio';
import { planVisualSamples, searchTimelineVisually, type VisualEngine } from '../visualSearch';

const asset = (id: string) => ({ id, type: 'video', name: id, url: `blob:${id}`, duration: 1000 }) as MediaAsset;
const clip = (id: string, assetId: string, startTime: number, duration: number, sourceOffset = 0, speed = 1) =>
  ({ id, assetId, type: 'video', trackId: 'V1', startTime, duration, sourceOffset, speed }) as TimelineClip;

/** A frame's "picture" is its source second; the query names the second to look for. */
const fakeEngine = () => {
  const read: number[] = [];
  const engine: VisualEngine = {
    extractVideoFramesForVisualIndex: async (_url, times) => {
      read.push(...times);
      return times.map((t) => ({ timeSec: t, dataUrl: String(t) }));
    },
    embedImageDataUrlWithMobileClip: async (dataUrl) => [Number(dataUrl)],
    searchVisualFramesWithMobileClip: async (frames, query, opts) =>
      frames
        .map((f) => ({ timeSec: f.timeSec, score: 1 / (1 + Math.abs(f.embedding[0] - Number(query))) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, opts?.topK),
  };
  return { engine, read };
};

describe('planVisualSamples', () => {
  it('follows trims and speed back to the source', () => {
    const { samples } = planVisualSamples([clip('c', 'a', 10, 4, 100, 2)], [asset('a')], 0, Infinity);
    expect(samples.map((s) => [s.timelineSec, s.sourceSec])).toEqual([
      [10.5, 101],
      [11.5, 103],
      [12.5, 105],
      [13.5, 107],
    ]);
  });

  it('spreads a fixed number of frames over a long timeline', () => {
    const { samples, stepSec } = planVisualSamples([clip('c', 'a', 0, 7500)], [asset('a')], 0, Infinity);
    expect(samples).toHaveLength(120);
    expect(stepSec).toBe(62.5);
  });
});

describe('searchTimelineVisually', () => {
  it('answers in timeline seconds and reads each frame once', async () => {
    const { engine, read } = fakeEngine();
    const ctx = {
      project: { clips: [clip('c1', 'seen', 0, 20, 300), clip('c2', 'seen', 20, 20, 600)] } as ProjectState,
      assets: [asset('seen')],
    };
    const first = await searchTimelineVisually(ctx, { query: '610', maxResults: 1 }, undefined, engine);
    const hit = (first.hits as Array<{ time: number; clipId: string }>)[0];
    expect(hit.clipId).toBe('c2');
    expect(Math.abs(hit.time - 30)).toBeLessThanOrEqual(1);
    const count = read.length;
    await searchTimelineVisually(ctx, { query: '305' }, undefined, engine);
    expect(read.length).toBe(count);
  });

  it('says why it could not search', async () => {
    const { engine } = fakeEngine();
    const empty = { project: { clips: [] } as unknown as ProjectState, assets: [] };
    expect(await searchTimelineVisually(empty, { query: 'goal' }, undefined, engine)).toHaveProperty('error');
    engine.embedImageDataUrlWithMobileClip = vi.fn().mockRejectedValue(new Error('model missing'));
    const ctx = { project: { clips: [clip('c', 'broken', 0, 5)] } as ProjectState, assets: [asset('broken')] };
    expect(await searchTimelineVisually(ctx, { query: 'goal' }, undefined, engine)).toEqual({
      error: 'Picture search did not run: model missing',
    });
  });
});
