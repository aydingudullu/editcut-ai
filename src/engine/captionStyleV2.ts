import type {
  CaptionAnimation,
  CaptionEffectsV2,
  CaptionEntryAnimation,
  CaptionFill,
  CaptionShadowLayer,
  CaptionStrokeLayer,
  CaptionStyle,
  CaptionWordBoxMode,
} from '../types/studio';

/**
 * Caption style schema v2.
 *
 * The flat CaptionStyle fields stay the base layer (font, colors, one stroke,
 * one shadow, backdrop, animation). `effects` adds layered tokens on top:
 * gradient fill, several strokes, several shadows/glows, per-word boxes,
 * active-word state, dimmed upcoming words, spring entry with per-word stagger,
 * keyword emphasis and semantic line breaking.
 *
 * Sizes inside `effects` are in "style px": the value at a 54px caption, scaled
 * with the rendered font size, the same convention the flat fields use.
 *
 * Styles travel as JSON ({ schema, version, style }) so they can be exported,
 * shared and later rendered by a second (server/ASS) renderer.
 */

export const CAPTION_STYLE_SCHEMA = 'clipcut.caption-style';
export const CAPTION_STYLE_VERSION = 2;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGBA = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/i;

export function isCaptionColor(v: unknown): v is string {
  return typeof v === 'string' && (HEX.test(v.trim()) || RGBA.test(v.trim()));
}

const num = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
};
const color = (v: unknown, fallback: string): string =>
  isCaptionColor(v) ? (v as string).trim() : fallback;
const optColor = (v: unknown): string | undefined =>
  isCaptionColor(v) ? (v as string).trim() : undefined;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const MAX_STROKES = 4;
const MAX_SHADOWS = 4;
const MAX_STOPS = 6;

function sanitizeFill(raw: unknown): CaptionFill | undefined {
  if (!isObj(raw)) return undefined;
  if (raw.type === 'solid') {
    const c = optColor(raw.color);
    return c ? { type: 'solid', color: c } : undefined;
  }
  if (raw.type === 'gradient') {
    const stops = Array.isArray(raw.stops)
      ? raw.stops
          .filter(isObj)
          .map((s) => ({ offset: num(s.offset, 0, 1, 0), color: optColor(s.color) }))
          .filter((s): s is { offset: number; color: string } => !!s.color)
          .slice(0, MAX_STOPS)
          .sort((a, b) => a.offset - b.offset)
      : [];
    if (stops.length < 2) return undefined;
    return { type: 'gradient', angle: num(raw.angle, -360, 360, 90), stops };
  }
  return undefined;
}

function sanitizeStrokes(raw: unknown): CaptionStrokeLayer[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .filter(isObj)
    .map((s) => ({ color: optColor(s.color), width: num(s.width, 0, 24, 0) }))
    .filter((s): s is CaptionStrokeLayer => !!s.color && s.width > 0)
    .slice(0, MAX_STROKES);
  return out.length ? out : undefined;
}

function sanitizeShadows(raw: unknown): CaptionShadowLayer[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .filter(isObj)
    .map((s) => ({
      color: optColor(s.color),
      blur: num(s.blur, 0, 48, 0),
      offsetX: num(s.offsetX, -24, 24, 0),
      offsetY: num(s.offsetY, -24, 24, 0),
    }))
    .filter((s): s is CaptionShadowLayer => !!s.color)
    .slice(0, MAX_SHADOWS);
  return out.length ? out : undefined;
}

const WORD_BOX_MODES: CaptionWordBoxMode[] = ['none', 'active', 'all'];
const ENTRY_TYPES: CaptionEntryAnimation[] = ['none', 'spring', 'fade', 'slide'];

/** Validate and clamp an effects object coming from JSON, a project file or AI. */
export function sanitizeCaptionEffects(raw: unknown): CaptionEffectsV2 | undefined {
  if (!isObj(raw)) return undefined;
  const fx: CaptionEffectsV2 = {};

  const fill = sanitizeFill(raw.fill);
  if (fill) fx.fill = fill;
  const strokes = sanitizeStrokes(raw.strokes);
  if (strokes) fx.strokes = strokes;
  const shadows = sanitizeShadows(raw.shadows);
  if (shadows) fx.shadows = shadows;

  if (isObj(raw.wordBox)) {
    const mode = WORD_BOX_MODES.includes(raw.wordBox.mode as CaptionWordBoxMode)
      ? (raw.wordBox.mode as CaptionWordBoxMode)
      : 'none';
    if (mode !== 'none') {
      fx.wordBox = {
        mode,
        color: color(raw.wordBox.color, '#FACC15'),
        opacity: num(raw.wordBox.opacity, 0, 1, 1),
        padding: num(raw.wordBox.padding, 0, 32, 8),
        radius: num(raw.wordBox.radius, 0, 32, 8),
        activeTextColor: optColor(raw.wordBox.activeTextColor),
      };
    }
  }

  if (isObj(raw.active)) {
    const a = {
      color: optColor(raw.active.color),
      scale: num(raw.active.scale, 0.5, 2, 1),
      lift: num(raw.active.lift, -40, 40, 0),
    };
    if (a.color || a.scale !== 1 || a.lift !== 0) fx.active = a;
  }

  if (raw.inactiveOpacity !== undefined) {
    const o = num(raw.inactiveOpacity, 0, 1, 1);
    if (o < 1) fx.inactiveOpacity = o;
  }

  if (raw.wordGap !== undefined) {
    const gap = num(raw.wordGap, 0, 32, 0);
    if (gap > 0) fx.wordGap = gap;
  }

  if (isObj(raw.entry)) {
    const type = ENTRY_TYPES.includes(raw.entry.type as CaptionEntryAnimation)
      ? (raw.entry.type as CaptionEntryAnimation)
      : 'none';
    if (type !== 'none') {
      fx.entry = {
        type,
        duration: num(raw.entry.duration, 0.05, 1.5, 0.35),
        stagger: num(raw.entry.stagger, 0, 0.5, 0.06),
        bounce: num(raw.entry.bounce, 0, 0.9, 0.35),
      };
    }
  }

  if (isObj(raw.emphasis) && raw.emphasis.enabled === true) {
    fx.emphasis = {
      enabled: true,
      color: optColor(raw.emphasis.color),
      scale: num(raw.emphasis.scale, 0.8, 1.8, 1.15),
      emoji: raw.emphasis.emoji === true,
      maxPerLine: Math.round(num(raw.emphasis.maxPerLine, 1, 3, 1)),
    };
  }

  if (isObj(raw.layout)) {
    const lineBreak = raw.layout.lineBreak === 'semantic' ? 'semantic' : 'words';
    if (lineBreak === 'semantic') {
      fx.layout = {
        lineBreak,
        maxCharsPerLine: Math.round(num(raw.layout.maxCharsPerLine, 8, 60, 0)) || undefined,
        maxLines: Math.round(num(raw.layout.maxLines, 1, 3, 2)),
      };
    }
  }

  return Object.keys(fx).length ? fx : undefined;
}

const ANIMATIONS: CaptionAnimation[] = ['karaoke', 'box', 'underline', 'typewriter', 'pop', 'fade'];
const TRANSFORMS = ['none', 'uppercase', 'lowercase', 'capitalize'];
const ALIGNS = ['left', 'center', 'right'];

/**
 * The look-related part of a caption style. Censor, bleep, display mode and
 * scene settings are project behaviour, not look, so they never travel in a
 * shared style file.
 */
export type CaptionLook = Pick<
  CaptionStyle,
  | 'presetId'
  | 'fontFamily'
  | 'fontWeight'
  | 'italic'
  | 'fontSize'
  | 'letterSpacing'
  | 'textTransform'
  | 'textAlign'
  | 'textColor'
  | 'activeColor'
  | 'bgEnabled'
  | 'bgHex'
  | 'bgOpacity'
  | 'bgRadius'
  | 'strokeWidth'
  | 'strokeColor'
  | 'shadowEnabled'
  | 'shadowBlur'
  | 'positionX'
  | 'positionY'
  | 'wordsPerLine'
  | 'animation'
  | 'effects'
>;

/** Validate the look fields of a style object; unknown or invalid fields are dropped. */
export function sanitizeCaptionLook(raw: unknown): Partial<CaptionLook> {
  if (!isObj(raw)) return {};
  const out: Partial<CaptionLook> = {};
  if (typeof raw.presetId === 'string') out.presetId = raw.presetId.slice(0, 64);
  if (typeof raw.fontFamily === 'string' && /^[\w \-.']{1,64}$/u.test(raw.fontFamily)) {
    out.fontFamily = raw.fontFamily;
  }
  if (raw.fontWeight !== undefined) out.fontWeight = Math.round(num(raw.fontWeight, 100, 900, 700) / 100) * 100;
  if (typeof raw.italic === 'boolean') out.italic = raw.italic;
  if (raw.fontSize !== undefined) out.fontSize = num(raw.fontSize, 16, 160, 54);
  if (raw.letterSpacing !== undefined) out.letterSpacing = num(raw.letterSpacing, -2, 12, 0);
  if (TRANSFORMS.includes(raw.textTransform as string)) {
    out.textTransform = raw.textTransform as CaptionStyle['textTransform'];
  }
  if (ALIGNS.includes(raw.textAlign as string)) out.textAlign = raw.textAlign as CaptionStyle['textAlign'];
  if (isCaptionColor(raw.textColor)) out.textColor = raw.textColor.trim();
  if (isCaptionColor(raw.activeColor)) out.activeColor = raw.activeColor.trim();
  if (typeof raw.bgEnabled === 'boolean') out.bgEnabled = raw.bgEnabled;
  if (isCaptionColor(raw.bgHex)) out.bgHex = raw.bgHex.trim();
  if (raw.bgOpacity !== undefined) out.bgOpacity = num(raw.bgOpacity, 0, 1, 0.72);
  if (raw.bgRadius !== undefined) out.bgRadius = num(raw.bgRadius, 0, 24, 10);
  if (raw.strokeWidth !== undefined) out.strokeWidth = num(raw.strokeWidth, 0, 12, 0);
  if (isCaptionColor(raw.strokeColor)) out.strokeColor = raw.strokeColor.trim();
  if (typeof raw.shadowEnabled === 'boolean') out.shadowEnabled = raw.shadowEnabled;
  if (raw.shadowBlur !== undefined) out.shadowBlur = num(raw.shadowBlur, 0, 24, 8);
  if (raw.positionX !== undefined) out.positionX = num(raw.positionX, 5, 95, 50);
  if (raw.positionY !== undefined) out.positionY = num(raw.positionY, 5, 95, 80);
  if (raw.wordsPerLine !== undefined) out.wordsPerLine = Math.round(num(raw.wordsPerLine, 1, 8, 4));
  if (ANIMATIONS.includes(raw.animation as CaptionAnimation)) {
    out.animation = raw.animation as CaptionAnimation;
  }
  if ('effects' in raw) out.effects = sanitizeCaptionEffects(raw.effects);
  return out;
}

const LOOK_KEYS: (keyof CaptionLook)[] = [
  'presetId',
  'fontFamily',
  'fontWeight',
  'italic',
  'fontSize',
  'letterSpacing',
  'textTransform',
  'textAlign',
  'textColor',
  'activeColor',
  'bgEnabled',
  'bgHex',
  'bgOpacity',
  'bgRadius',
  'strokeWidth',
  'strokeColor',
  'shadowEnabled',
  'shadowBlur',
  'positionX',
  'positionY',
  'wordsPerLine',
  'animation',
  'effects',
];

export interface CaptionStyleFile {
  schema: typeof CAPTION_STYLE_SCHEMA;
  version: number;
  name?: string;
  style: Partial<CaptionLook>;
}

/** Serialize the look of a caption style to a shareable JSON string. */
export function serializeCaptionStyle(style: CaptionStyle, name?: string): string {
  const look: Partial<CaptionLook> = {};
  for (const k of LOOK_KEYS) {
    if (style[k] !== undefined) (look as Record<string, unknown>)[k] = style[k];
  }
  const file: CaptionStyleFile = {
    schema: CAPTION_STYLE_SCHEMA,
    version: CAPTION_STYLE_VERSION,
    ...(name ? { name: name.slice(0, 80) } : {}),
    style: look,
  };
  return JSON.stringify(file, null, 2);
}

export type ParseCaptionStyleResult =
  | { ok: true; name?: string; patch: Partial<CaptionStyle> }
  | { ok: false; error: 'invalid_json' | 'wrong_schema' | 'newer_version' | 'empty' };

/**
 * Parse a caption style JSON file into a patch for CaptionStyle.
 * Version 1 files (a bare flat style object) are accepted too. The returned
 * patch always carries `effects` so applying it replaces any previous layers.
 */
export function parseCaptionStyle(json: string): ParseCaptionStyleResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
  if (!isObj(data)) return { ok: false, error: 'wrong_schema' };

  let rawStyle: unknown;
  let name: string | undefined;
  if ('schema' in data) {
    if (data.schema !== CAPTION_STYLE_SCHEMA) return { ok: false, error: 'wrong_schema' };
    const version = num(data.version, 0, 1e6, 1);
    if (version > CAPTION_STYLE_VERSION) return { ok: false, error: 'newer_version' };
    rawStyle = data.style;
    if (typeof data.name === 'string') name = data.name.slice(0, 80);
  } else {
    rawStyle = data;
  }

  const look = sanitizeCaptionLook(rawStyle);
  const keys = Object.keys(look).filter((k) => k !== 'effects' || look.effects !== undefined);
  if (keys.length === 0) return { ok: false, error: 'empty' };
  return { ok: true, name, patch: { ...look, effects: look.effects } };
}

/**
 * Critically damped-to-underdamped spring step response, 0 at t=0 settling at 1.
 * `bounce` 0 is critically damped; higher values overshoot more.
 */
export function springProgress(t: number, duration: number, bounce = 0.35): number {
  if (t <= 0) return 0;
  const d = Math.max(0.01, duration);
  if (t >= d * 2.5) return 1;
  const zeta = Math.max(0.1, 1 - Math.max(0, Math.min(0.9, bounce)));
  const omega = 6 / d; // settles roughly within `duration`
  if (zeta >= 1) {
    return 1 - Math.exp(-omega * t) * (1 + omega * t);
  }
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t));
}

/** Entry state (scale, alpha, vertical offset in font units) of one word. */
export function entryState(
  entry: NonNullable<CaptionEffectsV2['entry']>,
  sinceLineStart: number,
  wordIndex: number
): { scale: number; alpha: number; offsetEm: number } {
  const t = sinceLineStart - wordIndex * entry.stagger;
  if (t <= 0) return { scale: entry.type === 'spring' ? 0.4 : 1, alpha: 0, offsetEm: entry.type === 'slide' ? 0.4 : 0 };
  if (entry.type === 'fade') {
    const p = Math.min(1, t / entry.duration);
    return { scale: 1, alpha: p, offsetEm: 0 };
  }
  const p = springProgress(t, entry.duration, entry.bounce);
  const linear = Math.min(1, t / (entry.duration * 0.5));
  if (entry.type === 'slide') {
    return { scale: 1, alpha: linear, offsetEm: 0.4 * (1 - p) };
  }
  return { scale: 0.4 + 0.6 * p, alpha: linear, offsetEm: 0 };
}

/** Gradient end points for an angle (CSS convention: 90deg = left to right) over a box. */
export function gradientPoints(
  angleDeg: number,
  x: number,
  y: number,
  w: number,
  h: number
): [number, number, number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  const cx = x + w / 2;
  const cy = y + h / 2;
  return [cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half];
}
