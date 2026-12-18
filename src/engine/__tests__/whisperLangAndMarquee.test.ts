import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLOR_GRADE,
  DEFAULT_TRANSFORM,
  type CaptionWord,
  type TimelineClip,
} from '../../types/studio';
import {
  extractWhisperLangCodeFromToken,
  pickBestWhisperLanguageFromLogits,
  selectLanguageDetectionSamples,
} from '../localModelEngine';
import { computeMarqueeSelection, type TrackRowBounds } from '../timelineMarquee';

function makeClip(id: string, trackId: string, type: 'video' | 'audio', startTime: number, duration: number): TimelineClip {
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
    speed: 1,
    speedRamp: 'constant',
    transitionIn: 'none',
    transitionOut: 'none',
    fadeIn: 0,
    fadeOut: 0,
    volume: 1,
    audioFadeIn: 0,
    audioFadeOut: 0,
    color: { ...DEFAULT_COLOR_GRADE },
    transform: { ...DEFAULT_TRANSFORM },
  };
}

describe('Whisper spoken language auto-detection helpers', () => {
  it('parses Whisper language tokens cleanly', () => {
    expect(extractWhisperLangCodeFromToken('<|tr|>')).toBe('tr');
    expect(extractWhisperLangCodeFromToken('<|en|>')).toBe('en');
    expect(extractWhisperLangCodeFromToken('<|yue|>')).toBe('yue');
    expect(extractWhisperLangCodeFromToken('<|transcribe|>')).toBeNull();
    expect(extractWhisperLangCodeFromToken('plain')).toBeNull();
  });

  it('picks Turkish over English when Turkish language token logit is higher', () => {
    const logits = new Float32Array(51000).fill(-5);
    logits[50259] = 1.2; // <|en|>
    logits[50268] = 6.8; // <|tr|>
    logits[50261] = 0.5; // <|de|>
    // Non-language token with huge logit must be ignored by language softmax
    logits[100] = 99;

    const best = pickBestWhisperLanguageFromLogits(logits, [
      { code: 'en', tokenId: 50259 },
      { code: 'tr', tokenId: 50268 },
      { code: 'de', tokenId: 50261 },
    ]);

    expect(best).not.toBeNull();
    expect(best!.code).toBe('tr');
    expect(best!.prob).toBeGreaterThan(0.95);
    expect(best!.scores.en).toBeLessThan(0.05);
  });

  it('selects up to 3 representative speech windows across a long recording', () => {
    const sr = 16000;
    const pcm = new Float32Array(sr * 120); // 2 minutes
    const segs = [
      { startSec: 0.5, endSec: 0.9 }, // short jingle (< 1.2s)
      { startSec: 5, endSec: 12 },
      { startSec: 25, endSec: 34 },
      { startSec: 55, endSec: 65 },
      { startSec: 90, endSec: 102 },
    ];
    const samples = selectLanguageDetectionSamples(pcm, segs, sr);
    expect(samples).toHaveLength(3);
    expect(samples.every((s) => s.length >= sr * 1)).toBe(true);
  });
});

describe('timelineMarquee intersection engine', () => {
  const rows: TrackRowBounds[] = [
    { trackId: 'T1', type: 'caption', top: 0, bottom: 32 },
    { trackId: 'T2', type: 'translation', top: 32, bottom: 64 },
    { trackId: 'V1', type: 'video', top: 64, bottom: 132 },
    { trackId: 'A1', type: 'audio', top: 132, bottom: 184 },
    { trackId: 'A2', type: 'audio', top: 184, bottom: 236, locked: true },
  ];

  const clips: TimelineClip[] = [
    makeClip('v1', 'V1', 'video', 0, 5),
    makeClip('v2', 'V1', 'video', 6, 4),
    makeClip('a1', 'A1', 'audio', 1, 6),
    makeClip('a2_locked', 'A2', 'audio', 1, 6),
  ];

  const captions: CaptionWord[] = [
    { id: 'c1', text: 'Merhaba', startTime: 0.5, endTime: 1.5, censored: false },
    { id: 'c2', text: 'dünya', startTime: 2.0, endTime: 3.5, censored: false },
    { id: 'c3', text: 'sonra', startTime: 8.0, endTime: 9.0, censored: false },
  ];

  const translatedCaptions: CaptionWord[] = [
    { id: 't1', text: 'Hello', startTime: 0.5, endTime: 1.5, censored: false },
    { id: 't2', text: 'world', startTime: 2.0, endTime: 3.5, censored: false },
  ];

  it('selects intersecting video, audio, and subtitle segments together while skipping locked tracks', () => {
    // pxPerSec = 50 => x: 100..325px corresponds to t = 2.0s..6.5s; y: 10..220 covers T1, T2, V1, A1, A2(locked)
    const res = computeMarqueeSelection({
      box: { left: 100, right: 325, top: 10, bottom: 220 },
      rows,
      clips,
      captions,
      translatedCaptions,
      pxPerSec: 50,
    });

    expect(res.clipIds).toEqual(['v1', 'v2', 'a1']); // a2_locked skipped
    expect(res.captionIds).toEqual(['c2']);
    expect(res.translatedIds).toEqual(['t2']);
  });

  it('supports dragging bottom-right to top-left (reversed marquee coordinates)', () => {
    // Dragging strictly across T1 subtitle row from t=4s back to t=0.8s
    const res = computeMarqueeSelection({
      box: { left: 200, right: 40, top: 28, bottom: 4 },
      rows,
      clips,
      captions,
      translatedCaptions,
      pxPerSec: 50,
    });

    expect(res.clipIds).toEqual([]);
    expect(res.captionIds).toEqual(['c1', 'c2']);
    expect(res.translatedIds).toEqual([]);
  });
});
