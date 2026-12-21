import { describe, expect, it } from 'vitest';
import {
  alignTextToTimedWords,
  alignTokenSequences,
  alignmentCoverage,
  normalizeToken,
  tokenSimilarity,
  tokenizeTranscript,
  type TimedToken,
} from '../wordAlignment';

const timed = (words: Array<[string, number, number]>): TimedToken[] =>
  words.map(([text, start, end]) => ({ text, start, end }));

describe('normalizeToken', () => {
  it('folds Turkish case and accents and drops punctuation', () => {
    expect(normalizeToken('İşte,')).toBe('iste');
    expect(normalizeToken('IŞIK')).toBe('isik');
    expect(normalizeToken('"Merhaba!"')).toBe('merhaba');
    expect(normalizeToken('...')).toBe('');
  });

  it('scores similar spellings close to 1', () => {
    expect(tokenSimilarity('gidiyorum', 'gidiyorum')).toBe(1);
    expect(tokenSimilarity('gidiyorum', 'gidiyom')).toBeGreaterThan(0.6);
    expect(tokenSimilarity('kedi', 'masa')).toBeLessThan(0.3);
  });
});

describe('alignTokenSequences', () => {
  it('pairs identical sequences one to one', () => {
    const p = alignTokenSequences(['a1', 'b2', 'c3'], ['a1', 'b2', 'c3']);
    expect(Array.from(p)).toEqual([0, 1, 2]);
  });

  it('skips inserted and missing words', () => {
    const p = alignTokenSequences(['bugun', 'hava', 'cok', 'guzel'], ['bugun', 'eee', 'hava', 'guzel']);
    expect(Array.from(p)).toEqual([0, 2, -1, 3]);
  });
});

describe('alignTextToTimedWords', () => {
  it('copies real timestamps onto matching words, keeping the given spelling', () => {
    const out = alignTextToTimedWords(
      ['Bugün', 'hava', 'çok', 'güzel.'],
      timed([
        ['bugun', 0.4, 0.8],
        ['hava', 0.9, 1.2],
        ['cok', 1.25, 1.5],
        ['güzel', 1.6, 2.1],
      ])
    );
    expect(out.map((w) => w.text)).toEqual(['Bugün', 'hava', 'çok', 'güzel.']);
    expect(out.map((w) => [w.start, w.end])).toEqual([
      [0.4, 0.8],
      [0.9, 1.2],
      [1.25, 1.5],
      [1.6, 2.1],
    ]);
    expect(alignmentCoverage(out)).toBe(1);
  });

  it('places words the timing model misheard inside the gap where it heard something', () => {
    const out = alignTextToTimedWords(
      ['Merhaba', 'arkadaşlar', 'hoş', 'geldiniz'],
      timed([
        ['merhaba', 1.0, 1.4],
        ['arkadaş', 1.5, 2.0], // close enough to match
        ['hoşgeldiniz', 2.2, 3.0], // one token for two words
      ])
    );
    expect(out[0]).toMatchObject({ start: 1.0, end: 1.4, timing: 'aligned' });
    expect(out[1]).toMatchObject({ start: 1.5, end: 2.0, timing: 'aligned' });
    // "hoş geldiniz" share the 2.2-3.0 span, split by letters, in order.
    expect(out[2].start).toBeGreaterThanOrEqual(2.2);
    expect(out[3].end).toBeLessThanOrEqual(3.0);
    expect(out[2].end).toBeLessThanOrEqual(out[3].start + 1e-9);
    expect(out[3].end - out[3].start).toBeGreaterThan(out[2].end - out[2].start);
  });

  it('stretches one written word over the pieces the timing model split it into', () => {
    const out = alignTextToTimedWords(
      ['Hoşgeldiniz', 'efendim'],
      timed([
        ['hoş', 0.5, 0.8],
        ['geldiniz', 0.85, 1.4],
        ['efendim', 1.5, 2.0],
      ])
    );
    expect(out[0]).toMatchObject({ start: 0.5, end: 1.4 });
    expect(out[1]).toMatchObject({ start: 1.5, end: 2.0 });
  });

  it('never puts unmatched words in silence between matched ones', () => {
    // A long pause between 2.0 and 6.0: the extra word must sit at the speech, not mid-pause.
    const out = alignTextToTimedWords(
      ['bir', 'iki', 'ekstra', 'üç'],
      timed([
        ['bir', 0.5, 1.0],
        ['iki', 1.2, 2.0],
        ['xyz', 6.0, 6.3],
        ['üç', 6.4, 6.9],
      ])
    );
    expect(out[2].start).toBeGreaterThanOrEqual(6.0);
    expect(out[2].end).toBeLessThanOrEqual(6.4);
  });

  it('returns ordered, non-overlapping words even with nothing to match', () => {
    const out = alignTextToTimedWords(
      ['tamamen', 'farklı', 'bir', 'metin'],
      timed([
        ['qqq', 1, 1.5],
        ['zzz', 2, 2.5],
      ])
    );
    for (let i = 1; i < out.length; i += 1) expect(out[i].start).toBeGreaterThanOrEqual(out[i - 1].end - 1e-9);
    expect(out[0].start).toBeGreaterThanOrEqual(1);
    expect(out[3].end).toBeLessThanOrEqual(2.5 + 1e-9);
  });

  it('handles a long transcript inside the band quickly', () => {
    const words = Array.from({ length: 4000 }, (_, i) => `kelime${i}`);
    const heard = words.map((w, i) => ({ text: i % 9 === 0 ? 'eee' : w, start: i * 0.3, end: i * 0.3 + 0.25 }));
    const t0 = Date.now();
    const out = alignTextToTimedWords(words, heard);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(alignmentCoverage(out)).toBeGreaterThan(0.85);
    expect(out[1234].start).toBeCloseTo(1234 * 0.3, 5);
  });
});

describe('tokenizeTranscript', () => {
  it('keeps punctuation on the word and drops bare punctuation', () => {
    expect(tokenizeTranscript(' Evet , tabii ki!  — Peki.')).toEqual(['Evet', 'tabii', 'ki!', 'Peki.']);
  });
});

describe('word timing model choice and loudness fallback', async () => {
  const engine = await import('../localModelEngine');

  it('uses a word-timestamp model, never the cloud model, for timing', () => {
    expect(engine.isWordTimestampModel('seda')).toBe(true);
    expect(engine.isWordTimestampModel('whisper_medium')).toBe(true);
    expect(engine.isWordTimestampModel('whisper_large_v3_turbo')).toBe(false);
    expect(engine.pickWordTimingModel('gemini')).toBe('seda');
    expect(engine.pickWordTimingModel('whisper_large_v3_turbo')).toBe('seda');
    expect(engine.pickWordTimingModel('whisper_medium')).toBe('whisper_medium');
    expect(engine.pickWordTimingModel('mihu')).toBe('mihu');
  });

  it('places estimated words only where there is sound', () => {
    const SR = 16000;
    const pcm = new Float32Array(SR * 6);
    // Speech-like noise at 1-2 s and 4-5 s, silence elsewhere.
    for (const [a, b] of [
      [1, 2],
      [4, 5],
    ]) {
      for (let i = a * SR; i < b * SR; i += 1) pcm[i] = Math.sin(i * 0.07) * 0.3 * (1 + Math.sin(i * 0.002));
    }
    const out = engine.estimateTokenTimesFromPcm(['bir', 'iki', 'üç', 'dört'], pcm);
    expect(out).toHaveLength(4);
    for (const w of out) {
      expect(w.timing).toBe('estimated');
      const inSpeech = (w.start >= 0.8 && w.end <= 2.3) || (w.start >= 3.8 && w.end <= 5.3);
      expect(inSpeech).toBe(true);
    }
  });
});
