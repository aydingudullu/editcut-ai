// Jump cut: remove the silent gaps between spoken words and close them up on
// the timeline. Pure functions so the slicing can be tested without the app.
import type { CaptionWord, ProjectState, TimelineClip, TimelineMarker } from '../types/studio';

export interface KeepRange {
  start: number;
  end: number;
}

export interface JumpCutOptions {
  /** Seconds of air kept before and after each word. */
  pad?: number;
  /** Silences shorter than this stay in. */
  minGap?: number;
}

export const JUMP_CUT_DEFAULTS: Required<JumpCutOptions> = { pad: 0.08, minGap: 0.42 };

/** Seconds of audio fade put on each new seam so the cut does not click. */
const SEAM_AUDIO_FADE = 0.03;
/** Pieces shorter than this are dropped. */
const MIN_PIECE = 0.08;

/** Speech ranges from word timings: padded, then merged across short gaps. */
export function buildSpeechKeepRanges(words: CaptionWord[], opts: JumpCutOptions = {}): KeepRange[] {
  const pad = opts.pad ?? JUMP_CUT_DEFAULTS.pad;
  const minGap = opts.minGap ?? JUMP_CUT_DEFAULTS.minGap;
  const sorted = words
    .filter((w) => !w.cut && Number.isFinite(w.startTime) && Number.isFinite(w.endTime) && w.endTime > w.startTime)
    .sort((a, b) => a.startTime - b.startTime);
  const ranges: KeepRange[] = [];
  for (const w of sorted) {
    const s = Math.max(0, w.startTime - pad);
    const e = w.endTime + pad;
    const last = ranges[ranges.length - 1];
    if (!last || s - last.end > minGap) {
      ranges.push({ start: s, end: e });
    } else {
      last.end = Math.max(last.end, e);
    }
  }
  return ranges;
}

interface MappedRange {
  origStart: number;
  origEnd: number;
  newStart: number;
}

function mapRanges(ranges: KeepRange[]): { mapped: MappedRange[]; keptTotal: number } {
  const mapped: MappedRange[] = [];
  let cursor = 0;
  for (const r of ranges) {
    mapped.push({ origStart: r.start, origEnd: r.end, newStart: cursor });
    cursor += r.end - r.start;
  }
  return { mapped, keptTotal: cursor };
}

/**
 * Maps a time on the old timeline to the new one. A time inside a removed
 * silence lands on the start of the next kept range (or the end, after the last).
 */
export function remapTime(time: number, ranges: KeepRange[]): number {
  const { mapped, keptTotal } = mapRanges(ranges);
  return remapWith(time, mapped, keptTotal);
}

function remapWith(time: number, mapped: MappedRange[], keptTotal: number): number {
  for (const m of mapped) {
    if (time < m.origStart) return m.newStart;
    if (time <= m.origEnd) return m.newStart + (time - m.origStart);
  }
  return keptTotal;
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

/**
 * Clips that get sliced: every video clip, plus audio clips that play the
 * same source as a sliced video clip or are linked to one. Music, voice-over,
 * text, images and solids keep their length and only move with the timeline.
 */
export function clipsToSlice(project: Pick<ProjectState, 'clips' | 'tracks'>): Set<string> {
  const lockedTracks = new Set(project.tracks.filter((t) => t.locked).map((t) => t.id));
  const videoClips = project.clips.filter((c) => c.type === 'video' && !lockedTracks.has(c.trackId));
  const videoAssets = new Set(videoClips.map((c) => c.assetId));
  const videoGroups = new Set(videoClips.map((c) => c.linkGroupId).filter((g): g is string => Boolean(g)));
  const ids = new Set(videoClips.map((c) => c.id));
  for (const c of project.clips) {
    if (c.type !== 'audio' || lockedTracks.has(c.trackId)) continue;
    if (videoAssets.has(c.assetId) || (c.linkGroupId && videoGroups.has(c.linkGroupId))) ids.add(c.id);
  }
  return ids;
}

function slicePieces(
  clip: TimelineClip,
  mapped: MappedRange[],
  makeId: () => string
): TimelineClip[] {
  const clipEnd = clip.startTime + clip.duration;
  const parts: Array<{ ovStart: number; ovEnd: number; rangeIndex: number; m: MappedRange }> = [];
  mapped.forEach((m, rangeIndex) => {
    const ovStart = Math.max(clip.startTime, m.origStart);
    const ovEnd = Math.min(clipEnd, m.origEnd);
    if (ovEnd - ovStart > MIN_PIECE) parts.push({ ovStart, ovEnd, rangeIndex, m });
  });
  return parts.map((p, i) => {
    const first = i === 0;
    const last = i === parts.length - 1;
    const speed = clip.speed || 1;
    const sourceOffset =
      clip.frozenAt != null
        ? clip.sourceOffset
        : clip.reversed
          ? clip.sourceOffset + (clipEnd - p.ovEnd) * speed
          : clip.sourceOffset + (p.ovStart - clip.startTime) * speed;
    return {
      ...clip,
      id: makeId(),
      startTime: round3(p.m.newStart + (p.ovStart - p.m.origStart)),
      duration: round3(p.ovEnd - p.ovStart),
      sourceOffset: round3(sourceOffset),
      // Keep video and its audio linked piece by piece, not as one group
      // spanning every piece.
      linkGroupId: clip.linkGroupId ? `${clip.linkGroupId}_jc${p.rangeIndex}` : undefined,
      // Only the outer ends keep the clip's own transitions and fades.
      transitionIn: first ? clip.transitionIn : 'none',
      transitionOut: last ? clip.transitionOut : 'none',
      fadeIn: first ? clip.fadeIn : 0,
      fadeOut: last ? clip.fadeOut : 0,
      audioFadeIn: first ? clip.audioFadeIn : SEAM_AUDIO_FADE,
      audioFadeOut: last ? clip.audioFadeOut : SEAM_AUDIO_FADE,
    } as TimelineClip;
  });
}

function shiftWords(words: CaptionWord[], mapped: MappedRange[], keptTotal: number): CaptionWord[] {
  return words.map((w) => {
    const start = remapWith(w.startTime, mapped, keptTotal);
    const end = Math.max(start + 0.05, remapWith(w.endTime, mapped, keptTotal));
    return { ...w, startTime: Number(start.toFixed(2)), endTime: Number(end.toFixed(2)) };
  });
}

export interface JumpCutResult {
  project: ProjectState;
  removedSeconds: number;
  keptRanges: KeepRange[];
  slicedClipCount: number;
}

/**
 * Cuts the silences out of the timeline. Video (and its own audio) is sliced
 * at the gaps and closed up; everything else moves with the new timeline;
 * captions, translations and markers are moved to match.
 */
export function applyJumpCut(
  project: ProjectState,
  opts: JumpCutOptions & { makeId?: () => string } = {}
): JumpCutResult | null {
  const ranges = buildSpeechKeepRanges(project.captions, opts);
  if (ranges.length === 0) return null;
  const { mapped, keptTotal } = mapRanges(ranges);

  const sliceIds = clipsToSlice(project);
  if (sliceIds.size === 0) return null;
  const sliced = project.clips.filter((c) => sliceIds.has(c.id));
  const contentStart = Math.min(...sliced.map((c) => c.startTime));
  const contentEnd = Math.max(...sliced.map((c) => c.startTime + c.duration));
  // Silence before the first word and after the last one counts too, but only
  // within the sliced media.
  const keptInContent = ranges.reduce(
    (sum, r) => sum + Math.max(0, Math.min(r.end, contentEnd) - Math.max(r.start, contentStart)),
    0
  );
  const removedSeconds = Math.max(0, contentEnd - contentStart - keptInContent);

  let counter = 0;
  const stamp = Date.now().toString(36);
  const makeId =
    opts.makeId ?? (() => `clip_jc_${stamp}_${(counter++).toString(36)}_${Math.random().toString(36).slice(2, 6)}`);

  const nextClips: TimelineClip[] = [];
  for (const clip of project.clips) {
    if (sliceIds.has(clip.id)) {
      nextClips.push(...slicePieces(clip, mapped, makeId));
    } else if (project.tracks.find((t) => t.id === clip.trackId)?.locked) {
      nextClips.push(clip);
    } else {
      nextClips.push({ ...clip, startTime: round3(remapWith(clip.startTime, mapped, keptTotal)) });
    }
  }

  const markers: TimelineMarker[] = project.markers.map((m) => {
    const time = remapWith(m.time, mapped, keptTotal);
    const out: TimelineMarker = { ...m, time: round3(time) };
    if (m.endTime != null) out.endTime = round3(Math.max(time, remapWith(m.endTime, mapped, keptTotal)));
    if (m.triggerTime != null) out.triggerTime = round3(remapWith(m.triggerTime, mapped, keptTotal));
    return out;
  });

  const remap = (t: number) => round3(remapWith(t, mapped, keptTotal));
  const inKept = (t: number) => mapped.some((m) => t >= m.origStart && t <= m.origEnd);
  const crop = project.cropFrame;
  // Face-tracking keyframes are in timeline seconds: keep the ones on speech
  // and move them with it, so vertical reframing still follows the speaker.
  const cropFrame = crop
    ? {
        ...crop,
        focalTrack: (crop.focalTrack ?? []).filter((k) => inKept(k.time)).map((k) => ({ ...k, time: remap(k.time) })),
        rawFocalTrack: crop.rawFocalTrack
          ? crop.rawFocalTrack.filter((k) => inKept(k.time)).map((k) => ({ ...k, time: remap(k.time) }))
          : crop.rawFocalTrack,
        manualOverrides: crop.manualOverrides
          ? crop.manualOverrides
              .map((o) => ({ ...o, startTime: remap(o.startTime), endTime: remap(o.endTime) }))
              .filter((o) => o.endTime - o.startTime > MIN_PIECE)
          : crop.manualOverrides,
      }
    : crop;

  return {
    project: {
      ...project,
      clips: nextClips,
      captions: shiftWords(project.captions, mapped, keptTotal),
      translatedCaptions: shiftWords(project.translatedCaptions ?? [], mapped, keptTotal),
      markers,
      cropFrame,
      directorSceneCuts: project.directorSceneCuts?.map((c) => ({
        ...c,
        timeSec: remap(c.timeSec),
        endTimeSec: c.endTimeSec != null ? remap(c.endTimeSec) : c.endTimeSec,
      })),
      inOut: {
        inPoint: project.inOut?.inPoint != null ? remap(project.inOut.inPoint) : null,
        outPoint: project.inOut?.outPoint != null ? remap(project.inOut.outPoint) : null,
      },
    },
    removedSeconds,
    keptRanges: ranges,
    slicedClipCount: sliceIds.size,
  };
}
