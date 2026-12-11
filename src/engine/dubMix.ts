// Non-destructive dub mixing. When a dub lands on the timeline the original
// audio is ducked or muted, but its earlier volume is kept on the clip, so the
// export can render the original version, the dub version or the timeline as
// it stands, without the user undoing anything.
import type { ProjectState, TimelineClip } from '../types/studio';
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
 * Ducks or mutes every non-dub clip that carries sound, remembering the earlier
 * volume and mute state the first time, so a second dub doesn't lose them.
 */
export function applyOriginalAudioHandling(
  clips: TimelineClip[],
  handling: OriginalAudioHandling | undefined
): TimelineClip[] {
  if (!handling || handling === 'keep') return clips;
  return clips.map((c) => {
    if (!carriesAudio(c) || isDubClip(c)) return c;
    const remembered: Partial<TimelineClip> =
      c.preDubVolume === undefined && c.preDubMuted === undefined
        ? { preDubVolume: c.volume, preDubMuted: Boolean(c.audioMuted) }
        : {};
    if (handling === 'mute') return { ...c, ...remembered, audioMuted: true, volume: 0 };
    return { ...c, ...remembered, volume: Math.min(c.volume, 0.15) };
  });
}

/**
 * Clips that hold the original speech: video clips (their embedded sound) and
 * audio clips cut from the same file or linked to a video clip. Music and other
 * audio stay.
 */
function originalSpeechClipIds(clips: TimelineClip[]): Set<string> {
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
