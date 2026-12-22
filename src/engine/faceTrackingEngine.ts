import type { FaceDetector, FaceLandmarker, FilesetResolver, ImageEmbedder } from '@mediapipe/tasks-vision';

// MediaPipe (~150 KB JS) is only needed when a face-tracking scan runs, so it is
// loaded on demand instead of being part of the initial bundle.
let mediaPipeModulePromise: Promise<typeof import('@mediapipe/tasks-vision')> | null = null;
function loadMediaPipeVision() {
  if (!mediaPipeModulePromise) {
    mediaPipeModulePromise = import('@mediapipe/tasks-vision').catch((err) => {
      mediaPipeModulePromise = null;
      throw err;
    });
  }
  return mediaPipeModulePromise;
}
import {
  AspectRatio,
  CameraPathSolver,
  CameraSmoothingParams,
  CameraTrackKeyframe,
  CameraTrackMode,
  CameraTrackSmoothing,
  CaptionWord,
  CropFrame,
  DetectedFaceBox,
  FaceIndex,
  FaceTrackingScanSpeed,
  MediaAsset,
  SMOOTHING_PRESET_PARAMS,
  SmartFramingMode,
  SpeakerDecisionMode,
  SpeakerProfile,
  TimelineClip,
  VerticalLayoutPreset,
} from '../types/studio';
import { computeSpeedRampTime } from './compositor';
import {
  buildFaceIndex,
  buildTrackToPersonIdMap,
  clusterFaceTracksInSlices,
  FaceTrackSummary,
  landmarkGeometry,
  linkSpeakersToFaces,
  RawTrackSample,
} from './faceIdentity';
import { FaceTracker } from './tracking/faceTracker';
import {
  classifyVideoContentType,
  scanTimelineForCursorTracking,
} from './screenCursorTracker';
import { solveL1CameraPathWithCuts } from './tracking/cameraPathL1';
import { buildAudioEnvelope, envelopeAt, mouthOpenness, talkingFaceScores, type AudioEnvelope } from './tracking/talkingFace';
import { SequentialFrameSource } from './scan/sequentialFrameClient';
import { FaceAnalysisWorkerClient } from './scan/faceAnalysisClient';
import type { WorkerEmbedCropRequest } from './scan/faceAnalysisWorker';
import { createScanPacer } from './scan/scanPacer';
import { computeExportFpsAndEta } from './fastDemuxDecoder';
import type { ScanDemuxerMode, ScanHardwareMode } from './scan/sequentialFrameWorker';
import { SEARCH_EVERY_FRAMES, searchCouldHelp, shouldRunFaceSearch } from './tracking/faceSearchSchedule';

export interface EvaluatedCropFocal {
  focalX: number;
  focalY: number;
  targetNormX: number | null;
  targetNormY: number | null;
  zoom: number;
  activeKeyframe: CameraTrackKeyframe | null;
  activeKeyframeIndex: number;
  framingMode: SmartFramingMode;
  verticalLayout: VerticalLayoutPreset;
  splitTopX: number;
  splitTopY: number;
  splitBottomX: number;
  splitBottomY: number;
  splitRatio: number;
  splitZoom: number;
  isManualOverride: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0.5;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

function percentileOf(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0.5;
  if (sorted.length === 1) return sorted[0];
  const idx = clamp(p, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(sorted.length - 1, Math.ceil(idx));
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

/**
 * Evaluates the tracked vertical/portrait camera framing at any timeline timestamp.
 * CRITICAL ANTI-FLIP-FLOP RULE: When keyframe `b` starts a hard cut or speaker camera cut
 * (`b.isSceneCut === true`), HOLD keyframe `a` cleanly right up to `b.time` instead of
 * whip-panning across the empty background between cuts.
 */
function findNearestKeyframeWithIndex(
  track: CameraTrackKeyframe[],
  currentTime: number
): { kf: CameraTrackKeyframe | null; index: number } {
  if (!Array.isArray(track) || track.length === 0) return { kf: null, index: -1 };
  if (track.length === 1 || currentTime <= track[0].time) return { kf: track[0], index: 0 };
  const lastIdx = track.length - 1;
  if (currentTime >= track[lastIdx].time) return { kf: track[lastIdx], index: lastIdx };
  let lo = 0;
  let hi = lastIdx;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track[mid].time <= currentTime) lo = mid;
    else hi = mid;
  }
  return Math.abs(currentTime - track[lo].time) <= Math.abs(track[hi].time - currentTime)
    ? { kf: track[lo], index: lo }
    : { kf: track[hi], index: hi };
}

export function evaluateCropFocalAtTime(
  cropFrame: CropFrame,
  currentTime: number
): EvaluatedCropFocal {
  const track = cropFrame.focalTrack || [];
  const defaultLayout: VerticalLayoutPreset = cropFrame.verticalLayout ?? 'auto_speaker';
  const defSplitTopX = clamp(cropFrame.splitTopX ?? 0.27, 0.06, 0.94);
  const defSplitTopY = clamp(cropFrame.splitTopY ?? 0.38, 0.1, 0.9);
  const defSplitBottomX = clamp(cropFrame.splitBottomX ?? 0.73, 0.06, 0.94);
  const defSplitBottomY = clamp(cropFrame.splitBottomY ?? 0.38, 0.1, 0.9);
  const defSplitRatio = clamp(cropFrame.splitRatio ?? 0.5, 0.28, 0.72);
  const defSplitZoom = clamp(cropFrame.splitZoom ?? 1.24, 1.0, 2.4);

  // 1. Highest priority: Per-scene / per-timestamp Manual Framing Override created by the user
  const overrides = cropFrame.manualOverrides;
  if (Array.isArray(overrides) && overrides.length > 0) {
    for (let i = overrides.length - 1; i >= 0; i--) {
      const ov = overrides[i];
      if (currentTime >= ov.startTime && currentTime <= ov.endTime) {
        const nx = clamp(ov.targetNormX, 0.04, 0.96);
        const ny = clamp(ov.targetNormY, 0.08, 0.92);
        const nearest = findNearestKeyframeWithIndex(track, currentTime);
        return {
          focalX: Number(clamp((0.5 - nx) * 2.0, -1, 1).toFixed(3)),
          focalY: Number(clamp((0.36 - ny) * 2.0, -1, 1).toFixed(3)),
          targetNormX: nx,
          targetNormY: ny,
          zoom: clamp(ov.zoom || 1, 0.55, 3.0),
          activeKeyframe: nearest.kf,
          activeKeyframeIndex: nearest.index,
          framingMode: ov.framingMode || 'manual',
          verticalLayout: nearest.kf?.verticalLayout ?? defaultLayout,
          splitTopX: clamp(nearest.kf?.splitTopX ?? defSplitTopX, 0.06, 0.94),
          splitTopY: clamp(nearest.kf?.splitTopY ?? defSplitTopY, 0.1, 0.9),
          splitBottomX: clamp(nearest.kf?.splitBottomX ?? defSplitBottomX, 0.06, 0.94),
          splitBottomY: clamp(nearest.kf?.splitBottomY ?? defSplitBottomY, 0.1, 0.9),
          splitRatio: clamp(nearest.kf?.splitRatio ?? defSplitRatio, 0.28, 0.72),
          splitZoom: clamp(nearest.kf?.splitZoom ?? defSplitZoom, 1.0, 2.4),
          isManualOverride: true,
        };
      }
    }
  }

  // 2. Manual-only framing when no keyframes exist on focalTrack
  if (track.length === 0) {
    const manualZoom = clamp(cropFrame.zoom || 1, 0.55, 3.0);
    return {
      focalX: cropFrame.focalX,
      focalY: cropFrame.focalY,
      targetNormX: null,
      targetNormY: null,
      zoom: manualZoom,
      activeKeyframe: null,
      activeKeyframeIndex: -1,
      framingMode: manualZoom < 0.98 ? 'wide_fit' : 'manual',
      verticalLayout: defaultLayout,
      splitTopX: defSplitTopX,
      splitTopY: defSplitTopY,
      splitBottomX: defSplitBottomX,
      splitBottomY: defSplitBottomY,
      splitRatio: defSplitRatio,
      splitZoom: defSplitZoom,
      isManualOverride: false,
    };
  }

  // Helper: apply live manual pan/zoom fine-tune offsets over evaluated keyframe state
  const applyManualFineTune = (
    baseFocalX: number,
    baseFocalY: number,
    baseNormX: number | null,
    baseNormY: number | null,
    baseZoom: number,
    activeKeyframe: CameraTrackKeyframe | null,
    activeKeyframeIndex: number,
    baseMode: SmartFramingMode,
    layout: VerticalLayoutPreset,
    splitTopX: number,
    splitTopY: number,
    splitBottomX: number,
    splitBottomY: number,
    splitRatio: number,
    splitZoom: number
  ): EvaluatedCropFocal => {
    const hasManualPan =
      Math.abs(cropFrame.focalX) > 0.005 || Math.abs(cropFrame.focalY) > 0.005;
    const adjNormX =
      baseNormX != null ? clamp(baseNormX - cropFrame.focalX * 0.38, 0.04, 0.96) : null;
    const adjNormY =
      baseNormY != null ? clamp(baseNormY - cropFrame.focalY * 0.3, 0.08, 0.92) : null;
    const adjZoom = clamp(baseZoom * (cropFrame.zoom || 1), 0.55, 3.0);
    return {
      focalX: clamp(baseFocalX + cropFrame.focalX, -1, 1),
      focalY: clamp(baseFocalY + cropFrame.focalY, -1, 1),
      targetNormX: adjNormX,
      targetNormY: adjNormY,
      zoom: adjZoom,
      activeKeyframe,
      activeKeyframeIndex,
      framingMode: hasManualPan ? 'manual' : baseMode,
      verticalLayout: layout,
      splitTopX: clamp(splitTopX, 0.06, 0.94),
      splitTopY: clamp(splitTopY, 0.1, 0.9),
      splitBottomX: clamp(splitBottomX, 0.06, 0.94),
      splitBottomY: clamp(splitBottomY, 0.1, 0.9),
      splitRatio: clamp(splitRatio, 0.28, 0.72),
      splitZoom: clamp(splitZoom, 1.0, 2.4),
      isManualOverride: false,
    };
  };

  const singleFromKf = (kf: CameraTrackKeyframe, idx: number): EvaluatedCropFocal =>
    applyManualFineTune(
      kf.focalX,
      kf.focalY,
      typeof kf.targetNormX === 'number' ? kf.targetNormX : null,
      typeof kf.targetNormY === 'number' ? kf.targetNormY : null,
      kf.zoom,
      kf,
      idx,
      kf.framingMode ?? 'single_center',
      kf.verticalLayout ?? defaultLayout,
      kf.splitTopX ?? defSplitTopX,
      kf.splitTopY ?? defSplitTopY,
      kf.splitBottomX ?? defSplitBottomX,
      kf.splitBottomY ?? defSplitBottomY,
      kf.splitRatio ?? defSplitRatio,
      kf.splitZoom ?? defSplitZoom
    );

  if (track.length === 1 || currentTime <= track[0].time) {
    return singleFromKf(track[0], 0);
  }

  const lastIdx = track.length - 1;
  if (currentTime >= track[lastIdx].time) {
    return singleFromKf(track[lastIdx], lastIdx);
  }

  // Binary search for bracketing keyframes [lo, hi]
  let lo = 0;
  let hi = lastIdx;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track[mid].time <= currentTime) lo = mid;
    else hi = mid;
  }

  const a = track[lo];
  const b = track[hi];

  // Clean broadcast step-cut across hard scene cuts, hold keyframes, or vertical layout switches
  const layoutA = a.verticalLayout ?? defaultLayout;
  const layoutB = b.verticalLayout ?? defaultLayout;
  if (b.isSceneCut || a.transitionType === 'hold' || layoutA !== layoutB) {
    return singleFromKf(a, lo);
  }

  const span = Math.max(0.0001, b.time - a.time);
  const rawT = clamp((currentTime - a.time) / span, 0, 1);
  const t =
    a.transitionType === 'linear' ? rawT : rawT * rawT * (3 - 2 * rawT);

  const hasNormX = typeof a.targetNormX === 'number' && typeof b.targetNormX === 'number';
  const hasNormY = typeof a.targetNormY === 'number' && typeof b.targetNormY === 'number';
  const activeIdx = rawT < 0.5 ? lo : hi;
  const activeKf = track[activeIdx];

  const stxA = a.splitTopX ?? defSplitTopX;
  const stxB = b.splitTopX ?? defSplitTopX;
  const styA = a.splitTopY ?? defSplitTopY;
  const styB = b.splitTopY ?? defSplitTopY;
  const sbxA = a.splitBottomX ?? defSplitBottomX;
  const sbxB = b.splitBottomX ?? defSplitBottomX;
  const sbyA = a.splitBottomY ?? defSplitBottomY;
  const sbyB = b.splitBottomY ?? defSplitBottomY;
  const srA = a.splitRatio ?? defSplitRatio;
  const srB = b.splitRatio ?? defSplitRatio;
  const szA = a.splitZoom ?? defSplitZoom;
  const szB = b.splitZoom ?? defSplitZoom;

  return applyManualFineTune(
    a.focalX + (b.focalX - a.focalX) * t,
    a.focalY + (b.focalY - a.focalY) * t,
    hasNormX ? a.targetNormX! + (b.targetNormX! - a.targetNormX!) * t : null,
    hasNormY ? a.targetNormY! + (b.targetNormY! - a.targetNormY!) * t : null,
    a.zoom + (b.zoom - a.zoom) * t,
    activeKf,
    activeIdx,
    activeKf.framingMode ?? 'single_center',
    layoutA,
    stxA + (stxB - stxA) * t,
    styA + (styB - styA) * t,
    sbxA + (sbxB - sbxA) * t,
    sbyA + (sbyB - sbyA) * t,
    srA + (srB - srA) * t,
    szA + (szB - szA) * t
  );
}

/**
 * Thins dense per-frame camera samples into clean, editor-friendly framing keyframes
 * while preserving every scene cut, speaker handoff, layout change, user edit, and motion inflection.
 */
export function thinFocalTrackToEditableKeyframes(
  track: CameraTrackKeyframe[],
  maxAnchorGapSec = 2.4
): CameraTrackKeyframe[] {
  if (track.length <= 2) return track;

  const kept: CameraTrackKeyframe[] = [track[0]];
  let lastKept = track[0];

  for (let i = 1; i < track.length - 1; i++) {
    const prev = track[i - 1];
    const cur = track[i];
    const next = track[i + 1];
    const dt = cur.time - lastKept.time;

    const layoutChanged =
      (cur.verticalLayout ?? 'auto_speaker') !== (lastKept.verticalLayout ?? 'auto_speaker') ||
      (next.verticalLayout ?? 'auto_speaker') !== (cur.verticalLayout ?? 'auto_speaker');
    const modeChanged =
      (cur.framingMode ?? 'single_center') !== (lastKept.framingMode ?? 'single_center');
    const speakerChanged =
      cur.activeSpeakerId !== lastKept.activeSpeakerId ||
      next.activeSpeakerId !== cur.activeSpeakerId;
    const isBeforeHardCut = Boolean(next.isSceneCut);

    const dxKept = Math.abs((cur.targetNormX ?? 0.5) - (lastKept.targetNormX ?? 0.5));
    const dyKept = Math.abs((cur.targetNormY ?? 0.36) - (lastKept.targetNormY ?? 0.36));
    const dzKept = Math.abs((cur.zoom || 1) - (lastKept.zoom || 1));
    const posMoved = dxKept >= 0.018 || dyKept >= 0.018;
    const zoomMoved = dzKept >= 0.03;
    const splitMoved =
      Math.abs((cur.splitTopX ?? 0.27) - (lastKept.splitTopX ?? 0.27)) >= 0.025 ||
      Math.abs((cur.splitBottomX ?? 0.73) - (lastKept.splitBottomX ?? 0.73)) >= 0.025 ||
      Math.abs((cur.splitTopY ?? 0.38) - (lastKept.splitTopY ?? 0.38)) >= 0.025 ||
      Math.abs((cur.splitBottomY ?? 0.38) - (lastKept.splitBottomY ?? 0.38)) >= 0.025;

    // Anchor the exact last frame of a stationary plateau right before motion begins (prevents pre-pan drift!)
    const nextMovesFromCur =
      Math.abs((next.targetNormX ?? 0.5) - (cur.targetNormX ?? 0.5)) >= 0.009 ||
      Math.abs((next.targetNormY ?? 0.36) - (cur.targetNormY ?? 0.36)) >= 0.009 ||
      Math.abs((next.zoom || 1) - (cur.zoom || 1)) >= 0.02;
    const isPreMotionAnchor = !posMoved && !zoomMoved && nextMovesFromCur;

    // Anchor the exact landing frame when a smooth pan settles onto a new plateau
    const curMovedFromPrev =
      Math.abs((cur.targetNormX ?? 0.5) - (prev.targetNormX ?? 0.5)) >= 0.008 ||
      Math.abs((cur.targetNormY ?? 0.36) - (prev.targetNormY ?? 0.36)) >= 0.008;
    const nextIsStill =
      Math.abs((next.targetNormX ?? 0.5) - (cur.targetNormX ?? 0.5)) < 0.004 &&
      Math.abs((next.targetNormY ?? 0.36) - (cur.targetNormY ?? 0.36)) < 0.004;
    const isPostMotionSettle = curMovedFromPrev && nextIsStill;

    if (
      cur.isSceneCut ||
      cur.isUserEdited ||
      layoutChanged ||
      modeChanged ||
      speakerChanged ||
      isBeforeHardCut ||
      isPreMotionAnchor ||
      isPostMotionSettle ||
      posMoved ||
      zoomMoved ||
      splitMoved ||
      dt >= maxAnchorGapSec
    ) {
      kept.push(cur);
      lastKept = cur;
    }
  }

  kept.push(track[track.length - 1]);
  return kept;
}

/**
 * Inserts or updates a camera framing keyframe sorted by timestamp.
 * If an existing keyframe lies within `mergeThresholdSec`, it is updated in-place.
 */
export function upsertCameraKeyframe(
  track: CameraTrackKeyframe[],
  incoming: CameraTrackKeyframe,
  mergeThresholdSec = 0.16
): CameraTrackKeyframe[] {
  const safeTime = Number(Math.max(0, incoming.time).toFixed(3));
  const nextKf: CameraTrackKeyframe = {
    ...incoming,
    id: incoming.id || `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    time: safeTime,
  };
  const copy = [...track];
  const nearIdx = copy.findIndex((k) => Math.abs(k.time - safeTime) <= mergeThresholdSec);
  if (nearIdx >= 0) {
    copy[nearIdx] = {
      ...copy[nearIdx],
      ...nextKf,
      time: copy[nearIdx].time,
    };
  } else {
    copy.push(nextKf);
  }
  copy.sort((a, b) => a.time - b.time);
  return copy;
}

export function deleteCameraKeyframeAt(
  track: CameraTrackKeyframe[],
  index: number
): CameraTrackKeyframe[] {
  if (index < 0 || index >= track.length) return track;
  return track.filter((_, i) => i !== index);
}

interface RawFaceRect {
  x: number; // 0..1
  y: number;
  w: number;
  h: number;
  mouthX?: number; // 0..1
  mouthY?: number;
  eyeY?: number; // 0..1 exact eye line from FaceLandmarker when available
  mouthOpenRatio?: number; // 0..1 MAR from inner lip landmarks (#13 vs #14)
  jawBlendshape?: number; // 0..1 ARKit jawOpen + lip articulation blendshapes
  gazeYaw?: number; // -1..1 horizontal head/gaze yaw (nose vs outer eye corners) for Rule-of-Thirds lead room
  confidence: number;
  fromLandmarker?: boolean;
  /** Shape descriptor for identity across shots (FaceLandmarker only). */
  geometry?: number[];
}

interface BrowserFaceDetector {
  detect: (source: CanvasImageSource) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
}

// Served by the app itself (copied from node_modules at build time, models in public/):
// works offline and in the desktop app, and the WASM always matches the installed
// @mediapipe/tasks-vision version.
const MEDIAPIPE_WASM_ROOT = '/mediapipe/wasm';
const BLAZEFACE_MODEL_URL = '/mediapipe/models/blaze_face_short_range.tflite';
const FACE_LANDMARKER_MODEL_URL = '/mediapipe/models/face_landmarker.task';
const IMAGE_EMBEDDER_MODEL_URL = '/mediapipe/models/mobilenet_v3_small_embedder.tflite';

let cachedVisionWasmPromise: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null;
let cachedMediaPipeDetector: { detector: FaceDetector; delegate: 'GPU' | 'CPU'; requestedGpu: boolean } | null = null;
let cachedFaceLandmarkerVideo: { landmarker: FaceLandmarker; delegate: 'GPU' | 'CPU'; requestedGpu: boolean } | null = null;
let cachedFaceLandmarkerImage: { landmarker: FaceLandmarker; delegate: 'GPU' | 'CPU'; requestedGpu: boolean } | null = null;
let cachedImageEmbedder: { embedder: ImageEmbedder; delegate: 'GPU' | 'CPU'; requestedGpu: boolean } | null = null;
let lastFaceLandmarkerVideoTsMs = 0;

/**
 * Immediately close and release all cached main-thread MediaPipe GPU/WASM models
 * so VRAM and RAM are returned to the video player as soon as a scan completes.
 */
export function disposeFaceTrackingModels(): void {
  const safeClose = (fn?: () => void) => {
    try {
      fn?.();
    } catch {
      // ignore close errors
    }
  };
  if (cachedFaceLandmarkerVideo) {
    safeClose(() => cachedFaceLandmarkerVideo?.landmarker.close());
    cachedFaceLandmarkerVideo = null;
  }
  if (cachedFaceLandmarkerImage) {
    safeClose(() => cachedFaceLandmarkerImage?.landmarker.close());
    cachedFaceLandmarkerImage = null;
  }
  if (cachedMediaPipeDetector) {
    safeClose(() => cachedMediaPipeDetector?.detector.close());
    cachedMediaPipeDetector = null;
  }
  if (cachedImageEmbedder) {
    safeClose(() => cachedImageEmbedder?.embedder.close());
    cachedImageEmbedder = null;
  }
  lastFaceLandmarkerVideoTsMs = 0;
}

/** Appearance embedder for face crops (identity across shots). Null if it cannot load. */
async function getMediaPipeImageEmbedder(preferGpu = true): Promise<ImageEmbedder | null> {
  if (cachedImageEmbedder && cachedImageEmbedder.requestedGpu === preferGpu) {
    return cachedImageEmbedder.embedder;
  }
  if (cachedImageEmbedder) {
    try {
      cachedImageEmbedder.embedder.close();
    } catch {
      // ignore close errors
    }
    cachedImageEmbedder = null;
  }
  return withSuppressedTfliteInfoLogs(async () => {
    try {
      const vision = await getVisionWasm();
      const { ImageEmbedder } = await loadMediaPipeVision();
      const tryCreate = async (delegate: 'GPU' | 'CPU') =>
        await ImageEmbedder.createFromOptions(vision, {
          baseOptions: { modelAssetPath: IMAGE_EMBEDDER_MODEL_URL, delegate },
          runningMode: 'IMAGE',
          l2Normalize: true,
          quantize: false,
        });
      if (preferGpu) {
        try {
          const embedder = await tryCreate('GPU');
          cachedImageEmbedder = { embedder, delegate: 'GPU', requestedGpu: preferGpu };
          return embedder;
        } catch {
          // Fall back to CPU cleanly
        }
      }
      const embedder = await tryCreate('CPU');
      cachedImageEmbedder = { embedder, delegate: 'CPU', requestedGpu: preferGpu };
      return embedder;
    } catch {
      return null;
    }
  });
}

/**
 * A private, hidden copy of the media for scanning, so the scan never seeks the
 * preview the user is watching. Falls back to null if the copy cannot load.
 */
async function openScanVideo(src: string, crossOrigin: string | null): Promise<HTMLVideoElement | null> {
  if (!src) return null;
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  if (crossOrigin) v.crossOrigin = crossOrigin;
  v.src = src;
  const ok = await new Promise<boolean>((resolve) => {
    const done = (r: boolean) => {
      v.removeEventListener('loadeddata', onOk);
      v.removeEventListener('error', onErr);
      clearTimeout(timer);
      resolve(r);
    };
    const onOk = () => done(true);
    const onErr = () => done(false);
    const timer = setTimeout(() => done(v.readyState >= 2), 8000);
    v.addEventListener('loadeddata', onOk);
    v.addEventListener('error', onErr);
    v.load();
  });
  if (!ok) {
    v.removeAttribute('src');
    v.load();
    return null;
  }
  return v;
}

function closeScanVideo(v: HTMLVideoElement) {
  try {
    v.pause();
    v.removeAttribute('src');
    v.load();
  } catch {
    // ignore
  }
}

async function seekVideo(v: HTMLVideoElement, time: number, timeoutMs: number): Promise<void> {
  if (Math.abs(v.currentTime - time) <= 0.02 && v.readyState >= 2) return;
  await new Promise<void>((resolve) => {
    const onSeeked = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      v.removeEventListener('seeked', onSeeked);
      resolve();
    }, timeoutMs);
    v.addEventListener('seeked', onSeeked, { once: true });
    v.currentTime = time;
  });
}

// TensorFlow Lite / MediaPipe WASM writes C++ INFO/WARNING lines to stderr, which Emscripten
// prints via console.error. Intercept only those known benign diagnostic lines while preserving real errors.
const BENIGN_TFLITE_STDERR_RE =
  /^(?:INFO:\s*Created TensorFlow Lite|WARNING:\s*All log messages before absl::InitializeLog|[IW]\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+.*(?:gl_context|feedback_manager|inference_feedback|landmark_projection|xnnpack|tflite)|Created TensorFlow Lite XNNPACK delegate)/i;

let tfliteFilterDepth = 0;
let originalConsoleError: typeof console.error | null = null;

function isBenignTfliteStderr(args: unknown[]): boolean {
  const text = args
    .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : ''))
    .join(' ')
    .trim();
  return text.length > 0 && BENIGN_TFLITE_STDERR_RE.test(text);
}

function enterTfliteLogFilter() {
  if (typeof console === 'undefined') return;
  if (tfliteFilterDepth === 0) {
    originalConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      if (isBenignTfliteStderr(args)) {
        return;
      }
      originalConsoleError?.apply(console, args);
    };
  }
  tfliteFilterDepth++;
}

function exitTfliteLogFilter() {
  if (tfliteFilterDepth <= 0) return;
  tfliteFilterDepth--;
  if (tfliteFilterDepth === 0 && originalConsoleError) {
    console.error = originalConsoleError;
    originalConsoleError = null;
  }
}

async function withSuppressedTfliteInfoLogs<T>(fn: () => Promise<T>): Promise<T> {
  enterTfliteLogFilter();
  try {
    return await fn();
  } finally {
    exitTfliteLogFilter();
  }
}

function withSuppressedTfliteInfoLogsSync<T>(fn: () => T): T {
  enterTfliteLogFilter();
  try {
    return fn();
  } finally {
    exitTfliteLogFilter();
  }
}

async function getVisionWasm() {
  if (!cachedVisionWasmPromise) {
    cachedVisionWasmPromise = loadMediaPipeVision()
      .then(({ FilesetResolver }) => FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT))
      .catch((err) => {
        cachedVisionWasmPromise = null;
        throw err;
      });
  }
  return cachedVisionWasmPromise;
}

async function getMediaPipeFaceLandmarker(
  preferGpu: boolean,
  onProgress?: (progress: number, statusLabel: string) => void,
  runningMode: 'VIDEO' | 'IMAGE' = 'VIDEO'
): Promise<{ landmarker: FaceLandmarker; delegate: 'GPU' | 'CPU' } | null> {
  const cached = runningMode === 'VIDEO' ? cachedFaceLandmarkerVideo : cachedFaceLandmarkerImage;
  if (cached && cached.requestedGpu === preferGpu) return cached;
  if (cached) {
    try {
      cached.landmarker.close();
    } catch {
      // ignore close errors
    }
    if (runningMode === 'VIDEO') {
      cachedFaceLandmarkerVideo = null;
      lastFaceLandmarkerVideoTsMs = 0;
    } else {
      cachedFaceLandmarkerImage = null;
    }
  }

  return withSuppressedTfliteInfoLogs(async () => {
    try {
      onProgress?.(0.03, 'MediaPipe FaceLandmarker (dudak & konuşmacı) yükleniyor...');
      const vision = await getVisionWasm();
      const { FaceLandmarker } = await loadMediaPipeVision();

      const tryCreate = async (delegate: 'GPU' | 'CPU') =>
        await FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: FACE_LANDMARKER_MODEL_URL,
            delegate,
          },
          runningMode,
          numFaces: 4,
          minFaceDetectionConfidence: 0.42,
          minFacePresenceConfidence: 0.42,
          minTrackingConfidence: 0.42,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: false,
        });

      const store = (landmarker: FaceLandmarker, delegate: 'GPU' | 'CPU') => {
        const entry = { landmarker, delegate, requestedGpu: preferGpu };
        if (runningMode === 'VIDEO') cachedFaceLandmarkerVideo = entry;
        else cachedFaceLandmarkerImage = entry;
        return entry;
      };

      if (preferGpu) {
        try {
          const landmarker = await tryCreate('GPU');
          return store(landmarker, 'GPU');
        } catch {
          // Fall back to CPU cleanly
        }
      }

      const landmarker = await tryCreate('CPU');
      return store(landmarker, 'CPU');
    } catch {
      return null;
    }
  });
}

async function getMediaPipeFaceDetector(
  preferGpu: boolean,
  onProgress?: (progress: number, statusLabel: string) => void
): Promise<{ detector: FaceDetector; delegate: 'GPU' | 'CPU' } | null> {
  if (cachedMediaPipeDetector && cachedMediaPipeDetector.requestedGpu === preferGpu) {
    return cachedMediaPipeDetector;
  }
  if (cachedMediaPipeDetector) {
    try {
      cachedMediaPipeDetector.detector.close();
    } catch {
      // ignore close errors
    }
    cachedMediaPipeDetector = null;
  }

  return withSuppressedTfliteInfoLogs(async () => {
    try {
      onProgress?.(0.05, 'MediaPipe BlazeFace sinirsel yüz modeli yükleniyor...');
      const vision = await getVisionWasm();
      const { FaceDetector } = await loadMediaPipeVision();

      const tryCreate = async (delegate: 'GPU' | 'CPU') => {
        return await FaceDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: BLAZEFACE_MODEL_URL,
            delegate,
          },
          runningMode: 'IMAGE',
          minDetectionConfidence: 0.46,
          minSuppressionThreshold: 0.35,
        });
      };

      if (preferGpu) {
        try {
          const detector = await tryCreate('GPU');
          cachedMediaPipeDetector = { detector, delegate: 'GPU', requestedGpu: preferGpu };
          return cachedMediaPipeDetector;
        } catch {
          // Fall back to CPU/WASM delegate cleanly
        }
      }

      const detector = await tryCreate('CPU');
      cachedMediaPipeDetector = { detector, delegate: 'CPU', requestedGpu: preferGpu };
      return cachedMediaPipeDetector;
    } catch {
      return null;
    }
  });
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

function rectOverlapMinRatio(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const minA = Math.min(a.w * a.h, b.w * b.h);
  return minA > 0 ? (ix * iy) / minA : 0;
}

// Compute forehead-compensated frame-to-frame lip luminance delta (fallback when FaceLandmarker wasn't available on a distant face)
function computeMouthRegionMotion(
  curRgba: Uint8ClampedArray,
  prevRgba: Uint8ClampedArray | null,
  w: number,
  h: number,
  box: RawFaceRect
): number {
  if (!prevRgba) return 0.15;

  const hasMouthKp = typeof box.mouthX === 'number' && typeof box.mouthY === 'number';
  const mCx = hasMouthKp ? box.mouthX! : box.x + box.w * 0.5;
  const mCy = hasMouthKp ? box.mouthY! : box.y + box.h * 0.74;
  const halfW = Math.max(0.014, box.w * 0.24);
  const halfH = Math.max(0.014, box.h * 0.14);

  const x0 = Math.max(1, Math.floor((mCx - halfW) * w));
  const x1 = Math.min(w - 2, Math.ceil((mCx + halfW) * w));
  const y0 = Math.max(1, Math.floor((mCy - halfH) * h));
  const y1 = Math.min(h - 2, Math.ceil((mCy + halfH) * h));

  // Forehead baseline cancels out head-nod / camera-pan luminance shifts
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
  const isolatedLipMotion = Math.max(0, avgMouth - headMotionBaseline * 0.72);
  return clamp(isolatedLipMotion / 16, 0, 1);
}

function isSpeechActiveAtTime(tSec: number, captions: CaptionWord[]): boolean {
  if (captions.length === 0) return true;
  return captions.some((w) => !w.cut && tSec >= w.startTime - 0.14 && tSec <= w.endTime + 0.2);
}

export function resolveCameraSmoothingParams(
  smoothing: CameraTrackSmoothing,
  overrides?: Partial<CameraSmoothingParams>
): CameraSmoothingParams & {
  cutDistanceThreshold: number;
  switchConfirmSec: number;
  speakerDecisionMode: SpeakerDecisionMode;
  ignoreHeadNodding: boolean;
  pathSolver: CameraPathSolver;
} {
  const base = SMOOTHING_PRESET_PARAMS[smoothing] ?? SMOOTHING_PRESET_PARAMS.balanced;
  const rawMode = overrides?.speakerDecisionMode ?? base.speakerDecisionMode ?? 'hybrid';
  const speakerDecisionMode: SpeakerDecisionMode =
    rawMode === 'diarization_priority' || rawMode === 'visual_lips' ? rawMode : 'hybrid';
  return {
    alpha: clamp(overrides?.alpha ?? base.alpha, 0.05, 0.8),
    deadzone: clamp(overrides?.deadzone ?? base.deadzone, 0.005, 0.14),
    maxPanSpeed: clamp(overrides?.maxPanSpeed ?? base.maxPanSpeed, 0.1, 1.8),
    speakerHoldSec: clamp(overrides?.speakerHoldSec ?? base.speakerHoldSec, 0.5, 5.0),
    verticalHeadroom: clamp(overrides?.verticalHeadroom ?? base.verticalHeadroom, 0.22, 0.48),
    cutDistanceThreshold: clamp(
      overrides?.cutDistanceThreshold ?? base.cutDistanceThreshold ?? 0.22,
      0.08,
      0.45
    ),
    switchConfirmSec: clamp(
      overrides?.switchConfirmSec ?? base.switchConfirmSec ?? 0.85,
      0.25,
      2.5
    ),
    speakerDecisionMode,
    ignoreHeadNodding: overrides?.ignoreHeadNodding ?? base.ignoreHeadNodding ?? true,
    pathSolver: (overrides?.pathSolver ?? base.pathSolver) === 'l1' ? 'l1' : 'rules',
  };
}

/**
 * Suppresses false speech triggers caused by a listener nodding, turning, or
 * shaking their head while keeping their mouth mostly closed.
 */
export function computeHeadNoddingDamping(
  headMotion: number,
  fromLandmarker: boolean,
  lipActivity: number
): number {
  if (headMotion <= 0.045) return 1.0;
  if (!fromLandmarker) {
    // Pixel-diff mouth fallback spikes whenever the whole head translates/nods
    return clamp(1 - (headMotion - 0.045) * 4.2, 0.14, 1.0);
  }
  // With FaceLandmarker: nodding without sustained strong lip articulation gets damped
  if (lipActivity >= 0.48) return 0.92;
  if (headMotion > 0.085 && lipActivity < 0.34) {
    return clamp(1 - (headMotion - 0.085) * 2.4, 0.38, 0.9);
  }
  return clamp(1 - (headMotion - 0.045) * 1.1, 0.72, 1.0);
}

export interface SpeakerSwitchDecisionInput {
  mode: SpeakerDecisionMode;
  ignoreHeadNodding: boolean;
  holdExpired: boolean;
  currentScore: number;
  challengerScore: number;
  challengerHeadMotion: number;
  diarizationAvailable: boolean;
  diarizedMatchesCurrent: boolean;
  diarizedMatchesChallenger: boolean;
}

/**
 * Broadcast-grade speaker-switch gate:
 * - Honors speaker diarization as a primary decision authority when enabled.
 * - Protects the active speaker while they are still talking so nodding or
 *   head-moving listeners never steal the camera mid-sentence.
 */
export function evaluateSpeakerSwitchCandidate(
  input: SpeakerSwitchDecisionInput
): { allowChallenge: boolean; speedMultiplier: number } {
  const {
    mode,
    ignoreHeadNodding,
    holdExpired,
    currentScore,
    challengerScore,
    challengerHeadMotion,
    diarizationAvailable,
    diarizedMatchesCurrent,
    diarizedMatchesChallenger,
  } = input;

  if (!holdExpired) {
    return { allowChallenge: false, speedMultiplier: 1 };
  }

  // 1. Diarization-Priority Mode: transcript speaker separation drives camera switches
  if (mode === 'diarization_priority' && diarizationAvailable) {
    if (diarizedMatchesCurrent) {
      return { allowChallenge: false, speedMultiplier: 1 };
    }
    if (diarizedMatchesChallenger) {
      return { allowChallenge: true, speedMultiplier: 1.35 };
    }
    // Pause / unattributed moment between turns -> hold steady on current speaker
    return { allowChallenge: false, speedMultiplier: 1 };
  }

  // 2. Hybrid Mode (Voice Diarization + Lip Articulation)
  if (mode === 'hybrid' && diarizationAvailable) {
    if (diarizedMatchesCurrent) {
      // Locked speaker's voice is STILL active in diarization -> reject nodding/reacting listeners!
      const extremeOverride =
        !ignoreHeadNodding && currentScore < 0.1 && challengerScore >= 0.68;
      return { allowChallenge: extremeOverride, speedMultiplier: 0.7 };
    }
    if (diarizedMatchesChallenger) {
      // Diarized voice clearly shifted to the challenger -> responsive confirmation
      const confirmed = challengerScore >= 0.16 || currentScore < 0.22;
      return { allowChallenge: confirmed, speedMultiplier: 1.35 };
    }
  }

  // 3. Visual Lip Articulation + Head-Nod Rejection + Active-Speaker Protection
  if (ignoreHeadNodding) {
    // Listener is nodding/turning head without overwhelming mouth articulation -> ignore!
    if (challengerHeadMotion > 0.13 && challengerScore < 0.58) {
      return { allowChallenge: false, speedMultiplier: 1 };
    }
    // Current speaker is STILL actively talking -> never jump away for minor reactions/nods!
    const currentStillTalking = currentScore >= 0.28;
    if (currentStillTalking) {
      const overwhelmingTakeover =
        challengerScore - currentScore >= 0.28 &&
        challengerScore >= 0.54 &&
        challengerHeadMotion <= 0.12;
      return { allowChallenge: overwhelmingTakeover, speedMultiplier: 0.85 };
    }
  }

  const strongLead = challengerScore - currentScore >= 0.14 && challengerScore >= 0.3;
  return { allowChallenge: strongLead, speedMultiplier: 1 };
}

/**
 * Decides whether a camera shift between two targets should be a smooth cinema PAN
 * (targets are close) or a crisp broadcast CUT (targets are far apart).
 */
export function classifySpeakerTransition(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  cutDistanceThreshold = 0.22
): 'pan' | 'cut' {
  const dist = Math.hypot(toX - fromX, (toY - fromY) * 0.65);
  return dist > cutDistanceThreshold ? 'cut' : 'pan';
}

/**
 * Suppresses brief A -> B -> A speaker flip-flop islands shorter than `minDwellSec`
 * inside a continuous shot. Keeps legitimate speaker turns while destroying micro-bounces.
 */
export function suppressFlipFlopSpeakerIslands(
  times: number[],
  speakerIds: Array<number | null>,
  minDwellSec: number
): Array<number | null> {
  const n = speakerIds.length;
  if (n < 3 || minDwellSec <= 0) return [...speakerIds];
  const out = [...speakerIds];

  // Iteratively collapse brief runs flanked by the SAME speaker (or shorter than minDwellSec)
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && out[j + 1] === out[i]) j++;
      const runDur =
        (j + 1 < n ? times[j + 1] : times[j]) - times[i];
      const leftId = i > 0 ? out[i - 1] : null;
      const rightId = j + 1 < n ? out[j + 1] : null;

      if (leftId !== null && rightId !== null && leftId === rightId && out[i] !== leftId && runDur < minDwellSec) {
        for (let k = i; k <= j; k++) out[k] = leftId;
        changed = true;
      } else if (i > 0 && j < n - 1 && out[i] !== null && runDur < minDwellSec * 0.55) {
        // Ultra-short transient spike between two speakers -> absorb into preceding locked speaker
        for (let k = i; k <= j; k++) out[k] = leftId;
        changed = true;
      }
      i = j + 1;
    }
    if (!changed) break;
  }
  return out;
}

/**
 * Minimum-jerk quintic S-curve easing (6u^5 - 15u^4 + 10u^3).
 * Guarantees zero velocity and zero acceleration at both u=0 and u=1,
 * matching fluid-head cinema tripod pan ergonomics (Grundmann L1 / AutoFlip).
 */
export function quinticEaseInOut(u: number): number {
  const t = clamp(u, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Offline look-ahead speaker onset anticipation.
 * Because face-tracking scans run offline over the full shot, once a speaker
 * switch A -> B is confirmed after the anti-flip-flop streak, we back-date
 * the switch by up to `maxAnticipateFrames` when B's lip/voice score was
 * already beating A — eliminating confirmation lag so the camera lands on
 * the new speaker's first syllable instead of half a second late.
 */
export function anticipateSpeakerTransitions(
  times: number[],
  speakerIds: Array<number | null>,
  getScore: (localIdx: number, speakerId: number) => number,
  maxAnticipateFrames = 2
): Array<number | null> {
  const n = speakerIds.length;
  if (n < 3 || maxAnticipateFrames <= 0) return [...speakerIds];
  const out = [...speakerIds];

  for (let i = 1; i < n; i++) {
    const prevId = out[i - 1];
    const nextId = out[i];
    if (prevId === null || nextId === null || prevId === nextId) continue;

    // Count how long the previous run has lasted so we never collapse a short valid hold
    let prevRunStart = i - 1;
    while (prevRunStart > 0 && out[prevRunStart - 1] === prevId) prevRunStart--;
    const prevRunLen = i - prevRunStart;
    const maxShift = Math.min(maxAnticipateFrames, Math.max(0, prevRunLen - 2));

    let shift = 0;
    for (let step = 1; step <= maxShift; step++) {
      const idx = i - step;
      if (times[i] - times[idx] > 0.65) break;
      const incomingScore = getScore(idx, nextId);
      const outgoingScore = getScore(idx, prevId);
      if (incomingScore >= outgoingScore + 0.05 && incomingScore >= 0.24) {
        shift = step;
      } else {
        break;
      }
    }

    for (let s = 1; s <= shift; s++) {
      out[i - s] = nextId;
    }
  }

  return out;
}

/**
 * Google AutoFlip-inspired broadcast camera path stabilizer:
 * 1. Splits strictly at `isSceneCut` (never bleeds across hard edits or speaker camera cuts).
 * 2. Applies a 5-point median pre-filter to destroy single-frame ML detection spikes.
 * 3. Stationary Tripod-Lock: if 80% of the subject's positions stay inside the seated/talking-head
 *    envelope, LOCKS the camera 100% still at the robust median — ZERO micro-jitter / ZERO zırlama!
 * 4. Moving Subject Hysteresis Deadband: if the subject genuinely walks, stays still inside
 *    `±deadzone` and glides with critically-damped velocity clamp (NO backward-pass wobble!).
 * 5. Constant Per-Segment Zoom: eliminates frame-to-frame zoom popping (1.0 <-> 1.12 <-> 1.24).
 */
export function resmoothFocalTrack(
  raw: CameraTrackKeyframe[],
  smoothing: CameraTrackSmoothing,
  overrides?: Partial<CameraSmoothingParams>,
  aspectRatio: AspectRatio = '9:16'
): CameraTrackKeyframe[] {
  if (raw.length === 0) return [];
  const cfg = resolveCameraSmoothingParams(smoothing, overrides);
  const headroomY = aspectRatio === '9:16' || aspectRatio === '4:5' ? cfg.verticalHeadroom : 0.42;

  if (raw.length === 1) {
    const kf = raw[0];
    const nx = Number(clamp(kf.targetNormX ?? 0.5, 0.06, 0.94).toFixed(4));
    const ny = Number(clamp(kf.targetNormY ?? headroomY, 0.1, 0.86).toFixed(4));
    return [
      {
        ...kf,
        targetNormX: nx,
        targetNormY: ny,
        focalX: Number(clamp((0.5 - nx) * 2.0, -1, 1).toFixed(3)),
        focalY: Number(clamp((headroomY - ny) * 2.0, -1, 1).toFixed(3)),
      },
    ];
  }

  // 1. Split into continuous camera segments at every hard cut / speaker cut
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
  const outSplitTopX = new Array<number | undefined>(raw.length);
  const outSplitTopY = new Array<number | undefined>(raw.length);
  const outSplitBotX = new Array<number | undefined>(raw.length);
  const outSplitBotY = new Array<number | undefined>(raw.length);

  // Stationary tripod-lock envelope scales naturally with user's deadzone setting
  const tripodExcursionX = Math.max(0.085, cfg.deadzone * 2.25);
  const tripodExcursionY = Math.max(0.075, cfg.deadzone * 2.05);

  // dt-normalized smooth critically-damped follow with soft continuous deadband
  // (eliminates start-stop stair-stepping AND ensures camera cleanly re-centers when subject pauses)
  const followAxisSmooth = (
    targets: number[],
    times: number[],
    deadzone: number,
    maxSpeed: number
  ): number[] => {
    const n = targets.length;
    const out = new Array<number>(n);
    if (n === 0) return out;
    let cam = targets[0];
    let vel = 0;
    out[0] = cam;
    // Convert per-0.25s alpha into continuous rate constant so behavior is identical at any sample rate
    const baseRate = Math.max(0.6, -Math.log(Math.max(0.05, 1 - cfg.alpha)) / 0.25);
    for (let k = 1; k < n; k++) {
      const dt = clamp(times[k] - times[k - 1], 0.05, 0.85);
      const err = targets[k] - cam;
      const absErr = Math.abs(err);
      // Soft continuous gain: tiny creep (0.14x) inside deadzone gently re-centers stationary subjects
      // instead of leaving them permanently stuck off-center; smoothly ramps to 1.0x outside deadzone.
      const dzRatio = deadzone > 0.001 ? clamp(absErr / deadzone, 0, 1.5) : 1;
      const softGain =
        dzRatio < 1 ? 0.14 + 0.86 * dzRatio * dzRatio * (3 - 2 * dzRatio) : 1.0;
      const desiredVel = clamp(err * baseRate * softGain, -maxSpeed, maxSpeed);
      // Critically-damped velocity smoothing prevents abrupt acceleration snaps
      const maxAccel = maxSpeed * 3.4;
      const dv = clamp(desiredVel - vel, -maxAccel * dt, maxAccel * dt);
      vel += dv;
      // Never overshoot the target
      const step = vel * dt;
      if (Math.sign(step) === Math.sign(err) && Math.abs(step) > absErr) {
        cam = targets[k];
        vel = 0;
      } else {
        cam += step;
      }
      out[k] = cam;
    }
    return out;
  };

  // L1-optimal path (opt-in): still, constant-speed pan or eased move, never
  // chasing detector noise. Slack is how far the subject may sit from the
  // crop centre before the camera has to move.
  const useL1 = cfg.pathSolver === 'l1';
  const l1SlackX = Math.max(0.035, cfg.deadzone * 1.4);
  const l1SlackY = Math.max(0.03, cfg.deadzone * 1.3);
  const solveAxisL1 = (targets: number[], slack: number, min: number, max: number) =>
    solveL1CameraPathWithCuts(targets, {
      slack,
      min,
      max,
      jumpThreshold: Math.max(0.12, cfg.cutDistanceThreshold),
    });

  for (const seg of segments) {
    const len = seg.end - seg.start + 1;
    const segRawX = new Array<number>(len);
    const segRawY = new Array<number>(len);
    const segRawZ = new Array<number>(len);
    const segTimes = new Array<number>(len);

    for (let k = 0; k < len; k++) {
      const kf = raw[seg.start + k];
      segTimes[k] = kf.time;
      segRawX[k] = clamp(kf.targetNormX ?? 0.5, 0.06, 0.94);
      segRawY[k] = clamp(kf.targetNormY ?? headroomY, 0.1, 0.86);
      segRawZ[k] = clamp(kf.zoom || 1.0, 0.58, 1.6);
    }

    // 2. Median outlier pre-filter (window 5) removes single-frame ML bounding-box spikes
    const cleanX = new Array<number>(len);
    const cleanY = new Array<number>(len);
    for (let k = 0; k < len; k++) {
      const wLo = Math.max(0, k - 2);
      const wHi = Math.min(len - 1, k + 2);
      cleanX[k] = medianOf(segRawX.slice(wLo, wHi + 1));
      cleanY[k] = medianOf(segRawY.slice(wLo, wHi + 1));
    }

    // 3. Constant per-segment zoom (eliminates frame-to-frame zoom popping)
    const segZoom = Number(clamp(medianOf(segRawZ), 0.58, 1.48).toFixed(3));

    // Smooth optional 2-up split pane coordinates per segment so split panes never jitter
    const hasSplit = raw[seg.start].splitTopX != null && raw[seg.start].splitBottomX != null;
    if (hasSplit) {
      const stxArr = new Array<number>(len);
      const styArr = new Array<number>(len);
      const sbxArr = new Array<number>(len);
      const sbyArr = new Array<number>(len);
      for (let k = 0; k < len; k++) {
        const kf = raw[seg.start + k];
        stxArr[k] = clamp(kf.splitTopX ?? 0.27, 0.08, 0.92);
        styArr[k] = clamp(kf.splitTopY ?? 0.36, 0.12, 0.84);
        sbxArr[k] = clamp(kf.splitBottomX ?? 0.73, 0.08, 0.92);
        sbyArr[k] = clamp(kf.splitBottomY ?? 0.36, 0.12, 0.84);
      }
      const medStx = medianOf(stxArr);
      const medSty = medianOf(styArr);
      const medSbx = medianOf(sbxArr);
      const medSby = medianOf(sbyArr);
      for (let k = 0; k < len; k++) {
        const idx = seg.start + k;
        outSplitTopX[idx] = Number(medStx.toFixed(4));
        outSplitTopY[idx] = Number(medSty.toFixed(4));
        outSplitBotX[idx] = Number(medSbx.toFixed(4));
        outSplitBotY[idx] = Number(medSby.toFixed(4));
      }
    }

    // 4. AutoFlip Stationary Tripod-Lock check (independent for X and Y)
    // CRITICAL: If this segment includes a smooth close-range speaker PAN (activeSpeakerId changed
    // without a hard cut), do NOT Tripod-Lock across both speakers — glide smoothly between them!
    const distinctSpeakersInSeg = new Set<number>();
    for (let k = 0; k < len; k++) {
      const spk = raw[seg.start + k].activeSpeakerId;
      if (typeof spk === 'number') distinctSpeakersInSeg.add(spk);
    }
    const hasCloseSpeakerPan = distinctSpeakersInSeg.size > 1;

    const sortedX = [...cleanX].sort((a, b) => a - b);
    const sortedY = [...cleanY].sort((a, b) => a - b);
    const excursionX = percentileOf(sortedX, 0.9) - percentileOf(sortedX, 0.1);
    const excursionY = percentileOf(sortedY, 0.9) - percentileOf(sortedY, 0.1);
    const lockX = !hasCloseSpeakerPan && (excursionX <= tripodExcursionX || len <= 3);
    const lockY = !hasCloseSpeakerPan && (excursionY <= tripodExcursionY || len <= 3);
    const medianX = medianOf(sortedX);
    const medianY = medianOf(sortedY);

    if (hasCloseSpeakerPan) {
      interface SpeakerRun {
        startK: number;
        endK: number;
        speakerId: number | null;
      }
      const runs: SpeakerRun[] = [];
      let rStart = 0;
      for (let k = 1; k < len; k++) {
        const curSpk = raw[seg.start + k].activeSpeakerId ?? null;
        const prevSpk = raw[seg.start + k - 1].activeSpeakerId ?? null;
        if (curSpk !== prevSpk && curSpk !== null && prevSpk !== null) {
          runs.push({ startK: rStart, endK: k - 1, speakerId: prevSpk });
          rStart = k;
        }
      }
      runs.push({
        startK: rStart,
        endK: len - 1,
        speakerId: raw[seg.start + rStart].activeSpeakerId ?? null,
      });

      const runBaseX = new Array<number>(len);
      const runBaseY = new Array<number>(len);

      for (const run of runs) {
        const rLen = run.endK - run.startK + 1;
        const rCleanX = cleanX.slice(run.startK, run.endK + 1);
        const rCleanY = cleanY.slice(run.startK, run.endK + 1);
        const rTimes = segTimes.slice(run.startK, run.endK + 1);
        const rSortedX = [...rCleanX].sort((a, b) => a - b);
        const rSortedY = [...rCleanY].sort((a, b) => a - b);
        const rExcX = percentileOf(rSortedX, 0.9) - percentileOf(rSortedX, 0.1);
        const rExcY = percentileOf(rSortedY, 0.9) - percentileOf(rSortedY, 0.1);
        const rMedX = medianOf(rSortedX);
        const rMedY = medianOf(rSortedY);
        const rLockX = rExcX <= tripodExcursionX || rLen <= 4;
        const rLockY = rExcY <= tripodExcursionY || rLen <= 4;

        const smoothRX = useL1
          ? solveAxisL1(rCleanX, l1SlackX, 0.06, 0.94)
          : rLockX
            ? new Array<number>(rLen).fill(rMedX)
            : followAxisSmooth(rCleanX, rTimes, cfg.deadzone, cfg.maxPanSpeed);
        const smoothRY = useL1
          ? solveAxisL1(rCleanY, l1SlackY, 0.1, 0.86)
          : rLockY
            ? new Array<number>(rLen).fill(rMedY)
            : followAxisSmooth(rCleanY, rTimes, cfg.deadzone * 1.1, cfg.maxPanSpeed * 0.65);

        for (let m = 0; m < rLen; m++) {
          runBaseX[run.startK + m] = smoothRX[m];
          runBaseY[run.startK + m] = smoothRY[m];
        }
      }

      for (let k = 0; k < len; k++) {
        outX[seg.start + k] = runBaseX[k];
        outY[seg.start + k] = runBaseY[k];
      }

      // Apply minimum-jerk quintic S-curve pan across each speaker boundary
      for (let r = 0; r < runs.length - 1; r++) {
        const leftRun = runs[r];
        const rightRun = runs[r + 1];
        const fromX = runBaseX[leftRun.endK];
        const fromY = runBaseY[leftRun.endK];
        const toX = runBaseX[rightRun.startK];
        const toY = runBaseY[rightRun.startK];
        const dist = Math.hypot(toX - fromX, (toY - fromY) * 0.65);
        if (dist < 0.006) continue;

        const tSwitch = raw[seg.start + rightRun.startK].time;
        const panDur = clamp(0.45 + dist * 1.85, 0.48, 0.88);
        const leftMidT =
          (raw[seg.start + leftRun.startK].time + raw[seg.start + leftRun.endK].time) * 0.5;
        const rightMidT =
          (raw[seg.start + rightRun.startK].time + raw[seg.start + rightRun.endK].time) * 0.5;
        const tPanStart = Math.max(leftMidT, tSwitch - panDur * 0.35);
        const tPanEnd = Math.min(rightMidT, tSwitch + panDur * 0.65);
        const actualDur = Math.max(0.18, tPanEnd - tPanStart);

        for (let k = leftRun.startK; k <= rightRun.endK; k++) {
          const t = raw[seg.start + k].time;
          if (t < tPanStart || t > tPanEnd) continue;
          const u = clamp((t - tPanStart) / actualDur, 0, 1);
          const ease = quinticEaseInOut(u);
          outX[seg.start + k] = fromX + (toX - fromX) * ease;
          outY[seg.start + k] = fromY + (toY - fromY) * ease;
        }
      }
    } else {
      const segOutX = useL1
        ? solveAxisL1(cleanX, l1SlackX, 0.06, 0.94)
        : lockX
          ? new Array<number>(len).fill(medianX)
          : followAxisSmooth(cleanX, segTimes, cfg.deadzone, cfg.maxPanSpeed);
      const segOutY = useL1
        ? solveAxisL1(cleanY, l1SlackY, 0.1, 0.86)
        : lockY
          ? new Array<number>(len).fill(medianY)
          : followAxisSmooth(cleanY, segTimes, cfg.deadzone * 1.1, cfg.maxPanSpeed * 0.65);

      for (let k = 0; k < len; k++) {
        outX[seg.start + k] = segOutX[k];
        outY[seg.start + k] = segOutY[k];
      }
    }

    for (let k = 0; k < len; k++) {
      outZ[seg.start + k] = segZoom;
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
      zoom: Number(clamp(outZ[idx], 0.58, 1.5).toFixed(3)),
      splitTopX: outSplitTopX[idx] ?? kf.splitTopX,
      splitTopY: outSplitTopY[idx] ?? kf.splitTopY,
      splitBottomX: outSplitBotX[idx] ?? kf.splitBottomX,
      splitBottomY: outSplitBotY[idx] ?? kf.splitBottomY,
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

/**
 * Coarse loudness from the asset's waveform peaks at a source time. The peaks
 * cover the whole file, so the index comes from the source time over the
 * file's duration (not the clip's).
 */
function getWaveformEnergyAtTime(asset: MediaAsset, srcSec: number): number {
  const wf = asset.waveform;
  if (!wf || wf.length === 0) return 0.5;
  const safeDur = Math.max(0.05, asset.duration || 0);
  const centerIdx = clamp(Math.floor((srcSec / safeDur) * wf.length), 0, wf.length - 1);
  // Local ±0.12s RMS energy prevents single-sample waveform dips from killing speech gating
  const radius = Math.max(1, Math.round((0.12 / safeDur) * wf.length));
  const lo = Math.max(0, centerIdx - radius);
  const hi = Math.min(wf.length - 1, centerIdx + radius);
  let sumSq = 0;
  let n = 0;
  for (let i = lo; i <= hi; i++) {
    const v = clamp(wf[i], 0, 1);
    sumSq += v * v;
    n++;
  }
  const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
  // Soft noise-floor gate: quiet room tone (<0.08) collapses near 0 so silent smiles/yawns don't steal focus
  return clamp((rms - 0.06) / 0.58, 0, 1);
}

// Extract normalized face boxes + exact Mouth Aspect Ratio (MAR) + ARKit blendshape jaw articulation
function detectWithFaceLandmarker(
  landmarker: FaceLandmarker,
  canvas: HTMLCanvasElement,
  videoTimestampMs?: number
): RawFaceRect[] {
  const aspect = canvas.width / Math.max(1, canvas.height);
  const res =
    videoTimestampMs != null
      ? landmarker.detectForVideo(canvas, videoTimestampMs)
      : landmarker.detect(canvas);
  const landmarksList = res.faceLandmarks || [];
  const blendshapesList = res.faceBlendshapes || [];
  const faces: RawFaceRect[] = [];

  for (let i = 0; i < landmarksList.length; i++) {
    const lms = landmarksList[i];
    if (!lms || lms.length < 310) continue;

    let minX = 1;
    let maxX = 0;
    let minY = 1;
    let maxY = 0;
    for (let p = 0; p < lms.length; p++) {
      const lx = lms[p].x;
      const ly = lms[p].y;
      if (lx < minX) minX = lx;
      if (lx > maxX) maxX = lx;
      if (ly < minY) minY = ly;
      if (ly > maxY) maxY = ly;
    }

    const nx = clamp(minX, 0, 0.96);
    const ny = clamp(minY, 0, 0.96);
    const nw = clamp(maxX - minX, 0.025, 1 - nx);
    const nh = clamp(maxY - minY, 0.035, 1 - ny);

    // MediaPipe FaceMesh inner lips (#13 upper inner, #14 lower inner, #78 left corner, #308 right corner)
    const upperLip = lms[13];
    const lowerLip = lms[14];
    const leftMouth = lms[78];
    const rightMouth = lms[308];
    const leftEye = lms[33];
    const rightEye = lms[263];
    const noseTip = lms[1];

    const mouthW = Math.max(0.004, Math.hypot(rightMouth.x - leftMouth.x, rightMouth.y - leftMouth.y));
    const mouthH = Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y);
    const mar = clamp(mouthH / mouthW, 0, 1.2);

    const mouthX = clamp((upperLip.x + lowerLip.x) * 0.5, 0, 1);
    const mouthY = clamp((upperLip.y + lowerLip.y) * 0.5, 0, 1);
    const eyeY = clamp((leftEye.y + rightEye.y) * 0.5, 0.08, 0.88);
    // Horizontal head/gaze yaw (-1 = looking viewer-left, +1 = looking viewer-right) for Rule-of-Thirds lead room
    const eyeCenterX = (leftEye.x + rightEye.x) * 0.5;
    const eyeSpan = Math.max(0.015, Math.abs(rightEye.x - leftEye.x));
    const gazeYaw = noseTip ? clamp((noseTip.x - eyeCenterX) / (eyeSpan * 0.5), -1, 1) : 0;

    // ARKit blendshapes directly separate real talking from smiling/nodding!
    let jawBlend = 0;
    const bs = blendshapesList[i]?.categories;
    if (bs && bs.length > 0) {
      let jawOpen = 0;
      let mouthArtic = 0;
      for (const c of bs) {
        if (c.categoryName === 'jawOpen') jawOpen = c.score;
        else if (
          c.categoryName === 'mouthFunnel' ||
          c.categoryName === 'mouthPucker' ||
          c.categoryName === 'mouthLowerDownLeft' ||
          c.categoryName === 'mouthLowerDownRight' ||
          c.categoryName === 'mouthUpperUpLeft' ||
          c.categoryName === 'mouthUpperUpRight'
        ) {
          mouthArtic += c.score * 0.22;
        }
      }
      jawBlend = clamp(jawOpen * 1.15 + mouthArtic, 0, 1);
    }

    faces.push({
      x: nx,
      y: ny,
      w: nw,
      h: nh,
      mouthX,
      mouthY,
      eyeY,
      mouthOpenRatio: mar,
      jawBlendshape: jawBlend,
      gazeYaw,
      confidence: 0.96,
      fromLandmarker: true,
      geometry: landmarkGeometry(lms, aspect) ?? undefined,
    });
  }

  return faces;
}

interface TrackletObservation {
  trackId: number;
  face: DetectedFaceBox;
  cx: number;
  cy: number;
  eyeY: number;
  h: number;
  mar: number;
  jaw: number;
  gazeYaw: number;
  headMotion: number;
  mouthMotion: number;
  fromLandmarker: boolean;
  rawSpeakSignal: number;
  /** Talking-face score (lip modulation in step with the soundtrack); set when frames are dense enough. */
  talkingScore?: number;
}

interface FrameObservation {
  time: number;
  clipId: string;
  isVisualCut: boolean;
  speechActive: boolean;
  audioEnergy: number;
  /** Fine-grained soundtrack loudness at this frame (0..1), when the decoded audio is known. */
  audioLevel: number | null;
  observations: TrackletObservation[];
}

/** Dense sampling rate ceiling (legacy default for chooseScanStep without explicit targetFps). */
export const DENSE_SCAN_FPS = 15;
/** Fast scan sampling rate: ~2.5x fewer frames, ideal for single-speaker & general framing. */
export const FAST_SCAN_FPS = 6;
/** Accurate active-speaker scan rate: stays inside the 0.12s syllable lip-sync window while cutting 33% of frames vs 15 FPS. */
export const ACCURATE_SCAN_FPS = 10;
/** Most frames a dense scan looks at; longer timelines are sampled more thinly. */
export const MAX_DENSE_SCAN_FRAMES = 9000;

/** Choose the optimal sequential scan FPS for the requested tracking mode and speed preset. */
export function resolveScanFps(
  trackingMode: Exclude<CameraTrackMode, 'off'>,
  scanSpeed: FaceTrackingScanSpeed = 'auto'
): number {
  if (scanSpeed === 'fast') return FAST_SCAN_FPS;
  if (scanSpeed === 'accurate') return ACCURATE_SCAN_FPS;
  // Smart Auto: fast 6 FPS for pure face framing, 10 FPS syllable-sync for active speaker
  return trackingMode === 'face' ? FAST_SCAN_FPS : ACCURATE_SCAN_FPS;
}

/** Adaptive BlazeFace re-search interval so steady single-speaker shots skip redundant 3x tile passes. */
export function resolveAdaptiveSearchInterval(
  scanSpeed: FaceTrackingScanSpeed,
  steadySingleFaceChecks: number
): number {
  if (scanSpeed === 'accurate') return SEARCH_EVERY_FRAMES;
  if (scanSpeed === 'fast') return 14;
  return steadySingleFaceChecks >= 2 ? 12 : SEARCH_EVERY_FRAMES;
}

/**
 * Strip heavy duplicated `faces[]` arrays from dense raw keyframes and thin redundant
 * steady-state samples (>5 Hz) so React state, Undo history, and autosave stay lightweight
 * while preserving live camera smoothing slider re-computation.
 */
export function compactRawFocalTrack(
  rawKeyframes: CameraTrackKeyframe[],
  minSpacingSec = 0.2
): CameraTrackKeyframe[] {
  if (rawKeyframes.length === 0) return [];
  const out: CameraTrackKeyframe[] = [];
  for (let i = 0; i < rawKeyframes.length; i++) {
    const kf = rawKeyframes[i];
    const isFirst = i === 0;
    const isLast = i === rawKeyframes.length - 1;
    const prev = out.length > 0 ? out[out.length - 1] : null;
    const speakerChanged = prev != null && kf.activeSpeakerId !== prev.activeSpeakerId;
    const layoutChanged = prev != null && kf.verticalLayout !== prev.verticalLayout;
    const dt = prev != null ? kf.time - prev.time : Infinity;
    if (isFirst || isLast || kf.isSceneCut || speakerChanged || layoutChanged || dt >= minSpacingSec - 1e-4) {
      out.push({ ...kf, faces: [] });
    }
  }
  return out;
}

/** Gap between scanned frames: 1/targetFps when frames are decoded in order, sparse spacing otherwise. */
export function chooseScanStep(totalDurSec: number, dense: boolean, targetFps?: number): number {
  if (dense) {
    const fps = targetFps && targetFps > 0 ? targetFps : DENSE_SCAN_FPS;
    return Math.max(1 / fps, totalDurSec / MAX_DENSE_SCAN_FRAMES);
  }
  return Math.max(0.2, Math.min(0.4, totalDurSec / 155));
}

/** Source time shown by a clip at timeline time tSec (speed, ramps, reverse and freeze applied). */
export function clipSourceTime(clip: TimelineClip, tSec: number): number {
  const local = tSec - clip.startTime;
  return clip.frozenAt != null
    ? clip.frozenAt
    : clip.reversed
      ? Math.max(0, clip.sourceOffset + (clip.duration - local) * clip.speed)
      : clip.sourceOffset + computeSpeedRampTime(local, clip.duration, clip.speed, clip.speedRamp);
}

export interface FaceScanTelemetry {
  decoderMode: ScanHardwareMode | 'seek';
  demuxer: ScanDemuxerMode | 'video-seek';
  mlDelegate: 'GPU' | 'CPU';
  currentFrame: number;
  totalFrames: number;
  fps: number;
  etaSec: number | null;
}

export interface FaceTrackingScanParams {
  clips: TimelineClip[];
  assets: Map<string, MediaAsset>;
  mediaElements: Map<string, HTMLVideoElement | HTMLImageElement>;
  captions: CaptionWord[];
  speakers?: SpeakerProfile[];
  trackingMode: Exclude<CameraTrackMode, 'off'>;
  smoothing: CameraTrackSmoothing;
  smoothingParams?: Partial<CameraSmoothingParams>;
  /** Scan speed preset: 'auto' (adaptive), 'fast' (~6 FPS), or 'accurate' (~10 FPS lip-sync). */
  scanSpeed?: FaceTrackingScanSpeed;
  aspectRatio?: AspectRatio;
  preferGpu?: boolean;
  autoSplitWideDuo?: boolean;
  onProgress?: (progress: number, statusLabel: string, telemetry?: FaceScanTelemetry) => void;
  lang?: 'tr' | 'en';
  /**
   * Decoded 16 kHz mono audio of an asset, when the app has it. Gives the
   * talking-face score a loudness curve fine enough to line lips up with sound.
   */
  audioForAsset?: (assetId: string) => { pcm16: Int16Array; sampleRate?: number } | null;
  /** Decode frames in order with WebCodecs (default true). */
  denseScan?: boolean;
  /**
   * True while the player is playing. The scan then works in short slices
   * between painted frames, so the player keeps its own frame rate.
   */
  isPreviewPlaying?: () => boolean;
  /** Stops the scan; the promise then rejects with an AbortError. */
  signal?: AbortSignal;
}

export interface FaceTrackingScanResult {
  keyframes: CameraTrackKeyframe[];
  rawKeyframes: CameraTrackKeyframe[];
  /** False when the framing follows the cursor instead of faces. */
  tracksFaces: boolean;
  detectedFaceFrames: number;
  totalSampledFrames: number;
  maxSimultaneousFaces: number;
  autoSplitFrames: number;
  engineLabel: string;
  /** People found, identified across shots, with per-frame positions and mouth movement. */
  faceIndex: FaceIndex;
  /** True when the scan used a hidden copy of the media (the preview was left alone). */
  usedHiddenScanVideo: boolean;
  /** Frames per second actually scanned. */
  scanFps: number;
  /** True when frames were decoded in order (WebCodecs) rather than by seeking. */
  sequentialDecode: boolean;
  /** True when MediaPipe AI inference ran inside the dedicated background Web Worker. */
  usedMlWorker: boolean;
  /** Frames on which the extra face search (BlazeFace + tiles) ran. */
  extraSearchFrames: number;
  /** Wall-clock seconds the whole scan took. */
  scanSeconds: number;
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Face scan cancelled', 'AbortError');
}

export async function scanVideoForFaceAndSpeakerTracking(
  params: FaceTrackingScanParams
): Promise<FaceTrackingScanResult> {
  const {
    clips,
    assets,
    mediaElements,
    captions,
    speakers = [],
    trackingMode,
    smoothing,
    smoothingParams,
    scanSpeed = 'auto',
    aspectRatio = '9:16',
    preferGpu = true,
    autoSplitWideDuo = false,
    onProgress,
    lang = 'tr',
    audioForAsset,
    denseScan = true,
    isPreviewPlaying,
    signal,
  } = params;
  const pacer = createScanPacer({ isBusy: isPreviewPlaying });
  const scanStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const resolvedSmooth = resolveCameraSmoothingParams(smoothing, smoothingParams);
  const isVerticalFormat = aspectRatio === '9:16' || aspectRatio === '4:5';
  const headroomY = isVerticalFormat ? resolvedSmooth.verticalHeadroom : 0.42;

  const v1Clips = clips
    .filter((c) => c.trackId === 'V1' && (c.type === 'video' || c.type === 'image'))
    .sort((a, b) => a.startTime - b.startTime);

  if (v1Clips.length === 0) {
    throw new Error('Yüz takibi için V1 kanalında en az bir video veya görsel klip olmalıdır.');
  }

  // Dedicated Screen Recording / Cursor Tracking mode (adapted from claude-shorts compute_reframe.py)
  if (trackingMode === 'cursor') {
    const cursorRes = await scanTimelineForCursorTracking({
      clips: v1Clips,
      assets,
      lang,
      onProgress,
      signal,
    });
    const scanSeconds =
      Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - scanStartedAt) / 100) / 10;
    return {
      keyframes: cursorRes.keyframes,
      rawKeyframes: cursorRes.rawKeyframes,
      tracksFaces: false,
      detectedFaceFrames: 0,
      totalSampledFrames: cursorRes.samplesCount,
      maxSimultaneousFaces: 0,
      autoSplitFrames: 0,
      engineLabel: lang === 'tr' ? 'Ekran / İmleç Takibi' : 'Screen / Cursor Track',
      faceIndex: {
        people: [],
        samples: [],
        stepSec: 0.4,
        scannedAt: Date.now(),
        identityMethod: 'geometry',
      },
      usedHiddenScanVideo: true,
      scanFps: 2.5,
      sequentialDecode: false,
      usedMlWorker: false,
      extraSearchFrames: 0,
      scanSeconds,
    };
  }

  const totalDur = Math.max(
    0.5,
    v1Clips.reduce((acc, c) => Math.max(acc, c.startTime + c.duration), 0)
  );

  // Decode frames in order in a worker where the browser can (WebCodecs), so
  // the scan can look at 15 frames a second: enough to see lips form syllables.
  // Otherwise seek a hidden <video> at the old sparse spacing.
  const seqSources = new Map<string, SequentialFrameSource>();
  let activeMlWorker: FaceAnalysisWorkerClient | null = null;
  const ownedScanVideos: HTMLVideoElement[] = [];
  const closeScanResources = () => {
    activeMlWorker?.close();
    activeMlWorker = null;
    seqSources.forEach((src) => src.close());
    ownedScanVideos.forEach(closeScanVideo);
  };
  /** For the setup steps, which run before the scan loop's own cleanup is in place. */
  const stopSetupIfCancelled = () => {
    if (!signal?.aborted) return;
    closeScanResources();
    throwIfCancelled(signal);
  };
  if (denseScan) {
    const videoAssetIds = Array.from(
      new Set(v1Clips.filter((c) => c.type === 'video' && !c.reversed).map((c) => c.assetId))
    );
    for (const id of videoAssetIds) {
      const a = assets.get(id);
      if (!a || a.type !== 'video') continue;
      const src: Blob | string | undefined = a.file ?? a.url;
      if (!src) continue;
      onProgress?.(0.02, lang === 'tr' ? 'Video kod çözücü hazırlanıyor…' : 'Preparing the video decoder…');
      const source = await SequentialFrameSource.open(src).catch(() => null);
      if (source) seqSources.set(id, source);
      stopSetupIfCancelled();
    }
  }
  const usesSequential = (clip: TimelineClip) => clip.type === 'video' && !clip.reversed && seqSources.has(clip.assetId);
  const dense =
    seqSources.size > 0 && v1Clips.every((c) => c.type === 'image' || usesSequential(c));
  if (seqSources.size > 0 && !dense) {
    // Mixed timeline: keep one spacing for every clip.
    seqSources.forEach((src) => src.close());
    seqSources.clear();
  }
  const targetFps = resolveScanFps(trackingMode, scanSpeed);
  const stepSec = chooseScanStep(totalDur, dense, targetFps);
  const scanFps = Number((1 / stepSec).toFixed(2));

  // Fine loudness curves for the talking-face score.
  const envelopes = new Map<string, AudioEnvelope>();
  if (audioForAsset) {
    for (const id of new Set(v1Clips.map((c) => c.assetId))) {
      try {
        const pcm = audioForAsset(id);
        if (pcm && pcm.pcm16.length > 0) envelopes.set(id, buildAudioEnvelope(pcm.pcm16, pcm.sampleRate ?? 16000, 100));
      } catch {
        // no fine audio for this asset
      }
    }
  }

  const sampleTimes: number[] = [];
  for (let k = 0; k * stepSec < totalDur; k++) {
    sampleTimes.push(Number((k * stepSec).toFixed(3)));
  }
  if (sampleTimes[sampleTimes.length - 1] < totalDur - 0.12) {
    sampleTimes.push(Number((totalDur - 0.05).toFixed(2)));
  }

  // Dynamic aspect-preserving scan canvas kept GPU-accelerated (no willReadFrequently!) so
  // ImageBitmap -> offCanvas -> WebGL2 MediaPipe stays on GPU without CPU roundtrips.
  let scanW = 640;
  let scanH = 360;
  let dominantSrcAspect = 16 / 9;
  const offCanvas = document.createElement('canvas');
  offCanvas.width = scanW;
  offCanvas.height = scanH;
  const ctx = offCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D bağlamı başlatılamadı.');
  }
  // Tiny 1/4-scale canvas dedicated to CPU pixel readback for cut detection & mouth luminance fallback
  // (160x90 = 16x fewer pixels than 640x360, eliminating 921 KB/frame GPU->CPU stalls).
  let motionW = Math.max(80, Math.round(scanW / 4));
  let motionH = Math.max(80, Math.round(scanH / 4));
  const motionCanvas = document.createElement('canvas');
  motionCanvas.width = motionW;
  motionCanvas.height = motionH;
  const motionCtx = motionCanvas.getContext('2d', { willReadFrequently: true });
  const tileCanvas = document.createElement('canvas');
  tileCanvas.width = 360;
  tileCanvas.height = 360;
  const tileCtx = tileCanvas.getContext('2d');

  // Prefer the dedicated background ML Web Worker so all MediaPipe WebGL2/WASM work
  // runs completely off the main player/UI thread and is 100% freed on worker.terminate().
  const needBlendshapes = trackingMode === 'active_speaker';
  onProgress?.(
    0.04,
    lang === 'tr'
      ? 'Arka plan yapay zeka yüz motoru hazırlanıyor…'
      : 'Starting background AI face engine…'
  );
  const mlWorker = await FaceAnalysisWorkerClient.open({
    preferGpu,
    trackingMode,
    needBlendshapes,
  }).catch(() => null);
  activeMlWorker = mlWorker;
  stopSetupIfCancelled();

  // Main-thread fallback ONLY if the background ML worker could not initialize
  const landmarkerObj = mlWorker
    ? null
    : await getMediaPipeFaceLandmarker(preferGpu, onProgress, 'VIDEO');
  let cropLandmarkerObj: { landmarker: FaceLandmarker; delegate: 'GPU' | 'CPU' } | null = null;
  const mp = mlWorker ? null : await getMediaPipeFaceDetector(preferGpu, onProgress);
  const nativeDetector = !mlWorker && !landmarkerObj && !mp ? createNativeFaceDetector() : null;
  if (!mlWorker && !landmarkerObj && !mp && !nativeDetector) {
    seqSources.forEach((src) => src.close());
    throw new Error('Yüz algılama modeli yüklenemedi. Sayfayı yenileyip tekrar deneyin.');
  }

  const engineLabel = mlWorker
    ? `${mlWorker.info.engineLabel.replace(/\)$/, ' · Worker)')}`
    : landmarkerObj
      ? mp
        ? `FaceLandmarker + BlazeFace (${landmarkerObj.delegate})`
        : `MediaPipe FaceLandmarker (${landmarkerObj.delegate})`
      : mp
        ? `MediaPipe BlazeFace (${mp.delegate})`
        : 'Tarayıcı FaceDetector';

  // Scan a hidden copy of each video so the preview is never seeked or frozen.
  // Skip opening duplicate <video> decoders for assets already decoded sequentially via WebCodecs;
  // lazily open on-demand only if a sequential frame ever fails.
  const scanVideos = new Map<string, HTMLVideoElement>();
  const savedVideoTimes = new Map<HTMLVideoElement, number>();
  const ensureFallbackScanVideo = async (assetId: string): Promise<HTMLVideoElement | null> => {
    const existing = scanVideos.get(assetId);
    if (existing) return existing;
    const el = mediaElements.get(assetId);
    if (!(el instanceof HTMLVideoElement)) return null;
    const asset = assets.get(assetId);
    const hidden = await openScanVideo(el.currentSrc || el.src || asset?.url || '', el.crossOrigin);
    if (hidden) {
      scanVideos.set(assetId, hidden);
      ownedScanVideos.push(hidden);
      return hidden;
    }
    scanVideos.set(assetId, el);
    savedVideoTimes.set(el, el.currentTime);
    return el;
  };
  for (const c of v1Clips) {
    if (usesSequential(c) || scanVideos.has(c.assetId)) continue;
    await ensureFallbackScanVideo(c.assetId);
    stopSetupIfCancelled();
  }
  const usedHiddenScanVideo =
    (ownedScanVideos.length > 0 || seqSources.size > 0) && savedVideoTimes.size === 0;

  // Identity across shots: appearance embedding of face crops (+ landmark shape).
  const imageEmbedder = mlWorker ? null : await getMediaPipeImageEmbedder(preferGpu);
  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = 112;
  cropCanvas.height = 112;
  const cropCtx = mlWorker ? null : cropCanvas.getContext('2d');
  const trackInfo = new Map<
    number,
    { frames: number[]; geoSum: number[] | null; geoN: number; app: number[][]; lastEmbedTime: number; bestArea: number; thumb?: string }
  >();
  const rawTrackSamples: RawTrackSample[] = [];

  // =========================================================================
  // PASS 1: Scan frames, detect faces, associate persistent tracklets per shot
  // =========================================================================
  const frames: FrameObservation[] = [];
  let prevRgba: Uint8ClampedArray | null = null;
  let prevClipId: string | null = null;
  let detectedFaceFrames = 0;
  let maxSimultaneousFaces = 0;

  interface ActiveTrackletState {
    trackId: number;
    cx: number;
    cy: number;
    w: number;
    h: number;
    lastSeenTime: number;
    lastMar: number;
    lastJaw: number;
    lastYaw: number;
  }

  let activeTracklets: ActiveTrackletState[] = [];
  // Kalman + Hungarian association (ByteTrack style). Every detection the
  // detectors return may start a track: their own thresholds already filter
  // weak faces. activeTracklets keeps the last *observed* box per track for
  // lip and head-motion deltas; the tracker owns identity.
  const tracker = new FaceTracker({ highScore: 0, lowScore: 0, minHits: 1, maxLostSec: 0.95 });

  // Scan canvas size for a medium: its own aspect ratio, never squashed.
  const scanSizeFor = (asset: MediaAsset, mediaEl: HTMLVideoElement | HTMLImageElement) => {
    const natW =
      mediaEl instanceof HTMLVideoElement
        ? mediaEl.videoWidth || asset.width || 1280
        : mediaEl.naturalWidth || asset.width || 1280;
    const natH =
      mediaEl instanceof HTMLVideoElement
        ? mediaEl.videoHeight || asset.height || 720
        : mediaEl.naturalHeight || asset.height || 720;
    const aspect = clamp(natW / Math.max(1, natH), 0.35, 3.0);
    const w = aspect >= 1 ? 640 : Math.max(180, Math.round((640 * aspect) / 2) * 2);
    const h = aspect >= 1 ? Math.max(180, Math.round((640 / aspect) / 2) * 2) : 640;
    return { aspect, w, h };
  };

  // Plan every frame first, so the decoder worker gets its whole list in order.
  interface ScanPlanEntry {
    tSec: number;
    clip: TimelineClip;
    asset: MediaAsset;
    mediaEl: HTMLVideoElement | HTMLImageElement;
    srcTime: number;
    size: { aspect: number; w: number; h: number };
    sequential: boolean;
  }
  const plan: ScanPlanEntry[] = [];
  for (const tSec of sampleTimes) {
    // Where two clips touch, the time belongs to the one that starts there.
    const clip =
      v1Clips.find((c) => tSec >= c.startTime && tSec < c.startTime + c.duration) ??
      v1Clips.find((c) => tSec >= c.startTime && tSec <= c.startTime + c.duration);
    if (!clip) continue;
    const asset = assets.get(clip.assetId);
    if (!asset) continue;
    const mediaEl = scanVideos.get(asset.id) ?? mediaElements.get(asset.id);
    if (!mediaEl) continue;
    const rawSrc = clipSourceTime(clip, tSec);
    const srcTime =
      mediaEl instanceof HTMLVideoElement
        ? Math.min(Math.max(0, (mediaEl.duration || rawSrc) - 0.04), Math.max(0, rawSrc))
        : 0;
    plan.push({ tSec, clip, asset, mediaEl, srcTime, size: scanSizeFor(asset, mediaEl), sequential: usesSequential(clip) });
  }
  // One request per run of consecutive frames from the same file and size.
  for (let i = 0; i < plan.length; ) {
    const e = plan[i];
    let j = i;
    const times: number[] = [];
    while (
      j < plan.length &&
      plan[j].sequential &&
      plan[j].asset.id === e.asset.id &&
      plan[j].size.w === e.size.w &&
      plan[j].size.h === e.size.h
    ) {
      times.push(plan[j].srcTime);
      j++;
    }
    if (times.length > 0) seqSources.get(e.asset.id)!.request(times, e.size.w, e.size.h);
    i = Math.max(j, i + 1);
  }
  let sequentialFrames = 0;
  let lastProgressAt = 0;
  let smoothedScanFps = 0;
  const scanLoopStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const firstSeqInfo = seqSources.values().next().value?.info;
  const activeDecoderMode: ScanHardwareMode | 'seek' = firstSeqInfo ? firstSeqInfo.decoderMode : 'seek';
  const activeDemuxer: ScanDemuxerMode | 'video-seek' = firstSeqInfo ? firstSeqInfo.demuxer : 'video-seek';
  const activeMlDelegate: 'GPU' | 'CPU' =
    mlWorker?.info.delegate ?? landmarkerObj?.delegate ?? mp?.delegate ?? 'CPU';
  // Extra face search schedule (see faceSearchSchedule.ts).
  let framesSinceSearch = Number.POSITIVE_INFINITY;
  let lastSearchAdded = 0;
  let searchRuns = 0;
  let steadySingleFaceChecks = 0;
  let mlWorkerReopened = false;
  let workerVideoTsMs = 0;

  const scanVideoBaseTsMs = lastFaceLandmarkerVideoTsMs + 1000;

  // Cancelling closes the workers, which answers any frame being waited for.
  const onCancel = () => {
    activeMlWorker?.close();
    seqSources.forEach((src) => src.close());
  };
  signal?.addEventListener('abort', onCancel, { once: true });

  try {
    for (let i = 0; i < plan.length; i++) {
      throwIfCancelled(signal);
      const { tSec, clip, asset, mediaEl, srcTime } = plan[i];

      // A face model that crashed or stopped answering is replaced once, on the
      // CPU. Carrying on without it would save "no faces" as the result.
      if (activeMlWorker?.broken) {
        activeMlWorker.close();
        activeMlWorker = null;
        if (!mlWorkerReopened) {
          mlWorkerReopened = true;
          activeMlWorker = await FaceAnalysisWorkerClient.open({
            preferGpu: false,
            trackingMode,
            needBlendshapes,
          }).catch(() => null);
          throwIfCancelled(signal);
        }
        if (!activeMlWorker) {
          throw new Error(
            lang === 'tr'
              ? 'Yüz algılama modeli yanıt vermeyi bıraktı. Sayfayı yenileyip yeniden dene.'
              : 'The face model stopped responding. Reload the page and try again.'
          );
        }
      }
      if (!activeMlWorker) {
        await pacer.checkpoint();
      }

      const clipChanged = clip.id !== prevClipId;
      if (clipChanged) {
        prevRgba = null;
        prevClipId = clip.id;
        activeTracklets = [];
        tracker.reset();
        steadySingleFaceChecks = 0;
      }

      // Match offCanvas dimensions to the actual clip's natural aspect ratio (never stretch non-16:9 media)
      dominantSrcAspect = plan[i].size.aspect;
      const nextScanW = plan[i].size.w;
      const nextScanH = plan[i].size.h;
      if (nextScanW !== scanW || nextScanH !== scanH) {
        scanW = nextScanW;
        scanH = nextScanH;
        offCanvas.width = scanW;
        offCanvas.height = scanH;
        motionW = Math.max(80, Math.round(scanW / 4));
        motionH = Math.max(80, Math.round(scanH / 4));
        motionCanvas.width = motionW;
        motionCanvas.height = motionH;
        prevRgba = null;
      }

      let workerBitmap: ImageBitmap | null = null;
      let drewSequential = false;
      if (plan[i].sequential) {
        const fr = await seqSources.get(asset.id)!.take();
        if (signal?.aborted) {
          fr.bitmap?.close();
          throwIfCancelled(signal);
        }
        if (fr.bitmap) {
          drewSequential = true;
          sequentialFrames++;
          if (activeMlWorker) {
            // Zero-copy transfer directly from WebCodecs worker -> ML worker (no main-thread draw!)
            workerBitmap = fr.bitmap;
          } else {
            ctx.clearRect(0, 0, scanW, scanH);
            try {
              ctx.drawImage(fr.bitmap, 0, 0, scanW, scanH);
            } catch {
              drewSequential = false;
            }
            fr.bitmap.close();
          }
        }
      }
      if (drewSequential) {
        // frame already ready (either as workerBitmap or on offCanvas)
      } else if (mediaEl instanceof HTMLVideoElement) {
        const seekEl = (await ensureFallbackScanVideo(asset.id)) ?? mediaEl;
        // A hidden copy can wait for the real frame; the live element keeps the old short wait.
        await seekVideo(seekEl, srcTime, savedVideoTimes.has(seekEl) ? 160 : 1500);

        if (activeMlWorker) {
          try {
            workerBitmap = await createImageBitmap(seekEl, {
              resizeWidth: scanW,
              resizeHeight: scanH,
            });
          } catch {
            ctx.clearRect(0, 0, scanW, scanH);
            try {
              ctx.drawImage(seekEl, 0, 0, scanW, scanH);
              workerBitmap = await createImageBitmap(offCanvas);
            } catch {
              continue;
            }
          }
        } else {
          ctx.clearRect(0, 0, scanW, scanH);
          try {
            ctx.drawImage(seekEl, 0, 0, scanW, scanH);
          } catch {
            continue;
          }
        }
      } else if (mediaEl instanceof HTMLImageElement) {
        if (activeMlWorker) {
          try {
            workerBitmap = await createImageBitmap(mediaEl, {
              resizeWidth: scanW,
              resizeHeight: scanH,
            });
          } catch {
            ctx.clearRect(0, 0, scanW, scanH);
            try {
              ctx.drawImage(mediaEl, 0, 0, scanW, scanH);
              workerBitmap = await createImageBitmap(offCanvas);
            } catch {
              continue;
            }
          }
        } else {
          ctx.clearRect(0, 0, scanW, scanH);
          try {
            ctx.drawImage(mediaEl, 0, 0, scanW, scanH);
          } catch {
            continue;
          }
        }
      }

      const searchEveryFrames = resolveAdaptiveSearchInterval(scanSpeed, steadySingleFaceChecks);
      let curRgba: Uint8ClampedArray | null = null;
      let curRgbaW = motionW;
      let curRgbaH = motionH;
      let frameCutDelta = 0;
      let rawFaces: RawFaceRect[] = [];
      let workerMouthMotions: number[] | null = null;

      if (activeMlWorker && workerBitmap) {
        const nextTs = Math.max(workerVideoTsMs + 1, Math.round(tSec * 1000) + 1);
        workerVideoTsMs = nextTs;
        try {
          const wRes = await activeMlWorker.analyzeFrame({
            bitmap: workerBitmap,
            width: scanW,
            height: scanH,
            videoTsMs: nextTs,
            clipChanged,
            trackingMode,
            framesSinceSearch,
            lastSearchAdded,
            searchEveryFrames,
          });
          frameCutDelta = wRes.frameCutDelta;
          rawFaces = wRes.rawFaces;
          workerMouthMotions = wRes.mouthMotions;
          if (wRes.ranSearch) {
            searchRuns++;
            framesSinceSearch = 0;
            lastSearchAdded = wRes.lastSearchAdded;
            if (rawFaces.length === 1 && wRes.lastSearchAdded === 0) {
              steadySingleFaceChecks++;
            } else {
              steadySingleFaceChecks = 0;
            }
          } else if (wRes.searchCouldHelpFlag) {
            framesSinceSearch++;
          } else {
            lastSearchAdded = 0;
            if (rawFaces.length >= 2) steadySingleFaceChecks = 0;
          }
        } catch {
          // Single-frame worker error -> skip cleanly
          rawFaces = [];
        }
      } else {
        if (motionCtx) {
          motionCtx.drawImage(offCanvas, 0, 0, motionW, motionH);
          curRgba = motionCtx.getImageData(0, 0, motionW, motionH).data;
        } else {
          curRgba = ctx.getImageData(0, 0, scanW, scanH).data;
          curRgbaW = scanW;
          curRgbaH = scanH;
        }
        frameCutDelta = computeFrameCutDelta(curRgba, prevRgba, curRgbaW, curRgbaH);
        await pacer.checkpoint();

        // 1. Primary: MediaPipe FaceLandmarker in VIDEO mode (landmark-guided tracking + real lip blendshapes)
        if (landmarkerObj) {
          const videoTsMs = Math.max(
            lastFaceLandmarkerVideoTsMs + 1,
            scanVideoBaseTsMs + Math.round(tSec * 1000)
          );
          lastFaceLandmarkerVideoTsMs = videoTsMs;
          try {
            rawFaces = withSuppressedTfliteInfoLogsSync(() =>
              detectWithFaceLandmarker(landmarkerObj.landmarker, offCanvas, videoTsMs)
            );
          } catch {
            // fall through cleanly to BlazeFace
          }
        }

        await pacer.checkpoint();

        // 2. Supplement / Fallback: BlazeFace full frame + aspect-safe tiles for wide/distant speakers,
        //    then refine any BlazeFace-only face with IMAGE-mode FaceLandmarker on a padded crop so ALL
        //    speakers get equal-scale lip blendshapes without disturbing the main VIDEO tracker state.
        const searchInput = {
          trackingMode,
          landmarkerFaces: rawFaces.length,
          landmarkerAvailable: Boolean(landmarkerObj),
          clipChanged,
          frameDelta: frameCutDelta,
          framesSinceSearch,
          lastSearchAdded,
          searchEveryFrames,
        };
        const runSearch = Boolean(mp) && shouldRunFaceSearch(searchInput);
        if (mp && searchCouldHelp(searchInput) && !runSearch) framesSinceSearch++;
        if (!searchCouldHelp(searchInput)) {
          lastSearchAdded = 0;
          if (rawFaces.length >= 2) steadySingleFaceChecks = 0;
        }
      if (mp && runSearch) {
        searchRuns++;
        framesSinceSearch = 0;
        const facesBeforeSearch = rawFaces.length;
        try {
          const mapDetections = (
            dets: ReturnType<FaceDetector['detect']>['detections'],
            srcX: number,
            srcY: number,
            srcW: number,
            srcH: number,
            canvasW: number,
            canvasH: number
          ): RawFaceRect[] =>
            (dets || [])
              .filter((d) => d.boundingBox && d.boundingBox.width > 8 && d.boundingBox.height > 8)
              .map((d) => {
                const bb = d.boundingBox!;
                const nx = clamp((srcX + (bb.originX / canvasW) * srcW) / scanW, 0, 0.96);
                const ny = clamp((srcY + (bb.originY / canvasH) * srcH) / scanH, 0, 0.96);
                const nw = clamp(((bb.width / canvasW) * srcW) / scanW, 0.025, 1 - nx);
                const nh = clamp(((bb.height / canvasH) * srcH) / scanH, 0.035, 1 - ny);
                const mouthKp = d.keypoints && d.keypoints.length > 3 ? d.keypoints[3] : undefined;
                const score = d.categories?.[0]?.score ?? 0.85;
                return {
                  x: nx,
                  y: ny,
                  w: nw,
                  h: nh,
                  mouthX: mouthKp
                    ? clamp((srcX + mouthKp.x * srcW) / scanW, 0, 1)
                    : nx + nw * 0.5,
                  mouthY: mouthKp
                    ? clamp((srcY + mouthKp.y * srcH) / scanH, 0, 1)
                    : ny + nh * 0.74,
                  confidence: score,
                };
              });

          const refineWithLandmarker = async (cand: RawFaceRect): Promise<RawFaceRect> => {
            if (!landmarkerObj || !tileCtx) return cand;
            try {
              if (!cropLandmarkerObj) {
                cropLandmarkerObj = await getMediaPipeFaceLandmarker(preferGpu, undefined, 'IMAGE');
              }
              if (!cropLandmarkerObj) return cand;
              const facePxW = cand.w * scanW;
              const facePxH = cand.h * scanH;
              const cropSide = Math.max(96, Math.min(Math.min(scanW, scanH), Math.max(facePxW, facePxH) * 2.1));
              const cxPx = (cand.x + cand.w * 0.5) * scanW;
              const cyPx = (cand.y + cand.h * 0.5) * scanH;
              const sx = clamp(cxPx - cropSide * 0.5, 0, Math.max(0, scanW - cropSide));
              const sy = clamp(cyPx - cropSide * 0.5, 0, Math.max(0, scanH - cropSide));
              if (tileCanvas.width !== 320 || tileCanvas.height !== 320) {
                tileCanvas.width = 320;
                tileCanvas.height = 320;
              }
              tileCtx.clearRect(0, 0, 320, 320);
              tileCtx.drawImage(offCanvas, sx, sy, cropSide, cropSide, 0, 0, 320, 320);
              const subFaces = withSuppressedTfliteInfoLogsSync(() =>
                detectWithFaceLandmarker(cropLandmarkerObj!.landmarker, tileCanvas)
              );
              if (subFaces.length > 0) {
                // Pick the landmarked face closest to the center of our padded crop
                const bestSub = [...subFaces].sort(
                  (a, b) =>
                    Math.hypot(a.x + a.w * 0.5 - 0.5, a.y + a.h * 0.5 - 0.5) -
                    Math.hypot(b.x + b.w * 0.5 - 0.5, b.y + b.h * 0.5 - 0.5)
                )[0];
                return {
                  ...bestSub,
                  x: clamp((sx + bestSub.x * cropSide) / scanW, 0, 0.96),
                  y: clamp((sy + bestSub.y * cropSide) / scanH, 0, 0.96),
                  w: clamp((bestSub.w * cropSide) / scanW, 0.025, 1),
                  h: clamp((bestSub.h * cropSide) / scanH, 0.035, 1),
                  mouthX:
                    bestSub.mouthX != null
                      ? clamp((sx + bestSub.mouthX * cropSide) / scanW, 0, 1)
                      : cand.mouthX,
                  mouthY:
                    bestSub.mouthY != null
                      ? clamp((sy + bestSub.mouthY * cropSide) / scanH, 0, 1)
                      : cand.mouthY,
                  eyeY:
                    bestSub.eyeY != null
                      ? clamp((sy + bestSub.eyeY * cropSide) / scanH, 0.08, 0.88)
                      : undefined,
                };
              }
            } catch {
              // keep BlazeFace box
            }
            return cand;
          };

          const addUnique = async (cands: RawFaceRect[]) => {
            for (const cand of cands) {
              const dup = rawFaces.some((existing) => rectOverlapMinRatio(existing, cand) > 0.35);
              if (!dup && rawFaces.length < 6) {
                rawFaces.push(await refineWithLandmarker(cand));
              }
            }
          };

          const fullRes = withSuppressedTfliteInfoLogsSync(() => mp.detector.detect(offCanvas));
          await addUnique(mapDetections(fullRes.detections, 0, 0, scanW, scanH, scanW, scanH));

          if (tileCtx && scanW >= scanH && (rawFaces.length === 0 || (trackingMode === 'active_speaker' && rawFaces.length < 2))) {
            const tileW = Math.min(scanW, Math.max(Math.round(scanH * 1.0), Math.round(scanW * 0.56)));
            const tileRegions = [
              { sx: 0, sy: 0, sw: tileW, sh: scanH },
              { sx: Math.max(0, scanW - tileW), sy: 0, sw: tileW, sh: scanH },
            ];
            for (const reg of tileRegions) {
              const tw = 360;
              const th = Math.max(180, Math.round((360 * reg.sh) / Math.max(1, reg.sw)));
              if (tileCanvas.width !== tw || tileCanvas.height !== th) {
                tileCanvas.width = tw;
                tileCanvas.height = th;
              }
              tileCtx.clearRect(0, 0, tw, th);
              tileCtx.drawImage(offCanvas, reg.sx, reg.sy, reg.sw, reg.sh, 0, 0, tw, th);
              const tileRes = withSuppressedTfliteInfoLogsSync(() => mp.detector.detect(tileCanvas));
              await addUnique(
                mapDetections(tileRes.detections, reg.sx, reg.sy, reg.sw, reg.sh, tw, th)
              );
            }
          }
        } catch {
          // Ignore single-frame GPU context hiccup
        }
          lastSearchAdded = Math.max(0, rawFaces.length - facesBeforeSearch);
          if (rawFaces.length === 1 && lastSearchAdded === 0) {
            steadySingleFaceChecks++;
          } else {
            steadySingleFaceChecks = 0;
          }
        }

        await pacer.checkpoint();

        // 3. Fallback: Native browser FaceDetector
        if (rawFaces.length === 0 && nativeDetector) {
          try {
            const nativeBoxes = await nativeDetector.detect(offCanvas);
            if (nativeBoxes && nativeBoxes.length > 0) {
              rawFaces = nativeBoxes.slice(0, 6).map((b) => ({
                x: clamp(b.boundingBox.x / scanW, 0, 0.95),
                y: clamp(b.boundingBox.y / scanH, 0, 0.95),
                w: clamp(b.boundingBox.width / scanW, 0.03, 1),
                h: clamp(b.boundingBox.height / scanH, 0.04, 1),
                confidence: 0.9,
              }));
            }
          } catch {
            // ignore
          }
        }

        // Universal false-positive geometry filter (rejects tiny background artifacts / posters / implausible boxes)
        rawFaces = rawFaces.filter((f) => {
          const pxW = f.w * scanW;
          const pxH = f.h * scanH;
          const area = f.w * f.h;
          const trueAspect = pxW / Math.max(1, pxH);
          const minPx = f.fromLandmarker ? 14 : 18;
          if (pxW < minPx || pxH < minPx) return false;
          if (area < (f.fromLandmarker ? 0.0016 : 0.0024)) return false;
          if (trueAspect < 0.42 || trueAspect > 1.95) return false;
          return true;
        });

        // Filter out tiny background bystanders/posters when a prominent primary face exists
        if (rawFaces.length > 1) {
          const maxArea = Math.max(...rawFaces.map((f) => f.w * f.h));
          if (maxArea > 0.01) {
            rawFaces = rawFaces.filter((f) => f.w * f.h >= Math.max(0.0024, maxArea * 0.18));
          }
        }
      }

      // Prevent false visual cuts during brisk camera pans or hand waves when an existing face still overlaps!
      const hasContinuityFaceOverlap =
        !clipChanged &&
        activeTracklets.length > 0 &&
        rawFaces.some((f) =>
          activeTracklets.some(
            (tr) =>
              rectOverlapMinRatio(f, {
                x: tr.cx - tr.w * 0.5,
                y: tr.cy - tr.h * 0.5,
                w: tr.w,
                h: tr.h,
              }) > 0.35
          )
        );
      const isVisualCut =
        frames.length > 0 && (clipChanged || (frameCutDelta > 0.28 && !hasContinuityFaceOverlap));
      if (isVisualCut) {
        activeTracklets = [];
        tracker.reset();
      }

      const speechActive = isSpeechActiveAtTime(tSec, captions);
      const fineEnvelope = envelopes.get(asset.id);
      const audioLevel = fineEnvelope ? envelopeAt(fineEnvelope, srcTime, Math.max(0.03, stepSec / 2)) : null;
      const audioEnergy = audioLevel ?? getWaveformEnergyAtTime(asset, srcTime);

      // Prune stale tracklets (> 0.95s unseen)
      activeTracklets = activeTracklets.filter((tr) => tSec - tr.lastSeenTime <= 0.95);

      // Associate detected faces with persistent tracklets (Kalman-predicted, globally optimal match)
      const assignment = tracker.update(
        tSec,
        rawFaces.map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h, score: f.confidence }))
      );
      const workerEmbedReqs: WorkerEmbedCropRequest[] = [];
      const observations: TrackletObservation[] = [];

      for (let fi = 0; fi < rawFaces.length; fi++) {
        const f = rawFaces[fi];
        const assignedId = assignment.trackIds[fi];
        if (assignedId == null) continue;
        const cx = f.x + f.w * 0.5;
        const cy = f.y + f.h * 0.5;
        const eyeY =
          typeof f.eyeY === 'number'
            ? f.eyeY
            : clamp(f.y + f.h * (isVerticalFormat ? 0.36 : 0.42), 0.1, 0.86);

        const bestMatch: ActiveTrackletState | null =
          activeTracklets.find((tr) => tr.trackId === assignedId) ?? null;

        let tracklet: ActiveTrackletState;
        const curMar = f.mouthOpenRatio ?? 0;
        const curJaw = f.jawBlendshape ?? 0;
        const curYaw = f.gazeYaw ?? 0;
        let headMotion = 0;
        let lipArticulation = 0;
        const rawPixelMouthMotion = isVisualCut
          ? 0.12
          : workerMouthMotions != null
            ? (workerMouthMotions[fi] ?? 0.12)
            : curRgba
              ? computeMouthRegionMotion(curRgba, prevRgba, curRgbaW, curRgbaH, f)
              : 0.12;

        if (bestMatch) {
          tracklet = bestMatch;

          // Normalized per-frame head translation (nodding up/down, swaying left/right) + yaw turn speed
          const normFaceH = Math.max(0.05, f.h);
          headMotion =
            Math.hypot(cx - tracklet.cx, (cy - tracklet.cy) * 1.25) / normFaceH +
            Math.abs(curYaw - tracklet.lastYaw) * 0.45;

          if (f.fromLandmarker) {
            // Real temporal lip-change + openness separates active talking from a static open smile
            const dMar = Math.abs(curMar - tracklet.lastMar);
            const dJaw = Math.abs(curJaw - tracklet.lastJaw);
            lipArticulation = clamp(
              curMar * 1.45 + curJaw * 0.95 + dMar * 5.2 + dJaw * 3.4,
              0,
              1
            );
          } else {
            lipArticulation = isVisualCut ? 0.15 : rawPixelMouthMotion;
          }

          tracklet.cx = cx;
          tracklet.cy = cy;
          tracklet.w = f.w;
          tracklet.h = f.h;
          tracklet.lastSeenTime = tSec;
          tracklet.lastMar = curMar;
          tracklet.lastJaw = curJaw;
          tracklet.lastYaw = curYaw;
        } else {
          tracklet = {
            trackId: assignedId,
            cx,
            cy,
            w: f.w,
            h: f.h,
            lastSeenTime: tSec,
            lastMar: curMar,
            lastJaw: curJaw,
            lastYaw: curYaw,
          };
          activeTracklets.push(tracklet);

          lipArticulation = f.fromLandmarker
            ? clamp(curMar * 1.6 + curJaw * 1.1, 0, 1)
            : 0.18;
        }

        // Suppress false mouth/pixel motion spikes when a listener is merely nodding or turning their head
        const nodDamping = resolvedSmooth.ignoreHeadNodding
          ? computeHeadNoddingDamping(headMotion, Boolean(f.fromLandmarker), lipArticulation)
          : 1.0;

        // Fuse lip articulation with real audio speech activity (keep size bias very small so a closer silent face never drowns out the actual speaker)
        const audioGate = speechActive ? 0.7 + 0.3 * audioEnergy : 0.22 + 0.3 * audioEnergy;
        const sizeProminence = clamp(Math.sqrt(f.w * f.h) * 2.1, 0.12, 0.95);
        const pixelMouthMotion = resolvedSmooth.ignoreHeadNodding
          ? rawPixelMouthMotion * computeHeadNoddingDamping(headMotion, false, lipArticulation)
          : rawPixelMouthMotion;
        const rawSpeakSignal =
          trackingMode === 'active_speaker'
            ? clamp(lipArticulation * nodDamping * audioGate * 0.94 + sizeProminence * 0.06, 0.02, 1)
            : clamp(sizeProminence * 0.72 + f.confidence * 0.28, 0.1, 1);

        // Identity data for this track: frames seen, mouth movement, shape and appearance.
        const info =
          trackInfo.get(tracklet.trackId) ??
          { frames: [], geoSum: null, geoN: 0, app: [], lastEmbedTime: -Infinity, bestArea: 0 };
        trackInfo.set(tracklet.trackId, info);
        info.frames.push(frames.length);
        if (f.geometry) {
          if (!info.geoSum) info.geoSum = new Array<number>(f.geometry.length).fill(0);
          f.geometry.forEach((g, gi) => (info.geoSum![gi] += g));
          info.geoN++;
        }
        const area = f.w * f.h;
        const faceUsable = f.w * scanW >= 28 && f.h * scanH >= 28;
        const needEmbed = info.app.length < 3 && tSec - info.lastEmbedTime >= 0.6;
        const needThumb = area > info.bestArea * 1.15 || !info.thumb;
        if (faceUsable && (needThumb || needEmbed)) {
          if (activeMlWorker) {
            if (area > info.bestArea) info.bestArea = area;
            workerEmbedReqs.push({
              trackId: tracklet.trackId,
              x: f.x,
              y: f.y,
              w: f.w,
              h: f.h,
              needEmbed: needEmbed && activeMlWorker.info.hasEmbedder,
              needThumb,
            });
          } else if (cropCtx) {
            // Square crop around the face with a little margin.
            const side = Math.max(f.w * scanW, f.h * scanH) * 1.25;
            const sx = clamp((f.x + f.w / 2) * scanW - side / 2, 0, Math.max(0, scanW - side));
            const sy = clamp((f.y + f.h / 2) * scanH - side / 2, 0, Math.max(0, scanH - side));
            cropCtx.drawImage(offCanvas, sx, sy, side, side, 0, 0, 112, 112);
            if (imageEmbedder && needEmbed) {
              await pacer.checkpoint();
              try {
                const emb = withSuppressedTfliteInfoLogsSync(() => imageEmbedder.embed(cropCanvas)).embeddings[0]?.floatEmbedding;
                if (emb?.length) {
                  info.app.push(emb);
                  info.lastEmbedTime = tSec;
                }
              } catch {
                // skip this crop
              }
            }
            if (area > info.bestArea) {
              info.bestArea = area;
              try {
                info.thumb = cropCanvas.toDataURL('image/jpeg', 0.7);
              } catch {
                // tainted canvas: no thumbnail
              }
            }
          }
        }
        rawTrackSamples.push({ t: tSec, trackId: tracklet.trackId, x: f.x, y: f.y, w: f.w, h: f.h, mouth: lipArticulation * nodDamping });

        observations.push({
          trackId: tracklet.trackId,
          cx,
          cy,
          eyeY,
          h: f.h,
          mar: curMar,
          jaw: curJaw,
          gazeYaw: curYaw,
          headMotion,
          mouthMotion: pixelMouthMotion,
          fromLandmarker: Boolean(f.fromLandmarker),
          rawSpeakSignal,
          face: {
            id: tracklet.trackId,
            x: Number(f.x.toFixed(4)),
            y: Number(f.y.toFixed(4)),
            w: Number(f.w.toFixed(4)),
            h: Number(f.h.toFixed(4)),
            mouthX: f.mouthX != null ? Number(f.mouthX.toFixed(4)) : undefined,
            mouthY: f.mouthY != null ? Number(f.mouthY.toFixed(4)) : undefined,
            confidence: Number(f.confidence.toFixed(2)),
            speechScore: Number(rawSpeakSignal.toFixed(2)),
            isActiveSpeaker: false,
          },
        });
      }

      // Run face identity embeddings & thumbnails off-thread in the ML worker only when needed (~1-2% of frames)
      if (activeMlWorker && workerEmbedReqs.length > 0) {
        const cropResults = await activeMlWorker.embedCrops(workerEmbedReqs);
        for (const cr of cropResults) {
          const info = trackInfo.get(cr.trackId);
          if (!info) continue;
          if (cr.embedding?.length) {
            info.app.push(cr.embedding);
            info.lastEmbedTime = tSec;
          }
          if (cr.thumb) {
            info.thumb = cr.thumb;
          }
        }
      }

      if (observations.length > 0) {
        detectedFaceFrames++;
        maxSimultaneousFaces = Math.max(maxSimultaneousFaces, observations.length);
      }

      frames.push({
        // A clip's framing starts with the clip, not at the first frame looked at
        // in it: until then the previous clip's framing would stay on screen.
        time: clipChanged ? Math.min(tSec, clip.startTime) : tSec,
        clipId: clip.id,
        isVisualCut,
        speechActive,
        audioEnergy,
        audioLevel,
        observations,
      });

      // getImageData hands back a fresh buffer each frame, so no copy is needed.
      if (curRgba) prevRgba = curRgba;

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (onProgress && (now - lastProgressAt > pacer.progressIntervalMs() || i === plan.length - 1)) {
        lastProgressAt = now;
        const framesDone = i + 1;
        const elapsedSec = Math.max(0.001, (now - scanLoopStartMs) / 1000);
        const { fps, etaSec } = computeExportFpsAndEta({
          framesDone,
          totalFrames: plan.length,
          elapsedSec,
          prevFps: smoothedScanFps,
        });
        smoothedScanFps = fps;
        const pct = 0.08 + (framesDone / plan.length) * 0.86;
        const telemetry: FaceScanTelemetry = {
          decoderMode: activeDecoderMode,
          demuxer: activeDemuxer,
          mlDelegate: activeMlWorker?.info.delegate ?? activeMlDelegate,
          currentFrame: framesDone,
          totalFrames: plan.length,
          fps,
          etaSec,
        };
        onProgress(pct, `${engineLabel} · ${framesDone}/${plan.length} kare analiz edildi`, telemetry);
      }
    }
  } finally {
    // Release ALL workers, video decoders, canvases, and GPU/WASM ML models immediately
    // so RAM & VRAM return to the 60fps player the instant scanning finishes!
    signal?.removeEventListener('abort', onCancel);
    closeScanResources();
    disposeFaceTrackingModels();
    savedVideoTimes.forEach((origTime, vid) => {
      try {
        vid.currentTime = origTime;
      } catch {
        // Ignore seek errors
      }
    });
  }

  // The rest runs on the main thread: show the step and leave room to draw and cancel.
  onProgress?.(
    0.95,
    lang === 'tr' ? 'Aynı kişiye ait yüzler gruplanıyor…' : 'Grouping faces that belong to the same person…'
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const pause = async () => {
    // Browsers slow timers down to one a second in a hidden tab, and nobody is watching.
    if (!document.hidden) await pacer.checkpoint();
    throwIfCancelled(signal);
  };

  // Talking-face score per track, per shot: lips moving in step with the sound.
  // Needs dense frames (the dense scan); sparse scans leave it unset.
  {
    let shotStart = 0;
    const scoreShot = (from: number, to: number) => {
      const series = new Map<number, Array<{ frame: number; obs: TrackletObservation }>>();
      for (let i = from; i <= to; i++) {
        for (const obs of frames[i].observations) {
          const list = series.get(obs.trackId) ?? [];
          list.push({ frame: i, obs });
          series.set(obs.trackId, list);
        }
      }
      series.forEach((list) => {
        const scores = talkingFaceScores(
          list.map(({ frame, obs }) => ({
            t: frames[frame].time,
            openness: obs.fromLandmarker ? mouthOpenness(obs.mar, obs.jaw) : null,
            audio: frames[frame].audioLevel,
          }))
        );
        scores.forEach((sc, k) => {
          if (sc != null) list[k].obs.talkingScore = sc;
        });
      });
    };
    for (let i = 1; i <= frames.length; i++) {
      if (i === frames.length || frames[i].isVisualCut) {
        if (frames.length > 0) scoreShot(shotStart, i - 1);
        shotStart = i;
      }
    }
  }

  // Identity across shots: group tracks into people.
  const summaries: FaceTrackSummary[] = [];
  trackInfo.forEach((info, trackId) => {
    const appearance =
      info.app.length > 0
        ? info.app[0].map((_, d) => info.app.reduce((sum, v) => sum + v[d], 0) / info.app.length)
        : undefined;
    const geometry = info.geoSum && info.geoN > 0 ? info.geoSum.map((g) => g / info.geoN) : undefined;
    summaries.push({ trackId, frames: info.frames, appearance, geometry });
  });
  const personOfTrack = await clusterFaceTracksInSlices(summaries, pause);
  const trackPerson = new Map<number, number>(summaries.map((t, i) => [t.trackId, personOfTrack[i]]));
  const thumbs = new Map<number, string>();
  trackInfo.forEach((info, id) => info.thumb && thumbs.set(id, info.thumb));
  const anyAppearance = summaries.some((t) => t.appearance);
  const anyGeometry = summaries.some((t) => t.geometry);
  const faceIndex = buildFaceIndex(
    rawTrackSamples,
    trackPerson,
    stepSec,
    anyAppearance ? 'appearance+geometry' : anyGeometry ? 'geometry' : 'per-shot',
    lang,
    thumbs
  );
  // Exact mapping trackId -> 'face_1' | 'face_2' matching faceIndex.people & linkSpeakersToFaces!
  const trackToPersonId = buildTrackToPersonIdMap(rawTrackSamples, trackPerson, stepSec);

  // =========================================================================
  // PASS 2: Global Anti-Flip-Flop Active-Speaker State Machine (Per Shot)
  //   - Centered temporal averaging (±0.5s) kills single-frame noise
  //   - Minimum speaker dwell lock (`speakerHoldSec`, default 1.8s–2.4s)
  //   - Asymmetric hysteresis margin (+0.13) + 3-frame confirmation streak
  //   - Two-shot midpoint lock when 2 speakers sit close together (<= 0.34)
  //   - Clean broadcast cut (`isSceneCut = true`) when switching far speakers
  // =========================================================================
  onProgress?.(0.96, 'Anti-Flip-Flop kamera yörüngesi optimize ediliyor...');
  await new Promise((resolve) => setTimeout(resolve, 0));
  throwIfCancelled(signal);

  // Split frames into continuous visual shots
  const shotRanges: Array<{ start: number; end: number }> = [];
  if (frames.length > 0) {
    let sStart = 0;
    for (let i = 1; i < frames.length; i++) {
      if (frames[i].isVisualCut) {
        shotRanges.push({ start: sStart, end: i - 1 });
        sStart = i;
      }
    }
    shotRanges.push({ start: sStart, end: frames.length - 1 });
  }

  // Precompute voice-to-face mapping when diarized captions + speakers are available
  const speakerToPersonId = new Map<string, string>();
  const diarizedWords = captions
    .filter((w) => !w.cut && w.speakerId)
    .sort((a, b) => a.startTime - b.startTime);
  if (diarizedWords.length > 0 && faceIndex.people.length > 0) {
    const effectiveSpeakers: SpeakerProfile[] =
      speakers.length > 0
        ? speakers
        : Array.from(new Set(diarizedWords.map((w) => w.speakerId!))).map((id) => ({
            id,
            name: id,
            color: '#E5A93C',
          }));
    const links = linkSpeakersToFaces(diarizedWords, effectiveSpeakers, faceIndex, 0.05);
    for (const lnk of links) {
      speakerToPersonId.set(lnk.speakerId, lnk.personId);
    }
  }
  const activeTranscriptSpeakerAt = (tSec: number): string | null => {
    if (diarizedWords.length === 0) return null;
    let lo = 0;
    let hi = diarizedWords.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const w = diarizedWords[mid];
      if (tSec < w.startTime - 0.18) hi = mid - 1;
      else if (tSec > w.endTime + 0.18) lo = mid + 1;
      else return w.speakerId ?? null;
    }
    return null;
  };

  // Precompute baseline-subtracted temporal lip-energy + centered ±0.55s smoothed speaking score
  // This separates real speech oscillation from a silent open-mouth smile or closer silent listener.
  const temporalWindowFrames = Math.max(1, Math.round(0.55 / stepSec));
  const smoothedSpeakMap = new Map<string, number>();

  for (const shot of shotRanges) {
    // 1. Per-track resting mouth baseline (25th percentile MAR & Jaw inside this shot)
    const trackMars = new Map<number, number[]>();
    const trackJaws = new Map<number, number[]>();
    for (let i = shot.start; i <= shot.end; i++) {
      for (const obs of frames[i].observations) {
        if (!obs.fromLandmarker) continue;
        const ms = trackMars.get(obs.trackId) ?? [];
        ms.push(obs.mar);
        trackMars.set(obs.trackId, ms);
        const js = trackJaws.get(obs.trackId) ?? [];
        js.push(obs.jaw);
        trackJaws.set(obs.trackId, js);
      }
    }
    const baseMarMap = new Map<number, number>();
    const baseJawMap = new Map<number, number>();
    trackMars.forEach((arr, tid) => {
      const sorted = [...arr].sort((a, b) => a - b);
      baseMarMap.set(tid, percentileOf(sorted, 0.25));
    });
    trackJaws.forEach((arr, tid) => {
      const sorted = [...arr].sort((a, b) => a - b);
      baseJawMap.set(tid, percentileOf(sorted, 0.25));
    });

    // 2. Centered temporal lip-activity variance + audio-visual voice fusion
    for (let i = shot.start; i <= shot.end; i++) {
      const fr = frames[i];
      const activeVoiceSpk = activeTranscriptSpeakerAt(fr.time);
      const matchedPersonId = activeVoiceSpk ? speakerToPersonId.get(activeVoiceSpk) ?? null : null;

      for (const obs of fr.observations) {
        let sum = 0;
        let wSum = 0;
        let varSum = 0;
        let varCount = 0;
        const lo = Math.max(shot.start, i - temporalWindowFrames);
        const hi = Math.min(shot.end, i + temporalWindowFrames);
        let prevM: number | null = null;
        let prevJ: number | null = null;
        const baseMar = baseMarMap.get(obs.trackId) ?? 0;
        const baseJaw = baseJawMap.get(obs.trackId) ?? 0;

        for (let j = lo; j <= hi; j++) {
          const match = frames[j].observations.find((o) => o.trackId === obs.trackId);
          if (match) {
            const weight = 1 - Math.abs(j - i) / (temporalWindowFrames + 1.5);
            const excessMar = Math.max(0, match.mar - baseMar);
            const excessJaw = Math.max(0, match.jaw - baseJaw);
            const dynamicFrameScore = match.fromLandmarker
              ? clamp(excessMar * 2.4 + excessJaw * 1.65 + match.mouthMotion * 0.45, 0, 1)
              : match.rawSpeakSignal;
            sum += (dynamicFrameScore * 0.65 + match.rawSpeakSignal * 0.35) * weight;
            wSum += weight;
            if (match.fromLandmarker && prevM !== null && prevJ !== null) {
              varSum += Math.abs(match.mar - prevM) * 4.8 + Math.abs(match.jaw - prevJ) * 3.6;
              varCount++;
            }
            prevM = match.mar;
            prevJ = match.jaw;
          }
        }

        const baseSmooth = wSum > 0 ? sum / wSum : obs.rawSpeakSignal;
        const lipOscillation = varCount > 0 ? clamp(varSum / varCount, 0, 1) : 0;
        const audioGate = fr.speechActive ? 0.72 + 0.28 * fr.audioEnergy : 0.25 + 0.3 * fr.audioEnergy;
        let finalScore =
          trackingMode === 'active_speaker'
            ? clamp((baseSmooth * 0.58 + lipOscillation * 0.42) * audioGate, 0.02, 1)
            : baseSmooth;
        // With dense frames, the talking-face score (lips in step with the sound)
        // carries half the decision.
        if (trackingMode === 'active_speaker' && obs.talkingScore != null) {
          finalScore = clamp(finalScore * 0.5 + obs.talkingScore * 0.5, 0.02, 1);
        }

        // Fuse diarized voice identity when available and not in visual-only mode!
        if (
          trackingMode === 'active_speaker' &&
          resolvedSmooth.speakerDecisionMode !== 'visual_lips' &&
          matchedPersonId
        ) {
          const obsPersonId = trackToPersonId.get(obs.trackId) ?? null;
          const voiceBoost = resolvedSmooth.speakerDecisionMode === 'diarization_priority' ? 0.52 : 0.36;
          const otherPenalty = resolvedSmooth.speakerDecisionMode === 'diarization_priority' ? 0.45 : 0.72;
          if (obsPersonId === matchedPersonId) {
            finalScore = clamp(finalScore + voiceBoost, 0.05, 1);
          } else if (fr.observations.length > 1) {
            finalScore = clamp(finalScore * otherPenalty, 0.02, 1);
          }
        }

        smoothedSpeakMap.set(`${i}:${obs.trackId}`, finalScore);
        obs.face.speechScore = Number(finalScore.toFixed(2));
      }
    }
  }

  const rawKeyframes: CameraTrackKeyframe[] = [];
  let lastNormX = 0.5;
  let lastNormY = headroomY;
  let lastZoom = 1.0;

  const hasLinkedDiarization = speakerToPersonId.size > 0;
  const switchConfirmSec = resolvedSmooth.switchConfirmSec;

  // Compute actual visible normalized source width inside the target aspect ratio
  const targetCanvasAspect =
    aspectRatio === '9:16'
      ? 9 / 16
      : aspectRatio === '4:5'
        ? 4 / 5
        : aspectRatio === '1:1'
          ? 1
          : 16 / 9;
  const visibleNormW = clamp(targetCanvasAspect / Math.max(0.35, dominantSrcAspect), 0.16, 1.0);

  // Helper: auto-reframe zoom so faces are cleanly sized AND have vertical slack when eyes sit far from headroomY
  const computeSingleSpeakerZoom = (
    faceCx: number,
    faceEyeY: number,
    faceH: number,
    multiFaceCount: number
  ): number => {
    if (isVerticalFormat) {
      const sizeZoom = faceH < 0.11 ? 1.2 : faceH < 0.155 ? 1.1 : 1.0;
      const eyeOffset = Math.abs(faceEyeY - headroomY);
      // When vertical source matches canvas height (drawH === height), slight zoom gives vertical headroom slack
      const headroomSlack =
        eyeOffset > 0.08 && faceH < 0.28 ? clamp(1.0 + eyeOffset * 1.05, 1.0, 1.16) : 1.0;
      return Number(clamp(Math.max(sizeZoom, headroomSlack), 1.0, 1.24).toFixed(3));
    }
    if (visibleNormW >= 0.85) {
      const offCenter = Math.abs(faceCx - 0.5);
      // Enough zoom so the off-center speaker can be framed toward center without black edges
      const neededForPan = offCenter > 0.05 ? clamp(1 / Math.max(0.58, 1 - offCenter * 1.45), 1.22, 1.54) : 1.0;
      const basePunch = multiFaceCount >= 2 ? 1.3 : faceH < 0.16 ? 1.22 : offCenter > 0.08 ? 1.2 : 1.04;
      return Number(clamp(Math.max(neededForPan, basePunch), 1.0, 1.54).toFixed(3));
    }
    return faceH < 0.13 ? 1.14 : 1.0;
  };

  for (const shot of shotRanges) {
    let lockedTrackId: number | null = null;
    let lockUntil = -Infinity;
    let lastLockedSeenTime = -Infinity;
    let challengerId: number | null = null;
    let challengerStreak = 0;

    // Smart Duo-Fit / Wide-Split shot-level check (never flickers frame-by-frame)
    const trackCounts = new Map<
      number,
      { count: number; xs: number[]; ys: number[]; ws: number[]; hs: number[] }
    >();
    for (let i = shot.start; i <= shot.end; i++) {
      for (const obs of frames[i].observations) {
        const entry = trackCounts.get(obs.trackId) ?? { count: 0, xs: [], ys: [], ws: [], hs: [] };
        entry.count++;
        entry.xs.push(obs.cx);
        entry.ys.push(obs.eyeY);
        entry.ws.push(obs.face.w);
        entry.hs.push(obs.h);
        trackCounts.set(obs.trackId, entry);
      }
    }
    const shotLen = shot.end - shot.start + 1;
    const persistentTracks = [...trackCounts.entries()]
      .filter(([, st]) => st.count >= Math.max(2, Math.floor(shotLen * 0.35)))
      .sort((a, b) => b[1].count - a[1].count);

    let twoShotPair: { ids: [number, number]; fitZoom: number; spanNorm: number } | null = null;
    let wideSplitPair: {
      leftId: number;
      rightId: number;
      leftX: number;
      leftY: number;
      rightX: number;
      rightY: number;
      spanNorm: number;
    } | null = null;
    if (persistentTracks.length >= 2) {
      const [idA, stA] = persistentTracks[0];
      const [idB, stB] = persistentTracks[1];
      const cxA = medianOf(stA.xs);
      const cyA = medianOf(stA.ys);
      const cxB = medianOf(stB.xs);
      const cyB = medianOf(stB.ys);
      const wA = medianOf(stA.ws);
      const wB = medianOf(stB.ws);
      const leftEdge = Math.min(cxA - wA * 0.75, cxB - wB * 0.75);
      const rightEdge = Math.max(cxA + wA * 0.75, cxB + wB * 0.75);
      const outerSpanX = clamp(rightEdge - leftEdge, 0.12, 0.96);

      // In active_speaker mode, ALWAYS focus cleanly on the active speaker unless autoSplitWideDuo is explicitly enabled!
      // Only lock a comfortable 1.0x two-shot in `face` mode when both faces fit naturally without zoom-out bars.
      if (trackingMode === 'face' && isVerticalFormat && outerSpanX <= visibleNormW * 0.92) {
        twoShotPair = { ids: [idA, idB], fitZoom: 1.0, spanNorm: outerSpanX };
      } else if (isVerticalFormat && autoSplitWideDuo && outerSpanX > visibleNormW * 1.28) {
        const aIsLeft = cxA <= cxB;
        wideSplitPair = {
          leftId: aIsLeft ? idA : idB,
          rightId: aIsLeft ? idB : idA,
          leftX: clamp(aIsLeft ? cxA : cxB, 0.08, 0.92),
          leftY: clamp(aIsLeft ? cyA : cyB, 0.14, 0.84),
          rightX: clamp(aIsLeft ? cxB : cxA, 0.08, 0.92),
          rightY: clamp(aIsLeft ? cyB : cyA, 0.14, 0.84),
          spanNorm: outerSpanX,
        };
      }
    }

    // PASS 2A: Decide raw active speaker trackId per frame in this shot
    const shotTimes: number[] = [];
    const shotChosenIds: Array<number | null> = [];
    let challengerElapsedSec = 0;
    const personIdOfTrack = (tid: number): string | null => trackToPersonId.get(tid) ?? null;

    for (let i = shot.start; i <= shot.end; i++) {
      const fr = frames[i];
      const obsList = fr.observations;
      const frameDt = i > shot.start ? Math.max(0.05, fr.time - frames[i - 1].time) : stepSec;
      shotTimes.push(fr.time);

      if (obsList.length === 0) {
        shotChosenIds.push(lockedTrackId);
        continue;
      }

      const activeVoiceSpk = activeTranscriptSpeakerAt(fr.time);
      const matchedPersonId = activeVoiceSpk ? speakerToPersonId.get(activeVoiceSpk) ?? null : null;

      const ranked = [...obsList].sort((a, b) => {
        const sa = smoothedSpeakMap.get(`${i}:${a.trackId}`) ?? a.rawSpeakSignal;
        const sb = smoothedSpeakMap.get(`${i}:${b.trackId}`) ?? b.rawSpeakSignal;
        return sb - sa;
      });
      const best = ranked[0];
      const bestScore = smoothedSpeakMap.get(`${i}:${best.trackId}`) ?? best.rawSpeakSignal;
      const currentObs: TrackletObservation | null =
        lockedTrackId != null
          ? obsList.find((o) => o.trackId === lockedTrackId) ?? null
          : null;

      if (currentObs) {
        lastLockedSeenTime = fr.time;
      }

      if (lockedTrackId == null) {
        const diarizedInitial =
          trackingMode === 'active_speaker' &&
          resolvedSmooth.speakerDecisionMode !== 'visual_lips' &&
          matchedPersonId
            ? obsList.find((o) => personIdOfTrack(o.trackId) === matchedPersonId) ?? null
            : null;
        const initial =
          diarizedInitial ??
          (trackingMode === 'active_speaker'
            ? best
            : [...obsList].sort(
                (a, b) =>
                  b.face.w * b.face.h * b.face.confidence -
                  a.face.w * a.face.h * a.face.confidence
              )[0]);
        lockedTrackId = initial.trackId;
        lockUntil = fr.time + resolvedSmooth.speakerHoldSec;
        lastLockedSeenTime = fr.time;
        challengerId = null;
        challengerStreak = 0;
        challengerElapsedSec = 0;
        shotChosenIds.push(lockedTrackId);
      } else if (currentObs) {
        if (trackingMode === 'active_speaker' && obsList.length > 1) {
          // If diarization directly points to a visible person who isn't locked, evaluate them as challenger
          const diarizedTarget: TrackletObservation | null =
            resolvedSmooth.speakerDecisionMode !== 'visual_lips' && matchedPersonId
              ? obsList.find(
                  (o) => o.trackId !== currentObs.trackId && personIdOfTrack(o.trackId) === matchedPersonId
                ) ?? null
              : null;
          const candidate: TrackletObservation | null =
            diarizedTarget ?? (best.trackId !== currentObs.trackId ? best : null);

          if (candidate) {
            const curScore =
              smoothedSpeakMap.get(`${i}:${currentObs.trackId}`) ?? currentObs.rawSpeakSignal;
            const candScore =
              smoothedSpeakMap.get(`${i}:${candidate.trackId}`) ?? candidate.rawSpeakSignal;
            const decision = evaluateSpeakerSwitchCandidate({
              mode: resolvedSmooth.speakerDecisionMode,
              ignoreHeadNodding: resolvedSmooth.ignoreHeadNodding,
              holdExpired: fr.time >= lockUntil,
              currentScore: curScore,
              challengerScore: candScore,
              challengerHeadMotion: candidate.headMotion,
              diarizationAvailable: hasLinkedDiarization && matchedPersonId !== null,
              diarizedMatchesCurrent:
                matchedPersonId !== null && personIdOfTrack(currentObs.trackId) === matchedPersonId,
              diarizedMatchesChallenger:
                matchedPersonId !== null && personIdOfTrack(candidate.trackId) === matchedPersonId,
            });

            if (decision.allowChallenge) {
              if (challengerId === candidate.trackId) {
                challengerStreak++;
                challengerElapsedSec += frameDt * decision.speedMultiplier;
              } else {
                challengerId = candidate.trackId;
                challengerStreak = 1;
                challengerElapsedSec = frameDt * decision.speedMultiplier;
              }
              if (challengerElapsedSec >= switchConfirmSec && challengerStreak >= 2) {
                lockedTrackId = candidate.trackId;
                lockUntil = fr.time + resolvedSmooth.speakerHoldSec;
                lastLockedSeenTime = fr.time;
                challengerId = null;
                challengerStreak = 0;
                challengerElapsedSec = 0;
              }
            } else {
              challengerId = null;
              challengerStreak = 0;
              challengerElapsedSec = 0;
            }
          } else {
            challengerId = null;
            challengerStreak = 0;
            challengerElapsedSec = 0;
          }
        } else {
          challengerId = null;
          challengerStreak = 0;
          challengerElapsedSec = 0;
        }
        shotChosenIds.push(lockedTrackId);
      } else {
        if (fr.time - lastLockedSeenTime <= 0.75) {
          shotChosenIds.push(lockedTrackId);
        } else {
          lockedTrackId = best.trackId;
          lockUntil = fr.time + resolvedSmooth.speakerHoldSec;
          lastLockedSeenTime = fr.time;
          challengerId = null;
          challengerStreak = 0;
          challengerElapsedSec = 0;
          shotChosenIds.push(lockedTrackId);
        }
      }
    }

    // PASS 2B: Global short-island anti-flip-flop cleanup + offline look-ahead onset anticipation
    const islandCleanedIds = suppressFlipFlopSpeakerIslands(
      shotTimes,
      shotChosenIds,
      Math.max(1.2, resolvedSmooth.speakerHoldSec * 0.75)
    );
    const cleanChosenIds =
      trackingMode === 'active_speaker'
        ? anticipateSpeakerTransitions(
            shotTimes,
            islandCleanedIds,
            (localIdx, spkId) => smoothedSpeakMap.get(`${shot.start + localIdx}:${spkId}`) ?? 0,
            2
          )
        : islandCleanedIds;

    // Pre-scan first valid face inside this shot so leading no-face frames start cleanly framed (no startup snap!)
    for (let k = 0; k < shotLen; k++) {
      const fr0 = frames[shot.start + k];
      const desired0 = cleanChosenIds[k];
      const hit =
        fr0.observations.find((o) => o.trackId === desired0) ?? fr0.observations[0] ?? null;
      if (hit) {
        lastNormX = clamp(hit.cx, 0.06, 0.94);
        lastNormY = clamp(hit.eyeY, 0.1, 0.86);
        lastZoom = computeSingleSpeakerZoom(hit.cx, hit.eyeY, hit.h, fr0.observations.length);
        break;
      }
    }

    // PASS 2C: Emit framing keyframes with distance-aware PAN (close) vs CUT (far)
    let prevShotTargetX: number | null = null;
    let prevShotTargetY: number | null = null;
    let prevShotSpeakerId: number | null = null;
    let prevEmittedLayout: VerticalLayoutPreset | undefined;

    for (let k = 0; k < shotLen; k++) {
      const i = shot.start + k;
      const fr = frames[i];
      const obsList = fr.observations;
      const isShotStart = k === 0 && rawKeyframes.length > 0;
      const desiredTrackId = cleanChosenIds[k];

      let targetNormX = lastNormX;
      let targetNormY = lastNormY;
      let targetZoom = lastZoom;
      let activeSpeakerId: number | null = desiredTrackId;
      let speakerCut = false;
      let framingMode: SmartFramingMode = 'single_center';
      let duoSpanNorm: number | undefined;
      let kfLayout: VerticalLayoutPreset | undefined;
      let splitTopX: number | undefined;
      let splitTopY: number | undefined;
      let splitBottomX: number | undefined;
      let splitBottomY: number | undefined;

      if (wideSplitPair) {
        const leftObs = obsList.find((o) => o.trackId === wideSplitPair!.leftId);
        const rightObs = obsList.find((o) => o.trackId === wideSplitPair!.rightId);
        splitTopX = Number(clamp(leftObs?.cx ?? wideSplitPair.leftX, 0.08, 0.92).toFixed(4));
        splitTopY = Number(clamp(leftObs?.eyeY ?? wideSplitPair.leftY, 0.14, 0.84).toFixed(4));
        splitBottomX = Number(clamp(rightObs?.cx ?? wideSplitPair.rightX, 0.08, 0.92).toFixed(4));
        splitBottomY = Number(clamp(rightObs?.eyeY ?? wideSplitPair.rightY, 0.14, 0.84).toFixed(4));
      } else if (obsList.length >= 2) {
        const sortedByX = [...obsList].sort((a, b) => a.cx - b.cx);
        const leftF = sortedByX[0];
        const rightF = sortedByX[sortedByX.length - 1];
        splitTopX = Number(clamp(leftF.cx, 0.08, 0.92).toFixed(4));
        splitTopY = Number(clamp(leftF.eyeY, 0.14, 0.84).toFixed(4));
        splitBottomX = Number(clamp(rightF.cx, 0.08, 0.92).toFixed(4));
        splitBottomY = Number(clamp(rightF.eyeY, 0.14, 0.84).toFixed(4));
      }

      if (obsList.length > 0) {
        if (twoShotPair) {
          const obsA = obsList.find((o) => o.trackId === twoShotPair!.ids[0]);
          const obsB = obsList.find((o) => o.trackId === twoShotPair!.ids[1]);
          if (obsA && obsB) {
            const leftE = Math.min(obsA.face.x - obsA.face.w * 0.25, obsB.face.x - obsB.face.w * 0.25);
            const rightE = Math.max(obsA.face.x + obsA.face.w * 1.25, obsB.face.x + obsB.face.w * 1.25);
            targetNormX = clamp((leftE + rightE) * 0.5, 0.12, 0.88);
            targetNormY = clamp((obsA.eyeY + obsB.eyeY) * 0.5, 0.14, 0.82);
            targetZoom = twoShotPair.fitZoom;
            obsA.face.isActiveSpeaker = true;
            obsB.face.isActiveSpeaker = true;
            activeSpeakerId = desiredTrackId ?? obsA.trackId;
            framingMode = 'duo_fit';
            duoSpanNorm = Number(clamp(rightE - leftE, 0.1, 1).toFixed(3));
          } else {
            // Brief 1-frame miss of second person in a steady two-shot -> hold smoothly without jumping!
            targetNormX = lastNormX;
            targetNormY = lastNormY;
            targetZoom = twoShotPair.fitZoom;
            const visible = obsA ?? obsB ?? obsList[0];
            visible.face.isActiveSpeaker = true;
            activeSpeakerId = desiredTrackId ?? visible.trackId;
            framingMode = 'duo_fit';
          }
        } else {
          const chosen = obsList.find((o) => o.trackId === desiredTrackId) ?? null;
          if (!chosen) {
            // Brief occlusion of locked speaker -> hold previous coordinates cleanly without jumping!
            targetNormX = lastNormX;
            targetNormY = lastNormY;
            targetZoom = lastZoom;
            activeSpeakerId = desiredTrackId;
            framingMode = 'single_center';
          } else {
            // Clean dead-center focus directly on the active speaker's face & eye line (zero gaze-sway!)
            chosen.face.isActiveSpeaker = true;
            activeSpeakerId = chosen.trackId;
            targetNormX = clamp(chosen.cx, 0.06, 0.94);
            targetNormY = clamp(chosen.eyeY, 0.1, 0.86);
            framingMode = 'single_center';
            targetZoom = computeSingleSpeakerZoom(chosen.cx, chosen.eyeY, chosen.h, obsList.length);
          }
        }
      }

      // Hold split_2up stably across the ENTIRE wide-duo shot when explicitly enabled (even over 0-face frames!)
      if (isVerticalFormat && autoSplitWideDuo && wideSplitPair) {
        kfLayout = 'split_2up';
        duoSpanNorm = Number(wideSplitPair.spanNorm.toFixed(3));
      } else if (isVerticalFormat) {
        kfLayout = 'auto_speaker';
      }

      const layoutCut =
        prevEmittedLayout !== undefined && kfLayout !== undefined && prevEmittedLayout !== kfLayout;
      prevEmittedLayout = kfLayout;

      // Distance-aware transition rule ("yakınsa pan, uzaksa cut"):
      // Close target shift (<= cutDistanceThreshold) -> smooth cinematic PAN
      // Far target shift (> cutDistanceThreshold) -> crisp editorial CUT (zero dizzying whip-pan)
      if (!isShotStart && prevShotTargetX !== null && prevShotTargetY !== null) {
        const speakerSwitched =
          prevShotSpeakerId !== null && activeSpeakerId !== null && activeSpeakerId !== prevShotSpeakerId;
        const transitionKind = classifySpeakerTransition(
          prevShotTargetX,
          prevShotTargetY,
          targetNormX,
          targetNormY,
          resolvedSmooth.cutDistanceThreshold
        );
        if (
          transitionKind === 'cut' &&
          (speakerSwitched || Math.abs(targetNormX - prevShotTargetX) > resolvedSmooth.cutDistanceThreshold)
        ) {
          speakerCut = true;
        }
      }
      prevShotTargetX = targetNormX;
      prevShotTargetY = targetNormY;
      prevShotSpeakerId = activeSpeakerId;

      lastNormX = targetNormX;
      lastNormY = targetNormY;
      lastZoom = targetZoom;

      // CRITICAL: Always use transitionType: 'smooth' on auto keyframes!
      // `isSceneCut: true` already creates a crisp step-cut INTO this keyframe (`[k-1, k)` holds `k-1`),
      // whereas setting `transitionType: 'hold'` would wrongly freeze `[k, k+1)` and cause a violent jump at `k+1`!
      rawKeyframes.push({
        id: `kf_auto_${rawKeyframes.length}_${Math.round(fr.time * 100)}`,
        time: fr.time,
        targetNormX: Number(targetNormX.toFixed(4)),
        targetNormY: Number(targetNormY.toFixed(4)),
        focalX: Number(clamp((0.5 - targetNormX) * 2.0, -1, 1).toFixed(3)),
        focalY: Number(clamp((headroomY - targetNormY) * 2.0, -1, 1).toFixed(3)),
        zoom: Number(targetZoom.toFixed(3)),
        activeSpeakerId,
        faces: obsList.map((o) => ({ ...o.face })),
        isSceneCut: isShotStart || speakerCut || layoutCut,
        transitionType: 'smooth',
        framingMode,
        duoSpanNorm,
        verticalLayout: kfLayout,
        splitTopX,
        splitTopY,
        splitBottomX,
        splitBottomY,
        splitRatio: kfLayout === 'split_2up' ? 0.5 : undefined,
        splitZoom: kfLayout === 'split_2up' ? 1.24 : undefined,
      });
    }
  }

  // Auto-content routing: if footage classifies as a screen recording (no presenter face),
  // automatically switch to cursor/UI motion tracking so 9:16 framing follows the action.
  if (trackingMode === 'auto_content') {
    const contentClass = classifyVideoContentType(
      rawKeyframes.map((k) => ({
        faceCount: k.faces.length,
        faceAreas: k.faces.map((f) => f.w * f.h),
        faceCenterXs: k.faces.map((f) => f.x + f.w / 2),
      }))
    );
    if (contentClass.contentType === 'screen') {
      const cursorRes = await scanTimelineForCursorTracking({
        clips: v1Clips,
        assets,
        lang,
        onProgress,
        signal,
      });
      if (cursorRes.keyframes.length > 0) {
        return {
          keyframes: cursorRes.keyframes,
          rawKeyframes: cursorRes.rawKeyframes,
          tracksFaces: false,
          detectedFaceFrames: 0,
          totalSampledFrames: cursorRes.samplesCount,
          maxSimultaneousFaces: 0,
          autoSplitFrames: 0,
          engineLabel:
            lang === 'tr'
              ? 'Otomatik → Ekran / İmleç Takibi'
              : 'Auto → Screen / Cursor Track',
          faceIndex: {
            people: [],
            samples: [],
            stepSec: 0.4,
            scannedAt: Date.now(),
            identityMethod: 'geometry',
          },
          usedHiddenScanVideo: true,
          scanFps: 2.5,
          sequentialDecode: false,
          usedMlWorker: false,
          extraSearchFrames: 0,
          scanSeconds:
            Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - scanStartedAt) / 100) / 10,
        };
      }
    }
  }

  const smoothedDense = resmoothFocalTrack(rawKeyframes, smoothing, resolvedSmooth, aspectRatio);
  const editableKeyframes = thinFocalTrackToEditableKeyframes(smoothedDense);
  const compactRaw = compactRawFocalTrack(rawKeyframes);
  const autoSplitFrames = editableKeyframes.filter((k) => k.verticalLayout === 'split_2up').length;

  return {
    keyframes: editableKeyframes,
    rawKeyframes: compactRaw,
    tracksFaces: true,
    detectedFaceFrames,
    totalSampledFrames: plan.length,
    maxSimultaneousFaces,
    autoSplitFrames,
    engineLabel,
    faceIndex,
    usedHiddenScanVideo,
    scanFps: plan.length > 0 ? scanFps : 0,
    sequentialDecode: sequentialFrames > 0,
    usedMlWorker: Boolean(mlWorker),
    extraSearchFrames: searchRuns,
    scanSeconds: Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - scanStartedAt) / 100) / 10,
  };
}
