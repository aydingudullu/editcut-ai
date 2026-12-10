import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import {
  matchFilesToMissingAssets,
  restoreHeavyDerivedFields,
  stripHeavyDerivedFieldsForHistory,
} from '../mediaVault';
import { playheadStore } from '../../app/playheadStore';
import {
  getExportPixelDimensions,
  selectAvcCodecForResolution,
} from '../mp4ExportEngine';
import {
  filterPaletteCommands,
  PaletteCommand,
} from '../../components/CommandPaletteModal';
import {
  createMcpAuthMiddleware,
  createRateLimiter,
  isSafeOutboundOllamaHost,
  securityHeadersMiddleware,
} from '../../../server/securityMiddleware';
import { createEmptyProject } from '../../app/projectFactory';

describe('Phase 1 — Media Vault, Relinking & Lightweight History', () => {
  it('matches missing assets by exact name+size first, then exact name, then unique stem', () => {
    const missing = [
      { id: 'a1', name: 'interview.mp4', sizeBytes: 5000 },
      { id: 'a2', name: 'BROLL_01.MOV' },
      { id: 'a3', name: 'voiceover.wav' },
    ];
    const files = [
      { name: 'interview.mp4', size: 1200 },
      { name: 'interview.mp4', size: 5000 },
      { name: 'broll_01.mov', size: 9000 },
      { name: 'voiceover.mp3', size: 3000 },
    ];

    const matched = matchFilesToMissingAssets(missing, files);
    expect(matched.get('a1')?.size).toBe(5000);
    expect(matched.get('a2')?.name).toBe('broll_01.mov');
    expect(matched.get('a3')?.name).toBe('voiceover.mp3');
  });

  it('does not guess ambiguously when two files share the same stem', () => {
    const missing = [{ id: 'a1', name: 'clip.mp4' }];
    const files = [
      { name: 'clip.mov', size: 100 },
      { name: 'clip.webm', size: 200 },
    ];
    const matched = matchFilesToMissingAssets(missing, files);
    expect(matched.size).toBe(0);
  });

  it('strips heavy derived tracks/thumbnails for Undo history and restores them cleanly from donor', () => {
    const base = createEmptyProject('tr');
    const heavyProject = {
      ...base,
      cropFrame: {
        ...base.cropFrame,
        focalTrack: [
          { time: 0, focalX: 0.5, focalY: 0.4, zoom: 1, activeSpeakerId: null, faces: [] },
        ],
        rawFocalTrack: [
          { time: 0, focalX: 0.5, focalY: 0.4, zoom: 1, activeSpeakerId: null, faces: [] },
          { time: 0.1, focalX: 0.52, focalY: 0.4, zoom: 1, activeSpeakerId: null, faces: [] },
        ],
      },
      faceIndex: {
        stepSec: 0.5,
        scannedAt: Date.now(),
        identityMethod: 'appearance+geometry' as const,
        people: [
          {
            id: 'face_1',
            label: 'Konuşmacı 1',
            position: 'center' as const,
            screenTimeSec: 10,
            thumbnail: 'data:image/jpeg;base64,HUGE_DATA',
          },
        ],
        samples: [
          { t: 0, faces: [{ p: 'face_1', x: 0.5, y: 0.4, w: 0.2, h: 0.2, mouth: 0.1 }] },
        ],
      },
    };

    const stripped = stripHeavyDerivedFieldsForHistory(heavyProject);
    expect(stripped.cropFrame.rawFocalTrack).toBeUndefined();
    expect(stripped.cropFrame.focalTrack).toHaveLength(1);
    expect(stripped.faceIndex?.people[0].thumbnail).toBeUndefined();
    expect(stripped.faceIndex?.samples).toHaveLength(0);

    const restored = restoreHeavyDerivedFields(stripped, heavyProject);
    expect(restored.cropFrame.rawFocalTrack).toHaveLength(2);
    expect(restored.faceIndex?.people[0].thumbnail).toBe('data:image/jpeg;base64,HUGE_DATA');
    expect(restored.faceIndex?.samples).toHaveLength(1);
  });
});

describe('Phase 2 — Isolated Playhead Store & WebCodecs Export Helpers', () => {
  it('notifies subscribers on time and audio peak changes and resets cleanly', () => {
    playheadStore.reset();
    const timeSpy = vi.fn();
    const audioSpy = vi.fn();
    const unsubTime = playheadStore.subscribeTime(timeSpy);
    const unsubAudio = playheadStore.subscribeAudioPeak(audioSpy);

    playheadStore.setTime(12.5);
    expect(playheadStore.getTime()).toBe(12.5);
    expect(timeSpy).toHaveBeenCalledTimes(1);

    // Identical time should not re-notify
    playheadStore.setTime(12.5);
    expect(timeSpy).toHaveBeenCalledTimes(1);

    playheadStore.setAudioPeak(0.75);
    expect(playheadStore.getAudioPeak()).toBe(0.75);
    expect(audioSpy).toHaveBeenCalledTimes(1);

    unsubTime();
    unsubAudio();
    playheadStore.reset();
    expect(playheadStore.getTime()).toBe(0);
    expect(playheadStore.getAudioPeak()).toBe(0);
  });

  it('selects valid H.264 AVC levels for 720p, 1080p, and 4K resolutions', () => {
    expect(selectAvcCodecForResolution(1280, 720)).toBe('avc1.64001f');
    expect(selectAvcCodecForResolution(1920, 1080)).toBe('avc1.640028');
    expect(selectAvcCodecForResolution(1080, 1920)).toBe('avc1.640028');
    expect(selectAvcCodecForResolution(3840, 2160)).toBe('avc1.640033');
    expect(selectAvcCodecForResolution(2160, 3840)).toBe('avc1.640033');
  });

  it('computes even pixel dimensions for every aspect ratio', () => {
    const base = createEmptyProject('tr');
    const r916 = getExportPixelDimensions('9:16', '1080p', base.cropFrame);
    expect(r916).toEqual({ width: 1080, height: 1920 });
    const r4k = getExportPixelDimensions('16:9', '4k', base.cropFrame);
    expect(r4k).toEqual({ width: 3840, height: 2160 });
    expect(r4k.width % 2).toBe(0);
    expect(r4k.height % 2).toBe(0);
  });
});

describe('Phase 3 — Command Palette Filtering', () => {
  it('filters commands across Turkish/English titles, subtitles, and keywords', () => {
    const commands: PaletteCommand[] = [
      {
        id: '1',
        title: 'Sessizlikleri Otomatik Kes (Jump Cut)',
        category: 'editing',
        keywords: ['silence', 'sessizlik'],
        onSelect: () => {},
      },
      {
        id: '2',
        title: 'Tuval Oranı: 9:16 Dikey (Shorts / Reels)',
        category: 'workspace',
        keywords: ['vertical', 'dikey', 'tiktok'],
        onSelect: () => {},
      },
    ];

    expect(filterPaletteCommands(commands, '')).toHaveLength(2);
    expect(filterPaletteCommands(commands, 'sessizlik kes').map((c) => c.id)).toEqual(['1']);
    expect(filterPaletteCommands(commands, '9:16 tiktok').map((c) => c.id)).toEqual(['2']);
    expect(filterPaletteCommands(commands, 'olmayan-komut')).toHaveLength(0);
  });
});

describe('Phase 4 — Server Security Hardening Middleware', () => {
  function mockRes() {
    const headers: Record<string, string> = {};
    let statusCode = 200;
    let body: unknown = null;
    const res = {
      setHeader: (k: string, v: string) => {
        headers[k.toLowerCase()] = v;
      },
      status: (code: number) => {
        statusCode = code;
        return res;
      },
      json: (payload: unknown) => {
        body = payload;
        return res;
      },
    } as unknown as Response;
    return {
      res,
      getHeaders: () => headers,
      getStatus: () => statusCode,
      getBody: () => body,
    };
  }

  it('sets iframe-safe security headers without X-Frame-Options', () => {
    const m = mockRes();
    const next = vi.fn() as unknown as NextFunction;
    securityHeadersMiddleware({} as Request, m.res, next);
    expect(next).toHaveBeenCalledTimes(1);
    const h = m.getHeaders();
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['referrer-policy']).toBe('no-referrer');
    expect(h['x-frame-options']).toBeUndefined();
  });

  it('enforces sliding-window rate limit and returns HTTP 429 with Retry-After', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2, keyPrefix: 'test' });
    const req = { ip: '203.0.113.10' } as Request;

    const next1 = vi.fn() as unknown as NextFunction;
    limiter(req, mockRes().res, next1);
    expect(next1).toHaveBeenCalledTimes(1);

    const next2 = vi.fn() as unknown as NextFunction;
    limiter(req, mockRes().res, next2);
    expect(next2).toHaveBeenCalledTimes(1);

    const m3 = mockRes();
    const next3 = vi.fn() as unknown as NextFunction;
    limiter(req, m3.res, next3);
    expect(next3).not.toHaveBeenCalled();
    expect(m3.getStatus()).toBe(429);
    expect(Number(m3.getHeaders()['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('blocks cloud metadata, unspecified, link-local, and (when strict) private LAN Ollama targets', () => {
    expect(isSafeOutboundOllamaHost('169.254.169.254', true)).toBe(false);
    expect(isSafeOutboundOllamaHost('metadata.google.internal', true)).toBe(false);
    expect(isSafeOutboundOllamaHost('0.0.0.0', true)).toBe(false);
    expect(isSafeOutboundOllamaHost('fe80::1', true)).toBe(false);
    expect(isSafeOutboundOllamaHost('127.0.0.1', false)).toBe(true);
    expect(isSafeOutboundOllamaHost('localhost', false)).toBe(true);
    expect(isSafeOutboundOllamaHost('192.168.1.50', true)).toBe(true);
    expect(isSafeOutboundOllamaHost('192.168.1.50', false)).toBe(false);
    expect(isSafeOutboundOllamaHost('ollama.example.com', false)).toBe(true);
  });

  it('validates MCP token when MCP_AUTH_TOKEN is configured', () => {
    const guard = createMcpAuthMiddleware('secret-mcp-token-123');

    const badRes = mockRes();
    const badNext = vi.fn() as unknown as NextFunction;
    guard({ headers: {} } as Request, badRes.res, badNext);
    expect(badNext).not.toHaveBeenCalled();
    expect(badRes.getStatus()).toBe(401);

    const goodRes1 = mockRes();
    const goodNext1 = vi.fn() as unknown as NextFunction;
    guard({ headers: { 'x-mcp-token': 'secret-mcp-token-123' } } as unknown as Request, goodRes1.res, goodNext1);
    expect(goodNext1).toHaveBeenCalledTimes(1);

    const goodRes2 = mockRes();
    const goodNext2 = vi.fn() as unknown as NextFunction;
    guard({ headers: { authorization: 'Bearer secret-mcp-token-123' } } as unknown as Request, goodRes2.res, goodNext2);
    expect(goodNext2).toHaveBeenCalledTimes(1);
  });
});
