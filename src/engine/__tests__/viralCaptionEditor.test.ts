import { describe, expect, it } from 'vitest';
import { DEFAULT_CAPTION_STYLE, type CaptionWord } from '../../types/studio';
import { HARFIYEN_CAPTION_THEMES, VIRAL_STAGE_PRESET_IDS } from '../trailerTemplateEngine';
import {
  applySmartKeywordHighlights,
  clearManualWordHighlights,
  deleteCaptionWordInList,
  findActiveCaptionCardAtTime,
  mergeCaptionWordWithNextInList,
  splitCaptionWordInList,
  updateCaptionWordInList,
} from '../viralCaptionEditor';

function makeWords(tokens: string[], start = 0, step = 0.4): CaptionWord[] {
  return tokens.map((text, idx) => ({
    id: `w_${idx + 1}`,
    text,
    startTime: Number((start + idx * step).toFixed(3)),
    endTime: Number((start + (idx + 1) * step - 0.02).toFixed(3)),
    censored: false,
  }));
}

describe('viralCaptionEditor', () => {
  it('resolves the active caption card at playhead and falls back to nearest card in a pause gap', () => {
    const words = [
      ...makeWords(['Bu', 'teknik', 'gerçekten', 'müthiş!'], 0, 0.35),
      ...makeWords(['Sadece', '10', 'saniyede', 'hazır.'], 4.0, 0.35).map((w, i) => ({
        ...w,
        id: `w2_${i + 1}`,
      })),
    ];

    const hit = findActiveCaptionCardAtTime(words, { ...DEFAULT_CAPTION_STYLE, wordsPerLine: 4 }, 0.5, 1080, 1920, 'tr');
    expect(hit).not.toBeNull();
    expect(hit!.card.map((w) => w.text)).toEqual(['Bu', 'teknik', 'gerçekten', 'müthiş!']);
    expect(hit!.activeWordId).toBe('w_2');

    // In the silence gap around 3.6s, fallback resolves to the nearest second card
    const gapHit = findActiveCaptionCardAtTime(words, { ...DEFAULT_CAPTION_STYLE, wordsPerLine: 4 }, 3.6, 1080, 1920, 'tr');
    expect(gapHit).not.toBeNull();
    expect(gapHit!.card[0].text).toBe('Sadece');
  });

  it('skips cut words when resolving active cards', () => {
    const words = makeWords(['Keep', 'CutMe', 'This'], 0, 0.4);
    words[1].cut = true;
    const hit = findActiveCaptionCardAtTime(words, DEFAULT_CAPTION_STYLE, 0.1, 1080, 1920, undefined);
    expect(hit?.card.map((w) => w.text)).toEqual(['Keep', 'This']);
  });

  it('updates word text, highlightColor, emoji, and clamps timing safely', () => {
    const words = makeWords(['Viral', 'video'], 1.0, 0.5);
    const updated = updateCaptionWordInList(words, 'w_1', {
      text: 'Süper',
      emphasis: true,
      highlightColor: '#22C55E',
      emoji: '🔥',
      startTime: 1.4,
      endTime: 1.41, // too short -> must clamp to startTime + 0.05
    });

    expect(updated[0].text).toBe('Süper');
    expect(updated[0].emphasis).toBe(true);
    expect(updated[0].highlightColor).toBe('#22C55E');
    expect(updated[0].emoji).toBe('🔥');
    expect(updated[0].startTime).toBe(1.4);
    expect(updated[0].endTime).toBeCloseTo(1.45, 3);

    // Clearing highlightColor and emoji removes optional keys cleanly
    const cleared = updateCaptionWordInList(updated, 'w_1', {
      highlightColor: undefined,
      emoji: undefined,
    });
    expect(cleared[0].highlightColor).toBeUndefined();
    expect(cleared[0].emoji).toBeUndefined();
  });

  it('splits multi-word and single-word tokens into timed sequential words', () => {
    const words = makeWords(['Hello world', 'again'], 0, 1.0);
    const { captions: split1, secondWordId } = splitCaptionWordInList(words, 'w_1', () => 'w_new');
    expect(secondWordId).toBe('w_new');
    expect(split1.map((w) => w.text)).toEqual(['Hello', 'world', 'again']);
    expect(split1[0].endTime).toBe(split1[1].startTime);
    expect(split1[1].endTime).toBeGreaterThan(split1[1].startTime);

    const { captions: split2 } = splitCaptionWordInList(split1, 'w_new', () => 'w_new2');
    expect(split2.map((w) => w.text)).toEqual(['Hello', 'wor', 'ld', 'again']);
  });

  it('merges a word with the next non-cut word and supports word deletion', () => {
    const words = makeWords(['Super', 'fast', 'edit'], 0, 0.5);
    words[0].highlightColor = '#FACC15';
    const { captions: merged, merged: didMerge } = mergeCaptionWordWithNextInList(words, 'w_1');
    expect(didMerge).toBe(true);
    expect(merged.map((w) => w.text)).toEqual(['Super fast', 'edit']);
    expect(merged[0].endTime).toBe(words[1].endTime);
    expect(merged[0].highlightColor).toBe('#FACC15');

    const afterDelete = deleteCaptionWordInList(merged, 'w_3');
    expect(afterDelete.map((w) => w.text)).toEqual(['Super fast']);
  });

  it('auto-highlights viral keywords and clears manual overrides cleanly', () => {
    const words = makeWords(['You', 'need', '100', 'videos', 'for', 'insane', 'growth!'], 0, 0.35);
    words[2].emphasis = false; // explicit suppression must be respected
    const { captions: boosted, highlightedCount } = applySmartKeywordHighlights(
      words,
      { ...DEFAULT_CAPTION_STYLE, wordsPerLine: 4 },
      1080,
      1920,
      undefined,
      1
    );
    expect(highlightedCount).toBeGreaterThan(0);
    expect(boosted[2].emphasis).toBe(false);
    expect(boosted.some((w) => w.emphasis === true)).toBe(true);

    const reset = clearManualWordHighlights(
      boosted.map((w, i) => (i === 0 ? { ...w, highlightColor: '#38BDF8', emoji: '🚀' } : w))
    );
    expect(reset.every((w) => w.emphasis === undefined && w.highlightColor === undefined && w.emoji === undefined)).toBe(true);
  });

  it('exposes every curated stage viral preset ID in HARFIYEN_CAPTION_THEMES', () => {
    const ids = new Set(HARFIYEN_CAPTION_THEMES.map((t) => t.id));
    for (const stageId of VIRAL_STAGE_PRESET_IDS) {
      expect(ids.has(stageId), stageId).toBe(true);
    }
  });
});
