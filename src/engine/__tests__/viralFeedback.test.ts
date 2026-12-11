import { describe, expect, it } from 'vitest';
import {
  BASE_LOCAL_WEIGHTS,
  BASE_RUBRIC_WEIGHTS,
  FEEDBACK_STORAGE_KEY,
  MIN_FEEDBACK_SAMPLES,
  clearFeedback,
  feedbackTemplateCsv,
  featuresOf,
  fitFeedbackWeights,
  importPerformanceCsv,
  loadFeedback,
  outcomeScores,
  parseCsv,
  pearson,
  recordClip,
  summarizeFeedback,
  type ViralFeedbackRecord,
} from '../viralFeedback';
import { scoreRange, rubricScore, selectTranscriptFirst, segmentSentences } from '../viralTranscript';
import type { CaptionWord, ViralClipCandidate } from '../../types/studio';

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

function clip(id: string, over: Partial<ViralClipCandidate> = {}): ViralClipCandidate {
  return {
    id,
    assetId: 'a',
    assetIndex: 0,
    startTime: 0,
    endTime: 20,
    durationSec: 20,
    title: `Klip ${id}`,
    hookHeadline: 'X',
    reason: '',
    viralScore: 70,
    audioEnergyScore: 50,
    raisedVoiceScore: 50,
    dialogueScore: 50,
    peakDbDelta: 0,
    transcriptExcerpt: 'metin',
    suggestedLayout: 'center_crop' as ViralClipCandidate['suggestedLayout'],
    scoredBy: 'test',
    ...over,
  };
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((s, v) => s + v, 0);

function record(id: string, hook: number, outcome: { rating?: number; views?: number; retentionPct?: number }, rubricHook = 5): ViralFeedbackRecord {
  return {
    id,
    title: id,
    excerpt: '',
    durationSec: 20,
    startTime: 0,
    endTime: 20,
    features: { hook, payoff: 0.5, standalone: 0.5, emotion: 0.5, pace: 0.5, energy: 0.5 },
    rubric: { hook: rubricHook, standalone: 5, payoff: 5, emotion: 5, share: 5 },
    rating: outcome.rating,
    performance: outcome.views !== undefined || outcome.retentionPct !== undefined ? { views: outcome.views, retentionPct: outcome.retentionPct } : undefined,
    addedAt: 0,
    updatedAt: 0,
  };
}

describe('viral feedback storage', () => {
  it('records clips, keeps outcomes on re-record and sanitizes junk', () => {
    const st = memoryStorage();
    recordClip(clip('a', { features: { hook: 0.9, payoff: 0.2, standalone: 0.5, emotion: 0.4, pace: 0.6, energy: 2 } }), {}, st);
    recordClip(clip('a'), { rating: 5 }, st);
    recordClip(clip('a'), {}, st);
    const list = loadFeedback(st);
    expect(list).toHaveLength(1);
    expect(list[0].rating).toBe(5);
    st.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify([{ id: 5 }, null, { id: 'ok', features: { hook: 'x' }, rating: 99, performance: { views: -3, retentionPct: 140 } }]));
    const clean = loadFeedback(st);
    expect(clean).toHaveLength(1);
    expect(clean[0].rating).toBe(5);
    expect(clean[0].features.hook).toBe(0.5);
    expect(clean[0].performance).toEqual({ retentionPct: 100 });
    st.setItem(FEEDBACK_STORAGE_KEY, '{not json');
    expect(loadFeedback(st)).toEqual([]);
    clearFeedback(st);
    expect(st.raw.size).toBe(0);
  });

  it('falls back to 0..100 scores when a clip has no transcript features', () => {
    const f = featuresOf(clip('b', { audioEnergyScore: 80, raisedVoiceScore: 20 }));
    expect(f.energy).toBeCloseTo(0.8);
    expect(f.emotion).toBeCloseTo(0.2);
  });
});

describe('fitting weights', () => {
  it('keeps defaults below the minimum sample count', () => {
    const recs = Array.from({ length: MIN_FEEDBACK_SAMPLES - 1 }, (_, i) => record(`r${i}`, i / 10, { rating: 1 + (i % 5) }));
    const w = fitFeedbackWeights(recs, 'balanced');
    expect(w.strength).toBe(0);
    expect(w.local).toEqual(BASE_LOCAL_WEIGHTS.balanced);
  });

  it('raises the weight of a feature that tracks performance and keeps the total', () => {
    const recs = Array.from({ length: 20 }, (_, i) => {
      const hook = i / 19;
      return record(`r${i}`, hook, { views: Math.round(100 * Math.exp(hook * 4)), retentionPct: 30 + hook * 40 }, hook * 10);
    });
    const w = fitFeedbackWeights(recs, 'balanced');
    expect(w.strength).toBeGreaterThan(0);
    expect(w.performanceSamples).toBe(20);
    expect(w.local.hook).toBeGreaterThan(BASE_LOCAL_WEIGHTS.balanced.hook);
    expect(sum(w.local)).toBeCloseTo(sum(BASE_LOCAL_WEIGHTS.balanced), 6);
    expect(w.rubric.hook).toBeGreaterThan(BASE_RUBRIC_WEIGHTS.balanced.hook);
    expect(sum(w.rubric)).toBeCloseTo(sum(BASE_RUBRIC_WEIGHTS.balanced), 6);
    // No weight collapses to zero.
    for (const v of Object.values(w.local)) expect(v).toBeGreaterThan(0);
  });

  it('lowers a feature that hurts and ignores constant outcomes', () => {
    const recs = Array.from({ length: 12 }, (_, i) => record(`r${i}`, i / 11, { rating: 5 - Math.round((i / 11) * 4) }));
    expect(fitFeedbackWeights(recs, 'action').local.hook).toBeLessThan(BASE_LOCAL_WEIGHTS.action.hook);
    const flat = Array.from({ length: 12 }, (_, i) => record(`r${i}`, i / 11, { rating: 3 }));
    expect(fitFeedbackWeights(flat, 'action').strength).toBe(0);
  });

  it('mixes performance and ratings into one outcome', () => {
    const scored = outcomeScores([
      record('a', 0.5, { views: 1000, retentionPct: 60 }),
      record('b', 0.5, { views: 10, retentionPct: 20 }),
      record('c', 0.5, { rating: 5 }),
      record('d', 0.5, {}),
    ]);
    const by = Object.fromEntries(scored.map((s) => [s.record.id, s.outcome]));
    expect(Object.keys(by).sort()).toEqual(['a', 'b', 'c']);
    expect(by.a).toBeGreaterThan(by.b);
    expect(by.c).toBeGreaterThan(0);
  });

  it('pearson handles edge cases', () => {
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(pearson([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1);
    expect(pearson([1, 1, 1], [1, 2, 3])).toBe(0);
    expect(pearson([1, 2], [1, 2])).toBe(0);
  });
});

describe('CSV import and template', () => {
  it('parses quoted, semicolon and BOM files', () => {
    expect(parseCsv('﻿a,b\n"x, y","he said ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'he said "hi"'],
    ]);
    expect(parseCsv('a;b\r\n1;2\r\n\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('matches rows by id or title with Turkish and YouTube headers', () => {
    const st = memoryStorage();
    recordClip(clip('viral_1', { title: 'Şok eden an' }), {}, st);
    recordClip(clip('viral_2', { title: 'Second one' }), {}, st);
    const csv = [
      'clip id;Başlık;İzlenme;İzlenme oranı;Beğeni',
      'viral_1;;1.234.567;45,5%;12K',
      ';ŞOK EDEN AN!;;;',
      ';Bilinmeyen video;10;20;1',
    ].join('\n');
    const r = importPerformanceCsv(csv, st);
    expect(r.missingColumns).toBe(false);
    expect(r.matched).toBe(1);
    expect(r.unmatched).toEqual(['Bilinmeyen video']);
    const rec = loadFeedback(st).find((x) => x.id === 'viral_1')!;
    expect(rec.performance).toEqual({ views: 1234567, retentionPct: 45.5, likes: 12000 });

    const yt = 'Video title,Views,Average percentage viewed (%)\nSecond one,900,61.2\n';
    expect(importPerformanceCsv(yt, st).matched).toBe(1);
    expect(loadFeedback(st).find((x) => x.id === 'viral_2')!.performance?.retentionPct).toBeCloseTo(61.2);
  });

  it('reports missing columns', () => {
    const st = memoryStorage();
    recordClip(clip('x'), {}, st);
    expect(importPerformanceCsv('foo,bar\n1,2\n', st).missingColumns).toBe(true);
    expect(importPerformanceCsv('', st).missingColumns).toBe(true);
  });

  it('template round-trips and neutralizes formulas', () => {
    const st = memoryStorage();
    recordClip(clip('viral_9', { title: '=HYPERLINK("x")' }), {}, st);
    const csv = feedbackTemplateCsv(loadFeedback(st), 'tr');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    const filled = csv.replace(/\n(viral_9,[^\n]*)/, (_m, line: string) => `\n${line.replace(/,,,,,$/, ',5000,70,10,2,1')}`);
    expect(importPerformanceCsv(filled, st).matched).toBe(1);
    expect(loadFeedback(st)[0].performance).toEqual({ views: 5000, retentionPct: 70, likes: 10, shares: 2, comments: 1 });
    expect(summarizeFeedback(st)).toMatchObject({ records: 1, samples: 1, performanceSamples: 1, active: false });
  });
});

describe('scorer uses learned weights', () => {
  it('scoreRange and rubricScore follow custom weights', () => {
    const words: CaptionWord[] = 'Neden kimse bunu bilmiyor? Çünkü sır saklanıyor. Sonuç inanılmaz oldu!'
      .split(' ')
      .map((text, i) => ({ id: `w${i}`, text, startTime: i * 0.4, endTime: i * 0.4 + 0.35, censored: false }) as CaptionWord);
    const sentences = segmentSentences(words);
    expect(sentences.length).toBe(3);
    const range = { from: 0, to: sentences.length - 1 };
    const base = scoreRange(sentences, range, { mixMode: 'balanced', minSec: 1, maxSec: 30 });
    const onlyHook = scoreRange(sentences, range, {
      mixMode: 'balanced',
      minSec: 1,
      maxSec: 30,
      weights: { hook: 1, payoff: 0, standalone: 0, emotion: 0, pace: 0, energy: 0 },
    });
    expect(onlyHook.features).toEqual(base.features);
    expect(onlyHook.score).not.toBeCloseTo(base.score, 3);
    const rubric = { hook: 10, standalone: 0, payoff: 0, emotion: 0, share: 0 };
    expect(rubricScore(rubric, 'balanced', { hook: 1, standalone: 0, payoff: 0, emotion: 0, share: 0 })).toBe(100);
    expect(rubricScore(rubric, 'balanced')).toBe(30);
  });

  it('selectTranscriptFirst passes features through to clips', async () => {
    const text = Array.from({ length: 12 }, (_, i) => `Cümle numara ${i} burada bitiyor.`).join(' ');
    const words = text.split(' ').map((t, i) => ({ id: `w${i}`, text: t, startTime: i * 0.4, endTime: i * 0.4 + 0.35, censored: false }) as CaptionWord);
    const r = await selectTranscriptFirst({
      words,
      limits: { minSec: 3, maxSec: 10 },
      mixMode: 'balanced',
      maxClips: 2,
      language: 'tr',
      weights: { local: { ...BASE_LOCAL_WEIGHTS.balanced, hook: 0.5 } },
    });
    expect(r.clips.length).toBeGreaterThan(0);
    expect(r.clips[0].features.hook).toBeGreaterThanOrEqual(0);
  });
});
