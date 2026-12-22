import { describe, expect, it } from 'vitest';
import { DEFAULT_CROP_FRAME, type CameraTrackKeyframe, type CropFrame, type TimelineClip } from '../../types/studio';
import { moveFramingWithClips } from '../tracking/framingRetime';

const clip = (id: string, startTime: number, duration: number, trackId = 'V1') =>
  ({ id, startTime, duration, trackId, type: 'video' }) as TimelineClip;
const kf = (id: string, time: number) =>
  ({ id, time, focalX: 0, focalY: 0, zoom: 1, activeSpeakerId: null, faces: [] }) as CameraTrackKeyframe;

const before = [clip('a', 0, 5), clip('b', 5, 3), clip('c', 8, 4)];
const crop: CropFrame = {
  ...DEFAULT_CROP_FRAME,
  focalTrack: [kf('a0', 0), kf('b0', 5), kf('b1', 7), kf('c0', 8), kf('c1', 10)],
  rawFocalTrack: [kf('ra', 1), kf('rb', 6), kf('rc', 9)],
  manualOverrides: [
    { id: 'inB', startTime: 5, endTime: 8, targetNormX: 0.5, targetNormY: 0.4, zoom: 1, framingMode: 'manual' },
    { id: 'BtoC', startTime: 6, endTime: 10, targetNormX: 0.5, targetNormY: 0.4, zoom: 1, framingMode: 'manual' },
  ],
};

describe('moveFramingWithClips', () => {
  it('drops the framing of a ripple-deleted clip and moves the rest with its clips', () => {
    const out = moveFramingWithClips(crop, before, [clip('a', 0, 5), clip('c', 5, 4)]);
    expect(out.focalTrack.map((k) => [k.id, k.time])).toEqual([['a0', 0], ['c0', 5], ['c1', 7]]);
    expect(out.rawFocalTrack!.map((k) => [k.id, k.time])).toEqual([['ra', 1], ['rc', 6]]);
    expect(out.manualOverrides!.map((o) => [o.id, o.startTime, o.endTime])).toEqual([['BtoC', 5, 7]]);
  });

  it('follows clips when gaps are closed', () => {
    const gapped = [clip('a', 2, 3), clip('c', 8, 4)];
    const out = moveFramingWithClips({ ...DEFAULT_CROP_FRAME, focalTrack: [kf('a', 2), kf('c', 9)] }, gapped, [
      clip('a', 0, 3),
      clip('c', 3, 4),
    ]);
    expect(out.focalTrack.map((k) => k.time)).toEqual([0, 4]);
  });

  it('leaves framing alone when only another track changed', () => {
    const withAudio = [...before, clip('m', 0, 4, 'A1')];
    expect(moveFramingWithClips(crop, withAudio, before)).toBe(crop);
  });
});
