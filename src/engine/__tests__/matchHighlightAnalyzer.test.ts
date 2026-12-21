import { describe, it, expect } from 'vitest';
import {
  detectHighlightsFromHarfiyenTranscript,
  selectAnalysisClipFromV1,
  snapHighlightWindowToTranscriptBoundaries,
} from '../matchHighlightAnalyzer';
import {
  buildLocalAutoEditPlan,
  remapCaptionsToCutRanges,
} from '../trailerTemplateEngine';
import type { CaptionWord, MediaAsset } from '../../types/studio';

function makeWords(text: string, startSec: number, stepSec = 0.5, gapAfter = 0): CaptionWord[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  return tokens.map((tok, i) => {
    const startTime = Number((startSec + i * stepSec).toFixed(2));
    const endTime = Number((startTime + Math.max(0.2, stepSec - 0.08) + (i === tokens.length - 1 ? 0 : 0)).toFixed(2));
    return {
      id: `w_${startSec}_${i}_${tok}`,
      text: tok,
      startTime,
      endTime: i === tokens.length - 1 && gapAfter > 0 ? Number((startTime + 0.35).toFixed(2)) : endTime,
      cut: false,
      censored: false,
    };
  });
}

describe('snapHighlightWindowToTranscriptBoundaries', () => {
  it('snaps startTime backward to sentence start and endTime forward to sentence end', () => {
    const words: CaptionWord[] = [
      ...makeWords('Oyun orta alanda kuruldu.', 10.0, 0.5),
      ...makeWords('Hizli atak basladi ve ceza sahasina girdi.', 14.0, 0.5),
      ...makeWords('Vurdu ve top aglarda!', 19.0, 0.5),
      ...makeWords('Tribunler ayakta seviniyor.', 23.0, 0.5),
    ];

    const snapped = snapHighlightWindowToTranscriptBoundaries(15.2, 20.1, words, 120);
    // Backward snaps to "Hizli" (14.0 - 0.25 = 13.75) after sentence ending "kuruldu."
    expect(snapped.startTime).toBeLessThanOrEqual(14.0);
    expect(snapped.startTime).toBeGreaterThanOrEqual(13.5);
    // Forward snaps past "aglarda!" (endTime ~20.92 + 0.4 = 21.32)
    expect(snapped.endTime).toBeGreaterThanOrEqual(21.0);
    expect(snapped.endTime).toBeLessThan(23.0);
  });

  it('snaps backward across a natural pause gap >= 0.45s', () => {
    const words: CaptionWord[] = [
      { id: 'a1', text: 'topu', startTime: 4.0, endTime: 4.4, cut: false, censored: false },
      { id: 'a2', text: 'aldi', startTime: 4.5, endTime: 4.9, cut: false, censored: false },
      // 0.8s natural pause
      { id: 'a3', text: 'simdi', startTime: 5.7, endTime: 6.1, cut: false, censored: false },
      { id: 'a4', text: 'sut', startTime: 6.2, endTime: 6.6, cut: false, censored: false },
      { id: 'a5', text: 'cekıyor.', startTime: 6.7, endTime: 7.2, cut: false, censored: false },
    ];

    const snapped = snapHighlightWindowToTranscriptBoundaries(6.3, 6.8, words, 60);
    expect(snapped.startTime).toBeCloseTo(5.45, 2);
    expect(snapped.endTime).toBeCloseTo(7.6, 2);
  });

  it('clamps boundaries inside [0, maxDurationSec] and handles empty captions', () => {
    const empty = snapHighlightWindowToTranscriptBoundaries(-3, 250, [], 100);
    expect(empty.startTime).toBe(0);
    expect(empty.endTime).toBe(100);

    const words = makeWords('Mac bitti.', 98.0, 0.5);
    const clamped = snapHighlightWindowToTranscriptBoundaries(96.0, 99.8, words, 100);
    expect(clamped.startTime).toBeGreaterThanOrEqual(0);
    expect(clamped.endTime).toBeLessThanOrEqual(100);
  });
});

describe('detectHighlightsFromHarfiyenTranscript', () => {
  it('detects goals, penalties, red cards, yellow cards, fouls, big saves, and woodwork', () => {
    const captions: CaptionWord[] = [
      ...makeWords('Harika vurdu ve GOOOL top aglarda muhtesem gol oldu!', 60, 0.5),
      ...makeWords('Hakem beyaz noktayi gosterdi penalti karari cikti!', 180, 0.5),
      ...makeWords('Cok sert mudahale hakem kirmizi kart gosterdi oyundan atildi.', 300, 0.5),
      ...makeWords('Tehlikeli bolgede faul hakem sari kart verdi.', 420, 0.5),
      ...makeWords('Ceza sahasi disinda kritik faul serbest vurus kazanildi.', 540, 0.5),
      ...makeWords('Kaleci muthis kurtardi inanilmaz kurtaris parmak ucuyla celdi.', 660, 0.5),
      ...makeWords('Sert sut ust direkten dondu sanssiz an!', 780, 0.5),
    ];

    const rms = new Array(850).fill(0.2);
    const hits = detectHighlightsFromHarfiyenTranscript(captions, rms, 850);
    const types = new Set(hits.map((h) => h.eventType));

    expect(types.has('goal')).toBe(true);
    expect(types.has('penalty')).toBe(true);
    expect(types.has('red_card')).toBe(true);
    expect(types.has('yellow_card')).toBe(true);
    expect(types.has('foul')).toBe(true);
    expect(types.has('big_save')).toBe(true);
    expect(types.has('woodwork')).toBe(true);
  });

  it('does not misclassify missed goals or offsides as goal events', () => {
    const captions: CaptionWord[] = [
      ...makeWords('Inanilmaz gol kacti top auta gitti cok yazik oldu.', 30, 0.5),
      ...makeWords('Top aglara gitti ama bayrak havada ofsayt gol sayilmadi.', 120, 0.5),
    ];
    const hits = detectHighlightsFromHarfiyenTranscript(captions, [], 200);
    expect(hits.filter((h) => h.eventType === 'goal')).toHaveLength(0);
  });

  it('skips replay-chatter duplicates within 75s of an earlier goal', () => {
    const captions: CaptionWord[] = [
      ...makeWords('Vurdu ve GOOOL top aglarda muhtesem gol!', 100, 0.5),
      ...makeWords('Tekrar izliyoruz yavas cekimde harika kurtaris ve gol tekrari!', 130, 0.5),
    ];
    const hits = detectHighlightsFromHarfiyenTranscript(captions, [], 250);
    const goals = hits.filter((h) => h.eventType === 'goal');
    const saves = hits.filter((h) => h.eventType === 'big_save');
    expect(goals).toHaveLength(1);
    expect(saves).toHaveLength(0);
  });
});

describe('highlight reel hard cuts and caption remapping', () => {
  it('keeps only captions overlapping cut ranges and shifts timestamps to the new timeline', () => {
    const captions: CaptionWord[] = [
      { id: 'c1', text: 'Erken', startTime: 10, endTime: 11, cut: false, censored: false },
      { id: 'c2', text: 'Gol!', startTime: 102, endTime: 103, cut: false, censored: false },
      { id: 'c3', text: 'Orta', startTime: 300, endTime: 301, cut: false, censored: false },
      { id: 'c4', text: 'Kesildi', startTime: 104, endTime: 105, cut: true, censored: false },
      { id: 'c5', text: 'Kart!', startTime: 505, endTime: 506, cut: false, censored: false },
    ];
    const remapped = remapCaptionsToCutRanges(captions, [
      { srcStart: 100, srcEnd: 120, destStart: 0, speed: 1 },
      { srcStart: 500, srcEnd: 520, destStart: 20, speed: 1 },
    ]);

    expect(remapped.map((w) => w.text)).toEqual(['Gol!', 'Kart!']);
    expect(remapped[0].startTime).toBeCloseTo(2, 2);
    expect(remapped[0].endTime).toBeCloseTo(3, 2);
    expect(remapped[1].startTime).toBeCloseTo(25, 2);
    expect(remapped[1].endTime).toBeCloseTo(26, 2);

    // Never falls back to returning full match captions when nothing overlaps
    expect(
      remapCaptionsToCutRanges(captions, [
        { srcStart: 900, srcEnd: 920, destStart: 0, speed: 1 },
      ])
    ).toEqual([]);
  });

  it('uses hard cuts (none) with zero fade/dissolve in match_highlights plan', () => {
    const asset: MediaAsset = {
      id: 'vid_1',
      name: 'match.mp4',
      type: 'video',
      url: 'blob:test',
      duration: 5400,
      width: 1920,
      height: 1080,
      sizeBytes: 1024,
      waveform: [],
    };
    const plan = buildLocalAutoEditPlan({
      templateId: 'match_highlights',
      prompt: 'maç özeti',
      targetDurationSec: 180,
      pacing: 'balanced',
      includeTitleCards: true,
      assets: [asset],
      lang: 'tr',
    });

    expect(plan.shots.length).toBeGreaterThan(0);
    for (const shot of plan.shots) {
      expect(shot.transitionIn).toBe('none');
      expect(shot.transitionOut).toBe('none');
    }
  });

  it('always honors the trimmed/cut V1 timeline clip instead of expanding to the full source asset', () => {
    const asset: MediaAsset = {
      id: 'vid_full',
      name: 'full_match.mp4',
      type: 'video',
      url: 'blob:test',
      duration: 5400,
      width: 1920,
      height: 1080,
      sizeBytes: 4096,
      waveform: [],
    };
    const makeClip = (id: string, startTime: number, sourceOffset: number, duration: number) => ({
      id,
      assetId: asset.id,
      trackId: 'V1',
      name: id,
      type: 'video' as const,
      startTime,
      duration,
      sourceOffset,
      sourceDuration: 5400,
      color: {
        exposure: 0,
        contrast: 0,
        saturation: 0,
        temperature: 0,
        tint: 0,
        highlights: 0,
        shadows: 0,
        whites: 0,
        blacks: 0,
        clarity: 0,
        vibrance: 0,
        vignette: 0,
        sharpness: 0,
        grain: 0,
        fade: 0,
        lut: 'rec709' as const,
      },
      speed: 1,
      speedRamp: 'constant' as const,
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false },
      transitionIn: 'none' as const,
      transitionOut: 'none' as const,
      fadeIn: 0,
      fadeOut: 0,
      volume: 1,
      audioFadeIn: 0,
      audioFadeOut: 0,
    });

    const firstHalf = makeClip('half1', 0, 0, 2700);
    expect(selectAnalysisClipFromV1([firstHalf], [asset], asset, 5400)).toBe(firstHalf);

    const secondHalf = makeClip('half2', 0, 2700, 2700);
    expect(selectAnalysisClipFromV1([secondHalf], [asset], asset, 5400)).toBe(secondHalf);

    const shortIntro = makeClip('intro', 0, 0, 45);
    expect(selectAnalysisClipFromV1([shortIntro, firstHalf], [asset], asset, 5400)).toBe(firstHalf);

    const fallback = selectAnalysisClipFromV1([], [asset], asset, 5400);
    expect(fallback.id).toBe('virtual_match_vid_full');
    expect(fallback.duration).toBe(5400);
  });
});
