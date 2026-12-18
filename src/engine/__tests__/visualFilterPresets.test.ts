import { describe, expect, it } from 'vitest';
import {
  VISUAL_FILTER_PRESETS,
  buildColorGradeFromPreset,
  matchVisualFilterPreset,
} from '../effectsCatalog';
import { DEFAULT_COLOR_GRADE } from '../../types/studio';

describe('Visual Filter Presets (PresetFilterSelector engine)', () => {
  it('provides a natural reset preset and rich categorized visual looks', () => {
    expect(VISUAL_FILTER_PRESETS.length).toBeGreaterThanOrEqual(8);
    expect(VISUAL_FILTER_PRESETS[0].id).toBe('natural');
    expect(VISUAL_FILTER_PRESETS[0].grade).toEqual(DEFAULT_COLOR_GRADE);

    const categories = new Set(VISUAL_FILTER_PRESETS.map((p) => p.category));
    expect(categories.has('cinema')).toBe(true);
    expect(categories.has('warm')).toBe(true);
    expect(categories.has('cool')).toBe(true);
    expect(categories.has('vivid')).toBe(true);
    expect(categories.has('mono')).toBe(true);
  });

  it('builds exact full-strength grades and linearly scales intermediate strengths', () => {
    const fullTeal = buildColorGradeFromPreset('cinematic_teal', 1);
    expect(fullTeal.lut).toBe('teal_orange');
    expect(fullTeal.contrast).toBe(18);
    expect(fullTeal.vignette).toBe(18);

    const halfTeal = buildColorGradeFromPreset('cinematic_teal', 0.5);
    expect(halfTeal.contrast).toBe(9);
    expect(halfTeal.vignette).toBe(9);
    expect(halfTeal.lut).toBe('teal_orange');

    const subtleTeal = buildColorGradeFromPreset('cinematic_teal', 0.2);
    expect(subtleTeal.lut).toBe('none');
    expect(subtleTeal.contrast).toBe(4);

    const resetGrade = buildColorGradeFromPreset('natural', 1);
    expect(resetGrade).toEqual(DEFAULT_COLOR_GRADE);
  });

  it('matches built-in preset grades accurately and returns null for custom grades', () => {
    for (const preset of VISUAL_FILTER_PRESETS) {
      const built = buildColorGradeFromPreset(preset.id, 1);
      expect(matchVisualFilterPreset(built)).toBe(preset.id);
    }

    expect(
      matchVisualFilterPreset({
        ...DEFAULT_COLOR_GRADE,
        exposure: 42,
        contrast: -33,
      })
    ).toBeNull();

    expect(
      matchVisualFilterPreset({
        ...DEFAULT_COLOR_GRADE,
        lut: 'custom',
        customLutId: 'my-cube',
      })
    ).toBeNull();
  });
});
