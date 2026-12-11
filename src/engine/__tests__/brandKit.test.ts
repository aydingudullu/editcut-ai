import { describe, expect, it } from 'vitest';
import {
  BRAND_KIT_SCHEMA,
  MAX_FONTS,
  applyBrandKit,
  arrayBufferToDataUrl,
  brandKitFileName,
  buildBrandKit,
  dataUrlBytes,
  fontMimeFor,
  isSafeFontDataUrl,
  isSafeLogoDataUrl,
  parseBrandKit,
  rememberFontData,
  serializeBrandKit,
  sessionFontData,
} from '../brandKit';
import { createEmptyProject } from '../../app/projectFactory';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const FONT = arrayBufferToDataUrl(new Uint8Array([0, 1, 0, 0, 0, 12, 0, 128]).buffer, 'font/ttf');

function project() {
  const p = createEmptyProject('tr');
  return {
    ...p,
    captionStyle: { ...p.captionStyle, fontFamily: 'Marka Sans', activeColor: '#FF3366', fontSize: 72 },
    customFonts: ['Marka Sans', 'Other'],
    logoOverlay: { enabled: true, dataUrl: PNG, name: 'logo.png', position: 'bottom-left' as const, scale: 0.2, opacity: 0.8 },
  };
}

describe('brand kit data urls', () => {
  it('accepts images and fonts, refuses scripts and junk', () => {
    expect(isSafeLogoDataUrl(PNG)).toBe(true);
    expect(isSafeLogoDataUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(isSafeLogoDataUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeLogoDataUrl('https://example.com/logo.png')).toBe(false);
    expect(isSafeFontDataUrl(FONT)).toBe(true);
    expect(isSafeFontDataUrl('data:font/ttf;base64,@@@')).toBe(false);
    expect(dataUrlBytes(FONT)).toBe(8);
    expect(fontMimeFor('X.WOFF2')).toBe('font/woff2');
    expect(fontMimeFor('x.otf')).toBe('font/otf');
  });
});

describe('build, serialize, parse, apply', () => {
  it('round-trips a kit and reports fonts it could not embed', () => {
    const { kit, missingFonts } = buildBrandKit(project(), '  Kanal Ana Stil  ', new Map([['Marka Sans', FONT]]));
    expect(kit.name).toBe('Kanal Ana Stil');
    expect(kit.fonts).toEqual([{ family: 'Marka Sans', dataUrl: FONT }]);
    expect(missingFonts).toEqual([]);
    expect(kit.caption.activeColor).toBe('#FF3366');
    expect(kit.logo?.position).toBe('bottom-left');
    // project-only fields never travel
    expect('censorMode' in kit.caption).toBe(false);

    const res = parseBrandKit(serializeBrandKit(kit));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.kit).toEqual(kit);
    expect(res.dropped).toEqual([]);

    const noData = buildBrandKit(project(), 'x', new Map());
    expect(noData.missingFonts).toEqual(['Marka Sans']);
    // Updating an existing kit keeps the fonts it already embedded.
    const updated = buildBrandKit(project(), 'x', new Map(), kit);
    expect(updated.kit.id).toBe(kit.id);
    expect(updated.kit.fonts).toHaveLength(1);
    expect(updated.missingFonts).toEqual([]);
  });

  it('rejects wrong files and drops unsafe parts', () => {
    expect(parseBrandKit('nope')).toEqual({ ok: false, error: 'invalid_json' });
    expect(parseBrandKit('{"schema":"other"}')).toEqual({ ok: false, error: 'wrong_schema' });
    expect(parseBrandKit(JSON.stringify({ schema: BRAND_KIT_SCHEMA, version: 99 }))).toEqual({ ok: false, error: 'newer_version' });
    expect(parseBrandKit(JSON.stringify({ schema: BRAND_KIT_SCHEMA, version: 1 }))).toEqual({ ok: false, error: 'empty' });
    const fonts = Array.from({ length: MAX_FONTS + 2 }, (_, i) => ({ family: `F${i}`, dataUrl: FONT }));
    const res = parseBrandKit(
      JSON.stringify({
        schema: BRAND_KIT_SCHEMA,
        version: 1,
        id: '../../etc',
        name: '<b>Evil</b>\u0007',
        caption: { textColor: 'url(javascript:x)', fontSize: 9999, activeColor: '#00FF00' },
        logo: { dataUrl: 'data:image/svg+xml;base64,@@', position: 'middle' },
        fonts: [{ family: 'Bad;Font', dataUrl: FONT }, ...fonts],
      })
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.kit.id).toMatch(/^kit_/);
    expect(res.kit.id).not.toContain('..');
    expect(res.kit.name).toBe('bEvil/b');
    expect(res.kit.caption.textColor).toBeUndefined();
    expect(res.kit.caption.fontSize).toBe(160);
    expect(res.kit.logo).toBeUndefined();
    expect(res.kit.fonts).toHaveLength(MAX_FONTS);
    expect(res.dropped).toContain('logo');
    expect(res.dropped).toContain('font:Bad;Font');
  });

  it('applies caption look, logo and font list without touching other project fields', () => {
    const { kit } = buildBrandKit(project(), 'Kit', new Map([['Marka Sans', FONT]]));
    const base = createEmptyProject('tr');
    const next = applyBrandKit({ ...base, captionStyle: { ...base.captionStyle, censorMode: 'blur' } as typeof base.captionStyle }, kit);
    expect(next.captionStyle.activeColor).toBe('#FF3366');
    expect(next.captionStyle.fontSize).toBe(72);
    expect(next.captionStyle.censorMode).toBe('blur');
    expect(next.logoOverlay).toMatchObject({ enabled: true, position: 'bottom-left' });
    expect(next.customFonts).toContain('Marka Sans');
    expect(next.clips).toBe(base.clips);
    const noLogo = applyBrandKit({ ...base, logoOverlay: project().logoOverlay }, { ...kit, logo: undefined });
    expect(noLogo.logoOverlay?.dataUrl).toBe(PNG);
  });

  it('file names are plain ascii', () => {
    expect(brandKitFileName({ name: 'Şık Kanal Stili!' })).toBe('sik-kanal-stili.clipcut-brand.json');
    expect(brandKitFileName({ name: '???' })).toBe('brand.clipcut-brand.json');
  });

  it('remembers only valid session fonts', () => {
    rememberFontData('Good Font', FONT);
    rememberFontData('Bad<Font>', FONT);
    rememberFontData('Junk', 'data:text/plain;base64,AAAA');
    expect(sessionFontData().has('Good Font')).toBe(true);
    expect(sessionFontData().has('Bad<Font>')).toBe(false);
    expect(sessionFontData().has('Junk')).toBe(false);
  });
});
