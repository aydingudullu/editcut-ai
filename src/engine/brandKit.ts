/**
 * Brand kits: a caption look, a logo overlay and the fonts they need, saved
 * under a name so a channel's look can be applied to any project in one go,
 * and shared as a single `.clipcut-brand.json` file.
 *
 * Kits live in the browser's IndexedDB (logos and fonts are too large for
 * localStorage). Font files are embedded as data URLs so the look renders
 * the same on another machine.
 */
import type { CaptionStyle, LogoCorner, LogoOverlayConfig, ProjectState } from '../types/studio';
import { sanitizeCaptionLook, type CaptionLook } from './captionStyleV2';

export const BRAND_KIT_SCHEMA = 'clipcut.brand-kit';
export const BRAND_KIT_VERSION = 1;
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
export const MAX_FONT_BYTES = 3 * 1024 * 1024;
export const MAX_FONTS = 4;
export const MAX_KITS = 40;
export const MAX_BRAND_FILE_BYTES = 16 * 1024 * 1024;

export interface BrandFont {
  family: string;
  dataUrl: string;
}

export interface BrandLogo {
  dataUrl: string;
  name?: string;
  position: LogoCorner;
  scale: number;
  opacity: number;
}

export interface BrandKit {
  id: string;
  name: string;
  caption: Partial<CaptionLook>;
  logo?: BrandLogo;
  fonts: BrandFont[];
  createdAt: number;
  updatedAt: number;
}

export type ParseBrandKitResult =
  | { ok: true; kit: BrandKit; dropped: string[] }
  | { ok: false; error: 'invalid_json' | 'wrong_schema' | 'newer_version' | 'empty' };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clampNum = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
const CORNERS: LogoCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const FAMILY_RE = /^[\w \-.']{1,64}$/u;

/** Bytes a base64 data URL decodes to (approximately, without decoding). */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return 0;
  const b64 = dataUrl.slice(comma + 1);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

const LOGO_DATA_URL = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
const FONT_DATA_URL = /^data:(font\/(ttf|otf|woff|woff2)|application\/(font-woff2?|x-font-(ttf|otf)|vnd\.ms-opentype|octet-stream));base64,[A-Za-z0-9+/]+={0,2}$/;

export function isSafeLogoDataUrl(v: unknown): v is string {
  return typeof v === 'string' && v.length < MAX_LOGO_BYTES * 1.4 && LOGO_DATA_URL.test(v) && dataUrlBytes(v) <= MAX_LOGO_BYTES;
}

export function isSafeFontDataUrl(v: unknown): v is string {
  return typeof v === 'string' && v.length < MAX_FONT_BYTES * 1.4 && FONT_DATA_URL.test(v) && dataUrlBytes(v) <= MAX_FONT_BYTES;
}

export const cleanKitName = (v: unknown, fallback = 'Brand') => {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) : '';
  return s || fallback;
};

function sanitizeLogo(raw: unknown): BrandLogo | undefined {
  if (!isObj(raw) || !isSafeLogoDataUrl(raw.dataUrl)) return undefined;
  return {
    dataUrl: raw.dataUrl,
    name: typeof raw.name === 'string' ? raw.name.replace(/[\u0000-\u001f<>]/g, '').slice(0, 120) : undefined,
    position: CORNERS.includes(raw.position as LogoCorner) ? (raw.position as LogoCorner) : 'top-right',
    scale: clampNum(raw.scale, 0.04, 0.35, 0.14),
    opacity: clampNum(raw.opacity, 0.1, 1, 0.9),
  };
}

function sanitizeFonts(raw: unknown, dropped: string[]): BrandFont[] {
  if (!Array.isArray(raw)) return [];
  const out: BrandFont[] = [];
  for (const f of raw) {
    if (!isObj(f) || typeof f.family !== 'string') continue;
    if (!FAMILY_RE.test(f.family) || !isSafeFontDataUrl(f.dataUrl)) {
      dropped.push(`font:${String(f.family).slice(0, 40)}`);
      continue;
    }
    if (out.some((x) => x.family === f.family)) continue;
    if (out.length >= MAX_FONTS) {
      dropped.push(`font:${f.family}`);
      continue;
    }
    out.push({ family: f.family, dataUrl: f.dataUrl });
  }
  return out;
}

export function newKitId(): string {
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 18);
  return `kit_${rnd}`;
}

/** Validate a kit object from storage or a file. Unknown fields and unsafe data are dropped. */
export function sanitizeBrandKit(raw: unknown, dropped: string[] = []): BrandKit | null {
  if (!isObj(raw)) return null;
  const caption = sanitizeCaptionLook(raw.caption);
  const logo = sanitizeLogo(raw.logo);
  if (raw.logo !== undefined && !logo) dropped.push('logo');
  const fonts = sanitizeFonts(raw.fonts, dropped);
  if (Object.keys(caption).filter((k) => (caption as Record<string, unknown>)[k] !== undefined).length === 0 && !logo && fonts.length === 0) {
    return null;
  }
  const now = Date.now();
  return {
    id: typeof raw.id === 'string' && /^kit_[a-z0-9]{6,32}$/.test(raw.id) ? raw.id : newKitId(),
    name: cleanKitName(raw.name),
    caption,
    logo,
    fonts,
    createdAt: clampNum(raw.createdAt, 0, 9e15, now),
    updatedAt: clampNum(raw.updatedAt, 0, 9e15, now),
  };
}

/** The caption look part of a style, as a kit stores it. */
function lookOf(style: CaptionStyle): Partial<CaptionLook> {
  return sanitizeCaptionLook(style);
}

/**
 * Build a kit from the current project. Font data comes from `fontData`
 * (family → data URL); fonts the kit's caption uses but that weren't uploaded
 * in this session are reported in `missingFonts` so the UI can say so.
 */
export function buildBrandKit(
  project: Pick<ProjectState, 'captionStyle' | 'logoOverlay' | 'customFonts'>,
  name: string,
  fontData: ReadonlyMap<string, string>,
  existing?: Pick<BrandKit, 'id' | 'createdAt' | 'fonts'>
): { kit: BrandKit; missingFonts: string[] } {
  const caption = lookOf(project.captionStyle);
  const wanted = new Set<string>();
  if (caption.fontFamily && project.customFonts.includes(caption.fontFamily)) wanted.add(caption.fontFamily);
  for (const f of project.customFonts) if (fontData.has(f)) wanted.add(f);
  const fonts: BrandFont[] = [];
  const missingFonts: string[] = [];
  for (const family of wanted) {
    const dataUrl = fontData.get(family) ?? existing?.fonts.find((f) => f.family === family)?.dataUrl;
    if (dataUrl && isSafeFontDataUrl(dataUrl) && FAMILY_RE.test(family) && fonts.length < MAX_FONTS) fonts.push({ family, dataUrl });
    else missingFonts.push(family);
  }
  const lo = project.logoOverlay;
  const logo = lo?.dataUrl && isSafeLogoDataUrl(lo.dataUrl)
    ? { dataUrl: lo.dataUrl, name: lo.name, position: lo.position, scale: lo.scale, opacity: lo.opacity }
    : undefined;
  const now = Date.now();
  return {
    kit: {
      id: existing?.id ?? newKitId(),
      name: cleanKitName(name),
      caption,
      logo,
      fonts,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    },
    missingFonts,
  };
}

/** Apply a kit to a project: caption look merged in, logo replaced when the kit has one, fonts listed. */
export function applyBrandKit(project: ProjectState, kit: BrandKit): ProjectState {
  const logoOverlay: LogoOverlayConfig | undefined = kit.logo
    ? { enabled: true, dataUrl: kit.logo.dataUrl, name: kit.logo.name, position: kit.logo.position, scale: kit.logo.scale, opacity: kit.logo.opacity }
    : project.logoOverlay;
  const customFonts = [...project.customFonts];
  for (const f of kit.fonts) if (!customFonts.includes(f.family)) customFonts.push(f.family);
  return {
    ...project,
    captionStyle: { ...project.captionStyle, ...kit.caption, effects: kit.caption.effects ?? project.captionStyle.effects },
    logoOverlay,
    customFonts,
  };
}

export function serializeBrandKit(kit: BrandKit): string {
  return JSON.stringify(
    {
      schema: BRAND_KIT_SCHEMA,
      version: BRAND_KIT_VERSION,
      id: kit.id,
      name: kit.name,
      caption: kit.caption,
      logo: kit.logo,
      fonts: kit.fonts,
      createdAt: kit.createdAt,
      updatedAt: kit.updatedAt,
    },
    null,
    2
  );
}

export function parseBrandKit(json: string): ParseBrandKitResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
  if (!isObj(data) || data.schema !== BRAND_KIT_SCHEMA) return { ok: false, error: 'wrong_schema' };
  if (clampNum(data.version, 0, 1e6, 1) > BRAND_KIT_VERSION) return { ok: false, error: 'newer_version' };
  const dropped: string[] = [];
  const kit = sanitizeBrandKit(data, dropped);
  if (!kit) return { ok: false, error: 'empty' };
  return { ok: true, kit, dropped };
}

export function brandKitFileName(kit: Pick<BrandKit, 'name'>): string {
  const base = kit.name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  return `${base || 'brand'}.clipcut-brand.json`;
}

// ---------------------------------------------------------------------------
// Fonts uploaded in this session, so a kit can embed them.
// ---------------------------------------------------------------------------
const sessionFonts = new Map<string, string>();

export function rememberFontData(family: string, dataUrl: string): void {
  if (FAMILY_RE.test(family) && isSafeFontDataUrl(dataUrl)) sessionFonts.set(family, dataUrl);
}

export function sessionFontData(): ReadonlyMap<string, string> {
  return sessionFonts;
}

/** Font MIME for a file name; browsers often leave File.type empty for fonts. */
export function fontMimeFor(fileName: string): string {
  const ext = fileName.toLowerCase().split('.').pop();
  return ext === 'woff2' ? 'font/woff2' : ext === 'woff' ? 'font/woff' : ext === 'otf' ? 'font/otf' : 'font/ttf';
}

export function arrayBufferToDataUrl(buf: ArrayBuffer, mime: string): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}

/** Load a kit's fonts into the document so captions render with them. */
export async function registerBrandFonts(kit: BrandKit): Promise<string[]> {
  const failed: string[] = [];
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return failed;
  for (const f of kit.fonts) {
    try {
      const res = await fetch(f.dataUrl);
      const face = new FontFace(f.family, await res.arrayBuffer());
      await face.load();
      document.fonts.add(face);
      sessionFonts.set(f.family, f.dataUrl);
    } catch {
      failed.push(f.family);
    }
  }
  return failed;
}

// ---------------------------------------------------------------------------
// IndexedDB store
// ---------------------------------------------------------------------------
const DB_NAME = 'clipcut_brand_kits';
const STORE = 'kits';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? req.error ?? new Error('IndexedDB error'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB aborted'));
    });
  } finally {
    db.close();
  }
}

export async function listBrandKits(): Promise<BrandKit[]> {
  const raw = await withStore<unknown[]>('readonly', (s) => s.getAll());
  return (raw ?? [])
    .map((r) => sanitizeBrandKit(r))
    .filter((k): k is BrandKit => !!k)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveBrandKit(kit: BrandKit): Promise<void> {
  const clean = sanitizeBrandKit(kit);
  if (!clean) throw new Error('empty brand kit');
  const existing = await listBrandKits();
  if (!existing.some((k) => k.id === clean.id) && existing.length >= MAX_KITS) {
    throw new Error(`brand kit limit (${MAX_KITS}) reached`);
  }
  await withStore('readwrite', (s) => s.put(clean));
}

export async function deleteBrandKit(id: string): Promise<void> {
  await withStore('readwrite', (s) => s.delete(id));
}
