import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../app/projectFactory';
import { DEFAULT_COLOR_GRADE, DEFAULT_TRANSFORM, type CaptionWord, type TimelineClip } from '../../types/studio';
import {
  clipEditList,
  editListForAsset,
  isSingleStretch,
  sourceSpan,
  sourceToTimeline,
  subtitleWordsOnTimeline,
  timelineToSource,
  wordsSourceToTimeline,
  wordsTimelineToSource,
} from '../editList';
import { applyJumpCut } from '../jumpCut';

function word(id: string, start: number, end: number): CaptionWord {
  return { id, text: id, startTime: start, endTime: end, censored: false };
}

function clip(id: string, extra: Partial<TimelineClip>): TimelineClip {
  return {
    id,
    assetId: 'vid',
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

// A 10 s file cut to two pieces: file 1–2 s plays at 0–1, file 5–6 s at 1–2.
const cut = [
  clip('p1', { startTime: 0, duration: 1, sourceOffset: 1 }),
  clip('p1a', { type: 'audio', trackId: 'A1', startTime: 0, duration: 1, sourceOffset: 1 }),
  clip('p2', { startTime: 1, duration: 1, sourceOffset: 5 }),
];

describe('editListForAsset', () => {
  it('lists the video pieces of one file in timeline order', () => {
    const segs = editListForAsset([cut[2], cut[0], cut[1]], 'vid');
    expect(segs.map((s) => [s.timelineStart, s.sourceStart])).toEqual([
      [0, 1],
      [1, 5],
    ]);
    expect(isSingleStretch(segs)).toBe(false);
    expect(sourceSpan(segs)).toEqual({ start: 1, end: 6 });
  });

  it('treats an uncut clip, even split in two, as one stretch', () => {
    const split = [
      clip('a', { startTime: 2, duration: 3, sourceOffset: 4 }),
      clip('b', { startTime: 5, duration: 2, sourceOffset: 7 }),
    ];
    expect(isSingleStretch(editListForAsset(split, 'vid'))).toBe(true);
  });

  it('accounts for clip speed', () => {
    const segs = editListForAsset([clip('f', { startTime: 3, duration: 2, sourceOffset: 1, speed: 2 })], 'vid');
    expect(sourceToTimeline(3, segs)).toBeCloseTo(4);
    expect(timelineToSource(4, segs)).toBeCloseTo(3);
  });
});

describe('words between the file clock and the cut timeline', () => {
  const segs = editListForAsset(cut, 'vid');

  it('puts file-timed words on the piece that plays them', () => {
    const out = wordsSourceToTimeline([word('a', 1.2, 1.6), word('b', 5.1, 5.5)], segs);
    expect(out.map((w) => [w.startTime, w.endTime])).toEqual([
      [0.2, 0.6],
      [1.1, 1.5],
    ]);
  });

  it('drops words that fall wholly in a removed silence', () => {
    const out = wordsSourceToTimeline([word('gone', 3, 3.5), word('kept', 5.2, 5.4)], segs);
    expect(out.map((w) => w.id)).toEqual(['kept']);
  });

  it('trims a word that runs over a cut to the piece that plays it', () => {
    const out = wordsSourceToTimeline([word('tail', 1.8, 2.4), word('head', 4.8, 5.3)], segs);
    expect(out[0]).toMatchObject({ id: 'tail', startTime: 0.8, endTime: 1 });
    expect(out[1]).toMatchObject({ id: 'head', startTime: 1, endTime: 1.3 });
  });

  it('round-trips through the file clock', () => {
    const tl = [word('a', 0.2, 0.6), word('b', 1.1, 1.5)];
    const back = wordsSourceToTimeline(wordsTimelineToSource(tl, segs), segs);
    expect(back.map((w) => [w.startTime, w.endTime])).toEqual([
      [0.2, 0.6],
      [1.1, 1.5],
    ]);
  });

  it('narrows the list to an in/out range', () => {
    const inRange = clipEditList(segs, 0.5, 1.5);
    expect(inRange.map((s) => [s.timelineStart, s.timelineEnd, s.sourceStart, s.sourceEnd])).toEqual([
      [0.5, 1, 1.5, 2],
      [1, 1.5, 5, 5.5],
    ]);
  });
});

describe('captions made after a silence cut', () => {
  it('land on the cut timeline instead of the uncut file', () => {
    // Speech in the file at 1–2 s and 5–6 s; the silence cut closes the gap.
    const p = createEmptyProject('tr');
    const before = {
      ...p,
      clips: [clip('v', { linkGroupId: 'g' }), clip('a', { type: 'audio', trackId: 'A1', linkGroupId: 'g' })],
      captions: [word('w1', 1, 2), word('w2', 5, 6)],
    };
    const after = applyJumpCut(before, { pad: 0.08 })!.project;
    // A new transcript of the file finds the same words at the same file times.
    const segs = editListForAsset(after.clips, 'vid');
    const placed = wordsSourceToTimeline([word('n1', 1, 2), word('n2', 5, 6)], segs);
    // It must match what the cut did to the old captions, word for word.
    expect(placed.map((w) => [w.startTime, w.endTime])).toEqual(
      after.captions.map((w) => [expect.closeTo(w.startTime, 2), expect.closeTo(w.endTime, 2)])
    );
    expect(placed[1].startTime).toBeLessThan(2);
  });
});

describe('subtitleWordsOnTimeline', () => {
  it('lays a transcribed subtitle on the file as it is cut now', () => {
    const asset = {
      subtitleWords: [word('a', 1.2, 1.6), word('b', 5.1, 5.5)],
      subtitleSource: { assetId: 'vid', words: [word('a', 1.2, 1.6), word('b', 5.1, 5.5)] },
    };
    expect(subtitleWordsOnTimeline(asset, cut).map((w) => w.startTime)).toEqual([0.2, 1.1]);
  });

  it('keeps saved times for a subtitle with no file, or a file not on the timeline', () => {
    const plain = { subtitleWords: [word('a', 3, 4)] };
    expect(subtitleWordsOnTimeline(plain, cut)[0].startTime).toBe(3);
    const offTimeline = { ...plain, subtitleSource: { assetId: 'other', words: [word('a', 1, 2)] } };
    expect(subtitleWordsOnTimeline(offTimeline, cut)[0].startTime).toBe(3);
  });
});
