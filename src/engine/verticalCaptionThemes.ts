import type { CaptionEffectsV2, CaptionStyle } from '../types/studio';
import type { HarfiyenCaptionTheme } from './trailerTemplateEngine';

/**
 * Caption themes for 9:16 shorts: large type, two to four words at a time and
 * one clear treatment for the spoken word.
 *
 * Outlines and shadows use `effects` layers rather than the flat stroke and
 * shadow fields, because only the layers scale with the canvas, so a 720p
 * preview and a 1080p or 4K export look the same. `active.scale: 1` keeps the
 * spoken word at its size, so long words never run into their neighbours.
 */

type VerticalLook = Pick<
  CaptionStyle,
  'fontFamily' | 'fontWeight' | 'fontSize' | 'textColor' | 'activeColor'
> &
  Partial<CaptionStyle> & { effects: CaptionEffectsV2 };

function verticalTheme(
  id: string,
  labelTr: string,
  labelEn: string,
  look: VerticalLook
): HarfiyenCaptionTheme {
  return {
    id,
    labelTr,
    labelEn,
    group: 'vertical',
    patch: {
      presetId: id,
      italic: false,
      letterSpacing: 0,
      textTransform: 'none',
      textAlign: 'center',
      bgEnabled: false,
      bgHex: '#000000',
      bgOpacity: 0,
      bgRadius: 0,
      strokeWidth: 0,
      strokeColor: '#000000',
      shadowEnabled: false,
      shadowBlur: 0,
      wordsPerLine: 3,
      animation: 'karaoke',
      ...look,
    },
  };
}

const SOFT_SHADOW = [
  { color: 'rgba(0, 0, 0, 0.55)', blur: 4, offsetX: 0, offsetY: 2 },
  { color: 'rgba(0, 0, 0, 0.6)', blur: 20, offsetX: 0, offsetY: 4 },
];

/** Theme that automatically created viral clips start with. */
export const DEFAULT_VIRAL_CAPTION_THEME_ID = 'v_green_box';

export const VERTICAL_CAPTION_THEMES: HarfiyenCaptionTheme[] = [
  verticalTheme('v_yellow_pop', 'Sarı Vurgu', 'Yellow Pop', {
    fontFamily: 'Montserrat',
    fontWeight: 900,
    fontSize: 100,
    textTransform: 'uppercase',
    textColor: '#FFFFFF',
    activeColor: '#FFE81A',
    animation: 'pop',
    effects: {
      wordGap: 14,
      strokes: [{ color: '#000000', width: 6 }],
      shadows: [{ color: 'rgba(0, 0, 0, 0.85)', blur: 3, offsetX: 0, offsetY: 5 }],
      layout: { lineBreak: 'semantic', maxCharsPerLine: 13, maxLines: 2 },
    },
  }),
  verticalTheme('v_green_box', 'Yeşil Kutu', 'Green Box', {
    fontFamily: 'Poppins',
    fontWeight: 800,
    fontSize: 90,
    letterSpacing: -0.5,
    textColor: '#FFFFFF',
    activeColor: '#0B0B0C',
    effects: {
      active: { color: '#0B0B0C', scale: 1, lift: 0 },
      wordGap: 6,
      shadows: SOFT_SHADOW,
      wordBox: {
        mode: 'active',
        color: '#3DF56B',
        opacity: 1,
        padding: 8,
        radius: 11,
        activeTextColor: '#0B0B0C',
      },
      layout: { lineBreak: 'semantic', maxCharsPerLine: 15, maxLines: 2 },
    },
  }),
  verticalTheme('v_big_word', 'Tek Kelime', 'One Word', {
    fontFamily: 'Anton',
    fontWeight: 400,
    fontSize: 160,
    textTransform: 'uppercase',
    textColor: '#FFFFFF',
    activeColor: '#FFFFFF',
    wordsPerLine: 1,
    effects: {
      strokes: [{ color: '#000000', width: 3 }],
      shadows: [{ color: 'rgba(0, 0, 0, 0.7)', blur: 12, offsetX: 0, offsetY: 4 }],
      entry: { type: 'spring', duration: 0.22, stagger: 0, bounce: 0.4 },
    },
  }),
  verticalTheme('v_red_strip', 'Kırmızı Şerit', 'Red Strip', {
    fontFamily: 'Anton',
    fontWeight: 400,
    fontSize: 116,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    textColor: '#FFFFFF',
    activeColor: '#FFFFFF',
    effects: {
      active: { color: '#FFFFFF', scale: 1, lift: 0 },
      wordGap: 4,
      shadows: SOFT_SHADOW,
      wordBox: {
        mode: 'active',
        color: '#F0182D',
        opacity: 1,
        padding: 7,
        radius: 3,
        activeTextColor: '#FFFFFF',
      },
      layout: { lineBreak: 'semantic', maxCharsPerLine: 16, maxLines: 2 },
    },
  }),
  verticalTheme('v_clean_white', 'Sade Beyaz', 'Clean White', {
    fontFamily: 'Poppins',
    fontWeight: 700,
    fontSize: 80,
    letterSpacing: -0.6,
    textColor: '#FFFFFF',
    activeColor: '#FFFFFF',
    effects: {
      active: { color: '#FFFFFF', scale: 1, lift: 0 },
      wordGap: 2,
      shadows: SOFT_SHADOW,
      inactiveOpacity: 0.6,
      layout: { lineBreak: 'semantic', maxCharsPerLine: 18, maxLines: 2 },
    },
  }),
  verticalTheme('v_white_card', 'Beyaz Kart', 'White Card', {
    fontFamily: 'Poppins',
    fontWeight: 700,
    fontSize: 72,
    letterSpacing: -0.4,
    textColor: '#17171A',
    activeColor: '#5B2EFF',
    bgEnabled: true,
    bgHex: '#FFFFFF',
    bgOpacity: 1,
    bgRadius: 20,
    effects: {
      active: { color: '#5B2EFF', scale: 1, lift: 0 },
      wordGap: 2,
      layout: { lineBreak: 'semantic', maxCharsPerLine: 18, maxLines: 2 },
    },
  }),
  verticalTheme('v_gold', 'Altın', 'Gold', {
    fontFamily: 'Montserrat',
    fontWeight: 900,
    fontSize: 96,
    textTransform: 'uppercase',
    textColor: '#FFC93C',
    activeColor: '#FFFFFF',
    effects: {
      active: { color: '#FFFFFF', scale: 1, lift: 0 },
      wordGap: 8,
      fill: {
        type: 'gradient',
        angle: 180,
        stops: [
          { offset: 0.1, color: '#FFF0A8' },
          { offset: 0.5, color: '#FFC93C' },
          { offset: 0.9, color: '#F08A00' },
        ],
      },
      strokes: [{ color: '#1A0F00', width: 5 }],
      shadows: [{ color: 'rgba(0, 0, 0, 0.75)', blur: 8, offsetX: 0, offsetY: 5 }],
      layout: { lineBreak: 'semantic', maxCharsPerLine: 13, maxLines: 2 },
    },
  }),
  verticalTheme('v_editorial', 'Dergi', 'Editorial', {
    fontFamily: 'Literata',
    fontWeight: 700,
    italic: true,
    fontSize: 90,
    letterSpacing: -0.8,
    textColor: '#FFFFFF',
    activeColor: '#FFD9A0',
    effects: {
      active: { color: '#FFD9A0', scale: 1, lift: 0 },
      wordGap: 2,
      shadows: SOFT_SHADOW,
      entry: { type: 'fade', duration: 0.3, stagger: 0.05, bounce: 0 },
      layout: { lineBreak: 'semantic', maxCharsPerLine: 18, maxLines: 2 },
    },
  }),
];
