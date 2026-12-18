import type { CaptionWord, TimelineClip, TimelineTrack } from '../types/studio';

export interface MarqueeBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TrackRowBounds {
  trackId: string;
  type: TimelineTrack['type'];
  top: number;
  bottom: number;
  locked?: boolean;
  hidden?: boolean;
}

export interface MarqueeSelectionResult {
  clipIds: string[];
  captionIds: string[];
  translatedIds: string[];
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aEnd > bStart && aStart < bEnd;
}

/**
 * Pure geometric intersection test for rubber-band / marquee selection across
 * video clips, audio clips, T1 caption segments, and T2 translation segments.
 */
export function computeMarqueeSelection(params: {
  box: MarqueeBox;
  rows: TrackRowBounds[];
  clips: TimelineClip[];
  captions: CaptionWord[];
  translatedCaptions: CaptionWord[];
  pxPerSec: number;
}): MarqueeSelectionResult {
  const { box, rows, clips, captions, translatedCaptions, pxPerSec } = params;
  const safePx = Math.max(1, pxPerSec);
  const left = Math.min(box.left, box.right);
  const right = Math.max(box.left, box.right);
  const top = Math.min(box.top, box.bottom);
  const bottom = Math.max(box.top, box.bottom);

  if (right - left < 1 && bottom - top < 1) {
    return { clipIds: [], captionIds: [], translatedIds: [] };
  }

  const tMin = Math.max(0, left / safePx);
  const tMax = Math.max(tMin + 0.001, right / safePx);

  const hitMediaTrackIds = new Set<string>();
  let hitCaptionTrack = false;
  let hitTranslationTrack = false;

  for (const row of rows) {
    if (row.locked || row.hidden) continue;
    if (!rangesOverlap(row.top, row.bottom, top, bottom)) continue;
    if (row.type === 'caption') {
      hitCaptionTrack = true;
    } else if (row.type === 'translation') {
      hitTranslationTrack = true;
    } else {
      hitMediaTrackIds.add(row.trackId);
    }
  }

  const clipIds: string[] = [];
  if (hitMediaTrackIds.size > 0) {
    for (const c of clips) {
      if (!hitMediaTrackIds.has(c.trackId)) continue;
      if (rangesOverlap(c.startTime, c.startTime + c.duration, tMin, tMax)) {
        clipIds.push(c.id);
      }
    }
  }

  const captionIds: string[] = [];
  if (hitCaptionTrack) {
    for (const w of captions) {
      const end = Math.max(w.endTime, w.startTime + 0.05);
      if (rangesOverlap(w.startTime, end, tMin, tMax)) {
        captionIds.push(w.id);
      }
    }
  }

  const translatedIds: string[] = [];
  if (hitTranslationTrack) {
    for (const w of translatedCaptions) {
      const end = Math.max(w.endTime, w.startTime + 0.05);
      if (rangesOverlap(w.startTime, end, tMin, tMax)) {
        translatedIds.push(w.id);
      }
    }
  }

  return { clipIds, captionIds, translatedIds };
}
