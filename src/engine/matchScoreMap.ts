import type { ScoreboardOcrReading } from '../types/studio';
import {
  extractScoreTransitionsFromReadings,
  type MatchReconSummary,
  parseMatchClockMinutes,
} from './directorOcrEngine';

// Finds the halves, the score and the stretch each goal happened in from as few scoreboard
// frames as possible. The match clock gives kick-off ("12:30" on screen means the half began
// 12:30 earlier), the score at full time and at the start of the second half says which halves
// have goals, and only those halves are searched, by halving the range where the score changes.
// All times are timeline seconds.

export interface MatchPhase {
  kind: 'first_half' | 'second_half' | 'extra_time';
  startSec: number;
  endSec: number;
  /** False when the clip begins after this phase had already started. */
  startsInClip: boolean;
  /** Timeline second at which the match clock would have shown 0:00. */
  zeroSec: number;
}

export interface ScoreMapGoal {
  /** Last moment the old score was still on screen. */
  beforeSec: number;
  /** First moment the new score was read. */
  afterSec: number;
  prevHome: number;
  prevAway: number;
  home: number;
  away: number;
  minute?: string;
}

export interface MatchScoreMap {
  phases: MatchPhase[];
  goals: ScoreMapGoal[];
  /** Goals that were taken off the scoreboard again. */
  disallowed: ScoreMapGoal[];
  startScore: Score;
  halfTimeScore: Score | null;
  finalScore: Score;
  /** False when a half's score change could not be followed, so goals may be missing. */
  complete: boolean;
  readings: ScoreboardOcrReading[];
}

export type Score = readonly [home: number, away: number];
export type ReadScoreboard = (timesSec: number[]) => Promise<ScoreboardOcrReading[]>;

const HALF_SEC = 45 * 60;
const CLOCK_TOLERANCE_SEC = 90;
const TIGHT_CLOCK_TOLERANCE_SEC = 18;
/** Stop narrowing once the change is inside this range. */
const GOAL_PRECISION_SEC = 10;
/** Where to look inside a range; the later ones are for when the scoreboard is hidden. */
const SPLIT_POINTS = [0.5, 0.4, 0.6, 0.28, 0.72, 0.15, 0.85];
const MAX_ROUNDS = 40;

const total = (s: Score) => s[0] + s[1];
const same = (a: Score, b: Score) => a[0] === b[0] && a[1] === b[1];
const atLeast = (a: Score, b: Score) => a[0] >= b[0] && a[1] >= b[1];

/** The largest group of values lying close together, as its median. Lone misreads fall out. */
export function clusterCenter(values: number[], tolerance = CLOCK_TOLERANCE_SEC): { center: number; size: number } | null {
  let best: number[] = [];
  for (const v of values) {
    const group = values.filter((x) => Math.abs(x - v) <= tolerance);
    if (group.length > best.length) best = group;
  }
  if (best.length === 0) return null;
  best.sort((a, b) => a - b);
  return { center: best[best.length >> 1], size: best.length };
}

function refinedClockZero(values: number[]): { center: number; size: number } | null {
  const coarse = clusterCenter(values, CLOCK_TOLERANCE_SEC);
  if (!coarse) return null;
  const tight = clusterCenter(
    values.filter((v) => Math.abs(v - coarse.center) <= CLOCK_TOLERANCE_SEC),
    TIGHT_CLOCK_TOLERANCE_SEC
  );
  if (tight && tight.size >= 2) {
    return { center: tight.center, size: coarse.size };
  }
  return coarse;
}

export function isInPlay(phases: MatchPhase[], timeSec: number, slackSec = 0): boolean {
  return phases.some((p) => timeSec >= p.startSec - slackSec && timeSec <= p.endSec + slackSec);
}

/** Returns null when the match clock cannot be read well enough to place a half. */
export async function buildMatchScoreMap(params: {
  startSec: number;
  endSec: number;
  speed?: number;
  read: ReadScoreboard;
  onStage?: (stage: 'clock' | 'score' | 'goals') => void;
}): Promise<MatchScoreMap | null> {
  const { startSec, endSec, read, onStage } = params;
  const speed = params.speed && params.speed > 0 ? params.speed : 1;
  const matchSec = (sec: number) => sec / speed; // match seconds -> timeline seconds
  const span = endSec - startSec;
  if (span < 60) return null;

  const known = new Map<number, ScoreboardOcrReading>();
  const clamp = (t: number) => Number(Math.max(startSec + 0.3, Math.min(endSec - 0.3, t)).toFixed(2));

  /** Reads each distinct time once; frames that could not be decoded stay unknown. */
  const readAll = async (times: number[]) => {
    const missing = [...new Set(times.map(clamp))].filter((t) => !known.has(t)).sort((a, b) => a - b);
    if (missing.length === 0) return;
    const got = await read(missing);
    for (const r of got) {
      const t = missing.find((m) => Math.abs(m - r.timeSec) < 0.06);
      if (t !== undefined) known.set(t, r);
    }
  };

  // ---- Where each half starts ----
  onStage?.('clock');
  /** Timeline second at which the running clock would have shown 0:00. */
  const clockZero = (r: ScoreboardOcrReading): { minutes: number; zero: number } | null => {
    if (!r.visible) return null;
    const exactClock = r.rawText?.match(/\b\d{1,3}:\d{2}\b/)?.[0];
    const minutes = parseMatchClockMinutes(exactClock ?? r.minute);
    return minutes === null ? null : { minutes, zero: r.timeSec - matchSec(minutes * 60) };
  };
  const locate = () => {
    const clocks = [...known.values()].map(clockZero).filter((c) => c !== null);
    // 45-50 can be stoppage time or the restart, so neither half is placed from it.
    const first = refinedClockZero(clocks.filter((c) => c.minutes < 45).map((c) => c.zero));
    const second = refinedClockZero(clocks.filter((c) => c.minutes > 50 && c.minutes < 91).map((c) => c.zero));
    const extra = refinedClockZero(
      clocks
        .filter((c) => c.minutes > 91 && (!second || c.zero > second.center + matchSec(150)))
        .map((c) => c.zero)
    );
    return { first, second, extra: extra && extra.size >= 2 ? extra : null };
  };
  const grid = (n: number) => Array.from({ length: n }, (_, i) => startSec + (span * (i + 0.7)) / (n + 0.4));
  await readAll(grid(12));
  let zeros = locate();
  if ((zeros.first?.size ?? 0) < 2 || (zeros.second?.size ?? 0) < 2) {
    await readAll(grid(19));
    zeros = locate();
  }
  const trusted = (c: { center: number; size: number } | null) => (c && c.size >= 2 ? c.center : null);
  const zero1 = trusted(zeros.first);
  const zero2 = trusted(zeros.second);
  if (zero1 === null && zero2 === null) return null;
  if (zero1 !== null && zero2 !== null && zero2 < zero1 - matchSec(30)) return null;

  const starts: Array<{ kind: MatchPhase['kind']; zero: number; start: number; regularEnd: number }> = [];
  const addPhase = (kind: MatchPhase['kind'], zero: number, fromMin: number, toMin: number) => {
    const start = zero + matchSec(fromMin * 60);
    if (start < endSec) starts.push({ kind, zero, start, regularEnd: zero + matchSec(toMin * 60) });
  };
  if (zero1 !== null) addPhase('first_half', zero1, 0, 45);
  if (zero2 !== null) addPhase('second_half', zero2, 45, 90);
  if (zeros.extra) addPhase('extra_time', zeros.extra.center, 90, 120);

  const phaseAt = (t: number) => [...starts].reverse().find((p) => t >= p.start - 5) ?? null;
  /**
   * In stoppage time many broadcasts stop the main clock at 45:00 or 90:00 and count the added
   * minutes from 0:00 beside it, and either of the two can be the clock that was read.
   */
  const inStoppage = (minutes: number, t: number, phase: (typeof starts)[number]) => {
    const added = (t - phase.regularEnd) * speed;
    if (added < 0) return false;
    const regular = (phase.regularEnd - phase.zero) * speed;
    return Math.abs(minutes * 60 - regular) < 2 || Math.abs(minutes * 60 - added) < 20;
  };
  /** The score at t, unless the board is hidden or its clock belongs to a recap of another moment. */
  const scoreIn = (t: number): Score | null => {
    const r = known.get(clamp(t));
    if (!r?.visible || r.homeScore === null || r.awayScore === null) return null;
    if (r.homeScore < 0 || r.awayScore < 0 || r.homeScore > 15 || r.awayScore > 15) return null;
    const clock = clockZero(r);
    const phase = phaseAt(t);
    if (clock && phase && !inStoppage(clock.minutes, t, phase) && Math.abs(clock.zero - phase.zero) > CLOCK_TOLERANCE_SEC * 1.5) {
      return null;
    }
    return [r.homeScore, r.awayScore];
  };

  /** Scores that two neighbouring frames agree on; null where the board is hidden. */
  const readSure = async (times: number[]): Promise<Array<Score | null>> => {
    await readAll(times.flatMap((t) => [t, t + 2]));
    const agree = (t: number, offsets: number[]): Score | null => {
      const seen: Score[] = [];
      for (const d of offsets) {
        const s = scoreIn(t + d);
        if (!s) continue;
        if (seen.some((x) => same(x, s))) return s;
        seen.push(s);
      }
      return null;
    };
    const first = times.map((t) => agree(t, [0, 2]));
    // Read two more frames where at least one showed a score but no two agreed.
    const unsure = times.filter((t, i) => !first[i] && (scoreIn(t) || scoreIn(t + 2)));
    if (unsure.length > 0) await readAll(unsure.flatMap((t) => [t - 2, t + 4]));
    return times.map((t, i) => first[i] ?? agree(t, [0, 2, -2, 4]));
  };

  // ---- Where each half ends: the last time its own clock is on screen ----
  onStage?.('score');
  const phases: MatchPhase[] = [];
  for (let i = 0; i < starts.length; i++) {
    const p = starts[i];
    const limit = Math.min(endSec, starts[i + 1]?.start ?? endSec);
    const onAir = (t: number) => scoreIn(t) !== null;
    const later = [0, 2, 4.5, 8, 12]
      .map((m) => p.regularEnd + matchSec(m * 60))
      .filter((t) => t < limit - 1);
    if (later.length === 0) {
      phases.push({ kind: p.kind, startSec: p.start, endSec: limit, startsInClip: p.start >= startSec - 5, zeroSec: p.zero });
      continue;
    }
    await readAll(later);
    let last = [...later].reverse().find(onAir) ?? p.regularEnd - matchSec(20);
    let next = later.find((t) => t > last) ?? Math.min(limit, last + matchSec(60));
    // A replay hides the board too, so look all along the stretch before halving it
    const step = matchSec(20);
    const along: number[] = [];
    for (let t = last + step; t < next - 4; t += step) along.push(t);
    await readAll(along);
    last = [...along].reverse().find(onAir) ?? last;
    next = along.find((t) => t > last) ?? next;
    while (next - last > 4) {
      const mid = (last + next) / 2;
      await readAll([mid]);
      if (onAir(mid)) last = mid;
      else next = mid;
    }
    // A board hidden by a late replay looks like the end; a short slack keeps the whistle without dragging studio frames in.
    phases.push({
      kind: p.kind,
      startSec: p.start,
      endSec: Math.min(limit, next + matchSec(4)),
      startsInClip: p.start >= startSec - 5,
      zeroSec: p.zero,
    });
  }
  for (const p of phases) p.startSec = Math.max(startSec, p.startSec);

  // ---- Score at both ends of each half ----
  /** First agreed score walking from a boundary into the phase. */
  const edgeScore = async (p: MatchPhase, from: 'start' | 'end') => {
    const steps = (from === 'end' ? [15, 35, 60, 90, 125, 165, 210, 265, 330] : [30, 55, 80, 110, 150, 200, 260, 340]).map(matchSec);
    for (let i = 0; i < steps.length; i = i === 0 ? 1 : i + 2) {
      const times = steps
        .slice(i, i === 0 ? 1 : i + 2)
        .map((d) => (from === 'start' ? p.startSec + d : p.endSec - d))
        .filter((t) => t > p.startSec && t < p.endSec);
      if (times.length === 0) break;
      const scores = await readSure(times);
      const k = scores.findIndex((s) => s !== null);
      if (k >= 0) return { timeSec: times[k], score: scores[k]! };
    }
    return null;
  };

  const goals: ScoreMapGoal[] = [];
  const disallowed: ScoreMapGoal[] = [];
  let complete = true;

  interface Range {
    lo: number;
    hi: number;
    a: Score;
    b: Score;
    /** The range this one was cut from. */
    root?: Range;
  }
  const open: Range[] = [];
  const edges: Array<{ lo: number; a: Score; end: { timeSec: number; score: Score } } | null> = [];
  for (let i = 0; i < phases.length; i++) {
    const p = phases[i];
    const end = await edgeScore(p, 'end');
    let begin: { timeSec: number; score: Score } | null;
    // A half that starts in the clip starts from a known score, so an early goal is never the baseline.
    if (p.kind === 'first_half' && p.startsInClip) begin = { timeSec: p.startSec, score: [0, 0] };
    else begin = await edgeScore(p, 'start');
    if (!begin || !end) {
      complete = false;
      edges.push(null);
      continue;
    }
    // Check if an already-read frame closer to phase end showed a higher agreed score (e.g. a very late 1-1 goal)
    let finalEnd = end;
    if (p.endSec - end.timeSec > matchSec(18)) {
      const lateProbe = p.endSec - matchSec(8);
      if (lateProbe > end.timeSec + matchSec(4)) {
        const [lateScore] = await readSure([lateProbe]);
        if (lateScore && atLeast(lateScore, end.score) && total(lateScore) > total(end.score) && total(lateScore) - total(end.score) <= 2) {
          finalEnd = { timeSec: lateProbe, score: lateScore };
        }
      }
    }
    edges.push({ lo: begin.timeSec, a: begin.score, end: finalEnd });
  }
  // The next half opens with the score the last one closed on; prefer it over a late or wrong read.
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (!e) continue;
    const prev = edges[i - 1];
    if (prev && !same(prev.end.score, e.a)) {
      if (atLeast(e.a, prev.end.score) && atLeast(e.end.score, e.a)) {
        // Scored in the last seconds of the previous half or the first of this one.
        open.push({ lo: prev.end.timeSec, hi: e.lo, a: prev.end.score, b: e.a });
      } else if (atLeast(e.end.score, prev.end.score)) {
        e.a = prev.end.score;
        e.lo = phases[i].startSec;
      } else complete = false;
    }
    if (same(e.a, e.end.score)) continue; // no goal in this half: nothing to search
    if (atLeast(e.end.score, e.a) && total(e.end.score) - total(e.a) <= 10) {
      open.push({ lo: e.lo, hi: e.end.timeSec, a: e.a, b: e.end.score });
    } else complete = false;
  }

  // ---- Narrow every score change, all open ranges in the same batch of frames ----
  if (open.length > 0) onStage?.('goals');
  /** `sure` reads every point twice; without it one frame decides and the ends are checked after. */
  const split = async (ranges: Range[], sure: boolean): Promise<Range[]> => {
    const found: Range[] = [];
    let work = ranges.map((r) => ({ ...r, root: r, split: 0 }));
    for (let round = 0; work.length > 0 && round < MAX_ROUNDS; round++) {
      const at = work.map((r) => r.lo + (r.hi - r.lo) * SPLIT_POINTS[r.split]);
      let scores: Array<Score | null>;
      if (sure) scores = await readSure(at);
      else {
        await readAll(at);
        scores = at.map(scoreIn);
      }
      const nextWork: typeof work = [];
      const push = (r: Range & { root: Range }) => {
        if (same(r.a, r.b)) return;
        if (r.hi - r.lo <= GOAL_PRECISION_SEC) found.push(r);
        else nextWork.push({ ...r, split: 0 });
      };
      work.forEach((r, i) => {
        const s = scores[i];
        if (s && atLeast(s, r.a) && atLeast(r.b, s)) {
          push({ lo: r.lo, hi: at[i], a: r.a, b: s, root: r.root });
          push({ lo: at[i], hi: r.hi, a: s, b: r.b, root: r.root });
        } else if (r.split + 1 < SPLIT_POINTS.length) nextWork.push({ ...r, split: r.split + 1 });
        else found.push(r); // hidden all the way through
      });
      work = nextWork;
    }
    return [...found, ...work];
  };
  const narrow = async (ranges: Range[]): Promise<Range[]> => {
    const quick = await split(ranges, false);
    // One misread frame can send the search to the wrong place, so both ends are read again.
    const ends = quick.flatMap((r) => [
      ...(r.lo > r.root!.lo ? [{ r, t: r.lo, s: r.a }] : []),
      ...(r.hi < r.root!.hi ? [{ r, t: r.hi, s: r.b }] : []),
    ]);
    const again = await readSure(ends.map((e) => e.t));
    const wrong = new Set(ends.filter((e, i) => !again[i] || !same(again[i]!, e.s)).map((e) => e.r.root!));
    if (wrong.size === 0) return quick;
    return [...quick.filter((r) => !wrong.has(r.root!)), ...(await split([...wrong], true))];
  };
  let changes = await narrow(open);

  // ---- A goal has to stay on the board; one that is taken off again was disallowed ----
  const toGoal = (r: Range): ScoreMapGoal => ({
    beforeSec: Number(r.lo.toFixed(2)),
    afterSec: Number(r.hi.toFixed(2)),
    prevHome: r.a[0],
    prevAway: r.a[1],
    home: r.b[0],
    away: r.b[1],
    minute: known.get(clamp(r.hi))?.minute || undefined,
  });
  for (let pass = 0; pass < 3 && changes.length > 0; pass++) {
    const pending = changes;
    changes = [];
    const checks = pending.map((r) => {
      const phase = phases.find((p) => r.hi >= p.startSec && r.hi <= p.endSec);
      return [75, 130, 185, 240]
        .map((d) => r.hi + matchSec(d))
        .filter((t) => phase !== undefined && t < phase.endSec - 5);
    });
    const flat = checks.flat();
    await readAll(flat);
    const once = flat.map(scoreIn);
    const doubtful = pending.flatMap((r, i) => checks[i].filter((t) => {
      const s = once[flat.indexOf(t)];
      return s !== null && !atLeast(s, r.b);
    }));
    const confirmed = await readSure(doubtful);
    const scores = flat.map((t, i) => (doubtful.includes(t) ? confirmed[doubtful.indexOf(t)] : once[i]));
    const again: Range[] = [];
    /** Roots searched again, with the time from which their earlier finds no longer count. */
    const redone = new Map<Range, number>();
    const undoneAt = checks.map(() => null as { t: number; s: Score } | null);
    let k = 0;
    checks.forEach((times, i) => {
      for (const t of times) {
        const s = scores[k++];
        const r = pending[i];
        if (!undoneAt[i] && s && !atLeast(s, r.b) && atLeast(s, r.root!.a)) undoneAt[i] = { t, s };
      }
    });
    const order = pending.map((_, i) => i).sort((x, y) => pending[x].lo - pending[y].lo);
    for (const i of order) {
      const r = pending[i];
      const root = r.root!;
      const undone = undoneAt[i];
      if (r.lo >= (redone.get(root) ?? Infinity)) continue;
      if (!undone) {
        goals.push(toGoal(r));
        continue;
      }
      disallowed.push(toGoal(r));
      // Whatever was found after it was measured against the wrong score: search on from here.
      redone.set(root, r.hi);
      if (root.hi > undone.t && atLeast(root.b, undone.s)) {
        again.push({ lo: undone.t, hi: root.hi, a: undone.s, b: root.b });
      } else complete = false;
    }
    if (again.length > 0) changes = await narrow(again);
  }
  if (changes.length > 0) goals.push(...changes.map(toGoal));
  goals.sort((a, b) => a.afterSec - b.afterSec);

  const firstEdge = edges.find((e) => e !== null);
  const lastEdge = [...edges].reverse().find((e) => e !== null);
  if (!firstEdge || !lastEdge) return null;
  const halfTime =
    phases[0].kind === 'first_half' ? edges[0]?.end.score ?? null : null;
  return {
    phases,
    goals,
    disallowed,
    startScore: firstEdge.a,
    halfTimeScore: phases.length > 1 ? halfTime : null,
    finalScore: lastEdge.end.score,
    complete,
    readings: [...known.values()].sort((a, b) => a.timeSec - b.timeSec),
  };
}

/** The match minute at a moment, as broadcasts write it: "63'" or "90+3'". */
export function matchMinuteAt(phases: MatchPhase[], timeSec: number, speed = 1): string | undefined {
  const phase = phases.find((p) => timeSec >= p.startSec - 3 && timeSec <= p.endSec + 3);
  if (!phase) return undefined;
  const last = phase.kind === 'first_half' ? 45 : phase.kind === 'second_half' ? 90 : 120;
  const minute = Math.max(1, Math.floor(((timeSec - phase.zeroSec) * speed) / 60) + 1);
  return minute > last ? `${last}+${minute - last}'` : `${minute}'`;
}

/** The score on the board at a moment, from the goals found. */
export function scoreAt(map: MatchScoreMap, timeSec: number): Score {
  const last = [...map.goals].reverse().find((g) => g.beforeSec <= timeSec);
  return last ? [last.home, last.away] : map.startScore;
}

/** The same facts in the shape the rest of the match analysis reads. */
export function reconFromScoreMap(map: MatchScoreMap): MatchReconSummary {
  const { homeTeam, awayTeam } = extractScoreTransitionsFromReadings(map.readings);
  const first = map.phases[0];
  const last = map.phases[map.phases.length - 1];
  const text = (s: Score | null) => (s ? `${s[0]}-${s[1]}` : null);
  const reading = (timeSec: number, score: Score | null, minute: string): ScoreboardOcrReading | null =>
    score && {
      timeSec,
      visible: true,
      homeTeam,
      awayTeam,
      homeScore: score[0],
      awayScore: score[1],
      minute,
      eventType: 'none',
      rawText: '',
      confidence: 0.95,
    };
  const half = map.halfTimeScore;
  const goals = total(map.finalScore) - total(map.startScore);
  return {
    homeTeam,
    awayTeam,
    startReading: reading(first.startSec, map.startScore, first.kind === 'first_half' ? "0'" : "45'"),
    halfTimeReading: reading(first.endSec, half, 'HT'),
    endReading: reading(last.endSec, map.finalScore, 'FT'),
    startScore: text(map.startScore),
    halfTimeScore: text(half),
    finalScore: text(map.finalScore),
    matchStartSec: first.startSec,
    halfTimeSec: half ? first.endSec : null,
    matchEndSec: last.endSec,
    expectedTotalGoals: Math.max(0, goals),
    expectedFirstHalfGoals: half ? total(half) - total(map.startScore) : null,
    expectedSecondHalfGoals: half ? total(map.finalScore) - total(half) : null,
    scoreBrackets: map.goals.map((g) => ({
      prevTimeSec: g.beforeSec,
      currTimeSec: g.afterSec,
      prevHome: g.prevHome,
      prevAway: g.prevAway,
      newHome: g.home,
      newAway: g.away,
      goalsAdded: g.home + g.away - g.prevHome - g.prevAway,
      minute: g.minute,
      confidence: 0.96,
    })),
  };
}
