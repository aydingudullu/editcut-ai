import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLOR_GRADE,
  DEFAULT_TRANSFORM,
  type TimelineClip,
  type TimelineTrack,
} from '../../types/studio';
import {
  clampTrimLeftStart,
  clampTrimRightEnd,
  clipsOverlap,
  closeTimelineGapsPreservingSync,
  resolveClipBatchPlacement,
  resolveNonOverlappingTrack,
} from '../timelineLayout';

function makeTrack(id: string, type: 'video' | 'audio' | 'caption', locked = false): TimelineTrack {
  return {
    id,
    name: id,
    type,
    muted: false,
    solo: false,
    locked,
    hidden: false,
    volume: 1,
    pan: 0,
  };
}

function makeClip(
  id: string,
  trackId: string,
  startTime: number,
  duration: number,
  type: TimelineClip['type'] = 'video'
): TimelineClip {
  return {
    id,
    assetId: `asset_${id}`,
    trackId,
    name: id,
    type,
    startTime,
    duration,
    sourceOffset: 0,
    sourceDuration: duration,
    color: { ...DEFAULT_COLOR_GRADE },
    speed: 1,
    speedRamp: 'constant',
    transform: { ...DEFAULT_TRANSFORM },
    transitionIn: 'none',
    transitionOut: 'none',
    fadeIn: 0,
    fadeOut: 0,
    volume: 1,
    audioMuted: false,
    audioFadeIn: 0,
    audioFadeOut: 0,
  };
}

describe('timelineLayout (CapCut-style non-overlapping placement)', () => {
  const baseTracks: TimelineTrack[] = [
    makeTrack('V2', 'video'),
    makeTrack('V1', 'video'),
    makeTrack('A1', 'audio'),
    makeTrack('A2', 'audio'),
    makeTrack('T1', 'caption'),
  ];

  it('treats flush adjacent clips as non-overlapping', () => {
    expect(clipsOverlap(0, 5, 5, 4)).toBe(false);
    expect(clipsOverlap(0, 5, 4.999, 4)).toBe(false);
    expect(clipsOverlap(0, 5, 4.9, 4)).toBe(true);
  });

  it('promotes a visual clip dragged onto an occupied V1 range up to V2', () => {
    const clips = [
      makeClip('vid1', 'V1', 0, 10, 'video'),
      makeClip('img1', 'V1', 10, 4, 'image'),
    ];

    const res = resolveClipBatchPlacement(
      baseTracks,
      clips,
      [{ clipId: 'img1', startTime: 3, trackId: 'V1' }],
      false
    );

    const vid1 = res.clips.find((c) => c.id === 'vid1')!;
    const img1 = res.clips.find((c) => c.id === 'img1')!;
    // Underlying V1 video keeps its exact untouched duration and position.
    expect(vid1.startTime).toBe(0);
    expect(vid1.duration).toBe(10);
    expect(vid1.trackId).toBe('V1');
    // Moved image cleanly lifts to V2 on top of V1.
    expect(img1.trackId).toBe('V2');
    expect(img1.startTime).toBe(3);
    expect(res.createdTracks).toHaveLength(0);
  });

  it('returns the clip back to V1 when dragged into an open gap on V1', () => {
    const clips = [
      makeClip('vid1', 'V1', 0, 10, 'video'),
      makeClip('img1', 'V2', 3, 4, 'image'),
    ];

    const res = resolveClipBatchPlacement(
      baseTracks,
      clips,
      [{ clipId: 'img1', startTime: 10, trackId: 'V1' }],
      true
    );

    expect(res.clips.find((c) => c.id === 'img1')!.trackId).toBe('V1');
  });

  it('creates V3 above V2 when both V1 and V2 are occupied at the target time', () => {
    const clips = [
      makeClip('vid1', 'V1', 0, 10, 'video'),
      makeClip('img1', 'V2', 2, 5, 'image'),
      makeClip('img2', 'V1', 12, 3, 'image'),
    ];

    const res = resolveClipBatchPlacement(
      baseTracks,
      clips,
      [{ clipId: 'img2', startTime: 3, trackId: 'V1' }],
      true
    );

    expect(res.createdTracks).toHaveLength(1);
    expect(res.createdTracks[0].id).toBe('V3');
    // V3 must be prepended at index 0 so compositor draws V3 on top of V2 and V1.
    expect(res.tracks[0].id).toBe('V3');
    expect(res.clips.find((c) => c.id === 'img2')!.trackId).toBe('V3');
  });

  it('stacks colliding audio clips downward onto A2 and creates A3 before captions when needed', () => {
    const clips = [
      makeClip('a1', 'A1', 0, 10, 'audio'),
      makeClip('a2', 'A2', 0, 10, 'audio'),
      makeClip('a3', 'A1', 12, 4, 'audio'),
    ];

    const res = resolveClipBatchPlacement(
      baseTracks,
      clips,
      [{ clipId: 'a3', startTime: 2, trackId: 'A1' }],
      true
    );

    expect(res.createdTracks).toHaveLength(1);
    expect(res.createdTracks[0].id).toBe('A3');
    expect(res.clips.find((c) => c.id === 'a3')!.trackId).toBe('A3');
    // Audio track inserted before caption track T1.
    const a3Idx = res.tracks.findIndex((t) => t.id === 'A3');
    const t1Idx = res.tracks.findIndex((t) => t.id === 'T1');
    expect(a3Idx).toBeGreaterThan(-1);
    expect(a3Idx).toBeLessThan(t1Idx);
  });

  it('promotes linked video+audio clips together without colliding on either lane', () => {
    const clips = [
      makeClip('v_base', 'V1', 0, 10, 'video'),
      makeClip('a_base', 'A1', 0, 10, 'audio'),
      makeClip('v_move', 'V1', 12, 4, 'video'),
      makeClip('a_move', 'A1', 12, 4, 'audio'),
    ];

    const res = resolveClipBatchPlacement(
      baseTracks,
      clips,
      [
        { clipId: 'v_move', startTime: 3, trackId: 'V1' },
        { clipId: 'a_move', startTime: 3, trackId: 'A1' },
      ],
      true
    );

    expect(res.clips.find((c) => c.id === 'v_move')!.trackId).toBe('V2');
    expect(res.clips.find((c) => c.id === 'a_move')!.trackId).toBe('A2');
  });

  it('skips locked upper video tracks when resolving collisions', () => {
    const lockedTracks = [
      makeTrack('V2', 'video', true),
      makeTrack('V1', 'video', false),
    ];
    const clips = [makeClip('v1', 'V1', 0, 10, 'video')];

    const res = resolveNonOverlappingTrack({
      tracks: lockedTracks,
      clips,
      desiredTrackId: 'V1',
      clipType: 'image',
      startTime: 2,
      duration: 4,
      allowCreateTrack: true,
    });

    expect(res.trackId).toBe('V3');
    expect(res.createdTrack?.id).toBe('V3');
  });

  it('clamps left and right trim edges against adjacent clips on the same track', () => {
    const clips = [
      makeClip('left', 'V1', 0, 5, 'video'),
      makeClip('mid', 'V1', 6, 4, 'video'),
      makeClip('right', 'V1', 12, 5, 'video'),
    ];
    const exclude = new Set(['mid']);

    // Expanding left edge past `left` clip end (5s) clamps to 5s.
    expect(
      clampTrimLeftStart({
        clips,
        trackId: 'V1',
        currentStart: 6,
        desiredStart: 3,
        excludeClipIds: exclude,
      })
    ).toBe(5);

    // Expanding right edge past `right` clip start (12s) clamps to 12s.
    expect(
      clampTrimRightEnd({
        clips,
        trackId: 'V1',
        currentEnd: 10,
        desiredEnd: 15,
        excludeClipIds: exclude,
      })
    ).toBe(12);
  });

  it('keeps V2 replay overlays locked over their underlying V1 clip when closing gaps', () => {
    const tracks = [
      makeTrack('V2', 'video'),
      makeTrack('V1', 'video'),
      makeTrack('A1', 'audio'),
    ];
    const clips: TimelineClip[] = [
      { ...makeClip('v1_open', 'V1', 0, 15, 'video'), linkGroupId: 'l1' },
      { ...makeClip('a1_open', 'A1', 0, 15, 'audio'), linkGroupId: 'l1' },
      // User shortened v1_open, leaving a 5s gap before v1_goal (starts at 20s)
      { ...makeClip('v1_goal', 'V1', 20, 30, 'video'), linkGroupId: 'l2' },
      { ...makeClip('a1_goal', 'A1', 20, 30, 'audio'), linkGroupId: 'l2' },
      // Replay overlay sits 12s into v1_goal (at 32s) and was extended to 10s
      makeClip('v2_rep', 'V2', 32, 10, 'video'),
    ];

    const closed = closeTimelineGapsPreservingSync(tracks, clips);
    const byId = new Map(closed.map((c) => [c.id, c]));

    expect(byId.get('v1_open')!.startTime).toBe(0);
    expect(byId.get('a1_open')!.startTime).toBe(0);
    expect(byId.get('v1_goal')!.startTime).toBe(15);
    expect(byId.get('a1_goal')!.startTime).toBe(15);
    // V2 shifts by the exact 5s gap closed before v1_goal (32 -> 27), NEVER jumping to 0!
    expect(byId.get('v2_rep')!.startTime).toBe(27);
    expect(byId.get('v2_rep')!.duration).toBe(10);
  });
});
