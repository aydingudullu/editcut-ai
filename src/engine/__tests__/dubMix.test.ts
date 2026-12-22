import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../app/projectFactory';
import { DEFAULT_COLOR_GRADE, DEFAULT_TRANSFORM, type ProjectState, type TimelineClip } from '../../types/studio';
import {
  applyExportAudioVersion,
  applyOriginalAudioHandling,
  dubAwareVolume,
  dubSpeechWindows,
  exportAudioVersionSuffix,
  hasDubClips,
  isDubClip,
  restorePreDubAudio,
  withOfflineDubsRestored,
} from '../dubMix';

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
    transitionIn: 'none',
    transitionOut: 'none',
    fadeIn: 0,
    fadeOut: 0,
    volume: 1,
    audioFadeIn: 0,
    audioFadeOut: 0,
    ...extra,
  } as TimelineClip;
}

const video = () => clip('v', { linkGroupId: 'g1', audioMuted: true });
const sourceAudio = () => clip('a', { type: 'audio', trackId: 'A1', linkGroupId: 'g1', volume: 0.9 });
const music = () => clip('m', { type: 'audio', trackId: 'A2', assetId: 'a_music', volume: 0.5 });
const title = () => clip('t', { type: 'text', trackId: 'T1', assetId: 'txt' });
const dub = () =>
  clip('d', { type: 'audio', trackId: 'A1', assetId: 'a_dub', name: 'ClipCut_Dublaj_x.wav', dubRole: 'dub' });

function dubbedProject(handling: 'mute' | 'duck'): ProjectState {
  const p = createEmptyProject('tr');
  return { ...p, clips: [...applyOriginalAudioHandling([video(), sourceAudio(), music(), title()], handling), dub()] };
}

const byId = (p: ProjectState, id: string) => p.clips.find((c) => c.id === id);

describe('dub clip detection', () => {
  it('knows marked dubs and older ones by file name', () => {
    expect(isDubClip(dub())).toBe(true);
    expect(isDubClip(clip('old', { type: 'audio', name: 'ClipCut_Dublaj_gemini_1200.wav' }))).toBe(true);
    expect(isDubClip(music())).toBe(false);
    expect(hasDubClips([video(), music()])).toBe(false);
  });
});

describe('applyOriginalAudioHandling', () => {
  it('mutes the original speech, remembers how it was and leaves music alone', () => {
    const [v, a, m, t] = applyOriginalAudioHandling([video(), sourceAudio(), music(), title()], 'mute');
    expect(a).toMatchObject({ audioMuted: true, volume: 0, preDubVolume: 0.9, preDubMuted: false });
    expect(m).toEqual(music());
    expect(v).toMatchObject({ preDubMuted: true });
    expect(t.preDubVolume).toBeUndefined();
  });

  it('ducks to 15% and keeps the first remembered level on a second dub', () => {
    const once = applyOriginalAudioHandling([sourceAudio()], 'duck');
    expect(once[0]).toMatchObject({ volume: 0.15, preDubVolume: 0.9 });
    const twice = applyOriginalAudioHandling(once, 'mute');
    expect(twice[0]).toMatchObject({ volume: 0, preDubVolume: 0.9 });
  });

  it('leaves dub clips and keep handling alone', () => {
    const clips = [sourceAudio(), dub()];
    expect(applyOriginalAudioHandling(clips, 'keep')).toBe(clips);
    expect(applyOriginalAudioHandling(clips, 'mute')[1]).toEqual(dub());
  });
});

describe('restorePreDubAudio', () => {
  it('puts volume and mute back and clears the markers', () => {
    const [a] = restorePreDubAudio(applyOriginalAudioHandling([sourceAudio()], 'mute'));
    expect(a.volume).toBe(0.9);
    expect(a.audioMuted).toBeFalsy();
    expect(a.preDubVolume).toBeUndefined();
    expect(a.preDubMuted).toBeUndefined();
  });
});

describe('applyExportAudioVersion', () => {
  it('returns the timeline untouched', () => {
    const p = dubbedProject('mute');
    expect(applyExportAudioVersion(p, 'timeline')).toBe(p);
  });

  it('original: drops the dub and restores the earlier mix', () => {
    const out = applyExportAudioVersion(dubbedProject('mute'), 'original');
    expect(byId(out, 'd')).toBeUndefined();
    expect(byId(out, 'a')).toMatchObject({ volume: 0.9 });
    expect(byId(out, 'a')?.audioMuted).toBeFalsy();
    expect(byId(out, 'm')).toMatchObject({ volume: 0.5 });
    expect(byId(out, 'v')?.audioMuted).toBe(true);
    expect(byId(out, 't')).toBeDefined();
  });

  it('dub: keeps the dub and music, silences only the original speech', () => {
    const out = applyExportAudioVersion(dubbedProject('duck'), 'dub');
    expect(byId(out, 'd')).toMatchObject({ volume: 1 });
    expect(byId(out, 'a')).toMatchObject({ audioMuted: true, volume: 0 });
    expect(byId(out, 'v')).toMatchObject({ audioMuted: true });
    expect(byId(out, 'm')).toMatchObject({ volume: 0.5 });
    expect(byId(out, 'm')?.audioMuted).toBeFalsy();
  });

  it('does nothing without a dub', () => {
    const p = { ...createEmptyProject('tr'), clips: [video(), sourceAudio()] };
    expect(applyExportAudioVersion(p, 'original')).toBe(p);
    expect(applyExportAudioVersion(p, 'dub')).toBe(p);
  });

  it('names the files apart', () => {
    expect(exportAudioVersionSuffix('original')).toBe('_orijinal');
    expect(exportAudioVersionSuffix('dub')).toBe('_dublaj');
    expect(exportAudioVersionSuffix('timeline')).toBe('');
  });
});

describe('an offline dub does not leave the video silent', () => {
  it('plays the muted original at its earlier level when the dub file is gone', () => {
    const p = dubbedProject('mute');
    const clips = withOfflineDubsRestored(p.clips, (id) => id !== 'a_dub');
    expect(clips.find((c) => c.id === 'd')).toBeUndefined();
    const audio = clips.find((c) => c.id === 'a')!;
    expect(audio.volume).toBe(0.9);
    expect(audio.audioMuted).toBeFalsy();
    // The video clip itself stays muted: its sound plays from the audio clip.
    expect(clips.find((c) => c.id === 'v')!.audioMuted).toBe(true);
  });

  it('keeps the dub mix while the dub can play', () => {
    const p = dubbedProject('mute');
    expect(withOfflineDubsRestored(p.clips, () => true)).toBe(p.clips);
  });
});

describe('ducked sound comes back between dubbed lines', () => {
  const line = (id: string, startTime: number, endTime: number) => ({
    id, text: id, captionText: id, startTime, endTime, placedStart: startTime, placedEnd: endTime, speedup: 1, voice: 0, take: 0,
  });
  const track = { assetId: 'a_dub', source: 'original' as const, sampleRate: 24000, voices: [], lines: [line('1', 1, 2), line('2', 3, 4), line('3', 8, 9)] };
  const windows = dubSpeechWindows([dub()], track);
  const [ducked] = applyOriginalAudioHandling([sourceAudio()], 'duck');

  it('joins lines with a short pause into one quiet stretch', () => {
    expect(windows).toEqual([{ start: 1, end: 4 }, { start: 8, end: 9 }]);
  });

  it('is quiet while the dub speaks and back at its level in a long pause', () => {
    expect(dubAwareVolume(ducked, 2.5, windows)).toBe(0.15);
    expect(dubAwareVolume(ducked, 6, windows)).toBeCloseTo(0.9);
    expect(dubAwareVolume(ducked, 4.15, windows)).toBeGreaterThan(0.15);
    expect(dubAwareVolume(ducked, 4.15, windows)).toBeLessThan(0.9);
  });

  it('never raises a muted clip or one that was not ducked', () => {
    const [muted] = applyOriginalAudioHandling([sourceAudio()], 'mute');
    expect(dubAwareVolume(muted, 6, windows)).toBe(0);
    expect(dubAwareVolume(music(), 2, windows)).toBe(0.5);
  });
});
