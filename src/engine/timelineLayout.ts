import type { TimelineClip, TimelineTrack } from '../types/studio';

const OVERLAP_EPS_SEC = 0.005;

export interface ClipPlacementMove {
  clipId: string;
  startTime: number;
  trackId: string;
}

/** Returns true when two time intervals overlap strictly beyond the epsilon tolerance. */
export function clipsOverlap(
  aStart: number,
  aDuration: number,
  bStart: number,
  bDuration: number,
  eps = OVERLAP_EPS_SEC
): boolean {
  const aEnd = aStart + aDuration;
  const bEnd = bStart + bDuration;
  return aStart < bEnd - eps && aEnd > bStart + eps;
}

/** Checks whether any clip on `trackId` (not excluded) overlaps [startTime, startTime + duration). */
export function hasTrackOverlap(
  clips: TimelineClip[],
  trackId: string,
  startTime: number,
  duration: number,
  excludeClipIds?: ReadonlySet<string>
): boolean {
  for (const c of clips) {
    if (c.trackId !== trackId) continue;
    if (excludeClipIds?.has(c.id)) continue;
    if (clipsOverlap(startTime, duration, c.startTime, c.duration)) {
      return true;
    }
  }
  return false;
}

/** Creates the next sequentially numbered video (`V3`, `V4`, ...) or audio (`A3`, `A4`, ...) track. */
export function makeNextTrack(
  tracks: TimelineTrack[],
  type: 'video' | 'audio'
): TimelineTrack {
  const prefix = type === 'video' ? 'V' : 'A';
  let num = tracks.filter((tr) => tr.type === type).length + 1;
  while (tracks.some((tr) => tr.id === `${prefix}${num}`)) {
    num += 1;
  }
  return {
    id: `${prefix}${num}`,
    name: type === 'video' ? `Video ${num}` : `Audio ${num}`,
    type,
    muted: false,
    solo: false,
    locked: false,
    hidden: false,
    volume: 1,
    pan: 0,
  };
}

/**
 * Inserts a newly created track into ClipCut's canonical visual order:
 * - Video tracks stack upward (new tracks prepended above V2/V1 so they composite on top).
 * - Audio tracks stack downward (inserted after existing audio tracks, before caption tracks).
 */
export function insertTrackInOrder(
  tracks: TimelineTrack[],
  newTrack: TimelineTrack
): TimelineTrack[] {
  const next = [...tracks];
  if (newTrack.type === 'video') {
    next.unshift(newTrack);
    return next;
  }
  const capIdx = next.findIndex((tr) => tr.type === 'caption' || tr.type === 'translation');
  if (capIdx >= 0) {
    next.splice(capIdx, 0, newTrack);
  } else {
    next.push(newTrack);
  }
  return next;
}

/**
 * CapCut-style non-overlapping track resolution:
 * - If `desiredTrackId` is unlocked and free in [startTime, startTime + duration), stay on it.
 * - Otherwise, for visual clips (`video`/`image`/`text`/`solid`), scan upward through unlocked
 *   video tracks above `desiredTrackId` (e.g., V1 -> V2 -> V3) so the moved/dropped clip sits
 *   cleanly ON TOP without altering or hiding behind the underlying clip.
 * - For audio clips, scan downward through unlocked audio tracks (A1 -> A2 -> A3).
 * - If all candidate tracks are occupied and `allowCreateTrack` is true, create a new track.
 */
export function resolveNonOverlappingTrack(params: {
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  desiredTrackId: string;
  clipType: TimelineClip['type'];
  startTime: number;
  duration: number;
  excludeClipIds?: ReadonlySet<string>;
  allowCreateTrack?: boolean;
}): { trackId: string; createdTrack: TimelineTrack | null } {
  const {
    tracks,
    clips,
    desiredTrackId,
    clipType,
    startTime,
    duration,
    excludeClipIds,
    allowCreateTrack = true,
  } = params;

  const targetType: 'video' | 'audio' = clipType === 'audio' ? 'audio' : 'video';
  const compatible = tracks.filter((tr) => tr.type === targetType);
  const desiredIdx = compatible.findIndex((tr) => tr.id === desiredTrackId);
  const desiredTrack = desiredIdx >= 0 ? compatible[desiredIdx] : null;

  if (
    desiredTrack &&
    !desiredTrack.locked &&
    !hasTrackOverlap(clips, desiredTrack.id, startTime, duration, excludeClipIds)
  ) {
    return { trackId: desiredTrack.id, createdTrack: null };
  }

  // Build ordered fallback candidates:
  // - Visual clips: walk UPWARD (smaller index in `compatible`, e.g., V1 -> V2 -> V3).
  // - Audio clips: walk DOWNWARD (larger index in `compatible`, e.g., A1 -> A2 -> A3).
  const candidates: TimelineTrack[] = [];
  if (targetType === 'video') {
    const startIdx = desiredIdx >= 0 ? desiredIdx - 1 : compatible.length - 1;
    for (let i = startIdx; i >= 0; i -= 1) {
      if (!compatible[i].locked) candidates.push(compatible[i]);
    }
  } else {
    const startIdx = desiredIdx >= 0 ? desiredIdx + 1 : 0;
    for (let i = startIdx; i < compatible.length; i += 1) {
      if (!compatible[i].locked) candidates.push(compatible[i]);
    }
  }

  for (const cand of candidates) {
    if (!hasTrackOverlap(clips, cand.id, startTime, duration, excludeClipIds)) {
      return { trackId: cand.id, createdTrack: null };
    }
  }

  if (allowCreateTrack) {
    const createdTrack = makeNextTrack(tracks, targetType);
    return { trackId: createdTrack.id, createdTrack };
  }

  // While actively dragging (allowCreateTrack = false), prefer the topmost existing
  // candidate track so the clip visually lifts above the underlying clip before mouseup spawns a new track.
  if (candidates.length > 0) {
    return { trackId: candidates[candidates.length - 1].id, createdTrack: null };
  }
  return { trackId: desiredTrackId, createdTrack: null };
}

/**
 * Resolves a batch of clip moves (e.g., a video clip + its linked audio clip)
 * atomically with CapCut-style non-overlapping track promotion.
 */
export function resolveClipBatchPlacement(
  tracks: TimelineTrack[],
  clips: TimelineClip[],
  moves: ClipPlacementMove[],
  allowCreateTrack: boolean
): {
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  resolvedTrackByClipId: Map<string, string>;
  createdTracks: TimelineTrack[];
} {
  if (moves.length === 0) {
    return {
      tracks,
      clips,
      resolvedTrackByClipId: new Map(),
      createdTracks: [],
    };
  }

  let nextTracks = tracks;
  const createdTracks: TimelineTrack[] = [];
  const resolvedTrackByClipId = new Map<string, string>();
  const movingIds = new Set(moves.map((m) => m.clipId));

  // Static clips stay fixed; we progressively add each resolved moved clip so
  // even multiple clips inside the same batch never collide with one another.
  const placedClips: TimelineClip[] = clips.filter((c) => !movingIds.has(c.id));
  const moveMap = new Map(moves.map((m) => [m.clipId, m]));

  for (const move of moves) {
    const orig = clips.find((c) => c.id === move.clipId);
    if (!orig) continue;
    const safeStart = Math.max(0, move.startTime);
    const { trackId, createdTrack } = resolveNonOverlappingTrack({
      tracks: nextTracks,
      clips: placedClips,
      desiredTrackId: move.trackId,
      clipType: orig.type,
      startTime: safeStart,
      duration: orig.duration,
      allowCreateTrack,
    });
    if (createdTrack) {
      nextTracks = insertTrackInOrder(nextTracks, createdTrack);
      createdTracks.push(createdTrack);
    }
    resolvedTrackByClipId.set(orig.id, trackId);
    placedClips.push({ ...orig, startTime: safeStart, trackId });
  }

  // Preserve original array order for React key/layer stability.
  const nextClips = clips.map((c) => {
    const move = moveMap.get(c.id);
    if (!move) return c;
    const trackId = resolvedTrackByClipId.get(c.id) ?? move.trackId;
    return { ...c, startTime: Math.max(0, move.startTime), trackId };
  });

  return {
    tracks: nextTracks,
    clips: nextClips,
    resolvedTrackByClipId,
    createdTracks,
  };
}

/**
 * Clamps a left-edge trim so the trimmed clip cannot expand underneath a preceding clip
 * on the same track.
 */
export function clampTrimLeftStart(params: {
  clips: TimelineClip[];
  trackId: string;
  currentStart: number;
  desiredStart: number;
  excludeClipIds: ReadonlySet<string>;
}): number {
  const { clips, trackId, currentStart, desiredStart, excludeClipIds } = params;
  let floor = 0;
  for (const c of clips) {
    if (c.trackId !== trackId || excludeClipIds.has(c.id)) continue;
    const end = c.startTime + c.duration;
    // Consider clips that lie to the left of (or flush with) the current clip's start.
    if (end <= currentStart + OVERLAP_EPS_SEC && end > floor) {
      floor = end;
    }
  }
  return Math.max(floor, desiredStart);
}

/**
 * Clamps a right-edge trim so the trimmed clip cannot extend underneath a following clip
 * on the same track.
 */
export function clampTrimRightEnd(params: {
  clips: TimelineClip[];
  trackId: string;
  currentEnd: number;
  desiredEnd: number;
  excludeClipIds: ReadonlySet<string>;
}): number {
  const { clips, trackId, currentEnd, desiredEnd, excludeClipIds } = params;
  let ceiling = Number.POSITIVE_INFINITY;
  for (const c of clips) {
    if (c.trackId !== trackId || excludeClipIds.has(c.id)) continue;
    if (c.startTime >= currentEnd - OVERLAP_EPS_SEC && c.startTime < ceiling) {
      ceiling = c.startTime;
    }
  }
  return Math.min(ceiling, desiredEnd);
}

/**
 * Closes timeline gaps on the primary video track (V1) while keeping linked audio
 * locked to its video clip and shifting overlay tracks (V2, V3, ...) by the exact
 * V1 gap closed before each overlay — NEVER slamming overlays back to t = 0.
 */
export function closeTimelineGapsPreservingSync(
  tracks: TimelineTrack[],
  clips: TimelineClip[]
): TimelineClip[] {
  if (clips.length === 0) return clips;
  const primaryVideoTrack =
    tracks.find((tr) => tr.type === 'video' && tr.id === 'V1') ??
    tracks.filter((tr) => tr.type === 'video').slice(-1)[0];

  const primaryId = primaryVideoTrack?.id;
  const v1Sorted = primaryId
    ? clips
        .filter((c) => c.trackId === primaryId && c.type !== 'audio')
        .sort((a, b) => a.startTime - b.startTime)
    : [];

  // Fallback when there is no V1 video timeline at all: close gaps per track sequentially.
  if (v1Sorted.length === 0) {
    const out: TimelineClip[] = [];
    for (const track of tracks) {
      const tClips = clips
        .filter((c) => c.trackId === track.id)
        .sort((a, b) => a.startTime - b.startTime);
      let cursor = 0;
      for (const c of tClips) {
        out.push({ ...c, startTime: Number(cursor.toFixed(3)) });
        cursor += c.duration;
      }
    }
    return out;
  }

  // Build exact new start times and removed-gap mapping for every V1 clip.
  const v1NewStartById = new Map<string, number>();
  const v1NewStartByLink = new Map<string, number>();
  const ranges: Array<{ origStart: number; origEnd: number; newStart: number; gapRemovedBefore: number }> = [];
  let cursor = 0;
  let removedAccum = 0;
  let prevOrigEnd = 0;
  for (const c of v1Sorted) {
    const gap = Math.max(0, c.startTime - prevOrigEnd);
    removedAccum += gap;
    const newStart = Number(cursor.toFixed(3));
    v1NewStartById.set(c.id, newStart);
    if (c.linkGroupId) v1NewStartByLink.set(c.linkGroupId, newStart);
    ranges.push({
      origStart: c.startTime,
      origEnd: c.startTime + c.duration,
      newStart,
      gapRemovedBefore: removedAccum,
    });
    cursor += c.duration;
    prevOrigEnd = Math.max(prevOrigEnd, c.startTime + c.duration);
  }

  // Shift any non-V1 clip anchored over V1 by the cumulative gap closed before its anchor.
  const shiftOverlayStart = (startTime: number, duration: number): number => {
    const anchor = startTime + Math.min(duration * 0.25, 0.5);
    const containing = ranges.find((r) => anchor >= r.origStart - OVERLAP_EPS_SEC && anchor < r.origEnd + OVERLAP_EPS_SEC);
    if (containing) {
      return Math.max(0, Number((startTime - containing.gapRemovedBefore).toFixed(3)));
    }
    const preceding = [...ranges].reverse().find((r) => r.origEnd <= anchor + OVERLAP_EPS_SEC);
    if (preceding) {
      return Math.max(0, Number((startTime - preceding.gapRemovedBefore).toFixed(3)));
    }
    return Math.max(0, Number(startTime.toFixed(3)));
  };

  return clips.map((c) => {
    if (v1NewStartById.has(c.id)) {
      return { ...c, startTime: v1NewStartById.get(c.id)! };
    }
    if (c.linkGroupId && v1NewStartByLink.has(c.linkGroupId)) {
      return { ...c, startTime: v1NewStartByLink.get(c.linkGroupId)! };
    }
    return { ...c, startTime: shiftOverlayStart(c.startTime, c.duration) };
  });
}
