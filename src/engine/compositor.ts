import {
  AspectRatio,
  AuraPaletteId,
  CameraTrackKeyframe,
  CaptionStyle,
  CaptionWord,
  ColorGrade,
  CropFrame,
  CustomLut,
  DirectorSceneCut,
  FadeCurve,
  KineticPaletteId,
  Language,
  LogoOverlayConfig,
  LutPresetId,
  MatchScorebugConfig,
  MediaAsset,
  SceneBgMode,
  ScoreboardCorner,
  ScoreboardOcrReading,
  SpeakerProfile,
  SpeedRampPreset,
  TimelineClip,
  TimelineTrack,
} from '../types/studio';
import { findClipSeams, heldClipTime, transitionSeconds, type ClipSeam, type SeamFrameSource } from './clipSeams';
import { evaluateClipTransformAt } from './transformKeyframes';
import { hasRtl, isRtlText, joinCaptionTexts, needsSpaceBetween, visualWordOrder } from './captionText';
import { formatCensoredText, groupWordsIntoLines } from './harfiyenEngine';
import { detectCaptionLocale, toCaptionCase, type CaptionCaseLocale } from './captionLocale';
import {
  defaultCharsPerLine,
  emojiForWord,
  pickActiveCaptionCard,
  pickEmphasisWords,
  semanticLineBreak,
} from './captionLayout';
import { entryState, gradientPoints } from './captionStyleV2';
import { applyCubeLutToContext } from './cubeLutEngine';
import { evaluateCropFocalAtTime } from './faceTrackingEngine';
import { resolveFaceSafeCaptionStyle } from './faceSafeCaptions';
import { layerAnimationState } from './layerAnimation';
import { getScoreboardRoiBox } from './directorOcrEngine';

export function getCanvasResolution(
  aspectRatio: AspectRatio,
  cropFrame?: CropFrame,
  quality: 'full' | 'half' = 'full'
): { width: number; height: number } {
  const mult = quality === 'half' ? 0.6 : 1;
  const even = (n: number) => Math.max(2, Math.round((n * mult) / 2) * 2);

  if (aspectRatio === '9:16') return { width: even(720), height: even(1280) };
  if (aspectRatio === '4:5') return { width: even(864), height: even(1080) };
  if (aspectRatio === '1:1') return { width: even(960), height: even(960) };
  if (aspectRatio === 'free' && cropFrame) {
    return {
      width: even(1280 * cropFrame.freeWidthRatio),
      height: even(720 * cropFrame.freeHeightRatio),
    };
  }
  return { width: even(1280), height: even(720) };
}

/**
 * Layer offsets (clip.transform.x/y) are stored in pixels of the full-quality player.
 * Every other output size scales them by this, so a layer stays where the user put it.
 */
export function layerOffsetScale(aspectRatio: AspectRatio, cropFrame: CropFrame, width: number): number {
  return width / getCanvasResolution(aspectRatio, cropFrame).width;
}

export function buildCssFilterFromColor(color: ColorGrade): string {
  let brightness = 1 + color.exposure / 120;
  let contrast = 1 + color.contrast / 100;
  let saturate = 1 + color.saturation / 100;
  let sepia = 0;
  let hueRotate = color.tint * 0.45;
  let grayscale = 0;

  const lutMap: Record<LutPresetId, () => void> = {
    none: () => {},
    custom: () => {},
    kodachrome: () => {
      contrast *= 1.14;
      saturate *= 1.2;
      sepia += 0.16;
      hueRotate -= 4;
    },
    teal_orange: () => {
      contrast *= 1.18;
      saturate *= 1.25;
      hueRotate -= 10;
    },
    matte_film: () => {
      brightness *= 1.04;
      contrast *= 0.88;
      saturate *= 0.84;
      sepia += 0.12;
    },
    noir: () => {
      grayscale = 1;
      contrast *= 1.32;
      brightness *= 0.96;
    },
    rec709: () => {
      contrast *= 1.08;
      saturate *= 1.12;
    },
  };
  lutMap[color.lut]();

  if (color.temperature > 0) {
    sepia += (color.temperature / 100) * 0.35;
  } else if (color.temperature < 0) {
    hueRotate += (color.temperature / 100) * 24;
  }

  brightness = Math.max(0.2, Math.min(2.4, brightness + color.highlights * 0.002 + color.shadows * 0.0015));
  contrast = Math.max(0.2, Math.min(2.5, contrast));
  saturate = Math.max(0, Math.min(2.8, saturate));

  const parts: string[] = [];
  if (Math.abs(brightness - 1) > 0.004) parts.push(`brightness(${brightness.toFixed(3)})`);
  if (Math.abs(contrast - 1) > 0.004) parts.push(`contrast(${contrast.toFixed(3)})`);
  if (Math.abs(saturate - 1) > 0.004) parts.push(`saturate(${saturate.toFixed(3)})`);
  if (sepia > 0.004) parts.push(`sepia(${sepia.toFixed(3)})`);
  if (Math.abs(hueRotate) > 0.2) parts.push(`hue-rotate(${hueRotate.toFixed(1)}deg)`);
  if (grayscale > 0) parts.push(`grayscale(${grayscale})`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function computeFadeCurve(rawP: number, curve: FadeCurve = 'ease_in_out'): number {
  const p = Math.max(0, Math.min(1, rawP));
  if (curve === 'linear') return p;
  if (curve === 'exponential') return p * p;
  if (curve === 's_curve') return p * p * p * (p * (p * 6 - 15) + 10);
  // ease_in_out smoothstep
  return p * p * (3 - 2 * p);
}

export function computeSpeedRampTime(
  localTime: number,
  clipDuration: number,
  speed: number,
  ramp: SpeedRampPreset
): number {
  const norm = clipDuration > 0 ? Math.max(0, Math.min(1, localTime / clipDuration)) : 0;
  let factor = norm;
  if (ramp === 'ease_in_out') {
    factor = norm < 0.5 ? 2 * norm * norm : 1 - Math.pow(-2 * norm + 2, 2) / 2;
  } else if (ramp === 'bullet_dip') {
    factor = norm + Math.sin(norm * Math.PI * 2) * 0.14;
  } else if (ramp === 'flash_fast') {
    factor = Math.pow(norm, 0.72);
  }
  return Math.max(0, factor * clipDuration * speed);
}

export interface CropMediaPanInput {
  width: number;
  height: number;
  drawW: number;
  drawH: number;
  effZoom: number;
  targetNormX: number | null;
  targetNormY: number | null;
  effFocalX: number;
  effFocalY: number;
  targetAnchorY: number;
  useOverflowPan: boolean;
}

/**
 * Computes exact pixel-centered media pan offsets inside the outer-scaled canvas
 * (`ctx.scale(effZoom)` around canvas center) so `(targetNormX, targetNormY)`
 * lands precisely at `(width * 0.5, height * targetAnchorY)` with zero black bars.
 */
export function computeCropMediaPan(input: CropMediaPanInput): {
  mediaPanX: number;
  mediaPanY: number;
  maxPanX: number;
  maxPanY: number;
} {
  const {
    width,
    height,
    drawW,
    drawH,
    effZoom,
    targetNormX,
    targetNormY,
    effFocalX,
    effFocalY,
    targetAnchorY,
    useOverflowPan,
  } = input;
  const safeZoom = Math.max(0.01, effZoom);
  const maxPanX = useOverflowPan ? Math.max(0, (drawW * safeZoom - width) / (2 * safeZoom)) : 0;
  const maxPanY = useOverflowPan ? Math.max(0, (drawH * safeZoom - height) / (2 * safeZoom)) : 0;

  let mediaPanX = 0;
  let mediaPanY = 0;
  if (useOverflowPan) {
    if (targetNormX != null) {
      const desiredPanX = (0.5 - targetNormX) * drawW;
      mediaPanX = Math.max(-maxPanX, Math.min(maxPanX, desiredPanX));
    } else {
      mediaPanX = Math.max(-maxPanX, Math.min(maxPanX, effFocalX * maxPanX));
    }
    if (targetNormY != null) {
      // Exact screen-space solve: height/2 + ((targetNormY - 0.5)*drawH + mediaPanY)*safeZoom = targetAnchorY*height
      const desiredPanY =
        (targetAnchorY - 0.5) * (height / safeZoom) - (targetNormY - 0.5) * drawH;
      mediaPanY = Math.max(-maxPanY, Math.min(maxPanY, desiredPanY));
    } else {
      mediaPanY = Math.max(-maxPanY, Math.min(maxPanY, effFocalY * maxPanY));
    }
  }

  return { mediaPanX, mediaPanY, maxPanX, maxPanY };
}

export interface CompositorInput {
  /** With the crop frame, says how big the player canvas is: layer offsets are measured on it. */
  aspectRatio: AspectRatio;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  currentTime: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  assets: Map<string, MediaAsset>;
  mediaElements: Map<string, HTMLVideoElement | HTMLImageElement>;
  /** Optional zero-copy VideoFrame or canvas overrides (used by fast mediabunny export). */
  frameOverrides?: Map<string, VideoFrame | HTMLCanvasElement | OffscreenCanvas>;
  /** Last pictures of clips a transition holds under the next one. */
  seamFrames?: SeamFrameSource;
  captions: CaptionWord[];
  translatedCaptions?: CaptionWord[];
  speakers?: SpeakerProfile[];
  logoOverlay?: LogoOverlayConfig;
  audioEnergy?: number; // 0..1 live audio level for Aura & Pulse kinetic reactivity
  captionStyle: CaptionStyle;
  cropFrame: CropFrame;
  customLuts?: Map<string, CustomLut>;
  matchScorebug?: MatchScorebugConfig;
  showFaceTrackingOverlay?: boolean;
  directorOverlay?: {
    enabled: boolean;
    lang: Language;
    sceneCuts: DirectorSceneCut[];
    totalDuration: number;
    ocrEnabled: boolean;
    ocrScanning: boolean;
    ocrCorner: ScoreboardCorner;
    lastOcrReading: ScoreboardOcrReading | null;
    planTitle?: string;
  };
  showSafeMargins: boolean;
  previewOnlyGuides?: boolean;
  /**
   * Filled with where each text and solid layer sits on the frame (canvas
   * pixels, at its resting place), so the player can pick and drag them.
   */
  layerBoxes?: LayerBox[];
  splitCompare?: boolean;
  splitCompareX?: number; // 0..1
}

export const CAPTION_LAYER_ID = '__clipcut_captions__';

export interface LayerBox {
  clipId: string;
  /** Distinguishes clip overlays (text/solid) from the live caption overlay. */
  kind?: 'clip' | 'caption';
  /** Centre and size in canvas pixels. */
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotation: number;
}

interface MediaDrawRect {
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
  effZoom: number;
}

/**
 * Notes where a text or solid layer rests on the frame: its box in the layer's
 * own drawing space, moved by the clip's position and size (not by its
 * animation, so the box holds still while the layer animates).
 */
function recordLayerBox(
  input: CompositorInput,
  clip: TimelineClip,
  localCx: number,
  localCy: number,
  localW: number,
  localH: number
) {
  const boxes = input.layerBoxes;
  if (!boxes || boxes.some((b) => b.clipId === clip.id)) return;
  const { width, height } = input;
  const scale = Math.abs(clip.transform.scale || 1);
  const offsetScale = layerOffsetScale(input.aspectRatio, input.cropFrame, width);
  boxes.push({
    clipId: clip.id,
    cx: width / 2 + clip.transform.x * offsetScale + (localCx - width / 2) * scale,
    cy: height / 2 + clip.transform.y * offsetScale + (localCy - height / 2) * scale,
    w: localW * scale,
    h: localH * scale,
    rotation: clip.transform.rotation || 0,
  });
}

let seamMixCanvas: HTMLCanvasElement | null = null;

/** Copies what is on the canvas so far: the scene a transition fades away from. */
function copyForSeamMix(ctx: CanvasRenderingContext2D, width: number, height: number): HTMLCanvasElement {
  seamMixCanvas ??= document.createElement('canvas');
  if (seamMixCanvas.width !== width || seamMixCanvas.height !== height) {
    seamMixCanvas.width = width;
    seamMixCanvas.height = height;
  }
  const copy = seamMixCanvas.getContext('2d');
  if (copy) {
    copy.globalCompositeOperation = 'copy';
    copy.drawImage(ctx.canvas, 0, 0, width, height);
  }
  return seamMixCanvas;
}

function drawVisualLayersPass(
  input: CompositorInput,
  applyColorGrade: boolean,
  clipRect?: { x: number; y: number; w: number; h: number }
): MediaDrawRect | null {
  const {
    ctx,
    width,
    height,
    currentTime,
    tracks,
    clips,
    assets,
    mediaElements,
    frameOverrides,
    cropFrame,
    customLuts,
  } = input;

  ctx.save();
  if (clipRect) {
    ctx.beginPath();
    ctx.rect(clipRect.x, clipRect.y, clipRect.w, clipRect.h);
    ctx.clip();
  }

  const bgMode: SceneBgMode = input.captionStyle.bgMode ?? 'video';
  if (bgMode === 'aura' || bgMode === 'halo' || bgMode === 'horizon' || bgMode === 'ridges') {
    renderHarfiyenAuraBackground(
      ctx,
      width,
      height,
      currentTime,
      bgMode,
      input.captionStyle.auraPalette ?? 'cini',
      input.audioEnergy ?? 0.35
    );
    ctx.restore();
    return null;
  }

  ctx.fillStyle = '#050507';
  ctx.fillRect(0, 0, width, height);

  const videoTracks = tracks.filter((tr) => tr.type === 'video' && !tr.muted && !tr.hidden);
  const soloTracks = videoTracks.filter((tr) => tr.solo);
  const activeTracks = soloTracks.length > 0 ? soloTracks : videoTracks;
  const activeTrackIds = new Set(activeTracks.map((tr) => tr.id));

  const visibleClips = clips
    .filter(
      (c) =>
        c.type !== 'audio' &&
        activeTrackIds.has(c.trackId) &&
        currentTime >= c.startTime &&
        currentTime <= c.startTime + c.duration
    )
    .sort((a, b) => {
      const idxA = tracks.findIndex((tr) => tr.id === a.trackId);
      const idxB = tracks.findIndex((tr) => tr.id === b.trackId);
      return idxB - idxA;
    });

  let activeCustomLut: CustomLut | undefined;
  let primaryMediaRect: MediaDrawRect | null = null;

  // Inside a blend transition the outgoing clip's last picture stays under the
  // incoming one, and its own exit is left out: the seam plays only once.
  const seams = findClipSeams(clips);
  const activeSeams = seams.filter(
    (s) => currentTime >= s.incoming.startTime && currentTime < s.incoming.startTime + s.durationSec
  );
  const outgoingIds = new Set(seams.map((s) => s.outgoing.id));
  const layers: Array<{ clip: TimelineClip; at: number; seam?: ClipSeam; held?: boolean }> = [];
  for (const clip of visibleClips) {
    if (activeSeams.some((s) => s.outgoing.id === clip.id)) continue;
    const seam = activeSeams.find((s) => s.incoming.id === clip.id);
    if (seam) {
      layers.push({
        clip: { ...seam.outgoing, transitionIn: 'none', transitionOut: 'none', fadeIn: 0 },
        at: heldClipTime(seam.outgoing),
        seam,
        held: true,
      });
    }
    layers.push({ clip, at: currentTime, seam });
  }

  for (const { clip, at, seam, held } of layers) {
    const localTime = at - clip.startTime;
    const remaining = clip.duration - localTime;
    const transDur = transitionSeconds(clip);
    const transInDur = seam ? seam.durationSec : transDur;
    const transitionIn = seam && !held ? seam.type : clip.transitionIn;
    const transitionOut = outgoingIds.has(clip.id) ? 'none' : clip.transitionOut;
    const curve: FadeCurve = clip.fadeCurve ?? 'ease_in_out';

    const animatedTransform = evaluateClipTransformAt(clip, localTime);
    let alpha = animatedTransform.opacity;
    let slideOffsetX = 0;
    let slideOffsetY = 0;
    let wipeProgressX = 1;
    let wipeProgressY = 1;
    let splitRevealProgress = 1;
    let irisRadiusRatio = -1;
    let dipBlackOverlay = 0;
    let dipWhiteOverlay = 0;
    let flashBurnOverlay = 0;
    let transScale = 1;
    let transRotationDeg = 0;
    let transBlurPx = 0;
    let glitchIntensity = 0;

    if (clip.fadeIn > 0 && localTime < clip.fadeIn) {
      alpha *= computeFadeCurve(localTime / clip.fadeIn, curve);
    }
    if (clip.fadeOut > 0 && remaining < clip.fadeOut) {
      alpha *= computeFadeCurve(remaining / clip.fadeOut, curve);
    }

    // Advanced ClipCut Transition-IN Engine (18 types)
    let seamMix = 1;
    if (transitionIn !== 'none' && localTime < transInDur) {
      const alphaBefore = alpha;
      const p = computeFadeCurve(localTime / transInDur, curve);
      const inv = 1 - p;
      switch (transitionIn) {
        case 'cross_dissolve':
          alpha *= p;
          break;
        case 'dip_black':
          dipBlackOverlay = Math.max(dipBlackOverlay, inv);
          break;
        case 'dip_white':
          dipWhiteOverlay = Math.max(dipWhiteOverlay, inv);
          break;
        case 'flash_burn':
          flashBurnOverlay = Math.max(flashBurnOverlay, inv);
          transScale *= 1 + inv * 0.1;
          break;
        case 'slide_left':
          slideOffsetX += inv * width;
          break;
        case 'slide_right':
          slideOffsetX -= inv * width;
          break;
        case 'wipe':
          wipeProgressX = Math.min(wipeProgressX, p);
          break;
        case 'wipe_vertical':
          wipeProgressY = Math.min(wipeProgressY, p);
          break;
        case 'split_reveal':
          splitRevealProgress = Math.min(splitRevealProgress, p);
          break;
        case 'zoom_in':
          transScale *= 1 + inv * 0.65;
          alpha *= Math.min(1, p * 1.4);
          transBlurPx = Math.max(transBlurPx, inv * 8);
          break;
        case 'zoom_out':
          transScale *= 0.65 + p * 0.35;
          alpha *= p;
          break;
        case 'whip_pan':
          slideOffsetX += inv * inv * width * 0.85;
          transBlurPx = Math.max(transBlurPx, inv * 16);
          break;
        case 'spin_zoom':
          transRotationDeg += inv * 38;
          transScale *= 1 + inv * 0.58;
          transBlurPx = Math.max(transBlurPx, inv * 10);
          alpha *= Math.min(1, p * 1.45);
          break;
        case 'shake_cut':
          slideOffsetX += Math.sin(localTime * 95) * inv * width * 0.048;
          slideOffsetY += Math.cos(localTime * 115) * inv * height * 0.042;
          transScale *= 1 + inv * 0.14;
          transBlurPx = Math.max(transBlurPx, inv * 5);
          break;
        case 'blur_dissolve':
          transBlurPx = Math.max(transBlurPx, inv * 22);
          alpha *= p;
          break;
        case 'glitch_cut':
          glitchIntensity = Math.max(glitchIntensity, inv);
          break;
        case 'iris_circle':
          irisRadiusRatio = p;
          break;
      }
      if (seam && !held) {
        // Between two scenes the fade is a mix of both finished pictures (see below).
        seamMix = alphaBefore > 0 ? Math.min(1, alpha / alphaBefore) : 1;
        alpha = alphaBefore;
      }
    }

    // Advanced ClipCut Transition-OUT Engine (18 types)
    if (transitionOut !== 'none' && remaining < transDur) {
      const p = computeFadeCurve(remaining / transDur, curve);
      const inv = 1 - p;
      switch (transitionOut) {
        case 'cross_dissolve':
          alpha *= p;
          break;
        case 'dip_black':
          dipBlackOverlay = Math.max(dipBlackOverlay, inv);
          break;
        case 'dip_white':
          dipWhiteOverlay = Math.max(dipWhiteOverlay, inv);
          break;
        case 'flash_burn':
          flashBurnOverlay = Math.max(flashBurnOverlay, inv);
          transScale *= 1 + inv * 0.1;
          break;
        case 'slide_left':
          slideOffsetX -= inv * width;
          break;
        case 'slide_right':
          slideOffsetX += inv * width;
          break;
        case 'wipe':
          wipeProgressX = Math.min(wipeProgressX, p);
          break;
        case 'wipe_vertical':
          wipeProgressY = Math.min(wipeProgressY, p);
          break;
        case 'split_reveal':
          splitRevealProgress = Math.min(splitRevealProgress, p);
          break;
        case 'zoom_in':
          transScale *= 1 + inv * 0.55;
          alpha *= Math.min(1, p * 1.3);
          transBlurPx = Math.max(transBlurPx, inv * 7);
          break;
        case 'zoom_out':
          transScale *= 0.7 + p * 0.3;
          alpha *= p;
          break;
        case 'whip_pan':
          slideOffsetX -= inv * inv * width * 0.85;
          transBlurPx = Math.max(transBlurPx, inv * 16);
          break;
        case 'spin_zoom':
          transRotationDeg -= inv * 38;
          transScale *= 1 + inv * 0.52;
          transBlurPx = Math.max(transBlurPx, inv * 10);
          alpha *= Math.min(1, p * 1.4);
          break;
        case 'shake_cut':
          slideOffsetX += Math.sin(remaining * 95) * inv * width * 0.048;
          slideOffsetY += Math.cos(remaining * 115) * inv * height * 0.042;
          transScale *= 1 + inv * 0.14;
          transBlurPx = Math.max(transBlurPx, inv * 5);
          break;
        case 'blur_dissolve':
          transBlurPx = Math.max(transBlurPx, inv * 22);
          alpha *= p;
          break;
        case 'glitch_cut':
          glitchIntensity = Math.max(glitchIntensity, inv);
          break;
        case 'iris_circle':
          irisRadiusRatio = irisRadiusRatio < 0 ? p : Math.min(irisRadiusRatio, p);
          break;
      }
    }

    // Entrance and exit animation of a text or solid layer, around its own place.
    let textReveal = 1;
    if (clip.type === 'text' || clip.type === 'solid') {
      const anim = layerAnimationState(clip, localTime);
      alpha *= anim.alpha;
      slideOffsetX += anim.dx * height;
      slideOffsetY += anim.dy * height;
      transScale *= anim.scale;
      transBlurPx = Math.max(transBlurPx, anim.blurPx);
      textReveal = anim.reveal;
    }

    // Real-Time Clip Video Effects Engine (14 popular CapCut/Premiere effects)
    const fxId = clip.videoEffect ?? 'none';
    const fxInt = Math.max(0.1, Math.min(1, clip.videoEffectIntensity ?? 0.7));
    let fxOffsetX = 0;
    let fxOffsetY = 0;
    let fxScale = 1;
    let fxRotDeg = 0;
    let fxBlurPx = 0;
    let fxCssFilterExtra = '';

    if (fxId === 'shake') {
      fxOffsetX = (Math.sin(localTime * 42) * 0.65 + Math.cos(localTime * 73) * 0.35) * width * 0.026 * fxInt;
      fxOffsetY = (Math.cos(localTime * 49) * 0.65 + Math.sin(localTime * 81) * 0.35) * height * 0.022 * fxInt;
      fxRotDeg = Math.sin(localTime * 36) * 2.2 * fxInt;
      fxScale = 1 + 0.09 * fxInt;
    } else if (fxId === 'zoom_pulse') {
      const pulse = Math.pow(Math.abs(Math.sin(localTime * Math.PI * 1.85)), 3);
      fxScale = 1 + pulse * 0.16 * fxInt;
    } else if (fxId === 'blur_focus') {
      fxBlurPx = 11 * fxInt;
    } else if (fxId === 'motion_sway') {
      fxOffsetX = Math.sin(localTime * 2.1) * width * 0.02 * fxInt;
      fxOffsetY = Math.cos(localTime * 1.6) * height * 0.014 * fxInt;
      fxRotDeg = Math.sin(localTime * 1.8) * 2.4 * fxInt;
      fxScale = 1 + 0.075 * fxInt;
    } else if (fxId === 'flash_strobe') {
      const wave = Math.sin(localTime * Math.PI * 6.5);
      if (wave > 0.55) {
        fxCssFilterExtra += ` brightness(${(1 + 0.45 * fxInt).toFixed(2)}) contrast(${(1 + 0.18 * fxInt).toFixed(2)})`;
      } else if (wave < -0.55) {
        dipBlackOverlay = Math.max(dipBlackOverlay, 0.72 * fxInt);
      }
    } else if (fxId === 'dreamy_glow') {
      fxCssFilterExtra += ` brightness(${(1 + 0.12 * fxInt).toFixed(2)}) saturate(${(1 + 0.16 * fxInt).toFixed(2)})`;
    } else if (fxId === 'rgb_glitch') {
      const burst = Math.sin(localTime * 7.5) > 0.35 ? 0.9 * fxInt : 0.28 * fxInt;
      glitchIntensity = Math.max(glitchIntensity, burst);
    } else if (fxId === 'vhs_retro') {
      fxCssFilterExtra += ` sepia(${(0.24 * fxInt).toFixed(2)}) contrast(${(1 + 0.08 * fxInt).toFixed(2)}) saturate(${(1 - 0.16 * fxInt).toFixed(2)})`;
      fxOffsetX = Math.sin(localTime * 29) > 0.9 ? Math.sin(localTime * 110) * 6 * fxInt : 0;
    }

    const outgoingPicture = seamMix < 1 ? copyForSeamMix(ctx, width, height) : null;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

    if (wipeProgressX < 1) {
      ctx.beginPath();
      ctx.rect(0, 0, width * wipeProgressX, height);
      ctx.clip();
    }
    if (wipeProgressY < 1) {
      ctx.beginPath();
      ctx.rect(0, 0, width, height * wipeProgressY);
      ctx.clip();
    }
    if (splitRevealProgress < 1) {
      const revW = width * splitRevealProgress;
      ctx.beginPath();
      ctx.rect((width - revW) / 2, 0, revW, height);
      ctx.clip();
    }
    if (irisRadiusRatio >= 0 && irisRadiusRatio < 1) {
      const maxR = Math.hypot(width, height) * 0.55;
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, Math.max(2, maxR * irisRadiusRatio), 0, Math.PI * 2);
      ctx.clip();
    }

    // On the bottom layer the new scene brings its own black bars along, so the
    // old one does not show beside it until the transition ends.
    if (seam && !held && layers[1]?.clip === clip) {
      ctx.save();
      ctx.translate(width / 2 + slideOffsetX, height / 2 + slideOffsetY);
      ctx.rotate((transRotationDeg * Math.PI) / 180);
      ctx.scale(transScale, transScale);
      ctx.fillStyle = '#050507';
      ctx.fillRect(-width / 2, -height / 2, width, height);
      ctx.restore();
    }

    // Pixel-Perfect MediaPipe Face/Speaker Camera Track + Interactive Crop Focal Pan/Zoom
    const evaluatedCrop = evaluateCropFocalAtTime(cropFrame, at);
    const isMediaClip = clip.type === 'video' || clip.type === 'image';
    const effFocalX = isMediaClip ? evaluatedCrop.focalX : 0;
    const effFocalY = isMediaClip ? evaluatedCrop.focalY : 0;
    const effZoom = isMediaClip ? evaluatedCrop.zoom : 1;
    const activeVLayout =
      clip.trackId === 'V1' && isMediaClip && height >= width
        ? evaluatedCrop.verticalLayout
        : undefined;
    const isCustomVerticalLayout = Boolean(
      activeVLayout && activeVLayout !== 'auto_speaker'
    );

    const clipAsset = isMediaClip ? assets.get(clip.assetId) : undefined;
    const overrideFrame = clipAsset ? frameOverrides?.get(clipAsset.id) : undefined;
    const heldFrame = held && clipAsset ? input.seamFrames?.get(clip, clipAsset) : undefined;
    const clipMediaEl = heldFrame ?? overrideFrame ?? (clipAsset ? mediaElements.get(clipAsset.id) : undefined);
    const useOverflowPan = Boolean(
      isMediaClip && clipAsset && clipMediaEl && cropFrame.fitMode === 'fill'
    );

    const glitchJitterX =
      glitchIntensity > 0.05 ? Math.sin(at * 190) * glitchIntensity * 28 : 0;

    const panX = useOverflowPan || isCustomVerticalLayout ? 0 : effFocalX * width * 0.35;
    const panY = useOverflowPan || isCustomVerticalLayout ? 0 : effFocalY * height * 0.35;
    const outerZoom = isCustomVerticalLayout ? 1 : effZoom;

    const offsetScale = layerOffsetScale(input.aspectRatio, cropFrame, width);
    ctx.translate(
      width / 2 + animatedTransform.x * offsetScale + slideOffsetX + fxOffsetX + glitchJitterX + panX,
      height / 2 + animatedTransform.y * offsetScale + slideOffsetY + fxOffsetY + panY
    );
    ctx.rotate(((animatedTransform.rotation + transRotationDeg + fxRotDeg) * Math.PI) / 180);
    ctx.scale(
      animatedTransform.scale * outerZoom * transScale * fxScale * (animatedTransform.flipH ? -1 : 1),
      animatedTransform.scale * outerZoom * transScale * fxScale * (animatedTransform.flipV ? -1 : 1)
    );
    ctx.translate(-width / 2, -height / 2);

    const baseFilter = applyColorGrade ? buildCssFilterFromColor(clip.color) : 'none';
    const totalBlurPx = Math.max(transBlurPx, fxBlurPx);
    const blurPart = totalBlurPx > 0.3 ? ` blur(${totalBlurPx.toFixed(1)}px)` : '';
    const glitchPart =
      glitchIntensity > 0.05
        ? ` hue-rotate(${Math.round(Math.sin(at * 140) * glitchIntensity * 75)}deg) contrast(${(1 + glitchIntensity * 0.45).toFixed(2)})`
        : '';
    const nextClipFilter =
      baseFilter === 'none'
        ? (blurPart + glitchPart + fxCssFilterExtra).trim() || 'none'
        : `${baseFilter}${blurPart}${glitchPart}${fxCssFilterExtra}`;
    setCanvasFilter(ctx, nextClipFilter);

    if (applyColorGrade && clip.color.lut === 'custom' && clip.color.customLutId && customLuts) {
      // The LUT covers the whole frame, so the scene that stays decides it.
      if (!held) activeCustomLut = customLuts.get(clip.color.customLutId);
    }

    if (clip.type === 'solid' && clip.solidConfig) {
      if (clip.solidConfig.gradient) {
        const g = ctx.createLinearGradient(0, 0, width, height);
        g.addColorStop(0, clip.solidConfig.color);
        g.addColorStop(1, clip.solidConfig.secondaryColor || '#09090B');
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = clip.solidConfig.color;
      }
      ctx.fillRect(0, 0, width, height);
      recordLayerBox(input, clip, width / 2, height / 2, width, height);
    } else if (clip.type === 'text' && clip.textConfig) {
      const cfg = clip.textConfig;
      const baseDim = Math.min(width, height);
      const maxBoxW = width * 0.82;
      let scaledSize = Math.max(18, Math.min(78, Math.round((cfg.fontSize / 1080) * baseDim * 1.08)));

      setCanvasFilter(ctx, blurPart.trim() || 'none');
      ctx.textAlign = cfg.align;
      ctx.textBaseline = 'middle';

      // Multi-line word wrap constrained cleanly inside 82% of canvas width (max 3 lines)
      const wrapLines = (fontPx: number): string[] => {
        ctx.font = `${cfg.fontWeight} ${fontPx}px "${cfg.fontFamily}", "Plus Jakarta Sans", sans-serif`;
        const rawWords = cfg.content.trim().split(/\s+/).filter(Boolean);
        if (rawWords.length === 0) return [];
        const lines: string[] = [];
        let cur = '';
        for (const w of rawWords) {
          const candidate = cur ? `${cur} ${w}` : w;
          if (cur && ctx.measureText(candidate).width > maxBoxW) {
            lines.push(cur);
            cur = w;
          } else {
            cur = candidate;
          }
        }
        if (cur) lines.push(cur);
        return lines;
      };

      let lines = wrapLines(scaledSize);
      while (
        scaledSize > 18 &&
        (lines.length > 3 || lines.some((ln) => ctx.measureText(ln).width > maxBoxW))
      ) {
        scaledSize = Math.max(18, scaledSize - 3);
        lines = wrapLines(scaledSize);
      }
      if (lines.length > 3) {
        lines = [lines[0], lines[1], `${lines.slice(2).join(' ').slice(0, 26).trim()}…`];
      }

      ctx.font = `${cfg.fontWeight} ${scaledSize}px "${cfg.fontFamily}", "Plus Jakarta Sans", sans-serif`;
      const tx = cfg.align === 'left' ? width * 0.09 : cfg.align === 'right' ? width * 0.91 : width / 2;
      const ty = height * 0.5;
      const lineHeight = Math.round(scaledSize * 1.24);
      const maxLineW = lines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
      const subtextSize = Math.max(12, Math.round(scaledSize * 0.44));
      const subtextBlockH = cfg.subtext ? subtextSize * 1.45 : 0;
      const totalTextH = lines.length * lineHeight + subtextBlockH;

      {
        // The box the player uses to pick the layer: the background box, or the text itself.
        const padX = cfg.bgColor && cfg.bgColor !== 'transparent' ? Math.round(scaledSize * 0.65) : 6;
        const padY = cfg.bgColor && cfg.bgColor !== 'transparent' ? Math.round(scaledSize * 0.36) : 6;
        const boxW = Math.min(width * 0.9, maxLineW + padX * 2);
        const boxCx =
          cfg.align === 'left' ? tx - padX + boxW / 2 : cfg.align === 'right' ? tx + padX - boxW / 2 : tx;
        recordLayerBox(input, clip, boxCx, ty, boxW, totalTextH + padY * 2);
      }

      if (cfg.bgColor && cfg.bgColor !== 'transparent' && lines.length > 0) {
        const padX = Math.round(scaledSize * 0.65);
        const padY = Math.round(scaledSize * 0.36);
        const boxW = Math.min(width * 0.9, maxLineW + padX * 2);
        const boxH = totalTextH + padY * 2;
        const bx =
          cfg.align === 'left'
            ? tx - padX
            : cfg.align === 'right'
              ? tx - boxW + padX
              : tx - boxW / 2;
        const by = ty - boxH / 2;

        ctx.save();
        ctx.fillStyle = cfg.bgColor;
        roundRect(ctx, bx, by, boxW, boxH, 12);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx.lineWidth = 1.5;
        roundRect(ctx, bx, by, boxW, boxH, 12);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = cfg.color;
      const firstLineY = ty - totalTextH / 2 + lineHeight / 2;
      // Typewriter: the layout stays put while the letters appear one by one.
      const allChars = lines.reduce((n, ln) => n + ln.length, 0) + (cfg.subtext?.length ?? 0);
      let charsLeft = textReveal >= 1 ? Infinity : Math.floor(allChars * textReveal);
      lines.forEach((ln, idx) => {
        if (charsLeft <= 0) return;
        const shown = charsLeft >= ln.length ? ln : ln.slice(0, charsLeft);
        charsLeft -= ln.length;
        if (shown.length < ln.length && cfg.align !== 'left') {
          // Keep the visible letters where they sit in the full line.
          const fullW = ctx.measureText(ln).width;
          const startX = cfg.align === 'right' ? tx - fullW : tx - fullW / 2;
          ctx.textAlign = 'left';
          ctx.fillText(shown, startX, firstLineY + idx * lineHeight);
          ctx.textAlign = cfg.align;
        } else {
          ctx.fillText(shown, tx, firstLineY + idx * lineHeight);
        }
      });
      if (cfg.subtext && charsLeft > 0) {
        ctx.font = `600 ${subtextSize}px "${cfg.fontFamily}", "Plus Jakarta Sans", sans-serif`;
        ctx.fillStyle = 'rgba(244,244,245,0.86)';
        ctx.fillText(cfg.subtext.slice(0, charsLeft), tx, firstLineY + lines.length * lineHeight + subtextSize * 0.15);
      }
      ctx.restore();
    } else if (clipAsset && clipMediaEl) {
      const mediaW =
        typeof HTMLVideoElement !== 'undefined' && clipMediaEl instanceof HTMLVideoElement
          ? clipMediaEl.videoWidth || width
          : typeof HTMLImageElement !== 'undefined' && clipMediaEl instanceof HTMLImageElement
            ? clipMediaEl.naturalWidth || width
            : typeof VideoFrame !== 'undefined' && clipMediaEl instanceof VideoFrame
              ? clipMediaEl.displayWidth || clipMediaEl.codedWidth || width
              : (clipMediaEl as HTMLCanvasElement | OffscreenCanvas).width || width;
      const mediaH =
        typeof HTMLVideoElement !== 'undefined' && clipMediaEl instanceof HTMLVideoElement
          ? clipMediaEl.videoHeight || height
          : typeof HTMLImageElement !== 'undefined' && clipMediaEl instanceof HTMLImageElement
            ? clipMediaEl.naturalHeight || height
            : typeof VideoFrame !== 'undefined' && clipMediaEl instanceof VideoFrame
              ? clipMediaEl.displayHeight || clipMediaEl.codedHeight || height
              : (clipMediaEl as HTMLCanvasElement | OffscreenCanvas).height || height;

      const scaleFactor =
        cropFrame.fitMode === 'fill'
          ? Math.max(width / mediaW, height / mediaH)
          : Math.min(width / mediaW, height / mediaH);

      const drawW = mediaW * scaleFactor;
      const drawH = mediaH * scaleFactor;
      const isPortraitCanvas = height > width;
      const targetAnchorY = isPortraitCanvas
        ? (cropFrame.smoothingParams?.verticalHeadroom ?? 0.35)
        : 0.42;

      // Exact pixel-centered face pan when MediaPipe tracking is active; otherwise manual focalX/Y
      const { mediaPanX, mediaPanY } = computeCropMediaPan({
        width,
        height,
        drawW,
        drawH,
        effZoom,
        targetNormX: evaluatedCrop.targetNormX,
        targetNormY: evaluatedCrop.targetNormY,
        effFocalX,
        effFocalY,
        targetAnchorY,
        useOverflowPan,
      });

      const drawX = (width - drawW) / 2 + mediaPanX;
      const drawY = (height - drawH) / 2 + mediaPanY;

      if (clip.trackId === 'V1' && !held) {
        primaryMediaRect = { drawX, drawY, drawW, drawH, effZoom };
      }

      const vLayout = activeVLayout;

      const drawFocusedPane = (
        px: number,
        py: number,
        pw: number,
        ph: number,
        focusX: number,
        focusY: number,
        paneZoom: number
      ) => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(px, py, pw, ph);
        ctx.clip();
        const pScale = Math.max(pw / mediaW, ph / mediaH) * Math.max(1.0, paneZoom);
        const pW = mediaW * pScale;
        const pH = mediaH * pScale;
        const dx = px + Math.max(pw - pW, Math.min(0, pw / 2 - focusX * pW));
        // Anchor eyes at 40% headroom inside split panes instead of dead-middle 50%
        const dy = py + Math.max(ph - pH, Math.min(0, ph * 0.4 - focusY * pH));
        ctx.drawImage(clipMediaEl, dx, dy, pW, pH);
        ctx.restore();
      };

      const drawBlurredAmbientBg = (brightness = 0.56, blurPx = 26) => {
        const bgScale = Math.max(width / mediaW, height / mediaH) * 1.1;
        const bgW = mediaW * bgScale;
        const bgH = mediaH * bgScale;
        drawFastBlurredBackdrop(
          ctx,
          clipMediaEl,
          (width - bgW) / 2,
          (height - bgH) / 2,
          bgW,
          bgH,
          blurPx,
          brightness,
          ctx.filter === 'none' ? '' : ctx.filter
        );
      };

      try {
        if (vLayout === 'split_2up') {
          // 2-Person Vertical Split Screen: independent top & bottom panes for two people on opposite sides
          const topH = Math.round(height * evaluatedCrop.splitRatio);
          const botH = height - topH;
          drawFocusedPane(
            0,
            0,
            width,
            topH,
            evaluatedCrop.splitTopX,
            evaluatedCrop.splitTopY,
            evaluatedCrop.splitZoom
          );
          drawFocusedPane(
            0,
            topH,
            width,
            botH,
            evaluatedCrop.splitBottomX,
            evaluatedCrop.splitBottomY,
            evaluatedCrop.splitZoom
          );
          ctx.save();
          ctx.fillStyle = 'rgba(10, 12, 16, 0.9)';
          ctx.fillRect(0, topH - 2, width, 4);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
          ctx.fillRect(0, topH - 1, width, 1.5);
          ctx.restore();
        } else if (vLayout === 'trio_grid') {
          // 1+2 Reaction / Podcast Grid: Wide establishing frame on top + 2 synced speaker close-ups below
          const topH = Math.round(height * evaluatedCrop.splitRatio);
          const botH = height - topH;
          const leftW = Math.floor(width / 2);
          const rightW = width - leftW;

          // Top wide establishing shot
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, width, topH);
          ctx.clip();
          const topScale = Math.max(width / mediaW, topH / mediaH);
          const tw = mediaW * topScale;
          const th = mediaH * topScale;
          ctx.drawImage(clipMediaEl, (width - tw) / 2, (topH - th) / 2, tw, th);
          ctx.restore();

          // Bottom-left & Bottom-right close-up speaker panes
          drawFocusedPane(
            0,
            topH,
            leftW,
            botH,
            evaluatedCrop.splitTopX,
            evaluatedCrop.splitTopY,
            evaluatedCrop.splitZoom
          );
          drawFocusedPane(
            leftW,
            topH,
            rightW,
            botH,
            evaluatedCrop.splitBottomX,
            evaluatedCrop.splitBottomY,
            evaluatedCrop.splitZoom
          );

          // Crisp grid dividers
          ctx.save();
          ctx.fillStyle = 'rgba(10, 12, 16, 0.9)';
          ctx.fillRect(0, topH - 2, width, 4);
          ctx.fillRect(leftW - 2, topH, 4, botH);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
          ctx.fillRect(0, topH - 1, width, 1.5);
          ctx.fillRect(leftW - 1, topH, 1.5, botH);
          ctx.restore();
        } else if (vLayout === 'blurred_fill') {
          // Blurred ambient full-bleed backdrop + sharp uncropped wide video centered on top
          drawBlurredAmbientBg(0.58, 28);
          const fitScale = Math.min(width / mediaW, height / mediaH) * Math.max(0.85, Math.min(1.35, effZoom));
          const fgW = mediaW * fitScale;
          const fgH = mediaH * fitScale;
          const fgX = (width - fgW) / 2 + (evaluatedCrop.targetNormX != null ? (0.5 - evaluatedCrop.targetNormX) * Math.max(0, fgW - width) : 0);
          const fgY = (height - fgH) / 2;
          ctx.save();
          ctx.shadowColor = 'rgba(0,0,0,0.45)';
          ctx.shadowBlur = 24;
          ctx.drawImage(clipMediaEl, fgX, fgY, fgW, fgH);
          ctx.restore();
        } else if (vLayout === 'wide_zoom_out') {
          // Dynamic Wide Zoom-Out: fits wide multi-subject scene smoothly inside vertical canvas (keyframeable)
          drawBlurredAmbientBg(0.42, 32);
          const wideZoom = Math.max(0.68, Math.min(1.4, effZoom));
          const fitScale = Math.min(width / mediaW, height / mediaH) * Math.max(1.0, wideZoom * 1.12);
          const fgW = mediaW * fitScale;
          const fgH = mediaH * fitScale;
          const maxShiftX = Math.max(0, (fgW - width) / 2);
          const desiredShiftX =
            evaluatedCrop.targetNormX != null
              ? (0.5 - evaluatedCrop.targetNormX) * fgW
              : effFocalX * maxShiftX;
          const fgX = (width - fgW) / 2 + Math.max(-maxShiftX, Math.min(maxShiftX, desiredShiftX));
          const fgY = (height - fgH) / 2;
          ctx.drawImage(clipMediaEl, fgX, fgY, fgW, fgH);
        } else if (vLayout === 'split_top_face' || vLayout === 'split_bottom_face') {
          // Split-screen 9:16: Face/Speaker crop in adjustable panel + main content in remaining panel
          const ratio = Math.max(0.3, Math.min(0.68, evaluatedCrop.splitRatio));
          const faceH = Math.round(height * ratio);
          const mainH = height - faceH;
          const faceY = vLayout === 'split_top_face' ? 0 : mainH;
          const mainY = vLayout === 'split_top_face' ? faceH : 0;

          // 1. Main content pane (fit-cover centered)
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, mainY, width, mainH);
          ctx.clip();
          const mScale = Math.max(width / mediaW, mainH / mediaH);
          const mW = mediaW * mScale;
          const mH = mediaH * mScale;
          ctx.drawImage(clipMediaEl, (width - mW) / 2, mainY + (mainH - mH) / 2, mW, mH);
          ctx.restore();

          // 2. Face / Speaker zoomed pane (tracks active face or chosen facecamCorner)
          const fFocusX =
            evaluatedCrop.targetNormX ??
            (cropFrame.facecamCorner?.includes('left')
              ? 0.22
              : cropFrame.facecamCorner?.includes('right')
                ? 0.78
                : 0.5 + effFocalX * 0.35);
          const fFocusY =
            evaluatedCrop.targetNormY ??
            (cropFrame.facecamCorner?.includes('top')
              ? 0.24
              : cropFrame.facecamCorner?.includes('bottom')
                ? 0.76
                : 0.36 + effFocalY * 0.25);
          drawFocusedPane(0, faceY, width, faceH, fFocusX, fFocusY, Math.max(1.2, evaluatedCrop.splitZoom));

          // Crisp divider line between panes
          const divY = vLayout === 'split_top_face' ? faceH : mainH;
          ctx.save();
          ctx.fillStyle = 'rgba(10, 12, 16, 0.88)';
          ctx.fillRect(0, divY - 2, width, 4);
          ctx.fillStyle = 'rgba(229, 169, 60, 0.75)';
          ctx.fillRect(0, divY - 1, width, 2);
          ctx.restore();
        } else if (vLayout === 'pip_circle') {
          // Full-bleed wide main video + circular facecam PiP overlay in chosen corner
          drawBlurredAmbientBg(0.48, 24);
          const baseScale = Math.min(width / mediaW, height / mediaH) * Math.max(1.0, Math.min(1.5, effZoom));
          const bw = mediaW * baseScale;
          const bh = mediaH * baseScale;
          ctx.drawImage(clipMediaEl, (width - bw) / 2, (height - bh) / 2, bw, bh);

          const radius = Math.round(Math.min(width, height) * 0.175);
          const marginX = Math.round(width * 0.06);
          const corner = cropFrame.facecamCorner ?? 'top-right';
          const cx = corner.includes('left') ? marginX + radius : width - radius - marginX;
          const cy = corner.includes('bottom')
            ? height - Math.round(height * 0.18) - radius
            : Math.round(height * 0.13) + radius;
          const fFocusX = evaluatedCrop.targetNormX ?? 0.5;
          const fFocusY = evaluatedCrop.targetNormY ?? 0.34;
          const pipZoom = Math.max(1.5, evaluatedCrop.splitZoom * 1.4);
          const pScale = Math.max((radius * 2) / mediaW, (radius * 2) / mediaH) * pipZoom;
          const pW = mediaW * pScale;
          const pH = mediaH * pScale;

          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.closePath();
          ctx.clip();
          const pipDrawX = Math.max(cx + radius - pW, Math.min(cx - radius, cx - fFocusX * pW));
          const pipDrawY = Math.max(cy + radius - pH, Math.min(cy - radius, cy - fFocusY * pH));
          ctx.drawImage(clipMediaEl, pipDrawX, pipDrawY, pW, pH);
          ctx.restore();

          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.lineWidth = Math.max(3, Math.round(width * 0.006));
          ctx.strokeStyle = '#E5A93C';
          ctx.stroke();
          ctx.restore();
        } else {
          // Single-subject Auto-Speaker / Duo-Fit (< 1.0x zoom uses soft blurred ambient backdrop)
          if (effZoom < 0.995 && clip.trackId === 'V1') {
            ctx.save();
            ctx.translate(width / 2, height / 2);
            ctx.scale(1 / Math.max(0.45, effZoom), 1 / Math.max(0.45, effZoom));
            ctx.translate(-width / 2, -height / 2);
            const bgScale = Math.max(width / mediaW, height / mediaH) * 1.06;
            const bgW = mediaW * bgScale;
            const bgH = mediaH * bgScale;
            drawFastBlurredBackdrop(
              ctx,
              clipMediaEl,
              (width - bgW) / 2,
              (height - bgH) / 2,
              bgW,
              bgH,
              22,
              0.48
            );
            ctx.restore();
          }
          ctx.drawImage(clipMediaEl, drawX, drawY, drawW, drawH);
        }

        // Mirror Split symmetrical reflection effect
        if (fxId === 'mirror_split') {
          ctx.save();
          ctx.beginPath();
          ctx.rect(width / 2, 0, width / 2, height);
          ctx.clip();
          ctx.translate(width, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(clipMediaEl, drawX, drawY, drawW, drawH);
          ctx.restore();
        }

        // Chromatic Aberration RGB prism split overlay
        if (fxId === 'chromatic_aberration') {
          const shift = Math.max(4, Math.round(width * 0.011 * fxInt));
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          ctx.globalAlpha = 0.28 * fxInt;
          ctx.filter = 'hue-rotate(155deg) saturate(2.2)';
          ctx.drawImage(clipMediaEl, drawX - shift, drawY, drawW, drawH);
          ctx.filter = 'hue-rotate(-145deg) saturate(2.2)';
          ctx.drawImage(clipMediaEl, drawX + shift, drawY, drawW, drawH);
          ctx.restore();
        }

        // Digital Glitch RGB Slice Overlay when glitch_cut transition or rgb_glitch effect is active
        if (glitchIntensity > 0.08) {
          ctx.save();
          ctx.globalAlpha = glitchIntensity * 0.5;
          ctx.globalCompositeOperation = 'screen';
          const sliceH = Math.max(12, Math.round(height * 0.09));
          for (let s = 0; s < 4; s++) {
            const sy = ((Math.floor(at * 60) * 97 + s * 131) % Math.max(1, height - sliceH));
            const shift = ((s % 2 === 0 ? 1 : -1) * glitchIntensity * 34);
            ctx.drawImage(
              clipMediaEl,
              0,
              (sy / height) * mediaH,
              mediaW,
              (sliceH / height) * mediaH,
              drawX + shift,
              sy,
              drawW,
              sliceH
            );
          }
          ctx.restore();
        }
      } catch {
        // Frame decoding
      }
    }

    setCanvasFilter(ctx, 'none');

    // Post-frame Video Effect Overlays (Glow, Light Leak, CRT Scanlines, VHS, Vignette, Cinema Bars)
    if (fxId === 'dreamy_glow') {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const glowGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.45,
        width * 0.05,
        width * 0.5,
        height * 0.45,
        Math.max(width, height) * 0.65
      );
      glowGrad.addColorStop(0, `rgba(255, 244, 214, ${(0.28 * fxInt).toFixed(3)})`);
      glowGrad.addColorStop(0.55, `rgba(255, 214, 153, ${(0.12 * fxInt).toFixed(3)})`);
      glowGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glowGrad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    } else if (fxId === 'light_leak') {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const sweepX = width * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(localTime * 1.4)));
      const leakGrad = ctx.createRadialGradient(
        sweepX,
        height * 0.25,
        width * 0.04,
        sweepX,
        height * 0.35,
        Math.max(width, height) * 0.65
      );
      leakGrad.addColorStop(0, `rgba(255, 168, 76, ${(0.52 * fxInt).toFixed(3)})`);
      leakGrad.addColorStop(0.45, `rgba(244, 63, 94, ${(0.28 * fxInt).toFixed(3)})`);
      leakGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = leakGrad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    } else if (fxId === 'crt_scanlines' || fxId === 'vhs_retro') {
      ctx.save();
      const step = Math.max(3, Math.round(height / 160));
      ctx.fillStyle = `rgba(0,0,0,${(fxId === 'crt_scanlines' ? 0.26 * fxInt : 0.14 * fxInt).toFixed(3)})`;
      for (let y = 0; y < height; y += step * 2) {
        ctx.fillRect(0, y, width, step);
      }
      if (fxId === 'vhs_retro') {
        const trackY = ((localTime * 90) % height);
        ctx.fillStyle = `rgba(255,255,255,${(0.11 * fxInt).toFixed(3)})`;
        ctx.fillRect(0, trackY, width, Math.max(4, Math.round(height * 0.012)));
      }
      ctx.restore();
    }

    if (fxId === 'vignette_focus' || fxId === 'vhs_retro') {
      const vExtra = fxId === 'vignette_focus' ? 0.84 * fxInt : 0.42 * fxInt;
      const rad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.22,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.68
      );
      rad.addColorStop(0, 'rgba(0,0,0,0)');
      rad.addColorStop(1, `rgba(0,0,0,${vExtra.toFixed(3)})`);
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, width, height);
    }

    if (fxId === 'cinema_bars') {
      const barH = Math.round(height * 0.115 * fxInt);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, barH);
      ctx.fillRect(0, height - barH, width, barH);
    }

    if (applyColorGrade && clip.color.vignette > 0) {
      const vStrength = (clip.color.vignette / 100) * 0.78;
      const rad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.25,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.72
      );
      rad.addColorStop(0, 'rgba(0,0,0,0)');
      rad.addColorStop(1, `rgba(0,0,0,${vStrength.toFixed(3)})`);
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, width, height);
    }

    if (dipBlackOverlay > 0) {
      ctx.fillStyle = `rgba(0,0,0,${dipBlackOverlay.toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }
    if (dipWhiteOverlay > 0) {
      ctx.fillStyle = `rgba(255,255,255,${dipWhiteOverlay.toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }
    if (flashBurnOverlay > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const burnGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        width * 0.05,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.75
      );
      burnGrad.addColorStop(0, `rgba(255, 250, 235, ${Math.min(1, flashBurnOverlay * 1.15).toFixed(3)})`);
      burnGrad.addColorStop(0.5, `rgba(255, 148, 56, ${(flashBurnOverlay * 0.82).toFixed(3)})`);
      burnGrad.addColorStop(1, `rgba(234, 88, 12, ${(flashBurnOverlay * 0.45).toFixed(3)})`);
      ctx.fillStyle = burnGrad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    ctx.restore();

    if (outgoingPicture) {
      ctx.save();
      ctx.globalAlpha = 1 - seamMix;
      ctx.drawImage(outgoingPicture, 0, 0, width, height);
      ctx.restore();
    }
  }

  if (applyColorGrade && activeCustomLut) {
    applyCubeLutToContext(ctx, width, height, activeCustomLut, clipRect);
  }

  ctx.restore();
  return primaryMediaRect;
}

export function renderStudioFrame(input: CompositorInput): void {
  const {
    ctx,
    width,
    height,
    currentTime,
    tracks,
    captions,
    translatedCaptions = [],
    captionStyle,
    showSafeMargins,
    splitCompare,
    splitCompareX = 0.5,
  } = input;

  ctx.save();

  let mediaRect: MediaDrawRect | null = null;
  if (splitCompare) {
    const splitPx = Math.round(width * Math.max(0.05, Math.min(0.95, splitCompareX)));
    drawVisualLayersPass(input, false, { x: 0, y: 0, w: splitPx, h: height });
    mediaRect = drawVisualLayersPass(input, true, { x: splitPx, y: 0, w: width - splitPx, h: height });

    ctx.strokeStyle = '#E5A93C';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(splitPx, 0);
    ctx.lineTo(splitPx, height);
    ctx.stroke();

    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(9,9,11,0.75)';
    ctx.fillRect(14, 14, 82, 24);
    ctx.fillRect(width - 96, 14, 82, 24);
    ctx.fillStyle = '#D4D4D8';
    ctx.fillText('ORIGINAL', 22, 30);
    ctx.fillStyle = '#E5A93C';
    ctx.fillText('GRADED', width - 82, 30);
  } else {
    mediaRect = drawVisualLayersPass(input, true);
  }

  if (captionStyle.bgMode === 'video_blur') {
    ctx.save();
    ctx.fillStyle = 'rgba(5, 5, 10, 0.42)';
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Live Broadcast Match Scorebug
  if (input.matchScorebug?.enabled && input.matchScorebug.events.length > 0) {
    renderMatchScorebug(ctx, width, height, currentTime, input.matchScorebug);
  }

  // Harfiyen Logo Overlay (PNG / SVG / WebP / JPEG)
  if (input.logoOverlay?.enabled && input.logoOverlay.dataUrl) {
    renderLogoOverlay(ctx, width, height, input.logoOverlay);
  }

  // Simultaneous Original + Translated Harfiyen Captions OR Kinetic Typography
  const captionTrack = tracks.find((tr) => tr.type === 'caption');
  const translationTrack = tracks.find((tr) => tr.type === 'translation');
  const activeOriginalWords = uncutWords(captions);
  const activeTranslatedWords = uncutWords(translatedCaptions);
  const captionsGloballyVisible =
    captionStyle.showCaptions !== false && captionStyle.sceneMode !== 'none';
  const origVisible =
    captionsGloballyVisible &&
    activeOriginalWords.length > 0 &&
    (!captionTrack || (!captionTrack.muted && !captionTrack.hidden));
  const transVisible =
    captionsGloballyVisible &&
    activeTranslatedWords.length > 0 &&
    (!translationTrack || (!translationTrack.muted && !translationTrack.hidden));
  const displayMode = captionStyle.displayMode ?? 'dual';
  const speakers = input.speakers ?? [];

  const mergeBounds = (
    a: RenderedCaptionBounds | null,
    b: RenderedCaptionBounds | null
  ): RenderedCaptionBounds | null => {
    if (!a) return b;
    if (!b) return a;
    const leftX = Math.min(a.leftX, b.leftX);
    const rightX = Math.max(a.rightX, b.rightX);
    return {
      leftX,
      rightX,
      centerX: (leftX + rightX) / 2,
      topY: Math.min(a.topY, b.topY),
      bottomY: Math.max(a.bottomY, b.bottomY),
      fontSizePx: a.fontSizePx,
    };
  };

  const { style: effectiveCaptionStyle } = resolveFaceSafeCaptionStyle({
    captionStyle,
    cropFrame: input.cropFrame,
    mediaRect: mediaRect
      ? { x: mediaRect.drawX, y: mediaRect.drawY, w: mediaRect.drawW, h: mediaRect.drawH }
      : null,
    currentTime,
    width,
    height,
  });

  let renderedCaptionBounds: RenderedCaptionBounds | null = null;
  if (captionsGloballyVisible && effectiveCaptionStyle.sceneMode === 'kinetic') {
    const kineticIsTranslation = displayMode === 'translation' && transVisible;
    const kineticWords = kineticIsTranslation ? activeTranslatedWords : activeOriginalWords;
    if (kineticWords.length > 0) {
      renderedCaptionBounds = renderKineticTypography(
        ctx,
        width,
        height,
        currentTime,
        kineticWords,
        effectiveCaptionStyle,
        speakers,
        input.audioEnergy ?? 0.35,
        kineticIsTranslation ? activeOriginalWords : undefined
      );
    }
  } else if (captionsGloballyVisible) {
    if (displayMode === 'translation' && transVisible) {
      renderedCaptionBounds = renderHarfiyenCaptions(
        ctx,
        width,
        height,
        currentTime,
        activeTranslatedWords,
        effectiveCaptionStyle,
        speakers,
        false,
        input.audioEnergy ?? 0.35,
        activeOriginalWords
      );
    } else if (displayMode === 'original' && origVisible) {
      renderedCaptionBounds = renderHarfiyenCaptions(
        ctx,
        width,
        height,
        currentTime,
        activeOriginalWords,
        effectiveCaptionStyle,
        speakers,
        false,
        input.audioEnergy ?? 0.35
      );
    } else {
      // Dual mode (Original + Translated simultaneous display!)
      const origBounds = origVisible
        ? renderHarfiyenCaptions(
            ctx,
            width,
            height,
            currentTime,
            activeOriginalWords,
            effectiveCaptionStyle,
            speakers,
            transVisible,
            input.audioEnergy ?? 0.35
          )
        : null;
      const transBounds = transVisible
        ? renderTranslatedSubtitleLine(
            ctx,
            width,
            height,
            currentTime,
            activeTranslatedWords,
            effectiveCaptionStyle,
            origBounds,
            speakers,
            activeOriginalWords,
            input.audioEnergy ?? 0.35
          )
        : null;
      renderedCaptionBounds = mergeBounds(origBounds, transBounds);
    }
  }

  if (renderedCaptionBounds && input.layerBoxes) {
    const padHit = 12;
    const rawW = Math.max(80, renderedCaptionBounds.rightX - renderedCaptionBounds.leftX + padHit * 2);
    const rawH = Math.max(36, renderedCaptionBounds.bottomY - renderedCaptionBounds.topY + padHit);
    input.layerBoxes.push({
      clipId: CAPTION_LAYER_ID,
      kind: 'caption',
      cx: (renderedCaptionBounds.leftX + renderedCaptionBounds.rightX) / 2,
      cy: (renderedCaptionBounds.topY + renderedCaptionBounds.bottomY) / 2,
      w: Math.min(width, rawW),
      h: Math.min(height, rawH),
      rotation: 0,
    });
  }

  // Preview-only Pixel-Accurate Face & Active Speaker Tracking Overlay (never baked into exports)
  const directorOn = Boolean(input.directorOverlay?.enabled);
  const showFaces =
    (input.showFaceTrackingOverlay && input.cropFrame.trackingMode !== 'off') ||
    (directorOn && input.cropFrame.focalTrack.length > 0);
  const evaluatedTracking = showFaces ? evaluateCropFocalAtTime(input.cropFrame, currentTime) : null;
  const isSingleFrameLayout =
    !evaluatedTracking ||
    !(height >= width && evaluatedTracking.verticalLayout && evaluatedTracking.verticalLayout !== 'auto_speaker');
  if (
    isSingleFrameLayout &&
    evaluatedTracking?.activeKeyframe &&
    evaluatedTracking.activeKeyframe.faces.length > 0
  ) {
    renderFaceTrackingOverlay(
      ctx,
      width,
      height,
      evaluatedTracking.activeKeyframe,
      input.cropFrame,
      mediaRect
    );
  }

  // Director Overlay HUD (Scenes, Face Tracking Points, Edit Plan Timings & Scoreboard OCR ROI)
  if (input.directorOverlay?.enabled) {
    renderDirectorOverlay({
      ctx,
      width,
      height,
      currentTime,
      totalDuration: Math.max(1, input.directorOverlay.totalDuration),
      lang: input.directorOverlay.lang,
      sceneCuts: input.directorOverlay.sceneCuts,
      ocrEnabled: input.directorOverlay.ocrEnabled,
      ocrScanning: input.directorOverlay.ocrScanning,
      ocrCorner: input.directorOverlay.ocrCorner,
      lastOcrReading: input.directorOverlay.lastOcrReading,
      planTitle: input.directorOverlay.planTitle,
      activeFaceKeyframe: evaluatedTracking?.activeKeyframe ?? null,
      mediaRect,
    });
  } else if (input.directorOverlay?.ocrEnabled || input.directorOverlay?.ocrScanning) {
    // Show subtle OCR target corner box even if full Director HUD is off while OCR monitor is active
    renderScoreboardRoiHud(
      ctx,
      width,
      height,
      input.directorOverlay.ocrCorner,
      input.directorOverlay.ocrScanning,
      input.directorOverlay.lastOcrReading,
      input.directorOverlay.lang,
      mediaRect
    );
  }

  if (showSafeMargins) {
    ctx.save();
    ctx.strokeStyle = 'rgba(244, 244, 245, 0.22)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1;
    ctx.strokeRect(width * 0.05, height * 0.05, width * 0.9, height * 0.9);
    ctx.strokeStyle = 'rgba(229, 169, 60, 0.28)';
    ctx.strokeRect(width * 0.1, height * 0.1, width * 0.8, height * 0.8);
    ctx.restore();
  }

  // Clean, intuitive TikTok / Reels / Shorts Safe-Zone Guide (preview canvas ONLY — never burned into exports)
  if (input.previewOnlyGuides && input.cropFrame?.showSafeZones && height > width) {
    ctx.save();
    const safeX = width * 0.05;
    const safeY = height * 0.12;
    const safeW = width * 0.78;
    const safeH = height * 0.65;

    // 1. Crisp dashed green safe box where faces & captions stay completely visible
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.75)';
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = Math.max(1.5, width * 0.0025);
    ctx.strokeRect(safeX, safeY, safeW, safeH);
    ctx.setLineDash([]);

    // Compact readable pill badge at top-left of safe box
    const fontSize = Math.max(11, Math.round(width * 0.022));
    ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    const badgeText = 'Güvenli Alan · Yüz & Altyazı';
    const textW = ctx.measureText(badgeText).width;
    const padX = fontSize * 0.55;
    const padY = fontSize * 0.35;
    ctx.fillStyle = 'rgba(9, 9, 11, 0.72)';
    ctx.fillRect(safeX + 8, safeY + 8, textW + padX * 2, fontSize + padY * 2);
    ctx.fillStyle = '#6EE7B7';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(badgeText, safeX + 8 + padX, safeY + 8 + padY);

    // 2. Subtle ghost TikTok/Reels right-side buttons (so users immediately see why the right margin exists)
    const btnX = width * 0.915;
    const btnR = Math.max(10, width * 0.032);
    const btnYs = [height * 0.54, height * 0.63, height * 0.72];
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fillStyle = 'rgba(9, 9, 11, 0.32)';
    ctx.lineWidth = Math.max(1.2, width * 0.002);
    for (const by of btnYs) {
      ctx.beginPath();
      ctx.arc(btnX, by, btnR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 3. Subtle bottom-left account / description placeholder bars
    const descY = height * 0.82;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.fillRect(safeX, descY, width * 0.36, Math.max(6, height * 0.01));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(safeX, descY + height * 0.025, width * 0.58, Math.max(5, height * 0.008));
    ctx.fillRect(safeX, descY + height * 0.045, width * 0.44, Math.max(5, height * 0.008));

    ctx.restore();
  }

  ctx.restore();
}

function renderScoreboardRoiHud(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  corner: ScoreboardCorner,
  scanning: boolean,
  reading: ScoreboardOcrReading | null,
  lang: Language,
  mediaRect: MediaDrawRect | null
) {
  ctx.save();
  const box = getScoreboardRoiBox(corner);
  const baseX = mediaRect ? mediaRect.drawX : 0;
  const baseY = mediaRect ? mediaRect.drawY : 0;
  const baseW = mediaRect ? mediaRect.drawW : width;
  const baseH = mediaRect ? mediaRect.drawH : height;

  const rx = Math.max(8, Math.min(width - 80, baseX + box.nx * baseW));
  const ry = Math.max(8, Math.min(height - 60, baseY + box.ny * baseH));
  const rw = Math.min(width - rx - 8, Math.max(84, box.nw * baseW));
  const rh = Math.min(height - ry - 8, Math.max(44, box.nh * baseH));

  const accent =
    reading?.eventType === 'goal'
      ? '#10B981'
      : reading?.eventType === 'penalty'
        ? '#F59E0B'
        : scanning
          ? '#38BDF8'
          : '#E5A93C';

  ctx.strokeStyle = accent;
  ctx.lineWidth = scanning ? 2.2 : 1.5;
  ctx.setLineDash([6, 4]);
  roundRect(ctx, rx, ry, rw, rh, 6);
  ctx.stroke();
  ctx.setLineDash([]);

  // Crisp viewfinder corner brackets
  const br = 10;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(rx, ry + br); ctx.lineTo(rx, ry); ctx.lineTo(rx + br, ry);
  ctx.moveTo(rx + rw - br, ry); ctx.lineTo(rx + rw, ry); ctx.lineTo(rx + rw, ry + br);
  ctx.moveTo(rx, ry + rh - br); ctx.lineTo(rx, ry + rh); ctx.lineTo(rx + br, ry + rh);
  ctx.moveTo(rx + rw - br, ry + rh); ctx.lineTo(rx + rw, ry + rh); ctx.lineTo(rx + rw, ry + rh - br);
  ctx.stroke();

  const scoreTxt =
    reading && reading.visible && reading.homeScore !== null && reading.awayScore !== null
      ? `${reading.homeTeam || 'H'} ${reading.homeScore}-${reading.awayScore} ${reading.awayTeam || 'A'}${reading.minute ? ` · ${reading.minute}` : ''}`
      : scanning
        ? lang === 'tr'
          ? 'OCR TARANIYOR...'
          : 'OCR SCANNING...'
        : lang === 'tr'
          ? 'SKORBOARD OCR ROI'
          : 'SCOREBOARD OCR ROI';

  const scale = Math.max(0.7, Math.min(1.1, width / 1280));
  const fontSize = Math.round(11 * scale);
  ctx.font = `700 ${fontSize}px "JetBrains Mono", monospace`;
  const tagW = Math.min(rw, ctx.measureText(scoreTxt).width + 16);
  const tagH = Math.round(20 * scale);
  const tagY = Math.max(6, ry - tagH - 4);

  ctx.fillStyle = 'rgba(9, 9, 11, 0.84)';
  roundRect(ctx, rx, tagY, tagW, tagH, 4);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(scoreTxt, rx + 8, tagY + tagH / 2 + 0.5, tagW - 12);

  ctx.restore();
}

function renderDirectorOverlay(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  currentTime: number;
  totalDuration: number;
  lang: Language;
  sceneCuts: DirectorSceneCut[];
  ocrEnabled: boolean;
  ocrScanning: boolean;
  ocrCorner: ScoreboardCorner;
  lastOcrReading: ScoreboardOcrReading | null;
  planTitle?: string;
  activeFaceKeyframe: CameraTrackKeyframe | null;
  mediaRect: MediaDrawRect | null;
}) {
  const {
    ctx,
    width,
    height,
    currentTime,
    totalDuration,
    lang,
    sceneCuts,
    ocrEnabled,
    ocrScanning,
    ocrCorner,
    lastOcrReading,
    planTitle,
    activeFaceKeyframe,
    mediaRect,
  } = params;

  ctx.save();
  const scale = Math.max(0.68, Math.min(1.15, width / 1280));
  const pad = Math.round(16 * scale);

  // 1. Subtle Broadcast Frame Corner Marks
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.lineWidth = 1.5;
  const cm = Math.round(16 * scale);
  ctx.beginPath();
  ctx.moveTo(pad, pad + cm); ctx.lineTo(pad, pad); ctx.lineTo(pad + cm, pad);
  ctx.moveTo(width - pad - cm, pad); ctx.lineTo(width - pad, pad); ctx.lineTo(width - pad, pad + cm);
  ctx.stroke();

  // 2. Active Scene / Cut Calculation
  const nonHighlightCuts = sceneCuts.filter((c) => c.source !== 'highlight');
  const highlights = sceneCuts.filter((c) => c.source === 'highlight');
  let activeSceneIdx = 0;
  for (let i = 0; i < nonHighlightCuts.length; i++) {
    if (currentTime >= nonHighlightCuts[i].timeSec - 0.05) activeSceneIdx = i;
  }
  const activeScene = nonHighlightCuts[activeSceneIdx] ?? null;
  const nextCut = sceneCuts.find((c) => c.timeSec > currentTime + 0.08) ?? null;
  const secsToNext = nextCut ? Math.max(0, nextCut.timeSec - currentTime) : null;

  // Top-Left Director Scene & Plan Card
  const cardW = Math.round(310 * scale);
  const cardH = Math.round(62 * scale);
  const cardX = pad + Math.round(6 * scale);
  const cardY = pad + Math.round(6 * scale);

  ctx.fillStyle = 'rgba(9, 10, 14, 0.80)';
  ctx.strokeStyle = activeScene ? activeScene.color : '#38BDF8';
  ctx.lineWidth = 1.25;
  roundRect(ctx, cardX, cardY, cardW, cardH, 8 * scale);
  ctx.fill();
  ctx.stroke();

  // Accent bar on left of card
  ctx.fillStyle = activeScene ? activeScene.color : '#38BDF8';
  roundRect(ctx, cardX, cardY, Math.round(4 * scale), cardH, 2);
  ctx.fill();

  const headerText = planTitle
    ? `${lang === 'tr' ? 'YÖNETMEN' : 'DIRECTOR'} · ${planTitle.slice(0, 22)}`
    : lang === 'tr'
      ? 'YÖNETMEN GÖRÜNÜMÜ'
      : 'DIRECTOR OVERLAY';
  ctx.font = `700 ${Math.round(10 * scale)}px "JetBrains Mono", monospace`;
  ctx.fillStyle = '#38BDF8';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(headerText.toUpperCase(), cardX + Math.round(12 * scale), cardY + Math.round(8 * scale), cardW - 24);

  const sceneTitle = activeScene
    ? `${lang === 'tr' ? 'SAHNE' : 'SCENE'} ${activeSceneIdx + 1}/${Math.max(1, nonHighlightCuts.length)} · ${activeScene.label}`
    : lang === 'tr'
      ? 'Sahne tespit edilmedi'
      : 'No scenes detected';
  ctx.font = `700 ${Math.round(12 * scale)}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillStyle = '#F4F4F5';
  ctx.fillText(sceneTitle, cardX + Math.round(12 * scale), cardY + Math.round(23 * scale), cardW - 24);

  const subInfo =
    secsToNext !== null && nextCut
      ? `${lang === 'tr' ? 'Sonraki geçiş' : 'Next cut'}: ${secsToNext.toFixed(1)}s (${nextCut.label.slice(0, 18)})`
      : lang === 'tr'
        ? `${nonHighlightCuts.length} sahne · ${highlights.length} highlight`
        : `${nonHighlightCuts.length} scenes · ${highlights.length} highlights`;
  ctx.font = `500 ${Math.round(10 * scale)}px "JetBrains Mono", monospace`;
  ctx.fillStyle = '#A1A1AA';
  ctx.fillText(subInfo, cardX + Math.round(12 * scale), cardY + Math.round(42 * scale), cardW - 24);

  // Top-Right Face Tracking & Highlight Telemetry Pill
  const faceCount = activeFaceKeyframe?.faces.length ?? 0;
  const activeSpeaker = activeFaceKeyframe?.faces.find((f) => f.isActiveSpeaker);
  const faceTelemetry =
    faceCount > 0
      ? activeSpeaker
        ? `${lang === 'tr' ? 'YÜZ' : 'FACES'}: ${faceCount} · ${lang === 'tr' ? 'KONUŞAN' : 'SPEAKER'} #${activeSpeaker.id}`
        : `${lang === 'tr' ? 'YÜZ TAKİBİ' : 'FACE TRACK'}: ${faceCount}`
      : lang === 'tr'
        ? 'YÜZ TAKİBİ: PASİF'
        : 'FACE TRACK: IDLE';

  const hlTelemetry =
    highlights.length > 0
      ? ` · ★ ${highlights.length} ${lang === 'tr' ? 'AN' : 'HL'}`
      : '';
  const rightText = `${faceTelemetry}${hlTelemetry}`;
  ctx.font = `700 ${Math.round(10.5 * scale)}px "JetBrains Mono", monospace`;
  const pillW = Math.min(width * 0.42, ctx.measureText(rightText).width + 24 * scale);
  const pillH = Math.round(26 * scale);
  const pillX = width - pad - Math.round(6 * scale) - pillW;
  const pillY = cardY;

  ctx.fillStyle = 'rgba(9, 10, 14, 0.80)';
  ctx.strokeStyle = faceCount > 0 ? '#2FB37E' : 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1;
  roundRect(ctx, pillX, pillY, pillW, pillH, 6 * scale);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = faceCount > 0 ? '#2FB37E' : '#A1A1AA';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(rightText, pillX + 10 * scale, pillY + pillH / 2 + 0.5, pillW - 16);

  // 3. Scoreboard OCR ROI Viewfinder Box (always shown in Director Overlay when OCR is enabled/read or default bottom corner)
  if (ocrEnabled || ocrScanning || lastOcrReading?.visible) {
    renderScoreboardRoiHud(
      ctx,
      width,
      height,
      ocrCorner,
      ocrScanning,
      lastOcrReading,
      lang,
      mediaRect
    );
  }

  // 4. Bottom Edit-Plan & Scene Transition Timing Strip
  const stripH = Math.round(22 * scale);
  const stripW = width - pad * 2;
  const stripX = pad;
  const stripY = height - pad - stripH;

  ctx.fillStyle = 'rgba(9, 10, 14, 0.78)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  roundRect(ctx, stripX, stripY, stripW, stripH, 5 * scale);
  ctx.fill();
  ctx.stroke();

  // Draw colored scene transition ticks and highlight diamonds along the strip
  for (const cut of sceneCuts) {
    const ratio = Math.max(0, Math.min(1, cut.timeSec / totalDuration));
    const cx = stripX + ratio * stripW;
    if (cut.source === 'highlight') {
      ctx.fillStyle = cut.color || '#10B981';
      ctx.beginPath();
      const d = Math.round(4.5 * scale);
      const cy = stripY + stripH / 2;
      ctx.moveTo(cx, cy - d);
      ctx.lineTo(cx + d, cy);
      ctx.lineTo(cx, cy + d);
      ctx.lineTo(cx - d, cy);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillStyle = cut.color || '#38BDF8';
      ctx.fillRect(cx - 1, stripY + 3, 2, stripH - 6);
    }
  }

  // Live Playhead Needle on the Director Strip
  const phRatio = Math.max(0, Math.min(1, currentTime / totalDuration));
  const phX = stripX + phRatio * stripW;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(phX - 1, stripY - 2, 2, stripH + 4);

  ctx.restore();
}

function renderMatchScorebug(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTime: number,
  config: MatchScorebugConfig
) {
  const sorted = [...config.events].sort((a, b) => a.timeSec - b.timeSec);
  let active = sorted[0];
  for (const ev of sorted) {
    if (currentTime >= ev.timeSec - 0.05) {
      active = ev;
    } else {
      break;
    }
  }
  if (!active) return;

  const isReplayActive =
    sorted.some(
      (ev) =>
        ev.isReplay &&
        currentTime >= ev.timeSec &&
        currentTime <= (ev.endTimeSec ?? ev.timeSec + 3.0)
    ) || Boolean(active.isReplay);

  const scale = Math.max(0.62, Math.min(1.15, Math.min(width, height) / 720));
  const pad = Math.round(18 * scale);
  const barH = Math.round(34 * scale);
  const fontMain = `800 ${Math.round(14 * scale)}px "JetBrains Mono", "Plus Jakarta Sans", sans-serif`;
  const fontSmall = `700 ${Math.round(11 * scale)}px "JetBrains Mono", monospace`;

  ctx.save();
  ctx.font = fontMain;

  const homeLabel = (config.homeTeam || 'EV').slice(0, 5).toUpperCase();
  const awayLabel = (config.awayTeam || 'DEP').slice(0, 5).toUpperCase();
  const scoreText = `${active.homeScore} - ${active.awayScore}`;
  const minuteText = active.minute || "00'";

  const homeW = Math.max(Math.round(48 * scale), ctx.measureText(homeLabel).width + 20 * scale);
  const scoreW = Math.max(Math.round(58 * scale), ctx.measureText(scoreText).width + 20 * scale);
  const awayW = Math.max(Math.round(48 * scale), ctx.measureText(awayLabel).width + 20 * scale);
  const minW = Math.max(Math.round(54 * scale), ctx.measureText(minuteText).width + 18 * scale);
  const totalW = homeW + scoreW + awayW + minW;

  const x = pad;
  const y = pad;

  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 12 * scale;
  ctx.fillStyle = 'rgba(10, 12, 18, 0.88)';
  roundRect(ctx, x, y, totalW, barH, 6 * scale);
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#2FB37E';
  roundRect(ctx, x, y, 4 * scale, barH, 2 * scale);
  ctx.fill();

  ctx.fillStyle = '#E5A93C';
  ctx.fillRect(x + homeW, y, scoreW, barH);

  ctx.fillStyle = 'rgba(24, 28, 38, 0.96)';
  ctx.fillRect(x + homeW + scoreW + awayW, y, minW, barH);

  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  roundRect(ctx, x, y, totalW, barH, 6 * scale);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = fontMain;

  ctx.fillStyle = '#F4F4F5';
  ctx.fillText(homeLabel, x + homeW / 2 + 2 * scale, y + barH / 2 + 1);

  ctx.fillStyle = '#09090B';
  ctx.fillText(scoreText, x + homeW + scoreW / 2, y + barH / 2 + 1);

  ctx.fillStyle = '#F4F4F5';
  ctx.fillText(awayLabel, x + homeW + scoreW + awayW / 2, y + barH / 2 + 1);

  ctx.fillStyle = '#34D399';
  ctx.font = fontSmall;
  ctx.fillText(minuteText, x + homeW + scoreW + awayW + minW / 2, y + barH / 2 + 1);

  const subLabel = isReplayActive
    ? 'TEKRAR · L-CUT'
    : active.eventLabel && currentTime - active.timeSec < 3.6
      ? active.eventLabel
      : '';

  if (subLabel) {
    ctx.font = fontSmall;
    const subW = ctx.measureText(subLabel).width + 20 * scale;
    const subH = Math.round(22 * scale);
    const subY = y + barH + Math.round(6 * scale);
    const isGoal = active.eventType === 'goal' && !isReplayActive;
    const isCard = (active.eventType === 'red_card' || active.eventType === 'penalty') && !isReplayActive;

    ctx.fillStyle = isReplayActive
      ? 'rgba(229, 169, 60, 0.92)'
      : isGoal
        ? 'rgba(47, 179, 126, 0.94)'
        : isCard
          ? 'rgba(229, 72, 77, 0.94)'
          : 'rgba(24, 24, 27, 0.88)';
    roundRect(ctx, x, subY, subW, subH, 4 * scale);
    ctx.fill();

    ctx.fillStyle = isReplayActive || isGoal ? '#09090B' : '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.fillText(subLabel, x + 10 * scale, subY + subH / 2 + 1);
  }

  ctx.restore();
}

function renderFaceTrackingOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  keyframe: CameraTrackKeyframe,
  cropFrame: CropFrame,
  mediaRect: MediaDrawRect | null
) {
  ctx.save();

  // Exact pixel projection using the SAME drawX/drawY/drawW/drawH/effZoom as the rendered video frame!
  const drawX = mediaRect ? mediaRect.drawX : 0;
  const drawY = mediaRect ? mediaRect.drawY : 0;
  const drawW = mediaRect ? mediaRect.drawW : width;
  const drawH = mediaRect ? mediaRect.drawH : height;
  const zoom = mediaRect ? mediaRect.effZoom : 1;

  for (const face of keyframe.faces) {
    const isSpeaker = face.isActiveSpeaker;
    const rawX = drawX + face.x * drawW;
    const rawY = drawY + face.y * drawH;
    const rawW = face.w * drawW;
    const rawH = face.h * drawH;

    const bx = width / 2 + (rawX - width / 2) * zoom;
    const by = height / 2 + (rawY - height / 2) * zoom;
    const boxW = Math.max(36, rawW * zoom);
    const boxH = Math.max(42, rawH * zoom);

    // Skip boxes completely outside visible cropped viewport
    if (bx + boxW < 0 || bx > width || by + boxH < 0 || by > height) continue;

    const color = isSpeaker ? '#2FB37E' : '#E5A93C';
    ctx.strokeStyle = color;
    ctx.lineWidth = isSpeaker ? 2.5 : 1.5;
    ctx.setLineDash(isSpeaker ? [] : [5, 4]);
    roundRect(ctx, bx, by, boxW, boxH, 8);
    ctx.stroke();
    ctx.setLineDash([]);

    if (isSpeaker) {
      const tick = Math.min(12, boxW * 0.22);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(bx, by + tick); ctx.lineTo(bx, by); ctx.lineTo(bx + tick, by);
      ctx.moveTo(bx + boxW - tick, by); ctx.lineTo(bx + boxW, by); ctx.lineTo(bx + boxW, by + tick);
      ctx.moveTo(bx, by + boxH - tick); ctx.lineTo(bx, by + boxH); ctx.lineTo(bx + tick, by + boxH);
      ctx.moveTo(bx + boxW - tick, by + boxH); ctx.lineTo(bx + boxW, by + boxH); ctx.lineTo(bx + boxW, by + boxH - tick);
      ctx.stroke();
    }

    const tag = isSpeaker
      ? cropFrame.trackingMode === 'active_speaker'
        ? `KONUŞAN #${face.id} · ${Math.round(face.speechScore * 100)}%`
        : `YÜZ TAKİBİ #${face.id}`
      : `YÜZ #${face.id}`;

    ctx.font = '700 11px "JetBrains Mono", monospace';
    const tagW = ctx.measureText(tag).width + 14;
    const tagX = Math.max(6, Math.min(width - tagW - 6, bx));
    const tagY = Math.max(6, by - 22);
    ctx.fillStyle = isSpeaker ? 'rgba(47, 179, 126, 0.92)' : 'rgba(24, 24, 27, 0.85)';
    roundRect(ctx, tagX, tagY, tagW, 18, 4);
    ctx.fill();

    ctx.fillStyle = isSpeaker ? '#09090B' : '#E5A93C';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(tag, tagX + 7, tagY + 9);
  }

  ctx.restore();
}

/** Arabic letters join and run right to left, so such a word is never drawn letter by letter. */
function drawsWhole(text: string, spacingPx: number): boolean {
  return spacingPx === 0 || text.length <= 1 || hasRtl(text);
}

function measureWithLetterSpacing(ctx: CanvasRenderingContext2D, text: string, spacingPx: number): number {
  if (drawsWhole(text, spacingPx)) return ctx.measureText(text).width;
  // Sum per-character widths identically to drawTextWithLetterSpacing so centering is pixel-exact
  let total = 0;
  let count = 0;
  for (const ch of text) {
    total += ctx.measureText(ch).width;
    count++;
  }
  return total + spacingPx * Math.max(0, count - 1);
}

function drawTextWithLetterSpacing(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  spacingPx: number,
  stroke: boolean
) {
  if (drawsWhole(text, spacingPx)) {
    if (stroke) ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
    return;
  }
  let cx = x;
  for (const ch of text) {
    if (stroke) ctx.strokeText(ch, cx, y);
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + spacingPx;
  }
}

export interface SmartSubtitleFrame {
  isPortrait: boolean;
  isSquare: boolean;
  safeMarginX: number;
  maxTextWidth: number;
  centerX: number;
  anchorX: number;
  safeTopY: number;
  safeBottomY: number;
  anchorY: number;
  baseFontPx: number;
  maxRows: number;
  effectiveAlign: 'left' | 'center' | 'right';
}

/**
 * Strictly monotonic mapping from stored CaptionStyle.positionY (5..95) to
 * visual canvas Y% (5..95). Gently lifts the landscape default (80%) into the
 * TikTok/Reels sweet spot (~77%) on 9:16 portrait while still letting users
 * move subtitles freely all the way to the top (5%) or bottom (95%).
 */
export function mapCaptionYPercent(positionY: number, width: number, height: number): number {
  const pct = Math.max(5, Math.min(95, Number.isFinite(positionY) ? positionY : 80));
  const aspect = width / Math.max(1, height);
  if (aspect <= 0.68) {
    if (pct <= 74) return pct;
    if (pct <= 80) return 74 + (pct - 74) * 0.5; // 80 -> 77
    return 77 + ((pct - 80) * (95 - 77)) / (95 - 80);
  }
  if (aspect <= 0.85) {
    if (pct <= 78) return pct;
    if (pct <= 82) return 78 + (pct - 78) * 0.65; // 80 -> 79.3, 82 -> 80.6
    return 80.6 + ((pct - 82) * (95 - 80.6)) / (95 - 82);
  }
  return pct;
}

/** Exact inverse of mapCaptionYPercent so dragging on the stage tracks the pointer 1:1. */
export function invertCaptionYPercent(visualPctY: number, width: number, height: number): number {
  const v = Math.max(5, Math.min(95, Number.isFinite(visualPctY) ? visualPctY : 80));
  const aspect = width / Math.max(1, height);
  if (aspect <= 0.68) {
    if (v <= 74) return v;
    if (v <= 77) return 74 + (v - 74) / 0.5;
    return 80 + ((v - 77) * (95 - 80)) / (95 - 77);
  }
  if (aspect <= 0.85) {
    if (v <= 78) return v;
    if (v <= 80.6) return 78 + (v - 78) / 0.65;
    return 82 + ((v - 80.6) * (95 - 82)) / (95 - 80.6);
  }
  return v;
}

/**
 * Computes screen-dimension-aware subtitle safe zones, responsive font sizing,
 * and X/Y anchor so subtitles stay legible across 9:16 portrait, 4:5 vertical,
 * 1:1 square, and 16:9 landscape canvases while honoring user placement.
 */
export function computeSmartSubtitleFrame(
  width: number,
  height: number,
  style: CaptionStyle,
  hasTranslationBelow = false
): SmartSubtitleFrame {
  const aspect = width / Math.max(1, height);
  const isNarrowPortrait = aspect <= 0.68; // 9:16 (0.5625) and narrow vertical crops
  const isPortrait = aspect <= 0.85; // 9:16, 4:5 (0.80)
  const isSquare = !isPortrait && aspect < 1.15; // 1:1

  // Symmetric horizontal safe area around width/2
  const safeMarginRatio = isNarrowPortrait ? 0.085 : isPortrait ? 0.08 : isSquare ? 0.075 : 0.07;
  const safeMarginX = Math.round(width * safeMarginRatio);
  const maxTextWidth = Math.max(80, width - safeMarginX * 2);

  // Responsive font scaling: prevents 16:9-calibrated fontSize from looking 2x oversized on 9:16
  const aspectFontScale = isNarrowPortrait ? 0.78 : isPortrait ? 0.86 : isSquare ? 0.92 : 1.0;
  const baseFontPx = Math.max(
    16,
    Math.round((style.fontSize / 1080) * Math.min(width, height) * 1.25 * aspectFontScale)
  );

  // Vertical canvas bounds (generous 5%..95% so users can place subtitles anywhere on screen)
  const safeTopY = Math.round(height * 0.05);
  const safeBottomY = Math.round(height * 0.95);

  const pctX = Math.max(5, Math.min(95, style.positionX ?? 50));
  const anchorX = Math.round((pctX / 100) * width);

  let pctY = mapCaptionYPercent(style.positionY ?? 80, width, height);
  if (hasTranslationBelow) {
    pctY = Math.min(pctY, isNarrowPortrait ? 83 : isPortrait ? 85 : 86);
  }
  const anchorY = Math.max(safeTopY, Math.min(safeBottomY, Math.round((pctY / 100) * height)));

  return {
    isPortrait,
    isSquare,
    safeMarginX,
    maxTextWidth,
    centerX: width / 2,
    anchorX,
    safeTopY,
    safeBottomY,
    anchorY,
    baseFontPx,
    maxRows: isPortrait ? 3 : 2,
    effectiveAlign: style.textAlign || 'center',
  };
}

/**
 * Wraps word widths into balanced visual rows so vertical screens never suffer
 * single-row edge clipping or lopsided 3+1 orphan lines.
 */
export function wrapSubtitleWidthsBalanced(
  widths: number[],
  spacing: number | number[],
  maxLineWidth: number
): Array<{ indices: number[]; width: number }> {
  const n = widths.length;
  if (n === 0) return [];

  // One gap for all words, or the gap after each word (none inside Chinese or Japanese).
  const gapAfter = (i: number) => (typeof spacing === 'number' ? spacing : (spacing[i] ?? 0));
  const rangeWidth = (lo: number, hi: number): number => {
    let w = 0;
    for (let i = lo; i <= hi; i++) w += widths[i] + (i < hi ? gapAfter(i) : 0);
    return w;
  };

  // Single row fits cleanly
  const fullW = rangeWidth(0, n - 1);
  if (fullW <= maxLineWidth || n === 1) {
    return [{ indices: Array.from({ length: n }, (_, i) => i), width: fullW }];
  }

  // Greedy first pass to determine the minimum row count needed
  const greedyRows: Array<{ indices: number[]; width: number }> = [];
  let curIndices: number[] = [0];
  let curW = widths[0];
  for (let i = 1; i < n; i++) {
    const nextW = curW + gapAfter(i - 1) + widths[i];
    if (nextW <= maxLineWidth) {
      curIndices.push(i);
      curW = nextW;
    } else {
      greedyRows.push({ indices: curIndices, width: curW });
      curIndices = [i];
      curW = widths[i];
    }
  }
  greedyRows.push({ indices: curIndices, width: curW });

  // For 2-row layouts, pick the most balanced split point (minimizing |w1 - w2|)
  if (greedyRows.length === 2) {
    let bestSplit = -1;
    let bestDiff = Infinity;
    for (let split = 0; split < n - 1; split++) {
      const w1 = rangeWidth(0, split);
      const w2 = rangeWidth(split + 1, n - 1);
      if (w1 <= maxLineWidth && w2 <= maxLineWidth) {
        const diff = Math.abs(w1 - w2);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestSplit = split;
        }
      }
    }
    if (bestSplit >= 0) {
      return [
        {
          indices: Array.from({ length: bestSplit + 1 }, (_, i) => i),
          width: rangeWidth(0, bestSplit),
        },
        {
          indices: Array.from({ length: n - 1 - bestSplit }, (_, i) => bestSplit + 1 + i),
          width: rangeWidth(bestSplit + 1, n - 1),
        },
      ];
    }
  }

  return greedyRows;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return `rgba(9, 9, 11, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(2)})`;
}

interface RenderedCaptionBounds {
  leftX: number;
  rightX: number;
  centerX: number;
  topY: number;
  bottomY: number;
  fontSizePx: number;
}

interface SpeakerBadgeBounds {
  leftX: number;
  rightX: number;
  topY: number;
  bottomY: number;
}

/**
 * Resolves the active speaker profile for a rendered caption segment.
 * Prefers the speaker of the currently spoken word, then the dominant speaker
 * in the active line, then an optional fallback word list (e.g. original
 * captions when rendering translated subtitles).
 */
export function resolveCaptionSpeaker(
  activeLine: CaptionWord[],
  currentTime: number,
  speakers: SpeakerProfile[],
  fallbackWords?: CaptionWord[]
): SpeakerProfile | null {
  if (!speakers || speakers.length === 0 || activeLine.length === 0) return null;
  const byId = new Map(speakers.map((s) => [s.id, s]));

  const activeWord = activeLine.find(
    (w) => currentTime >= w.startTime - 0.04 && currentTime <= w.endTime + 0.08 && w.speakerId && byId.has(w.speakerId)
  );
  if (activeWord?.speakerId) return byId.get(activeWord.speakerId) ?? null;

  const pickDominant = (list: CaptionWord[]): SpeakerProfile | null => {
    const counts = new Map<string, number>();
    let bestId: string | null = null;
    let bestCount = 0;
    for (const w of list) {
      if (!w.speakerId || !byId.has(w.speakerId)) continue;
      const next = (counts.get(w.speakerId) ?? 0) + 1;
      counts.set(w.speakerId, next);
      if (next > bestCount) {
        bestCount = next;
        bestId = w.speakerId;
      }
    }
    return bestId ? (byId.get(bestId) ?? null) : null;
  };

  const fromLine = pickDominant(activeLine);
  if (fromLine) return fromLine;

  if (fallbackWords && fallbackWords.length > 0) {
    const fbActive = fallbackWords.find(
      (w) =>
        !w.cut &&
        currentTime >= w.startTime - 0.05 &&
        currentTime <= w.endTime + 0.12 &&
        w.speakerId &&
        byId.has(w.speakerId)
    );
    if (fbActive?.speakerId) return byId.get(fbActive.speakerId) ?? null;

    const lineStart = activeLine[0].startTime - 0.1;
    const lineEnd = activeLine[activeLine.length - 1].endTime + 0.1;
    const overlapping = fallbackWords.filter(
      (w) => !w.cut && w.endTime >= lineStart && w.startTime <= lineEnd
    );
    return pickDominant(overlapping);
  }

  return null;
}

function renderCaptionSpeakerBadge(
  ctx: CanvasRenderingContext2D,
  opts: {
    speaker: SpeakerProfile;
    width: number;
    height: number;
    currentTime: number;
    audioEnergy: number;
    fontSizePx: number;
    fontFamily: string;
    bgHex?: string;
    bgOpacity?: number;
    align: 'left' | 'center' | 'right';
    anchorLeftX: number;
    anchorRightX: number;
    anchorCenterX: number;
    captionTopY: number;
    safeTopY: number;
    edgePadX: number;
    maxWidth: number;
  }
): SpeakerBadgeBounds {
  const tagPx = Math.max(12, Math.min(28, Math.round(opts.fontSizePx * 0.42)));
  ctx.save();
  ctx.font = `700 ${tagPx}px "${opts.fontFamily}", "Plus Jakarta Sans", sans-serif`;
  const tw = ctx.measureText(opts.speaker.name).width;
  const badgeW = Math.min(opts.maxWidth, Math.max(tagPx * 3.2, tw + tagPx * 2.05));
  const badgeH = Math.round(tagPx * 1.72);
  const gap = Math.max(8, Math.round(tagPx * 0.55));
  const minTopY = Math.max(8, Math.round(opts.safeTopY * 0.35));
  const badgeTopY = Math.max(minTopY, opts.captionTopY - gap - badgeH);
  const badgeCenterY = badgeTopY + badgeH / 2;

  const rawBx =
    opts.align === 'left'
      ? opts.anchorLeftX
      : opts.align === 'right'
        ? opts.anchorRightX - badgeW
        : opts.anchorCenterX - badgeW / 2;
  const bx = Math.max(opts.edgePadX, Math.min(opts.width - badgeW - opts.edgePadX, rawBx));
  const badgeRadius = Math.min(badgeH / 2, Math.max(8, Math.round(tagPx * 0.58)));

  // Soft breathing glow + crisp speaker-colored outline around the badge
  const glowWave = 0.5 + 0.5 * Math.sin(opts.currentTime * Math.PI * 2 * 0.85);
  ctx.save();
  ctx.shadowColor = hexToRgba(opts.speaker.color, 0.55 + glowWave * 0.25);
  ctx.shadowBlur = Math.round(tagPx * (0.45 + glowWave * 0.35 + Math.min(0.3, opts.audioEnergy * 0.3)));
  ctx.fillStyle = hexToRgba(opts.bgHex || '#09090B', Math.max(0.8, opts.bgOpacity ?? 0.86));
  roundRect(ctx, bx, badgeTopY, badgeW, badgeH, badgeRadius);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(opts.speaker.color, 0.8 + glowWave * 0.18);
  ctx.lineWidth = Math.max(1.5, tagPx * 0.085);
  ctx.stroke();
  ctx.restore();

  // Animated pulse ring + solid speaker indicator dot
  const dotX = bx + tagPx * 0.72;
  const dotR = Math.max(3.5, tagPx * 0.22);
  const pulsePhase = (opts.currentTime * 1.8) % 1;
  const pulseR = dotR * (1.2 + pulsePhase * (0.95 + Math.min(0.6, opts.audioEnergy * 0.6)));
  ctx.save();
  ctx.globalAlpha *= (1 - pulsePhase) * 0.65;
  ctx.strokeStyle = opts.speaker.color;
  ctx.lineWidth = Math.max(1.5, tagPx * 0.09);
  ctx.beginPath();
  ctx.arc(dotX, badgeCenterY, pulseR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = opts.speaker.color;
  ctx.beginPath();
  ctx.arc(dotX, badgeCenterY, dotR, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#F8FAFC';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(opts.speaker.name, bx + tagPx * 1.26, badgeCenterY, badgeW - tagPx * 1.55);
  ctx.restore();

  return {
    leftX: bx,
    rightX: bx + badgeW,
    topY: badgeTopY,
    bottomY: badgeTopY + badgeH,
  };
}

/** The gap after each word: none between Chinese or Japanese words. */
function wordGaps(texts: string[], spacingPx: number): number[] {
  return texts.map((t, i) => (i + 1 < texts.length && needsSpaceBetween(t, texts[i + 1]) ? spacingPx : 0));
}

function renderTranslatedSubtitleLine(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTime: number,
  translatedCaptions: CaptionWord[],
  style: CaptionStyle,
  originalBounds: RenderedCaptionBounds | null,
  speakers: SpeakerProfile[] = [],
  fallbackSpeakerWords?: CaptionWord[],
  audioEnergy = 0.35
): RenderedCaptionBounds | null {
  const lines = translatedLinesFor(translatedCaptions, Math.max(4, style.wordsPerLine + 2));
  const activeLine = pickActiveCaptionCard(lines, currentTime);
  if (!activeLine || activeLine.length === 0) return null;

  const words = activeLine.map((w) => w.text.trim()).filter(Boolean);
  if (words.length === 0) return null;

  const frame = computeSmartSubtitleFrame(width, height, style, false);
  const origFontPx = originalBounds?.fontSizePx ?? frame.baseFontPx;
  let subFontPx = Math.max(15, Math.round(origFontPx * 0.66));

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.direction = isRtlText(words.join(' ')) ? 'rtl' : 'ltr';

  const measureRows = (fontPx: number) => {
    ctx.font = `600 ${fontPx}px "${style.fontFamily}", "Plus Jakarta Sans", sans-serif`;
    const sp = Math.max(5, fontPx * 0.25);
    const wordWidths = words.map((w) => ctx.measureText(w).width);
    const gaps = wordGaps(words, sp);
    const rows = wrapSubtitleWidthsBalanced(wordWidths, gaps, frame.maxTextWidth);
    const maxW = rows.reduce((m, r) => Math.max(m, r.width), 0);
    return { rows, maxW };
  };

  let layout = measureRows(subFontPx);
  while (subFontPx > 14 && (layout.rows.length > 2 || layout.maxW > frame.maxTextWidth)) {
    subFontPx = Math.max(14, Math.floor(subFontPx * 0.9));
    layout = measureRows(subFontPx);
  }

  ctx.font = `600 ${subFontPx}px "${style.fontFamily}", "Plus Jakarta Sans", sans-serif`;
  const rowTexts = layout.rows.map((r) => joinCaptionTexts(r.indices.map((idx) => words[idx])));
  const lineH = Math.round(subFontPx * 1.28);
  const padX = Math.round(subFontPx * 0.48);
  const padY = Math.round(subFontPx * 0.28);
  const blockH = rowTexts.length * lineH;
  const boxH = blockH + padY * 2;
  const boxW = Math.min(width - Math.max(16, frame.safeMarginX * 0.5), layout.maxW + padX * 2);

  let centerY: number;
  if (originalBounds) {
    const gap = Math.max(8, Math.round(subFontPx * 0.42));
    centerY = originalBounds.bottomY + gap + boxH / 2;
    centerY = Math.min(height - boxH / 2 - Math.round(height * 0.03), centerY);
  } else {
    centerY = Math.max(
      frame.safeTopY + boxH / 2,
      Math.min(frame.safeBottomY - boxH / 2, frame.anchorY)
    );
  }

  const hasCustomX = Math.abs((style.positionX ?? 50) - 50) >= 0.5;
  const edgePad = Math.max(8, Math.round(frame.safeMarginX * 0.35));
  const rawBoxX =
    originalBounds
      ? originalBounds.centerX - boxW / 2
      : hasCustomX
        ? frame.anchorX - boxW / 2
        : frame.effectiveAlign === 'left'
          ? Math.max(frame.safeMarginX * 0.5, frame.safeMarginX - padX)
          : frame.effectiveAlign === 'right'
            ? Math.min(width - frame.safeMarginX * 0.5 - boxW, width - frame.safeMarginX - boxW + padX)
            : (width - boxW) / 2;
  const boxX = Math.max(edgePad, Math.min(width - boxW - edgePad, rawBoxX));

  ctx.fillStyle = 'rgba(9, 9, 11, 0.78)';
  roundRect(ctx, boxX, centerY - boxH / 2, boxW, boxH, 8);
  ctx.fill();

  ctx.fillStyle = style.translationColor || '#93C5FD';
  ctx.textAlign =
    frame.effectiveAlign === 'left'
      ? 'left'
      : frame.effectiveAlign === 'right'
        ? 'right'
        : 'center';
  const textAnchorX =
    frame.effectiveAlign === 'left'
      ? boxX + padX
      : frame.effectiveAlign === 'right'
        ? boxX + boxW - padX
        : boxX + boxW / 2;

  const firstRowY = centerY - blockH / 2 + lineH / 2;
  rowTexts.forEach((lineText, idx) => {
    ctx.fillText(lineText, textAnchorX, firstRowY + idx * lineH, frame.maxTextWidth);
  });

  let finalTopY = centerY - boxH / 2;
  let finalLeftX = boxX;
  let finalRightX = boxX + boxW;
  if (!originalBounds && style.showSpeakerNames === true && speakers.length > 0) {
    const spk = resolveCaptionSpeaker(activeLine, currentTime, speakers, fallbackSpeakerWords);
    if (spk) {
      const badge = renderCaptionSpeakerBadge(ctx, {
        speaker: spk,
        width,
        height,
        currentTime,
        audioEnergy,
        fontSizePx: origFontPx,
        fontFamily: style.fontFamily,
        bgHex: style.bgHex,
        bgOpacity: style.bgOpacity,
        align: frame.effectiveAlign,
        anchorLeftX: boxX,
        anchorRightX: boxX + boxW,
        anchorCenterX: boxX + boxW / 2,
        captionTopY: finalTopY,
        safeTopY: frame.safeTopY,
        edgePadX: edgePad,
        maxWidth: frame.maxTextWidth,
      });
      finalTopY = Math.min(finalTopY, badge.topY);
      finalLeftX = Math.min(finalLeftX, badge.leftX);
      finalRightX = Math.max(finalRightX, badge.rightX);
    }
  }
  ctx.restore();

  return {
    leftX: finalLeftX,
    rightX: finalRightX,
    centerX: boxX + boxW / 2,
    topY: finalTopY,
    bottomY: centerY + boxH / 2,
    fontSizePx: subFontPx,
  };
}

const logoImageCache = new Map<string, HTMLImageElement>();

function renderLogoOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  logo: LogoOverlayConfig
) {
  let img = logoImageCache.get(logo.dataUrl);
  if (!img) {
    img = new Image();
    img.src = logo.dataUrl;
    logoImageCache.set(logo.dataUrl, img);
  }
  if (!img.complete || img.naturalWidth <= 0) return;

  const targetW = Math.max(24, width * Math.max(0.04, Math.min(0.35, logo.scale)));
  const ratio = img.naturalHeight / img.naturalWidth;
  const targetH = targetW * ratio;
  const pad = Math.round(Math.min(width, height) * 0.035);

  let x = pad;
  let y = pad;
  if (logo.position === 'top-right') {
    x = width - targetW - pad;
  } else if (logo.position === 'bottom-left') {
    y = height - targetH - pad;
  } else if (logo.position === 'bottom-right') {
    x = width - targetW - pad;
    y = height - targetH - pad;
  }

  ctx.save();
  ctx.globalAlpha = Math.max(0.1, Math.min(1, logo.opacity));
  ctx.drawImage(img, x, y, targetW, targetH);
  ctx.restore();
}

const AURA_PALETTES: Record<AuraPaletteId, [string, string, string, string]> = {
  cini: ['#071324', '#0F3D6E', '#0EA5E9', '#38BDF8'],
  sunset: ['#180B18', '#5B1A3A', '#EA580C', '#F59E0B'],
  forest: ['#061612', '#0D3B2E', '#10B981', '#6EE7B7'],
  lavender: ['#130D24', '#3B1E6D', '#8B5CF6', '#C4B5FD'],
  night: ['#05060C', '#111827', '#3B82F6', '#E5A93C'],
};

function renderHarfiyenAuraBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  t: number,
  mode: 'aura' | 'halo' | 'horizon' | 'ridges',
  paletteId: AuraPaletteId,
  energy: number
) {
  const [c0, c1, c2, c3] = AURA_PALETTES[paletteId] ?? AURA_PALETTES.cini;
  const pulse = 0.75 + Math.min(1, energy) * 0.7;

  ctx.save();
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, c0);
  bgGrad.addColorStop(0.55, c1);
  bgGrad.addColorStop(1, c0);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  if (mode === 'aura') {
    for (let i = 0; i < 3; i++) {
      const cx = width * (0.28 + i * 0.22 + Math.sin(t * (0.45 + i * 0.2) + i * 2) * 0.14);
      const cy = height * (0.35 + Math.cos(t * (0.35 + i * 0.17) + i) * 0.2);
      const r = Math.min(width, height) * (0.45 + i * 0.1) * pulse;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, i === 1 ? `${c3}55` : `${c2}44`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.strokeStyle = `${c3}66`;
    ctx.lineWidth = 2;
    for (let w = 0; w < 4; w++) {
      ctx.beginPath();
      for (let x = 0; x <= width; x += 24) {
        const y =
          height * (0.52 + (w - 1.5) * 0.08) +
          Math.sin(x * 0.008 + t * (1.2 + w * 0.35) + w) * 32 * pulse;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else if (mode === 'halo') {
    const cx = width / 2;
    const cy = height / 2;
    const baseR = Math.min(width, height) * 0.22;
    for (let ring = 0; ring < 6; ring++) {
      ctx.beginPath();
      const r0 = baseR + ring * (Math.min(width, height) * 0.045);
      for (let a = 0; a <= Math.PI * 2 + 0.1; a += 0.12) {
        const wobble = Math.sin(a * (4 + ring) + t * 2.1 + ring) * (10 + energy * 24);
        const rx = cx + Math.cos(a) * (r0 + wobble);
        const ry = cy + Math.sin(a) * (r0 + wobble);
        if (a === 0) ctx.moveTo(rx, ry);
        else ctx.lineTo(rx, ry);
      }
      ctx.strokeStyle = ring % 2 === 0 ? `${c3}88` : `${c2}66`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  } else if (mode === 'horizon') {
    const horizonY = height * 0.56;
    const sunGrad = ctx.createRadialGradient(
      width / 2,
      horizonY,
      10,
      width / 2,
      horizonY,
      Math.min(width, height) * 0.35
    );
    sunGrad.addColorStop(0, `${c3}AA`);
    sunGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, width, horizonY);

    ctx.strokeStyle = `${c3}66`;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 12; i++) {
      const p = ((i / 12) + ((t * 0.25) % (1 / 12)));
      const y = horizonY + Math.pow(p, 1.8) * (height - horizonY);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    for (let col = -8; col <= 8; col++) {
      ctx.beginPath();
      ctx.moveTo(width / 2 + col * 24, horizonY);
      ctx.lineTo(width / 2 + col * (width * 0.16), height);
      ctx.stroke();
    }
  } else {
    // ridges
    for (let row = 0; row < 10; row++) {
      const baseY = height * (0.2 + row * 0.072);
      ctx.beginPath();
      for (let x = 0; x <= width; x += 20) {
        const ridge =
          Math.sin(x * 0.012 + row * 0.7 + t * 1.4) *
          Math.cos(x * 0.005 - t * 0.8) *
          (22 + energy * 34);
        const y = baseY - Math.abs(ridge);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = row % 2 === 0 ? `${c3}99` : `${c2}77`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  ctx.restore();
}

const KINETIC_PALETTES: Record<
  KineticPaletteId,
  { bg: string; text: string; accent: string; muted: string }
> = {
  night_gold: { bg: '#0B0F1A', text: '#F4F4F5', accent: '#E5A93C', muted: '#64748B' },
  black_neon: { bg: '#050507', text: '#FFFFFF', accent: '#22D3EE', muted: '#52525B' },
  cream_ink: { bg: '#F5EFE6', text: '#18181B', accent: '#B45309', muted: '#78716C' },
  coral_white: { bg: '#1F1016', text: '#FFF1F2', accent: '#FB7185', muted: '#9F1239' },
  cini_firuze: { bg: '#081C2E', text: '#ECFEFF', accent: '#2DD4BF', muted: '#38BDF8' },
};

function renderKineticTypography(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTime: number,
  words: CaptionWord[],
  style: CaptionStyle,
  speakers: SpeakerProfile[],
  audioEnergy: number,
  fallbackSpeakerWords?: CaptionWord[]
): RenderedCaptionBounds | null {
  const pal = KINETIC_PALETTES[style.kineticPalette ?? 'night_gold'] ?? KINETIC_PALETTES.night_gold;
  const kStyle = style.kineticStyle ?? 'poster';
  const frame = computeSmartSubtitleFrame(width, height, style, false);
  const anchorX = Math.max(width * 0.12, Math.min(width * 0.88, frame.anchorX));
  const anchorY = Math.max(height * 0.14, Math.min(height * 0.86, frame.anchorY));

  // If video is behind kinetic typography, apply a subtle contrast scrim; otherwise fill palette bg
  ctx.save();
  if (style.bgMode === 'video' || style.bgMode === 'video_blur') {
    ctx.fillStyle = `${pal.bg}CC`;
  } else {
    ctx.fillStyle = `${pal.bg}75`;
  }
  ctx.fillRect(0, 0, width, height);

  const lines = groupWordsIntoLines(words, Math.max(2, Math.min(5, style.wordsPerLine)));
  const activeLine = pickActiveCaptionCard(lines, currentTime, 0.08, 0.25);
  if (!activeLine || activeLine.length === 0) {
    ctx.restore();
    return null;
  }

  const activeWord =
    activeLine.find((w) => currentTime >= w.startTime && currentTime <= w.endTime + 0.05) ??
    activeLine[activeLine.length - 1];
  const basePx = Math.round(Math.min(width, height) * 0.105 * (style.fontSize / 54));
  const captionLocale = detectCaptionLocale(words);
  const formatWord = (w: CaptionWord) => {
    const txt = w.censored ? formatCensoredText(w.text, 'stars') : w.text;
    return toCaptionCase(
      txt,
      style.textTransform === 'lowercase' ? 'lowercase' : 'uppercase',
      captionLocale
    );
  };

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.direction = isRtlText(activeLine.map((w) => w.text).join(' ')) ? 'rtl' : 'ltr';

  let boxW = width * 0.65;
  let boxH = basePx * 1.6;

  if (kStyle === 'pulse') {
    const wordText = formatWord(activeWord);
    const elapsed = Math.max(0, currentTime - activeWord.startTime);
    const sc = 1 + 0.25 * Math.exp(-elapsed * 8) + audioEnergy * 0.14;
    ctx.translate(anchorX, anchorY);
    ctx.scale(sc, sc);
    ctx.font = `900 ${Math.round(basePx * 1.35)}px "${style.fontFamily}", sans-serif`;
    boxW = Math.min(width * 0.85, Math.max(120, ctx.measureText(wordText).width + 32));
    boxH = basePx * 1.6;
    ctx.fillStyle = pal.accent;
    ctx.fillText(wordText, 0, 0, width * 0.85);
  } else if (kStyle === 'tunnel') {
    const wordText = formatWord(activeWord);
    const dur = Math.max(0.12, activeWord.endTime - activeWord.startTime);
    const p = Math.max(0, Math.min(1, (currentTime - activeWord.startTime) / dur));
    const zScale = 0.4 + p * 0.95;
    ctx.globalAlpha = p < 0.15 ? p / 0.15 : p > 0.85 ? (1 - p) / 0.15 : 1;
    ctx.translate(anchorX, anchorY);
    ctx.scale(zScale, zScale);
    ctx.font = `900 ${Math.round(basePx * 1.4)}px "${style.fontFamily}", sans-serif`;
    boxW = Math.min(width * 0.88, Math.max(120, ctx.measureText(wordText).width + 32));
    boxH = basePx * 1.6;
    ctx.fillStyle = pal.text;
    ctx.fillText(wordText, 0, 0, width * 0.88);
  } else if (kStyle === 'board') {
    const lineH = basePx * 1.1;
    boxH = activeLine.length * lineH;
    const clampedY = Math.max(boxH / 2 + 16, Math.min(height - boxH / 2 - 16, anchorY));
    const startY = clampedY - ((activeLine.length - 1) * lineH) / 2;
    let maxBoxW = 0;
    activeLine.forEach((w, idx) => {
      const y = startY + idx * lineH;
      const isSpoken = currentTime >= w.startTime;
      const isNow = w.id === activeWord.id;
      const txt = formatWord(w);
      const flipP = Math.max(0, Math.min(1, (currentTime - w.startTime) / 0.16));
      ctx.save();
      ctx.translate(anchorX, y);
      ctx.scale(1, isSpoken ? 0.15 + 0.85 * flipP : 0.15);
      ctx.fillStyle = isNow ? pal.accent : 'rgba(255,255,255,0.08)';
      const rowBoxW = Math.min(width * 0.82, Math.max(width * 0.4, txt.length * basePx * 0.62));
      maxBoxW = Math.max(maxBoxW, rowBoxW);
      roundRect(ctx, -rowBoxW / 2, -lineH * 0.42, rowBoxW, lineH * 0.84, 10);
      ctx.fill();
      ctx.font = `800 ${Math.round(basePx * 0.72)}px "JetBrains Mono", "${style.fontFamily}", monospace`;
      ctx.fillStyle = isNow ? pal.bg : isSpoken ? pal.text : pal.muted;
      ctx.fillText(txt, 0, 2, rowBoxW - 24);
      ctx.restore();
    });
    boxW = maxBoxW || width * 0.5;
  } else if (kStyle === 'mask') {
    const text = joinCaptionTexts(activeLine.map(formatWord));
    const elapsed = Math.max(0, currentTime - activeLine[0].startTime);
    const reveal = Math.max(0, Math.min(1, elapsed / 0.28));
    const y = anchorY;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y - basePx, width, basePx * 1.4);
    ctx.clip();
    ctx.font = `900 ${basePx}px "${style.fontFamily}", sans-serif`;
    boxW = Math.min(width * 0.88, Math.max(160, ctx.measureText(text).width + 32));
    boxH = basePx * 1.4;
    ctx.fillStyle = pal.text;
    ctx.fillText(text, anchorX, y + (1 - reveal) * basePx * 1.1, width * 0.88);
    ctx.restore();
    // Progress underline
    const lineDur = Math.max(0.2, activeLine[activeLine.length - 1].endTime - activeLine[0].startTime);
    const prog = Math.max(0, Math.min(1, (currentTime - activeLine[0].startTime) / lineDur));
    const barW = Math.min(width * 0.76, boxW);
    ctx.fillStyle = pal.accent;
    ctx.fillRect(anchorX - barW / 2, y + basePx * 0.52, barW * prog, 6);
  } else {
    // poster: stacked varying-scale editorial poster block
    const lineH = basePx * 1.05;
    boxH = activeLine.length * lineH;
    const clampedY = Math.max(boxH / 2 + 16, Math.min(height - boxH / 2 - 16, anchorY));
    const startY = clampedY - ((activeLine.length - 1) * lineH) / 2;
    let maxW = 0;
    activeLine.forEach((w, idx) => {
      const isNow = w.id === activeWord.id;
      const isPast = currentTime > w.endTime;
      const sz = isNow ? Math.round(basePx * 1.18) : Math.round(basePx * 0.86);
      ctx.font = `900 ${sz}px "${style.fontFamily}", sans-serif`;
      const formatted = formatWord(w);
      maxW = Math.max(maxW, Math.min(width * 0.88, ctx.measureText(formatted).width));
      ctx.fillStyle = isNow ? pal.accent : isPast ? pal.text : pal.muted;
      ctx.fillText(formatted, anchorX, startY + idx * lineH, width * 0.88);
    });
    boxW = Math.max(140, maxW + 24);
  }

  ctx.restore();

  let leftX = Math.max(0, anchorX - boxW / 2);
  let rightX = Math.min(width, anchorX + boxW / 2);
  let topY = Math.max(0, anchorY - boxH / 2);
  const bottomY = Math.min(height, anchorY + boxH / 2);

  // Speaker name badge anchored directly above the active kinetic caption segment
  if (style.showSpeakerNames === true && speakers.length > 0) {
    const spk = resolveCaptionSpeaker(activeLine, currentTime, speakers, fallbackSpeakerWords);
    if (spk) {
      const badge = renderCaptionSpeakerBadge(ctx, {
        speaker: spk,
        width,
        height,
        currentTime,
        audioEnergy,
        fontSizePx: Math.max(36, Math.round(basePx * 0.68)),
        fontFamily: style.fontFamily,
        bgHex: pal.bg,
        bgOpacity: 0.88,
        align: 'center',
        anchorLeftX: leftX,
        anchorRightX: rightX,
        anchorCenterX: anchorX,
        captionTopY: topY,
        safeTopY: frame.safeTopY,
        edgePadX: Math.max(10, Math.round(frame.safeMarginX * 0.35)),
        maxWidth: frame.maxTextWidth,
      });
      topY = Math.min(topY, badge.topY);
      leftX = Math.min(leftX, badge.leftX);
      rightX = Math.max(rightX, badge.rightX);
    }
  }

  return {
    leftX,
    rightX,
    centerX: anchorX,
    topY,
    bottomY,
    fontSizePx: basePx,
  };
}

function renderHarfiyenCaptions(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTime: number,
  captions: CaptionWord[],
  style: CaptionStyle,
  speakers: SpeakerProfile[] = [],
  hasTranslationBelow = false,
  audioEnergy = 0.35,
  fallbackSpeakerWords?: CaptionWord[]
): RenderedCaptionBounds | null {
  const fx = style.effects;
  const captionLocale = cachedCaptionLocale(captions);
  const { cards: lines, emphasis } = captionCardsFor(captions, style, width, height, captionLocale);
  const activeLine = pickActiveCaptionCard(lines, currentTime);

  if (!activeLine || activeLine.length === 0) return null;

  const visibleWords =
    style.animation === 'typewriter'
      ? activeLine.filter((w) => currentTime >= w.startTime)
      : activeLine;

  if (visibleWords.length === 0) return null;

  const wordIndexInLine = new Map(activeLine.map((w, i) => [w.id, i]));
  const renderedItems: Array<{ word: CaptionWord; displayText: string; isEmoji?: boolean }> =
    visibleWords.flatMap((w) => {
      let displayText = w.censored ? formatCensoredText(w.text, style.censorMode) : w.text;
      displayText = toCaptionCase(displayText, style.textTransform, captionLocale);
      const items: Array<{ word: CaptionWord; displayText: string; isEmoji?: boolean }> = displayText
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((tok) => ({ word: w, displayText: tok }));
      if (items.length > 0 && !w.censored) {
        const manualEmoji = w.emoji?.trim();
        const autoEmoji = fx?.emphasis?.emoji && emphasis.has(w.id) ? emojiForWord(w.text, captionLocale) : undefined;
        const emoji = manualEmoji || autoEmoji;
        if (emoji) items.push({ word: w, displayText: emoji, isEmoji: true });
      }
      return items;
    });
  const isWordEmphasized = (word: CaptionWord) =>
    word.emphasis === true || Boolean(word.highlightColor) || (!!fx?.emphasis && emphasis.has(word.id));
  const emphasisScale = (item: { word: CaptionWord; isEmoji?: boolean }) => {
    if (item.isEmoji || !isWordEmphasized(item.word)) return 1;
    return fx?.emphasis?.scale ?? 1.12;
  };

  if (renderedItems.length === 0) return null;

  const frame = computeSmartSubtitleFrame(width, height, style, hasTranslationBelow);
  const fontStyle = style.italic ? 'italic' : 'normal';
  let fontSizePx = frame.baseFontPx;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const rtl = isRtlText(activeLine.map((w) => w.text).join(' '));
  ctx.direction = rtl ? 'rtl' : 'ltr';

  const measureLayout = (sizePx: number) => {
    const letterSp = style.letterSpacing * (sizePx / 54);
    const spacingPx = Math.max(8, sizePx * 0.28) + (fx?.wordGap ?? 0) * (sizePx / 54);
    ctx.font = `${fontStyle} ${style.fontWeight} ${sizePx}px "${style.fontFamily}", "Plus Jakarta Sans", sans-serif`;
    const textWidths = renderedItems.map((item) =>
      measureWithLetterSpacing(ctx, item.displayText, item.isEmoji ? 0 : letterSp)
    );
    // Emphasized words grow, so give them a wider slot and keep neighbours clear.
    const widths = textWidths.map((w, i) => w * emphasisScale(renderedItems[i]));
    const gaps = renderedItems.map((item, i) => {
      const next = renderedItems[i + 1];
      if (!next) return 0;
      const spaced = item.isEmoji || next.isEmoji || needsSpaceBetween(item.displayText, next.displayText);
      return spaced ? spacingPx : 0;
    });
    const rows = wrapSubtitleWidthsBalanced(widths, gaps, frame.maxTextWidth);
    const maxRowWidth = rows.reduce((m, r) => Math.max(m, r.width), 0);
    return { letterSp, spacingPx, gaps, widths, textWidths, rows, maxRowWidth };
  };

  // Auto-fit font size when narrow vertical screens require wrapping or hold an extra-long word
  let layout = measureLayout(fontSizePx);
  while (
    fontSizePx > 16 &&
    (layout.rows.length > frame.maxRows || layout.maxRowWidth > frame.maxTextWidth)
  ) {
    fontSizePx = Math.max(16, Math.floor(fontSizePx * 0.91));
    layout = measureLayout(fontSizePx);
  }

  const { letterSp, spacingPx, gaps, widths, textWidths, rows, maxRowWidth } = layout;
  const fxScale = fontSizePx / 54;
  const sinceLineStart = currentTime - (activeLine[0].startTime - 0.08);
  const lineHeight = Math.round(fontSizePx * 1.24);
  const padX = Math.round(fontSizePx * 0.44);
  const padY = Math.round(fontSizePx * 0.28);
  const textBlockH = (rows.length - 1) * lineHeight + fontSizePx;
  const outerBlockH = textBlockH + (style.bgEnabled && style.bgOpacity > 0.01 ? padY * 2 : 0);

  // Reserve space below when translation subtitle will stack underneath
  const translationReserve = hasTranslationBelow ? Math.round(fontSizePx * 0.95) : 0;
  const clampedCenterY = Math.max(
    frame.safeTopY + outerBlockH / 2,
    Math.min(frame.safeBottomY - translationReserve - outerBlockH / 2, frame.anchorY)
  );
  const blockTopY = clampedCenterY - outerBlockH / 2;
  const blockBottomY = clampedCenterY + outerBlockH / 2;

  if (style.animation === 'fade') {
    const lineStart = activeLine[0].startTime;
    const elapsed = Math.max(0, currentTime - lineStart);
    ctx.globalAlpha = Math.max(0.15, Math.min(1, elapsed / 0.22));
  }

  const hasCustomX = Math.abs((style.positionX ?? 50) - 50) >= 0.5;
  const edgePadX = Math.max(8, Math.round(frame.safeMarginX * 0.35));
  const hasBackdrop = style.bgEnabled && style.bgOpacity > 0.01;
  const boxW = Math.min(width - edgePadX * 2, maxRowWidth + (hasBackdrop ? padX * 2 : 0));
  const halfSpanX = boxW / 2;
  const minCenterX = Math.min(width / 2, edgePadX + halfSpanX);
  const maxCenterX = Math.max(width / 2, width - edgePadX - halfSpanX);
  const desiredCenterX = hasCustomX
    ? frame.anchorX
    : frame.effectiveAlign === 'left'
      ? frame.safeMarginX + maxRowWidth / 2
      : frame.effectiveAlign === 'right'
        ? width - frame.safeMarginX - maxRowWidth / 2
        : width / 2;
  const clampedCenterX = Math.max(minCenterX, Math.min(maxCenterX, desiredCenterX));
  const blockLeftX = clampedCenterX - maxRowWidth / 2;
  const blockRightX = clampedCenterX + maxRowWidth / 2;
  const outerLeftX = clampedCenterX - halfSpanX;
  const outerRightX = clampedCenterX + halfSpanX;

  // Unified positioned backdrop behind all wrapped rows
  if (hasBackdrop) {
    ctx.fillStyle = hexToRgba(style.bgHex || '#09090B', style.bgOpacity);
    roundRect(
      ctx,
      outerLeftX,
      blockTopY,
      boxW,
      outerBlockH,
      Math.max(0, Math.min(28, style.bgRadius ?? 10))
    );
    ctx.fill();
  }

  // Capitals sit above the em-box middle in tall faces such as Anton; keep word boxes centred on them.
  let wordBoxShiftY = 0;
  if (fx?.wordBox && style.textTransform === 'uppercase') {
    ctx.font = `${fontStyle} ${style.fontWeight} ${fontSizePx}px "${style.fontFamily}", "Plus Jakarta Sans", sans-serif`;
    const cap = ctx.measureText('H');
    wordBoxShiftY = ((cap.actualBoundingBoxDescent ?? 0) - (cap.actualBoundingBoxAscent ?? 0)) / 2;
  }

  const firstRowCenterY = clampedCenterY - textBlockH / 2 + fontSizePx / 2;

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];
    const rowY = firstRowCenterY + rIdx * lineHeight;
    let cursorX =
      frame.effectiveAlign === 'left'
        ? blockLeftX
        : frame.effectiveAlign === 'right'
          ? blockRightX - row.width
          : clampedCenterX - row.width / 2;

    const drawOrder = visualWordOrder(
      row.indices.map((i) => renderedItems[i].displayText),
      rtl
    ).map((k) => row.indices[k]);
    for (const itemIdx of drawOrder) {
      const gap = rtl ? spacingPx : gaps[itemIdx];
      const { word, displayText, isEmoji } = renderedItems[itemIdx];
      const slotW = widths[itemIdx];
      const wordW = textWidths[itemIdx];
      const isActive = currentTime >= word.startTime && currentTime <= word.endTime + 0.04;
      const isEmphasized = isWordEmphasized(word);
      const textX = cursorX + (slotW - wordW) / 2;
      const midX = cursorX + slotW / 2;

      ctx.save();

      // Layered v2 state: entry animation, dimmed upcoming words, active and emphasis scale.
      let alpha = 1;
      let scale = 1;
      let offsetY = 0;
      if (fx) {
        if (fx.entry) {
          const st = entryState(fx.entry, sinceLineStart, wordIndexInLine.get(word.id) ?? 0);
          alpha *= st.alpha;
          scale *= st.scale;
          offsetY += st.offsetEm * fontSizePx;
        }
        if (fx.inactiveOpacity !== undefined && currentTime < word.startTime) {
          alpha *= fx.inactiveOpacity;
        }
        if (isEmphasized && !isEmoji) scale *= fx.emphasis?.scale ?? 1.12;
        if (isActive && fx.active) {
          scale *= fx.active.scale;
          offsetY -= fx.active.lift * fxScale;
        }
      } else if (isEmphasized && !isEmoji) {
        scale *= 1.12;
      }
      if (alpha <= 0.001) {
        ctx.restore();
        cursorX += slotW + gap;
        continue;
      }
      if (alpha < 1) ctx.globalAlpha *= alpha;
      if (scale !== 1 || offsetY !== 0) {
        ctx.translate(midX, rowY + offsetY);
        ctx.scale(scale, scale);
        ctx.translate(-midX, -rowY);
      }

      const box = fx?.wordBox;
      const boxed = !!box && !isEmoji && (box.mode === 'all' || (box.mode === 'active' && isActive));
      if (boxed && box) {
        const pad = box.padding * fxScale;
        ctx.save();
        ctx.globalAlpha *= box.opacity;
        ctx.fillStyle = box.color;
        roundRect(
          ctx,
          textX - pad,
          rowY + wordBoxShiftY - fontSizePx * 0.56 - pad * 0.4,
          wordW + pad * 2,
          fontSizePx * 1.12 + pad * 0.8,
          Math.min(box.radius * fxScale, (fontSizePx * 1.12 + pad * 0.8) / 2)
        );
        ctx.fill();
        ctx.restore();
      }

      if (isActive && style.animation === 'box') {
        ctx.fillStyle = word.highlightColor || style.activeColor;
        roundRect(
          ctx,
          textX - 8,
          rowY - fontSizePx * 0.56,
          wordW + 16,
          fontSizePx * 1.12,
          Math.max(4, Math.min(16, style.bgRadius ?? 6))
        );
        ctx.fill();
      }

      // A theme that sets the active scale to exactly 1 wants a colour change without growth.
      const growsWhenSpoken =
        style.animation === 'pop' || (style.animation === 'karaoke' && fx?.active?.scale !== 1);
      if (isActive && growsWhenSpoken) {
        const wordElapsed = Math.max(0, currentTime - word.startTime);
        const scaleFactor =
          style.animation === 'pop'
            ? 1 + 0.16 * Math.exp(-wordElapsed * 10) + 0.05
            : 1.07;
        const liftY = style.animation === 'pop' ? -fontSizePx * 0.07 * Math.exp(-wordElapsed * 10) : 0;
        ctx.translate(midX, rowY + liftY);
        ctx.scale(scaleFactor, scaleFactor);
        ctx.translate(-midX, -rowY);
      }

      if (word.censored && style.censorMode === 'blur') {
        ctx.filter = 'blur(9px)';
      }

      const glyphSp = isEmoji ? 0 : letterSp;

      // Fill: active box > explicit word highlightColor > active > emphasis > v2 fill > base text color.
      let fillStyle: string | CanvasGradient;
      if (isEmoji) {
        fillStyle = '#FFFFFF';
      } else if (isActive && style.animation === 'box') {
        fillStyle = '#09090B';
      } else if (boxed && box?.activeTextColor && (isActive || box.mode === 'all')) {
        fillStyle = !isActive && word.highlightColor ? word.highlightColor : box.activeTextColor;
      } else if (word.highlightColor) {
        fillStyle = word.highlightColor;
      } else if (isActive) {
        fillStyle = fx?.active?.color ?? style.activeColor;
      } else if (isEmphasized) {
        fillStyle = fx?.emphasis?.color ?? style.activeColor;
      } else if (fx?.fill?.type === 'gradient') {
        const [x0, y0, x1, y1] = gradientPoints(
          fx.fill.angle,
          textX,
          rowY - fontSizePx / 2,
          wordW,
          fontSizePx
        );
        const g = ctx.createLinearGradient(x0, y0, x1, y1);
        for (const stop of fx.fill.stops) g.addColorStop(stop.offset, stop.color);
        fillStyle = g;
      } else if (fx?.fill?.type === 'solid') {
        fillStyle = fx.fill.color;
      } else {
        fillStyle = style.textColor;
      }

      const inBoxAnim = isActive && style.animation === 'box';

      // v2 shadows and glows, drawn as shadow only so the text is not painted twice.
      // Text inside its own box needs no shadow; it would only muddy the box colour.
      if (fx?.shadows && !inBoxAnim && !boxed && !isEmoji) {
        const m = ctx.getTransform();
        const far = 4096;
        for (const sh of fx.shadows) {
          ctx.save();
          ctx.shadowColor = sh.color;
          ctx.shadowBlur = sh.blur * fxScale * Math.abs(m.a || 1);
          ctx.shadowOffsetX = far * m.a + sh.offsetX * fxScale * m.a;
          ctx.shadowOffsetY = far * m.b + sh.offsetY * fxScale * m.d;
          ctx.fillStyle = '#000000';
          drawGlyphs(ctx, displayText, textX - far, rowY, glyphSp, 'fill');
          ctx.restore();
        }
      }

      // v2 extra strokes, widest first, under the base stroke.
      if (fx?.strokes && !inBoxAnim && !isEmoji) {
        const ordered = [...fx.strokes].sort((a, b) => b.width - a.width);
        ctx.save();
        ctx.lineJoin = 'round';
        for (const st of ordered) {
          ctx.lineWidth = st.width * fxScale * 2;
          ctx.strokeStyle = st.color;
          drawGlyphs(ctx, displayText, textX, rowY, glyphSp, 'stroke');
        }
        ctx.restore();
      }

      if (style.shadowEnabled && style.shadowBlur > 0 && !inBoxAnim) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
        ctx.shadowBlur = style.shadowBlur * fxScale;
        ctx.shadowOffsetY = Math.max(1, fontSizePx * 0.04);
      }

      const useStroke = style.strokeWidth > 0 && !inBoxAnim && !isEmoji;
      if (useStroke) {
        ctx.lineWidth = style.strokeWidth * 1.4;
        ctx.strokeStyle = style.strokeColor;
        ctx.lineJoin = 'round';
      }

      ctx.fillStyle = fillStyle;
      drawTextWithLetterSpacing(ctx, displayText, textX, rowY, glyphSp, useStroke);
      ctx.filter = 'none';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      if (word.censored && style.censorMode === 'bar') {
        ctx.fillStyle = '#09090B';
        ctx.fillRect(textX - 4, rowY - fontSizePx * 0.45, wordW + 8, fontSizePx * 0.9);
        ctx.strokeStyle = '#E5484D';
        ctx.lineWidth = 2;
        ctx.strokeRect(textX - 4, rowY - fontSizePx * 0.45, wordW + 8, fontSizePx * 0.9);
        ctx.fillStyle = '#E5484D';
        ctx.font = `700 ${Math.max(10, Math.round(fontSizePx * 0.34))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.fillText('BIP', textX + wordW / 2, rowY);
        ctx.font = `${fontStyle} ${style.fontWeight} ${fontSizePx}px "${style.fontFamily}", "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = 'left';
      }

      if (isActive && style.animation === 'underline' && !isEmoji) {
        ctx.fillStyle = fx?.active?.color ?? style.activeColor;
        ctx.fillRect(textX, rowY + fontSizePx * 0.54, wordW, 4);
      }

      ctx.restore();
      cursorX += slotW + gap;
    }
  }

  // Speaker name badge anchored directly above the active caption segment
  let finalTopY = blockTopY;
  let finalLeftX = outerLeftX;
  let finalRightX = outerRightX;
  if (style.showSpeakerNames === true && speakers.length > 0) {
    const spk = resolveCaptionSpeaker(activeLine, currentTime, speakers, fallbackSpeakerWords);
    if (spk) {
      const badge = renderCaptionSpeakerBadge(ctx, {
        speaker: spk,
        width,
        height,
        currentTime,
        audioEnergy,
        fontSizePx,
        fontFamily: style.fontFamily,
        bgHex: style.bgHex,
        bgOpacity: style.bgOpacity,
        align: frame.effectiveAlign,
        anchorLeftX: outerLeftX,
        anchorRightX: outerRightX,
        anchorCenterX: clampedCenterX,
        captionTopY: blockTopY,
        safeTopY: frame.safeTopY,
        edgePadX,
        maxWidth: frame.maxTextWidth,
      });
      finalTopY = Math.min(finalTopY, badge.topY);
      finalLeftX = Math.min(finalLeftX, badge.leftX);
      finalRightX = Math.max(finalRightX, badge.rightX);
    }
  }

  ctx.restore();
  return {
    leftX: finalLeftX,
    rightX: finalRightX,
    centerX: clampedCenterX,
    topY: finalTopY,
    bottomY: blockBottomY,
    fontSizePx,
  };
}

/** Draws only the caption layer, exactly as preview and export do (used by the theme cards). */
export function renderCaptionSample(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTime: number,
  words: CaptionWord[],
  style: CaptionStyle
): RenderedCaptionBounds | null {
  return renderHarfiyenCaptions(ctx, width, height, currentTime, words, style);
}

/** Only fill or only stroke the glyphs, with the same spacing as drawTextWithLetterSpacing. */
function drawGlyphs(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  spacingPx: number,
  mode: 'fill' | 'stroke'
) {
  if (drawsWhole(text, spacingPx)) {
    if (mode === 'stroke') ctx.strokeText(text, x, y);
    else ctx.fillText(text, x, y);
    return;
  }
  let cx = x;
  for (const ch of text) {
    if (mode === 'stroke') ctx.strokeText(ch, cx, y);
    else ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + spacingPx;
  }
}

const uncutCache = new WeakMap<CaptionWord[], CaptionWord[]>();
/** Words not cut from the edit; the same input array returns the same output array. */
function uncutWords(words: CaptionWord[]): CaptionWord[] {
  let out = uncutCache.get(words);
  if (!out) {
    out = words.filter((w) => !w.cut);
    uncutCache.set(words, out);
  }
  return out;
}

const captionLocaleCache = new WeakMap<CaptionWord[], CaptionCaseLocale>();
function cachedCaptionLocale(words: CaptionWord[]): CaptionCaseLocale {
  let loc = captionLocaleCache.get(words);
  if (loc === undefined) {
    loc = detectCaptionLocale(words);
    captionLocaleCache.set(words, loc);
  }
  return loc;
}

const translatedLinesCache = new WeakMap<CaptionWord[], { maxWords: number; lines: CaptionWord[][] }>();
function translatedLinesFor(words: CaptionWord[], maxWords: number): CaptionWord[][] {
  const hit = translatedLinesCache.get(words);
  if (hit && hit.maxWords === maxWords) return hit.lines;
  const lines = groupWordsIntoLines(words, maxWords);
  translatedLinesCache.set(words, { maxWords, lines });
  return lines;
}

/** Avoid redundant Skia/Canvas2D filter flushes when the filter value has not changed. */
function setCanvasFilter(ctx: CanvasRenderingContext2D, value: string): void {
  if (ctx.filter !== value) ctx.filter = value;
}

let blurScratchCanvas: HTMLCanvasElement | null = null;
let blurScratchCtx: CanvasRenderingContext2D | null = null;

/**
 * Renders a blurred ambient backdrop via a 1/8-scale reusable scratch canvas (~64x fewer pixels
 * than running a 22-26px Gaussian blur directly on a full 720p/1080p frame every rAF tick).
 */
function drawFastBlurredBackdrop(
  ctx: CanvasRenderingContext2D,
  mediaEl: HTMLVideoElement | HTMLImageElement | VideoFrame | HTMLCanvasElement | OffscreenCanvas,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  blurPx: number,
  brightness: number,
  extraFilter = ''
): void {
  if (typeof document === 'undefined') {
    ctx.save();
    setCanvasFilter(ctx, `${extraFilter} blur(${blurPx}px) brightness(${brightness})`.trim());
    ctx.drawImage(mediaEl, dx, dy, dw, dh);
    ctx.restore();
    return;
  }
  const scale = 8;
  const sw = Math.max(32, Math.min(220, Math.round(dw / scale)));
  const sh = Math.max(32, Math.min(220, Math.round(dh / scale)));
  if (!blurScratchCanvas) {
    blurScratchCanvas = document.createElement('canvas');
    blurScratchCtx = blurScratchCanvas.getContext('2d', { alpha: false });
  }
  if (!blurScratchCtx) {
    ctx.save();
    setCanvasFilter(ctx, `${extraFilter} blur(${blurPx}px) brightness(${brightness})`.trim());
    ctx.drawImage(mediaEl, dx, dy, dw, dh);
    ctx.restore();
    return;
  }
  if (blurScratchCanvas.width !== sw || blurScratchCanvas.height !== sh) {
    blurScratchCanvas.width = sw;
    blurScratchCanvas.height = sh;
  }
  const smallBlur = Math.max(1.5, blurPx / scale);
  const f = `${extraFilter} blur(${smallBlur.toFixed(1)}px) brightness(${brightness})`.trim();
  setCanvasFilter(blurScratchCtx, f);
  blurScratchCtx.drawImage(mediaEl, 0, 0, sw, sh);
  setCanvasFilter(blurScratchCtx, 'none');

  ctx.save();
  setCanvasFilter(ctx, 'none');
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(blurScratchCanvas, dx, dy, dw, dh);
  ctx.restore();
}

interface CaptionCards {
  key: string;
  cards: CaptionWord[][];
  emphasis: Set<string>;
}
const captionCardsCache = new WeakMap<CaptionWord[], CaptionCards>();
const NO_EMPHASIS = new Set<string>();

/** Caption cards (lines shown together) and emphasized word ids, cached per caption array. */
export function captionCardsFor(
  captions: CaptionWord[],
  style: CaptionStyle,
  width: number,
  height: number,
  locale: CaptionCaseLocale
): { cards: CaptionWord[][]; emphasis: Set<string> } {
  const layout = style.effects?.layout;
  const semantic = layout?.lineBreak === 'semantic';
  const perLine = semantic ? (layout?.maxCharsPerLine ?? defaultCharsPerLine(width, height)) : 0;
  const emph = style.effects?.emphasis;
  const emphFlag = emph?.enabled ? `1:${emph.maxPerLine}` : '0:0';
  const key = semantic
    ? `s:${perLine}:${layout?.maxLines ?? 2}:${emphFlag}:${locale ?? ''}`
    : `w:${style.wordsPerLine}:${emphFlag}:${locale ?? ''}`;
  const hit = captionCardsCache.get(captions);
  if (hit && hit.key === key) return hit;
  const cards = semantic
    ? semanticLineBreak(captions, { maxCharsPerLine: perLine, maxLines: layout?.maxLines ?? 2 }, locale)
    : groupWordsIntoLines(captions, style.wordsPerLine);
  const emphasis = emph?.enabled ? pickEmphasisWords(cards, emph.maxPerLine, locale) : NO_EMPHASIS;
  const entry = { key, cards, emphasis };
  captionCardsCache.set(captions, entry);
  return entry;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
