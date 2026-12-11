/**
 * B-roll suggestions from the user's own media.
 *
 * The spoken transcript is cut into short windows; each window is matched
 * against the other media in the library (file names, and the scene summary
 * and tags from the vision scan) by keywords, and by meaning when the
 * on-device semantic index has a score for it. The best matches become cutaway
 * clips on V2, muted, with soft dissolves, spaced out so the speaker stays on
 * screen most of the time.
 */
import type { CaptionWord, MediaAsset, ProjectState, TimelineClip, VideoSceneAnalysis } from '../types/studio';
import { applyAddMediaToTimeline } from './editorCommandsEngine';

export interface BrollWindow {
  start: number;
  end: number;
  text: string;
}

export interface BrollSource {
  assetId: string;
  name: string;
  type: 'video' | 'image';
  duration: number;
  scene?: Pick<VideoSceneAnalysis, 'summary' | 'mood' | 'tags' | 'highlightTimeSec'>;
}

export interface BrollSuggestion {
  id: string;
  start: number;
  end: number;
  text: string;
  assetId: string;
  assetName: string;
  sourceOffset: number;
  score: number;
  matched: string[];
  bySemantic: boolean;
}

export interface BrollOptions {
  /** Most cutaways to place. */
  maxInserts: number;
  /** Cutaway length in seconds. */
  durationSec: number;
  /** Keep the speaker on screen for the first seconds (the hook). */
  protectIntroSec: number;
  /** Least time between two cutaways. */
  minGapSec: number;
  /** The same asset is used at most this many times. */
  maxUsesPerAsset: number;
  /** Matches below this score are dropped. */
  minScore: number;
}

export const DEFAULT_BROLL_OPTIONS: BrollOptions = {
  maxInserts: 6,
  durationSec: 3.5,
  protectIntroSec: 3,
  minGapSec: 6,
  maxUsesPerAsset: 2,
  minScore: 0.18,
};

const STOPWORDS = new Set(
  (
    've ile ama fakat veya ya da de da ki mi mı mu mü bu şu o bir iki çok daha en gibi için kadar sonra önce şimdi yani işte ben sen biz siz onlar ' +
    'var yok olan olarak oldu olur olsun ne neden nasıl hangi her hiç bunu şunu onu bana sana ona bize size bizim sizin onların benim senin ' +
    'the a an and or but of to in on at for with from by is are was were be been it this that these those i you we they he she my your our ' +
    'their its as so if then than just very really about into out up down over not no yes do does did have has had can will would should ' +
    'video img dsc mov mp4 jpg png clip final edit copy kopya'
  ).split(/\s+/)
);

/** Lowercase, strip accents (Turkish dotless i too), split into words. */
export function tokenize(text: string): string[] {
  return text
    .replace(/([a-zçğıöşü])([A-ZÇĞİÖŞÜ])/g, '$1 $2')
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

/** A rough stem: Turkish and English words share their first five letters often enough. */
const stem = (w: string) => (w.length > 5 ? w.slice(0, 5) : w);

/** Group caption words into windows of roughly `targetSec`, cut at sentence ends when possible. */
export function buildBrollWindows(words: CaptionWord[], targetSec = 6): BrollWindow[] {
  const live = words.filter((w) => !w.censored && w.text.trim() && Number.isFinite(w.startTime) && w.endTime > w.startTime);
  live.sort((a, b) => a.startTime - b.startTime);
  const out: BrollWindow[] = [];
  let cur: CaptionWord[] = [];
  const flush = () => {
    if (cur.length === 0) return;
    out.push({ start: cur[0].startTime, end: cur[cur.length - 1].endTime, text: cur.map((w) => w.text).join(' ') });
    cur = [];
  };
  for (const w of live) {
    if (cur.length && w.startTime - cur[cur.length - 1].endTime > 1.5) flush();
    cur.push(w);
    const span = w.endTime - cur[0].startTime;
    if ((span >= targetSec && /[.!?…]$/.test(w.text)) || span >= targetSec * 1.6) flush();
  }
  flush();
  return out;
}

/** Media that can be cut away to: videos and images that are not the main footage. */
export function brollSources(
  project: Pick<ProjectState, 'clips'>,
  assets: MediaAsset[],
  scenes: VideoSceneAnalysis[]
): BrollSource[] {
  const mainIds = new Set(project.clips.filter((c) => c.trackId === 'V1').map((c) => c.assetId));
  return assets
    .filter((a) => (a.type === 'video' || a.type === 'image') && !mainIds.has(a.id) && !a.capturedKind)
    .map((a) => {
      const s = scenes.find((x) => x.assetId === a.id);
      return {
        assetId: a.id,
        name: a.name,
        type: a.type as 'video' | 'image',
        duration: a.type === 'image' ? 0 : Math.max(0, a.duration || 0),
        scene: s ? { summary: s.summary, mood: s.mood, tags: s.tags, highlightTimeSec: s.highlightTimeSec } : undefined,
      };
    });
}

interface SourceTerms {
  source: BrollSource;
  stems: Map<string, { word: string; weight: number }>;
}

function sourceTerms(source: BrollSource): SourceTerms {
  const stems = new Map<string, { word: string; weight: number }>();
  const add = (text: string, weight: number) => {
    for (const w of tokenize(text)) {
      const k = stem(w);
      const prev = stems.get(k);
      if (!prev || prev.weight < weight) stems.set(k, { word: w, weight });
    }
  };
  add(source.name.replace(/\.[a-z0-9]{2,5}$/i, ''), 1);
  if (source.scene) {
    add(source.scene.tags.join(' '), 1);
    add(source.scene.summary, 0.6);
    add(source.scene.mood, 0.3);
  }
  return { source, stems };
}

/** Keyword match of one window against one source, 0..1, with the words that matched. */
export function keywordScore(windowText: string, terms: SourceTerms): { score: number; matched: string[] } {
  const words = tokenize(windowText);
  if (words.length === 0 || terms.stems.size === 0) return { score: 0, matched: [] };
  const seen = new Set<string>();
  let hit = 0;
  const matched: string[] = [];
  for (const w of words) {
    const k = stem(w);
    if (seen.has(k)) continue;
    seen.add(k);
    const t = terms.stems.get(k);
    if (t) {
      hit += t.weight;
      matched.push(w);
    }
  }
  // Two strong hits in a short window is a clear match; saturate there.
  const score = Math.min(1, hit / 2) * Math.min(1, 0.6 + 0.4 * Math.sqrt(Math.min(seen.size, 12) / 12));
  return { score, matched };
}

/**
 * Pick cutaways. `semantic` may give a 0..1 meaning similarity for a window
 * and a source; it is blended with the keyword score when present.
 */
export function suggestBroll(
  windows: BrollWindow[],
  sources: BrollSource[],
  options: Partial<BrollOptions> = {},
  semantic?: (windowIndex: number, assetId: string) => number | undefined
): BrollSuggestion[] {
  const opts = { ...DEFAULT_BROLL_OPTIONS, ...options };
  if (windows.length === 0 || sources.length === 0 || opts.maxInserts <= 0) return [];
  const terms = sources.map(sourceTerms);
  const candidates: BrollSuggestion[] = [];
  windows.forEach((w, wi) => {
    if (w.end <= opts.protectIntroSec) return;
    let best: BrollSuggestion | null = null;
    for (const t of terms) {
      const kw = keywordScore(w.text, t);
      const sem = semantic?.(wi, t.source.assetId);
      const score = sem !== undefined ? Math.max(kw.score, 0.4 * kw.score + 0.6 * sem) : kw.score;
      if (score < opts.minScore) continue;
      if (!best || score > best.score) {
        const start = Math.max(w.start, opts.protectIntroSec);
        const dur = Math.min(opts.durationSec, Math.max(1.5, w.end - start));
        const src = t.source;
        // Videos start a little before the scan's highlight, clamped to the file.
        const room = src.type === 'video' ? Math.max(0, src.duration - dur) : 0;
        const center = src.scene ? src.scene.highlightTimeSec - dur / 2 : src.duration * 0.25;
        best = {
          id: `broll_${wi}_${src.assetId}`,
          start: round(start),
          end: round(start + dur),
          text: w.text.slice(0, 160),
          assetId: src.assetId,
          assetName: src.name,
          sourceOffset: round(Math.max(0, Math.min(room, center))),
          score: round(score),
          matched: kw.matched.slice(0, 5),
          bySemantic: sem !== undefined && sem > kw.score,
        };
      }
    }
    if (best) candidates.push(best);
  });

  candidates.sort((a, b) => b.score - a.score);
  const picked: BrollSuggestion[] = [];
  const uses = new Map<string, number>();
  for (const c of candidates) {
    if (picked.length >= opts.maxInserts) break;
    if ((uses.get(c.assetId) ?? 0) >= opts.maxUsesPerAsset) continue;
    const tooClose = picked.some((p) => c.start < p.end + opts.minGapSec && p.start < c.end + opts.minGapSec);
    if (tooClose) continue;
    picked.push(c);
    uses.set(c.assetId, (uses.get(c.assetId) ?? 0) + 1);
  }
  return picked.sort((a, b) => a.start - b.start);
}

const round = (v: number) => Math.round(v * 100) / 100;

/** Place suggestions on V2. Suggestions that would overlap an existing V2 clip are skipped. */
export function applyBrollSuggestions(
  project: ProjectState,
  assets: MediaAsset[],
  suggestions: BrollSuggestion[]
): { project: ProjectState; placed: BrollSuggestion[] } {
  let next = project;
  const placed: BrollSuggestion[] = [];
  for (const s of suggestions) {
    const busy = next.clips.some((c) => c.trackId === 'V2' && s.start < c.startTime + c.duration && c.startTime < s.end);
    if (busy) continue;
    const before = next.clips.length;
    const res = applyAddMediaToTimeline(next, assets, {
      assetId: s.assetId,
      trackId: 'V2',
      startTime: s.start,
      durationSec: s.end - s.start,
      asBroll: true,
    });
    if (res.project.clips.length === before) continue;
    const added = res.project.clips[res.project.clips.length - 1];
    const asset = assets.find((a) => a.id === s.assetId);
    const maxOffset = asset && asset.type === 'video' ? Math.max(0, (asset.duration || 0) - added.duration) : 0;
    const patched: TimelineClip = { ...added, sourceOffset: Math.min(s.sourceOffset, maxOffset) };
    next = { ...res.project, clips: [...res.project.clips.slice(0, -1), patched] };
    placed.push(s);
  }
  return { project: next, placed };
}
