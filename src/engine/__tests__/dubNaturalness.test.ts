import { describe, expect, it } from 'vitest';
import {
  cutTimesBySilence,
  cutTimesFromAlignment,
  groupSegmentsIntoUtterances,
  memberSpans,
  neighbourTexts,
  pitchShiftSemitones,
  sliceAt,
  speakerSeed,
  timeStretchWsola,
} from '../dubNaturalness';
import type { DubbingSegment } from '../dubbingCatalog';

const seg = (index: number, startTime: number, endTime: number, text: string, speakerId?: string): DubbingSegment => ({
  index,
  startTime,
  endTime,
  text,
  speakerId,
});

describe('utterance grouping', () => {
  const segments = [
    seg(0, 0, 2, 'Merhaba.', 'spk_1'),
    seg(1, 2.3, 4, 'Bugün hava güzel.', 'spk_1'),
    seg(2, 4.2, 6, 'Katılıyorum.', 'spk_2'),
    seg(3, 6.1, 7, 'Evet.', 'spk_2'),
    seg(4, 9, 10, 'Uzun bir sessizlikten sonra.', 'spk_2'),
    seg(5, 10.2, 11, 'Farklı ses.', 'spk_2'),
  ];
  const keys = ['a', 'a', 'b', 'b', 'b', 'c'];

  it("joins a speaker's continuing speech and splits on speaker, long pause or voice change", () => {
    const u = groupSegmentsIntoUtterances(segments, keys);
    expect(u.map((x) => x.members)).toEqual([[0, 1], [2, 3], [4], [5]]);
    expect(u[0].text).toBe('Merhaba. Bugün hava güzel.');
    expect(u[1].startTime).toBe(4.2);
    expect(u[1].endTime).toBe(7);
  });

  it('respects the character cap', () => {
    const u = groupSegmentsIntoUtterances(segments, keys, { maxGapSec: 5, maxChars: 20, maxDurationSec: 60 });
    expect(u[0].members).toEqual([0]);
  });

  it('gives each utterance the same speaker’s neighbouring text as context', () => {
    const u = groupSegmentsIntoUtterances(segments, keys);
    expect(neighbourTexts(u, 1)).toEqual({ previousText: undefined, nextText: 'Uzun bir sessizlikten sonra.' });
    expect(neighbourTexts(u, 2).previousText).toBe('Katılıyorum. Evet.');
    expect(neighbourTexts(u, 0)).toEqual({ previousText: undefined, nextText: undefined });
  });

  it('gives a speaker the same seed every time and different speakers different seeds', () => {
    expect(speakerSeed('spk_1')).toBe(speakerSeed('spk_1'));
    expect(speakerSeed('spk_1')).not.toBe(speakerSeed('spk_2'));
    expect(speakerSeed('spk_1')).toBeLessThanOrEqual(4294967295);
  });
});

describe('splitting an utterance back into sentences', () => {
  const texts = ['Merhaba.', 'Nasılsın?'];
  const joined = texts.join(' ');
  const spans = memberSpans(texts);

  it('uses vendor character timestamps, even with an audio tag in front', () => {
    const sent = `[calm] ${joined}`;
    const characters = [...sent];
    const startTimes = characters.map((_, i) => i * 0.1);
    const endTimes = characters.map((_, i) => i * 0.1 + 0.1);
    const cuts = cutTimesFromAlignment({ characters, startTimes, endTimes }, joined, spans);
    // "Merhaba." ends at char 7+7=14 (end 1.5), "Nasılsın?" starts at char 16 (1.6).
    expect(cuts).toHaveLength(1);
    expect(cuts![0]).toBeCloseTo(1.55, 5);
  });

  it('returns null when the text cannot be found in the alignment', () => {
    expect(cutTimesFromAlignment({ characters: ['x'], startTimes: [0], endTimes: [0.1] }, joined, spans)).toBeNull();
  });

  it('cuts at the quiet gap when there are no timestamps', () => {
    const sr = 8000;
    const samples = new Float32Array(sr * 3);
    // speech 0–1.0s, silence 1.0–1.4s, speech 1.4–3.0s
    for (let i = 0; i < samples.length; i++) {
      const t = i / sr;
      if (t < 1.0 || t >= 1.4) samples[i] = 0.5 * Math.sin(2 * Math.PI * 200 * t);
    }
    const cuts = cutTimesBySilence(samples, sr, spans);
    expect(cuts[0]).toBeGreaterThanOrEqual(1.0);
    expect(cuts[0]).toBeLessThanOrEqual(1.4);
    const pieces = sliceAt(samples, sr, cuts);
    expect(pieces).toHaveLength(2);
    expect(pieces[0].length + pieces[1].length).toBe(samples.length);
  });
});

describe('pitch-preserving time stretch', () => {
  const sr = 24000;
  const freq = 220;
  const input = new Float32Array(sr);
  for (let i = 0; i < input.length; i++) input[i] = Math.sin((2 * Math.PI * freq * i) / sr);

  function zeroCrossFreq(x: Float32Array): number {
    const a = Math.floor(x.length * 0.2);
    const b = Math.floor(x.length * 0.8);
    let crossings = 0;
    for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) crossings++;
    return crossings / ((b - a) / sr);
  }

  it('shortens the clip by the factor and keeps the pitch', () => {
    const out = timeStretchWsola(input, 1.2, sr);
    expect(out.length).toBe(Math.round(input.length / 1.2));
    expect(Math.abs(zeroCrossFreq(out) - freq) / freq).toBeLessThan(0.03);
  });

  it('leaves the clip alone at factor 1 and for very short clips', () => {
    expect(timeStretchWsola(input, 1, sr)).toBe(input);
    const tiny = input.subarray(0, 100);
    expect(timeStretchWsola(tiny, 1.2, sr)).toBe(tiny);
  });

  it('shifts the pitch by semitones and keeps the length', () => {
    for (const n of [3, -3, 2, -1.5]) {
      const out = pitchShiftSemitones(input, n, sr);
      expect(out.length).toBe(input.length);
      const want = freq * Math.pow(2, n / 12);
      expect(Math.abs(zeroCrossFreq(out) - want) / want).toBeLessThan(0.03);
    }
  });

  it('leaves the clip alone at zero and clamps to three semitones', () => {
    expect(pitchShiftSemitones(input, 0, sr)).toBe(input);
    const big = pitchShiftSemitones(input, 12, sr);
    const want = freq * Math.pow(2, 3 / 12);
    expect(Math.abs(zeroCrossFreq(big) - want) / want).toBeLessThan(0.03);
  });
});
