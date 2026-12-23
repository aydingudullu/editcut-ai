import { describe, it, expect } from 'vitest';
import {
  computeVisualViralAdjustment,
  cosineSimilarity,
  enrichViralCandidatesWithVisualScore,
  rankQueriesBySimilarity,
  softmaxScores,
} from '../mobileClipEngine';
import type { ViralClipCandidate } from '../../types/studio';

describe('mobileClipEngine similarity and visual scoring helpers', () => {
  it('computes cosine similarity and normalized softmax scores', () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 5);
    expect(cosineSimilarity([1, 0, 0], [-1, 0, 0])).toBeCloseTo(-1, 5);
    expect(cosineSimilarity([], [])).toBe(0);

    const probs = softmaxScores([0.9, 0.2, 0.1], 10);
    expect(probs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    expect(probs[0]).toBeGreaterThan(probs[1]);
    expect(probs[1]).toBeGreaterThan(probs[2]);
  });

  it('ranks candidate text queries descending by cosine similarity', () => {
    const ranked = rankQueriesBySimilarity(
      [1, 0],
      ['crowd cheering', 'goal celebration', 'referee card'],
      [
        [0.1, 0.99],
        [0.98, 0.1],
        [-0.5, 0.5],
      ]
    );
    expect(ranked[0].label).toBe('goal celebration');
    expect(ranked[0].probability).toBeGreaterThan(90);
    expect(ranked[2].label).toBe('referee card');
  });

  it('computes bounded positive and negative visual viral adjustments', () => {
    const strongPos = computeVisualViralAdjustment(
      [1, 0],
      ['Gol / Sevinç', 'Tribün Coşkusu'],
      [
        [0.98, 0.1],
        [0.4, 0.9],
      ],
      [[0.0, 1.0], [-0.5, 0.5]]
    );
    expect(strongPos.topTag).toBe('Gol / Sevinç');
    expect(strongPos.boost).toBeGreaterThan(0);
    expect(strongPos.boost).toBeLessThanOrEqual(12);
    expect(strongPos.visualHookScore).toBeGreaterThan(50);

    const staticNeg = computeVisualViralAdjustment(
      [0, 1],
      ['Gol / Sevinç'],
      [[1, 0]],
      [[0.95, 0.95], [0, 1]]
    );
    expect(staticNeg.boost).toBeLessThan(0);
    expect(staticNeg.boost).toBeGreaterThanOrEqual(-6);
    expect(staticNeg.visualHookScore).toBeLessThan(50);
  });

  it('returns original viral candidates unchanged when videoUrl is empty or DOM unavailable', async () => {
    const sample: ViralClipCandidate[] = [
      {
        id: 'c1',
        assetId: 'a1',
        assetIndex: 0,
        startTime: 10,
        endTime: 30,
        durationSec: 20,
        title: 'Test Clip',
        hookHeadline: 'TEST',
        reason: 'Base reason',
        viralScore: 72,
        audioEnergyScore: 70,
        raisedVoiceScore: 68,
        dialogueScore: 65,
        peakDbDelta: 4,
        transcriptExcerpt: 'Hello world',
        suggestedLayout: 'auto_speaker',
        scoredBy: 'Acoustic Signal Analysis',
      },
    ];
    const result = await enrichViralCandidatesWithVisualScore({
      candidates: sample,
      videoUrl: '',
      lang: 'tr',
    });
    expect(result).toEqual(sample);
  });
});
