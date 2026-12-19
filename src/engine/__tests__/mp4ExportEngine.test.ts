import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getAvcCandidateCodecs,
  resolveSupportedAudioEncoderConfig,
  resolveSupportedVideoEncoderConfig,
  selectSupportedWebmMimeType,
} from '../mp4ExportEngine';
import { computeWebmVideoSyncAction } from '../playbackSync';

describe('MP4 WebCodecs negotiation', () => {
  const origVideoEncoder = globalThis.VideoEncoder;
  const origAudioEncoder = globalThis.AudioEncoder;
  const origAudioData = globalThis.AudioData;

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'VideoEncoder', {
      value: origVideoEncoder,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'AudioEncoder', {
      value: origAudioEncoder,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'AudioData', {
      value: origAudioData,
      configurable: true,
      writable: true,
    });
  });

  it('orders H.264 candidates from High to Main to Baseline profile', () => {
    const hd = getAvcCandidateCodecs(1920, 1080);
    expect(hd[0]).toBe('avc1.640028');
    expect(hd.some((c) => c.startsWith('avc1.4d'))).toBe(true);
    expect(hd.some((c) => c.startsWith('avc1.42'))).toBe(true);

    const uhd = getAvcCandidateCodecs(3840, 2160);
    expect(uhd[0]).toBe('avc1.640033');
    expect(uhd.some((c) => c.startsWith('avc1.4d'))).toBe(true);
  });

  it('falls back from High profile to Main profile and preserves avc format', async () => {
    const isConfigSupported = vi.fn(async (cfg: VideoEncoderConfig) => ({
      supported: cfg.codec === 'avc1.4d0028' && cfg.hardwareAcceleration === 'prefer-hardware',
      config: { codec: cfg.codec, width: cfg.width, height: cfg.height },
    }));
    Object.defineProperty(globalThis, 'VideoEncoder', {
      value: { isConfigSupported },
      configurable: true,
      writable: true,
    });

    const chosen = await resolveSupportedVideoEncoderConfig({
      width: 1920,
      height: 1080,
      fps: 30,
      bitrate: 8_000_000,
    });
    expect(chosen.codec).toBe('avc1.4d0028');
    expect(chosen.avc).toEqual({ format: 'avc' });
  });

  it('falls back to prefer-software when hardware config is rejected', async () => {
    const isConfigSupported = vi.fn(async (cfg: VideoEncoderConfig) => ({
      supported: cfg.codec === 'avc1.640028' && cfg.hardwareAcceleration === 'prefer-software',
      config: cfg,
    }));
    Object.defineProperty(globalThis, 'VideoEncoder', {
      value: { isConfigSupported },
      configurable: true,
      writable: true,
    });

    const chosen = await resolveSupportedVideoEncoderConfig({
      width: 1920,
      height: 1080,
      fps: 30,
      bitrate: 8_000_000,
    });
    expect(chosen.codec).toBe('avc1.640028');
    expect(chosen.hardwareAcceleration).toBe('prefer-software');
    expect(chosen.avc).toEqual({ format: 'avc' });
  });

  it('throws a clear Turkish error when no H.264 config is supported', async () => {
    const isConfigSupported = vi.fn(async () => ({ supported: false }));
    Object.defineProperty(globalThis, 'VideoEncoder', {
      value: { isConfigSupported },
      configurable: true,
      writable: true,
    });

    await expect(
      resolveSupportedVideoEncoderConfig({
        width: 1920,
        height: 1080,
        fps: 30,
        bitrate: 8_000_000,
      })
    ).rejects.toThrow(/WebM/);
  });

  it('falls back AAC bitrate from 192k to 128k and returns null when unsupported', async () => {
    Object.defineProperty(globalThis, 'AudioData', {
      value: class {},
      configurable: true,
      writable: true,
    });
    const probe = vi
      .fn()
      .mockResolvedValueOnce({ supported: false })
      .mockResolvedValueOnce({ supported: true, config: { codec: 'mp4a.40.2', bitrate: 128_000, numberOfChannels: 2, sampleRate: 48000 } });
    Object.defineProperty(globalThis, 'AudioEncoder', {
      value: { isConfigSupported: probe },
      configurable: true,
      writable: true,
    });

    const cfg = await resolveSupportedAudioEncoderConfig(48000);
    expect(cfg?.bitrate).toBe(128_000);

    probe.mockResolvedValue({ supported: false });
    expect(await resolveSupportedAudioEncoderConfig(48000)).toBeNull();
  });
});

describe('WebM export helpers', () => {
  it('picks the best supported WebM MIME type', () => {
    expect(selectSupportedWebmMimeType((m) => m === 'video/webm;codecs=vp9,opus')).toBe(
      'video/webm;codecs=vp9,opus'
    );
    expect(selectSupportedWebmMimeType((m) => m === 'video/webm;codecs=vp8,opus')).toBe(
      'video/webm;codecs=vp8,opus'
    );
    expect(selectSupportedWebmMimeType(() => false)).toBe('video/webm');
  });

  it('drives muted video elements forward and seeks on seams, drift, frozen, and reversed clips', () => {
    // Normal forward playback in sync -> play without seeking
    expect(
      computeWebmVideoSyncAction({
        currentSrc: 2.0,
        targetSrc: 2.01,
        speed: 1,
        frozen: false,
        reversed: false,
        clipChanged: false,
        paused: false,
        seeking: false,
      })
    ).toEqual({ mode: 'play', shouldSeek: false, playbackRate: 1 });

    // Cut seam jump -> seek and keep playing
    expect(
      computeWebmVideoSyncAction({
        currentSrc: 2.0,
        targetSrc: 5.0,
        speed: 1,
        frozen: false,
        reversed: false,
        clipChanged: true,
        paused: false,
        seeking: false,
      })
    ).toEqual({ mode: 'play', shouldSeek: true, playbackRate: 1 });

    // Large drift mid-clip -> seek
    expect(
      computeWebmVideoSyncAction({
        currentSrc: 2.0,
        targetSrc: 2.8,
        speed: 1,
        frozen: false,
        reversed: false,
        clipChanged: false,
        paused: false,
        seeking: false,
      }).shouldSeek
    ).toBe(true);

    // Slight lag -> nudge playbackRate up instead of seeking
    const lag = computeWebmVideoSyncAction({
      currentSrc: 2.0,
      targetSrc: 2.1,
      speed: 1,
      frozen: false,
      reversed: false,
      clipChanged: false,
      paused: false,
      seeking: false,
    });
    expect(lag.mode).toBe('play');
    expect(lag.shouldSeek).toBe(false);
    expect(lag.playbackRate).toBeGreaterThan(1);

    // Frozen or reversed clips -> pause & seek accurately
    expect(
      computeWebmVideoSyncAction({
        currentSrc: 2.0,
        targetSrc: 3.5,
        speed: 1,
        frozen: true,
        reversed: false,
        clipChanged: false,
        paused: true,
        seeking: false,
      })
    ).toEqual({ mode: 'pause', shouldSeek: true, playbackRate: 1 });

    expect(
      computeWebmVideoSyncAction({
        currentSrc: 2.0,
        targetSrc: 1.5,
        speed: 1,
        frozen: false,
        reversed: true,
        clipChanged: false,
        paused: false,
        seeking: false,
      })
    ).toEqual({ mode: 'pause', shouldSeek: true, playbackRate: 1 });
  });
});
