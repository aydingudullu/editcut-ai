import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_CAPTION_STYLE,
  DEFAULT_COLOR_GRADE,
  DEFAULT_CROP_FRAME,
  DEFAULT_TRANSFORM,
  type CaptionWord,
  type MediaAsset,
  type ProjectState,
  type TimelineClip,
  type ViralClipCandidate,
} from '../../types/studio';
import {
  isFaceSafeCaptionsEnabled,
  placeCaptionFaceSafe,
  resetFaceSafeHysteresis,
  PLATFORM_SAFE_ZONES,
} from '../faceSafeCaptions';
import {
  detectSilenceRegionsFromEnvelope,
  snapClipBoundaries,
} from '../boundarySnapper';
import {
  applyJumpCut,
  auditJumpCutRisk,
  isSentenceEndingWord,
  rescueRiskyJumpCuts,
} from '../jumpCut';
import {
  applyAllEditQaFixes,
  applyEditQaFix,
  runEditQaAudit,
} from '../editQaEngine';
import {
  selectBestTakes,
  smithWatermanAlign,
  takeWordSimilarity,
} from '../bestTakeSelector';
import { applyBeatSnapCuts, applyJLCut } from '../editorCommandsEngine';
import {
  classifyVideoContentType,
  cursorSamplesToKeyframes,
  detectCursorPointFromLuma,
  smoothCursorSamples,
} from '../screenCursorTracker';
import {
  applyViralClipToProject,
  buildComplementaryHookLines,
  detectStandaloneRedFlags,
} from '../viralClipEngine';
import {
  applyStyleRecipeToProject,
  normalizeClonedRecipeToPreset,
} from '../styleCloneEngine';
import type { EnergyEnvelope } from '../speechEnergy';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: overrides.id ?? 'clip_1',
    assetId: overrides.assetId ?? 'asset_1',
    trackId: overrides.trackId ?? 'V1',
    name: overrides.name ?? 'Main Clip',
    type: overrides.type ?? 'video',
    startTime: overrides.startTime ?? 0,
    duration: overrides.duration ?? 10,
    sourceOffset: overrides.sourceOffset ?? 0,
    sourceDuration: overrides.sourceDuration ?? 60,
    color: { ...DEFAULT_COLOR_GRADE, ...(overrides.color ?? {}) },
    speed: overrides.speed ?? 1,
    speedRamp: overrides.speedRamp ?? 'constant',
    transform: { ...DEFAULT_TRANSFORM, ...(overrides.transform ?? {}) },
    transitionIn: overrides.transitionIn ?? 'none',
    transitionOut: overrides.transitionOut ?? 'none',
    transitionDuration: overrides.transitionDuration ?? 0,
    fadeIn: overrides.fadeIn ?? 0,
    fadeOut: overrides.fadeOut ?? 0,
    volume: overrides.volume ?? 1,
    audioFadeIn: overrides.audioFadeIn ?? 0,
    audioFadeOut: overrides.audioFadeOut ?? 0,
    ...overrides,
  };
}

function makeProject(overrides: Partial<ProjectState> = {}): ProjectState {
  return {
    id: 'proj_test',
    name: 'Test Project',
    aspectRatio: '9:16',
    fps: 30,
    tracks: [
      { id: 'V2', name: 'Overlay', type: 'video', muted: false, solo: false, locked: false, volume: 1, pan: 0 },
      { id: 'V1', name: 'Main Video', type: 'video', muted: false, solo: false, locked: false, volume: 1, pan: 0 },
      { id: 'A1', name: 'Audio 1', type: 'audio', muted: false, solo: false, locked: false, volume: 1, pan: 0 },
    ],
    clips: [makeClip()],
    captions: [],
    translatedCaptions: [],
    captionStyle: { ...DEFAULT_CAPTION_STYLE },
    customFonts: [],
    cropFrame: { ...DEFAULT_CROP_FRAME },
    markers: [],
    customLuts: [],
    targetLufs: -14,
    detectedBpm: 120,
    beatTimes: [],
    inOut: { inPoint: null, outPoint: null },
    updatedAt: 1,
    ...overrides,
  };
}

function makeWord(
  id: string,
  text: string,
  startTime: number,
  endTime: number,
  extra: Partial<CaptionWord> = {}
): CaptionWord {
  return { id, text, startTime, endTime, censored: false, ...extra };
}

function makeEnvelopeDb(dbSamples: number[], hop = 0.01, start = 0): EnergyEnvelope {
  return {
    start,
    hop,
    db: new Float32Array(dbSamples),
  };
}

describe('Phase 1 — Face-Safe & Platform UI Safe-Zone Captions', () => {
  beforeEach(() => resetFaceSafeHysteresis());

  it('defaults ON for 9:16 vertical videos and OFF for 16:9 unless explicitly enabled', () => {
    expect(isFaceSafeCaptionsEnabled({ ...DEFAULT_CAPTION_STYLE }, 1080, 1920)).toBe(true);
    expect(isFaceSafeCaptionsEnabled({ ...DEFAULT_CAPTION_STYLE, faceSafePlacement: false }, 1080, 1920)).toBe(false);
    expect(isFaceSafeCaptionsEnabled({ ...DEFAULT_CAPTION_STYLE }, 1920, 1080)).toBe(false);
    expect(isFaceSafeCaptionsEnabled({ ...DEFAULT_CAPTION_STYLE, faceSafePlacement: true }, 1920, 1080)).toBe(true);
  });

  it('places captions below chin when space exists and respects platform safe bottom', () => {
    const res = placeCaptionFaceSafe({
      faceSpan: {
        seen: true,
        top: 420,
        bottom: 920,
        left: 280,
        right: 800,
        eyes: 560,
        mouth: 780,
      },
      canvasWidth: 1080,
      canvasHeight: 1920,
      blockHeightPx: 140,
      idealPositionYPercent: 78,
      platform: 'all',
    });
    expect(res.mode).toBe('below');
    expect(res.topY).toBeGreaterThanOrEqual(920);
    const maxSafeBottom = 1920 * (1 - PLATFORM_SAFE_ZONES.all.bottomRatio);
    expect(res.topY + 140).toBeLessThanOrEqual(Math.round(maxSafeBottom) + 2);
  });

  it('falls back above head when chin is too low near platform bottom controls', () => {
    const res = placeCaptionFaceSafe({
      faceSpan: {
        seen: true,
        top: 680,
        bottom: 1380,
        left: 240,
        right: 840,
        eyes: 860,
        mouth: 1180,
      },
      canvasWidth: 1080,
      canvasHeight: 1920,
      blockHeightPx: 160,
      idealPositionYPercent: 80,
      platform: 'tiktok',
    });
    expect(res.mode === 'above' || res.mode === 'above-compact').toBe(true);
    expect(res.topY + 160 * res.scale).toBeLessThanOrEqual(680);
  });

  it('avoids overlapping occupied lower-third / card rects', () => {
    const res = placeCaptionFaceSafe({
      faceSpan: { seen: false, top: 0, bottom: 0, left: 0, right: 0, eyes: 0, mouth: 0 },
      canvasWidth: 1080,
      canvasHeight: 1920,
      blockHeightPx: 120,
      idealPositionYPercent: 72,
      platform: 'shorts',
      occupiedRects: [{ t0: 0, t1: 5, y0: 1280, y1: 1480 }],
      t0: 1,
      t1: 2,
    });
    const overlaps = res.topY < 1480 && res.topY + 120 > 1280;
    expect(overlaps).toBe(false);
  });
});

describe('Phase 1 — Speech-Aware Jump Cut & Cut-Edge Safety Audit', () => {
  it('recognizes sentence-ending punctuation', () => {
    expect(isSentenceEndingWord('tamam.')).toBe(true);
    expect(isSentenceEndingWord('hazır!')).toBe(true);
    expect(isSentenceEndingWord('mı?')).toBe(true);
    expect(isSentenceEndingWord('devam')).toBe(false);
  });

  it('flags and rescues risky cut edges that slice near active speech dBFS', () => {
    // 4 seconds at 10ms step: loud speech (-14 dBFS) from 0.5s..2.0s and 3.0s..3.8s, silence (-58 dBFS) elsewhere
    const samples = Array.from({ length: 400 }, (_, i) => {
      const t = i * 0.01;
      if ((t >= 0.5 && t <= 2.0) || (t >= 3.0 && t <= 3.8)) return -14;
      return -58;
    });
    const env = makeEnvelopeDb(samples, 0.01);
    // Deliberately cut mid-speech at 1.90s and 3.05s
    const riskyRanges = [
      { start: 0.45, end: 1.9 },
      { start: 3.05, end: 3.85 },
    ];
    const warnings = auditJumpCutRisk(riskyRanges, env);
    expect(warnings.length).toBeGreaterThan(0);

    const rescued = rescueRiskyJumpCuts(riskyRanges, env, 0.3);
    expect(rescued.ranges[0].end).toBeGreaterThan(1.9);
    expect(rescued.ranges[1].start).toBeLessThan(3.05);
  });

  it('applies speech-aware jump cut cleanly with sentence tail protection', () => {
    const words = [
      makeWord('w1', 'Merhaba', 0.5, 0.9),
      makeWord('w2', 'arkadaşlar.', 0.95, 1.35),
      makeWord('w3', 'Bugün', 3.2, 3.6),
      makeWord('w4', 'başlıyoruz!', 3.65, 4.1),
    ];
    const project = makeProject({
      clips: [makeClip({ duration: 5, sourceDuration: 5 })],
      captions: words,
    });
    const res = applyJumpCut(project, { speechAware: true });
    expect(res).not.toBeNull();
    expect(res!.removedSeconds).toBeGreaterThan(1.0);
    expect(res!.keptRanges.length).toBe(2);
    expect(res!.keptRanges[0].end).toBeGreaterThanOrEqual(1.35 + 0.25);
  });
});

describe('Phase 1 — Boundary Snapper for Viral Clips', () => {
  it('detects silence regions and snaps clip boundaries to complete sentences & silence midpoints', () => {
    // Realistic silence pauses (-58 dBFS) covering >20% of the 30s audio track
    const samples = Array.from({ length: 3000 }, (_, i) => {
      const t = i * 0.01;
      if (t < 2.5 || (t >= 4.6 && t <= 5.4) || (t >= 14.0 && t <= 15.5) || (t >= 24.4 && t <= 25.6) || t > 28.0) {
        return -58;
      }
      return -16;
    });
    const env = makeEnvelopeDb(samples, 0.01);
    const silences = detectSilenceRegionsFromEnvelope(env, 0.25);
    expect(silences.length).toBeGreaterThanOrEqual(2);

    const words = [
      makeWord('w0', 'Önceki.', 4.0, 4.55),
      makeWord('w1', 'Bunu', 5.45, 5.8),
      makeWord('w2', 'mutlaka', 5.85, 6.3),
      makeWord('w3', 'izleyin', 22.0, 23.2),
      makeWord('w4', 'harika!', 23.25, 24.3),
      makeWord('w5', 'Sonraki', 25.7, 26.2),
    ];

    const snapped = snapClipBoundaries({
      startTime: 5.9,
      endTime: 23.0,
      minDurationSec: 10,
      maxDurationSec: 40,
      totalDuration: 30,
      words,
      energy: env,
    });
    expect(snapped.startTime).toBeLessThanOrEqual(5.45);
    expect(snapped.endTime).toBeGreaterThanOrEqual(24.3);
    expect(snapped.snappedToSentenceEnd).toBe(true);
  });
});

describe('Phase 2 — Auto-QA Engine & 1-Click Fixes', () => {
  it('detects loudness clipping, unsafe caption position, micro-gaps, and fixes all automatically', () => {
    const project = makeProject({
      aspectRatio: '9:16',
      clips: [
        makeClip({
          id: 'c1',
          startTime: 0,
          duration: 4,
          volume: 1.6,
          transitionOut: 'whip_pan',
        }),
        makeClip({
          id: 'c2',
          startTime: 4.18, // 180ms unintentional micro-gap
          duration: 4,
          volume: 1.0,
          transitionIn: 'glitch_cut',
          transitionOut: 'flash_burn',
        }),
        makeClip({
          id: 'sfx1',
          type: 'audio',
          trackId: 'A1',
          name: 'Whoosh SFX',
          startTime: 0.2,
          duration: 0.5,
          volume: 1.2, // too hot for SFX
        }),
      ],
      captionStyle: {
        ...DEFAULT_CAPTION_STYLE,
        showCaptions: true,
        positionY: 94, // buried under Reels/TikTok bottom bar
        faceSafePlacement: false,
      },
      captions: [
        makeWord('w1', 'Bir', 0.2, 0.5),
        makeWord('w2', 'iki', 4.5, 4.9), // 4s silence gap
      ],
    });

    const report = runEditQaAudit(project, 'tr');
    expect(report.items.length).toBe(6);
    expect(report.failCount + report.warnCount).toBeGreaterThanOrEqual(3);

    const singleFixed = applyEditQaFix(project, 'caption_safezone');
    expect(singleFixed.captionStyle.faceSafePlacement).toBe(true);
    expect(singleFixed.captionStyle.positionY).toBeLessThanOrEqual(82);

    const allFixed = applyAllEditQaFixes(project, 'tr');
    expect(allFixed.fixedIds.length).toBeGreaterThanOrEqual(3);
    expect(allFixed.report.failCount).toBe(0);
    const vClips = allFixed.project.clips.filter((c) => c.type === 'video');
    expect(vClips.length).toBeGreaterThan(0);
    expect(vClips.every((c) => c.volume <= 1.15)).toBe(true);
    const sfxClip = allFixed.project.clips.find((c) => c.name.includes('Whoosh SFX'));
    expect(sfxClip).toBeDefined();
    expect(sfxClip!.volume).toBeLessThanOrEqual(0.6);
  });

  it('compares V1 (not V2 overlay) against A1 for av_sync even when V2 is listed first', () => {
    const project = makeProject({
      tracks: [
        { id: 'V2', name: 'Overlay', type: 'video', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
        { id: 'V1', name: 'Video', type: 'video', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
        { id: 'A1', name: 'Ses 1', type: 'audio', muted: false, solo: false, locked: false, hidden: false, volume: 1, pan: 0 },
      ],
      clips: [
        makeClip({ id: 'v1_main', trackId: 'V1', type: 'video', startTime: 0, duration: 100, audioMuted: true }),
        makeClip({ id: 'a1_main', trackId: 'A1', type: 'audio', startTime: 0, duration: 100, volume: 1 }),
        makeClip({ id: 'v2_rep', trackId: 'V2', type: 'video', startTime: 40, duration: 26.26, audioMuted: true }),
      ],
    });
    const report = runEditQaAudit(project, 'tr');
    const av = report.items.find((i) => i.id === 'av_sync')!;
    expect(av.severity).toBe('pass');
    expect(av.metric).toBe('0.00s');
  });
});

describe('Phase 2 — Smith-Waterman Best-Take Selector', () => {
  it('computes high fuzzy similarity for Turkish phonetic/stem variants', () => {
    expect(takeWordSimilarity('yapay', 'yapay')).toBe(1);
    expect(takeWordSimilarity('kurguyu', 'kurgu')).toBeGreaterThan(0.6);
    const aln = smithWatermanAlign(['bugün', 'yeni', 'bir', 'video'], ['bugün', 'yeni', 'bir', 'video', 'çekiyoruz']);
    expect(aln.matchedUnitCount).toBe(4);
  });

  it('detects repeated takes in both script-free and script-guided modes and keeps the cleaner take', () => {
    const words: CaptionWord[] = [
      // Take 1 (stumbled hesitation within same clause, trailing off before restart)
      makeWord('t1_1', 'Bugün', 0.0, 0.4),
      makeWord('t1_2', 'video', 0.45, 0.8),
      makeWord('t1_3', 'kurgu', 1.15, 1.55), // 0.35s stumble hesitation
      makeWord('t1_4', 'hızını', 1.6, 2.0),
      // Pause between takes
      // Take 2 (clean & fluent)
      makeWord('t2_1', 'Bugün', 4.0, 4.3),
      makeWord('t2_2', 'video', 4.32, 4.6),
      makeWord('t2_3', 'kurgu', 4.62, 4.9),
      makeWord('t2_4', 'hızını', 4.92, 5.25),
      makeWord('t2_5', 'artırıyoruz.', 5.28, 5.7),
    ];

    const autoRes = selectBestTakes(words);
    expect(autoRes.cutWordCount).toBeGreaterThanOrEqual(3);
    expect(autoRes.updatedWords.find((w) => w.id === 't1_1')?.cut).toBe(true);
    expect(autoRes.updatedWords.find((w) => w.id === 't2_1')?.cut).not.toBe(true);

    const scriptRes = selectBestTakes(words, {
      scriptText: 'Bugün video kurgu hızını artırıyoruz.',
    });
    expect(scriptRes.cutWordCount).toBeGreaterThanOrEqual(3);
    expect(scriptRes.updatedWords.find((w) => w.id === 't2_5')?.cut).not.toBe(true);
  });
});

describe('Phase 2 — J/L-Cut & Beat-Snap Cut Commands', () => {
  it('creates audio overlap bridge clips for J-Cut and L-Cut seams', () => {
    const project = makeProject({
      clips: [
        makeClip({ id: 'v1', startTime: 0, duration: 5, sourceOffset: 0 }),
        makeClip({ id: 'v2', startTime: 5, duration: 5, sourceOffset: 10 }),
      ],
    });
    const jRes = applyJLCut(project, { mode: 'j_cut', overlapSec: 0.5 });
    expect(jRes.appliedSeams).toBe(1);
    const jAudio = jRes.project.clips.find((c) => c.name.startsWith('J-Cut:'));
    expect(jAudio).toBeDefined();
    expect(jAudio!.startTime).toBeCloseTo(4.5, 2);

    const lRes = applyJLCut(project, { mode: 'l_cut', overlapSec: 0.4 });
    expect(lRes.appliedSeams).toBe(1);
    const lAudio = lRes.project.clips.find((c) => c.name.startsWith('L-Cut:'));
    expect(lAudio).toBeDefined();
    expect(lAudio!.startTime).toBeGreaterThanOrEqual(4.9);
  });

  it('snaps sequential V1 cut seams to the nearest music beat within tolerance', () => {
    const project = makeProject({
      clips: [
        makeClip({ id: 'v1', startTime: 0, duration: 3.88, sourceOffset: 0 }),
        makeClip({ id: 'v2', startTime: 3.88, duration: 4.12, sourceOffset: 4 }),
      ],
    });
    const snapped = applyBeatSnapCuts(project, {
      beatTimesSec: [1.0, 2.0, 3.0, 4.0, 5.0],
      maxSnapWindowSec: 0.25,
    });
    expect(snapped.snappedCuts).toBe(1);
    const c1 = snapped.project.clips.find((c) => c.id === 'v1')!;
    const c2 = snapped.project.clips.find((c) => c.id === 'v2')!;
    expect(c1.duration).toBeCloseTo(4.0, 2);
    expect(c2.startTime).toBeCloseTo(4.0, 2);
  });
});

describe('Phase 3 — Content Type Classifier & Screen Cursor Tracking', () => {
  it('classifies talking_head, podcast (multi-face), and screen recordings accurately', () => {
    const screen = classifyVideoContentType(
      Array.from({ length: 12 }, () => ({ faceCount: 0, faceAreas: [], faceCenterXs: [] }))
    );
    expect(screen.contentType).toBe('screen');

    const podcast = classifyVideoContentType(
      Array.from({ length: 12 }, () => ({
        faceCount: 2,
        faceAreas: [0.06, 0.06],
        faceCenterXs: [0.28, 0.72],
      }))
    );
    expect(podcast.contentType).toBe('podcast');

    const talking = classifyVideoContentType(
      Array.from({ length: 12 }, () => ({
        faceCount: 1,
        faceAreas: [0.14],
        faceCenterXs: [0.5],
      }))
    );
    expect(talking.contentType).toBe('talking_head');
  });

  it('tracks small cursor motion while rejecting full-screen scroll flashes', () => {
    const w = 160;
    const h = 90;
    const base = new Uint8Array(w * h).fill(100);
    const moved = new Uint8Array(base);
    // Draw a small 8x8 cursor patch around (120, 30) -> xNorm ~0.75, yNorm ~0.33
    for (let y = 26; y < 34; y++) {
      for (let x = 116; x < 124; x++) {
        moved[y * w + x] = 240;
      }
    }
    const cursorHit = detectCursorPointFromLuma(base, moved, w, h, 0.5, 0.5);
    expect(cursorHit.detected).toBe(true);
    expect(cursorHit.xNorm).toBeGreaterThan(0.65);
    expect(cursorHit.yNorm).toBeLessThan(0.45);

    // Full-screen flash (>22% pixels changed) must be ignored
    const flashed = new Uint8Array(w * h).fill(220);
    const flashHit = detectCursorPointFromLuma(base, flashed, w, h, 0.75, 0.33);
    expect(flashHit.detected).toBe(false);
    expect(flashHit.xNorm).toBe(0.75);

    const kfs = cursorSamplesToKeyframes(
      smoothCursorSamples([
        { t: 0, xNorm: 0.2, yNorm: 0.5, detected: true },
        { t: 1, xNorm: 0.8, yNorm: 0.4, detected: true },
      ])
    );
    expect(kfs.length).toBe(2);
    expect(kfs[0].focalX).toBeLessThan(0);
    expect(kfs[1].focalX).toBeGreaterThan(0);
  });
});

describe('Phase 3 — Viral Red-Flag Rubric, 2-Line Hook & Reference Style Cloning', () => {
  it('penalizes non-standalone opener red flags and builds complementary 2-line hooks', () => {
    const flagged = detectStandaloneRedFlags('Az önce dediğim gibi bundan sonra bunu yaptık', 'tr');
    expect(flagged.penalty).toBeGreaterThan(0);
    expect(flagged.flags.length).toBeGreaterThan(0);

    const clean = detectStandaloneRedFlags('Günde 3 saat kazandıran kurgu tekniğini keşfettik.', 'tr');
    expect(clean.penalty).toBe(0);

    const hooks = buildComplementaryHookLines(
      'Kurgu Hızını 3 Kat Artıran Sır',
      'Herkes aynı hatayı yapıyor ama doğru ayar saniyeler içinde bitiriyor.',
      'tr'
    );
    expect(hooks.hookLine1.length).toBeGreaterThan(3);
    expect(hooks.hookLine2.length).toBeGreaterThan(3);
    expect(hooks.hookLine1).not.toBe(hooks.hookLine2);
  });

  it('applies viral clip with 2-line Hook overlay and enables faceSafePlacement by default', () => {
    const asset: MediaAsset = {
      id: 'asset_1',
      name: 'source.mp4',
      type: 'video',
      url: 'blob:test',
      duration: 60,
      width: 1920,
      height: 1080,
      sizeBytes: 1024 * 1024,
      waveform: [],
    };
    const cand: ViralClipCandidate = {
      id: 'vc_1',
      assetId: 'asset_1',
      assetIndex: 0,
      startTime: 10,
      endTime: 30,
      durationSec: 20,
      title: 'Kurgu Sırları',
      hookHeadline: 'KURGU HIZINI ARTIR',
      hookLine1: 'KURGU HIZINI ARTIR',
      hookLine2: '3 saniyede farkı gör',
      reason: 'High energy',
      viralScore: 92,
      audioEnergyScore: 90,
      raisedVoiceScore: 85,
      dialogueScore: 88,
      peakDbDelta: 7,
      transcriptExcerpt: 'Kurgu hızını üç kat artıran bu yöntem harika çalışıyor.',
      suggestedLayout: 'auto_speaker',
      scoredBy: 'test',
    };
    const next = applyViralClipToProject(makeProject(), cand, asset, {
      layout: 'auto_speaker',
      includeHookCard: true,
      showSafeZones: true,
      lang: 'tr',
    });
    expect(next.aspectRatio).toBe('9:16');
    expect(next.captionStyle.presetId).toBe('v_green_box');
    expect(next.captionStyle.faceSafePlacement).toBe(true);
    const hookClip = next.clips.find((c) => c.type === 'text');
    expect(hookClip?.textConfig?.content).toBe('KURGU HIZINI ARTIR');
    expect(hookClip?.textConfig?.subtext).toBe('3 saniyede farkı gör');
  });

  it('normalizes a cloned AI Style Recipe into a preset and applies it across V1 and captions', () => {
    const preset = normalizeClonedRecipeToPreset(
      {
        name: 'Hormozi Fast Reels',
        pacing: 'fast',
        avgCutDurationSec: 1.8,
        zoomPulse: 1.08,
        sfxDensity: 'rich',
        color: { lut: 'teal_orange', contrast: 15, saturation: 10 },
        captionStyle: {
          textColor: '#FFFFFF',
          activeColor: '#FACC15',
          wordsPerLine: 2,
          positionY: 74,
        },
      },
      { fallbackName: 'Ref Style', providerUsed: 'gemini' }
    );
    expect(preset.styleRecipe?.pacing).toBe('fast');
    expect(preset.color.lut).toBe('teal_orange');

    const applied = applyStyleRecipeToProject(makeProject(), preset);
    expect(applied.clips[0].color.lut).toBe('teal_orange');
    expect(applied.captionStyle.activeColor).toBe('#FACC15');
    expect(applied.captionStyle.wordsPerLine).toBe(2);
    expect(applied.captionStyle.faceSafePlacement).toBe(true);
  });
});
