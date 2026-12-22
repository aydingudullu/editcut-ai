// Non-destructive dub mixing. When a dub lands on the timeline the original
// audio is ducked or muted, but its earlier volume is kept on the clip, so the
// export can render the original version, the dub version or the timeline as
// it stands, without the user undoing anything.
import type { DubTrack, ProjectState, TimelineClip } from '../types/studio';
import { editListForAsset } from './editList';
import type { OriginalAudioHandling } from './dubbingCatalog';

export type ExportAudioVersion = 'timeline' | 'original' | 'dub';

/** Older projects only marked dubs by their file name. */
export const DUB_CLIP_NAME_PREFIX = 'ClipCut_Dublaj_';

export function isDubClip(clip: TimelineClip): boolean {
  return clip.dubRole === 'dub' || (clip.type === 'audio' && clip.name.startsWith(DUB_CLIP_NAME_PREFIX));
}

export function hasDubClips(clips: TimelineClip[]): boolean {
  return clips.some(isDubClip);
}

function carriesAudio(clip: TimelineClip): boolean {
  return clip.type === 'video' || clip.type === 'audio';
}

/** Puts clips a dub ducked or muted back to how they were and clears the markers. */
export function restorePreDubAudio(clips: TimelineClip[]): TimelineClip[] {
  return clips.map((c) => {
    if (c.preDubVolume === undefined && c.preDubMuted === undefined) return c;
    const { preDubVolume, preDubMuted, ...rest } = c;
    return {
      ...rest,
      volume: preDubVolume ?? c.volume,
      audioMuted: preDubMuted || undefined,
    };
  });
}

/**
 * When every dub on the timeline has lost its audio file (an offline dub after
 * a reload or a restored project), the clips it ducked or muted play at their
 * earlier level, so the video is not left silent. A dub that can still play
 * leaves the mix as it is.
 */
export function withOfflineDubsRestored(
  clips: TimelineClip[],
  canPlay: (assetId: string) => boolean
): TimelineClip[] {
  const dubs = clips.filter(isDubClip);
  if (dubs.length === 0 || dubs.some((c) => canPlay(c.assetId))) return clips;
  return restorePreDubAudio(clips.filter((c) => !isDubClip(c)));
}

/**
 * Ducks or mutes the clips that hold the original speech, remembering the earlier volume
 * and mute state the first time, so a second dub doesn't lose them. Music and effects on
 * their own clips keep their level. `speechAssetId` is the file the subtitles came from;
 * when it is unknown, sound on the dialogue track (A1) counts as speech, and when no clip
 * looks like speech, every clip with sound does.
 */
export function applyOriginalAudioHandling(
  clips: TimelineClip[],
  handling: OriginalAudioHandling | undefined,
  speechAssetId?: string
): TimelineClip[] {
  if (!handling || handling === 'keep') return clips;
  const speech = originalSpeechClipIds(clips, speechAssetId);
  if (!speechAssetId) {
    for (const c of clips) if (c.type === 'audio' && c.trackId === 'A1' && !isDubClip(c)) speech.add(c.id);
  }
  return clips.map((c) => {
    if (!carriesAudio(c) || isDubClip(c)) return c;
    if (speech.size > 0 && !speech.has(c.id)) return c;
    const remembered: Partial<TimelineClip> =
      c.preDubVolume === undefined && c.preDubMuted === undefined
        ? { preDubVolume: c.volume, preDubMuted: Boolean(c.audioMuted) }
        : {};
    if (handling === 'mute') return { ...c, ...remembered, audioMuted: true, volume: 0 };
    return { ...c, ...remembered, volume: Math.min(c.volume, 0.15) };
  });
}

export interface TimeWindow {
  start: number;
  end: number;
}

/** Silences between dubbed lines shorter than this stay ducked, so the level does not pump. */
const DUCK_HOLD_SEC = 1.5;
const DUCK_RAMP_SEC = 0.3;

/**
 * When the dub is speaking, on the timeline. The time of the original line counts too, so
 * its last words are not heard when the dubbed line is shorter.
 */
export function dubSpeechWindows(clips: TimelineClip[], track: DubTrack | undefined): TimeWindow[] {
  const raw: TimeWindow[] = [];
  const known = track && clips.some((c) => isDubClip(c) && c.assetId === track.assetId);
  if (track && known) {
    for (const s of editListForAsset(clips, track.assetId)) {
      for (const l of track.lines) {
        const from = Math.max(s.sourceStart, Math.min(l.startTime, l.placedStart));
        const to = Math.min(s.sourceEnd, Math.max(l.endTime, l.placedEnd));
        if (to <= from) continue;
        raw.push({
          start: s.timelineStart + (from - s.sourceStart) / s.speed,
          end: s.timelineStart + (to - s.sourceStart) / s.speed,
        });
      }
    }
  }
  for (const c of clips) {
    if (isDubClip(c) && !(known && c.assetId === track.assetId)) {
      raw.push({ start: c.startTime, end: c.startTime + c.duration });
    }
  }
  const out: TimeWindow[] = [];
  for (const w of raw.sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && w.start - last.end <= DUCK_HOLD_SEC) last.end = Math.max(last.end, w.end);
    else out.push({ ...w });
  }
  return out;
}

/**
 * The clip's volume at time t. A clip a dub ducked is only quiet while the dub speaks and
 * returns to its earlier level in between, so music and ambience in it come back.
 */
export function dubAwareVolume(clip: TimelineClip, t: number, windows: TimeWindow[]): number {
  const full = clip.preDubVolume;
  if (full === undefined || clip.audioMuted || clip.volume <= 0 || clip.volume >= full || windows.length === 0) {
    return clip.volume;
  }
  let distance = Number.POSITIVE_INFINITY;
  for (const w of windows) {
    distance = Math.min(distance, Math.max(w.start - t, t - w.end, 0));
    if (distance === 0 || w.start - t > DUCK_RAMP_SEC) break;
  }
  return clip.volume + (full - clip.volume) * Math.min(1, distance / DUCK_RAMP_SEC);
}

/**
 * Clips that hold the original speech: video clips (their embedded sound) and
 * audio clips cut from the same file or linked to a video clip. Music and other
 * audio stay.
 */
function originalSpeechClipIds(clips: TimelineClip[], speechAssetId?: string): Set<string> {
  const videoAssets = new Set<string>();
  const videoLinks = new Set<string>();
  for (const c of clips) {
    if (c.type !== 'video') continue;
    videoAssets.add(c.assetId);
    if (c.linkGroupId) videoLinks.add(c.linkGroupId);
  }
  const ids = new Set<string>();
  for (const c of clips) {
    if (isDubClip(c) || !carriesAudio(c)) continue;
    if (
      c.type === 'video' ||
      c.assetId === speechAssetId ||
      videoAssets.has(c.assetId) ||
      (c.linkGroupId !== undefined && videoLinks.has(c.linkGroupId))
    ) {
      ids.add(c.id);
    }
  }
  return ids;
}

/**
 * The project the export should mix:
 * - timeline: exactly what is on the timeline
 * - original: dub clips left out and ducked or muted clips back at their earlier level
 * - dub: dub clips plus music and effects; the original speech is silent
 */
export function applyExportAudioVersion(project: ProjectState, version: ExportAudioVersion): ProjectState {
  if (version === 'timeline' || !hasDubClips(project.clips)) return project;
  if (version === 'original') {
    return { ...project, clips: restorePreDubAudio(project.clips.filter((c) => !isDubClip(c))) };
  }
  const speech = originalSpeechClipIds(project.clips);
  return {
    ...project,
    clips: project.clips.map((c) => (speech.has(c.id) ? { ...c, audioMuted: true, volume: 0 } : c)),
  };
}

/** Adds a suffix so the two versions don't overwrite each other on disk. */
export function exportAudioVersionSuffix(version: ExportAudioVersion): string {
  if (version === 'original') return '_orijinal';
  if (version === 'dub') return '_dublaj';
  return '';
}
