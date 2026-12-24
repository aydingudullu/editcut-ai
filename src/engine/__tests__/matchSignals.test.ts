import { describe, expect, it } from 'vitest';
import type { CaptionWord } from '../../types/studio';
import { coversPlay, matchSpeechRanges } from '../matchHighlightAnalyzer';
import type { MatchPhase } from '../matchScoreMap';
import { meaningHits, playsFromSignals, weighSignals } from '../matchSignals';

const none = { meaning: [], crowd: [], picture: [], taken: [] };

describe('playsFromSignals', () => {
  const meaning = [{ timeSec: 1000, strength: 0.6, eventType: 'penalty' as const, excerpt: 'Kafayı vurdu.' }];

  it('does not make a play from one sign alone', () => {
    expect(playsFromSignals({ ...none, meaning })).toEqual([]);
    expect(playsFromSignals({ ...none, crowd: [{ timeSec: 1000, strength: 1 }] })).toEqual([]);
  });

  it('makes a play when the crowd reacts to what the commentators describe', () => {
    const plays = playsFromSignals({ ...none, meaning, crowd: [{ timeSec: 1006, strength: 0.5 }] });
    expect(plays).toHaveLength(1);
    // The search cannot tell one kind of play from another, so it does not claim a penalty
    expect(plays[0]).toMatchObject({ timeSec: 1000, eventType: 'chance', signals: ['meaning', 'crowd'] });
  });

  it('ignores a roar at another moment and a play that is already known', () => {
    expect(playsFromSignals({ ...none, meaning, crowd: [{ timeSec: 1040, strength: 1 }] })).toEqual([]);
    expect(playsFromSignals({ ...none, meaning, crowd: [{ timeSec: 1002, strength: 1 }], taken: [1010] })).toEqual([]);
  });

  it('takes the kind of play from the picture', () => {
    const picture = [{ timeSec: 1001, strength: 0.5, eventType: 'big_save' as const }];
    expect(playsFromSignals({ ...none, crowd: [{ timeSec: 1000, strength: 1 }], picture })[0]).toMatchObject({
      eventType: 'big_save',
      signals: ['crowd', 'picture'],
    });
  });
});

describe('weighSignals', () => {
  it('raises a play with every sign that agrees, but not to the rank of a goal', () => {
    expect(weighSignals({ confidence: 0.8, priority: 7 }, ['words'])).toEqual({ confidence: 0.8, priority: 7 });
    expect(weighSignals({ confidence: 0.8, priority: 7 }, ['words', 'crowd'])).toEqual({ confidence: 0.86, priority: 8 });
    expect(weighSignals({ confidence: 0.8, priority: 8 }, ['words', 'meaning', 'crowd', 'picture']).priority).toBe(9);
  });
});

describe('meaningHits', () => {
  it('finds the lines that stand out from the rest of the match', () => {
    const lines = Array.from({ length: 40 }, (_, i) => ({
      startTime: i * 30,
      endTime: i * 30 + 4,
      text: `satır ${i}`,
      vector: i === 25 ? [1, 0] : [0, 1],
    }));
    const hits = meaningHits(lines, [{ eventType: 'chance', vector: [1, 0] }], [[0, 1]]);
    expect(hits.map((h) => h.timeSec)).toEqual([750]);
  });
});

describe('what is transcribed', () => {
  const phases: MatchPhase[] = [
    { kind: 'first_half', startSec: 600, endSec: 3420, startsInClip: true, zeroSec: 600 },
    { kind: 'second_half', startSec: 4380, endSec: 7320, startsInClip: true, zeroSec: 1680 },
  ];
  const word = (t: number) => ({ id: `${t}`, text: 'top', startTime: t, endTime: t + 1 }) as CaptionWord;

  it('covers both halves in full with the words around them, but not half-time', () => {
    const [first, second] = matchSpeechRanges(phases, 0, 9000);
    expect(first.startSec).toBeLessThan(600);
    expect(first.endSec).toBeGreaterThanOrEqual(3420);
    expect(second.startSec).toBeGreaterThan(first.endSec + 900);
    expect(second.endSec).toBeGreaterThan(7320);
  });

  it('tells a full transcript from one of the loud parts only', () => {
    const all = Array.from({ length: 450 }, (_, i) => word(i * 20));
    expect(coversPlay(all, phases)).toBe(true);
    expect(coversPlay(all.filter((w) => w.startTime % 1200 < 300), phases)).toBe(false);
  });
});
