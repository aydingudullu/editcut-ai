import { describe, expect, it } from 'vitest';
import { DEFAULT_COLOR_GRADE, DEFAULT_TRANSFORM, type TimelineClip } from '../../types/studio';
import { findClipSeams } from '../clipSeams';

const clip = (o: Partial<TimelineClip>): TimelineClip => ({
  id: 'c', assetId: 'a', trackId: 'V1', name: 'c', type: 'video', startTime: 0, duration: 4, sourceOffset: 0,
  sourceDuration: 4, color: { ...DEFAULT_COLOR_GRADE }, speed: 1, speedRamp: 'constant',
  transform: { ...DEFAULT_TRANSFORM }, transitionIn: 'none', transitionOut: 'none', fadeIn: 0, fadeOut: 0,
  volume: 1, audioFadeIn: 0, audioFadeOut: 0, ...o,
});
const pair = (a: Partial<TimelineClip>, b: Partial<TimelineClip>) =>
  findClipSeams([clip({ id: 'b', startTime: 4, ...b }), clip({ id: 'a', ...a })]).map((s) => [
    s.outgoing.id, s.incoming.id, s.type, s.durationSec,
  ]);

describe('transitions between touching clips', () => {
  it('blends when either side asks for it, once', () => {
    expect(pair({}, { transitionIn: 'wipe', transitionDuration: 0.6 })).toEqual([['a', 'b', 'wipe', 0.6]]);
    expect(pair({ transitionOut: 'cross_dissolve', transitionDuration: 1 }, {})).toEqual([['a', 'b', 'cross_dissolve', 1]]);
    expect(pair({ transitionOut: 'wipe' }, { transitionIn: 'cross_dissolve' })).toEqual([['a', 'b', 'cross_dissolve', 0.55]]);
  });

  it('leaves gaps, dips and fades to black as they are', () => {
    expect(pair({}, { transitionIn: 'wipe', startTime: 4.5 })).toEqual([]);
    expect(pair({}, { transitionIn: 'dip_black' })).toEqual([]);
    expect(pair({ fadeOut: 1 }, { transitionIn: 'cross_dissolve' })).toEqual([]);
    expect(pair({}, {})).toEqual([]);
    expect(pair({ trackId: 'V2' }, { transitionIn: 'wipe' })).toEqual([]);
  });
});
