// Decisions behind the audio panel's one-click tools: which clips are music,
// how a clip fades, detaching sound, cutting on beats and balancing levels.
import type { ProjectState, TimelineClip } from '../types/studio';
import { isDubClip } from './dubMix';

const r3 = (n: number) => Number(n.toFixed(3));
const newId = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

/** Volume multiplier of a clip's audio fades at `local` seconds into the clip. */
export function clipFadeGain(
  clip: Pick<TimelineClip, 'duration' | 'audioFadeIn' | 'audioFadeOut' | 'audioFadeInFrom' | 'audioFadeOutTo'>,
  local: number
): number {
  let gain = 1;
  if (clip.audioFadeIn > 0 && local < clip.audioFadeIn) {
    const from = clip.audioFadeInFrom ?? 0;
    gain *= from + (1 - from) * Math.max(0, local / clip.audioFadeIn);
  }
  const remaining = clip.duration - local;
  if (clip.audioFadeOut > 0 && remaining < clip.audioFadeOut) {
    const to = clip.audioFadeOutTo ?? 0;
    gain *= to + (1 - to) * Math.max(0, remaining / clip.audioFadeOut);
  }
  return gain;
}

/** Microphone takes and generated voices, by the id they are created with. */
function isVoiceAsset(assetId: string): boolean {
  return assetId.startsWith('asset_mic_') || assetId.startsWith('asset_tts_');
}

function isVoiceRecording(clip: TimelineClip): boolean {
  return isDubClip(clip) || isVoiceAsset(clip.assetId);
}

/**
 * Audio clips that are background music: not a video's own sound, not a voice
 * recording, not the effects track. Sound on the dialogue track (A1) only
 * counts when nothing else does and something else on the timeline can speak.
 */
export function findMusicClips(clips: TimelineClip[]): TimelineClip[] {
  const videoAssets = new Set(clips.filter((c) => c.type === 'video').map((c) => c.assetId));
  const candidates = clips.filter(
    (c) =>
      c.type === 'audio' &&
      c.trackId !== 'A3' &&
      !c.linkGroupId &&
      !videoAssets.has(c.assetId) &&
      !isVoiceRecording(c)
  );
  const offDialogue = candidates.filter((c) => c.trackId !== 'A1');
  if (offDialogue.length > 0) return offDialogue;
  const ids = new Set(candidates.map((c) => c.id));
  const hasSpeaker = clips.some((c) => (c.type === 'video' || c.type === 'audio') && c.trackId !== 'A3' && !ids.has(c.id));
  return hasSpeaker ? candidates : [];
}

/**
 * Where a file added from the media list goes: after what is on its own track.
 * Audio added to a project that has a picture is background music, so it goes
 * under the picture on the music track. Voice recordings, and audio in a
 * project without a picture, stay on the dialogue track.
 */
export function placeAddedMedia(
  project: Pick<ProjectState, 'tracks' | 'clips'>,
  media: { id: string; type: 'video' | 'audio' | 'image' }
): { trackId: string; startTime: number } {
  let trackId = media.type === 'audio' ? 'A1' : 'V1';
  const hasPicture = project.clips.some((c) => c.type === 'video' || c.type === 'image');
  if (media.type === 'audio' && hasPicture && !isVoiceAsset(media.id)) {
    const free = project.tracks.filter((t) => t.type === 'audio' && !t.locked && t.id !== 'A1' && t.id !== 'A3');
    trackId = (free.find((t) => t.id === 'A2') ?? free[0])?.id ?? trackId;
  }
  const startTime = project.clips
    .filter((c) => c.trackId === trackId)
    .reduce((end, c) => Math.max(end, c.startTime + c.duration), 0);
  return { trackId, startTime };
}

export type DetachOutcome = 'detached' | 'unlinked' | 'already_separate' | 'no_video';

/**
 * Gives a video's sound its own clip. Most videos already come with a linked
 * audio clip; those are only unlinked, so the sound is never there twice.
 */
export function detachClipAudio(
  project: ProjectState,
  clipId: string | null | undefined
): { project: ProjectState; outcome: DetachOutcome } {
  const picked = project.clips.find((c) => c.id === clipId);
  const target =
    picked?.type === 'audio' && picked.linkGroupId
      ? project.clips.find((c) => c.type === 'video' && c.linkGroupId === picked.linkGroupId)
      : picked;
  if (!target || target.type !== 'video') return { project, outcome: 'no_video' };

  const linkedAudio = target.linkGroupId
    ? project.clips.some((c) => c.type === 'audio' && c.linkGroupId === target.linkGroupId)
    : false;
  if (linkedAudio) {
    return {
      outcome: 'unlinked',
      project: {
        ...project,
        clips: project.clips.map((c) =>
          c.linkGroupId !== target.linkGroupId
            ? c
            : { ...c, linkGroupId: undefined, ...(c.type === 'video' ? { audioMuted: true } : {}) }
        ),
      },
    };
  }

  const end = target.startTime + target.duration;
  const separate = project.clips.some(
    (c) =>
      c.type === 'audio' &&
      c.assetId === target.assetId &&
      c.startTime < end - 0.05 &&
      c.startTime + c.duration > target.startTime + 0.05
  );
  if (separate && target.audioMuted) return { project, outcome: 'already_separate' };

  const audioTrack =
    project.tracks.find((tr) => tr.type === 'audio' && tr.id === 'A2') ??
    project.tracks.find((tr) => tr.type === 'audio');
  return {
    outcome: 'detached',
    project: {
      ...project,
      clips: [
        ...project.clips.map((c) => (c.id === target.id ? { ...c, audioMuted: true } : c)),
        {
          ...target,
          id: newId('clip_aud'),
          trackId: audioTrack?.id ?? 'A1',
          linkGroupId: undefined,
          name: `${target.name} (Audio)`,
          type: 'audio',
          audioMuted: false,
          volume: target.volume || 1,
        },
      ],
    },
  };
}

/**
 * Splits a clip, and the clips linked to it, at a timeline time. The cut itself
 * is seamless: no transition or fade is left at it. Returns null when the time
 * is too close to an edge.
 */
export function splitClipAt(
  clips: TimelineClip[],
  clipId: string,
  timeSec: number,
  minEdgeSec = 0.12
): { clips: TimelineClip[]; rightId: string } | null {
  const inside = (c: TimelineClip, edge: number) =>
    timeSec > c.startTime + edge && timeSec < c.startTime + c.duration - edge;
  const target = clips.find((c) => c.id === clipId);
  if (!target || !inside(target, minEdgeSec)) return null;

  const rightLinkGroupId = target.linkGroupId ? newId('lnk') : undefined;
  let rightId = '';
  const out: TimelineClip[] = [];
  for (const c of clips) {
    const linked = Boolean(target.linkGroupId) && c.linkGroupId === target.linkGroupId;
    if (c.id !== target.id && !(linked && inside(c, 0.12))) {
      out.push(c);
      continue;
    }
    const rel = timeSec - c.startTime;
    const right: TimelineClip = {
      ...c,
      id: newId('clip'),
      linkGroupId: rightLinkGroupId,
      startTime: r3(timeSec),
      duration: r3(c.duration - rel),
      sourceOffset: r3(c.sourceOffset + rel * c.speed),
      transitionIn: 'none',
      fadeIn: 0,
      audioFadeIn: 0,
      audioFadeInFrom: undefined,
    };
    if (c.id === target.id) rightId = right.id;
    out.push(
      { ...c, duration: r3(rel), transitionOut: 'none', fadeOut: 0, audioFadeOut: 0, audioFadeOutTo: undefined },
      right
    );
  }
  return { clips: out, rightId };
}

export interface BeatSource {
  assetId: string;
  /** The pieces of that file whose beats count. */
  clips: TimelineClip[];
  /** True when no music was found and a video's own sound is used. */
  isVideoSound: boolean;
}

/** What "Cut to Beat" listens to: the selected audio clip, else the music, else a video's own sound. */
export function pickBeatSource(
  clips: TimelineClip[],
  selectedClipId: string | null | undefined,
  hasFile: (assetId: string) => boolean
): BeatSource | null {
  const usable = clips.filter((c) => (c.type === 'audio' || c.type === 'video') && hasFile(c.assetId));
  const music = findMusicClips(clips).filter((c) => hasFile(c.assetId));
  const videoAssets = new Set(clips.filter((c) => c.type === 'video').map((c) => c.assetId));
  const selected = usable.find((c) => c.id === selectedClipId && c.type === 'audio');
  const longest = (list: TimelineClip[]) => [...list].sort((a, b) => b.duration - a.duration)[0];
  const chosen = selected ?? longest(music) ?? longest(usable.filter((c) => c.trackId !== 'A3'));
  if (!chosen) return null;
  return {
    assetId: chosen.assetId,
    clips: usable.filter(
      (c) => c.assetId === chosen.assetId && c.type === chosen.type && c.trackId === chosen.trackId
    ),
    isVideoSound: videoAssets.has(chosen.assetId),
  };
}

/** Where beats of a file fall on the timeline, given the pieces of it that play. */
export function beatsOnTimeline(sourceBeats: number[], pieces: TimelineClip[]): number[] {
  const times: number[] = [];
  for (const c of pieces) {
    const speed = c.speed || 1;
    for (const b of sourceBeats) {
      const along = (b - c.sourceOffset) / speed;
      if (along < 0 || along > c.duration) continue;
      times.push(Number((c.startTime + (c.reversed ? c.duration - along : along)).toFixed(2)));
    }
  }
  return [...new Set(times)].sort((a, b) => a - b);
}

/** Cuts V1, and the sound linked to it, on beats at least `minGapSec` apart. */
export function cutV1OnBeats(
  clips: TimelineClip[],
  beatTimes: number[],
  minGapSec = 0.9
): { clips: TimelineClip[]; cuts: number } {
  let next = clips;
  let cuts = 0;
  let last = Number.NEGATIVE_INFINITY;
  for (const t of beatTimes) {
    if (t - last < minGapSec) continue;
    last = t;
    const under = next.find((c) => c.trackId === 'V1' && t > c.startTime && t < c.startTime + c.duration);
    const split = under ? splitClipAt(next, under.id, t, 0.25) : null;
    if (!split) continue;
    next = split.clips;
    cuts++;
  }
  return { clips: next, cuts };
}

/**
 * Loudness of the given parts of a recording in LUFS (ITU-R BS.1770: K
 * weighting, 400 ms blocks, pauses gated out). Null when they are silent.
 */
export function measureLufs(
  channels: Float32Array[],
  sampleRate: number,
  ranges: Array<{ start: number; end: number }>
): number | null {
  const shelf = kWeightShelf(sampleRate);
  const highPass = kWeightHighPass(sampleRate);
  const step = Math.round(sampleRate * 0.1);
  const powers: number[] = [];

  for (const range of ranges) {
    const from = Math.max(0, Math.floor(range.start * sampleRate));
    const to = Math.min(channels[0]?.length ?? 0, Math.floor(range.end * sampleRate));
    const steps = Math.floor((to - from) / step);
    if (steps < 1) continue;
    const stepPower = new Float64Array(steps);
    for (const ch of channels.slice(0, 2)) {
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
      for (let s = 0; s < steps; s++) {
        let sum = 0;
        const base = from + s * step;
        for (let i = base; i < base + step; i++) {
          const x = ch[i];
          const y = shelf.b0 * x + shelf.b1 * x1 + shelf.b2 * x2 - shelf.a1 * y1 - shelf.a2 * y2;
          const z = y - 2 * y1 + y2 - highPass.a1 * z1 - highPass.a2 * z2;
          x2 = x1;
          x1 = x;
          y2 = y1;
          y1 = y;
          z2 = z1;
          z1 = z;
          sum += z * z;
        }
        stepPower[s] += sum / step;
      }
    }
    // A mono file plays from both speakers.
    const scale = channels.length === 1 ? 2 : 1;
    const span = Math.min(4, steps);
    for (let s = 0; s + span <= steps; s++) {
      let p = 0;
      for (let k = 0; k < span; k++) p += stepPower[s + k];
      powers.push((p / span) * scale);
    }
  }

  const lufs = (p: number) => -0.691 + 10 * Math.log10(p);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const audible = powers.filter((p) => p > 0 && lufs(p) > -70);
  if (audible.length === 0) return null;
  const gate = lufs(mean(audible)) - 10;
  return lufs(mean(audible.filter((p) => lufs(p) > gate)));
}

function kWeightShelf(sampleRate: number) {
  const k = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  const q = 0.7071752369554196;
  const vh = Math.pow(10, 3.999843853973347 / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0 = 1 + k / q + k * k;
  return {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
}

function kWeightHighPass(sampleRate: number) {
  const k = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  const q = 0.5003270373238773;
  const a0 = 1 + k / q + k * k;
  return { a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
}

/** How far below the speech background music sits after balancing. */
export const MUSIC_BELOW_SPEECH_DB = 13;

export interface BalanceGroup {
  assetId: string;
  role: 'speech' | 'music';
  clipIds: string[];
  /** Parts of the file that are used, in seconds. */
  ranges: Array<{ start: number; end: number }>;
}

/** The files to measure for auto balance. Effects, muted clips and sound a dub turned down are left alone. */
export function balanceGroups(clips: TimelineClip[]): BalanceGroup[] {
  const musicIds = new Set(findMusicClips(clips).map((c) => c.id));
  const groups = new Map<string, BalanceGroup>();
  for (const c of clips) {
    if (c.type !== 'audio' && c.type !== 'video') continue;
    if (c.trackId === 'A3' || c.audioMuted || c.volume <= 0 || c.preDubVolume !== undefined) continue;
    const role = musicIds.has(c.id) ? 'music' : 'speech';
    const key = `${role}|${c.assetId}`;
    const group = groups.get(key) ?? { assetId: c.assetId, role, clipIds: [], ranges: [] };
    group.clipIds.push(c.id);
    group.ranges.push({ start: c.sourceOffset, end: c.sourceOffset + c.duration * (c.speed || 1) });
    groups.set(key, group);
  }
  for (const g of groups.values()) {
    g.ranges.sort((a, b) => a.start - b.start);
    const merged: BalanceGroup['ranges'] = [];
    for (const r of g.ranges) {
      const last = merged[merged.length - 1];
      if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
      else merged.push({ ...r });
    }
    g.ranges = merged;
  }
  return [...groups.values()];
}

/** Sets the levels from the measured loudness. Music keeps its ducking. */
export function applyBalance(
  clips: TimelineClip[],
  measured: Array<BalanceGroup & { lufs: number }>,
  targetLufs: number
): TimelineClip[] {
  const hasSpeech = measured.some((g) => g.role === 'speech');
  const levels = new Map<string, number>();
  for (const g of measured) {
    const target = g.role === 'music' && hasSpeech ? targetLufs - MUSIC_BELOW_SPEECH_DB : targetLufs;
    const level = Math.max(0.05, Math.min(2, Number(Math.pow(10, (target - g.lufs) / 20).toFixed(2))));
    for (const id of g.clipIds) levels.set(id, level);
  }
  return clips.map((c) => {
    const level = levels.get(c.id);
    if (level === undefined) return c;
    if (c.preDuckVolume !== undefined && c.preDuckVolume > 0) {
      return { ...c, volume: r3(level * (c.volume / c.preDuckVolume)), preDuckVolume: level };
    }
    return { ...c, volume: level };
  });
}
