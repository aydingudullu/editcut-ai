// Shared rules for driving <video> elements across cut timelines, used by the
// preview player and the MP4 export. A silence cut turns one clip into many
// short pieces that all play from the same <video> element, so every seam is a
// jump in source time that has to be seeked, and waited for, explicitly.
import type { TimelineClip } from '../types/studio';

/** True when a clip plays at timeline time t. The end is exclusive so that two
 *  pieces that touch never both claim the seam frame. */
export function clipCoversTime(clip: Pick<TimelineClip, 'startTime' | 'duration'>, t: number): boolean {
  return t >= clip.startTime && t < clip.startTime + clip.duration;
}

/**
 * The one video clip per asset that should drive that asset's <video> element
 * at time t. When pieces overlap by rounding, the later-starting one wins.
 */
export function videoClipsByAssetAt(clips: TimelineClip[], t: number): Map<string, TimelineClip> {
  const out = new Map<string, TimelineClip>();
  for (const c of clips) {
    if (c.type !== 'video' || !clipCoversTime(c, t)) continue;
    const prev = out.get(c.assetId);
    if (!prev || c.startTime >= prev.startTime) out.set(c.assetId, c);
  }
  return out;
}

/** True when the element has a decoded frame for its current position. */
export function videoFrameReady(el: HTMLVideoElement): boolean {
  return !el.seeking && el.readyState >= 2;
}

/** Longest the export waits for one seek before drawing anyway. */
export const EXPORT_SEEK_TIMEOUT_MS = 2500;

/**
 * Seeks the element and resolves once the frame at that position is decoded.
 * Each call listens for its own seek only, so a late 'seeked' from an earlier,
 * abandoned seek cannot release it early (that drew stale frames at cuts).
 * Resolves false on timeout.
 */
export function seekVideoAndWait(
  el: HTMLVideoElement,
  target: number,
  timeoutMs = EXPORT_SEEK_TIMEOUT_MS
): Promise<boolean> {
  const maxT = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : target;
  const t = Math.max(0, Math.min(maxT, target));
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.removeEventListener('seeked', onEvent);
      el.removeEventListener('loadeddata', onEvent);
      el.removeEventListener('canplay', onEvent);
      resolve(ok);
    };
    const onEvent = () => {
      if (videoFrameReady(el)) finish(true);
    };
    const timer = setTimeout(() => finish(videoFrameReady(el)), timeoutMs);
    el.addEventListener('seeked', onEvent);
    el.addEventListener('loadeddata', onEvent);
    el.addEventListener('canplay', onEvent);
    el.currentTime = t;
  });
}

/**
 * During playback: whether the element must be re-seeked now. Switching to
 * another piece of the same asset (a cut seam) always re-seeks unless the
 * element is already there; within one piece a larger drift is tolerated so
 * that normal decoder jitter does not cause re-seek stutter.
 */
export function needsPlaybackSeek(params: {
  currentSrc: number;
  targetSrc: number;
  clipChanged: boolean;
  paused: boolean;
  seeking: boolean;
}): boolean {
  if (params.seeking) return false;
  const drift = Math.abs(params.currentSrc - params.targetSrc);
  if (params.clipChanged) return drift > 0.04;
  return drift > (params.paused ? 0.12 : 0.65);
}

export interface VideoSyncCorrection {
  shouldSeek: boolean;
  /** Playback rate to apply to the <video> element (equals baseRate when locked or unmuted). */
  playbackRate: number;
}

/**
 * Continuous lip-sync controller for <video> elements locked to an external audio clock
 * (Web Audio or a separate A1 <audio> track).
 * - Within ±28ms (< 1 frame at 30fps): locks at exact baseRate with zero jitter.
 * - Between 28ms and hard-seek threshold (when muted / audio-locked): smoothly steers
 *   video playbackRate within [0.85x, 1.28x] of baseRate so lips catch up silently with
 *   zero seek stutter or black flashes.
 * - Beyond threshold (or >40ms on a cut seam): triggers a single crisp seek.
 * - `recentSeek` raises the hard-seek threshold temporarily so a slow MP4 keyframe seek
 *   never enters a re-seek loop and instead glides smoothly into sync.
 */
export function computeVideoSyncCorrection(params: {
  currentSrc: number;
  targetSrc: number;
  baseRate: number;
  clipChanged: boolean;
  paused: boolean;
  seeking: boolean;
  audioLocked: boolean;
  recentSeek?: boolean;
}): VideoSyncCorrection {
  const {
    currentSrc,
    targetSrc,
    baseRate,
    clipChanged,
    paused,
    seeking,
    audioLocked,
    recentSeek = false,
  } = params;
  if (seeking) {
    return { shouldSeek: false, playbackRate: baseRate };
  }
  const error = targetSrc - currentSrc; // >0: video lags audio; <0: video leads audio
  const absErr = Math.abs(error);

  if (clipChanged) {
    return { shouldSeek: absErr > 0.04, playbackRate: baseRate };
  }
  if (paused) {
    return { shouldSeek: absErr > 0.12, playbackRate: baseRate };
  }

  // When the <video>'s own audio is playing, never bend playbackRate (would alter pitch/tempo).
  if (!audioLocked) {
    return { shouldSeek: absErr > 0.65, playbackRate: baseRate };
  }

  const hardSeekThreshold = recentSeek ? 0.65 : 0.32;
  if (absErr > hardSeekThreshold) {
    return { shouldSeek: true, playbackRate: baseRate };
  }
  if (absErr <= 0.028) {
    return { shouldSeek: false, playbackRate: baseRate };
  }
  const multiplier = Math.max(0.85, Math.min(1.28, 1 + error * 1.8));
  const steeredRate = Math.max(0.25, Math.min(4, baseRate * multiplier));
  return { shouldSeek: false, playbackRate: steeredRate };
}

/**
 * The playhead may follow the video element's clock, but never backwards: a
 * decoder clock that lags a frame behind made the playhead (and everything
 * drawn from it: captions, reframing, zoom) step back and forth.
 */
export function followVideoClock(previous: number, wallClockNext: number, videoPos: number): number {
  if (Math.abs(videoPos - wallClockNext) >= 0.65) return wallClockNext;
  return Math.max(previous, videoPos);
}

/**
 * Phase-locked playback clock for 60Hz+ preview loops playing 24/30fps video.
 * Instead of freezing on every rAF tick where `video.currentTime` has not yet
 * stepped (which causes freeze-jump stutter on captions, reframing and zoom),
 * this advances smoothly by the wall clock while gently pulling toward the
 * decoder clock and holding back if the video genuinely stalls.
 */
export function smoothVideoClock(previous: number, wallClockNext: number, videoPos: number): number {
  const drift = videoPos - wallClockNext;
  if (Math.abs(drift) >= 0.65) return wallClockNext;
  // Normal 24/30fps decoder step quantization (±60ms): advance smoothly at 60Hz+ with gentle phase pull
  if (Math.abs(drift) <= 0.06) {
    return Math.max(previous, wallClockNext + drift * 0.18);
  }
  // Video genuinely lagging/buffering (>140ms behind wall clock): cap lead so playhead waits for decoder
  if (drift < -0.14) {
    return Math.max(previous, videoPos + 0.04);
  }
  return Math.max(previous, wallClockNext + drift * 0.45);
}

/**
 * Lookahead planner for ping-pong double-buffered playback across jump cuts.
 * When `activeClip` is within `lookaheadSec` of its end and the next clip of the
 * same asset/type jumps in source time (a real cut seam, not a continuous split),
 * returns that upcoming clip so a standby decoder can pre-seek silently ahead of time.
 */
export function findUpcomingJumpCutClip(
  clips: TimelineClip[],
  activeClip: TimelineClip,
  tNow: number,
  lookaheadSec = Infinity
): TimelineClip | null {
  if (activeClip.reversed || activeClip.frozenAt != null) return null;
  const curEnd = activeClip.startTime + activeClip.duration;
  const remaining = curEnd - tNow;
  if (remaining < -0.02 || remaining > lookaheadSec) return null;

  let best: TimelineClip | null = null;
  for (const c of clips) {
    if (c.id === activeClip.id) continue;
    if (c.assetId !== activeClip.assetId || c.type !== activeClip.type) continue;
    if (c.reversed || c.frozenAt != null) continue;
    if (c.startTime < curEnd - 0.05 || c.startTime > curEnd + 0.35) continue;
    if (!best || c.startTime < best.startTime) best = c;
  }
  if (!best) return null;

  const expectedContinuousSrc = activeClip.sourceOffset + activeClip.duration * (activeClip.speed || 1);
  if (Math.abs(best.sourceOffset - expectedContinuousSrc) <= 0.08) return null;
  return best;
}

/**
 * True when a pre-buffered standby HTMLVideoElement or HTMLAudioElement is warm
 * and aligned to the target clip at a jump-cut seam so we can swap without seeking.
 */
export function canSwapStandbyMedia(params: {
  standbyClipId: string | null;
  targetClipId: string;
  standbySrcTime: number;
  targetSrc: number;
  seeking: boolean;
  readyState: number;
}): boolean {
  if (!params.standbyClipId || params.standbyClipId !== params.targetClipId) return false;
  if (params.seeking || params.readyState < 2) return false;
  return Math.abs(params.standbySrcTime - params.targetSrc) <= 0.35;
}

/**
 * Source time of the <audio> element that a muted video follows, or null when it
 * cannot be followed. The video is synced before the audio, so on the first tick
 * of a cut the audio element is still at the previous clip; following it then
 * rejected the ready standby video and forced a cold seek at every cut.
 */
export function linkedAudioPosition(
  el: Pick<HTMLAudioElement, 'paused' | 'seeking' | 'readyState' | 'currentTime'> | undefined,
  elementClipId: string | undefined,
  clipId: string
): number | null {
  if (!el || elementClipId !== clipId) return null;
  if (el.paused || el.seeking || el.readyState < 2) return null;
  return el.currentTime;
}

/**
 * Decides how to handle a standby decoder at a jump-cut seam:
 * - 'ready': standby is already decoded at the seam -> instant zero-seek swap.
 * - 'in_flight': standby is ALREADY seeking toward this exact clip -> swap to it
 *   so we keep its in-progress decode work instead of starting a cold seek from 0%.
 * - 'none': standby isn't targeted at this clip -> fall back to seeking active element.
 */
export function shouldSwapStandbyOnSeam(params: {
  standbyClipId: string | null;
  targetClipId: string;
  standbySrcTime: number;
  targetSrc: number;
  seeking: boolean;
  readyState: number;
}): 'ready' | 'in_flight' | 'none' {
  if (!params.standbyClipId || params.standbyClipId !== params.targetClipId) return 'none';
  if (!params.seeking && params.readyState >= 2 && Math.abs(params.standbySrcTime - params.targetSrc) <= 0.35) {
    return 'ready';
  }
  if (params.seeking) return 'in_flight';
  return 'none';
}

/**
 * Click-free audio gain envelope around media seeks and cut-seam swaps.
 * Mutes while the decoder is actively seeking (preventing AAC/MP4 buffer-flush
 * crackle and metallic priming artifacts) and ramps smoothly back in over `rampMs`.
 */
export function computeSeamAudioGain(params: {
  seeking: boolean;
  nowMs: number;
  settleStartMs: number | null;
  rampMs?: number;
}): number {
  if (params.seeking) return 0;
  if (params.settleStartMs == null) return 1;
  const rampMs = params.rampMs ?? 35;
  if (rampMs <= 0) return 1;
  const elapsed = params.nowMs - params.settleStartMs;
  if (elapsed <= 0) return 0;
  if (elapsed >= rampMs) return 1;
  // Smooth half-cosine ramp eliminates hard step clicks
  const p = elapsed / rampMs;
  return 0.5 - 0.5 * Math.cos(Math.PI * p);
}

export interface WebmVideoSyncAction {
  mode: 'play' | 'pause';
  shouldSeek: boolean;
  playbackRate: number;
}

/**
 * Per-frame sync decision for driving muted <video> elements during real-time
 * WebM MediaRecorder export locked to the mixed Web Audio clock.
 */
export function computeWebmVideoSyncAction(params: {
  currentSrc: number;
  targetSrc: number;
  speed: number;
  frozen: boolean;
  reversed: boolean;
  clipChanged: boolean;
  paused: boolean;
  seeking: boolean;
}): WebmVideoSyncAction {
  const {
    currentSrc,
    targetSrc,
    speed,
    frozen,
    reversed,
    clipChanged,
    paused,
    seeking,
  } = params;
  const safeSpeed = Math.max(0.25, Math.min(4, Number.isFinite(speed) && speed > 0 ? speed : 1));
  if (frozen || reversed) {
    return {
      mode: 'pause',
      shouldSeek: !seeking && Math.abs(currentSrc - targetSrc) > 0.04,
      playbackRate: safeSpeed,
    };
  }
  const corr = computeVideoSyncCorrection({
    currentSrc,
    targetSrc,
    baseRate: safeSpeed,
    clipChanged,
    paused,
    seeking,
    audioLocked: true,
  });
  return {
    mode: 'play',
    shouldSeek: corr.shouldSeek,
    playbackRate: corr.playbackRate,
  };
}
