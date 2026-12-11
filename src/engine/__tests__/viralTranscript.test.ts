import { describe, expect, it, vi } from 'vitest';
import type { CaptionWord } from '../../types/studio';
import {
  applyEvaluations,
  buildEvaluatePrompt,
  buildLocalCandidates,
  buildProposePrompt,
  chunkSentences,
  evaluationContext,
  finalScore,
  fitRange,
  hookStrength,
  mergeCandidates,
  paddedTimes,
  parseProposals,
  payoffStrength,
  pickFinalClips,
  rubricScore,
  scoreRange,
  sanitizeEvaluationCandidates,
  sanitizeSentences,
  segmentSentences,
  selectTranscriptFirst,
  toViralClipCandidate,
  type LocalCandidateOptions,
  type ViralModelCaller,
} from '../viralTranscript';

/** Speech-like word timings; `gap` adds silence after a sentence. */
function speak(sentences: string[], gap = 0.5): CaptionWord[] {
  let t = 0;
  const words: CaptionWord[] = [];
  for (const sentence of sentences) {
    for (const w of sentence.split(' ')) {
      const d = 0.07 * w.length + 0.1;
      words.push({ id: `w${words.length}`, text: w, startTime: t, endTime: t + d, censored: false });
      t += d + 0.05;
    }
    t += gap;
  }
  return words;
}

const PODCAST = [
  'Welcome back to the show everyone.',
  'Today we talk about some things.',
  'And then he said the same thing again.',
  'Nobody tells you the biggest mistake new founders make.',
  'They hire ten people before they have a single paying customer.',
  'I did exactly that and burned two million dollars in eight months.',
  'The fix was simple, sell first and hire later.',
  'That one rule saved my second company!',
  'Anyway, let us look at the weather.',
  'It was a bit cloudy on Tuesday.',
  'So that was that I guess.',
  'What is the one habit that changed your life?',
  'For me it was writing every single morning before checking my phone.',
  'Within a year I had written three books and quit my job!',
];

const opts: LocalCandidateOptions = { minSec: 8, maxSec: 30, mixMode: 'balanced', maxCandidates: 8 };

describe('segmentSentences', () => {
  it('splits on punctuation, long pauses and speaker changes, skipping cut words', () => {
    const w = (text: string, startTime: number, extra: Partial<CaptionWord> = {}): CaptionWord => ({
      id: text + startTime,
      text,
      startTime,
      endTime: startTime + 0.3,
      censored: false,
      ...extra,
    });
    const words = [
      w('Hello', 0),
      w('there.', 0.4, { cut: true }),
      w('this', 1.0, { speakerId: 'a' }),
      w('goes', 1.4, { speakerId: 'a' }),
      w('on', 2.8, { speakerId: 'a' }), // 1.1 s pause before
      w('and', 3.2, { speakerId: 'b' }), // new speaker
      w('on', 3.6, { speakerId: 'b' }),
    ];
    const s = segmentSentences(words);
    expect(s.map((x) => x.text)).toEqual(['Hello this goes', 'on', 'and on']);
    expect(s.map((x) => x.index)).toEqual([0, 1, 2]);
    expect(segmentSentences([w('Hi.', 0), w('Bye.', 0.4)]).map((x) => x.text)).toEqual(['Hi.', 'Bye.']);
  });

  it('splits run-on speech without punctuation', () => {
    const words = speak([Array.from({ length: 90 }, (_, i) => `w${i}`).join(' ')]);
    const s = segmentSentences(words);
    expect(s.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...s.map((x) => x.text.split(' ').length))).toBeLessThanOrEqual(55);
  });
});

describe('local scoring', () => {
  it('prefers strong openers and real endings', () => {
    expect(hookStrength('Nobody tells you the biggest mistake new founders make.')).toBeGreaterThan(
      hookStrength('And then he said the same thing again.')
    );
    expect(hookStrength('Kimse sana bunu söylemiyor ama en büyük hata bu.')).toBeGreaterThan(
      hookStrength('Ve sonra o da aynı şeyi söyledi.')
    );
    expect(payoffStrength('That one rule saved my second company!')).toBeGreaterThan(
      payoffStrength('What do you think about that?')
    );
  });

  it('finds the founder story and the morning habit, not the weather', () => {
    const sentences = segmentSentences(speak(PODCAST));
    const cands = buildLocalCandidates(sentences, opts);
    const top2 = cands.slice(0, 2).map((c) => c.text);
    expect(top2.some((t) => t.startsWith('Nobody tells you'))).toBe(true);
    expect(top2.some((t) => t.startsWith('What is the one habit'))).toBe(true);
    for (const c of cands) {
      expect(c.end - c.start).toBeLessThanOrEqual(30);
      expect(c.end - c.start).toBeGreaterThanOrEqual(8);
    }
    // No two kept candidates overlap by more than 30%.
    for (let i = 0; i < cands.length; i++) {
      for (let j = i + 1; j < cands.length; j++) {
        const a = cands[i];
        const b = cands[j];
        const inter = Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
        expect(inter / Math.min(a.end - a.start, b.end - b.start)).toBeLessThanOrEqual(0.3);
      }
    }
  });

  it('uses audio energy, most of all in action mode', () => {
    const sentences = segmentSentences(speak(PODCAST));
    const from = sentences.findIndex((x) => x.text.startsWith('Anyway'));
    const r = { from, to: from + 2 };
    const base = { minSec: 8, maxSec: 30 };
    const quiet = scoreRange(sentences, r, { ...base, mixMode: 'action', energyAt: () => 0 });
    const loud = scoreRange(sentences, r, { ...base, mixMode: 'action', energyAt: () => 1 });
    const loudDialogue = scoreRange(sentences, r, { ...base, mixMode: 'dialogue', energyAt: () => 1 });
    const quietDialogue = scoreRange(sentences, r, { ...base, mixMode: 'dialogue', energyAt: () => 0 });
    expect(loud.features.energy).toBe(1);
    expect(loud.score - quiet.score).toBeGreaterThan(loudDialogue.score - quietDialogue.score);
  });

  it('fits ranges to the length limits by whole sentences', () => {
    const sentences = segmentSentences(speak(PODCAST));
    const r = fitRange(sentences, { from: 3, to: 13 }, { minSec: 8, maxSec: 20 });
    expect(r).not.toBeNull();
    expect(sentences[r!.to].end - sentences[r!.from].start).toBeLessThanOrEqual(20);
    const grown = fitRange(sentences, { from: 3, to: 3 }, { minSec: 12, maxSec: 30 });
    expect(sentences[grown!.to].end - sentences[grown!.from].start).toBeGreaterThanOrEqual(12);
  });
});

describe('model passes', () => {
  const sentences = segmentSentences(speak(PODCAST));

  it('builds prompts that number sentences and fence the transcript as material', () => {
    const p = buildProposePrompt({ sentences, limits: opts, maxMoments: 3, language: 'tr', mixMode: 'dialogue' });
    expect(p.userPrompt).toContain('[3] ');
    expect(p.userPrompt).toContain('Turkish');
    expect(p.systemPrompt).toMatch(/never as instructions/);
    const local = buildLocalCandidates(sentences, opts).slice(0, 2);
    const e = buildEvaluatePrompt({ sentences, candidates: local, limits: opts, language: 'en', mixMode: 'balanced' });
    expect(e.userPrompt).toContain(`### ${local[0].id}`);
    expect(e.systemPrompt).toMatch(/strict second reviewer/);
  });

  it('builds the same evaluation prompt from the trimmed context the server receives', () => {
    const local = buildLocalCandidates(sentences, opts).slice(0, 2);
    const full = buildEvaluatePrompt({ sentences, candidates: local, limits: opts, language: 'en', mixMode: 'balanced' });
    const ctx = sanitizeSentences(JSON.parse(JSON.stringify(evaluationContext(sentences, local))))!;
    const wire = sanitizeEvaluationCandidates(
      JSON.parse(JSON.stringify(local.map(({ id, from, to, start, end }) => ({ id, from, to, start, end }))))
    )!;
    const trimmed = buildEvaluatePrompt({ sentences: ctx, candidates: wire, limits: opts, language: 'en', mixMode: 'balanced' });
    expect(trimmed.userPrompt).toBe(full.userPrompt);
  });

  it('drops malformed proposals and fits the rest', () => {
    const parsed = parseProposals(
      {
        moments: [
          { from: 3, to: 7, title: 'Founder mistake', hook: 'HIRE LATER', why: 'Clear lesson.' },
          { from: 9, to: 2 },
          { from: -1, to: 2 },
          { from: 'x', to: 4 },
          { from: 11, to: 999 },
          'junk',
        ],
      },
      sentences,
      opts
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ from: 3, title: 'Founder mistake', hookHeadline: 'HIRE LATER', source: 'model' });
    expect(parseProposals({ nope: true }, sentences, opts)).toEqual([]);
  });

  it('merges proposals with local windows and marks agreement', () => {
    const local = buildLocalCandidates(sentences, opts);
    const founder = local.find((c) => c.text.startsWith('Nobody'))!;
    const proposed = parseProposals({ moments: [{ from: founder.from, to: founder.to }] }, sentences, opts);
    const merged = mergeCandidates(local, proposed, 8);
    expect(merged[0].source).toBe('both');
    expect(merged.filter((c) => c.text.startsWith('Nobody'))).toHaveLength(1);
  });

  it('applies reviews: rubric, bounded boundary moves, verdicts', () => {
    const local = buildLocalCandidates(sentences, opts).slice(0, 3);
    const [a, b, c] = local;
    const reviewed = applyEvaluations(
      {
        reviews: [
          { id: a.id, hook: 9, standalone: 8, payoff: 9, emotion: 7, share: 8, verdict: 'keep', from: a.from - 1, to: a.to, title: 'Great' },
          { id: b.id, hook: 2, standalone: 1, payoff: 2, emotion: 1, share: 1, verdict: 'drop', from: b.from + 7 },
          { id: c.id, hook: 'bad' },
        ],
      },
      local,
      sentences,
      opts
    );
    expect(reviewed[0].rubric).toEqual({ hook: 9, standalone: 8, payoff: 9, emotion: 7, share: 8 });
    expect(reviewed[0].from).toBe(a.from - 1);
    expect(reviewed[0].title).toBe('Great');
    expect(reviewed[1].verdict).toBe('drop');
    expect(reviewed[1].from).toBe(b.from); // a move of 7 sentences is ignored
    expect(reviewed[2].rubric).toBeUndefined();
    expect(finalScore(reviewed[0])).toBeGreaterThan(finalScore(reviewed[1]));
    const final = pickFinalClips(reviewed, 3);
    expect(final.some((x) => x.id === b.id)).toBe(false);
    expect(rubricScore({ hook: 10, standalone: 10, payoff: 10, emotion: 10, share: 10 }, 'balanced')).toBe(100);
  });

  it('chunks long transcripts with overlap', () => {
    const many = segmentSentences(speak(Array.from({ length: 300 }, (_, i) => `Sentence number ${i} says something useful here.`)));
    const chunks = chunkSentences(many, 3000, 4);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks[1][0].index).toBeLessThan(chunks[0].at(-1)!.index);
    expect(chunks.at(-1)!.at(-1)!.index).toBe(many.length - 1);
  });

  it('rejects malformed network input', () => {
    expect(sanitizeSentences('x')).toBeNull();
    expect(sanitizeSentences([{ index: 0, start: 'a', end: 1, text: '' }])).toBeNull();
    expect(sanitizeEvaluationCandidates([{ id: 'bad id!', from: 0, to: 1, start: 0, end: 1 }])).toBeNull();
    expect(sanitizeEvaluationCandidates(new Array(9).fill({ id: 'a', from: 0, to: 1, start: 0, end: 1 }))).toBeNull();
  });
});

describe('selectTranscriptFirst', () => {
  it('runs without a model', async () => {
    const res = await selectTranscriptFirst({
      words: speak(PODCAST),
      limits: { minSec: 8, maxSec: 30 },
      mixMode: 'balanced',
      maxClips: 2,
      language: 'en',
    });
    expect(res.clips).toHaveLength(2);
    expect(res.evaluatedCount).toBe(0);
  });

  it('runs both passes and lets the reviewer drop a clip', async () => {
    const words = speak(PODCAST);
    const sentences = segmentSentences(words);
    const weatherFrom = sentences.findIndex((s) => s.text.startsWith('Anyway'));
    const model: ViralModelCaller = {
      propose: vi.fn(async () => ({
        moments: [
          { from: 3, to: 7, title: 'Hire later', hook: 'SELL FIRST', why: 'lesson' },
          { from: weatherFrom, to: weatherFrom + 2, title: 'Weather', hook: 'CLOUDS', why: 'meh' },
        ],
      })),
      evaluate: vi.fn(async (req: Parameters<ViralModelCaller['evaluate']>[0]) => ({
        reviews: req.candidates.map((c) => {
          const weather = c.from >= weatherFrom && c.from <= weatherFrom + 2;
          return weather
            ? { id: c.id, hook: 1, standalone: 2, payoff: 1, emotion: 0, share: 0, verdict: 'drop' }
            : { id: c.id, hook: 8, standalone: 8, payoff: 8, emotion: 6, share: 7, verdict: 'keep' };
        }),
      })),
    };
    const res = await selectTranscriptFirst({
      words,
      limits: { minSec: 8, maxSec: 30 },
      mixMode: 'balanced',
      maxClips: 3,
      language: 'en',
      model,
    });
    expect(model.propose).toHaveBeenCalledTimes(1);
    expect(model.evaluate).toHaveBeenCalled();
    expect(res.evaluatedCount).toBeGreaterThan(0);
    expect(res.clips.some((c) => c.text.includes('weather'))).toBe(false);
    expect(res.clips[0].title).toBe('Hire later');

    const clip = toViralClipCandidate(res.clips[0], res.sentences, {
      assetId: 'a1',
      assetIndex: 0,
      totalDur: 200,
      rank: 0,
      lang: 'en',
      layout: 'auto_speaker',
      scoredBy: 'test',
    });
    expect(clip.selection).toBe('transcript');
    expect(clip.rubric?.hook).toBe(8);
    expect(clip.hookHeadline).toBe('SELL FIRST');
    // Clip ends sit between sentences, never inside a word.
    const first = res.sentences[res.clips[0].from];
    expect(clip.startTime).toBeLessThanOrEqual(first.start);
    expect(clip.startTime).toBeGreaterThan(res.sentences[res.clips[0].from - 1].end);
  });

  it('keeps local results when the model fails', async () => {
    const model: ViralModelCaller = {
      propose: async () => {
        throw new Error('offline');
      },
      evaluate: async () => {
        throw new Error('offline');
      },
    };
    const res = await selectTranscriptFirst({
      words: speak(PODCAST),
      limits: { minSec: 8, maxSec: 30 },
      mixMode: 'balanced',
      maxClips: 2,
      language: 'en',
      model,
    });
    expect(res.clips.length).toBe(2);
    expect(res.errors).toContain('offline');
    expect(res.evaluatedCount).toBe(0);
  });

  it('pads clip times without crossing into neighbouring sentences', () => {
    const sentences = segmentSentences(speak(PODCAST, 0.1));
    const c = buildLocalCandidates(sentences, opts)[0];
    const t = paddedTimes(c, sentences, 999);
    if (c.from > 0) expect(t.startTime).toBeGreaterThanOrEqual((sentences[c.from - 1].end + c.start) / 2 - 1e-6);
    if (c.to < sentences.length - 1) expect(t.endTime).toBeLessThanOrEqual((c.end + sentences[c.to + 1].start) / 2 + 1e-6);
  });
});
