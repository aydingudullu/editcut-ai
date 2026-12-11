import { keyIndexForTime, type Mp4VideoIndex } from './mp4VideoIndex';

/** Where the sequential decoder stands. */
export interface DecodeCursor {
  /** True once the decoder is configured and fed from a key frame. */
  started: boolean;
  /** Next sample (decode order) to feed. */
  nextSample: number;
  /** Presentation time of the newest frame already taken from the decoder, if any. */
  lastPts: number | null;
}

/** Forward jumps longer than this restart from a key frame instead of decoding through. */
export const FORWARD_JUMP_SEC = 3;
/** Two presentation times closer than this are the same frame. */
export const FRAME_EPS_SEC = 0.002;

/**
 * Should the decoder restart from a key frame to show the frame at `t`?
 * Yes when it has not started, when `t` is behind what it already produced,
 * and when a key frame well ahead of the current position comes before `t`
 * (cheaper to jump than to decode every frame in between).
 */
export function needsSeek(index: Mp4VideoIndex, cursor: DecodeCursor, t: number): boolean {
  if (!cursor.started) return true;
  if (cursor.lastPts != null && t < cursor.lastPts - FRAME_EPS_SEC) return true;
  const key = keyIndexForTime(index, t);
  if (key >= cursor.nextSample) {
    const from = cursor.lastPts ?? (cursor.nextSample < index.samples.length ? index.samples[cursor.nextSample].pts : 0);
    if (index.samples[key].pts - from > FORWARD_JUMP_SEC) return true;
  }
  return false;
}

/**
 * Which decoded frame answers a request for time `t`: the last frame whose
 * presentation time is at or before `t` (what a paused <video> shows), or the
 * first one after it when nothing came before.
 *
 * `held` is the newest frame at or before the last request; `next` the frame
 * just decoded. Returns 'answer-held', 'answer-next' or 'advance' (take `next`
 * as the new held frame and decode another).
 */
export function selectFrame(heldPts: number | null, nextPts: number | null, t: number): 'answer-held' | 'answer-next' | 'advance' {
  if (nextPts == null) return heldPts != null ? 'answer-held' : 'answer-next';
  if (nextPts > t + FRAME_EPS_SEC) return heldPts != null ? 'answer-held' : 'answer-next';
  return 'advance';
}

/** Output size of a frame after the track's display rotation. */
export function displaySize(index: Pick<Mp4VideoIndex, 'codedWidth' | 'codedHeight' | 'rotation'>): { width: number; height: number } {
  return index.rotation === 90 || index.rotation === 270
    ? { width: index.codedHeight, height: index.codedWidth }
    : { width: index.codedWidth, height: index.codedHeight };
}
