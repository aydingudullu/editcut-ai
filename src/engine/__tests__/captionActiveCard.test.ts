import { describe, expect, it } from 'vitest';
import { pickActiveCaptionCard } from '../captionLayout';

const w = (startTime: number, endTime: number) => ({ startTime, endTime });

describe('caption card at a time (captions froze after a silence cut)', () => {
  // After a silence cut the second card starts 0.05 s after the first ends.
  const cards = [
    [w(0, 0.4), w(0.4, 0.9)],
    [w(0.95, 1.3), w(1.3, 1.8)],
  ];

  it('switches to the next card as soon as its first word starts', () => {
    expect(pickActiveCaptionCard(cards, 1.0)).toBe(cards[1]);
    expect(pickActiveCaptionCard(cards, 0.96)).toBe(cards[1]);
  });

  it('shows the upcoming card in the short gap between two cards', () => {
    expect(pickActiveCaptionCard(cards, 0.92)).toBe(cards[1]);
  });

  it('keeps the current card while its words are spoken', () => {
    expect(pickActiveCaptionCard(cards, 0.5)).toBe(cards[0]);
  });

  it('lingers briefly after the last card and then clears', () => {
    expect(pickActiveCaptionCard(cards, 1.9)).toBe(cards[1]);
    expect(pickActiveCaptionCard(cards, 2.2)).toBeUndefined();
  });

  it('appears slightly before the first word', () => {
    expect(pickActiveCaptionCard(cards, -0.05)).toBe(cards[0]);
  });
});
