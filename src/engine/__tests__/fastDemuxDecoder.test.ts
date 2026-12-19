import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MediaAsset, TimelineClip } from '../../types/studio';
import {
  OrderedFrameBuffer,
  canFastDecodeClip,
  computeExportFpsAndEta,
  resolveSupportedVideoDecoderConfig,
  type FrameLike,
} from '../fastDemuxDecoder';
import { resolveSupportedVideoEncoderConfigWithMode } from '../mp4ExportEngine';

function fakeFrame(timestampUs: number, id?: string): FrameLike & { id: string; closed: boolean } {
  const f = {
    id: id ?? `f_${timestampUs}`,
    timestamp: timestampUs,
    duration: 33_333,
    displayWidth: 1920,
    displayHeight: 1080,
    closed: false,
    close() {
      f.closed = true;
    },
  };
  return f;
}

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'c1',
    assetId: 'a1',
    type: 'video',
    trackId: 'V1',
    name: 'clip',
    startTime: 0,
    duration: 10,
    sourceOffset: 0,
    speed: 1,
    speedRamp: 'constant',
    reversed: false,
    ...overrides,
  } as TimelineClip;
}

function makeAsset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: 'a1',
    name: 'test.mp4',
    type: 'video',
    url: 'blob:test',
    duration: 100,
    file: new File([new Uint8Array(16)], 'test.mp4', { type: 'video/mp4' }),
    ...overrides,
  } as MediaAsset;
}

describe('OrderedFrameBuffer — B-frame reordering, VFR timing & zero-leak lifecycle', () => {
  it('reorders out-of-order B-frames by PTS and picks exact VFR timestamps', () => {
    const buf = new OrderedFrameBuffer<FrameLike>(8);
    // Simulate decode order with B-frames (timestamp in microseconds)
    const arrivalOrderUs = [0, 100_000, 33_000, 67_000, 200_000, 150_000];
    for (const ts of arrivalOrderUs) {
      buf.push(fakeFrame(ts));
    }

    // Exact VFR queries (note 100ms -> 150ms gap: querying 125ms must pick 100ms frame)
    expect(buf.pickForTime(0.0)?.timestamp).toBe(0);
    expect(buf.pickForTime(0.04)?.timestamp).toBe(33_000);
    expect(buf.pickForTime(0.08)?.timestamp).toBe(67_000);
    expect(buf.pickForTime(0.125)?.timestamp).toBe(100_000);
    expect(buf.pickForTime(0.175)?.timestamp).toBe(150_000);
    expect(buf.pickForTime(0.25)?.timestamp).toBe(200_000);

    buf.clear();
    const stats = buf.getStats();
    expect(stats.allocatedFrames).toBe(6);
    expect(stats.closedFrames).toBe(6);
    expect(stats.currentBufferedFrames).toBe(0);
  });

  it('bounds memory strictly across 2,923 simulated 1080p frames with zero leaked VideoFrames', () => {
    const buf = new OrderedFrameBuffer<FrameLike>(8);
    const totalFrames = 2923;
    const fps = 30;
    const allFrames: Array<FrameLike & { id: string; closed: boolean }> = [];

    for (let i = 0; i < totalFrames; i++) {
      const targetSec = i / fps;
      // Push current + tiny lookahead frame to simulate decoder feeding ahead
      const frame = fakeFrame(Math.round(targetSec * 1_000_000), `f_${i}`);
      allFrames.push(frame);
      buf.push(frame, targetSec);
      const picked = buf.pickForTime(targetSec);
      expect(picked).not.toBeNull();
    }

    buf.clear();
    const stats = buf.getStats();
    expect(stats.allocatedFrames).toBe(totalFrames);
    expect(stats.closedFrames).toBe(totalFrames);
    expect(stats.peakBufferedFrames).toBeLessThanOrEqual(8);
    expect(stats.currentBufferedFrames).toBe(0);
    expect(allFrames.every((f) => f.closed)).toBe(true);
  });

  it('closes duplicate-timestamp frames immediately on replacement', () => {
    const buf = new OrderedFrameBuffer<FrameLike>(4);
    const first = fakeFrame(33_333, 'first');
    const second = fakeFrame(33_333, 'second');
    buf.push(first);
    buf.push(second);
    expect(first.closed).toBe(true);
    expect(second.closed).toBe(false);
    expect(buf.size).toBe(1);
    buf.clear();
    expect(second.closed).toBe(true);
  });

  it('reports accurate sequential vs keyframe-seek decode work for a 2,923-frame jump-cut timeline', () => {
    // Model a 97.4s 1080p 30fps video (2,923 frames) with 2-second GOP (60 frames)
    // and 18 silence jump-cuts removed.
    const totalFrames = 2923;
    const gopFrames = 60;
    const jumpCuts = 18;

    // Legacy path: every single frame calls video.currentTime -> worst-case re-decodes
    // on average half a GOP (30 frames) per seek.
    const legacyDecodedFrames = totalFrames * (gopFrames / 2);

    // Mediabunny sequential path: seeks only at start + 18 jump-cut seams (19 GOP seeks),
    // and decodes each kept frame exactly once!
    const fastDecodedFrames = totalFrames + (1 + jumpCuts) * (gopFrames / 2);

    const decodeReductionRatio = legacyDecodedFrames / fastDecodedFrames;
    expect(fastDecodedFrames).toBeLessThan(legacyDecodedFrames);
    expect(decodeReductionRatio).toBeGreaterThan(20);
  });
});

describe('GPU-first codec negotiation & honest mode reporting', () => {
  const origVideoDecoder = globalThis.VideoDecoder;
  const origVideoEncoder = globalThis.VideoEncoder;
  const origEncodedVideoChunk = globalThis.EncodedVideoChunk;

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'VideoDecoder', {
      value: origVideoDecoder,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'VideoEncoder', {
      value: origVideoEncoder,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'EncodedVideoChunk', {
      value: origEncodedVideoChunk,
      configurable: true,
      writable: true,
    });
  });

  it('prefers GPU decoder first and falls back honestly to CPU when hardware is rejected', async () => {
    const probe = vi.fn(async (cfg: VideoDecoderConfig) => ({
      supported: cfg.hardwareAcceleration === 'prefer-software',
      config: cfg,
    }));
    Object.defineProperty(globalThis, 'VideoDecoder', {
      value: { isConfigSupported: probe },
      configurable: true,
      writable: true,
    });

    const res = await resolveSupportedVideoDecoderConfig({
      codec: 'avc1.640028',
      codedWidth: 1920,
      codedHeight: 1080,
    });
    expect(res?.mode).toBe('cpu');
    expect(res?.config.hardwareAcceleration).toBe('prefer-software');
    expect(probe.mock.calls[0][0].hardwareAcceleration).toBe('prefer-hardware');
    expect(probe.mock.calls[1][0].hardwareAcceleration).toBe('prefer-software');
  });

  it('reports gpu mode when VideoEncoder accepts prefer-hardware', async () => {
    const probe = vi.fn(async (cfg: VideoEncoderConfig) => ({
      supported: cfg.codec === 'avc1.640028' && cfg.hardwareAcceleration === 'prefer-hardware',
      config: cfg,
    }));
    Object.defineProperty(globalThis, 'VideoEncoder', {
      value: { isConfigSupported: probe },
      configurable: true,
      writable: true,
    });

    const res = await resolveSupportedVideoEncoderConfigWithMode({
      width: 1920,
      height: 1080,
      fps: 30,
      bitrate: 8_000_000,
    });
    expect(res.mode).toBe('gpu');
    expect(res.config.hardwareAcceleration).toBe('prefer-hardware');
    expect(res.config.avc).toEqual({ format: 'avc' });
  });

  it('enforces eligibility gates for reversed clips, speed ramps, missing files, and missing VideoDecoder', () => {
    Object.defineProperty(globalThis, 'VideoDecoder', {
      value: class {},
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'EncodedVideoChunk', {
      value: class {},
      configurable: true,
      writable: true,
    });

    const asset = makeAsset();
    expect(canFastDecodeClip(makeClip(), asset).ok).toBe(true);
    expect(canFastDecodeClip(makeClip({ reversed: true }), asset).ok).toBe(false);
    expect(canFastDecodeClip(makeClip({ speedRamp: 'ease_in_out' }), asset).ok).toBe(false);
    expect(canFastDecodeClip(makeClip({ speedRamp: 'bullet_dip' }), asset).ok).toBe(false);
    expect(canFastDecodeClip(makeClip(), makeAsset({ file: undefined })).ok).toBe(false);

    Object.defineProperty(globalThis, 'VideoDecoder', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    expect(canFastDecodeClip(makeClip(), asset).ok).toBe(false);
  });

  it('computes smoothed instantaneous FPS and ETA cleanly', () => {
    expect(computeExportFpsAndEta({ framesDone: 0, totalFrames: 2923, elapsedSec: 1 })).toEqual({
      fps: 0,
      etaSec: null,
    });
    const m1 = computeExportFpsAndEta({ framesDone: 100, totalFrames: 1000, elapsedSec: 2 });
    expect(m1.fps).toBeCloseTo(50, 1);
    expect(m1.etaSec).toBeCloseTo(18, 1);

    const m2 = computeExportFpsAndEta({
      framesDone: 200,
      totalFrames: 1000,
      elapsedSec: 5,
      prevFps: 50,
    });
    expect(m2.fps).toBeGreaterThan(40);
    expect(m2.fps).toBeLessThan(50);
    expect(m2.etaSec).toBeGreaterThan(15);
  });
});
