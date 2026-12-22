import { describe, expect, it } from 'vitest';
import type { CaptionWord } from '../../types/studio';
import { fitSpeedup, MAX_CATCHUP_SPEEDUP, MAX_FIT_SPEEDUP } from '../dubNaturalness';
import {
  groupCaptionWordsIntoPhrases,
  inheritSpeakers,
} from '../localModelCatalog';
import { groupCaptionWordsIntoSentences, spreadTranslationOverSentences } from '../translationSentences';

const word = (text: string, startTime: number, endTime: number, extra: Partial<CaptionWord> = {}): CaptionWord => ({
  id: `${text}-${startTime}`,
  text,
  startTime,
  endTime,
  censored: false,
  ...extra,
});

const twoSpeakers = [
  word('Merhaba', 0, 0.4, { speakerId: 'a' }),
  word('ııı', 0.4, 0.6, { speakerId: 'a', cut: true }),
  word('Ayşe', 0.6, 0.9, { speakerId: 'a' }),
  word('Selam', 1, 1.4, { speakerId: 'b' }),
];

describe('speakers and cuts in translation', () => {
  it('leaves cut words out and starts a new phrase when the speaker changes', () => {
    expect(groupCaptionWordsIntoPhrases(twoSpeakers)).toEqual([
      { text: 'Merhaba Ayşe', startTime: 0, endTime: 0.9, speakerId: 'a' },
      { text: 'Selam', startTime: 1, endTime: 1.4, speakerId: 'b' },
    ]);
  });

  it('returns no phrase when every word is cut', () => {
    expect(groupCaptionWordsIntoPhrases([word('x', 0, 1, { cut: true })])).toEqual([]);
  });

  it('gives every translated word the speaker of its sentence', () => {
    const words = spreadTranslationOverSentences(
      groupCaptionWordsIntoSentences(twoSpeakers),
      ['Hello there Ayşe', 'Hi'],
      []
    );
    expect(words.map((w) => w.speakerId)).toEqual(['a', 'a', 'a', 'b']);
  });

  it('fills speakers of an older translation from the original, by time', () => {
    const translated = [
      word('Hello', 0, 0.5),
      word('Hi', 1, 1.4),
      word('kept', 1.1, 1.3, { speakerId: 'c' }),
      word('far', 9, 9.5),
    ];
    expect(inheritSpeakers(translated, twoSpeakers).map((w) => w.speakerId)).toEqual(['a', 'b', 'c', undefined]);
  });
});

describe('fitSpeedup', () => {
  it('leaves a line that fits alone and speeds up only as much as needed', () => {
    expect(fitSpeedup(2, 3)).toBe(1);
    expect(fitSpeedup(3.3, 3)).toBeCloseTo(1.1);
    // Running over by a little is fine; the pause before the next line absorbs it.
    expect(fitSpeedup(3.9, 3)).toBe(MAX_FIT_SPEEDUP);
    expect(fitSpeedup(6, 3)).toBe(MAX_CATCHUP_SPEEDUP);
  });

  it('speeds up a line that starts late and has no room left', () => {
    expect(fitSpeedup(2, 0.3)).toBe(MAX_CATCHUP_SPEEDUP);
    expect(fitSpeedup(2, -1.5)).toBe(MAX_CATCHUP_SPEEDUP);
  });
});
