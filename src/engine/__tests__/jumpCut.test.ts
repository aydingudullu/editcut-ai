import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../app/projectFactory';
import { DEFAULT_COLOR_GRADE, DEFAULT_TRANSFORM, type CaptionWord, type ProjectState, type TimelineClip } from '../../types/studio';
import { applyJumpCut, buildSpeechKeepRanges, clipsToSlice, remapTime } from '../jumpCut';

function word(id: string, start: number, end: number, extra: Partial<CaptionWord> = {}): CaptionWord {
  return { id, text: id, startTime: start, endTime: end, censored: false, ...extra };
}

function clip(id: string, extra: Partial<TimelineClip>): TimelineClip {
  return {
    id,
    assetId: 'a_video',
    trackId: 'V1',
    name: id,
    type: 'video',
    startTime: 0,
    duration: 10,
    sourceOffset: 0,
    sourceDuration: 10,
    color: { ...DEFAULT_COLOR_GRADE },
    speed: 1,
    speedRamp: 'constant',
    transform: { ...DEFAULT_TRANSFORM },
    transitionIn: 'fade',
    transitionOut: 'fade',
    fadeIn: 0.5,
    fadeOut: 0.5,
    volume: 1,
    audioFadeIn: 0.2,
    audioFadeOut: 0.2,
    ...extra,
  } as TimelineClip;
}

// Speech at 1–2s and 5–6s in a 10s video: three silences (0–1, 2–5, 6–10).
function project(extraClips: TimelineClip[] = []): ProjectState {
  const p = createEmptyProject('tr');
  return {
    ...p,
    clips: [
      clip('v', { linkGroupId: 'g1' }),
      clip('a', { type: 'audio', trackId: 'A1', linkGroupId: 'g1', audioMuted: false }),
      ...extraClips,
    ],
    captions: [word('w1', 1, 1.5), word('w2', 1.6, 2), word('w3', 5, 6)],
    translatedCaptions: [word('t1', 1, 2), word('t2', 5, 6)],
    markers: [{ id: 'm1', time: 5.5, label: 'gol', color: '#fff' }],
  };
}

let n = 0;
const makeId = () => `id${n++}`;

describe('buildSpeechKeepRanges', () => {
  it('pads words and merges short gaps', () => {
    const ranges = buildSpeechKeepRanges([word('a', 1, 1.5), word('b', 1.6, 2), word('c', 5, 6)]);
    expect(ranges).toHaveLength(2);
    expect(ranges[0].start).toBeCloseTo(0.92);
    expect(ranges[0].end).toBeCloseTo(2.08);
    expect(ranges[1].start).toBeCloseTo(4.92);
  });

  it('ignores words removed in text editing', () => {
    const ranges = buildSpeechKeepRanges([word('a', 1, 2), word('b', 5, 6, { cut: true })]);
    expect(ranges).toHaveLength(1);
  });
});

describe('remapTime', () => {
  it('moves times in silence to the next kept range', () => {
    const ranges = [
      { start: 1, end: 2 },
      { start: 5, end: 6 },
    ];
    expect(remapTime(0.5, ranges)).toBe(0);
    expect(remapTime(1.5, ranges)).toBe(0.5);
    expect(remapTime(3, ranges)).toBe(1);
    expect(remapTime(5.5, ranges)).toBe(1.5);
    expect(remapTime(9, ranges)).toBe(2);
  });
});

describe('applyJumpCut', () => {
  it('slices the video and its own audio at the silences and closes the gaps', () => {
    const res = applyJumpCut(project(), { makeId })!;
    const video = res.project.clips.filter((c) => c.type === 'video').sort((x, y) => x.startTime - y.startTime);
    expect(video).toHaveLength(2);
    expect(video[0].startTime).toBe(0);
    expect(video[0].sourceOffset).toBeCloseTo(0.92);
    expect(video[1].startTime).toBeCloseTo(video[0].duration, 2);
    expect(video[1].sourceOffset).toBeCloseTo(4.92);
    const audio = res.project.clips.filter((c) => c.trackId === 'A1');
    expect(audio).toHaveLength(2);
    // Each video piece stays linked to its own audio piece only.
    expect(new Set(video.map((c) => c.linkGroupId)).size).toBe(2);
    expect(audio.map((c) => c.linkGroupId).sort()).toEqual(video.map((c) => c.linkGroupId).sort());
    expect(res.removedSeconds).toBeGreaterThan(7);
  });

  it('keeps transitions and fades only on the outer ends and softens the seams', () => {
    const res = applyJumpCut(project(), { makeId })!;
    const video = res.project.clips.filter((c) => c.type === 'video').sort((x, y) => x.startTime - y.startTime);
    expect(video[0].transitionIn).toBe('fade');
    expect(video[0].transitionOut).toBe('none');
    expect(video[1].transitionIn).toBe('none');
    expect(video[1].transitionOut).toBe('fade');
    expect(video[0].audioFadeOut).toBeCloseTo(0.03);
    expect(video[1].audioFadeIn).toBeCloseTo(0.03);
  });

  it('moves music, text and overlays instead of chopping or deleting them', () => {
    const music = clip('music', { type: 'audio', trackId: 'A2', assetId: 'a_music', startTime: 0, duration: 10 });
    const title = clip('title', { type: 'text', trackId: 'V2', assetId: 'x', startTime: 3, duration: 1 });
    const res = applyJumpCut(project([music, title]), { makeId })!;
    const m = res.project.clips.filter((c) => c.assetId === 'a_music');
    expect(m).toHaveLength(1);
    expect(m[0].duration).toBe(10);
    const t = res.project.clips.find((c) => c.id === 'title');
    expect(t).toBeDefined();
    expect(t!.startTime).toBeCloseTo(1.16, 2);
  });

  it('leaves clips on locked tracks alone', () => {
    const p = project();
    p.tracks = p.tracks.map((t) => (t.id === 'A1' ? { ...t, locked: true } : t));
    expect(clipsToSlice(p).has('a')).toBe(false);
    const res = applyJumpCut(p, { makeId })!;
    expect(res.project.clips.find((c) => c.id === 'a')?.duration).toBe(10);
  });

  it('moves captions, translations and markers with the cut', () => {
    const res = applyJumpCut(project(), { makeId })!;
    const w3 = res.project.captions.find((w) => w.id === 'w3')!;
    expect(w3.startTime).toBeCloseTo(1.24, 2);
    const t2 = res.project.translatedCaptions.find((w) => w.id === 't2')!;
    expect(t2.startTime).toBeCloseTo(1.24, 2);
    expect(res.project.markers[0].time).toBeCloseTo(1.74, 2);
  });

  it('moves face-tracking keyframes on speech and drops the ones in removed silence', () => {
    const p = project();
    p.cropFrame = {
      ...p.cropFrame,
      focalTrack: [
        { time: 1.5, focalX: 0, focalY: 0, zoom: 1, activeSpeakerId: null, faces: [] },
        { time: 3.5, focalX: 0, focalY: 0, zoom: 1, activeSpeakerId: null, faces: [] },
        { time: 5.5, focalX: 0, focalY: 0, zoom: 1, activeSpeakerId: null, faces: [] },
      ],
    };
    const res = applyJumpCut(p, { makeId })!;
    expect(res.project.cropFrame.focalTrack.map((k) => k.time)).toEqual([0.58, 1.74]);
  });

  it('returns null without captions', () => {
    const p = project();
    p.captions = [];
    expect(applyJumpCut(p)).toBeNull();
  });
});
