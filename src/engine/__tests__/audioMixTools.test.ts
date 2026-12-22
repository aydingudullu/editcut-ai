import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../app/projectFactory';
import { DEFAULT_COLOR_GRADE, DEFAULT_TRANSFORM, type ProjectState, type TimelineClip } from '../../types/studio';
import {
  applyBalance,
  balanceGroups,
  beatsOnTimeline,
  clipFadeGain,
  cutV1OnBeats,
  detachClipAudio,
  findMusicClips,
  measureLufs,
  pickBeatSource,
  placeAddedMedia,
} from '../audioMixTools';
import { applyAutoDuckMusic, applyEnhanceSpeech } from '../editorCommandsEngine';
import { voiceClarityIir, voiceClarityParams } from '../voiceClarity';

function clip(o: Partial<TimelineClip>): TimelineClip {
  return {
    id: 'c', assetId: 'a', trackId: 'V1', name: 'c', type: 'video', startTime: 0, duration: 10, sourceOffset: 0,
    sourceDuration: 10, color: { ...DEFAULT_COLOR_GRADE }, speed: 1, speedRamp: 'constant',
    transform: { ...DEFAULT_TRANSFORM }, transitionIn: 'none', transitionOut: 'none', fadeIn: 0, fadeOut: 0,
    volume: 1, audioFadeIn: 0, audioFadeOut: 0, ...o,
  };
}
const project = (clips: TimelineClip[], o: Partial<ProjectState> = {}): ProjectState => ({
  ...createEmptyProject('tr'),
  clips,
  ...o,
});
const word = (startTime: number, endTime: number) => ({ id: `w${startTime}`, text: 'söz', startTime, endTime, censored: false });
const videoWithSound = [
  clip({ id: 'v', assetId: 'vid', linkGroupId: 'l', audioMuted: true }),
  clip({ id: 'va', assetId: 'vid', type: 'audio', trackId: 'A1', linkGroupId: 'l' }),
];
const music = (o: Partial<TimelineClip> = {}) => clip({ id: 'm', assetId: 'mus', type: 'audio', trackId: 'A2', ...o });

/** Volume of the music at a timeline time, fades included. */
function levelAt(clips: TimelineClip[], t: number): number {
  const c = clips.find((x) => x.assetId === 'mus' && t >= x.startTime && t < x.startTime + x.duration);
  return c ? c.volume * clipFadeGain(c, t - c.startTime) : 0;
}

describe('auto duck', () => {
  const words = { captions: [word(3, 5), word(8, 9)] };

  it('never raises the music and never drops it to silence', () => {
    const res = applyAutoDuckMusic(project([...videoWithSound, music({ volume: 0.15 })], words), { duckLevel: 0.22 });
    expect(res.duckedCount).toBe(2);
    for (let t = 0; t < 9.99; t += 0.01) {
      const level = levelAt(res.project.clips, t);
      expect(level).toBeLessThanOrEqual(0.1501);
      expect(level).toBeGreaterThanOrEqual(0.032);
    }
    expect(levelAt(res.project.clips, 4)).toBeCloseTo(0.033, 3);
    expect(levelAt(res.project.clips, 6.5)).toBeCloseTo(0.15, 3);
  });

  it('starts from the whole clip when it runs again', () => {
    const start = project([...videoWithSound, music({ volume: 0.5, audioFadeIn: 1, audioFadeOut: 1 })], words);
    const once = applyAutoDuckMusic(start, { duckLevel: 0.2 }).project;
    const twice = applyAutoDuckMusic(once, { duckLevel: 0.4 }).project;
    expect(twice.clips.length).toBe(once.clips.length);
    expect(levelAt(twice.clips, 4)).toBeCloseTo(0.2, 3);
    expect(levelAt(twice.clips, 6.5)).toBeCloseTo(0.5, 3);
    expect(levelAt(twice.clips, 0.5)).toBeCloseTo(0.25, 3);
    expect(levelAt(twice.clips, 9.75)).toBeCloseTo(0.125, 3);
  });

  it('uses the linked sound when there are no captions, and says what is missing', () => {
    const res = applyAutoDuckMusic(project([...videoWithSound, music({ duration: 20 })]));
    expect(res).toMatchObject({ duckedCount: 1, fromCaptions: false });
    expect(applyAutoDuckMusic(project(videoWithSound, words)).reason).toBe('no_music');
    expect(applyAutoDuckMusic(project([music()])).reason).toBe('no_speech');
  });
});

describe('which clip is music', () => {
  it('leaves out video sound, voices and effects', () => {
    const others = [
      ...videoWithSound,
      clip({ id: 'mic', assetId: 'asset_mic_1', type: 'audio', trackId: 'A1' }),
      clip({ id: 'sfx', assetId: 'boom', type: 'audio', trackId: 'A3' }),
    ];
    expect(findMusicClips(others)).toEqual([]);
    expect(findMusicClips([...others, music({ trackId: 'A1' })]).map((c) => c.id)).toEqual(['m']);
    // A podcast: the only audio on A1 is the voice.
    expect(findMusicClips([music({ trackId: 'A1' })])).toEqual([]);
  });
});

describe('adding a file with +', () => {
  it('puts music under the picture and keeps voices and videos in line', () => {
    const p = project(videoWithSound);
    const add = (id: string, type: 'audio' | 'video', to = p) => placeAddedMedia(to, { id, type });
    expect(add('mus', 'audio')).toEqual({ trackId: 'A2', startTime: 0 });
    expect(add('mus2', 'audio', project([...videoWithSound, music({ duration: 4 })]))).toEqual({ trackId: 'A2', startTime: 4 });
    expect(add('asset_mic_1', 'audio')).toEqual({ trackId: 'A1', startTime: 10 });
    expect(add('vid2', 'video')).toEqual({ trackId: 'V1', startTime: 10 });
    expect(add('voice', 'audio', project([]))).toEqual({ trackId: 'A1', startTime: 0 });
  });
});

describe('detach audio', () => {
  it('only unlinks a video that already has its sound beside it', () => {
    const res = detachClipAudio(project(videoWithSound), 'v');
    expect(res.outcome).toBe('unlinked');
    expect(res.project.clips).toHaveLength(2);
    expect(res.project.clips.every((c) => c.linkGroupId === undefined)).toBe(true);
    expect(detachClipAudio(res.project, 'v').outcome).toBe('already_separate');
  });

  it('makes one audio clip for a video with embedded sound', () => {
    const res = detachClipAudio(project([clip({ id: 'v' })]), 'v');
    expect(res.outcome).toBe('detached');
    expect(res.project.clips.map((c) => [c.type, Boolean(c.audioMuted)])).toEqual([['video', true], ['audio', false]]);
    expect(detachClipAudio(res.project, null).outcome).toBe('no_video');
  });
});

describe('cut to beat', () => {
  it('listens to the music, not to the video', () => {
    const clips = [...videoWithSound, music()];
    expect(pickBeatSource(clips, null, () => true)).toMatchObject({ assetId: 'mus', isVideoSound: false });
    expect(pickBeatSource(clips, 'va', () => true)?.assetId).toBe('vid');
    expect(pickBeatSource(videoWithSound, null, () => true)).toMatchObject({ assetId: 'vid', isVideoSound: true });
  });

  it('places beats where the used part of the music plays', () => {
    expect(beatsOnTimeline([1, 5, 6, 30], [music({ startTime: 10, sourceOffset: 4, duration: 5, speed: 2 })])).toEqual([10.5, 11]);
  });

  it('cuts the linked sound together with the picture', () => {
    const { clips, cuts } = cutV1OnBeats(videoWithSound, [2, 2.5, 4]);
    expect(cuts).toBe(2);
    for (const type of ['video', 'audio']) {
      expect(clips.filter((c) => c.type === type).map((c) => [c.startTime, c.sourceOffset])).toEqual([[0, 0], [2, 2], [4, 4]]);
    }
    expect(new Set(clips.map((c) => c.linkGroupId)).size).toBe(3);
  });
});

describe('auto balance', () => {
  const sr = 48000;
  const sine = (amp: number, sec = 3) => Float32Array.from({ length: sr * sec }, (_, i) => amp * Math.sin((2 * Math.PI * 997 * i) / sr));

  it('measures the BS.1770 reference tone and ignores pauses', () => {
    const tone = sine(1);
    const silent = new Float32Array(tone.length);
    expect(measureLufs([tone, silent], sr, [{ start: 0, end: 3 }])).toBeCloseTo(-3.01, 1);
    const withPause = new Float32Array(sr * 9);
    withPause.set(sine(0.1), 0);
    expect(measureLufs([withPause, withPause], sr, [{ start: 0, end: 9 }])).toBeCloseTo(-20, 0);
    expect(measureLufs([silent], sr, [{ start: 0, end: 3 }])).toBeNull();
  });

  it('keeps music under speech and does not touch effects or muted clips', () => {
    const ducked = applyAutoDuckMusic(
      project([...videoWithSound, music({ volume: 0.5 }), clip({ id: 'sfx', assetId: 'b', type: 'audio', trackId: 'A3', volume: 0.75 })], {
        captions: [word(3, 5)],
      }),
      { duckLevel: 0.2 }
    ).project.clips;
    const groups = balanceGroups(ducked);
    expect(groups.map((g) => [g.assetId, g.role])).toEqual([['vid', 'speech'], ['mus', 'music']]);
    const out = applyBalance(ducked, groups.map((g) => ({ ...g, lufs: -20 })), -14);
    expect(out.find((c) => c.id === 'va')?.volume).toBeCloseTo(2, 2);
    expect(out.find((c) => c.id === 'sfx')?.volume).toBe(0.75);
    expect(out.find((c) => c.id === 'v')?.volume).toBe(1);
    expect(levelAt(out, 1)).toBeCloseTo(0.45, 2);
    expect(levelAt(out, 4)).toBeCloseTo(0.09, 2);
  });
});

describe('voice clarity', () => {
  it('gives back the earlier volume and loudness target when turned off', () => {
    const start = project([clip({ id: 'v', volume: 0.6 })], { targetLufs: -16 });
    const on = applyEnhanceSpeech(applyEnhanceSpeech(start, new Set(['v']), { preset: 'studio' }), new Set(['v']), { preset: 'broadcast' });
    expect(on.targetLufs).toBe(-23);
    expect(on.clips[0].volume).toBeCloseTo(0.672, 3);
    const off = applyEnhanceSpeech(on, new Set(['v']), { preset: 'off' });
    expect(off.targetLufs).toBe(-16);
    expect(off.clips[0].volume).toBe(0.6);
  });

  it('is the same filter in the player and the export', () => {
    const p = voiceClarityParams('studio', 48000)!;
    const { feedforward: b, feedback: a } = voiceClarityIir(p);
    let hpIn = 0, hpOut = 0, lp = 0;
    const x = [0, 0, 0], y = [0, 0, 0];
    for (let i = 0; i < 400; i++) {
      const s = Math.sin(i * 0.3) + 0.5 * Math.sin(i * 1.7);
      hpOut = p.lowCut * (hpOut + s - hpIn);
      hpIn = s;
      lp = p.presenceSplit * lp + (1 - p.presenceSplit) * hpOut;
      x.unshift(s);
      x.pop();
      y.unshift(b[0] * x[0] + b[1] * x[1] + b[2] * x[2] - a[1] * y[0] - a[2] * y[1]);
      y.pop();
      expect(y[0]).toBeCloseTo(hpOut + (hpOut - lp) * p.presenceGain, 9);
    }
  });
});
