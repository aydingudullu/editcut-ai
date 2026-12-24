import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptionWord, MediaAsset, ScoreboardOcrReading, TimelineClip } from '../../types/studio';

// A 125-minute broadcast: studio, first half, adverts and studio, second half, studio.
const KICKOFF = 600;
const HALF_TIME = 3420;
const RESTART = 4380;
const FULL_TIME = 7320;
const DURATION = 7500;
const BOARD_LAG = 30;
const GOALS = [
  { t: 690, home: 1, away: 0 },
  { t: 5580, home: 1, away: 1 },
  { t: 6660, home: 2, away: 1 },
];

const state = vi.hoisted(() => ({
  llm: (_prompt: string): unknown[] => [],
  frames: 0,
  offPitch: (_t: number): boolean => false,
  clockReadable: true,
  ocrFramesAvailable: true,
}));

function read(t: number): ScoreboardOcrReading {
  state.frames++;
  const live = (t >= KICKOFF && t < HALF_TIME) || (t >= RESTART && t < FULL_TIME);
  const hidden = !live || GOALS.some((g) => t > g.t + 3 && t < g.t + BOARD_LAG);
  const base = { timeSec: t, homeTeam: 'GS', awayTeam: 'FB', eventType: 'none' as const, rawText: '', confidence: 0.95 };
  if (hidden) return { ...base, visible: false, homeScore: null, awayScore: null, minute: '' };
  const goal = GOALS.filter((g) => t >= g.t + BOARD_LAG).pop();
  const clock = t < HALF_TIME ? t - KICKOFF : 2700 + t - RESTART;
  return {
    ...base,
    visible: true,
    homeScore: goal?.home ?? 0,
    awayScore: goal?.away ?? 0,
    minute: state.clockReadable ? `${Math.floor(clock / 60)}:${String(Math.floor(clock % 60)).padStart(2, '0')}` : '',
  };
}

vi.mock('../directorOcrEngine', async (original) => ({
  ...(await original<typeof import('../directorOcrEngine')>()),
  sampleScoreboardFramesFromVideo: async (p: { clipStartTime: number; customTimestamps: number[] }) =>
    state.ocrFramesAvailable
      ? p.customTimestamps.map((t) => ({ timeSec: Number((p.clipStartTime + t).toFixed(2)), mimeType: 'image/jpeg', data: '' }))
      : [],
  requestScoreboardOcrBatch: async (p: { frames: Array<{ timeSec: number }> }) => ({
    engine: 'test',
    modelUsed: 'test',
    readings: p.frames.map((f) => read(f.timeSec)),
  }),
}));
vi.mock('../ollamaClient', async (original) => ({
  ...(await original<typeof import('../ollamaClient')>()),
  callOllamaDirectJson: async (p: { userPrompt: string }) => ({ modelUsed: 'test', json: { events: state.llm(p.userPrompt) } }),
}));
vi.mock('../mobileClipEngine', async (original) => ({
  ...(await original<typeof import('../mobileClipEngine')>()),
  scoreMatchMomentFramesWithMobileClip: async (p: { moments: Array<{ key: string; timesSec: number[] }> }) =>
    p.moments.map((m) => ({
      key: m.key,
      timeSec: m.timesSec[1],
      topTag: '',
      margin: 0,
      visualHookScore: 50,
      offPitch: state.offPitch(m.timesSec[1]),
    })),
}));

import {
  buildDataDrivenMatchHighlightPlan,
  buildMatchCutMarkers,
  enforceMonotonicScores,
  runMatchHighlightAnalyzer,
} from '../matchHighlightAnalyzer';

const say = (t: number, text: string): CaptionWord[] =>
  text.split(' ').map((w, i) => ({
    id: `${t}_${i}`,
    text: w,
    startTime: Number((t + i * 0.4).toFixed(2)),
    endTime: Number((t + i * 0.4 + 0.35).toFixed(2)),
    cut: false,
    censored: false,
  }));

function commentary(goalCalls = true): CaptionWord[] {
  const words = [
    ...say(575, 'İyi akşamlar sayın seyirciler, karşılaşma başlıyor.'),
    ...say(2000, 'Kaleci kurtardı harika.'),
    ...say(2600, 'Top direkten döndü!'),
    ...say(3600, 'İlk yarıda maç nasıl öne geçti ona bakalım.'),
    ...say(3900, 'Bu fırsat kaçmaz penaltı gibi indirim!'),
    ...say(4100, 'O kırmızı kart çok tartışılır.'),
    ...say(5000, 'Kaleci kurtardı yine.'),
    ...say(7322, 'Son düdük geldi, karşılaşma sona erdi. Hoşça kalın.'),
  ];
  if (goalCalls) for (const g of GOALS) words.push(...say(g.t + 3, 'Gooool top ağlarda!'));
  return words.sort((a, b) => a.startTime - b.startTime);
}

const asset = { id: 'match', type: 'video', name: 'mac.mp4', url: 'blob:match', duration: DURATION } as MediaAsset;
const videoClip = {
  id: 'v', assetId: 'match', trackId: 'V1', type: 'video', name: 'mac', startTime: 0, duration: DURATION, sourceOffset: 0, speed: 1,
} as TimelineClip;

const summary = async (captions: CaptionWord[]) => {
  const res = await buildDataDrivenMatchHighlightPlan({
    assets: [asset], v1Clips: [videoClip], captions, markers: [], lang: 'tr', provider: 'ollama', ollamaBaseUrl: 'http://x',
  });
  const cuts = res.plan.shots.map((s) => ({
    type: s.eventType,
    label: s.actLabel,
    from: s.sourceOffsetRatio * DURATION,
    to: s.sourceOffsetRatio * DURATION + s.durationSec,
    replay: s.replayOverlay ? s.replayOverlay.sourceOffsetRatio * DURATION : null,
  }));
  return { res, cuts };
};
const deadTime = (c: { from: number; to: number }) => (c.from < KICKOFF - 1 || c.to > HALF_TIME + 25) && c.from < RESTART - 1;

let run = 0;
beforeEach(() => {
  asset.id = videoClip.assetId = `match_${++run}`; // a new file, so no earlier analysis is reused
  state.llm = () => [];
  state.offPitch = () => false;
  state.clockReadable = true;
  state.ocrFramesAvailable = true;
  state.frames = 0;
});

describe('match summary', () => {
  it('holds every goal and nothing from half-time, between the opening and closing words', async () => {
    const { res, cuts } = await summary(commentary());
    expect(res.goalCount).toBe(3);
    for (const g of GOALS) {
      const cut = cuts.filter((c) => c.type === 'goal' && c.from < g.t && c.to > g.t);
      expect(cut).toHaveLength(1);
      // The replay plays 6 s of source: the goal has to be in it
      expect(cut[0].replay).toBeLessThan(g.t);
      expect(cut[0].replay! + 6).toBeGreaterThan(g.t);
    }
    expect(cuts.slice(1).filter(deadTime)).toEqual([]);
    // Opening starts strictly at kickoff, closing ends strictly at the detected final whistle phase end
    const phases = res.analyzerResult!.scoreMap!.phases;
    expect(cuts[0].from).toBeGreaterThanOrEqual(phases[0].startSec - 0.1);
    expect(cuts[0].to).toBeGreaterThan(KICKOFF);
    const last = cuts[cuts.length - 1];
    expect(last.from).toBeLessThan(FULL_TIME);
    expect(last.to).toBeLessThanOrEqual(phases[phases.length - 1].endSec + 0.1);
    // Replays ONLY on goal and penalty plays
    expect(cuts.filter((c) => c.type !== 'goal' && c.type !== 'penalty').every((c) => c.replay === null)).toBe(true);
  });

  it('keeps the goal in the cut without commentary, and cuts no replay from a guess', async () => {
    const { cuts } = await summary(commentary(false));
    for (const g of GOALS) {
      const cut = cuts.find((c) => c.type === 'goal' && c.from < g.t - 5 && c.to > g.t + 5);
      expect(cut).toBeDefined();
      expect(cut!.replay).toBeNull();
    }
  });

  it('drops times the model made up', async () => {
    state.llm = () => [{ eventType: 'goal', triggerTime: 124.5, startTime: 110, endTime: 156, title: 'Gol', priority: 10, confidence: 0.9 }];
    const { res, cuts } = await summary(commentary());
    expect(res.goalCount).toBe(3);
    expect(cuts.some((c) => c.from < 500)).toBe(false);
  });

  it('drops a play whose picture is not the match, but never a goal on the scoreboard', async () => {
    state.offPitch = () => true;
    const { res, cuts } = await summary(commentary());
    expect(res.goalCount).toBe(3);
    expect(cuts.some((c) => c.type === 'big_save' || c.type === 'woodwork')).toBe(false);
    expect(res.plan.summary).toContain('MobileCLIP');
  });

  it('says so when the match clock cannot be read', async () => {
    state.clockReadable = false;
    const { res, cuts } = await summary(commentary());
    expect(res.analyzerResult!.scoreMap).toBeUndefined();
    expect(res.plan.summary).toContain('Maç saati okunamadığı');
    expect(res.plan.summary).toContain('3/3 gol doğrulandı');
    expect(res.plan.summary).toContain('1 doğrulanmamış gol adayı');
    expect(cuts.filter((c) => c.type === 'goal' && c.label.includes('Doğrulanmadı')).every((c) => c.replay === null)).toBe(true);
  });

  it('gives the HUD the same cuts and does not analyse twice', async () => {
    const captions = commentary();
    const analysis = await runMatchHighlightAnalyzer({
      videoClip, asset, captions, totalDuration: DURATION, corner: 'top-left', lang: 'tr', provider: 'ollama', ollamaBaseUrl: 'http://x',
    });
    const markers = buildMatchCutMarkers({ analysis, videoClip, captions, lang: 'tr' });
    const read = state.frames;
    const { cuts } = await summary(captions);
    expect(state.frames).toBe(read);
    expect(cuts.map((c) => [Math.round(c.from), Math.round(c.to)])).toEqual(
      markers.map((m) => [Math.round(m.time), Math.round(m.endTime!)])
    );
  });

  it('never lets a later LLM event revert the score backward (1-1 -> 0-1) or invent a raw video MM:SS minute', async () => {
    state.llm = () => [
      {
        eventType: 'woodwork',
        triggerTime: 6200,
        startTime: 6188,
        endTime: 6225,
        title: 'Direkten Dönen Gol',
        scoreSnapshot: '0-1',
        minute: "80'",
        priority: 7,
        confidence: 0.9,
      },
      {
        eventType: 'penalty',
        triggerTime: 6000,
        startTime: 5988,
        endTime: 6025,
        title: 'Penaltı: Kritik Karar',
        priority: 9,
        confidence: 0.9,
      },
    ];
    const { res } = await summary(commentary());
    const woodwork = res.plan.shots.find((s) => s.actLabel.includes('Direkten Dönen Gol'));
    expect(woodwork).toBeDefined();
    expect(woodwork!.scoreDisplay).toBe('1-1');
    expect(woodwork!.actLabel).toContain('(1-1)');
    expect(woodwork!.actLabel).not.toContain('(0-1)');
    const penalty = res.plan.shots.find((s) => s.eventType === 'penalty');
    expect(penalty).toBeDefined();
    expect(penalty!.matchMinute).toBeUndefined();
  });

  it('clamps backward scores chronologically even without a scoreMap', () => {
    const fixed = enforceMonotonicScores([
      {
        id: 'a',
        eventType: 'goal',
        triggerTime: 4433,
        startTime: 4418,
        endTime: 4442,
        label: "Mason Greenwood Golü (1-1) · 73'",
        scoreSnapshot: '1-1',
        homeScore: 1,
        awayScore: 1,
        confidence: 0.9,
        priority: 8,
        source: 'Transcript',
        color: '#10B981',
      },
      {
        id: 'b',
        eventType: 'woodwork',
        triggerTime: 6461,
        startTime: 6453,
        endTime: 6469,
        label: "Direkten Dönen Gol (0-1) · 80'",
        scoreSnapshot: '0-1',
        homeScore: 0,
        awayScore: 1,
        confidence: 0.8,
        priority: 7,
        source: 'Transcript',
        color: '#E5A93C',
      },
    ]);
    expect(fixed[0].scoreSnapshot).toBe('1-1');
    expect(fixed[1].scoreSnapshot).toBe('1-1');
    expect(fixed[1].homeScore).toBe(1);
    expect(fixed[1].awayScore).toBe(1);
    expect(fixed[1].label).toBe("Direkten Dönen Gol (1-1) · 80'");
  });

  it('drops non-VAR goal replay chatter when scoreMap is complete and strips punctuation-only minutes', async () => {
    state.llm = () => [
      {
        eventType: 'goal',
        triggerTime: 6250,
        startTime: 6238,
        endTime: 6275,
        title: 'Greenwood Beraberliği Getirdi',
        minute: ',',
        priority: 10,
        confidence: 1,
        quote: 'Enfes bir gol attı. Beraberliği getirdi.',
      },
      {
        eventType: 'big_save',
        triggerTime: 1800,
        startTime: 1790,
        endTime: 1815,
        title: 'Kaleci Kurtarışı',
        minute: ',',
        priority: 7,
        confidence: 0.9,
      },
    ];
    const { res } = await summary(commentary());
    expect(res.plan.shots.some((s) => s.actLabel.includes('Greenwood Beraberliği Getirdi'))).toBe(false);
    const save = res.plan.shots.find((s) => s.actLabel.includes('Kaleci Kurtarışı'));
    expect(save).toBeDefined();
    expect(save!.matchMinute).toBeUndefined();
    expect(save!.actLabel).not.toContain('· ,');
  });

  it('uses the spoken goal call instead of an LLM timestamp echoing the scoreboard flip time', async () => {
    const goal2 = GOALS[1]; // t=5580
    const captions = [
      ...commentary(false),
      ...say(goal2.t + 3, 'Gooool top ağlarda!'),
    ].sort((a, b) => a.startTime - b.startTime);
    state.llm = (prompt) => {
      const m = prompt.match(/"timeSec":\s*(56\d\d(?:\.\d+)?)/);
      if (!m) return [];
      return [
        {
          eventType: 'goal',
          triggerTime: Number(m[1]), // mimics LLM copying afterSec verbatim
          startTime: Number(m[1]) - 15,
          endTime: Number(m[1]) + 25,
          title: 'Eşitlik Golü',
          priority: 10,
          confidence: 1,
          quote: 'Gooool top ağlarda!',
        },
      ];
    };
    const { res, cuts } = await summary(captions);
    const g2Cut = cuts.find((c) => c.type === 'goal' && c.from < goal2.t && c.to > goal2.t);
    expect(g2Cut).toBeDefined();
    expect(g2Cut!.replay).not.toBeNull();
    // Replay runs at 1.0x and covers the actual goal second (5580), not just celebration.
    const g2Shot = res.plan.shots.find(
      (s) => s.eventType === 'goal' && s.sourceOffsetRatio * DURATION < goal2.t && s.sourceOffsetRatio * DURATION + s.durationSec > goal2.t
    );
    expect(g2Shot!.replayOverlay?.speed).toBe(1.0);
    expect(g2Cut!.replay!).toBeLessThan(goal2.t);
    expect(g2Cut!.replay! + g2Shot!.replayOverlay!.durationSec).toBeGreaterThan(goal2.t);
  });

  it('reports OCR as error instead of skipped when no video frames can be decoded', async () => {
    state.ocrFramesAvailable = false;
    const analysis = await runMatchHighlightAnalyzer({
      videoClip,
      asset,
      captions: commentary(),
      totalDuration: DURATION,
      corner: 'top-left',
      lang: 'tr',
      provider: 'ollama',
      ollamaBaseUrl: 'http://x',
    });
    expect(analysis.scoreMap).toBeUndefined();
    expect(analysis.ocrStatus).toBe('error');
    expect(analysis.ocrError).toBeTruthy();
  });

  it('does not treat outside-the-box handball complaints as penalties', async () => {
    const captions = [
      ...commentary(),
      ...say(6214, 'İtirazımız var. Dışarıda bir elle oynama bekledik.'),
    ].sort((a, b) => a.startTime - b.startTime);
    const { cuts } = await summary(captions);
    const falsePenalty = cuts.find((c) => c.type === 'penalty' && c.from <= 6225 && c.to >= 6214);
    expect(falsePenalty).toBeUndefined();
  });
});
