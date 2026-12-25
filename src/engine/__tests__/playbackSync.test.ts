import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimelineClip } from '../../types/studio';
import {
  canSwapStandbyMedia,
  clipCoversTime,
  computeSeamAudioGain,
  computeVideoSyncCorrection,
  findUpcomingJumpCutClip,
  followVideoClock,
  linkedAudioPosition,
  needsPlaybackSeek,
  seekVideoAndWait,
  shouldSwapStandbyOnSeam,
  smoothVideoClock,
  videoClipsByAssetAt,
} from '../playbackSync';
import { canUseWebAudioForClip } from '../webAudioPlayback';

function piece(id: string, startTime: number, duration: number, sourceOffset: number): TimelineClip {
  return {
    id,
    assetId: 'a',
    type: 'video',
    trackId: 'V1',
    startTime,
    duration,
    sourceOffset,
    speed: 1,
  } as TimelineClip;
}

/** Minimal stand-in for an HTMLVideoElement whose seeks finish when told to. */
class FakeVideo extends EventTarget {
  seeking = false;
  readyState = 4;
  duration = 60;
  private pos = 0;
  get currentTime() {
    return this.pos;
  }
  set currentTime(t: number) {
    this.pos = t;
    this.seeking = true;
    this.readyState = 1;
  }
  finishSeek() {
    this.seeking = false;
    this.readyState = 4;
    this.dispatchEvent(new Event('seeked'));
  }
}

describe('which clip drives a video at a cut seam', () => {
  it('treats a clip end as exclusive so touching pieces never both play', () => {
    const a = piece('a', 0, 1.5, 0);
    const b = piece('b', 1.5, 2, 4);
    expect(clipCoversTime(a, 1.5)).toBe(false);
    expect(clipCoversTime(b, 1.5)).toBe(true);
    expect(videoClipsByAssetAt([a, b], 1.5).get('a')?.id).toBe('b');
  });

  it('lets the later piece win where rounding makes two overlap', () => {
    const a = piece('a', 0, 1.501, 0);
    const b = piece('b', 1.5, 2, 4);
    expect(videoClipsByAssetAt([a, b], 1.5005).get('a')?.id).toBe('b');
  });
});

describe('preview seeks at cut seams (speech drifted behind captions)', () => {
  it('re-seeks at once when playback moves to the next piece', () => {
    // A 0.5 s silence was removed: the element is 0.5 s behind the new piece.
    expect(
      needsPlaybackSeek({ currentSrc: 2.0, targetSrc: 2.5, clipChanged: true, paused: false, seeking: false })
    ).toBe(true);
  });

  it('tolerates normal drift inside one piece', () => {
    expect(
      needsPlaybackSeek({ currentSrc: 2.0, targetSrc: 2.3, clipChanged: false, paused: false, seeking: false })
    ).toBe(false);
  });

  it('does not pile a second seek on one in flight', () => {
    expect(
      needsPlaybackSeek({ currentSrc: 2.0, targetSrc: 3, clipChanged: true, paused: false, seeking: true })
    ).toBe(false);
  });
});

describe('jump-cut ping-pong pre-buffering & click-free seam audio', () => {
  it('plans immediate lookahead pre-seek by default and respects explicit lookahead window', () => {
    const a = piece('a', 0, 4.0, 0);
    const bJump = piece('b', 4.0, 2.5, 6.2); // 2.2s silence removed -> jump cut!
    const cCont = piece('c', 6.5, 2.0, 8.7); // continuous split -> no jump!

    // Default Infinity lookahead starts pre-seeking as soon as clip begins
    expect(findUpcomingJumpCutClip([a, bJump, cCont], a, 0.1)?.id).toBe('b');
    // Explicit tight lookahead window respected
    expect(findUpcomingJumpCutClip([a, bJump, cCont], a, 1.0, 1.8)).toBeNull();
    expect(findUpcomingJumpCutClip([a, bJump, cCont], a, 2.5, 1.8)?.id).toBe('b');
    // Continuous split -> returns null (no standby needed)
    expect(findUpcomingJumpCutClip([a, bJump, cCont], bJump, 6.0)).toBeNull();
  });

  it('promotes both ready and in-flight standby decoders so decode progress is never thrown away', () => {
    expect(
      canSwapStandbyMedia({
        standbyClipId: 'b',
        targetClipId: 'b',
        standbySrcTime: 6.2,
        targetSrc: 6.22,
        seeking: false,
        readyState: 4,
      })
    ).toBe(true);
    expect(
      shouldSwapStandbyOnSeam({
        standbyClipId: 'b',
        targetClipId: 'b',
        standbySrcTime: 6.2,
        targetSrc: 6.22,
        seeking: false,
        readyState: 4,
      })
    ).toBe('ready');
    expect(
      shouldSwapStandbyOnSeam({
        standbyClipId: 'b',
        targetClipId: 'b',
        standbySrcTime: 6.2,
        targetSrc: 6.22,
        seeking: true,
        readyState: 1,
      })
    ).toBe('in_flight');
    expect(
      shouldSwapStandbyOnSeam({
        standbyClipId: 'a',
        targetClipId: 'b',
        standbySrcTime: 6.2,
        targetSrc: 6.22,
        seeking: false,
        readyState: 4,
      })
    ).toBe('none');
  });

  it('selects sample-accurate Web Audio for 1x normal clips and falls back on non-1x speed', () => {
    const normal = piece('a', 0, 2, 0);
    expect(canUseWebAudioForClip(normal, 1)).toBe(true);
    expect(canUseWebAudioForClip(normal, 1.5)).toBe(false);
    expect(canUseWebAudioForClip({ ...normal, reversed: true }, 1)).toBe(false);
  });

  it('mutes audio during active seeks and smoothly cosine-ramps back in after settling', () => {
    expect(computeSeamAudioGain({ seeking: true, nowMs: 1000, settleStartMs: null })).toBe(0);
    expect(computeSeamAudioGain({ seeking: false, nowMs: 1000, settleStartMs: 1000, rampMs: 40 })).toBe(0);
    expect(computeSeamAudioGain({ seeking: false, nowMs: 1020, settleStartMs: 1000, rampMs: 40 })).toBeCloseTo(0.5, 4);
    expect(computeSeamAudioGain({ seeking: false, nowMs: 1045, settleStartMs: 1000, rampMs: 40 })).toBe(1);
    expect(computeSeamAudioGain({ seeking: false, nowMs: 1045, settleStartMs: null, rampMs: 40 })).toBe(1);
  });

  it('locks muted video to audio via smooth rate steering instead of tolerating 200-600ms lip-sync drift', () => {
    // Inside 28ms deadzone -> exact baseRate, no seek
    expect(
      computeVideoSyncCorrection({
        currentSrc: 10.0,
        targetSrc: 10.02,
        baseRate: 1,
        clipChanged: false,
        paused: false,
        seeking: false,
        audioLocked: true,
      })
    ).toEqual({ shouldSeek: false, playbackRate: 1 });

    // Video lagging 150ms behind Web Audio after jump-cut .play() -> smoothly speeds up without seeking
    const lagFix = computeVideoSyncCorrection({
      currentSrc: 10.0,
      targetSrc: 10.15,
      baseRate: 1,
      clipChanged: false,
      paused: false,
      seeking: false,
      audioLocked: true,
    });
    expect(lagFix.shouldSeek).toBe(false);
    expect(lagFix.playbackRate).toBeGreaterThan(1.15);
    expect(lagFix.playbackRate).toBeLessThanOrEqual(1.28);

    // Video ahead of audio by 120ms -> gently slows down
    const leadFix = computeVideoSyncCorrection({
      currentSrc: 10.12,
      targetSrc: 10.0,
      baseRate: 1,
      clipChanged: false,
      paused: false,
      seeking: false,
      audioLocked: true,
    });
    expect(leadFix.shouldSeek).toBe(false);
    expect(leadFix.playbackRate).toBeLessThan(0.95);
    expect(leadFix.playbackRate).toBeGreaterThanOrEqual(0.85);

    // Large drift > 320ms in steady playback -> crisp hard seek
    expect(
      computeVideoSyncCorrection({
        currentSrc: 10.0,
        targetSrc: 10.4,
        baseRate: 1,
        clipChanged: false,
        paused: false,
        seeking: false,
        audioLocked: true,
      }).shouldSeek
    ).toBe(true);

    // Recent seek protection: 400ms lag right after a slow seek uses rate catch-up instead of seek-looping
    const postSeekFix = computeVideoSyncCorrection({
      currentSrc: 10.0,
      targetSrc: 10.4,
      baseRate: 1,
      clipChanged: false,
      paused: false,
      seeking: false,
      audioLocked: true,
      recentSeek: true,
    });
    expect(postSeekFix.shouldSeek).toBe(false);
    expect(postSeekFix.playbackRate).toBeCloseTo(1.28, 3);
  });
});

describe('playhead following the video clock (picture and captions jittered)', () => {
  it('never steps backwards when the decoder clock lags', () => {
    expect(followVideoClock(5.0, 5.016, 4.99)).toBe(5.0);
    expect(followVideoClock(5.0, 5.016, 5.012)).toBe(5.012);
  });

  it('ignores a video clock that is far off', () => {
    expect(followVideoClock(5.0, 5.016, 3)).toBe(5.016);
  });

  it('advances smoothly between quantized video.currentTime steps without freezing or stepping back', () => {
    const stepped = smoothVideoClock(5.0, 5.016, 5.0);
    expect(stepped).toBeGreaterThan(5.01);
    expect(stepped).toBeLessThan(5.016);
    // Genuine buffer stall holds playhead near decoder without running away
    const stalled = smoothVideoClock(5.0, 5.2, 5.01);
    expect(stalled).toBeCloseTo(5.05, 5);
    // Never steps backwards even when videoPos lags previous
    expect(smoothVideoClock(5.0, 5.016, 4.8)).toBeGreaterThanOrEqual(5.0);
    // Far-off decoder clock is ignored
    expect(smoothVideoClock(5.0, 5.016, 3.0)).toBe(5.016);
  });
});

describe('export seeks wait for the frame (stuttering, stale frames)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits for a slow seek instead of giving up after 60 ms', async () => {
    const v = new FakeVideo();
    let done = false;
    const p = seekVideoAndWait(v as unknown as HTMLVideoElement, 12).then((ok) => {
      done = ok;
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(done).toBe(false);
    v.finishSeek();
    await p;
    expect(done).toBe(true);
    expect(v.currentTime).toBe(12);
  });

  it('is not released by a seeked event while the element is still seeking', async () => {
    const v = new FakeVideo();
    let settled = false;
    const p = seekVideoAndWait(v as unknown as HTMLVideoElement, 7).then(() => {
      settled = true;
    });
    // A late event from an earlier, abandoned seek.
    v.dispatchEvent(new Event('seeked'));
    await vi.advanceTimersByTimeAsync(10);
    expect(settled).toBe(false);
    v.finishSeek();
    await p;
    expect(settled).toBe(true);
  });

  it('gives up after its timeout and removes its listeners', async () => {
    const v = new FakeVideo();
    const remove = vi.spyOn(v, 'removeEventListener');
    const p = seekVideoAndWait(v as unknown as HTMLVideoElement, 3, 500);
    await vi.advanceTimersByTimeAsync(600);
    await expect(p).resolves.toBe(false);
    expect(remove).toHaveBeenCalledWith('seeked', expect.any(Function));
  });
});

describe('linkedAudioPosition at a cut', () => {
  const audio = { paused: false, seeking: false, readyState: 4, currentTime: 707.3 };
  // Clip B starts at source 2721.3; its standby video is already waiting there.
  const swapAt = (targetSrc: number) =>
    shouldSwapStandbyOnSeam({
      standbyClipId: 'B',
      targetClipId: 'B',
      standbySrcTime: 2721.3,
      targetSrc,
      seeking: false,
      readyState: 4,
    });

  it('ignores the audio element while it still plays the previous clip, so the standby is used', () => {
    expect(swapAt(audio.currentTime)).toBe('none');
    const pos = linkedAudioPosition(audio, 'A', 'B');
    expect(pos).toBeNull();
    expect(swapAt(pos ?? 2721.3)).toBe('ready');
  });

  it('follows the audio element once it plays the same clip', () => {
    expect(linkedAudioPosition(audio, 'A', 'A')).toBe(707.3);
    expect(linkedAudioPosition({ ...audio, seeking: true }, 'A', 'A')).toBeNull();
    expect(linkedAudioPosition(undefined, 'A', 'A')).toBeNull();
  });
});
