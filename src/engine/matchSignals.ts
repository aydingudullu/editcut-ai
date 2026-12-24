import type { AnalyzedHighlightEventType } from './matchHighlightAnalyzer';

// How the independent signs of a play are weighed together. The scoreboard decides goals. Every
// other play is judged by how many signs agree on it: what the commentators say (the language
// model's reading and the known phrases), a meaning search over the whole transcript, the noise
// of the crowd and the picture.

export type MatchSignal = 'score' | 'words' | 'meaning' | 'crowd' | 'picture';

/** A sign that something happened at a moment, with no event of its own yet. */
export interface SignalHit {
  timeSec: number;
  /** 0..1, compared with the rest of the same match. */
  strength: number;
  eventType?: AnalyzedHighlightEventType;
  excerpt?: string;
}

/** What commentators say about each kind of play; the transcript is searched for lines that mean the same. */
export const PLAY_MEANINGS: Array<{ eventType: AnalyzedHighlightEventType; texts: string[] }> = [
  {
    eventType: 'chance',
    texts: [
      'Çok tehlikeli bir şut çekti, top az farkla dışarı çıktı.',
      'Gole çok yaklaştık, büyük bir fırsat kaçtı.',
      'Kafayı vurdu ama top kalecide kaldı.',
    ],
  },
  { eventType: 'big_save', texts: ['Kaleci harika bir kurtarış yaptı, golü önledi.', 'Kaleci uzandı ve topu çıkardı.'] },
  { eventType: 'woodwork', texts: ['Top direkten döndü.', 'Şut üst direğe çarptı.'] },
  { eventType: 'penalty', texts: ['Hakem penaltı noktasını gösterdi.', 'Ceza sahasında yerde kaldı, penaltı bekliyorlar.'] },
  { eventType: 'yellow_card', texts: ['Hakem sarı kart gösterdi.'] },
  { eventType: 'red_card', texts: ['Hakem kırmızı kart gösterdi, takım on kişi kaldı.'] },
];

/** Ordinary talk between plays; a line has to be closer to a play than to these. */
export const ORDINARY_MEANINGS = [
  'Top orta sahada, paslaşmaya devam ediyorlar.',
  'Pasını yan tarafa verdi.',
  'Taç atışı kullanılacak.',
  'Oyuncu değişikliği var, oyundan çıkıyor.',
  'Bu futbolcu geçen sezon başka bir takımda oynuyordu.',
  'Takım bu sezon ligde iyi gidiyor.',
  // Goals come from the score, and talk about an earlier one is not a play
  'Harika bir gol attı, beraberliği getirdi.',
];

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) sum += a[i] * b[i];
  return sum;
};

/**
 * Lines that mean a play. Models put similarity on different scales, so a line is compared with
 * the other lines of the same match and has to stand out from them.
 */
export function meaningHits(
  lines: Array<{ startTime: number; endTime: number; text: string; vector: ArrayLike<number> }>,
  plays: Array<{ eventType: AnalyzedHighlightEventType; vector: ArrayLike<number> }>,
  ordinary: Array<ArrayLike<number>>,
  opts: { minDeviations?: number; gapSec?: number } = {}
): SignalHit[] {
  const { minDeviations = 1, gapSec = 15 } = opts;
  if (lines.length < 20 || plays.length === 0 || ordinary.length === 0) return [];
  const scored = lines.map((line) => {
    let best = plays[0];
    let bestSim = -Infinity;
    for (const p of plays) {
      const sim = dot(line.vector, p.vector);
      if (sim > bestSim) [best, bestSim] = [p, sim];
    }
    return { line, eventType: best.eventType, score: bestSim - Math.max(...ordinary.map((o) => dot(line.vector, o))) };
  });
  const mean = scored.reduce((sum, s) => sum + s.score, 0) / scored.length;
  const deviation = Math.sqrt(scored.reduce((sum, s) => sum + (s.score - mean) ** 2, 0) / scored.length);
  if (deviation < 1e-6) return [];
  const hits: SignalHit[] = [];
  for (const s of scored.sort((a, b) => b.score - a.score)) {
    const z = (s.score - mean) / deviation;
    if (z < minDeviations || s.score <= 0) break;
    if (hits.some((h) => Math.abs(h.timeSec - s.line.startTime) < gapSec)) continue;
    hits.push({
      timeSec: s.line.startTime,
      strength: Math.min(1, z / 3),
      eventType: s.eventType,
      excerpt: s.line.text.slice(0, 120),
    });
  }
  return hits.sort((a, b) => a.timeSec - b.timeSec);
}

/** Commentary follows the play and the crowd follows both, so a sign can come a little early or late. */
const NEAR_BEFORE_SEC = 8;
const NEAR_AFTER_SEC = 14;

export function signalNear(hits: SignalHit[], timeSec: number): SignalHit | undefined {
  return hits
    .filter((h) => h.timeSec >= timeSec - NEAR_BEFORE_SEC && h.timeSec <= timeSec + NEAR_AFTER_SEC)
    .sort((a, b) => b.strength - a.strength)[0];
}

/** Each further sign that agrees makes a play surer and moves it up when the summary has to be short. */
export function weighSignals(
  base: { confidence: number; priority: number },
  signals: MatchSignal[]
): { confidence: number; priority: number } {
  const agreeing = new Set(signals).size - 1;
  if (agreeing <= 0) return base;
  return {
    confidence: Number(Math.min(0.99, base.confidence + agreeing * 0.06).toFixed(2)),
    // Goals stay on top: only the score makes a goal
    priority: Math.min(Math.max(base.priority, 9), base.priority + agreeing),
  };
}

/**
 * Plays that no words named. One weak sign alone is noise, so the crowd has to agree with the
 * meaning of the commentary or with the picture.
 */
export function playsFromSignals(params: {
  meaning: SignalHit[];
  crowd: SignalHit[];
  picture: SignalHit[];
  taken: number[];
}): Array<SignalHit & { eventType: AnalyzedHighlightEventType; signals: MatchSignal[] }> {
  const { meaning, crowd, picture, taken } = params;
  const plays: Array<SignalHit & { eventType: AnalyzedHighlightEventType; signals: MatchSignal[] }> = [];
  const add = (hit: SignalHit, signals: MatchSignal[]) => {
    const used = [...taken, ...plays.map((p) => p.timeSec)];
    if (used.some((t) => Math.abs(t - hit.timeSec) < 18)) return;
    plays.push({ ...hit, eventType: hit.eventType ?? 'chance', signals });
  };
  for (const m of [...meaning].sort((a, b) => b.strength - a.strength)) {
    const loud = signalNear(crowd, m.timeSec);
    const seen = signalNear(picture, m.timeSec);
    // The search tells plays from ordinary talk well, but not one kind of play from another
    if (loud || seen) add({ ...m, eventType: seen?.eventType }, ['meaning', ...(loud ? ['crowd' as const] : []), ...(seen ? ['picture' as const] : [])]);
  }
  for (const c of [...crowd].sort((a, b) => b.strength - a.strength)) {
    const seen = signalNear(picture, c.timeSec);
    if (seen) add({ ...c, eventType: seen.eventType, excerpt: seen.excerpt }, ['crowd', 'picture']);
  }
  return plays.sort((a, b) => a.timeSec - b.timeSec);
}
