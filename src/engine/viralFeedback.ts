/**
 * Performance feedback for the viral clip scorer.
 *
 * Each clip the user applies or rates is remembered with the features the
 * scorer saw. Later the user can attach how the clip did after publishing
 * (views, average % watched, likes, shares, comments) by importing a CSV.
 * From these records we tilt the local feature weights and the reviewer
 * rubric weights toward what actually worked for this user's audience.
 *
 * Everything stays in the browser's localStorage. Nothing is sent anywhere.
 */
import type { ViralClipCandidate, ViralClipRubric, ViralMixMode } from '../types/studio';

export type LocalFeatureKey = 'hook' | 'payoff' | 'standalone' | 'emotion' | 'pace' | 'energy';
export type LocalFeatures = Record<LocalFeatureKey, number>;
export type LocalWeights = Record<LocalFeatureKey, number>;
export type RubricKey = keyof ViralClipRubric;
export type RubricWeights = Record<RubricKey, number>;

export const LOCAL_FEATURE_KEYS: LocalFeatureKey[] = ['hook', 'payoff', 'standalone', 'emotion', 'pace', 'energy'];
export const RUBRIC_KEYS: RubricKey[] = ['hook', 'standalone', 'payoff', 'emotion', 'share'];

export const BASE_LOCAL_WEIGHTS: Record<ViralMixMode, LocalWeights> = {
  balanced: { hook: 0.28, payoff: 0.2, standalone: 0.17, emotion: 0.13, pace: 0.1, energy: 0.12 },
  dialogue: { hook: 0.3, payoff: 0.24, standalone: 0.2, emotion: 0.12, pace: 0.1, energy: 0.04 },
  action: { hook: 0.2, payoff: 0.14, standalone: 0.1, emotion: 0.16, pace: 0.06, energy: 0.34 },
};

export const BASE_RUBRIC_WEIGHTS: Record<ViralMixMode, RubricWeights> = {
  balanced: { hook: 0.3, standalone: 0.2, payoff: 0.25, emotion: 0.15, share: 0.1 },
  dialogue: { hook: 0.28, standalone: 0.22, payoff: 0.28, emotion: 0.12, share: 0.1 },
  action: { hook: 0.3, standalone: 0.12, payoff: 0.2, emotion: 0.26, share: 0.12 },
};

export interface ClipPerformance {
  views?: number;
  /** Average share of the clip watched, 0..100. */
  retentionPct?: number;
  likes?: number;
  shares?: number;
  comments?: number;
}

export interface ViralFeedbackRecord {
  id: string;
  title: string;
  excerpt: string;
  durationSec: number;
  startTime: number;
  endTime: number;
  features: LocalFeatures;
  rubric?: ViralClipRubric;
  rating?: number;
  performance?: ClipPerformance;
  addedAt: number;
  updatedAt: number;
}

export interface FeedbackWeights {
  local: LocalWeights;
  rubric: RubricWeights;
  /** Records that had an outcome (a rating or performance data). */
  samples: number;
  /** Records with performance numbers. */
  performanceSamples: number;
  /** How far the weights moved from the defaults, 0..1. */
  strength: number;
}

export const FEEDBACK_STORAGE_KEY = 'clipcut_viral_feedback_v1';
export const MAX_FEEDBACK_RECORDS = 300;
/** Fewer records than this leave the default weights untouched. */
export const MIN_FEEDBACK_SAMPLES = 6;

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const defaultStorage = (): KV | null => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const unit = (v: unknown) => (finite(v) ? clamp(v, 0, 1) : 0.5);

/** Features as the scorer saw them; older clips without them are rebuilt from their 0..100 scores. */
export function featuresOf(clip: ViralClipCandidate): LocalFeatures {
  if (clip.features) {
    return {
      hook: unit(clip.features.hook),
      payoff: unit(clip.features.payoff),
      standalone: unit(clip.features.standalone),
      emotion: unit(clip.features.emotion),
      pace: unit(clip.features.pace),
      energy: unit(clip.features.energy),
    };
  }
  const pct = (v: number) => (finite(v) ? clamp(v / 100, 0, 1) : 0.5);
  return {
    hook: pct(clip.viralScore),
    payoff: 0.5,
    standalone: pct(clip.dialogueScore),
    emotion: pct(clip.raisedVoiceScore),
    pace: pct(clip.dialogueScore),
    energy: pct(clip.audioEnergyScore),
  };
}

function sanitizePerformance(raw: unknown): ClipPerformance | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const count = (v: unknown) => (finite(v) && v >= 0 ? Math.round(v) : undefined);
  const out: ClipPerformance = {
    views: count(r.views),
    retentionPct: finite(r.retentionPct) ? clamp(r.retentionPct, 0, 100) : undefined,
    likes: count(r.likes),
    shares: count(r.shares),
    comments: count(r.comments),
  };
  return Object.values(out).some((v) => v !== undefined) ? out : undefined;
}

function sanitizeRecord(raw: unknown): ViralFeedbackRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id || r.id.length > 200) return null;
  const f = (r.features && typeof r.features === 'object' ? r.features : {}) as Record<string, unknown>;
  const features = Object.fromEntries(LOCAL_FEATURE_KEYS.map((k) => [k, unit(f[k])])) as LocalFeatures;
  let rubric: ViralClipRubric | undefined;
  if (r.rubric && typeof r.rubric === 'object') {
    const rb = r.rubric as Record<string, unknown>;
    if (RUBRIC_KEYS.every((k) => finite(rb[k]))) {
      rubric = Object.fromEntries(RUBRIC_KEYS.map((k) => [k, clamp(rb[k] as number, 0, 10)])) as unknown as ViralClipRubric;
    }
  }
  const num = (v: unknown, d = 0) => (finite(v) ? v : d);
  return {
    id: r.id,
    title: typeof r.title === 'string' ? r.title.slice(0, 160) : '',
    excerpt: typeof r.excerpt === 'string' ? r.excerpt.slice(0, 400) : '',
    durationSec: Math.max(0, num(r.durationSec)),
    startTime: Math.max(0, num(r.startTime)),
    endTime: Math.max(0, num(r.endTime)),
    features,
    rubric,
    rating: finite(r.rating) ? clamp(Math.round(r.rating), 1, 5) : undefined,
    performance: sanitizePerformance(r.performance),
    addedAt: num(r.addedAt, Date.now()),
    updatedAt: num(r.updatedAt, Date.now()),
  };
}

export function loadFeedback(storage: KV | null = defaultStorage()): ViralFeedbackRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(FEEDBACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizeRecord).filter((r): r is ViralFeedbackRecord => !!r);
  } catch {
    return [];
  }
}

export function saveFeedback(records: ViralFeedbackRecord[], storage: KV | null = defaultStorage()): void {
  if (!storage) return;
  // Keep records with outcomes ahead of bare ones when trimming.
  let list = records;
  if (list.length > MAX_FEEDBACK_RECORDS) {
    const scored = list.filter((r) => hasOutcome(r));
    const bare = list.filter((r) => !hasOutcome(r));
    list = [...scored.slice(-MAX_FEEDBACK_RECORDS), ...bare].slice(0, MAX_FEEDBACK_RECORDS);
  }
  try {
    storage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // quota errors: keep going without feedback
  }
}

export function clearFeedback(storage: KV | null = defaultStorage()): void {
  try {
    storage?.removeItem(FEEDBACK_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export const hasOutcome = (r: ViralFeedbackRecord) =>
  r.rating !== undefined || (r.performance !== undefined && (r.performance.views !== undefined || r.performance.retentionPct !== undefined));

/** Remember a clip the user applied or rated. Existing records keep their outcomes. */
export function recordClip(
  clip: ViralClipCandidate,
  patch: { rating?: number; performance?: ClipPerformance } = {},
  storage: KV | null = defaultStorage(),
  now = Date.now()
): ViralFeedbackRecord[] {
  const records = loadFeedback(storage);
  const idx = records.findIndex((r) => r.id === clip.id);
  const prev = idx >= 0 ? records[idx] : undefined;
  const next: ViralFeedbackRecord = {
    id: clip.id,
    title: clip.title.slice(0, 160),
    excerpt: (clip.transcriptExcerpt || '').slice(0, 400),
    durationSec: clip.durationSec,
    startTime: clip.startTime,
    endTime: clip.endTime,
    features: featuresOf(clip),
    rubric: clip.rubric ?? prev?.rubric,
    rating: patch.rating !== undefined ? clamp(Math.round(patch.rating), 1, 5) : prev?.rating,
    performance: patch.performance ? { ...prev?.performance, ...sanitizePerformance(patch.performance) } : prev?.performance,
    addedAt: prev?.addedAt ?? now,
    updatedAt: now,
  };
  if (idx >= 0) records.splice(idx, 1);
  records.push(next);
  saveFeedback(records, storage);
  return loadFeedback(storage);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const std = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};
const zscores = (xs: number[]) => {
  const m = mean(xs);
  const s = std(xs);
  return xs.map((x) => (s > 1e-9 ? (x - m) / s : 0));
};

export function pearson(xs: number[], ys: number[]): number {
  if (xs.length !== ys.length || xs.length < 3) return 0;
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  const den = Math.sqrt(dx * dy);
  return den > 1e-12 ? num / den : 0;
}

/**
 * One outcome number per record. Performance is compared within the user's own
 * clips (views on a log scale, % watched, engagement per view); a star rating
 * fills in where no numbers were imported. Both land on roughly the same scale.
 */
export function outcomeScores(records: ViralFeedbackRecord[]): { record: ViralFeedbackRecord; outcome: number }[] {
  const withOutcome = records.filter(hasOutcome);
  const perf = withOutcome.filter((r) => r.performance && (r.performance.views !== undefined || r.performance.retentionPct !== undefined));
  const perfScore = new Map<string, number>();
  if (perf.length >= 2) {
    const parts: { key: string; values: (number | undefined)[] }[] = [
      { key: 'views', values: perf.map((r) => (r.performance!.views !== undefined ? Math.log1p(r.performance!.views) : undefined)) },
      { key: 'retention', values: perf.map((r) => r.performance!.retentionPct) },
      {
        key: 'engagement',
        values: perf.map((r) => {
          const p = r.performance!;
          if (!p.views) return undefined;
          return ((p.likes ?? 0) + 2 * (p.shares ?? 0) + (p.comments ?? 0)) / p.views;
        }),
      },
    ];
    const weights: Record<string, number> = { views: 0.45, retention: 0.4, engagement: 0.15 };
    const sums = perf.map(() => ({ s: 0, w: 0 }));
    for (const part of parts) {
      const present = part.values.map((v, i) => ({ v, i })).filter((x) => x.v !== undefined) as { v: number; i: number }[];
      if (present.length < 2) continue;
      const z = zscores(present.map((x) => x.v));
      present.forEach((x, j) => {
        sums[x.i].s += clamp(z[j], -2.5, 2.5) * weights[part.key];
        sums[x.i].w += weights[part.key];
      });
    }
    perf.forEach((r, i) => {
      if (sums[i].w > 0) perfScore.set(r.id, sums[i].s / sums[i].w);
    });
  }
  return withOutcome
    .map((record) => {
      const p = perfScore.get(record.id);
      const rating = record.rating !== undefined ? (record.rating - 3) / 1.2 : undefined;
      let outcome: number | undefined;
      if (p !== undefined && rating !== undefined) outcome = 0.75 * p + 0.25 * rating;
      else outcome = p ?? rating;
      return outcome === undefined ? null : { record, outcome };
    })
    .filter((x): x is { record: ViralFeedbackRecord; outcome: number } => !!x);
}

function tilt<K extends string>(base: Record<K, number>, corr: Record<K, number>, strength: number): Record<K, number> {
  const keys = Object.keys(base) as K[];
  const total = keys.reduce((s, k) => s + base[k], 0);
  const raw = Object.fromEntries(
    keys.map((k) => [k, Math.max(base[k] * 0.35, base[k] * (1 + clamp(corr[k], -0.7, 0.7) * 1.2 * strength))])
  ) as Record<K, number>;
  const sum = keys.reduce((s, k) => s + raw[k], 0);
  return Object.fromEntries(keys.map((k) => [k, (raw[k] / sum) * total])) as Record<K, number>;
}

/** Fit weights from the user's own outcomes; with too few samples the defaults come back unchanged. */
export function fitFeedbackWeights(records: ViralFeedbackRecord[], mixMode: ViralMixMode): FeedbackWeights {
  const scored = outcomeScores(records);
  const withOutcome = records.filter(hasOutcome);
  const performanceSamples = withOutcome.filter((r) => r.performance).length;
  const result: FeedbackWeights = {
    local: { ...BASE_LOCAL_WEIGHTS[mixMode] },
    rubric: { ...BASE_RUBRIC_WEIGHTS[mixMode] },
    samples: withOutcome.length,
    performanceSamples,
    strength: 0,
  };
  if (scored.length < MIN_FEEDBACK_SAMPLES) return result;
  const ys = scored.map((s) => s.outcome);
  if (std(ys) < 1e-6) return result;
  // Confidence grows with samples and stops at 40.
  const strength = clamp((scored.length - MIN_FEEDBACK_SAMPLES + 4) / 40, 0.1, 1);
  const localCorr = Object.fromEntries(
    LOCAL_FEATURE_KEYS.map((k) => [k, pearson(scored.map((s) => s.record.features[k]), ys)])
  ) as LocalWeights;
  result.local = tilt(result.local, localCorr, strength);
  const withRubric = scored.filter((s) => s.record.rubric);
  if (withRubric.length >= MIN_FEEDBACK_SAMPLES) {
    const ry = withRubric.map((s) => s.outcome);
    const rStrength = clamp((withRubric.length - MIN_FEEDBACK_SAMPLES + 4) / 40, 0.1, 1);
    const rubricCorr = Object.fromEntries(
      RUBRIC_KEYS.map((k) => [k, pearson(withRubric.map((s) => s.record.rubric![k]), ry)])
    ) as RubricWeights;
    result.rubric = tilt(result.rubric, rubricCorr, rStrength);
  }
  result.strength = strength;
  return result;
}

// ---------------------------------------------------------------------------
// CSV import / template export
// ---------------------------------------------------------------------------

/** RFC 4180-ish CSV parser; also accepts ; and tab separated files. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((d) => ({ d, n: firstLine.split(d).length }));
  const delim = counts.sort((a, b) => b.n - a.n)[0].d;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const normHeader = (h: string) =>
  h
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();

const HEADER_ALIASES: Record<'id' | 'title' | keyof ClipPerformance, RegExp> = {
  id: /^(clip id|clipcut id|id|klip id)$/,
  title: /^(title|video title|baslik|video basligi|clip|klip|name|ad)$/,
  views: /^(views|view count|video views|plays|goruntuleme|goruntulemeler|izlenme|izlenme sayisi|oynatma)$/,
  retentionPct: /(average percentage viewed|avg percentage viewed|average % viewed|retention|izlenme orani|ortalama izlenme yuzdesi|izlenme yuzdesi|tutma|watch percentage|completion rate|tamamlanma)/,
  likes: /^(likes|like|begeni|begeniler|begenme)$/,
  shares: /^(shares|share|paylasim|paylasimlar)$/,
  comments: /^(comments|comment|yorum|yorumlar)$/,
};

const parseNumber = (raw: string): number | undefined => {
  let s = raw.trim().replace(/%$/, '').replace(/\s/g, '');
  if (!s) return undefined;
  const mult = /k$/i.test(s) ? 1e3 : /m$/i.test(s) ? 1e6 : 1;
  s = s.replace(/[km]$/i, '');
  // 1.234.567 or 1,234,567 → thousands; 45,6 or 45.6 → decimal.
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n * mult : undefined;
};

const normTitle = (t: string) =>
  t
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ıüğşöç]+/g, ' ')
    .trim();

export interface PerformanceImportResult {
  matched: number;
  unmatched: string[];
  rowsRead: number;
  missingColumns: boolean;
  records: ViralFeedbackRecord[];
}

/** Attach performance numbers from a CSV to remembered clips, matched by clip id or title. */
export function importPerformanceCsv(
  text: string,
  storage: KV | null = defaultStorage(),
  now = Date.now()
): PerformanceImportResult {
  const rows = parseCsv(text);
  const records = loadFeedback(storage);
  const empty: PerformanceImportResult = { matched: 0, unmatched: [], rowsRead: 0, missingColumns: true, records };
  if (rows.length < 2) return empty;
  const header = rows[0].map(normHeader);
  const col: Partial<Record<keyof typeof HEADER_ALIASES, number>> = {};
  for (const key of Object.keys(HEADER_ALIASES) as (keyof typeof HEADER_ALIASES)[]) {
    const idx = header.findIndex((h) => HEADER_ALIASES[key].test(h));
    if (idx >= 0) col[key] = idx;
  }
  const hasKey = col.id !== undefined || col.title !== undefined;
  const hasNumbers = col.views !== undefined || col.retentionPct !== undefined;
  if (!hasKey || !hasNumbers) return { ...empty, rowsRead: rows.length - 1 };

  const byId = new Map(records.map((r) => [r.id, r]));
  const byTitle = new Map<string, ViralFeedbackRecord>();
  for (const r of records) if (r.title) byTitle.set(normTitle(r.title), r);
  let matched = 0;
  const unmatched: string[] = [];
  for (const row of rows.slice(1)) {
    const id = col.id !== undefined ? row[col.id]?.trim() : '';
    const title = col.title !== undefined ? row[col.title]?.trim() ?? '' : '';
    const rec = (id && byId.get(id)) || (title ? byTitle.get(normTitle(title)) : undefined);
    if (!rec) {
      if (id || title) unmatched.push((title || id).slice(0, 80));
      continue;
    }
    const get = (k: keyof ClipPerformance) => (col[k] !== undefined ? parseNumber(row[col[k]!] ?? '') : undefined);
    const perf = sanitizePerformance({
      views: get('views'),
      retentionPct: get('retentionPct'),
      likes: get('likes'),
      shares: get('shares'),
      comments: get('comments'),
    });
    if (!perf) continue;
    rec.performance = { ...rec.performance, ...perf };
    rec.updatedAt = now;
    matched++;
  }
  saveFeedback(records, storage);
  return { matched, unmatched: unmatched.slice(0, 20), rowsRead: rows.length - 1, missingColumns: false, records: loadFeedback(storage) };
}

const csvCell = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v);
  // Guard against spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** A CSV listing remembered clips with empty performance columns to fill in. */
export function feedbackTemplateCsv(records: ViralFeedbackRecord[], lang: 'tr' | 'en'): string {
  const header =
    lang === 'tr'
      ? ['clip id', 'baslik', 'sure sn', 'izlenme', 'izlenme orani', 'begeni', 'paylasim', 'yorum']
      : ['clip id', 'title', 'duration sec', 'views', 'retention', 'likes', 'shares', 'comments'];
  const lines = [header.join(',')];
  for (const r of records) {
    const p = r.performance ?? {};
    lines.push(
      [r.id, r.title, r.durationSec.toFixed(1), p.views, p.retentionPct, p.likes, p.shares, p.comments].map(csvCell).join(',')
    );
  }
  return lines.join('\n') + '\n';
}

export interface FeedbackSummary {
  /** Clips remembered. */
  records: number;
  /** Clips with a rating or performance numbers. */
  samples: number;
  /** Clips with imported performance numbers. */
  performanceSamples: number;
  /** Whether the scorer is using learned weights. */
  active: boolean;
}

export function summarizeFeedback(storage: KV | null = defaultStorage()): FeedbackSummary {
  const records = loadFeedback(storage);
  const fitted = fitFeedbackWeights(records, 'balanced');
  return {
    records: records.length,
    samples: fitted.samples,
    performanceSamples: fitted.performanceSamples,
    active: fitted.strength > 0,
  };
}
