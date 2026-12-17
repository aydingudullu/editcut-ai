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
