import { describe, expect, it } from 'vitest';
import { buildSemanticDocs, hashText, rankDocs } from '../semanticIndex';
import { mergeSearchResults } from '../../app/chatAgentTools';

const line = (start: number, text: string) => ({ start, end: start + 2, text });

describe('semantic index', () => {
  it('hashes deterministically', () => {
    expect(hashText('merhaba')).toBe(hashText('merhaba'));
    expect(hashText('merhaba')).not.toBe(hashText('merhabalar'));
  });

  it('builds overlapping transcript windows and scene docs', () => {
    const lines = [0, 2, 4, 6, 8].map((t) => line(t, `cümle ${t}`));
    const docs = buildSemanticDocs(lines, [
      { assetId: 'a', assetName: 'Klip', summary: 'Kalabalık tribün', mood: 'coşkulu', energy: 'high', tags: ['gol'], highlightTimeSec: 12 },
    ]);
    const tx = docs.filter((d) => d.kind === 'transcript');
    expect(tx.map((d) => [d.start, d.end])).toEqual([
      [0, 6],
      [4, 10],
    ]);
    expect(docs.find((d) => d.kind === 'scene')?.text).toContain('Kalabalık tribün');
  });

  it('ranks by similarity and drops overlapping windows', () => {
    const docs = buildSemanticDocs([0, 2, 4, 6, 8, 10, 12].map((t) => line(t, `x${t}`)));
    const v = (a: number, b: number) => new Float32Array([a, b]);
    const vectors = new Map<string, Float32Array>([
      [docs[0].key, v(1, 0)],
      [docs[1].key, v(0.9, 0.1)],
      [docs[2].key, v(0, 1)],
    ]);
    const hits = rankDocs(v(1, 0), docs, vectors, { k: 5 });
    expect(hits[0].start).toBe(0);
    // docs[1] overlaps docs[0] in time, so it is dropped.
    expect(hits.map((h) => h.start)).toEqual([0, docs[2].start]);
  });
});

describe('mergeSearchResults', () => {
  it('merges keyword and meaning hits and reports a building index', () => {
    const kw = { query: 'fiyat', matchCount: 1, matches: [{ start: 4, end: 6, text: 'fiyatlar', score: 1, speaker: undefined }] };
    const r = mergeSearchResults(
      kw,
      {
        hits: [
          { kind: 'transcript', start: 4.5, end: 8, text: 'pahalı', score: 0.86 },
          { kind: 'transcript', start: 20, end: 24, text: 'ücret yüksek', score: 0.84 },
        ],
        indexed: 3,
        total: 10,
        status: 'indexing',
      },
      'fiyat'
    );
    expect(r.matches.map((m) => [m.source, m.start])).toEqual([
      ['keyword', 4],
      ['meaning', 20],
    ]);
    expect(r.note).toContain('3/10');
  });

  it('explains when the index is off', () => {
    const r = mergeSearchResults(null, { hits: [], indexed: 0, total: 0, status: 'off' }, 'x');
    expect(r.note).toContain('turned off');
  });
});
