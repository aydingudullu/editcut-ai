import type {
  CameraTrackKeyframe,
  CaptionStyle,
  CropFrame,
  SafeZonePlatform,
} from '../types/studio';

/**
 * Face-safe and platform UI safe-zone caption placement engine.
 *
 * Adapted from ghost-editor's `safezone.mjs`:
 * Keeps every caption block off the speaker's eyes/mouth/face and clear of
 * Instagram Reels, TikTok, and YouTube Shorts UI overlays, using priority zones:
 *   1. below the chin (natural reading zone, closest to desired positionY)
 *   2. above the head (under top platform chrome)
 *   3. compact above-head (shrinks down to 70% height rather than covering the face)
 *   4. lower-face / chest fallback (as low as safeBottom permits, always below mouth)
 *
 * Uses zone-lock hysteresis across consecutive blocks so captions do not jump
 * unpredictably between top and bottom of the frame.
 */

export interface PlatformSafeMargins {
  /** Normalized top margin (fraction of canvas height). */
  topRatio: number;
  /** Normalized bottom margin (fraction of canvas height). */
  bottomRatio: number;
  /** Normalized right margin for action buttons (fraction of canvas width). */
  rightRatio: number;
  labelTr: string;
  labelEn: string;
}

/** Measured platform UI guides relative to 1080x1920 vertical frame. */
export const PLATFORM_SAFE_ZONES: Record<SafeZonePlatform, PlatformSafeMargins> = {
  instagram: {
    topRatio: 220 / 1920,
    bottomRatio: 420 / 1920,
    rightRatio: 130 / 1080,
    labelTr: 'Instagram Reels',
    labelEn: 'Instagram Reels',
  },
  tiktok: {
    topRatio: 160 / 1920,
    bottomRatio: 480 / 1920,
    rightRatio: 150 / 1080,
    labelTr: 'TikTok',
    labelEn: 'TikTok',
  },
  shorts: {
    topRatio: 140 / 1920,
    bottomRatio: 380 / 1920,
    rightRatio: 140 / 1080,
    labelTr: 'YouTube Shorts',
    labelEn: 'YouTube Shorts',
  },
  all: {
    topRatio: 220 / 1920,
    bottomRatio: 480 / 1920,
    rightRatio: 150 / 1080,
    labelTr: 'Tümü (Reels/TikTok/Shorts)',
    labelEn: 'All (Reels/TikTok/Shorts)',
  },
};

export type FaceSafeZoneMode = 'no-face' | 'below' | 'above' | 'above-compact' | 'lower-face';

export interface ScreenFaceSpan {
  top: number;
  bottom: number;
  left: number;
  right: number;
  eyes: number;
  mouth: number;
  seen: boolean;
}

export interface OccupiedScreenRect {
  t0: number;
  t1: number;
  y0: number;
  y1: number;
}

export interface FaceSafePlacementResult {
  mode: FaceSafeZoneMode;
  /** Center Y in pixels for the caption block. */
  centerY: number;
  /** Top Y in pixels for the caption block. */
  topY: number;
  /** Scale factor (0.7..1.0) applied when compact above-head is required. */
  scale: number;
  /** Computed vertical positionY percentage (5..95). */
  positionYPercent: number;
  safeTop: number;
  safeBottom: number;
  /** True if caption had to be moved away from the ideal Y or scaled. */
  adjusted: boolean;
}

/**
 * Determine whether face-safe & platform-safe placement should be active.
 * Confirmed product default: enabled automatically on vertical (9:16) canvases
 * unless the user explicitly turned `faceSafePlacement` off.
 */
export function isFaceSafeCaptionsEnabled(
  captionStyle: Pick<CaptionStyle, 'faceSafePlacement'>,
  width: number,
  height: number
): boolean {
  if (captionStyle.faceSafePlacement === false) return false;
  if (captionStyle.faceSafePlacement === true) return true;
  return height > width;
}

export interface MediaProjectionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Project tracked face bounding boxes over `[t0, t1]` into canvas screen pixels.
 */
export function computeScreenFaceSpan(
  keyframes: CameraTrackKeyframe[],
  mediaRect: MediaProjectionRect | null,
  t0: number,
  t1: number,
  canvasW: number,
  canvasH: number
): ScreenFaceSpan {
  const span: ScreenFaceSpan = {
    top: Infinity,
    bottom: -Infinity,
    left: Infinity,
    right: -Infinity,
    eyes: Infinity,
    mouth: -Infinity,
    seen: false,
  };
  if (!keyframes.length) return span;

  const rect: MediaProjectionRect = mediaRect ?? { x: 0, y: 0, w: canvasW, h: canvasH };
  const padWindow = 0.25;
  const relevant = keyframes.filter(
    (kf) => kf.time >= t0 - padWindow && kf.time <= t1 + padWindow && kf.faces.length > 0
  );

  // Fallback to nearest keyframe within 1.2s if card sits between sparse keyframes
  let samples = relevant;
  if (samples.length === 0) {
    const mid = (t0 + t1) / 2;
    let nearest: CameraTrackKeyframe | null = null;
    let bestDist = Infinity;
    for (const kf of keyframes) {
      if (kf.faces.length === 0) continue;
      const d = Math.abs(kf.time - mid);
      if (d < bestDist) {
        bestDist = d;
        nearest = kf;
      }
    }
    if (nearest && bestDist <= 1.2) {
      samples = [nearest];
    }
  }

  for (const kf of samples) {
    // Prefer the active speaker face when multiple faces exist, otherwise cover all visible faces
    const activeFaces = kf.faces.filter((f) => f.isActiveSpeaker);
    const targetFaces = activeFaces.length > 0 ? activeFaces : kf.faces;
    for (const face of targetFaces) {
      const fx = rect.x + face.x * rect.w;
      const fy = rect.y + face.y * rect.h;
      const fw = face.w * rect.w;
      const fh = face.h * rect.h;
      // Ignore faces completely off-screen
      if (fx + fw < 0 || fx > canvasW || fy + fh < 0 || fy > canvasH) continue;
      span.seen = true;
      span.left = Math.min(span.left, fx);
      span.right = Math.max(span.right, fx + fw);
      span.top = Math.min(span.top, fy);
      span.bottom = Math.max(span.bottom, fy + fh);
      span.eyes = Math.min(span.eyes, fy + fh * 0.34);
      span.mouth = Math.max(span.mouth, fy + fh * 0.76);
    }
  }

  return span;
}

/**
 * Compute optimal face-safe & platform-safe Y placement for a caption block.
 */
export function placeCaptionFaceSafe(params: {
  faceSpan: ScreenFaceSpan;
  canvasWidth: number;
  canvasHeight: number;
  blockHeightPx: number;
  idealPositionYPercent: number;
  platform?: SafeZonePlatform;
  prevMode?: FaceSafeZoneMode | null;
  occupiedRects?: OccupiedScreenRect[];
  t0?: number;
  t1?: number;
}): FaceSafePlacementResult {
  const {
    faceSpan,
    canvasHeight: H,
    blockHeightPx,
    idealPositionYPercent,
    platform = 'all',
    prevMode = null,
    occupiedRects = [],
    t0 = 0,
    t1 = 0,
  } = params;

  const isVertical = H >= params.canvasWidth;
  const margins = PLATFORM_SAFE_ZONES[platform] ?? PLATFORM_SAFE_ZONES.all;
  // On landscape (16:9), keep gentle 6% top/bottom padding instead of vertical mobile chrome
  const safeTop = Math.round(H * (isVertical ? margins.topRatio : 0.06));
  const safeBottom = Math.round(H * (1 - (isVertical ? margins.bottomRatio : 0.08)));
  const gap = Math.max(12, Math.round(H * 0.02));
  const h = Math.max(24, blockHeightPx);
  const maxTopY = Math.max(safeTop, safeBottom - h);
  const idealCenterY = (Math.max(5, Math.min(95, idealPositionYPercent)) / 100) * H;
  const idealTopY = Math.max(safeTop, Math.min(maxTopY, idealCenterY - h / 2));

  const opts: Partial<Record<FaceSafeZoneMode, number>> = {};
  const scaleFor: Partial<Record<FaceSafeZoneMode, number>> = {};

  if (!faceSpan.seen) {
    opts['no-face'] = idealTopY;
  } else {
    if (faceSpan.bottom + gap <= maxTopY) {
      opts.below = Math.max(faceSpan.bottom + gap, idealTopY);
    }
    if (faceSpan.top - gap - h >= safeTop) {
      opts.above = Math.max(safeTop, faceSpan.top - gap - h);
    } else if (faceSpan.top - gap - safeTop >= h * 0.7) {
      opts['above-compact'] = safeTop;
      scaleFor['above-compact'] = Math.max(0.7, Math.min(1, (faceSpan.top - gap - safeTop) / h));
    }
    // Last resort: stay as low as platform safeBottom allows, below the mouth
    opts['lower-face'] = Math.max(
      safeTop,
      Math.min(maxTopY, Math.max(faceSpan.mouth + Math.round(H * 0.03), maxTopY))
    );
  }

  const order: FaceSafeZoneMode[] = ['no-face', 'below', 'above', 'above-compact', 'lower-face'];
  // Zone-lock hysteresis: stay in the previous block's zone while it still fits
  let mode: FaceSafeZoneMode =
    prevMode && opts[prevMode] !== undefined && prevMode !== 'lower-face'
      ? prevMode
      : order.find((m) => opts[m] !== undefined) ?? 'no-face';

  let topY = opts[mode] ?? idealTopY;
  let scale = scaleFor[mode] ?? 1;

  // Step around any occupied graphic/card rectangle overlapping this time window
  const clashes = (y: number, effH: number) =>
    occupiedRects.find((o) => t0 < o.t1 && t1 > o.t0 && y < o.y1 && y + effH > o.y0);

  const hit = clashes(topY, h * scale);
  if (hit) {
    const effH = h * scale;
    const belowCard = hit.y1 + Math.round(gap * 0.5);
    const aboveCard = hit.y0 - Math.round(gap * 0.5) - effH;
    if (belowCard + effH <= safeBottom && (!faceSpan.seen || belowCard >= faceSpan.bottom)) {
      topY = belowCard;
    } else if (
      aboveCard >= safeTop &&
      (!faceSpan.seen || aboveCard + effH <= faceSpan.top || aboveCard >= faceSpan.bottom)
    ) {
      topY = aboveCard;
    } else {
      const altMode = order.find(
        (m) => m !== mode && opts[m] !== undefined && !clashes(opts[m]!, h * (scaleFor[m] ?? 1))
      );
      if (altMode) {
        mode = altMode;
        topY = opts[altMode]!;
        scale = scaleFor[altMode] ?? 1;
      }
    }
  }

  const effH = h * scale;
  const clampedTopY = Math.max(safeTop, Math.min(safeBottom - effH, topY));
  const centerY = clampedTopY + effH / 2;
  const positionYPercent = Math.max(6, Math.min(94, (centerY / Math.max(1, H)) * 100));
  const adjusted = Math.abs(positionYPercent - idealPositionYPercent) > 1.5 || scale < 0.99;

  return {
    mode,
    centerY,
    topY: clampedTopY,
    scale,
    positionYPercent,
    safeTop,
    safeBottom,
    adjusted,
  };
}

// Per-render-session hysteresis memory so live playback keeps zone-lock smooth
let lastSafeZoneMode: FaceSafeZoneMode | null = null;
let lastSafeZoneTime = -1;

export function resetFaceSafeHysteresis(): void {
  lastSafeZoneMode = null;
  lastSafeZoneTime = -1;
}

/**
 * Convenience wrapper used by the live Canvas compositor & exporter.
 * Returns a derived CaptionStyle whose `positionY` (and optional `fontSize`)
 * keeps captions clear of the speaker's face and platform UI chrome.
 */
export function resolveFaceSafeCaptionStyle(params: {
  captionStyle: CaptionStyle;
  cropFrame: CropFrame;
  mediaRect: MediaProjectionRect | null;
  currentTime: number;
  width: number;
  height: number;
  occupiedRects?: OccupiedScreenRect[];
}): { style: CaptionStyle; placement: FaceSafePlacementResult | null } {
  const { captionStyle, cropFrame, mediaRect, currentTime, width, height, occupiedRects } = params;
  if (!isFaceSafeCaptionsEnabled(captionStyle, width, height)) {
    return { style: captionStyle, placement: null };
  }

  // Reset hysteresis if playhead scrubbed far away (> 1.5s jump)
  if (lastSafeZoneTime >= 0 && Math.abs(currentTime - lastSafeZoneTime) > 1.5) {
    lastSafeZoneMode = null;
  }

  const keyframes = cropFrame.focalTrack.length > 0 ? cropFrame.focalTrack : cropFrame.rawFocalTrack ?? [];
  const faceSpan = computeScreenFaceSpan(
    keyframes,
    mediaRect,
    Math.max(0, currentTime - 0.15),
    currentTime + 0.35,
    width,
    height
  );

  // Estimate rendered caption block height (2 lines + background padding)
  const scaleRef = Math.min(width, height) / 1080;
  const fontPx = Math.max(20, (captionStyle.fontSize || 54) * scaleRef);
  const estLines = captionStyle.wordsPerLine <= 3 ? 1.4 : 2.1;
  const blockHeightPx = Math.round(fontPx * 1.28 * estLines + 28 * scaleRef);

  const placement = placeCaptionFaceSafe({
    faceSpan,
    canvasWidth: width,
    canvasHeight: height,
    blockHeightPx,
    idealPositionYPercent: captionStyle.positionY,
    platform: captionStyle.safeZonePlatform ?? 'all',
    prevMode: lastSafeZoneMode,
    occupiedRects,
    t0: currentTime,
    t1: currentTime + 0.35,
  });

  lastSafeZoneMode = placement.mode;
  lastSafeZoneTime = currentTime;

  if (!placement.adjusted) {
    return { style: captionStyle, placement };
  }

  return {
    style: {
      ...captionStyle,
      positionY: placement.positionYPercent,
      fontSize:
        placement.scale < 0.99
          ? Math.max(24, Math.round(captionStyle.fontSize * placement.scale))
          : captionStyle.fontSize,
    },
    placement,
  };
}
