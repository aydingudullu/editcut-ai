import { describe, expect, it } from 'vitest';
import {
  clusterSpeakerEmbeddings,
  fillUnembeddedLabels,
  phraseWindows,
  pickEmbeddingBudget,
} from '../speakerClustering';

// Deterministic pseudo-random generator so tests are stable.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function speakerCloud(center: number[], count: number, noise: number, rand: () => number): number[][] {
  return Array.from({ length: count }, () => center.map((c) => c + (rand() - 0.5) * noise));
}

function randomCenter(dim: number, rand: () => number) {
  return Array.from({ length: dim }, () => rand() - 0.5);
}

describe('clusterSpeakerEmbeddings', () => {
  const rand = rng(7);
  const dim = 64;
  const a = randomCenter(dim, rand);
  const b = randomCenter(dim, rand);
  const c = randomCenter(dim, rand);

  it('finds one speaker when all prints are alike (auto mode)', () => {
    const vecs = speakerCloud(a, 20, 0.1, rand);
    const res = clusterSpeakerEmbeddings(vecs, { requested: 0 });
    expect(res.k).toBe(1);
    expect(new Set(res.labels).size).toBe(1);
  });

  it('separates three speakers automatically', () => {
    const vecs = [...speakerCloud(a, 15, 0.15, rand), ...speakerCloud(b, 12, 0.15, rand), ...speakerCloud(c, 10, 0.15, rand)];
    const res = clusterSpeakerEmbeddings(vecs, { requested: 0 });
    expect(res.k).toBe(3);
    // Each group is internally consistent.
    expect(new Set(res.labels.slice(0, 15)).size).toBe(1);
    expect(new Set(res.labels.slice(15, 27)).size).toBe(1);
    expect(new Set(res.labels.slice(27)).size).toBe(1);
    expect(res.confidence).toBeGreaterThan(0.5);
  });

  it('honours a requested speaker count', () => {
    const vecs = [...speakerCloud(a, 10, 0.15, rand), ...speakerCloud(b, 10, 0.15, rand), ...speakerCloud(c, 10, 0.15, rand)];
    expect(clusterSpeakerEmbeddings(vecs, { requested: 2 }).k).toBe(2);
    expect(clusterSpeakerEmbeddings(vecs, { requested: 3 }).k).toBe(3);
  });

  it('folds a tiny stray cluster into its neighbour', () => {
    const vecs = [...speakerCloud(a, 30, 0.1, rand), ...speakerCloud(b, 30, 0.1, rand), ...speakerCloud(c, 1, 0.1, rand)];
    const res = clusterSpeakerEmbeddings(vecs, { requested: 0, minShare: 0.05 });
    expect(res.k).toBe(2);
  });

  it('handles trivial inputs', () => {
    expect(clusterSpeakerEmbeddings([], { requested: 0 }).k).toBe(0);
    expect(clusterSpeakerEmbeddings([[1, 0]], { requested: 0 }).labels).toEqual([0]);
  });
});

describe('phrase windows and budget', () => {
  it('widens short phrases and trims long ones', () => {
    const [short, long] = phraseWindows(
      [
        { start: 1.0, end: 1.2 },
        { start: 10, end: 20 },
      ],
      16000,
      16000 * 30
    );
    expect(short.end - short.start).toBe(16000);
    expect(long.end - long.start).toBe(64000);
    expect(long.start).toBe(13 * 16000);
  });

  it('keeps windows inside the track', () => {
    const [w] = phraseWindows([{ start: 0, end: 0.1 }], 16000, 8000);
    expect(w.start).toBe(0);
    expect(w.end).toBe(8000);
  });

  it('spreads the budget across time and fills the gaps by nearest phrase', () => {
    const spans = Array.from({ length: 10 }, (_, i) => ({ start: i, end: i + 0.5 + (i % 2) * 0.3 }));
    const picked = pickEmbeddingBudget(spans, 5);
    expect(picked).toEqual([1, 3, 5, 7, 9]);
    const labels = fillUnembeddedLabels(10, picked, [0, 0, 1, 1, 1]);
    expect(labels).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  });
});
