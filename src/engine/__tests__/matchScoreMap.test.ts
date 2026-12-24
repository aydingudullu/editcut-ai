import { describe, expect, it } from 'vitest';
import type { ScoreboardOcrReading } from '../../types/studio';
import { parseMatchClockMinutes } from '../directorOcrEngine';
import { buildMatchScoreMap, clusterCenter, isInPlay, matchMinuteAt } from '../matchScoreMap';

interface Goal {
  t: number;
  side: 'home' | 'away';
  /** Seconds until the board shows it. */
  lag: number;
  /** Set when the goal is taken back at this time. */
  undoneAt?: number;
}
interface Match {
  kickoff: number;
  half1End: number;
  half2Start: number;
  end: number;
  duration: number;
  goals: Goal[];
  hidden?: Array<[number, number]>;
}

/** A broadcast with a studio before, between and after the halves; the board hides after each goal. */
function scoreboard(m: Match, misread?: (r: ScoreboardOcrReading) => ScoreboardOcrReading) {
  let frames = 0;
  const at = (t: number): ScoreboardOcrReading => {
    frames++;
    const live = (t >= m.kickoff && t < m.half1End) || (t >= m.half2Start && t < m.end);
    const hidden =
      !live ||
      m.goals.some((g) => t > g.t + 3 && t < g.t + g.lag) ||
      (m.hidden ?? []).some(([a, b]) => t > a && t < b);
    const base = { timeSec: t, eventType: 'none' as const, rawText: '', confidence: 0.95 };
    if (hidden) {
      return { ...base, visible: false, homeTeam: '', awayTeam: '', homeScore: null, awayScore: null, minute: '' };
    }
    const on = m.goals.filter((g) => t >= g.t + g.lag && (g.undoneAt === undefined || t < g.undoneAt));
    const clock = t < m.half2Start ? t - m.kickoff : 2700 + t - m.half2Start;
    const reading: ScoreboardOcrReading = {
      ...base,
      visible: true,
      homeTeam: 'GS',
      awayTeam: 'FB',
      homeScore: on.filter((g) => g.side === 'home').length,
      awayScore: on.filter((g) => g.side === 'away').length,
      minute: `${Math.floor(clock / 60)}:${String(Math.floor(clock % 60)).padStart(2, '0')}`,
    };
    return misread ? misread(reading) : reading;
  };
  return { read: async (times: number[]) => times.map(at), count: () => frames };
}

const base: Match = {
  kickoff: 600,
  half1End: 3420,
  half2Start: 4380,
  end: 7320,
  duration: 7500,
  goals: [],
};
const map = (m: Match, misread?: Parameters<typeof scoreboard>[1]) => {
  const board = scoreboard(m, misread);
  return buildMatchScoreMap({ startSec: 0, endSec: m.duration, read: board.read }).then((r) => ({ map: r!, board }));
};
/** The goal lies between the last old score and the first new one. */
const brackets = (r: { beforeSec: number; afterSec: number }, g: Goal) =>
  r.beforeSec <= g.t + 4 && r.afterSec >= g.t && r.afterSec - r.beforeSec <= g.lag + 25;

describe('buildMatchScoreMap', () => {
  it('places both halves from the match clock and leaves the studio out', async () => {
    const { map: r } = await map(base);
    const [h1, h2] = r.phases;
    expect(Math.abs(h1.startSec - 600)).toBeLessThan(3);
    expect(Math.abs(h2.startSec - 4380)).toBeLessThan(3);
    expect(h1.endSec).toBeGreaterThanOrEqual(3420);
    expect(h1.endSec).toBeLessThan(3445);
    expect(h2.endSec).toBeGreaterThanOrEqual(7320);
    expect(h2.endSec).toBeLessThan(7345);
    expect(isInPlay(r.phases, 3900)).toBe(false);
    expect(isInPlay(r.phases, 300)).toBe(false);
    expect(isInPlay(r.phases, 5000)).toBe(true);
    expect(r.goals).toEqual([]);
  });

  it('finds a goal in the second minute, before the first frame it looks at', async () => {
    const g: Goal = { t: 690, side: 'home', lag: 30 };
    const { map: r } = await map({ ...base, goals: [g] });
    expect(r.startScore).toEqual([0, 0]);
    expect(r.goals).toHaveLength(1);
    expect(brackets(r.goals[0], g)).toBe(true);
  });

  it('finds goals in both halves with the score each one made', async () => {
    const goals: Goal[] = [
      { t: 840, side: 'home', lag: 30 },
      { t: 5580, side: 'away', lag: 20 },
      { t: 6660, side: 'home', lag: 40 },
    ];
    const { map: r } = await map({ ...base, goals });
    expect(r.goals.map((g) => `${g.home}-${g.away}`)).toEqual(['1-0', '1-1', '2-1']);
    r.goals.forEach((g, i) => expect(brackets(g, goals[i])).toBe(true));
    expect(r.halfTimeScore).toEqual([1, 0]);
    expect(r.finalScore).toEqual([2, 1]);
    expect(r.complete).toBe(true);
  });

  describe('stoppage time', () => {
    // 90:00 falls on 7080; the whistle goes 237 s later, as in a real broadcast
    const late: Match = { ...base, end: 7317 };
    const frozen = (r: ScoreboardOcrReading) => (r.timeSec >= 7080 ? { ...r, minute: '90:00' } : r);
    const counter = (r: ScoreboardOcrReading) => {
      const added = Math.floor(r.timeSec - 7080);
      return added >= 0 ? { ...r, minute: `${Math.floor(added / 60)}:${String(added % 60).padStart(2, '0')}` } : r;
    };

    it.each([['stands still at 90:00', frozen], ['counts the added time from 0:00', counter]])(
      'follows the match to the whistle and finds a 90+3 goal when the clock %s',
      async (_name, clock) => {
        const goals: Goal[] = [{ t: 7260, side: 'away', lag: 20 }];
        const { map: r } = await map({ ...late, goals }, clock);
        expect(r.phases[1].endSec).toBeGreaterThanOrEqual(7317);
        expect(r.phases[1].endSec).toBeLessThan(7342);
        expect(r.goals.map((g) => `${g.home}-${g.away}`)).toEqual(['0-1']);
        expect(matchMinuteAt(r.phases, 7270)).toBe("90+4'");
      }
    );

    it('looks past a replay that hides the board near the end', async () => {
      const { map: r } = await map({ ...late, hidden: [[7240, 7300]] }, frozen);
      expect(r.phases[1].endSec).toBeGreaterThanOrEqual(7300);
    });
  });

  it('gives the match minute of a moment', async () => {
    const { map: r } = await map(base);
    expect(matchMinuteAt(r.phases, 690)).toBe("2'");
    expect(matchMinuteAt(r.phases, 5590)).toBe("66'");
    expect(matchMinuteAt(r.phases, 3400)).toBe("45+2'");
    expect(matchMinuteAt(r.phases, 3900)).toBeUndefined();
  });

  it('does not search a half without goals', async () => {
    const goals: Goal[] = [{ t: 5580, side: 'home', lag: 20 }];
    const seen: number[] = [];
    const board = scoreboard({ ...base, goals });
    const r = await buildMatchScoreMap({
      startSec: 0,
      endSec: base.duration,
      read: (times) => {
        seen.push(...times);
        return board.read(times);
      },
    });
    expect(r!.goals).toHaveLength(1);
    const inHalf = (a: number, b: number) => seen.filter((t) => t > a && t < b).length;
    expect(inHalf(700, 3000)).toBeLessThan(8); // only the frames that looked for the clock
    expect(inHalf(4600, 7000)).toBeGreaterThan(8);
  });

  it('ignores lone misread scores', async () => {
    const goals: Goal[] = [{ t: 2000, side: 'home', lag: 25 }];
    let n = 0;
    const { map: r } = await map({ ...base, goals }, (x) => (++n % 9 === 0 ? { ...x, homeScore: 7 } : x));
    expect(r.goals.map((g) => `${g.home}-${g.away}`)).toEqual(['1-0']);
    expect(brackets(r.goals[0], goals[0])).toBe(true);
  });

  it('keeps a disallowed goal apart from the real one', async () => {
    const off: Goal = { t: 5900, side: 'home', lag: 15, undoneAt: 6060 };
    const real: Goal = { t: 6600, side: 'home', lag: 25 };
    const { map: r } = await map({ ...base, goals: [off, real] });
    expect(r.goals).toHaveLength(1);
    expect(brackets(r.goals[0], real)).toBe(true);
  });

  it('starts from the score on screen when the clip opens mid-match', async () => {
    const goals: Goal[] = [
      { t: 900, side: 'home', lag: 20 },
      { t: 5580, side: 'home', lag: 20 },
    ];
    const board = scoreboard({ ...base, goals });
    const r = await buildMatchScoreMap({ startSec: 1800, endSec: base.duration, read: board.read });
    expect(r!.phases[0]).toMatchObject({ kind: 'first_half', startSec: 1800, startsInClip: false });
    expect(r!.startScore).toEqual([1, 0]);
    expect(r!.goals).toHaveLength(1);
    expect(brackets(r!.goals[0], goals[1])).toBe(true);
  });

  it('gives up when no match clock is readable', async () => {
    const board = scoreboard(base, (x) => ({ ...x, minute: '' }));
    expect(await buildMatchScoreMap({ startSec: 0, endSec: base.duration, read: board.read })).toBeNull();
  });
});

describe('clusterCenter', () => {
  it('drops values that stand alone', () => {
    expect(clusterCenter([600, 604, 598, 4200])).toEqual({ center: 600, size: 3 });
  });
});

describe('parseMatchClockMinutes', () => {
  it('rejects -1 and handles added time and MM:SS', () => {
    expect(parseMatchClockMinutes('-1')).toBeNull();
    expect(parseMatchClockMinutes("45+2'")).toBe(47);
    expect(parseMatchClockMinutes('29:23')).toBeCloseTo(29.38, 2);
  });
});

describe('rawText MM:SS clock precision', () => {
  it('uses exact MM:SS from rawText when minute is rounded', async () => {
    const m: Match = {
      kickoff: 613,
      half1End: 3420,
      half2Start: 4380,
      end: 7320,
      duration: 7782,
      goals: [{ t: 3013, side: 'away', lag: 25 }],
    };
    const board = scoreboard(m, (r) => ({
      ...r,
      minute: `${r.minute.split(':')[0]}'`,
      rawText: `FEN ${r.homeScore} ${r.awayScore} LYO ${r.minute}`,
    }));
    const r = await buildMatchScoreMap({ startSec: 0, endSec: m.duration, read: board.read });
    expect(r).not.toBeNull();
    expect(Math.abs(r!.phases[0].startSec - 613)).toBeLessThan(3);
    expect(r!.goals).toHaveLength(1);
    expect(`${r!.goals[0].home}-${r!.goals[0].away}`).toBe('0-1');
  });
});
