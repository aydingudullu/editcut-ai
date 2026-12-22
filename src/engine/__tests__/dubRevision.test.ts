import { describe, expect, it } from 'vitest';
import type { CaptionWord, TimelineClip } from '../../types/studio';
import { buildAutoDubOptions } from '../projectDub';
import { groupCaptionWordsForDubbing } from '../dubbingCatalog';
import {
  assembleDubTrack,
  buildDubTrack,
  dubLineOptions,
  dubLineViews,
  DUB_SAMPLE_RATE as SR,
  isDubCut,
  readMonoWav16,
  replaceDubLine,
  swapDubClips,
  withDubVoice,
} from '../dubRevision';
import { MAX_CATCHUP_SPEEDUP } from '../dubNaturalness';
import { encodeMonoWavBlob } from '../transcriptDubbingEngine';

const tone = (sec: number, level: number) => new Float32Array(Math.round(sec * SR)).fill(level);
const word = (id: string, text: string, startTime: number, endTime: number): CaptionWord => ({
  id,
  text,
  startTime,
  endTime,
  censored: false,
});
const captions = [
  word('a', 'Birinci.', 0, 1),
  word('b', 'İkinci.', 3, 4),
  word('c', 'Üçüncü.', 6, 7),
];
const dubClip = (patch: Partial<TimelineClip> = {}): TimelineClip =>
  ({
    id: 'c1',
    assetId: 'dub1',
    type: 'audio',
    name: 'dub.wav',
    startTime: 0,
    duration: 8,
    sourceOffset: 0,
    sourceDuration: 8,
    speed: 1,
    dubRole: 'dub',
    ...patch,
  }) as TimelineClip;

function makeDub() {
  const segments = groupCaptionWordsForDubbing(captions);
  const { samples, placements } = assembleDubTrack([
    { segment: segments[0], samples: tone(1, 0.1) },
    { segment: segments[1], samples: tone(1, 0.2) },
    { segment: segments[2], samples: tone(1, 0.3) },
  ]);
  const options = buildAutoDubOptions('tr');
  const track = buildDubTrack({
    assetId: 'dub1',
    source: 'original',
    segments,
    placements,
    options: segments.map(() => ({ ...options, refAudioBase64: 'data:audio/wav;base64,AAAA' })),
  });
  return { samples, track };
}
const levelAt = (s: Float32Array, sec: number) => s[Math.round(sec * SR)];
const patch = { text: 'yeni', captionText: 'yeni', voice: 0, take: 1 };

describe('correcting one line of a dub', () => {
  it('stores each voice once and leaves the reference recording out', () => {
    const { track } = makeDub();
    expect(track.voices).toHaveLength(1);
    expect(JSON.stringify(track)).not.toContain('base64');
    expect(track.lines.map((l) => l.placedStart)).toEqual([0, 3, 6]);
  });

  it('changes only the corrected line', () => {
    const { track, samples } = makeDub();
    const res = replaceDubLine({ track, samples, lineId: 'dl_1', piece: tone(1.5, 0.5), patch });
    expect(levelAt(res.samples, 3.7)).toBeCloseTo(0.5);
    expect(levelAt(res.samples, 4.3)).toBeCloseTo(0.5);
    expect(res.samples.slice(0, SR)).toEqual(samples.slice(0, SR));
    expect(res.samples.slice(6 * SR, 7 * SR)).toEqual(samples.slice(6 * SR, 7 * SR));
    expect(res.movedLines).toBe(0);
    expect(res.lines[1]).toMatchObject({ text: 'yeni', take: 1, placedStart: 3 });
  });

  it('leaves no trace of a longer old reading', () => {
    const { track, samples } = makeDub();
    const res = replaceDubLine({ track, samples, lineId: 'dl_1', piece: tone(0.4, 0.5), patch });
    expect(levelAt(res.samples, 3.7)).toBe(0);
  });

  it('speeds a long reading up, then moves the next line instead of talking over it', () => {
    const { track, samples } = makeDub();
    const res = replaceDubLine({ track, samples, lineId: 'dl_1', piece: tone(6, 0.5), patch });
    expect(res.lines[1].speedup).toBeCloseTo(MAX_CATCHUP_SPEEDUP);
    expect(res.lines[2].placedStart).toBeGreaterThan(6.9);
    expect(res.lines[2].placedStart).toBeGreaterThanOrEqual(res.lines[1].placedEnd);
    expect(res.movedLines).toBe(1);
    const back = replaceDubLine({
      track: { ...track, lines: res.lines },
      samples: res.samples,
      lineId: 'dl_1',
      piece: tone(1, 0.5),
      patch,
    });
    expect(back.lines[2].placedStart).toBe(6);
  });

  it('never speeds a line past the limit over several corrections', () => {
    const { track, samples } = makeDub();
    let state = replaceDubLine({ track, samples, lineId: 'dl_1', piece: tone(6, 0.5), patch });
    for (let i = 0; i < 3; i++) {
      state = replaceDubLine({
        track: { ...track, lines: state.lines },
        samples: state.samples,
        lineId: 'dl_0',
        piece: tone(1, 0.1),
        patch,
      });
    }
    expect(state.lines[1].speedup).toBeLessThanOrEqual(MAX_CATCHUP_SPEEDUP + 0.0001);
  });

  it('reads back the WAV it wrote, sample for sample', async () => {
    const { samples } = makeDub();
    const once = readMonoWav16(await encodeMonoWavBlob(samples, SR).arrayBuffer())!;
    const twice = readMonoWav16(await encodeMonoWavBlob(once.samples, SR).arrayBuffer())!;
    expect(once.sampleRate).toBe(SR);
    expect(once.samples.length).toBe(samples.length);
    expect(twice.samples).toEqual(once.samples);
    expect(readMonoWav16(new ArrayBuffer(100))).toBeNull();
  });
});

describe('dub lines against the subtitle', () => {
  it('marks only the line whose subtitle was edited', () => {
    const { track } = makeDub();
    expect(dubLineViews(track, [dubClip()], captions).some((v) => v.stale)).toBe(false);
    const edited = captions.map((w) => (w.id === 'b' ? { ...w, text: 'Değişti.' } : w));
    const views = dubLineViews(track, [dubClip()], edited);
    expect(views.map((v) => v.stale)).toEqual([false, true, false]);
    expect(views[1]).toMatchObject({ captionText: 'Değişti.', captionWordIds: ['b'] });
  });

  it('follows the dub after a cut on the timeline', () => {
    const { track } = makeDub();
    // Seconds 1.5–2.5 were removed, so everything after plays one second earlier.
    const clips = [
      dubClip({ duration: 1.5 }),
      dubClip({ id: 'c2', startTime: 1.5, sourceOffset: 2.5, duration: 5.5 }),
    ];
    const shifted = captions.map((w) => (w.id === 'a' ? w : { ...w, startTime: w.startTime - 1, endTime: w.endTime - 1 }));
    const views = dubLineViews(track, clips, shifted);
    expect(views.map((v) => v.timelineStart)).toEqual([0, 2, 5]);
    expect(views.some((v) => v.stale)).toBe(false);
    expect(isDubCut(track, clips)).toBe(true);
    const swapped = swapDubClips(clips, 'dub1', { assetId: 'dub2', name: 'n', duration: 9 });
    expect(swapped.map((c) => [c.assetId, c.duration])).toEqual([
      ['dub2', 1.5],
      ['dub2', 6.5],
    ]);
  });

  it('shows no lines once the dub is off the timeline', () => {
    expect(dubLineViews(makeDub().track, [], captions)).toEqual([]);
  });
});

describe('voice of a corrected line', () => {
  it('keeps the voice, and applies only what the user changed', () => {
    const { track } = makeDub();
    const line = track.lines[0];
    const same = dubLineOptions({ track, line, take: 1 });
    expect(same).toMatchObject({ provider: 'edge', edgeVoiceId: 'tr-TR-AhmetNeural', emotion: 'neutral' });
    const other = dubLineOptions({
      track,
      line,
      take: 1,
      override: { provider: 'edge', voiceId: 'tr-TR-EmelNeural', emotion: 'cheerful' },
    });
    expect(other).toMatchObject({ edgeVoiceId: 'tr-TR-EmelNeural', emotion: 'cheerful' });
    const added = withDubVoice(track.voices, other);
    expect(added.index).toBe(1);
    expect(withDubVoice(added.voices, other).voices).toHaveLength(2);
  });

  it('gives a browser voice another seed on every take', () => {
    const { track } = makeDub();
    const local = {
      ...track,
      voices: [{ ...track.voices[0], provider: 'clipcut_local' as const, model: 'ema-lightning-tr', localSeed: 42 }],
    };
    const seeds = [1, 2, 3].map((take) => dubLineOptions({ track: local, line: local.lines[0], take }).localSeed);
    expect(new Set([42, ...seeds]).size).toBe(4);
  });
});
