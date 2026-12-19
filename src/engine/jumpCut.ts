// Jump cut: remove the silent gaps between spoken words and close them up on
// the timeline. Pure functions so the slicing can be tested without the app.
import type { CaptionWord, ProjectState, TimelineClip, TimelineMarker } from '../types/studio';
import type { EnergyEnvelope } from './speechEnergy';
import { isDubClip } from './dubMix';

export interface KeepRange {
  start: number;
  end: number;
}

export interface JumpCutOptions {
  /** Seconds of air kept before and after each word (sets both sides). */
  pad?: number;
  /** Seconds kept before each word. */
  padBefore?: number;
  /** Seconds kept after each word. Speech-to-text word ends are often early,
   *  and the end of a word (its last consonant, the voice dying away) is
   *  what a cut most easily clips, so this side gets more. */
  padAfter?: number;
  /** Silences shorter than this (after padding) stay in. */
  minGap?: number;
  /** Loudness of the timeline audio. When given, cut points move to where the
   *  voice really starts and stops, and stretches the transcript missed but
   *  that are clearly voiced are kept. */
  energy?: EnergyEnvelope | null;
  /**
   * Speech-aware punctuation mode (inspired by ffmpeg-skill silence.py):
   * preserves slightly fuller tail air after sentence-ending punctuation (. ? ! …)
   * while keeping tight cadence on mid-sentence breaths, and automatically rescues
   * cut edges whose +/-50ms RMS level sits within 10 dB of speech threshold.
   */
  speechAware?: boolean;
  /** Extra tail padding after sentence-ending words when speechAware is true (default 0.08s). */
  sentenceTailBonus?: number;
}

export interface CutEdgeWarning {
  sourceTime: number;
  edge: 'in' | 'out';
  rmsDbfs: number;
  thresholdDbfs: number;
  rescued: boolean;
}

export const JUMP_CUT_DEFAULTS = { padBefore: 0.12, padAfter: 0.22, minGap: 0.3 } as const;

/** Extra air around words whose timing was guessed rather than heard. */
const GUESSED_TIMING_PAD = 0.1;

/** Seconds of audio fade put on each new seam so the cut does not click. */
const SEAM_AUDIO_FADE = 0.03;
/** Pieces shorter than this are dropped. */
const MIN_PIECE = 0.08;
/** Half-window around each cut edge inspected for hot breath / consonant clipping. */
const CUT_AUDIT_HALF_WINDOW_SEC = 0.05;
/** Edges within this margin below speech threshold risk clipping a breath or consonant tail. */
const CUT_SOUND_MARGIN_DB = 10.0;

const SENTENCE_END_WORD_RE = /[.!?…]["'”’)\]]*$/;

export function isSentenceEndingWord(text: string): boolean {
  return SENTENCE_END_WORD_RE.test(text.trim());
}

/** Speech ranges from word timings: padded, then merged across short gaps. */
export function buildSpeechKeepRanges(words: CaptionWord[], opts: JumpCutOptions = {}): KeepRange[] {
  const padBefore = opts.padBefore ?? opts.pad ?? JUMP_CUT_DEFAULTS.padBefore;
  const padAfter = opts.padAfter ?? opts.pad ?? JUMP_CUT_DEFAULTS.padAfter;
  const minGap = opts.minGap ?? JUMP_CUT_DEFAULTS.minGap;
  const speechAware = Boolean(opts.speechAware);
  const sentenceTailBonus = opts.sentenceTailBonus ?? 0.08;
  const sorted = words
    .filter((w) => !w.cut && Number.isFinite(w.startTime) && Number.isFinite(w.endTime) && w.endTime > w.startTime)
    .sort((a, b) => a.startTime - b.startTime);
  const ranges: KeepRange[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i];
    const prev = i > 0 ? sorted[i - 1] : null;
    const guessed = w.timing === 'estimated' || w.timing === 'interpolated' ? GUESSED_TIMING_PAD : 0;
    const sentenceEnd = speechAware && isSentenceEndingWord(w.text);
    const s = Math.max(0, w.startTime - padBefore - guessed);
    const e = w.endTime + padAfter + guessed + (sentenceEnd ? sentenceTailBonus : 0);
    const last = ranges[ranges.length - 1];
    // Inside a sentence, require a slightly longer gap before cutting so natural clause pauses survive.
    const effectiveMinGap =
      speechAware && prev && !isSentenceEndingWord(prev.text) ? minGap + 0.12 : minGap;
    if (!last || s - last.end > effectiveMinGap) {
      ranges.push({ start: s, end: e });
    } else {
      last.end = Math.max(last.end, e);
    }
  }
  const refined = opts.energy ? refineKeepRangesWithEnergy(ranges, opts.energy, minGap) : ranges;
  if (speechAware && opts.energy) {
    return rescueRiskyJumpCuts(refined, opts.energy, minGap).ranges;
  }
  return refined;
}

/**
 * Audit every jump-cut seam against +/-50ms audio RMS energy (adapted from ffmpeg-skill silence.py).
 * Flags cut points sitting within 10 dB of the speech threshold (risk of clipping a breath or consonant).
 */
export function auditJumpCutRisk(
  ranges: KeepRange[],
  env: EnergyEnvelope | null | undefined
): CutEdgeWarning[] {
  if (!env || env.db.length === 0 || ranges.length === 0) return [];
  const sortedDb = Array.from(env.db).sort((a, b) => a - b);
  const noise = sortedDb[Math.floor(sortedDb.length * 0.15)] ?? -60;
  const speech = sortedDb[Math.floor(sortedDb.length * 0.65)] ?? -18;
  if (speech - noise < MIN_CONTRAST_DB) return [];
  const threshold = noise + (speech - noise) * 0.3;

  const measureEdgeDb = (t: number): number => {
    const f0 = Math.max(0, Math.floor((t - CUT_AUDIT_HALF_WINDOW_SEC - env.start) / env.hop));
    const f1 = Math.min(
      env.db.length - 1,
      Math.ceil((t + CUT_AUDIT_HALF_WINDOW_SEC - env.start) / env.hop)
    );
    let peak = -96;
    for (let f = f0; f <= f1; f++) {
      if (env.db[f] > peak) peak = env.db[f];
    }
    return peak;
  };

  const warnings: CutEdgeWarning[] = [];
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    if (i > 0) {
      const rmsIn = measureEdgeDb(r.start);
      if (rmsIn > threshold - CUT_SOUND_MARGIN_DB) {
        warnings.push({
          sourceTime: Number(r.start.toFixed(3)),
          edge: 'in',
          rmsDbfs: Number(rmsIn.toFixed(1)),
          thresholdDbfs: Number(threshold.toFixed(1)),
          rescued: false,
        });
      }
    }
    if (i < ranges.length - 1) {
      const rmsOut = measureEdgeDb(r.end);
      if (rmsOut > threshold - CUT_SOUND_MARGIN_DB) {
        warnings.push({
          sourceTime: Number(r.end.toFixed(3)),
          edge: 'out',
          rmsDbfs: Number(rmsOut.toFixed(1)),
          thresholdDbfs: Number(threshold.toFixed(1)),
          rescued: false,
        });
      }
    }
  }
  return warnings;
}

/**
 * Gently expand risky jump-cut edges outward by up to 80ms into lower-energy room tone
 * so breaths and soft consonant endings are never clipped abruptly.
 */
export function rescueRiskyJumpCuts(
  ranges: KeepRange[],
  env: EnergyEnvelope,
  minGap: number = JUMP_CUT_DEFAULTS.minGap
): { ranges: KeepRange[]; warnings: CutEdgeWarning[]; rescuedCount: number } {
  const initialWarnings = auditJumpCutRisk(ranges, env);
  if (initialWarnings.length === 0) {
    return { ranges, warnings: [], rescuedCount: 0 };
  }
  const contentEnd = env.start + env.db.length * env.hop;
  const warnedTimes = new Map<string, CutEdgeWarning>();
  for (const w of initialWarnings) {
    warnedTimes.set(`${w.edge}:${w.sourceTime.toFixed(2)}`, w);
  }
  let rescuedCount = 0;
  const nudged = ranges.map((r, i) => {
    let { start, end } = r;
    const inKey = `in:${r.start.toFixed(2)}`;
    const outKey = `out:${r.end.toFixed(2)}`;
    if (i > 0 && warnedTimes.has(inKey)) {
      start = Math.max(0, start - 0.06);
      warnedTimes.get(inKey)!.rescued = true;
      rescuedCount++;
    }
    if (i < ranges.length - 1 && warnedTimes.has(outKey)) {
      end = Math.min(contentEnd, end + 0.08);
      warnedTimes.get(outKey)!.rescued = true;
      rescuedCount++;
    }
    return { start, end };
  });
  return {
    ranges: mergeRanges(nudged, minGap),
    warnings: initialWarnings,
    rescuedCount,
  };
}

function mergeRanges(ranges: KeepRange[], minGap: number): KeepRange[] {
  const out: KeepRange[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && r.start - last.end <= minGap) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return -96;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
}

/** How far a cut point may move past the transcript's word timing. */
const MAX_TAIL_EXTEND = 0.6;
const MAX_HEAD_EXTEND = 0.3;
/** Dips in the voice shorter than this do not end it. */
const MAX_DIP = 0.08;
/** Air left after the voice stops, and before it starts. */
const RELEASE_PAD = 0.06;
const ATTACK_PAD = 0.04;
/** Below this speech-to-silence contrast the audio cannot tell them apart. */
const MIN_CONTRAST_DB = 8;

/**
 * Moves each keep range's ends to where the voice really starts and stops,
 * and keeps removed stretches that are mostly voiced (words the transcript
 * missed). Without a clear difference between speech and silence (music bed,
 * noisy room) the ranges are returned unchanged.
 */
export function refineKeepRangesWithEnergy(
  ranges: KeepRange[],
  env: EnergyEnvelope,
  minGap: number = JUMP_CUT_DEFAULTS.minGap
): KeepRange[] {
  if (ranges.length === 0 || env.db.length === 0) return ranges;
  const frameOf = (t: number) => Math.floor((t - env.start) / env.hop);
  const timeOf = (f: number) => env.start + f * env.hop;
  const inside: number[] = [];
  const outside: number[] = [];
  const contentEnd = timeOf(env.db.length);
  let r = 0;
  for (let f = 0; f < env.db.length; f++) {
    const t = timeOf(f) + env.hop / 2;
    while (r < ranges.length && ranges[r].end < t) r++;
    if (r < ranges.length && t >= ranges[r].start) inside.push(env.db[f]);
    else outside.push(env.db[f]);
  }
  const speech = percentile(inside, 0.6);
  const noise = percentile(outside.length > 10 ? outside : inside, 0.15);
  if (speech - noise < MIN_CONTRAST_DB) return ranges;
  const threshold = noise + (speech - noise) * 0.3;
  const voiced = (f: number) => f >= 0 && f < env.db.length && env.db[f] >= threshold;
  const maxDip = Math.max(1, Math.round(MAX_DIP / env.hop));

  // Walks from frame f in direction dir while the voice holds, bridging short
  // dips, and returns the last voiced frame (or f - dir if none).
  const walk = (f: number, dir: 1 | -1, limit: number): number => {
    let lastVoiced = f - dir;
    let dip = 0;
    for (let g = f, steps = 0; steps < limit; g += dir, steps++) {
      if (g < 0 || g >= env.db.length) break;
      if (voiced(g)) {
        lastVoiced = g;
        dip = 0;
      } else if (++dip > maxDip) {
        break;
      }
    }
    return lastVoiced;
  };

  const refined = ranges.map((range) => {
    let { start, end } = range;
    // Tail: if the voice is still going at the padded end, follow it out.
    const endFrame = frameOf(end);
    const lastVoiced = walk(endFrame, 1, Math.round(MAX_TAIL_EXTEND / env.hop));
    if (lastVoiced >= endFrame) {
      end = Math.max(end, Math.min(contentEnd, timeOf(lastVoiced + 1) + RELEASE_PAD));
    }
    // Head: if the voice was already going at the padded start, follow it in.
    const startFrame = frameOf(start);
    const firstVoiced = walk(startFrame - 1, -1, Math.round(MAX_HEAD_EXTEND / env.hop));
    if (firstVoiced < startFrame) {
      start = Math.min(start, Math.max(0, timeOf(firstVoiced) - ATTACK_PAD));
    }
    return { start, end };
  });

  // Keep removed stretches that are mostly voice: the transcript missed words.
  const merged = mergeRanges(refined, minGap);
  const out: KeepRange[] = [merged[0]];
  for (let i = 1; i < merged.length; i++) {
    const prev = out[out.length - 1];
    const gapStart = frameOf(prev.end);
    const gapEnd = frameOf(merged[i].start);
    let v = 0;
    for (let f = gapStart; f < gapEnd; f++) if (voiced(f)) v++;
    const frames = Math.max(1, gapEnd - gapStart);
    if (v / frames >= 0.6) prev.end = Math.max(prev.end, merged[i].end);
    else out.push(merged[i]);
  }
  return out;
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

/** True for generated spoken-voice clips (mic recordings / TTS / AI voiceovers). */
function isSpokenVoiceClip(clip: TimelineClip): boolean {
  return (
    clip.assetId.startsWith('asset_mic_') ||
    clip.assetId.startsWith('asset_tts_') ||
    clip.assetId.startsWith('asset_ai_aud_') ||
    clip.name.startsWith('ClipCut_Mikrofon_')
  );
}

/**
 * Clips that get sliced: every unlocked video clip, every unlocked audio clip
 * on the primary speech track (A1), plus any unlocked audio clip that plays
 * the same source as a sliced video, is linked to one, or is a dub / voiceover
 * / mic recording. Background music (A2+), text, images and solids keep their
 * length and only move with the timeline.
 */
export function clipsToSlice(project: Pick<ProjectState, 'clips' | 'tracks'>): Set<string> {
  const lockedTracks = new Set(project.tracks.filter((t) => t.locked).map((t) => t.id));
  const videoClips = project.clips.filter((c) => c.type === 'video' && !lockedTracks.has(c.trackId));
  const videoAssets = new Set(videoClips.map((c) => c.assetId));
  const videoGroups = new Set(videoClips.map((c) => c.linkGroupId).filter((g): g is string => Boolean(g)));
  const ids = new Set(videoClips.map((c) => c.id));
  for (const c of project.clips) {
    if (c.type !== 'audio' || lockedTracks.has(c.trackId)) continue;
    if (
      c.trackId === 'A1' ||
      videoAssets.has(c.assetId) ||
      (c.linkGroupId && videoGroups.has(c.linkGroupId)) ||
      isDubClip(c) ||
      isSpokenVoiceClip(c)
    ) {
      ids.add(c.id);
    }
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
    // Round the ends, not the length, so pieces that touch share one exact
    // boundary: separately rounded lengths left 1 ms holes and overlaps at the
    // seams, which showed as black or doubled frames.
    const newStart = round3(p.m.newStart + (p.ovStart - p.m.origStart));
    const newEnd = round3(p.m.newStart + (p.ovEnd - p.m.origStart));
    return {
      ...clip,
      id: makeId(),
      startTime: newStart,
      duration: round3(newEnd - newStart),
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
    // Same precision as the clips, so captions and picture cut on the same frame.
    return { ...w, startTime: round3(start), endTime: round3(end) };
  });
}

export interface JumpCutResult {
  project: ProjectState;
  removedSeconds: number;
  keptRanges: KeepRange[];
  slicedClipCount: number;
  /** Cut edges whose +/-50ms audio level sat near speech threshold (if energy provided). */
  cutWarnings?: CutEdgeWarning[];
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
  const cutWarnings = opts.energy ? auditJumpCutRisk(ranges, opts.energy) : undefined;
  const { mapped, keptTotal } = mapRanges(ranges);

  const sliceIds = clipsToSlice(project);
  if (sliceIds.size === 0) return null;
  const nonDubSliced = project.clips.filter((c) => sliceIds.has(c.id) && !isDubClip(c));
  const sliced = nonDubSliced.length > 0 ? nonDubSliced : project.clips.filter((c) => sliceIds.has(c.id));
  if (sliced.length === 0) return null;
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
    ...(cutWarnings ? { cutWarnings } : {}),
  };
}
