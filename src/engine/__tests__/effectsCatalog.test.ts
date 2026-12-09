import { describe, expect, it } from 'vitest';
import {
  LUT_CATALOG,
  TRANSITIONS_CATALOG,
  VIDEO_EFFECTS_CATALOG,
  getTransitionLabel,
  getVideoEffectLabel,
} from '../effectsCatalog';

describe('effects catalog', () => {
  it.each([
    ['effects', VIDEO_EFFECTS_CATALOG],
    ['transitions', TRANSITIONS_CATALOG],
    ['LUTs', LUT_CATALOG],
  ] as const)('%s have unique ids and both TR and EN labels', (_name, items) => {
    const ids = items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of items) {
      expect(item.labelTr.trim()).not.toBe('');
      expect(item.labelEn.trim()).not.toBe('');
    }
  });

  it('returns labels by language and empty for none', () => {
    const fx = VIDEO_EFFECTS_CATALOG.find((e) => e.id !== 'none')!;
    expect(getVideoEffectLabel(fx.id, 'tr')).toBe(fx.labelTr);
    expect(getVideoEffectLabel(fx.id, 'en')).toBe(fx.labelEn);
    expect(getVideoEffectLabel('none', 'en')).toBe('');
    expect(getVideoEffectLabel(undefined, 'tr')).toBe('');

    const tr = TRANSITIONS_CATALOG.find((t) => t.id !== 'none')!;
    expect(getTransitionLabel(tr.id, 'en')).toBe(tr.labelEn);
    expect(getTransitionLabel('none', 'tr')).toBe('');
  });
});
