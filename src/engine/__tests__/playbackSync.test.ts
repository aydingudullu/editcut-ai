import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimelineClip } from '../../types/studio';
import {
  clipCoversTime,
  followVideoClock,
  needsPlaybackSeek,
  seekVideoAndWait,
  smoothVideoClock,
  videoClipsByAssetAt,
} from '../playbackSync';

function piece(id: string, startTime: number, duration: number, sourceOffset: number): TimelineClip {
  return { id, assetId: 'a', type: 'video', trackId: 'V1', startTime, duration, sourceOffset } as TimelineClip;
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
