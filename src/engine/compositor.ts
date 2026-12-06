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
import { formatCensoredText, groupWordsIntoLines } from './harfiyenEngine';
import { applyCubeLutToContext } from './cubeLutEngine';
import { evaluateCropFocalAtTime } from './faceTrackingEngine';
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

  return `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)}) sepia(${sepia.toFixed(3)}) hue-rotate(${hueRotate.toFixed(1)}deg) grayscale(${grayscale})`;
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

export interface CompositorInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  currentTime: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  assets: Map<string, MediaAsset>;
  mediaElements: Map<string, HTMLVideoElement | HTMLImageElement>;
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
  splitCompare?: boolean;
  splitCompareX?: number; // 0..1
}

interface MediaDrawRect {
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
  effZoom: number;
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

  for (const clip of visibleClips) {
    const localTime = currentTime - clip.startTime;
    const remaining = clip.duration - localTime;
    const transDur = Math.max(0.15, Math.min(clip.duration * 0.48, clip.transitionDuration ?? 0.55));
    const curve: FadeCurve = clip.fadeCurve ?? 'ease_in_out';

    let alpha = clip.transform.opacity;
    let slideOffsetX = 0;
    let wipeProgressX = 1;
    let wipeProgressY = 1;
    let irisRadiusRatio = -1;
    let dipBlackOverlay = 0;
    let dipWhiteOverlay = 0;
    let transScale = 1;
    let transBlurPx = 0;
    let glitchIntensity = 0;

    if (clip.fadeIn > 0 && localTime < clip.fadeIn) {
      alpha *= computeFadeCurve(localTime / clip.fadeIn, curve);
    }
    if (clip.fadeOut > 0 && remaining < clip.fadeOut) {
      alpha *= computeFadeCurve(remaining / clip.fadeOut, curve);
    }

    // Advanced Editroom Transition-IN Engine (14 types)
    if (clip.transitionIn !== 'none' && localTime < transDur) {
      const p = computeFadeCurve(localTime / transDur, curve);
      const inv = 1 - p;
      switch (clip.transitionIn) {
        case 'cross_dissolve':
          alpha *= p;
          break;
        case 'dip_black':
          dipBlackOverlay = Math.max(dipBlackOverlay, inv);
          break;
        case 'dip_white':
          dipWhiteOverlay = Math.max(dipWhiteOverlay, inv);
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
    }

    // Advanced Editroom Transition-OUT Engine (14 types)
    if (clip.transitionOut !== 'none' && remaining < transDur) {
      const p = computeFadeCurve(remaining / transDur, curve);
      const inv = 1 - p;
      switch (clip.transitionOut) {
        case 'cross_dissolve':
          alpha *= p;
          break;
        case 'dip_black':
          dipBlackOverlay = Math.max(dipBlackOverlay, inv);
          break;
        case 'dip_white':
          dipWhiteOverlay = Math.max(dipWhiteOverlay, inv);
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
    if (irisRadiusRatio >= 0 && irisRadiusRatio < 1) {
      const maxR = Math.hypot(width, height) * 0.55;
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, Math.max(2, maxR * irisRadiusRatio), 0, Math.PI * 2);
      ctx.clip();
    }

    // Pixel-Perfect MediaPipe Face/Speaker Camera Track + Interactive Crop Focal Pan/Zoom
    const evaluatedCrop = evaluateCropFocalAtTime(cropFrame, currentTime);
    const isMediaClip = clip.type === 'video' || clip.type === 'image';
    const effFocalX = isMediaClip ? evaluatedCrop.focalX : 0;
    const effFocalY = isMediaClip ? evaluatedCrop.focalY : 0;
    const effZoom = isMediaClip ? evaluatedCrop.zoom : 1;

    const clipAsset = isMediaClip ? assets.get(clip.assetId) : undefined;
    const clipMediaEl = clipAsset ? mediaElements.get(clipAsset.id) : undefined;
    const useOverflowPan = Boolean(
      isMediaClip && clipAsset && clipMediaEl && cropFrame.fitMode === 'fill'
    );

    const glitchJitterX =
      glitchIntensity > 0.05 ? Math.sin(currentTime * 190) * glitchIntensity * 28 : 0;

    const panX = useOverflowPan ? 0 : effFocalX * width * 0.35;
    const panY = useOverflowPan ? 0 : effFocalY * height * 0.35;

    ctx.translate(
      width / 2 + clip.transform.x + slideOffsetX + glitchJitterX + panX,
      height / 2 + clip.transform.y + panY
    );
    ctx.rotate((clip.transform.rotation * Math.PI) / 180);
    ctx.scale(
      clip.transform.scale * effZoom * transScale,
      clip.transform.scale * effZoom * transScale
    );
    ctx.translate(-width / 2, -height / 2);

    const baseFilter = applyColorGrade ? buildCssFilterFromColor(clip.color) : 'none';
    const blurPart = transBlurPx > 0.3 ? ` blur(${transBlurPx.toFixed(1)}px)` : '';
    const glitchPart =
      glitchIntensity > 0.05
        ? ` hue-rotate(${Math.round(Math.sin(currentTime * 140) * glitchIntensity * 75)}deg) contrast(${(1 + glitchIntensity * 0.45).toFixed(2)})`
        : '';
    ctx.filter =
      baseFilter === 'none'
        ? (blurPart + glitchPart).trim() || 'none'
        : `${baseFilter}${blurPart}${glitchPart}`;

    if (applyColorGrade && clip.color.lut === 'custom' && clip.color.customLutId && customLuts) {
      activeCustomLut = customLuts.get(clip.color.customLutId);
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
    } else if (clip.type === 'text' && clip.textConfig) {
      const cfg = clip.textConfig;
      const scaledSize = Math.round((cfg.fontSize / 1080) * height * 1.3);
      ctx.filter = blurPart.trim() || 'none';
      ctx.font = `${cfg.fontWeight} ${scaledSize}px "${cfg.fontFamily}", "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = cfg.align;
      ctx.textBaseline = 'middle';
      const tx = cfg.align === 'left' ? width * 0.1 : cfg.align === 'right' ? width * 0.9 : width / 2;
      const ty = height * 0.5;
      const textW = ctx.measureText(cfg.content).width;

      if (cfg.bgColor && cfg.bgColor !== 'transparent') {
        const bx = cfg.align === 'left' ? tx - 20 : cfg.align === 'right' ? tx - textW - 20 : tx - textW / 2 - 20;
        ctx.fillStyle = cfg.bgColor;
        roundRect(ctx, bx, ty - scaledSize * 0.72, textW + 40, scaledSize * 1.44, 10);
        ctx.fill();
      }
      ctx.fillStyle = cfg.color;
      ctx.fillText(cfg.content, tx, ty);
      if (cfg.subtext) {
        ctx.font = `500 ${Math.round(scaledSize * 0.42)}px "${cfg.fontFamily}", sans-serif`;
        ctx.fillStyle = 'rgba(244,244,245,0.78)';
        ctx.fillText(cfg.subtext, tx, ty + scaledSize * 0.9);
      }
    } else if (clipAsset && clipMediaEl) {
      const mediaW =
        clipMediaEl instanceof HTMLVideoElement
          ? clipMediaEl.videoWidth || width
          : clipMediaEl.naturalWidth || width;
      const mediaH =
        clipMediaEl instanceof HTMLVideoElement
          ? clipMediaEl.videoHeight || height
          : clipMediaEl.naturalHeight || height;

      const scaleFactor =
        cropFrame.fitMode === 'fill'
          ? Math.max(width / mediaW, height / mediaH)
          : Math.min(width / mediaW, height / mediaH);

      const drawW = mediaW * scaleFactor;
      const drawH = mediaH * scaleFactor;
      // Overflow limits ensure ZERO black edges even when zoomed & panned in 9:16
      const maxPanX = useOverflowPan ? Math.max(0, (drawW * effZoom - width) / (2 * effZoom)) : 0;
      const maxPanY = useOverflowPan ? Math.max(0, (drawH * effZoom - height) / (2 * effZoom)) : 0;

      // Exact pixel-centered face pan when MediaPipe tracking is active; otherwise manual focalX/Y
      let mediaPanX = 0;
      let mediaPanY = 0;
      if (useOverflowPan) {
        if (evaluatedCrop.targetNormX != null) {
          const desiredPanX = (0.5 - evaluatedCrop.targetNormX) * drawW;
          mediaPanX = Math.max(-maxPanX, Math.min(maxPanX, desiredPanX));
        } else {
          mediaPanX = Math.max(-maxPanX, Math.min(maxPanX, effFocalX * maxPanX));
        }
        if (evaluatedCrop.targetNormY != null) {
          const desiredPanY = (0.4 - evaluatedCrop.targetNormY) * drawH;
          mediaPanY = Math.max(-maxPanY, Math.min(maxPanY, desiredPanY));
        } else {
          mediaPanY = Math.max(-maxPanY, Math.min(maxPanY, effFocalY * maxPanY));
        }
      }

      const drawX = (width - drawW) / 2 + mediaPanX;
      const drawY = (height - drawH) / 2 + mediaPanY;

      if (clip.trackId === 'V1') {
        primaryMediaRect = { drawX, drawY, drawW, drawH, effZoom };
      }

      try {
        ctx.drawImage(clipMediaEl, drawX, drawY, drawW, drawH);

        // Digital Glitch RGB Slice Overlay when glitch_cut transition is active
        if (glitchIntensity > 0.08) {
          ctx.save();
          ctx.globalAlpha = glitchIntensity * 0.5;
          ctx.globalCompositeOperation = 'screen';
          const sliceH = Math.max(12, Math.round(height * 0.09));
          for (let s = 0; s < 4; s++) {
            const sy = ((Math.floor(currentTime * 60) * 97 + s * 131) % Math.max(1, height - sliceH));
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

    ctx.filter = 'none';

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

    ctx.restore();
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
  const activeOriginalWords = captions.filter((w) => !w.cut);
  const activeTranslatedWords = translatedCaptions.filter((w) => !w.cut);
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

  if (captionsGloballyVisible && captionStyle.sceneMode === 'kinetic') {
    const kineticWords =
      displayMode === 'translation' && transVisible ? activeTranslatedWords : activeOriginalWords;
    if (kineticWords.length > 0) {
      renderKineticTypography(
        ctx,
        width,
        height,
        currentTime,
        kineticWords,
        captionStyle,
        speakers,
        input.audioEnergy ?? 0.35
      );
    }
  } else if (captionsGloballyVisible) {
    if (displayMode === 'translation' && transVisible) {
      renderHarfiyenCaptions(
        ctx,
        width,
        height,
        currentTime,
        activeTranslatedWords,
        captionStyle,
        speakers
      );
    } else if (displayMode === 'original' && origVisible) {
      renderHarfiyenCaptions(
        ctx,
        width,
        height,
        currentTime,
        activeOriginalWords,
        captionStyle,
        speakers
      );
    } else {
      // Dual mode (Harfiyen + Editroom simultaneous display!)
      if (origVisible) {
        renderHarfiyenCaptions(
          ctx,
          width,
          height,
          currentTime,
          activeOriginalWords,
          captionStyle,
          speakers
        );
      }
      if (transVisible) {
        renderTranslatedSubtitleLine(
          ctx,
          width,
          height,
          currentTime,
          activeTranslatedWords,
          captionStyle,
          origVisible
        );
      }
    }
  }

  // Preview-only Pixel-Accurate Face & Active Speaker Tracking Overlay (never baked into exports)
  const directorOn = Boolean(input.directorOverlay?.enabled);
  const showFaces =
    (input.showFaceTrackingOverlay && input.cropFrame.trackingMode !== 'off') ||
    (directorOn && input.cropFrame.focalTrack.length > 0);
  const evaluatedTracking = showFaces ? evaluateCropFocalAtTime(input.cropFrame, currentTime) : null;
  if (evaluatedTracking?.activeKeyframe && evaluatedTracking.activeKeyframe.faces.length > 0) {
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

function measureWithLetterSpacing(ctx: CanvasRenderingContext2D, text: string, spacingPx: number): number {
  if (spacingPx === 0 || text.length <= 1) return ctx.measureText(text).width;
  return ctx.measureText(text).width + spacingPx * (text.length - 1);
}

function drawTextWithLetterSpacing(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  spacingPx: number,
  stroke: boolean
) {
  if (spacingPx === 0 || text.length <= 1) {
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

function renderTranslatedSubtitleLine(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTime: number,
  translatedCaptions: CaptionWord[],
  style: CaptionStyle,
  hasOriginalAbove: boolean
) {
  const lines = groupWordsIntoLines(translatedCaptions, Math.max(4, style.wordsPerLine + 2));
  const activeLine = lines.find((line) => {
    const start = line[0].startTime - 0.08;
    const end = line[line.length - 1].endTime + 0.18;
    return currentTime >= start && currentTime <= end;
  });
  if (!activeLine || activeLine.length === 0) return;

  const text = activeLine.map((w) => w.text).join(' ').trim();
  if (!text) return;

  const origFontPx = Math.round((style.fontSize / 1080) * Math.min(width, height) * 1.25);
  const subFontPx = Math.max(16, Math.round(origFontPx * 0.66));
  const centerY = hasOriginalAbove
    ? Math.min(height - subFontPx * 1.4, (style.positionY / 100) * height + origFontPx * 1.05)
    : (style.positionY / 100) * height;

  ctx.save();
  ctx.font = `600 ${subFontPx}px "${style.fontFamily}", "Plus Jakarta Sans", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const tw = Math.min(width * 0.88, ctx.measureText(text).width);
  const padX = subFontPx * 0.45;
  const padY = subFontPx * 0.28;
  ctx.fillStyle = 'rgba(9, 9, 11, 0.78)';
  roundRect(ctx, width / 2 - tw / 2 - padX, centerY - subFontPx / 2 - padY, tw + padX * 2, subFontPx + padY * 2, 8);
  ctx.fill();

  ctx.fillStyle = style.translationColor || '#93C5FD';
  ctx.fillText(text, width / 2, centerY, width * 0.86);
  ctx.restore();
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
  audioEnergy: number
) {
  const pal = KINETIC_PALETTES[style.kineticPalette ?? 'night_gold'] ?? KINETIC_PALETTES.night_gold;
  const kStyle = style.kineticStyle ?? 'poster';

  // If video is behind kinetic typography, apply a subtle contrast scrim; otherwise fill palette bg
  ctx.save();
  if (style.bgMode === 'video' || style.bgMode === 'video_blur') {
    ctx.fillStyle = `${pal.bg}CC`;
  } else {
    ctx.fillStyle = `${pal.bg}75`;
  }
  ctx.fillRect(0, 0, width, height);

  const lines = groupWordsIntoLines(words, Math.max(2, Math.min(5, style.wordsPerLine)));
  const activeLine = lines.find((line) => {
    const start = line[0].startTime - 0.08;
    const end = line[line.length - 1].endTime + 0.25;
    return currentTime >= start && currentTime <= end;
  });
  if (!activeLine || activeLine.length === 0) {
    ctx.restore();
    return;
  }

  // Speaker badge in top-left for kinetic typography
  if (style.showSpeakerNames && speakers.length > 1) {
    const spkId = activeLine[0].speakerId;
    const spk = speakers.find((s) => s.id === spkId);
    if (spk) {
      const pad = Math.round(Math.min(width, height) * 0.045);
      ctx.font = `700 ${Math.round(Math.min(width, height) * 0.026)}px "${style.fontFamily}", sans-serif`;
      const tw = ctx.measureText(spk.name).width;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      roundRect(ctx, pad, pad, tw + 34, 34, 8);
      ctx.fill();
      ctx.fillStyle = spk.color;
      ctx.beginPath();
      ctx.arc(pad + 14, pad + 17, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pal.text;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(spk.name, pad + 26, pad + 17);
    }
  }

  const activeWord =
    activeLine.find((w) => currentTime >= w.startTime && currentTime <= w.endTime + 0.05) ??
    activeLine[activeLine.length - 1];
  const basePx = Math.round(Math.min(width, height) * 0.105);
  const formatWord = (w: CaptionWord) => {
    const txt = w.censored ? formatCensoredText(w.text, 'stars') : w.text;
    return style.textTransform === 'lowercase'
      ? txt.toLocaleLowerCase('tr-TR')
      : txt.toLocaleUpperCase('tr-TR');
  };

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  if (kStyle === 'pulse') {
    const wordText = formatWord(activeWord);
    const elapsed = Math.max(0, currentTime - activeWord.startTime);
    const sc = 1 + 0.25 * Math.exp(-elapsed * 8) + audioEnergy * 0.14;
    ctx.translate(width / 2, height / 2);
    ctx.scale(sc, sc);
    ctx.font = `900 ${Math.round(basePx * 1.35)}px "${style.fontFamily}", sans-serif`;
    ctx.fillStyle = pal.accent;
    ctx.fillText(wordText, 0, 0, width * 0.85);
  } else if (kStyle === 'tunnel') {
    const wordText = formatWord(activeWord);
    const dur = Math.max(0.12, activeWord.endTime - activeWord.startTime);
    const p = Math.max(0, Math.min(1, (currentTime - activeWord.startTime) / dur));
    const zScale = 0.4 + p * 0.95;
    ctx.globalAlpha = p < 0.15 ? p / 0.15 : p > 0.85 ? (1 - p) / 0.15 : 1;
    ctx.translate(width / 2, height / 2);
    ctx.scale(zScale, zScale);
    ctx.font = `900 ${Math.round(basePx * 1.4)}px "${style.fontFamily}", sans-serif`;
    ctx.fillStyle = pal.text;
    ctx.fillText(wordText, 0, 0, width * 0.88);
  } else if (kStyle === 'board') {
    const lineH = basePx * 1.1;
    const startY = height / 2 - ((activeLine.length - 1) * lineH) / 2;
    activeLine.forEach((w, idx) => {
      const y = startY + idx * lineH;
      const isSpoken = currentTime >= w.startTime;
      const isNow = w.id === activeWord.id;
      const txt = formatWord(w);
      const flipP = Math.max(0, Math.min(1, (currentTime - w.startTime) / 0.16));
      ctx.save();
      ctx.translate(width / 2, y);
      ctx.scale(1, isSpoken ? 0.15 + 0.85 * flipP : 0.15);
      ctx.fillStyle = isNow ? pal.accent : 'rgba(255,255,255,0.08)';
      const boxW = Math.min(width * 0.82, Math.max(width * 0.4, txt.length * basePx * 0.62));
      roundRect(ctx, -boxW / 2, -lineH * 0.42, boxW, lineH * 0.84, 10);
      ctx.fill();
      ctx.font = `800 ${Math.round(basePx * 0.72)}px "JetBrains Mono", "${style.fontFamily}", monospace`;
      ctx.fillStyle = isNow ? pal.bg : isSpoken ? pal.text : pal.muted;
      ctx.fillText(txt, 0, 2, boxW - 24);
      ctx.restore();
    });
  } else if (kStyle === 'mask') {
    const text = activeLine.map(formatWord).join(' ');
    const elapsed = Math.max(0, currentTime - activeLine[0].startTime);
    const reveal = Math.max(0, Math.min(1, elapsed / 0.28));
    const y = height * 0.5;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y - basePx, width, basePx * 1.4);
    ctx.clip();
    ctx.font = `900 ${basePx}px "${style.fontFamily}", sans-serif`;
    ctx.fillStyle = pal.text;
    ctx.fillText(text, width / 2, y + (1 - reveal) * basePx * 1.1, width * 0.88);
    ctx.restore();
    // Progress underline
    const lineDur = Math.max(0.2, activeLine[activeLine.length - 1].endTime - activeLine[0].startTime);
    const prog = Math.max(0, Math.min(1, (currentTime - activeLine[0].startTime) / lineDur));
    ctx.fillStyle = pal.accent;
    ctx.fillRect(width * 0.12, y + basePx * 0.52, width * 0.76 * prog, 6);
  } else {
    // poster: stacked varying-scale editorial poster block
    const lineH = basePx * 1.05;
    const startY = height / 2 - ((activeLine.length - 1) * lineH) / 2;
    activeLine.forEach((w, idx) => {
      const isNow = w.id === activeWord.id;
      const isPast = currentTime > w.endTime;
      const sz = isNow ? Math.round(basePx * 1.18) : Math.round(basePx * 0.86);
      ctx.font = `900 ${sz}px "${style.fontFamily}", sans-serif`;
      ctx.fillStyle = isNow ? pal.accent : isPast ? pal.text : pal.muted;
      ctx.fillText(formatWord(w), width / 2, startY + idx * lineH, width * 0.88);
    });
  }

  ctx.restore();
}

function renderHarfiyenCaptions(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTime: number,
  captions: CaptionWord[],
  style: CaptionStyle,
  speakers: SpeakerProfile[] = []
) {
  const lines = groupWordsIntoLines(captions, style.wordsPerLine);
  const activeLine = lines.find((line) => {
    const start = line[0].startTime - 0.08;
    const end = line[line.length - 1].endTime + 0.18;
    return currentTime >= start && currentTime <= end;
  });

  if (!activeLine || activeLine.length === 0) return;

  // Optional Harfiyen Speaker Name tag above caption line (only when >1 speaker exists)
  if (style.showSpeakerNames && speakers.length > 1) {
    const spkId = activeLine[0].speakerId;
    const spk = speakers.find((s) => s.id === spkId);
    if (spk) {
      const origFontPx = Math.round((style.fontSize / 1080) * Math.min(width, height) * 1.25);
      const tagPx = Math.max(13, Math.round(origFontPx * 0.42));
      const tagY = Math.max(24, (style.positionY / 100) * height - origFontPx * 0.92);
      ctx.save();
      ctx.font = `700 ${tagPx}px "${style.fontFamily}", "Plus Jakarta Sans", sans-serif`;
      const tw = ctx.measureText(spk.name).width;
      const boxW = tw + tagPx * 1.8;
      const boxH = tagPx * 1.65;
      const bx = width / 2 - boxW / 2;
      ctx.fillStyle = hexToRgba(style.bgHex || '#09090B', Math.max(0.65, style.bgOpacity));
      roundRect(ctx, bx, tagY - boxH / 2, boxW, boxH, 6);
      ctx.fill();
      ctx.fillStyle = spk.color;
      ctx.beginPath();
      ctx.arc(bx + tagPx * 0.65, tagY, Math.max(3.5, tagPx * 0.22), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = style.textColor;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(spk.name, bx + tagPx * 1.15, tagY);
      ctx.restore();
    }
  }

  const fontSizePx = Math.round((style.fontSize / 1080) * Math.min(width, height) * 1.25);
  const fontStyle = style.italic ? 'italic' : 'normal';
  const letterSp = style.letterSpacing * (fontSizePx / 54);

  ctx.save();
  ctx.font = `${fontStyle} ${style.fontWeight} ${fontSizePx}px "${style.fontFamily}", "Plus Jakarta Sans", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const visibleWords =
    style.animation === 'typewriter'
      ? activeLine.filter((w) => currentTime >= w.startTime)
      : activeLine;

  if (visibleWords.length === 0) {
    ctx.restore();
    return;
  }

  const spacingPx = Math.max(8, fontSizePx * 0.28);
  const renderedItems = visibleWords
    .map((w) => {
      let displayText = w.censored ? formatCensoredText(w.text, style.censorMode) : w.text;
      if (style.textTransform === 'uppercase') {
        displayText = displayText.toLocaleUpperCase('tr-TR');
      } else if (style.textTransform === 'lowercase') {
        displayText = displayText.toLocaleLowerCase('tr-TR');
      }
      return { word: w, displayText };
    })
    .filter((item) => item.displayText.length > 0);

  if (renderedItems.length === 0) {
    ctx.restore();
    return;
  }

  const widths = renderedItems.map((item) =>
    measureWithLetterSpacing(ctx, item.displayText, letterSp)
  );
  const totalWidth =
    widths.reduce((acc, cw) => acc + cw, 0) + spacingPx * Math.max(0, renderedItems.length - 1);

  const centerY = (style.positionY / 100) * height;
  const marginX = width * 0.08;
  let cursorX =
    style.textAlign === 'left'
      ? marginX
      : style.textAlign === 'right'
        ? Math.max(marginX, width - marginX - totalWidth)
        : (width - totalWidth) / 2;

  if (style.animation === 'fade') {
    const lineStart = activeLine[0].startTime;
    const elapsed = Math.max(0, currentTime - lineStart);
    ctx.globalAlpha = Math.max(0.15, Math.min(1, elapsed / 0.22));
  }

  if (style.bgEnabled && style.bgOpacity > 0.01) {
    const padX = fontSizePx * 0.42;
    const padY = fontSizePx * 0.28;
    ctx.fillStyle = hexToRgba(style.bgHex || '#09090B', style.bgOpacity);
    roundRect(
      ctx,
      cursorX - padX,
      centerY - fontSizePx / 2 - padY,
      totalWidth + padX * 2,
      fontSizePx + padY * 2,
      Math.max(0, Math.min(28, style.bgRadius ?? 10))
    );
    ctx.fill();
  }

  for (let i = 0; i < renderedItems.length; i++) {
    const { word, displayText } = renderedItems[i];
    const wordW = widths[i];
    const isActive = currentTime >= word.startTime && currentTime <= word.endTime + 0.04;

    ctx.save();

    if (isActive && style.animation === 'box') {
      ctx.fillStyle = style.activeColor;
      roundRect(
        ctx,
        cursorX - 8,
        centerY - fontSizePx * 0.56,
        wordW + 16,
        fontSizePx * 1.12,
        Math.max(4, Math.min(16, style.bgRadius ?? 6))
      );
      ctx.fill();
    }

    if (isActive && (style.animation === 'karaoke' || style.animation === 'pop')) {
      const midX = cursorX + wordW / 2;
      const wordElapsed = Math.max(0, currentTime - word.startTime);
      const scaleFactor =
        style.animation === 'pop'
          ? 1 + 0.18 * Math.exp(-wordElapsed * 10) + 0.06
          : 1.08;
      const liftY = style.animation === 'pop' ? -fontSizePx * 0.08 * Math.exp(-wordElapsed * 10) : 0;
      ctx.translate(midX, centerY + liftY);
      ctx.scale(scaleFactor, scaleFactor);
      ctx.translate(-midX, -centerY);
    }

    if (word.censored && style.censorMode === 'blur') {
      ctx.filter = 'blur(9px)';
    }

    if (style.shadowEnabled && style.shadowBlur > 0 && !(isActive && style.animation === 'box')) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = style.shadowBlur * (fontSizePx / 54);
      ctx.shadowOffsetY = Math.max(1, fontSizePx * 0.04);
    }

    const fillColor =
      isActive && style.animation === 'box'
        ? '#09090B'
        : isActive
          ? style.activeColor
          : style.textColor;

    const useStroke = style.strokeWidth > 0 && !(isActive && style.animation === 'box');
    if (useStroke) {
      ctx.lineWidth = style.strokeWidth * 1.4;
      ctx.strokeStyle = style.strokeColor;
      ctx.lineJoin = 'round';
    }

    ctx.fillStyle = fillColor;
    drawTextWithLetterSpacing(ctx, displayText, cursorX, centerY, letterSp, useStroke);
    ctx.filter = 'none';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    if (word.censored && style.censorMode === 'bar') {
      ctx.fillStyle = '#09090B';
      ctx.fillRect(cursorX - 4, centerY - fontSizePx * 0.45, wordW + 8, fontSizePx * 0.9);
      ctx.strokeStyle = '#E5484D';
      ctx.lineWidth = 2;
      ctx.strokeRect(cursorX - 4, centerY - fontSizePx * 0.45, wordW + 8, fontSizePx * 0.9);
      ctx.fillStyle = '#E5484D';
      ctx.font = `700 ${Math.max(10, Math.round(fontSizePx * 0.34))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText('BIP', cursorX + wordW / 2, centerY);
      ctx.font = `${fontStyle} ${style.fontWeight} ${fontSizePx}px "${style.fontFamily}", "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'left';
    }

    if (isActive && style.animation === 'underline') {
      ctx.fillStyle = style.activeColor;
      ctx.fillRect(cursorX, centerY + fontSizePx * 0.54, wordW, 4);
    }

    ctx.restore();
    cursorX += wordW + spacingPx;
  }

  ctx.restore();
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
