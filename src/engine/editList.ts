// Edit list of one media file on the timeline: which stretch of the file plays
// where. After a silence cut one video becomes many pieces, so a time in the
// file (where speech-to-text, diarization and voice samples work) and a time on
// the timeline (where captions and dubbing live) no longer differ by a single
// offset. Everything that crosses between the two goes through here.
import type { CaptionWord, MediaAsset, TimelineClip } from '../types/studio';

export interface EditSegment {
  timelineStart: number;
  timelineEnd: number;
  sourceStart: number;
  sourceEnd: number;
  speed: number;
}

/**
 * The pieces of `assetId` on the timeline, in timeline order. Video clips are
 * used when there are any (their sound is the speech); otherwise audio clips.
 * Frozen and reversed clips are left out: they have no one-to-one mapping.
 */
export function editListForAsset(clips: TimelineClip[], assetId: string): EditSegment[] {
  const own = clips.filter(
    (c) => c.assetId === assetId && (c.type === 'video' || c.type === 'audio') && c.duration > 0
  );
  const video = own.filter((c) => c.type === 'video');
  const chosen = (video.length > 0 ? video : own).filter((c) => c.frozenAt == null && !c.reversed);
  return chosen
    .map((c) => {
      const speed = Math.max(0.25, c.speed || 1);
      return {
        timelineStart: c.startTime,
        timelineEnd: c.startTime + c.duration,
        sourceStart: c.sourceOffset,
        sourceEnd: c.sourceOffset + c.duration * speed,
        speed,
      };
    })
    .sort((a, b) => a.timelineStart - b.timelineStart);
}

/** True when the file plays as one unbroken stretch (no cut inside it). */
export function isSingleStretch(segs: EditSegment[]): boolean {
  if (segs.length <= 1) return true;
  for (let i = 1; i < segs.length; i++) {
    const a = segs[i - 1];
    const b = segs[i];
    if (Math.abs(b.timelineStart - a.timelineEnd) > 0.002) return false;
    if (Math.abs(b.sourceStart - a.sourceEnd) > 0.002) return false;
    if (Math.abs(b.speed - a.speed) > 1e-6) return false;
  }
  return true;
}

/** The stretch of the file that the pieces come from, first to last. */
export function sourceSpan(segs: EditSegment[]): { start: number; end: number } | null {
  if (segs.length === 0) return null;
  return {
    start: Math.min(...segs.map((s) => s.sourceStart)),
    end: Math.max(...segs.map((s) => s.sourceEnd)),
  };
}

const EPS = 1e-6;

/** Timeline time where file time `src` plays, or null if that part was cut. */
export function sourceToTimeline(src: number, segs: EditSegment[]): number | null {
  for (const s of segs) {
    if (src >= s.sourceStart - EPS && src <= s.sourceEnd + EPS) {
      return s.timelineStart + (Math.min(s.sourceEnd, Math.max(s.sourceStart, src)) - s.sourceStart) / s.speed;
    }
  }
  return null;
}

/** File time that plays at timeline time `t`, or null if no piece plays then. */
export function timelineToSource(t: number, segs: EditSegment[]): number | null {
  for (const s of segs) {
    if (t >= s.timelineStart - EPS && t <= s.timelineEnd + EPS) {
      return s.sourceStart + (Math.min(s.timelineEnd, Math.max(s.timelineStart, t)) - s.timelineStart) * s.speed;
    }
  }
  return null;
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

/**
 * Moves words timed against the file onto the timeline. A word in a part that
 * was cut out is dropped; a word that runs over a cut is trimmed to the piece
 * that plays it.
 */
export function wordsSourceToTimeline(words: CaptionWord[], segs: EditSegment[]): CaptionWord[] {
  const out: CaptionWord[] = [];
  for (const w of words) {
    let start = sourceToTimeline(w.startTime, segs);
    let end = sourceToTimeline(w.endTime, segs);
    if (start == null) {
      // Starts in a removed part: begin where the next piece inside the word starts.
      const next = segs.find((s) => s.sourceStart > w.startTime && s.sourceStart < w.endTime);
      if (next) start = next.timelineStart;
    }
    if (start == null) continue;
    if (end == null || end < start) {
      // Ends in a removed part (or in an earlier piece): end with the piece it started in.
      const seg = segs.find((s) => start! >= s.timelineStart - EPS && start! <= s.timelineEnd + EPS);
      end = seg ? seg.timelineEnd : start + 0.05;
    }
    out.push({ ...w, startTime: round3(start), endTime: round3(Math.max(end, start + 0.04)) });
  }
  return out.sort((a, b) => a.startTime - b.startTime);
}

/**
 * Moves timeline words onto the file's own clock, for work that reads the
 * file (speaker separation, voice samples). Words that no piece plays are
 * left out.
 */
export function wordsTimelineToSource(words: CaptionWord[], segs: EditSegment[]): CaptionWord[] {
  const out: CaptionWord[] = [];
  for (const w of words) {
    const start = timelineToSource(w.startTime, segs);
    if (start == null) continue;
    const end = timelineToSource(w.endTime, segs);
    const seg = segs.find((s) => w.startTime >= s.timelineStart - EPS && w.startTime <= s.timelineEnd + EPS)!;
    const safeEnd = end != null && end > start ? end : seg.sourceEnd;
    out.push({ ...w, startTime: round3(start), endTime: round3(Math.max(safeEnd, start + 0.04)) });
  }
  return out;
}

/** Keeps the pieces that overlap the timeline range [from, to], trimmed to it. */
export function clipEditList(segs: EditSegment[], from: number, to: number): EditSegment[] {
  const out: EditSegment[] = [];
  for (const s of segs) {
    const a = Math.max(from, s.timelineStart);
    const b = Math.min(to, s.timelineEnd);
    if (b - a <= 0.01) continue;
    out.push({
      timelineStart: a,
      timelineEnd: b,
      sourceStart: s.sourceStart + (a - s.timelineStart) * s.speed,
      sourceEnd: s.sourceStart + (b - s.timelineStart) * s.speed,
      speed: s.speed,
    });
  }
  return out;
}

/**
 * The words of a subtitle in Media, laid on the timeline as it is now. A
 * subtitle made by transcribing a file keeps the words on that file's clock,
 * so it lands on the right pieces even after the file was cut or moved since.
 * Other subtitles keep the times they were saved with.
 */
export function subtitleWordsOnTimeline(
  asset: Pick<MediaAsset, 'subtitleWords' | 'subtitleSource'>,
  clips: TimelineClip[]
): CaptionWord[] {
  const saved = asset.subtitleWords ?? [];
  const anchor = asset.subtitleSource;
  if (!anchor || anchor.words.length === 0) return saved;
  const segs = editListForAsset(clips, anchor.assetId);
  if (segs.length === 0) return saved;
  const placed = wordsSourceToTimeline(anchor.words, segs);
  return placed.length > 0 ? placed : saved;
}
