import { describe, expect, it } from 'vitest';
import {
  captionLocaleFromLang,
  detectCaptionLocale,
  detectCaptionLocaleFromText,
  toCaptionCase,
} from '../captionLocale';
import { collectProjectFontFamilies, ensureFontsReady } from '../fontLoader';
import type { CaptionWord } from '../../types/studio';

const words = (text: string): CaptionWord[] =>
  text.split(' ').map((t, i) => ({ text: t, startTime: i, endTime: i + 0.5 }) as CaptionWord);

describe('caption casing locale', () => {
  it('keeps the dotted capital I for Turkish captions', () => {
    const w = words('istanbul ışıkları gece çok güzel');
    const loc = detectCaptionLocale(w);
    expect(loc).toBe('tr');
    expect(toCaptionCase('istanbul', 'uppercase', loc)).toBe('İSTANBUL');
    expect(toCaptionCase('IŞIK', 'lowercase', loc)).toBe('ışık');
  });

  it('uses plain casing for English captions', () => {
    const w = words('this is a quick test of the captions');
    const loc = detectCaptionLocale(w);
    expect(loc).toBeUndefined();
    expect(toCaptionCase('this is', 'uppercase', loc)).toBe('THIS IS');
    expect(toCaptionCase('THIS IS', 'lowercase', loc)).toBe('this is');
  });

  it('detects Azerbaijani by the schwa letter', () => {
    expect(detectCaptionLocaleFromText('Bu gün hava çox gözəldir')).toBe('az');
  });

  it('needs more than one Turkish marker in long text', () => {
    const long = Array.from({ length: 30 }, () => 'word').join(' ') + ' Şimdi';
    expect(detectCaptionLocaleFromText(long)).toBeUndefined();
    expect(detectCaptionLocaleFromText(long + ' ışık')).toBe('tr');
  });

  it('leaves text alone when no transform is set', () => {
    expect(toCaptionCase('Merhaba', 'none', 'tr')).toBe('Merhaba');
  });

  it('maps explicit language codes', () => {
    expect(captionLocaleFromLang('tr')).toBe('tr');
    expect(captionLocaleFromLang('en-US')).toBeUndefined();
    expect(captionLocaleFromLang('auto')).toBeNull();
  });
});

describe('font loading before export', () => {
  it('collects caption and text-layer fonts plus defaults', () => {
    const families = collectProjectFontFamilies({
      captionStyle: { fontFamily: 'Montserrat' },
      clips: [{ textConfig: { fontFamily: '"Literata"' } }, {}],
    });
    expect(families).toEqual(
      expect.arrayContaining(['Plus Jakarta Sans', 'JetBrains Mono', 'Montserrat', 'Literata'])
    );
  });

  it('loads every family and reports them', async () => {
    const requested: string[] = [];
    const fontSet = {
      load: async (font: string) => {
        requested.push(font);
        return [];
      },
      ready: Promise.resolve(),
    };
    const res = await ensureFontsReady(['Outfit'], { fontSet });
    expect(res).toEqual({ loaded: ['Outfit'], timedOut: false });
    expect(requested).toContain('700 32px "Outfit"');
    expect(requested).toContain('italic 700 32px "Outfit"');
  });

  it('gives up after the timeout instead of blocking export', async () => {
    const fontSet = { load: () => new Promise(() => undefined), ready: new Promise(() => undefined) };
    const res = await ensureFontsReady(['Slow'], { fontSet, timeoutMs: 20 });
    expect(res.timedOut).toBe(true);
  });

  it('does nothing without a font set', async () => {
    expect(await ensureFontsReady(['X'], { fontSet: null })).toEqual({ loaded: [], timedOut: false });
  });
});
