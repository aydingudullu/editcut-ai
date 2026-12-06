import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import {
  AspectRatio,
  CameraSmoothingParams,
  CameraTrackKeyframe,
  CameraTrackMode,
  CameraTrackSmoothing,
  CaptionWord,
  CropFrame,
  DetectedFaceBox,
  MediaAsset,
  SMOOTHING_PRESET_PARAMS,
  TimelineClip,
} from '../types/studio';
import { computeSpeedRampTime } from './compositor';

export interface EvaluatedCropFocal {
  focalX: number;
  focalY: number;
  targetNormX: number | null;
  targetNormY: number | null;
  zoom: number;
  activeKeyframe: CameraTrackKeyframe | null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

// Smoothly interpolates tracked camera target (exact normalized 0..1 face coords + zoom) at any timeline timestamp
export function evaluateCropFocalAtTime(
  cropFrame: CropFrame,
  currentTime: number
): EvaluatedCropFocal {
  const track = cropFrame.focalTrack;
  if (cropFrame.trackingMode === 'off' || !Array.isArray(track) || track.length === 0) {
    return {
      focalX: cropFrame.focalX,
      focalY: cropFrame.focalY,
      targetNormX: null,
      targetNormY: null,
      zoom: cropFrame.zoom,
      activeKeyframe: null,
    };
  }

  if (track.length === 1 || currentTime <= track[0].time) {
    const first = track[0];
    return {
      focalX: first.focalX,
      focalY: first.focalY,
      targetNormX: typeof first.targetNormX === 'number' ? first.targetNormX : null,
      targetNormY: typeof first.targetNormY === 'number' ? first.targetNormY : null,
      zoom: Math.max(cropFrame.zoom, first.zoom),
      activeKeyframe: first,
    };
  }

  const last = track[track.length - 1];
  if (currentTime >= last.time) {
    return {
      focalX: last.focalX,
      focalY: last.focalY,
      targetNormX: typeof last.targetNormX === 'number' ? last.targetNormX : null,
      targetNormY: typeof last.targetNormY === 'number' ? last.targetNormY : null,
      zoom: Math.max(cropFrame.zoom, last.zoom),
      activeKeyframe: last,
    };
  }

  // Binary search for bracketing keyframes [lo, hi]
  let lo = 0;
  let hi = track.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track[mid].time <= currentTime) lo = mid;
    else hi = mid;
  }

  const a = track[lo];
  const b = track[hi];
  const span = Math.max(0.0001, b.time - a.time);
  const rawT = clamp((currentTime - a.time) / span, 0, 1);
  // Smoothstep easing prevents harsh robotic direction snaps
  const t = rawT * rawT * (3 - 2 * rawT);

  const hasNorm = typeof a.targetNormX === 'number' && typeof b.targetNormX === 'number';
  return {
    focalX: a.focalX + (b.focalX - a.focalX) * t,
    focalY: a.focalY + (b.focalY - a.focalY) * t,
    targetNormX: hasNorm ? a.targetNormX! + (b.targetNormX! - a.targetNormX!) * t : null,
    targetNormY:
      typeof a.targetNormY === 'number' && typeof b.targetNormY === 'number'
        ? a.targetNormY + (b.targetNormY - a.targetNormY) * t
        : null,
    zoom: Math.max(cropFrame.zoom, a.zoom + (b.zoom - a.zoom) * t),
    activeKeyframe: rawT < 0.5 ? a : b,
  };
}

interface RawFaceRect {
  x: number; // 0..1
  y: number;
  w: number;
  h: number;
  mouthX?: number; // 0..1
  mouthY?: number;
  confidence: number;
}

interface BrowserFaceDetector {
  detect: (source: CanvasImageSource) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
}

const MEDIAPIPE_WASM_ROOT = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm';
const BLAZEFACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

let cachedMediaPipeDetector: { detector: FaceDetector; delegate: 'GPU' | 'CPU' } | null = null;

async function getMediaPipeFaceDetector(
  preferGpu: boolean,
  onProgress?: (progress: number, statusLabel: string) => void
): Promise<{ detector: FaceDetector; delegate: 'GPU' | 'CPU' } | null> {
  if (cachedMediaPipeDetector) return cachedMediaPipeDetector;

  try {
    onProgress?.(0.04, 'MediaPipe BlazeFace sinirsel yüz modeli yükleniyor...');
    const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT);

    const tryCreate = async (delegate: 'GPU' | 'CPU') => {
      return await FaceDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: BLAZEFACE_MODEL_URL,
          delegate,
        },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.42,
        minSuppressionThreshold: 0.3,
      });
    };

    if (preferGpu) {
      try {
        const detector = await tryCreate('GPU');
        cachedMediaPipeDetector = { detector, delegate: 'GPU' };
        return cachedMediaPipeDetector;
      } catch {
        // Fall back to CPU/WASM delegate cleanly
      }
    }

    const detector = await tryCreate('CPU');
    cachedMediaPipeDetector = { detector, delegate: 'CPU' };
    return cachedMediaPipeDetector;
  } catch {
    return null;
  }
}

function createNativeFaceDetector(): BrowserFaceDetector | null {
  try {
    const ctor = (
      window as unknown as {
        FaceDetector?: new (opts?: Record<string, unknown>) => BrowserFaceDetector;
      }
    ).FaceDetector;
    if (typeof ctor === 'function') {
      return new ctor({ fastMode: false, maxDetectedFaces: 6 });
    }
  } catch {
    // Not supported on this browser
  }
  return null;
}

// Offline fallback skin-cluster detector (used ONLY if both MediaPipe BlazeFace & native FaceDetector are unavailable)
function detectFacesBySkinClusters(rgba: Uint8ClampedArray, w: number, h: number): RawFaceRect[] {
  const mask = new Uint8Array(w * h);
  const maxYScan = Math.floor(h * 0.84);

  for (let y = 2; y < maxYScan; y++) {
    const rowOff = y * w;
    for (let x = 2; x < w - 2; x++) {
      const idx = (rowOff + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      const Y = 0.299 * r + 0.587 * g + 0.114 * b;
      const Cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const Cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      const isYCbCrSkin = Y > 48 && Y < 240 && Cb >= 77 && Cb <= 127 && Cr >= 133 && Cr <= 173;
      const isRgbSkin = r > 75 && g > 38 && b > 20 && r > g && r > b && r - Math.min(g, b) > 14;
      if (isYCbCrSkin && isRgbSkin) {
        mask[rowOff + x] = 1;
      }
    }
  }

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  const candidates: Array<{
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    area: number;
    score: number;
  }> = [];

  for (let y = 2; y < maxYScan; y++) {
    for (let x = 2; x < w - 2; x++) {
      const startIdx = y * w + x;
      if (!mask[startIdx] || visited[startIdx]) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        area++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [cur - 1, cur + 1, cur - w, cur + w];
        for (let n = 0; n < 4; n++) {
          const ni = neighbors[n];
          if (ni >= 0 && ni < w * h && mask[ni] && !visited[ni]) {
            const nx = ni % w;
            if (Math.abs(nx - cx) <= 1) {
              visited[ni] = 1;
              queue[tail++] = ni;
            }
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const areaRatio = area / (w * h);
      const fillRatio = area / Math.max(1, bw * bh);
      const aspect = bw / Math.max(1, bh);

      if (
        areaRatio >= 0.004 &&
        areaRatio <= 0.3 &&
        fillRatio >= 0.34 &&
        aspect >= 0.48 &&
        aspect <= 1.55 &&
        bw >= 12 &&
        bh >= 14
      ) {
        const cyNorm = (minY + maxY) / (2 * h);
        const upperBias = cyNorm < 0.65 ? 1.25 : 0.7;
        candidates.push({ minX, maxX, minY, maxY, area, score: areaRatio * upperBias * fillRatio });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const merged: RawFaceRect[] = [];
  for (const c of candidates) {
    const bw = c.maxX - c.minX + 1;
    const bh = c.maxY - c.minY + 1;
    const padX = bw * 0.14;
    const padTop = bh * 0.22;
    const padBottom = bh * 0.1;

    const nx = clamp((c.minX - padX) / w, 0, 0.94);
    const ny = clamp((c.minY - padTop) / h, 0, 0.92);
    const nw = clamp((bw + padX * 2) / w, 0.05, 1 - nx);
    const nh = clamp((bh + padTop + padBottom) / h, 0.08, 1 - ny);

    const overlaps = merged.some((m) => {
      const ix = Math.max(0, Math.min(m.x + m.w, nx + nw) - Math.max(m.x, nx));
      const iy = Math.max(0, Math.min(m.y + m.h, ny + nh) - Math.max(m.y, ny));
      const minA = Math.min(m.w * m.h, nw * nh);
      return minA > 0 && (ix * iy) / minA > 0.35;
    });
    if (!overlaps) {
      merged.push({
        x: nx,
        y: ny,
        w: nw,
        h: nh,
        mouthX: nx + nw * 0.5,
        mouthY: ny + nh * 0.74,
        confidence: clamp(0.55 + Math.sqrt(c.area / (w * h)) * 1.2, 0.55, 0.88),
      });
    }
    if (merged.length >= 4) break;
  }
  return merged;
}

// Compute frame-to-frame lip/mouth luminance + vertical edge delta centered directly on MediaPipe mouth keypoint
function computeMouthRegionMotion(
  curRgba: Uint8ClampedArray,
  prevRgba: Uint8ClampedArray | null,
  w: number,
  h: number,
  box: RawFaceRect
): number {
  if (!prevRgba) return 0.25;

  const hasMouthKp = typeof box.mouthX === 'number' && typeof box.mouthY === 'number';
  const mCx = hasMouthKp ? box.mouthX! : box.x + box.w * 0.5;
  const mCy = hasMouthKp ? box.mouthY! : box.y + box.h * 0.74;
  const halfW = Math.max(0.015, box.w * 0.26);
  const halfH = Math.max(0.015, box.h * 0.16);

  const x0 = Math.max(1, Math.floor((mCx - halfW) * w));
  const x1 = Math.min(w - 2, Math.ceil((mCx + halfW) * w));
  const y0 = Math.max(1, Math.floor((mCy - halfH) * h));
  const y1 = Math.min(h - 2, Math.ceil((mCy + halfH) * h));

  // Subtract upper-forehead camera-pan luminance delta so camera shake doesn't look like speaking!
  const fhX0 = Math.max(1, Math.floor((box.x + box.w * 0.25) * w));
  const fhX1 = Math.min(w - 2, Math.ceil((box.x + box.w * 0.75) * w));
  const fhY0 = Math.max(1, Math.floor((box.y + box.h * 0.12) * h));
  const fhY1 = Math.min(h - 2, Math.ceil((box.y + box.h * 0.3) * h));

  let foreheadDiff = 0;
  let fhCount = 0;
  for (let y = fhY0; y <= fhY1; y++) {
    const row = y * w;
    for (let x = fhX0; x <= fhX1; x++) {
      const idx = (row + x) * 4;
      const lC = 0.299 * curRgba[idx] + 0.587 * curRgba[idx + 1] + 0.114 * curRgba[idx + 2];
      const lP = 0.299 * prevRgba[idx] + 0.587 * prevRgba[idx + 1] + 0.114 * prevRgba[idx + 2];
      foreheadDiff += Math.abs(lC - lP);
      fhCount++;
    }
  }
  const headMotionBaseline = fhCount > 0 ? foreheadDiff / fhCount : 0;

  let mouthDiff = 0;
  let count = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const idx = (row + x) * 4;
      const lCur = 0.299 * curRgba[idx] + 0.587 * curRgba[idx + 1] + 0.114 * curRgba[idx + 2];
      const lPrev = 0.299 * prevRgba[idx] + 0.587 * prevRgba[idx + 1] + 0.114 * prevRgba[idx + 2];
      mouthDiff += Math.abs(lCur - lPrev);
      count++;
    }
  }
  if (count === 0) return 0;

  const avgMouth = mouthDiff / count;
  const isolatedLipMotion = Math.max(0, avgMouth - headMotionBaseline * 0.45);
  return clamp(isolatedLipMotion / 15, 0, 1);
}

function isSpeechActiveAtTime(tSec: number, captions: CaptionWord[]): boolean {
  if (captions.length === 0) return true;
  return captions.some((w) => tSec >= w.startTime - 0.12 && tSec <= w.endTime + 0.18);
}

export function resolveCameraSmoothingParams(
  smoothing: CameraTrackSmoothing,
  overrides?: Partial<CameraSmoothingParams>
): CameraSmoothingParams {
  const base = SMOOTHING_PRESET_PARAMS[smoothing] ?? SMOOTHING_PRESET_PARAMS.balanced;
  return {
    alpha: clamp(overrides?.alpha ?? base.alpha, 0.05, 0.92),
    deadzone: clamp(overrides?.deadzone ?? base.deadzone, 0.001, 0.1),
    maxPanSpeed: clamp(overrides?.maxPanSpeed ?? base.maxPanSpeed, 0.12, 2.0),
    speakerHoldSec: clamp(overrides?.speakerHoldSec ?? base.speakerHoldSec, 0.2, 3.0),
    verticalHeadroom: clamp(overrides?.verticalHeadroom ?? base.verticalHeadroom, 0.22, 0.5),
  };
}

// Scene-cut-aware velocity-clamped forward-backward smoother (gimbal-like 9:16 pan with zero phase lag!)
export function resmoothFocalTrack(
  raw: CameraTrackKeyframe[],
  smoothing: CameraTrackSmoothing,
  overrides?: Partial<CameraSmoothingParams>,
  aspectRatio: AspectRatio = '9:16'
): CameraTrackKeyframe[] {
  if (raw.length === 0) return [];
  const cfg = resolveCameraSmoothingParams(smoothing, overrides);
  const headroomY = aspectRatio === '9:16' || aspectRatio === '4:5' ? cfg.verticalHeadroom : 0.42;

  if (raw.length <= 2) {
    return raw.map((kf) => {
      const nx = Number(clamp(kf.targetNormX ?? 0.5, 0.06, 0.94).toFixed(4));
      const ny = Number(clamp(kf.targetNormY ?? headroomY, 0.1, 0.86).toFixed(4));
      return {
        ...kf,
        targetNormX: nx,
        targetNormY: ny,
        focalX: Number(clamp((0.5 - nx) * 2.0, -1, 1).toFixed(3)),
        focalY: Number(clamp((headroomY - ny) * 2.0, -1, 1).toFixed(3)),
      };
    });
  }

  // Split into continuous segments at hard scene cuts so the camera snaps cleanly instead of gliding over edits
  const segments: Array<{ start: number; end: number }> = [];
  let segStart = 0;
  for (let i = 1; i < raw.length; i++) {
    if (raw[i].isSceneCut) {
      segments.push({ start: segStart, end: i - 1 });
      segStart = i;
    }
  }
  segments.push({ start: segStart, end: raw.length - 1 });

  const outX = new Array<number>(raw.length);
  const outY = new Array<number>(raw.length);
  const outZ = new Array<number>(raw.length);

  for (const seg of segments) {
    const len = seg.end - seg.start + 1;
    const fwdX = new Array<number>(len);
    const fwdY = new Array<number>(len);
    const fwdZ = new Array<number>(len);

    fwdX[0] = raw[seg.start].targetNormX ?? 0.5;
    fwdY[0] = raw[seg.start].targetNormY ?? headroomY;
    fwdZ[0] = raw[seg.start].zoom;

    for (let k = 1; k < len; k++) {
      const idx = seg.start + k;
      const dt = Math.max(0.05, raw[idx].time - raw[idx - 1].time);
      const maxStep = cfg.maxPanSpeed * dt;

      const tx = raw[idx].targetNormX ?? fwdX[k - 1];
      const ty = raw[idx].targetNormY ?? fwdY[k - 1];
      const dx = tx - fwdX[k - 1];
      const dy = ty - fwdY[k - 1];

      const stepX = Math.abs(dx) < cfg.deadzone ? 0 : clamp(dx * cfg.alpha, -maxStep, maxStep);
      const stepY = Math.abs(dy) < cfg.deadzone ? 0 : clamp(dy * cfg.alpha, -maxStep * 0.75, maxStep * 0.75);

      fwdX[k] = fwdX[k - 1] + stepX;
      fwdY[k] = fwdY[k - 1] + stepY;
      fwdZ[k] = fwdZ[k - 1] + (raw[idx].zoom - fwdZ[k - 1]) * Math.min(0.45, cfg.alpha);
    }

    // Backward pass removes phase lag while honoring deadzone & gentle velocity
    const bwdX = [...fwdX];
    const bwdY = [...fwdY];
    const bwdZ = [...fwdZ];
    const backAlpha = Math.min(0.65, cfg.alpha * 1.1);

    for (let k = len - 2; k >= 0; k--) {
      bwdX[k] = bwdX[k + 1] + (fwdX[k] - bwdX[k + 1]) * backAlpha;
      bwdY[k] = bwdY[k + 1] + (fwdY[k] - bwdY[k + 1]) * backAlpha;
      bwdZ[k] = bwdZ[k + 1] + (fwdZ[k] - bwdZ[k + 1]) * backAlpha;
    }

    for (let k = 0; k < len; k++) {
      outX[seg.start + k] = bwdX[k];
      outY[seg.start + k] = bwdY[k];
      outZ[seg.start + k] = bwdZ[k];
    }
  }

  return raw.map((kf, idx) => {
    const nx = Number(clamp(outX[idx], 0.06, 0.94).toFixed(4));
    const ny = Number(clamp(outY[idx], 0.1, 0.86).toFixed(4));
    return {
      ...kf,
      targetNormX: nx,
      targetNormY: ny,
      focalX: Number(clamp((0.5 - nx) * 2.0, -1, 1).toFixed(3)),
      focalY: Number(clamp((headroomY - ny) * 2.0, -1, 1).toFixed(3)),
      zoom: Number(clamp(outZ[idx], 1.0, 1.85).toFixed(3)),
    };
  });
}

// Fast visual cut detector between consecutive downsampled frames (stops camera gliding over hard cuts)
function computeFrameCutDelta(
  curRgba: Uint8ClampedArray,
  prevRgba: Uint8ClampedArray | null,
  w: number,
  h: number
): number {
  if (!prevRgba) return 0;
  let diff = 0;
  let count = 0;
  const stepX = Math.max(4, Math.floor(w / 24));
  const stepY = Math.max(4, Math.floor(h / 16));
  for (let y = 0; y < h; y += stepY) {
    const row = y * w;
    for (let x = 0; x < w; x += stepX) {
      const i = (row + x) * 4;
      diff +=
        Math.abs(curRgba[i] - prevRgba[i]) +
        Math.abs(curRgba[i + 1] - prevRgba[i + 1]) +
        Math.abs(curRgba[i + 2] - prevRgba[i + 2]);
      count++;
    }
  }
  return count > 0 ? diff / (count * 3 * 255) : 0;
}

function getWaveformEnergyAtTime(asset: MediaAsset, localSec: number, durationSec: number): number {
  if (!asset.waveform || asset.waveform.length === 0) return 0.5;
  const idx = clamp(
    Math.floor((localSec / Math.max(0.05, durationSec)) * asset.waveform.length),
    0,
    asset.waveform.length - 1
  );
  return clamp(asset.waveform[idx], 0, 1);
}

export interface FaceTrackingScanParams {
  clips: TimelineClip[];
  assets: Map<string, MediaAsset>;
  mediaElements: Map<string, HTMLVideoElement | HTMLImageElement>;
  captions: CaptionWord[];
  trackingMode: Exclude<CameraTrackMode, 'off'>;
  smoothing: CameraTrackSmoothing;
  smoothingParams?: Partial<CameraSmoothingParams>;
  aspectRatio?: AspectRatio;
  preferGpu?: boolean;
  onProgress?: (progress: number, statusLabel: string) => void;
}

export interface FaceTrackingScanResult {
  keyframes: CameraTrackKeyframe[];
  rawKeyframes: CameraTrackKeyframe[];
  detectedFaceFrames: number;
  totalSampledFrames: number;
  maxSimultaneousFaces: number;
  engineLabel: string;
}

export async function scanVideoForFaceAndSpeakerTracking(
  params: FaceTrackingScanParams
): Promise<FaceTrackingScanResult> {
  const {
    clips,
    assets,
    mediaElements,
    captions,
    trackingMode,
    smoothing,
    smoothingParams,
    aspectRatio = '9:16',
    preferGpu = true,
    onProgress,
  } = params;

  const resolvedSmooth = resolveCameraSmoothingParams(smoothing, smoothingParams);
  const isVerticalFormat = aspectRatio === '9:16' || aspectRatio === '4:5';
  const headroomY = isVerticalFormat ? resolvedSmooth.verticalHeadroom : 0.42;

  const v1Clips = clips
    .filter((c) => c.trackId === 'V1' && (c.type === 'video' || c.type === 'image'))
    .sort((a, b) => a.startTime - b.startTime);

  if (v1Clips.length === 0) {
    throw new Error('Yüz takibi için V1 kanalında en az bir video veya görsel klip olmalıdır.');
  }

  const totalDur = Math.max(
    0.5,
    v1Clips.reduce((acc, c) => Math.max(acc, c.startTime + c.duration), 0)
  );

  // Sample densely (~0.25s–0.6s, up to 110 frames) for smooth neural camera tracking
  const stepSec = Math.max(0.24, Math.min(0.65, totalDur / 100));
  const sampleTimes: number[] = [];
  for (let t = 0; t < totalDur; t += stepSec) {
    sampleTimes.push(Number(t.toFixed(2)));
  }
  if (sampleTimes[sampleTimes.length - 1] < totalDur - 0.12) {
    sampleTimes.push(Number((totalDur - 0.05).toFixed(2)));
  }

  // 480x270 neural detection canvas (preserves facial detail for MediaPipe BlazeFace!)
  const scanW = 480;
  const scanH = 270;
  const offCanvas = document.createElement('canvas');
  offCanvas.width = scanW;
  offCanvas.height = scanH;
  const ctx = offCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas 2D bağlamı başlatılamadı.');
  }

  // Load real MediaPipe BlazeFace neural face detector first!
  const mp = await getMediaPipeFaceDetector(preferGpu, onProgress);
  const nativeDetector = mp ? null : createNativeFaceDetector();
  const engineLabel = mp
    ? `MediaPipe BlazeFace (${mp.delegate})`
    : nativeDetector
      ? 'Tarayıcı FaceDetector'
      : 'YCbCr Çevrimdışı Yedek';

  // Save & restore live video element times after scanning
  const savedVideoTimes = new Map<HTMLVideoElement, number>();
  v1Clips.forEach((c) => {
    const el = mediaElements.get(c.assetId);
    if (el instanceof HTMLVideoElement && !savedVideoTimes.has(el)) {
      savedVideoTimes.set(el, el.currentTime);
    }
  });

  const rawKeyframes: CameraTrackKeyframe[] = [];
  let prevRgba: Uint8ClampedArray | null = null;
  let prevClipId: string | null = null;
  let lastNormX = 0.5;
  let lastNormY = 0.4;
  let lastZoom = 1.0;

  let currentSpeakerCenter: { cx: number; cy: number; holdUntil: number } | null = null;
  let detectedFaceFrames = 0;
  let maxSimultaneousFaces = 0;

  try {
    for (let i = 0; i < sampleTimes.length; i++) {
      const tSec = sampleTimes[i];
      const clip = v1Clips.find((c) => tSec >= c.startTime && tSec <= c.startTime + c.duration);
      if (!clip) continue;

      if (clip.id !== prevClipId) {
        prevRgba = null;
        prevClipId = clip.id;
        currentSpeakerCenter = null;
      }

      const asset = assets.get(clip.assetId);
      if (!asset) continue;

      const mediaEl = mediaElements.get(asset.id);
      if (!mediaEl) continue;

      if (mediaEl instanceof HTMLVideoElement) {
        const local = tSec - clip.startTime;
        const targetSrc =
          clip.frozenAt != null
            ? clip.frozenAt
            : clip.reversed
              ? Math.max(0, clip.sourceOffset + (clip.duration - local) * clip.speed)
              : clip.sourceOffset +
                computeSpeedRampTime(local, clip.duration, clip.speed, clip.speedRamp);
        const clampedSrc = Math.min(
          Math.max(0, (mediaEl.duration || targetSrc) - 0.04),
          Math.max(0, targetSrc)
        );

        if (Math.abs(mediaEl.currentTime - clampedSrc) > 0.02) {
          mediaEl.currentTime = clampedSrc;
          await new Promise<void>((resolve) => {
            const onSeeked = () => {
              mediaEl.removeEventListener('seeked', onSeeked);
              resolve();
            };
            mediaEl.addEventListener('seeked', onSeeked, { once: true });
            window.setTimeout(resolve, 160);
          });
        }

        // Wait one frame tick if video readyState is still decoding
        ctx.clearRect(0, 0, scanW, scanH);
        try {
          ctx.drawImage(mediaEl, 0, 0, scanW, scanH);
        } catch {
          continue;
        }
      } else if (mediaEl instanceof HTMLImageElement) {
        ctx.clearRect(0, 0, scanW, scanH);
        try {
          ctx.drawImage(mediaEl, 0, 0, scanW, scanH);
        } catch {
          continue;
        }
      }

      const imgData = ctx.getImageData(0, 0, scanW, scanH);
      const curRgba = imgData.data;

      let rawFaces: RawFaceRect[] = [];

      // 1. Primary: MediaPipe BlazeFace Neural Face Detector (bounding boxes + 6 keypoints including exact mouth!)
      if (mp) {
        try {
          const result = mp.detector.detect(offCanvas);
          if (result.detections && result.detections.length > 0) {
            rawFaces = result.detections
              .filter((d) => d.boundingBox && d.boundingBox.width > 4 && d.boundingBox.height > 4)
              .slice(0, 6)
              .map((d) => {
                const bb = d.boundingBox!;
                const nx = clamp(bb.originX / scanW, 0, 0.96);
                const ny = clamp(bb.originY / scanH, 0, 0.96);
                const nw = clamp(bb.width / scanW, 0.03, 1 - nx);
                const nh = clamp(bb.height / scanH, 0.04, 1 - ny);
                // Keypoint index 3 in MediaPipe BlazeFace = mouth center (normalized 0..1)
                const mouthKp = d.keypoints && d.keypoints.length > 3 ? d.keypoints[3] : undefined;
                const score = d.categories?.[0]?.score ?? 0.85;
                return {
                  x: nx,
                  y: ny,
                  w: nw,
                  h: nh,
                  mouthX: mouthKp ? clamp(mouthKp.x, 0, 1) : nx + nw * 0.5,
                  mouthY: mouthKp ? clamp(mouthKp.y, 0, 1) : ny + nh * 0.74,
                  confidence: score,
                };
              });
          }
        } catch {
          // If GPU context hiccups on a single frame, fall through cleanly
        }
      }

      // 2. Fallback: Native browser FaceDetector
      if (rawFaces.length === 0 && nativeDetector) {
        try {
          const nativeBoxes = await nativeDetector.detect(offCanvas);
          if (nativeBoxes && nativeBoxes.length > 0) {
            rawFaces = nativeBoxes.slice(0, 6).map((b) => ({
              x: clamp(b.boundingBox.x / scanW, 0, 0.95),
              y: clamp(b.boundingBox.y / scanH, 0, 0.95),
              w: clamp(b.boundingBox.width / scanW, 0.03, 1),
              h: clamp(b.boundingBox.height / scanH, 0.04, 1),
              confidence: 0.92,
            }));
          }
        } catch {
          // ignore
        }
      }

      // 3. Offline fallback ONLY when neither MediaPipe nor native FaceDetector could initialize
      if (rawFaces.length === 0 && !mp && !nativeDetector) {
        rawFaces = detectFacesBySkinClusters(curRgba, scanW, scanH);
      }

      const frameCutDelta = computeFrameCutDelta(curRgba, prevRgba, scanW, scanH);
      const isSceneCut = i > 0 && (frameCutDelta > 0.23 || prevRgba === null);
      if (isSceneCut) {
        currentSpeakerCenter = null;
      }

      const speechActive = isSpeechActiveAtTime(tSec, captions);
      const audioEnergy = getWaveformEnergyAtTime(asset, tSec - clip.startTime, clip.duration);
      const audioSpeechBoost = speechActive || audioEnergy > 0.28 ? 0.76 : 0.36;

      const scoredFaces: DetectedFaceBox[] = rawFaces.map((f, idx) => {
        const mouthMotion = isSceneCut
          ? 0.2
          : computeMouthRegionMotion(curRgba, prevRgba, scanW, scanH, f);
        const sizeProminence = clamp(Math.sqrt(f.w * f.h) * 2.25, 0.14, 0.95);
        const centerBias = 1 - Math.abs(f.x + f.w * 0.5 - 0.5) * 0.25;
        const speechScore =
          trackingMode === 'active_speaker'
            ? clamp(
                audioSpeechBoost * mouthMotion * (0.75 + 0.25 * audioEnergy) +
                  0.24 * sizeProminence * centerBias,
                0.05,
                1
              )
            : clamp(sizeProminence * 0.65 + f.confidence * 0.35, 0.1, 1);

        return {
          id: idx + 1,
          x: Number(f.x.toFixed(4)),
          y: Number(f.y.toFixed(4)),
          w: Number(f.w.toFixed(4)),
          h: Number(f.h.toFixed(4)),
          mouthX: f.mouthX != null ? Number(f.mouthX.toFixed(4)) : undefined,
          mouthY: f.mouthY != null ? Number(f.mouthY.toFixed(4)) : undefined,
          confidence: Number(f.confidence.toFixed(2)),
          speechScore: Number(speechScore.toFixed(2)),
          isActiveSpeaker: false,
        };
      });

      let targetNormX = lastNormX;
      let targetNormY = lastNormY;
      let targetZoom = lastZoom;
      let activeSpeakerId: number | null = null;

      if (scoredFaces.length > 0) {
        detectedFaceFrames++;
        maxSimultaneousFaces = Math.max(maxSimultaneousFaces, scoredFaces.length);

        let chosen = scoredFaces[0];
        if (trackingMode === 'active_speaker' && scoredFaces.length > 1) {
          const sortedBySpeech = [...scoredFaces].sort((a, b) => b.speechScore - a.speechScore);
          const bestSpeaker = sortedBySpeech[0];

          if (currentSpeakerCenter && tSec < currentSpeakerCenter.holdUntil) {
            const closestCurrent = [...scoredFaces].sort((a, b) => {
              const da = Math.hypot(
                a.x + a.w / 2 - currentSpeakerCenter!.cx,
                a.y + a.h / 2 - currentSpeakerCenter!.cy
              );
              const db = Math.hypot(
                b.x + b.w / 2 - currentSpeakerCenter!.cx,
                b.y + b.h / 2 - currentSpeakerCenter!.cy
              );
              return da - db;
            })[0];
            const dist = Math.hypot(
              closestCurrent.x + closestCurrent.w / 2 - currentSpeakerCenter.cx,
              closestCurrent.y + closestCurrent.h / 2 - currentSpeakerCenter.cy
            );
            if (dist < 0.22 && bestSpeaker.speechScore - closestCurrent.speechScore < 0.2) {
              chosen = closestCurrent;
            } else {
              chosen = bestSpeaker;
              currentSpeakerCenter = {
                cx: chosen.x + chosen.w / 2,
                cy: chosen.y + chosen.h / 2,
                holdUntil: tSec + resolvedSmooth.speakerHoldSec,
              };
            }
          } else {
            chosen = bestSpeaker;
            currentSpeakerCenter = {
              cx: chosen.x + chosen.w / 2,
              cy: chosen.y + chosen.h / 2,
              holdUntil: tSec + resolvedSmooth.speakerHoldSec,
            };
          }
        } else {
          // Track largest/most prominent neural face with mild temporal continuity
          chosen = [...scoredFaces].sort(
            (a, b) => b.w * b.h * b.confidence - a.w * a.h * a.confidence
          )[0];
        }

        chosen.isActiveSpeaker = true;
        activeSpeakerId = chosen.id;

        // 9:16 Vertical Portrait Framing: keep face centered horizontally & eyes aligned to verticalHeadroom
        targetNormX = clamp(chosen.x + chosen.w * 0.5, 0.06, 0.94);
        const eyeAnchorOffset = isVerticalFormat ? 0.38 : 0.42;
        targetNormY = clamp(chosen.y + chosen.h * eyeAnchorOffset, 0.1, 0.86);

        // Adaptive portrait zoom for distant subjects in 16:9->9:16 conversions
        if (isVerticalFormat) {
          targetZoom = chosen.h < 0.12 ? 1.24 : chosen.h < 0.18 ? 1.12 : 1.0;
        } else {
          targetZoom = chosen.h < 0.14 ? 1.14 : 1.0;
        }
      }

      lastNormX = targetNormX;
      lastNormY = targetNormY;
      lastZoom = targetZoom;

      rawKeyframes.push({
        time: tSec,
        targetNormX: Number(targetNormX.toFixed(4)),
        targetNormY: Number(targetNormY.toFixed(4)),
        focalX: Number(clamp((0.5 - targetNormX) * 2.0, -1, 1).toFixed(3)),
        focalY: Number(clamp((headroomY - targetNormY) * 2.0, -1, 1).toFixed(3)),
        zoom: Number(targetZoom.toFixed(3)),
        activeSpeakerId,
        faces: scoredFaces,
        isSceneCut,
      });

      prevRgba = new Uint8ClampedArray(curRgba);

      if (onProgress && (i % 3 === 0 || i === sampleTimes.length - 1)) {
        const pct = 0.08 + ((i + 1) / sampleTimes.length) * 0.92;
        onProgress(
          pct,
          `${engineLabel} · ${i + 1}/${sampleTimes.length} kare tarandı`
        );
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }
  } finally {
    savedVideoTimes.forEach((origTime, vid) => {
      try {
        vid.currentTime = origTime;
      } catch {
        // Ignore seek errors
      }
    });
  }

  const smoothed = resmoothFocalTrack(rawKeyframes, smoothing, resolvedSmooth, aspectRatio);
  return {
    keyframes: smoothed,
    rawKeyframes,
    detectedFaceFrames,
    totalSampledFrames: sampleTimes.length,
    maxSimultaneousFaces,
    engineLabel,
  };
}
