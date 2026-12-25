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
  pcm: null as Float32Array | null,
  heard: [] as unknown[],
  embedError: false,
  transcribeArgs: {} as Record<string, unknown>,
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

// Stands in for the sentence model: talk about a chance points one way, all other talk another way
vi.mock('../semanticIndexClient', () => ({
  getSemanticIndex: () => ({
    state: { enabled: true },
    embedTexts: async (_kind: string, texts: string[]) => {
      if (state.embedError) throw new Error('model yok');
      return texts.map((t) => (/kaçtı|kaçırdı/.test(t) ? [1, 0] : [0, 1]));
    },
  }),
}));
vi.mock('../localModelEngine', async (original) => ({
  ...(await original<typeof import('../localModelEngine')>()),
  resampleTo16kMonoFloat32: async () => ({ pcm: state.pcm, duration: DURATION }),
  transcribePcmWithLocalOnnxModel: async (p: Record<string, unknown>) => {
    state.transcribeArgs = p;
    if (state.heard.length === 0) throw new Error('model yok');
    return state.heard;
  },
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

const summary = async (captions: CaptionWord[], targetDurationSec?: number) => {
  const res = await buildDataDrivenMatchHighlightPlan({
    assets: [asset], v1Clips: [videoClip], captions, markers: [], lang: 'tr', provider: 'ollama', ollamaBaseUrl: 'http://x', targetDurationSec,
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
/** Ordinary talk all through both halves, as in a full transcript. */
const chatter = (): CaptionWord[] =>
  Array.from({ length: 125 }, (_, m) => m * 60 + 45)
    .filter((t) => (t > KICKOFF && t < HALF_TIME - 10) || (t > RESTART && t < FULL_TIME - 10))
    .flatMap((t) => say(t, 'Orta sahada topu çeviriyorlar şimdi.'));
const inOrder = (...parts: CaptionWord[][]) => parts.flat().sort((a, b) => a.startTime - b.startTime);
const deadTime = (c: { from: number; to: number }) => (c.from < KICKOFF - 1 || c.to > HALF_TIME + 25) && c.from < RESTART - 1;

let run = 0;
beforeEach(() => {
  asset.id = videoClip.assetId = `match_${++run}`; // a new file, so no earlier analysis is reused
  state.llm = () => [];
  state.offPitch = () => false;
  state.clockReadable = true;
  state.ocrFramesAvailable = true;
  state.frames = 0;
  state.pcm = null;
  state.heard = [];
  state.embedError = false;
  asset.file = undefined;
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
    expect(cuts[0].from).toBeLessThanOrEqual(KICKOFF + 1);
    expect(cuts[0].to).toBeGreaterThan(KICKOFF);
    // The call of the final whistle is heard to its end
    const last = cuts[cuts.length - 1];
    expect(last.from).toBeLessThan(FULL_TIME + 2);
    expect(last.to).toBeGreaterThan(7324);
    expect(last.to).toBeLessThan(FULL_TIME + 30);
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
    expect(penalty!.matchMinute).toMatch(/^7[23]'$/); // from the match clock, whatever the model said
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
    expect(save!.matchMinute).toMatch(/^2[01]'$/);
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

  it('makes no summary of a long match whose score cannot be read', async () => {
    state.ocrFramesAvailable = false;
    await expect(summary(commentary())).rejects.toThrow('Skor okunamadığı için maç özeti çıkarılmadı');
  });

  it('keeps a goal that follows a play whose minute the model took from the video time', async () => {
    state.llm = () => [
      { eventType: 'woodwork', triggerTime: 5200, startTime: 5190, endTime: 5215, title: 'Direk', minute: '86:40', confidence: 0.9 },
    ];
    const { res, cuts } = await summary(commentary());
    expect(res.goalCount).toBe(3);
    expect(cuts.some((c) => c.type === 'goal' && c.from < 5580 && c.to > 5580)).toBe(true);
  });

  it('keeps to the length that was asked for and still shows every goal', async () => {
    const free = await summary(commentary());
    const { res, cuts } = await summary(commentary(), 120);
    expect(free.res.totalSummarySec).toBeGreaterThan(140);
    expect(res.totalSummarySec).toBeLessThanOrEqual(126);
    for (const g of GOALS) expect(cuts.some((c) => c.type === 'goal' && c.from < g.t && c.to > g.t)).toBe(true);
  });

  it('opens with the words at kick-off and ends when the result is said', async () => {
    const captions = inOrder(
      commentary().filter((w) => w.startTime < 7300),
      say(596, 'Kadıköy hazır. Milyonlar hazır.'),
      say(7316, "Ve Kadıköy'de son düdük."),
      say(7324, 'İki takım da sahadan ikişer golle ayrılıyor, maçın sonucu iki iki.'),
      say(7330, 'Şimdi oyuncular tribünlere gidiyor, taraftarlar onları alkışlıyor.'),
      say(7440, 'Yayınımızı noktalıyoruz. Hoşça kalın, mutlu geceler.')
    );
    const { cuts } = await summary(captions);
    expect(cuts[0].from).toBeLessThan(596.5);
    const last = cuts[cuts.length - 1];
    expect(last.from).toBeLessThan(7316);
    expect(last.to).toBeGreaterThan(7327);
    expect(last.to).toBeLessThan(7330);
  });

  it('does not take "tek gol var" for a goal ruled out by the video referee', async () => {
    const { cuts } = await summary(inOrder(commentary(), say(3400, 'Tek gol var. O tek gol dakikada.')));
    expect(cuts.some((c) => c.type === 'var')).toBe(false);
  });

  it.each([
    ['Hakem kırmızı kart gösterdi.', 'red_card'],
    ['Kırmızı kartını gördü ve oyun dışında.', 'red_card'],
    ['Hakemden Kırmızıkart geldi.', 'red_card'],
    ['İkinci sarıdan oyun dışı kaldı.', 'red_card'],
    ['Hakem sarı kartını çıkardı.', 'yellow_card'],
  ])('shows the card in "%s" at the template length', async (said, type) => {
    const { cuts } = await summary(inOrder(commentary(), say(5300, said)), 180);
    expect(cuts.some((c) => c.type === type && c.from < 5300 && c.to > 5302)).toBe(true);
  });

  it('has room for saves, cards and the woodwork at the template length of 3 minutes', async () => {
    const captions = inOrder(
      commentary(),
      say(1500, 'Hakemden Sarıkart geldi.'), // Whisper writes it as one word
      say(5300, 'Hakem penaltı noktasını gösterdi.')
    );
    const { res, cuts } = await summary(captions, 180);
    const types = cuts.map((c) => c.type);
    expect(types).toEqual(expect.arrayContaining(['big_save', 'yellow_card', 'woodwork', 'penalty']));
    expect(types.filter((t) => t === 'goal')).toHaveLength(3);
    expect(res.totalSummarySec).toBeLessThanOrEqual(189);
  });

  it.each([undefined, 180])('shows how a play developed even when the model starts it late (length %s)', async (target) => {
    state.llm = () => [
      { eventType: 'chance', triggerTime: 5200, startTime: 5196, endTime: 5207, title: 'Şut', confidence: 0.99 },
      { eventType: 'big_save', triggerTime: 6000, startTime: 5996, endTime: 6048, title: 'Kurtarış', confidence: 0.99 },
    ];
    const { cuts } = await summary(inOrder(commentary(), say(5199, 'Uzaktan sert bir şut.')), target);
    for (const t of [5200, 6000]) expect(cuts.some((c) => c.from <= t - 10.5 && c.to >= t + 6)).toBe(true);
    for (const g of GOALS) expect(cuts.some((c) => c.type === 'goal' && c.from <= g.t - 9 && c.to > g.t)).toBe(true);
  });

  it('writes down the whole of both halves when an earlier transcript holds only the loud parts', async () => {
    asset.file = new File([], 'mac.mp4');
    state.pcm = new Float32Array(16000 * 60);
    state.heard = inOrder(chatter(), commentary());
    const { res } = await summary(say(690, 'Gooool top ağlarda!'));
    expect(res.analyzerResult!.autoGeneratedCaptions).toBe(state.heard);
  });

  it('listens to the match once and keeps the transcript for the next try', async () => {
    asset.file = new File([], 'mac.mp4');
    state.pcm = new Float32Array(16000 * 60);
    state.heard = inOrder(chatter(), commentary());
    await summary([]);
    expect(state.transcribeArgs).toMatchObject({ wordTimingPass: false, keepCheckpoint: true });
  });

  it('gives a local model only the stretches where something may have happened', async () => {
    const prompts: string[] = [];
    state.llm = (prompt) => {
      prompts.push(prompt);
      return [];
    };
    const captions = inOrder(chatter(), commentary());
    await summary(captions);
    const read = prompts.join('\n');
    const all = captions.filter((w) => w.text === 'Orta').length;
    expect(read.match(/Orta sahada/g)!.length).toBeLessThan(all / 2);
    expect(read.match(/Gooool top ağlarda/g)!.length).toBeGreaterThanOrEqual(3);
    expect(read).toContain('Top direkten döndü');
  });

  it('gives up on a local model that does not answer, without asking the server the same again', async () => {
    let asked = 0;
    state.llm = () => {
      asked++;
      throw new Error('280 saniye içinde yanıt vermedi');
    };
    state.embedError = true; // without the meaning search it has to read everything, in many parts
    const server = vi.fn();
    vi.stubGlobal('fetch', server);
    const busy = Array.from({ length: 700 }, (_, i) => KICKOFF + 10 + i * 4).flatMap((t) => say(t, 'Topu çeviriyorlar şimdi yine burada.'));
    const { res } = await summary(inOrder(busy, commentary()));
    vi.unstubAllGlobals();
    expect(asked).toBe(2);
    expect(server).not.toHaveBeenCalled();
    expect(res.goalCount).toBe(3);
  });

  it('says so when the commentary cannot be transcribed', async () => {
    asset.file = new File([], 'mac.mp4');
    state.pcm = new Float32Array(16000 * 60);
    const { res } = await summary([]);
    expect(res.goalCount).toBe(3);
    expect(res.plan.summary).toContain('Spiker sesi yazıya dökülemedi');
  });

  it('says so when the meaning search does not run', async () => {
    state.embedError = true;
    const { res } = await summary(inOrder(chatter(), commentary()));
    expect(res.goalCount).toBe(3);
    expect(res.plan.summary).toContain('anlamsal arama çalışmadı');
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
