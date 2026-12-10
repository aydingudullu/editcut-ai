import { describe, expect, it } from 'vitest';
import {
  anticipateSpeakerTransitions,
  classifySpeakerTransition,
  computeHeadNoddingDamping,
  evaluateCropFocalAtTime,
  evaluateSpeakerSwitchCandidate,
  quinticEaseInOut,
  resmoothFocalTrack,
  suppressFlipFlopSpeakerIslands,
  thinFocalTrackToEditableKeyframes,
} from '../faceTrackingEngine';
import { buildFaceIndex, buildTrackToPersonIdMap } from '../faceIdentity';
import { normalizeOllamaBaseUrl } from '../ollamaClient';
import {
  groupCaptionWordsForDubbing,
  resolveDubSegmentConfig,
} from '../dubbingCatalog';
import {
  computeCropMediaPan,
  computeSmartSubtitleFrame,
  wrapSubtitleWidthsBalanced,
} from '../compositor';
import { DEFAULT_CAPTION_STYLE, DEFAULT_CROP_FRAME } from '../../types/studio';
import type { CameraTrackKeyframe, CaptionWord, SpeakerProfile } from '../../types/studio';

describe('faceTrackingEngine: pan-vs-cut & anti-flip-flop', () => {
  it('classifies close speaker shifts as smooth pan and far shifts as clean cut', () => {
    expect(classifySpeakerTransition(0.42, 0.36, 0.56, 0.36, 0.22)).toBe('pan');
    expect(classifySpeakerTransition(0.24, 0.36, 0.78, 0.36, 0.22)).toBe('cut');
    // Respects custom tighter or wider threshold
    expect(classifySpeakerTransition(0.4, 0.36, 0.55, 0.36, 0.1)).toBe('cut');
    expect(classifySpeakerTransition(0.3, 0.36, 0.6, 0.36, 0.35)).toBe('pan');
  });

  it('suppresses brief A->B->A flip-flop speaker islands while preserving sustained speaker turns', () => {
    // 0..2.0s: speaker 0, 2.25..2.75s (0.5s glitch): speaker 1, 3.0..5.0s: speaker 0, 5.25..8.0s (2.75s real turn): speaker 1
    const times: number[] = [];
    const ids: number[] = [];
    for (let t = 0; t <= 8.0; t += 0.25) {
      times.push(Number(t.toFixed(2)));
      if (t >= 2.25 && t <= 2.75) ids.push(1);
      else if (t >= 5.25) ids.push(1);
      else ids.push(0);
    }

    const cleaned = suppressFlipFlopSpeakerIslands(times, ids, 1.0);
    for (let i = 0; i < times.length; i++) {
      if (times[i] <= 5.0) {
        expect(cleaned[i]).toBe(0);
      } else {
        expect(cleaned[i]).toBe(1);
      }
    }
  });

  it('preserves smooth glide across close speaker pans in resmoothFocalTrack instead of tripod-locking them flat', () => {
    const raw: CameraTrackKeyframe[] = [];
    // 0..1.75s speaker 0 at targetNormX=0.40, then close pan to speaker 1 at targetNormX=0.56 (isSceneCut: false)
    for (let i = 0; i <= 16; i++) {
      const time = i * 0.25;
      const isSecond = time >= 2.0;
      const targetNormX = isSecond ? 0.56 : 0.4;
      raw.push({
        time,
        focalX: Number(((0.5 - targetNormX) * 2).toFixed(3)),
        focalY: 0,
        targetNormX,
        targetNormY: 0.35,
        zoom: 1.25,
        activeSpeakerId: isSecond ? 1 : 0,
        faces: [],
        isSceneCut: false,
      });
    }

    const smoothed = resmoothFocalTrack(raw, 'balanced', undefined, '9:16');
    const startX = smoothed[0].targetNormX ?? 0.5;
    // Frame right after speaker handoff (t=2.25s, index 9) should be smoothly mid-pan between 0.40 and 0.56
    const panMidX = smoothed[9].targetNormX ?? 0.5;
    const endX = smoothed[smoothed.length - 1].targetNormX ?? 0.5;

    expect(startX).toBeCloseTo(0.4, 2);
    expect(endX).toBeGreaterThan(0.52);
    expect(panMidX).toBeGreaterThan(0.41);
    expect(panMidX).toBeLessThan(0.555);
  });

  it('snaps cleanly on far editorial cuts (isSceneCut: true)', () => {
    const raw: CameraTrackKeyframe[] = [
      { time: 0.0, focalX: 0.56, focalY: 0, targetNormX: 0.22, targetNormY: 0.35, zoom: 1.2, activeSpeakerId: 0, faces: [], isSceneCut: false },
      { time: 0.5, focalX: 0.56, focalY: 0, targetNormX: 0.22, targetNormY: 0.35, zoom: 1.2, activeSpeakerId: 0, faces: [], isSceneCut: false },
      { time: 1.0, focalX: -0.56, focalY: 0, targetNormX: 0.78, targetNormY: 0.35, zoom: 1.2, activeSpeakerId: 1, faces: [], isSceneCut: true },
      { time: 1.5, focalX: -0.56, focalY: 0, targetNormX: 0.78, targetNormY: 0.35, zoom: 1.2, activeSpeakerId: 1, faces: [], isSceneCut: false },
    ];

    const smoothed = resmoothFocalTrack(raw, 'cinematic', undefined, '9:16');
    expect(smoothed[1].targetNormX).toBeCloseTo(0.22, 2);
    expect(smoothed[2].targetNormX).toBeCloseTo(0.78, 2);
    expect(smoothed[2].isSceneCut).toBe(true);
  });

  it('produces minimum-jerk quintic S-curve easing (0 velocity/accel at endpoints)', () => {
    expect(quinticEaseInOut(0)).toBe(0);
    expect(quinticEaseInOut(0.5)).toBeCloseTo(0.5, 5);
    expect(quinticEaseInOut(1)).toBe(1);
    expect(quinticEaseInOut(0.25)).toBeCloseTo(1 - quinticEaseInOut(0.75), 5);
    expect(quinticEaseInOut(0.1)).toBeLessThan(0.02);
    expect(quinticEaseInOut(0.9)).toBeGreaterThan(0.98);
  });

  it('anticipates confirmed speaker switches by 1-2 frames when incoming speaker already led', () => {
    const times = [0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75];
    // Confirmed switch happened at index 5 (t=1.25s), after speaker 1 already started leading at index 3-4
    const speakerIds = [0, 0, 0, 0, 0, 1, 1, 1];
    const scores: Record<string, number> = {
      '3:0': 0.15,
      '3:1': 0.52,
      '4:0': 0.12,
      '4:1': 0.65,
    };
    const anticipated = anticipateSpeakerTransitions(
      times,
      speakerIds,
      (idx, spk) => scores[`${idx}:${spk}`] ?? (spk === 0 ? 0.6 : 0.1),
      2
    );
    expect(anticipated[2]).toBe(0);
    expect(anticipated[3]).toBe(1);
    expect(anticipated[4]).toBe(1);
    expect(anticipated[5]).toBe(1);
  });

  it('dampens nodding/head-moving listeners and keeps camera locked while current speaker keeps talking', () => {
    // Pixel-diff nodding listener without landmarker gets heavily suppressed
    expect(computeHeadNoddingDamping(0.22, false, 0.4)).toBeLessThan(0.35);
    // Landmarker nodding with weak mouth activity gets damped; real talking stays near 1.0
    expect(computeHeadNoddingDamping(0.22, true, 0.18)).toBeLessThan(0.75);
    expect(computeHeadNoddingDamping(0.02, true, 0.65)).toBe(1);

    // While current speaker is still actively speaking, a nodding listener MUST NOT steal focus
    const noddingBlocked = evaluateSpeakerSwitchCandidate({
      mode: 'hybrid',
      ignoreHeadNodding: true,
      holdExpired: true,
      currentScore: 0.36,
      challengerScore: 0.52,
      challengerHeadMotion: 0.18,
      diarizationAvailable: false,
      diarizedMatchesCurrent: false,
      diarizedMatchesChallenger: false,
    });
    expect(noddingBlocked.allowChallenge).toBe(false);

    // In diarization_priority mode, camera stays locked on the diarized speaker and switches cleanly when diarization changes
    const stayOnDiarized = evaluateSpeakerSwitchCandidate({
      mode: 'diarization_priority',
      ignoreHeadNodding: true,
      holdExpired: true,
      currentScore: 0.2,
      challengerScore: 0.72,
      challengerHeadMotion: 0.02,
      diarizationAvailable: true,
      diarizedMatchesCurrent: true,
      diarizedMatchesChallenger: false,
    });
    expect(stayOnDiarized.allowChallenge).toBe(false);

    const switchToNewDiarized = evaluateSpeakerSwitchCandidate({
      mode: 'diarization_priority',
      ignoreHeadNodding: true,
      holdExpired: true,
      currentScore: 0.15,
      challengerScore: 0.45,
      challengerHeadMotion: 0.03,
      diarizationAvailable: true,
      diarizedMatchesCurrent: false,
      diarizedMatchesChallenger: true,
    });
    expect(switchToNewDiarized.allowChallenge).toBe(true);
    expect(switchToNewDiarized.speedMultiplier).toBeGreaterThan(1);
  });

  it('keeps stationary plateau rock-solid before a pan and smoothly moves after scene cuts without jumping', () => {
    // 0..1.75s stationary at x=0.30, 2.0..2.75s smooth pan to x=0.52, 3.0s scene cut to x=0.75, 3.25..4.0s smooth drift to x=0.80
    const dense: CameraTrackKeyframe[] = [
      { time: 0.0, focalX: 0.4, focalY: 0, targetNormX: 0.3, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 1, faces: [], isSceneCut: false, transitionType: 'smooth' },
      { time: 0.5, focalX: 0.4, focalY: 0, targetNormX: 0.3, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 1, faces: [], isSceneCut: false, transitionType: 'smooth' },
      { time: 1.0, focalX: 0.4, focalY: 0, targetNormX: 0.3, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 1, faces: [], isSceneCut: false, transitionType: 'smooth' },
      { time: 1.5, focalX: 0.4, focalY: 0, targetNormX: 0.3, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 1, faces: [], isSceneCut: false, transitionType: 'smooth' },
      { time: 2.0, focalX: 0.3, focalY: 0, targetNormX: 0.35, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 2, faces: [], isSceneCut: false, transitionType: 'smooth' },
      { time: 2.5, focalX: 0.1, focalY: 0, targetNormX: 0.45, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 2, faces: [], isSceneCut: false, transitionType: 'smooth' },
      { time: 2.75, focalX: -0.04, focalY: 0, targetNormX: 0.52, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 2, faces: [], isSceneCut: false, transitionType: 'smooth' },
      { time: 3.0, focalX: -0.5, focalY: 0, targetNormX: 0.75, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 3, faces: [], isSceneCut: true, transitionType: 'smooth' },
      { time: 3.5, focalX: -0.56, focalY: 0, targetNormX: 0.78, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 3, faces: [], isSceneCut: false, transitionType: 'smooth' },
      { time: 4.0, focalX: -0.6, focalY: 0, targetNormX: 0.8, targetNormY: 0.35, zoom: 1.0, activeSpeakerId: 3, faces: [], isSceneCut: false, transitionType: 'smooth' },
    ];

    const thinned = thinFocalTrackToEditableKeyframes(dense);
    const crop = { ...DEFAULT_CROP_FRAME, trackingMode: 'active_speaker' as const, focalTrack: thinned };

    // Before t=1.5s plateau MUST stay locked at 0.30 (no premature pre-pan drift!)
    expect(evaluateCropFocalAtTime(crop, 0.75).targetNormX).toBeCloseTo(0.3, 3);
    expect(evaluateCropFocalAtTime(crop, 1.45).targetNormX).toBeCloseTo(0.3, 3);

    // Right before cut (t=2.95s) holds previous speaker cleanly; AT cut (t=3.0s) snaps cleanly to 0.75
    expect(evaluateCropFocalAtTime(crop, 2.95).targetNormX).toBeCloseTo(0.52, 2);
    expect(evaluateCropFocalAtTime(crop, 3.0).targetNormX).toBeCloseTo(0.75, 2);

    // Immediately AFTER cut (t=3.25s) MUST interpolate smoothly between 0.75 and 0.78 (no freeze-then-teleport!)
    const afterCutMid = evaluateCropFocalAtTime(crop, 3.25).targetNormX ?? 0;
    expect(afterCutMid).toBeGreaterThan(0.755);
    expect(afterCutMid).toBeLessThan(0.775);
  });

  it('centers tracked faces pixel-accurately in compositor across zooms and aspect ratios', () => {
    // 16:9 source (1920x1080) inside 9:16 canvas (1080x1920) at effZoom = 1.2
    const width = 1080;
    const height = 1920;
    const mediaW = 1920;
    const mediaH = 1080;
    const scaleFactor = Math.max(width / mediaW, height / mediaH);
    const drawW = mediaW * scaleFactor;
    const drawH = mediaH * scaleFactor;
    const effZoom = 1.2;
    const targetNormX = 0.28;
    const targetNormY = 0.42;
    const targetAnchorY = 0.35;

    const { mediaPanX, mediaPanY } = computeCropMediaPan({
      width,
      height,
      drawW,
      drawH,
      effZoom,
      targetNormX,
      targetNormY,
      effFocalX: 0,
      effFocalY: 0,
      targetAnchorY,
      useOverflowPan: true,
    });

    const drawX = (width - drawW) / 2 + mediaPanX;
    const drawY = (height - drawH) / 2 + mediaPanY;
    const screenX = width / 2 + (drawX + targetNormX * drawW - width / 2) * effZoom;
    const screenY = height / 2 + (drawY + targetNormY * drawH - height / 2) * effZoom;

    expect(screenX).toBeCloseTo(width * 0.5, 1);
    expect(screenY).toBeCloseTo(height * targetAnchorY, 1);
  });

  it('maps raw track IDs to the exact screen-time-sorted faceIndex person IDs for voice fusion', () => {
    // Track 1 (cluster 0) appears 3 times; Track 2 (cluster 1) appears 6 times -> Track 2 MUST be face_1!
    const samples = [
      ...Array.from({ length: 3 }, (_, i) => ({ t: i * 0.3, trackId: 1, x: 0.15, y: 0.2, w: 0.15, h: 0.2, mouth: 0.1 })),
      ...Array.from({ length: 6 }, (_, i) => ({ t: i * 0.3, trackId: 2, x: 0.65, y: 0.2, w: 0.15, h: 0.2, mouth: 0.5 })),
    ];
    const trackPerson = new Map<number, number>([
      [1, 0],
      [2, 1],
    ]);
    const idx = buildFaceIndex(samples, trackPerson, 0.3, 'geometry', 'tr');
    const trackToPerson = buildTrackToPersonIdMap(samples, trackPerson, 0.3);

    expect(idx.people[0].id).toBe('face_1');
    expect(idx.people[0].position).toBe('right');
    expect(trackToPerson.get(2)).toBe('face_1');
    expect(trackToPerson.get(1)).toBe('face_2');
  });
});

describe('ollamaClient: remote server IP:Port normalization', () => {
  it('normalizes bare IPs, custom ports, and HTTPS tunnel URLs cleanly', () => {
    expect(normalizeOllamaBaseUrl('192.168.1.50')).toBe('http://192.168.1.50:11434');
    expect(normalizeOllamaBaseUrl('192.168.1.50:11435')).toBe('http://192.168.1.50:11435');
    expect(normalizeOllamaBaseUrl('http://10.0.0.8/')).toBe('http://10.0.0.8:11434');
    expect(normalizeOllamaBaseUrl('https://my-gpu.trycloudflare.com/')).toBe('https://my-gpu.trycloudflare.com');
  });
});

describe('dubbingCatalog: segment grouping & per-segment voice/tone precedence', () => {
  it('groups caption words by speaker turns and resolves segment override > speaker > auto > global', () => {
    const words: CaptionWord[] = [
      { id: '1', text: 'Merhaba', startTime: 0.0, endTime: 0.5, censored: false, speakerId: 'spk_1' },
      { id: '2', text: 'dünya.', startTime: 0.55, endTime: 1.0, censored: false, speakerId: 'spk_1' },
      { id: '3', text: 'Harika', startTime: 1.2, endTime: 1.6, censored: false, speakerId: 'spk_2' },
      { id: '4', text: 'haber!', startTime: 1.65, endTime: 2.1, censored: false, speakerId: 'spk_2' },
    ];
    const segments = groupCaptionWordsForDubbing(words);
    expect(segments).toHaveLength(2);
    expect(segments[0].speakerId).toBe('spk_1');
    expect(segments[1].speakerId).toBe('spk_2');

    const spk1: SpeakerProfile = {
      id: 'spk_1',
      name: 'Sunucu',
      color: '#3B82F6',
      dubProvider: 'edge',
      dubVoiceId: 'tr-TR-EmelNeural',
      dubEmotion: 'serious',
      dubTone: 'deep',
    };

    const defaults = {
      provider: 'edge' as const,
      model: 'tr-TR-AhmetNeural',
      voiceName: 'Kore' as const,
      tone: 'normal' as const,
      emotion: 'neutral' as const,
      edgeVoiceId: 'tr-TR-AhmetNeural',
      openaiVoiceId: 'coral',
    };
    const pools = {
      gemini: new Map([['spk_1', 'Kore' as const], ['spk_2', 'Charon' as const]]),
      edge: new Map([['spk_1', 'tr-TR-AhmetNeural'], ['spk_2', 'tr-TR-EmelNeural']]),
      openai: new Map([['spk_1', 'coral'], ['spk_2', 'ash']]),
      eleven: new Map([['spk_1', 'v1'], ['spk_2', 'v2']]),
    };

    const fromSpeaker = resolveDubSegmentConfig({
      segment: segments[0],
      speaker: spk1,
      autoMultiSpeaker: true,
      defaults,
      pools,
    });
    expect(fromSpeaker.edgeVoiceId).toBe('tr-TR-EmelNeural');
    expect(fromSpeaker.emotion).toBe('serious');
    expect(fromSpeaker.tone).toBe('deep');

    const fromSegment = resolveDubSegmentConfig({
      segment: segments[0],
      segmentOverride: {
        provider: 'openai',
        voiceId: 'onyx',
        emotion: 'dramatic',
        tone: 'bright',
      },
      speaker: spk1,
      autoMultiSpeaker: true,
      defaults,
      pools,
    });
    expect(fromSegment.provider).toBe('openai');
    expect(fromSegment.openaiVoiceId).toBe('onyx');
    expect(fromSegment.emotion).toBe('dramatic');
    expect(fromSegment.tone).toBe('bright');
  });
});

describe('compositor: smart aspect-ratio-aware subtitle layout', () => {
  it('adapts font scale, safe horizontal margins, and lower-third anchor for 9:16 vertical screens vs 16:9', () => {
    const portrait = computeSmartSubtitleFrame(1080, 1920, DEFAULT_CAPTION_STYLE, false);
    const landscape = computeSmartSubtitleFrame(1920, 1080, DEFAULT_CAPTION_STYLE, false);

    expect(portrait.isPortrait).toBe(true);
    expect(landscape.isPortrait).toBe(false);
    // Horizontal safe zone is strictly symmetric around width/2
    expect(portrait.centerX).toBe(540);
    expect(portrait.safeMarginX * 2 + portrait.maxTextWidth).toBe(1080);
    // Portrait scales font down relative to 16:9 so lines don't blow past vertical margins
    expect(portrait.baseFontPx).toBeLessThan(landscape.baseFontPx);
    // Default landscape positionY (80%) is gently lifted into the 9:16 safe zone (~77%, well above TikTok/Reels bottom UI)
    expect(portrait.anchorY / 1920).toBeLessThan(0.79);
    expect(portrait.anchorY).toBeGreaterThanOrEqual(portrait.safeTopY);
    expect(portrait.anchorY).toBeLessThanOrEqual(portrait.safeBottomY);
  });

  it('wraps overflowing subtitle words into visually balanced centered rows within safe maxTextWidth', () => {
    // 4 words that exceed 9:16 maxTextWidth=560 when on 1 row -> should split evenly 2+2 instead of 3+1
    const rows = wrapSubtitleWidthsBalanced([160, 170, 165, 155], 14, 560);
    expect(rows).toHaveLength(2);
    expect(rows[0].indices).toEqual([0, 1]);
    expect(rows[1].indices).toEqual([2, 3]);
    expect(rows[0].width).toBeLessThanOrEqual(560);
    expect(rows[1].width).toBeLessThanOrEqual(560);
  });
});
