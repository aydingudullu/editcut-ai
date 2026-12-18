import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../app/projectFactory';
import { DEFAULT_COLOR_GRADE, DEFAULT_TRANSFORM, type CaptionWord, type ProjectState, type TimelineClip } from '../../types/studio';
import {
  applyJumpCut,
  buildSpeechKeepRanges,
  clipsToSlice,
  JUMP_CUT_DEFAULTS,
  refineKeepRangesWithEnergy,
  remapTime,
} from '../jumpCut';
import type { EnergyEnvelope } from '../speechEnergy';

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
    const ranges = buildSpeechKeepRanges([word('a', 1, 1.5), word('b', 1.6, 2), word('c', 5, 6)], { pad: 0.08 });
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
    const res = applyJumpCut(project(), { makeId, pad: 0.08 })!;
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
    const res = applyJumpCut(project(), { makeId, pad: 0.08 })!;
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
    const res = applyJumpCut(project([music, title]), { makeId, pad: 0.08 })!;
    const m = res.project.clips.filter((c) => c.assetId === 'a_music');
    expect(m).toHaveLength(1);
    expect(m[0].duration).toBe(10);
    const t = res.project.clips.find((c) => c.id === 'title');
    expect(t).toBeDefined();
    expect(t!.startTime).toBeCloseTo(1.16, 2);
  });

  it('cuts a dub along with the video so it keeps matching the captions', () => {
    const dub = clip('dub', {
      type: 'audio',
      trackId: 'A2',
      assetId: 'a_dub',
      name: 'ClipCut_Dublaj_x.wav',
      dubRole: 'dub',
      startTime: 0,
      duration: 10,
    });
    const res = applyJumpCut(project([dub]), { makeId, pad: 0.08 })!;
    const video = res.project.clips.filter((c) => c.type === 'video').sort((x, y) => x.startTime - y.startTime);
    const dubs = res.project.clips.filter((c) => c.assetId === 'a_dub').sort((x, y) => x.startTime - y.startTime);
    expect(dubs).toHaveLength(video.length);
    dubs.forEach((d, i) => {
      expect(d.startTime).toBeCloseTo(video[i].startTime, 3);
      expect(d.sourceOffset).toBeCloseTo(video[i].sourceOffset, 3);
      expect(d.duration).toBeCloseTo(video[i].duration, 3);
    });
  });

  it('slices unlinked or separate speech audio on A1 together with video so audio never outlasts video', () => {
    const p = createEmptyProject('tr');
    p.clips = [
      clip('v', { assetId: 'a_video', trackId: 'V1', duration: 10, linkGroupId: undefined }),
      clip('voice', { type: 'audio', assetId: 'a_external_voice', trackId: 'A1', duration: 10, linkGroupId: undefined }),
    ];
    p.captions = [word('w1', 1, 1.5), word('w2', 1.6, 2), word('w3', 5, 6)];
    const res = applyJumpCut(p, { makeId, pad: 0.08 })!;
    const video = res.project.clips.filter((c) => c.type === 'video').sort((x, y) => x.startTime - y.startTime);
    const voice = res.project.clips.filter((c) => c.type === 'audio').sort((x, y) => x.startTime - y.startTime);
    expect(voice).toHaveLength(video.length);
    const videoEnd = Math.max(...video.map((c) => c.startTime + c.duration));
    const voiceEnd = Math.max(...voice.map((c) => c.startTime + c.duration));
    expect(voiceEnd).toBeCloseTo(videoEnd, 3);
    voice.forEach((a, i) => {
      expect(a.startTime).toBeCloseTo(video[i].startTime, 3);
      expect(a.duration).toBeCloseTo(video[i].duration, 3);
      expect(a.sourceOffset).toBeCloseTo(video[i].sourceOffset, 3);
    });
  });

  it('slices mic and TTS voiceover clips even when placed on A2, while still keeping music on A2 whole', () => {
    const mic = clip('mic', {
      type: 'audio',
      trackId: 'A2',
      assetId: 'asset_mic_123',
      name: 'ClipCut_Mikrofon_120000.webm',
      duration: 10,
    });
    const tts = clip('tts', {
      type: 'audio',
      trackId: 'A2',
      assetId: 'asset_tts_456',
      name: 'Voiceover.wav',
      duration: 10,
    });
    const res = applyJumpCut(project([mic, tts]), { makeId, pad: 0.08 })!;
    const video = res.project.clips.filter((c) => c.type === 'video');
    expect(res.project.clips.filter((c) => c.assetId === 'asset_mic_123')).toHaveLength(video.length);
    expect(res.project.clips.filter((c) => c.assetId === 'asset_tts_456')).toHaveLength(video.length);
  });

  it('supports silence cutting on audio-only timelines (A1 without video)', () => {
    const p = createEmptyProject('tr');
    p.clips = [clip('a_only', { type: 'audio', assetId: 'a_podcast', trackId: 'A1', duration: 10 })];
    p.captions = [word('w1', 1, 2), word('w2', 5, 6)];
    const res = applyJumpCut(p, { makeId, pad: 0.08 })!;
    const pieces = res.project.clips.filter((c) => c.type === 'audio');
    expect(pieces).toHaveLength(2);
    expect(res.removedSeconds).toBeGreaterThan(7);
  });

  it('leaves clips on locked tracks alone', () => {
    const p = project();
    p.tracks = p.tracks.map((t) => (t.id === 'A1' ? { ...t, locked: true } : t));
    expect(clipsToSlice(p).has('a')).toBe(false);
    const res = applyJumpCut(p, { makeId, pad: 0.08 })!;
    expect(res.project.clips.find((c) => c.id === 'a')?.duration).toBe(10);
  });

  it('moves captions, translations and markers with the cut', () => {
    const res = applyJumpCut(project(), { makeId, pad: 0.08 })!;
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
    const res = applyJumpCut(p, { makeId, pad: 0.08 })!;
    expect(res.project.cropFrame.focalTrack.map((k) => k.time)).toEqual([0.58, 1.74]);
  });

  it('returns null without captions', () => {
    const p = project();
    p.captions = [];
    expect(applyJumpCut(p)).toBeNull();
  });
});

// Loudness envelope helper: speech (-20 dB) in the given spans, room tone
// (-60 dB) elsewhere, at 10 ms per frame.
function envelope(total: number, voiced: Array<[number, number]>): EnergyEnvelope {
  const hop = 0.01;
  const db = new Float32Array(Math.round(total / hop)).fill(-60);
  for (const [s, e] of voiced) {
    for (let f = Math.round(s / hop); f < Math.round(e / hop); f++) db[f] = -20;
  }
  return { start: 0, hop, db };
}

describe('silence cut keeps whole words (speech was cut off mid-word)', () => {
  it('keeps more air after a word than before it by default', () => {
    const [r] = buildSpeechKeepRanges([word('a', 1, 2)]);
    expect(r.start).toBeCloseTo(1 - JUMP_CUT_DEFAULTS.padBefore);
    expect(r.end).toBeCloseTo(2 + JUMP_CUT_DEFAULTS.padAfter);
    expect(JUMP_CUT_DEFAULTS.padAfter).toBeGreaterThan(0.08);
  });

  it('gives words with guessed timing extra room', () => {
    const [heard] = buildSpeechKeepRanges([word('a', 1, 2, { timing: 'asr' })]);
    const [guessed] = buildSpeechKeepRanges([word('a', 1, 2, { timing: 'estimated' })]);
    expect(guessed.end).toBeGreaterThan(heard.end);
    expect(guessed.start).toBeLessThan(heard.start);
  });

  it('follows the voice past an early word end from speech-to-text', () => {
    // The transcript says the word ends at 2.0 s; the voice really runs to 2.5 s.
    const words = [word('a', 1, 2), word('b', 6, 7)];
    const energy = envelope(10, [[1, 2.5], [6, 7]]);
    const plain = buildSpeechKeepRanges(words);
    const refined = buildSpeechKeepRanges(words, { energy });
    expect(plain[0].end).toBeLessThan(2.5);
    expect(refined[0].end).toBeGreaterThanOrEqual(2.5);
    expect(refined[0].end).toBeLessThan(2.7);
  });

  it('follows the voice back before an early-reported word start', () => {
    const energy = envelope(10, [[0.7, 2], [6, 7]]);
    const refined = buildSpeechKeepRanges([word('a', 1, 2), word('b', 6, 7)], { energy });
    expect(refined[0].start).toBeLessThanOrEqual(0.7);
  });

  it('keeps a voiced stretch the transcript missed', () => {
    // Words at 1–2 s and 4–5 s, someone also talks at 2–4 s without captions.
    const words = [word('a', 1, 2), word('b', 4, 5)];
    const energy = envelope(8, [[1, 5]]);
    expect(buildSpeechKeepRanges(words)).toHaveLength(2);
    expect(buildSpeechKeepRanges(words, { energy })).toHaveLength(1);
  });

  it('still cuts a real silence', () => {
    const energy = envelope(10, [[1, 2], [6, 7]]);
    const refined = buildSpeechKeepRanges([word('a', 1, 2), word('b', 6, 7)], { energy });
    expect(refined).toHaveLength(2);
    expect(refined[0].end).toBeLessThan(2.5);
    expect(refined[1].start).toBeGreaterThan(5.6);
  });

  it('leaves the ranges alone when speech and silence sound the same', () => {
    const flat: EnergyEnvelope = { start: 0, hop: 0.01, db: new Float32Array(1000).fill(-25) };
    const words = [word('a', 1, 2), word('b', 6, 7)];
    expect(refineKeepRangesWithEnergy(buildSpeechKeepRanges(words), flat)).toEqual(buildSpeechKeepRanges(words));
  });

  it('never makes a range shorter than the padded words', () => {
    const words = [word('a', 1, 2), word('b', 6, 7)];
    const energy = envelope(10, [[1.2, 1.4]]);
    const plain = buildSpeechKeepRanges(words);
    const refined = buildSpeechKeepRanges(words, { energy });
    refined.forEach((r, i) => {
      expect(r.start).toBeLessThanOrEqual(plain[i].start);
      expect(r.end).toBeGreaterThanOrEqual(plain[i].end);
    });
  });
});

describe('silence cut pieces tile the timeline (black or doubled frames at seams)', () => {
  it('ends every piece exactly where the next one starts', () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const words: CaptionWord[] = [];
    let t = 0.3;
    for (let i = 0; i < 60; i++) {
      const len = 0.17 + rnd() * 0.4;
      words.push(word(`w${i}`, Number(t.toFixed(4)), Number((t + len).toFixed(4))));
      t += len + (rnd() < 0.4 ? 0.7 + rnd() * 1.3 : 0.05 + rnd() * 0.1);
    }
    const p = project();
    p.clips = [clip('v', { duration: t + 1, sourceDuration: t + 1, linkGroupId: 'g1' })];
    p.captions = words;
    p.translatedCaptions = [];
    const res = applyJumpCut(p, { makeId })!;
    const video = res.project.clips.filter((c) => c.type === 'video').sort((x, y) => x.startTime - y.startTime);
    expect(video.length).toBeGreaterThan(5);
    for (let i = 1; i < video.length; i++) {
      const prevEnd = Number((video[i - 1].startTime + video[i - 1].duration).toFixed(3));
      expect(prevEnd).toBe(video[i].startTime);
    }
  });

  it('puts every caption word inside the piece that plays it', () => {
    const res = applyJumpCut(project(), { makeId })!;
    const video = res.project.clips.filter((c) => c.type === 'video');
    for (const w of res.project.captions) {
      const piece = video.find((c) => w.startTime >= c.startTime && w.endTime <= c.startTime + c.duration + 1e-9);
      expect(piece, w.id).toBeDefined();
      // Same source moment before and after the cut.
      const orig = project().captions.find((x) => x.id === w.id)!;
      expect(piece!.sourceOffset + (w.startTime - piece!.startTime)).toBeCloseTo(orig.startTime, 3);
    }
  });
});
