/// <reference lib="webworker" />
// Dedicated background ML Web Worker for face & active-speaker analysis.
// Keeps all MediaPipe WebGL2/WASM inference completely off the main UI & 60fps player thread,
// and guarantees 100% OS-level WASM heap + GPU VRAM reclamation when terminated after a scan.
import type {
  FaceDetector,
  FaceLandmarker,
  FilesetResolver,
  ImageEmbedder,
} from '@mediapipe/tasks-vision';
import type { CameraTrackMode } from '../../types/studio';
import {
  searchCouldHelp,
  shouldRunFaceSearch,
  shouldRunLandscapeTiles,
} from '../tracking/faceSearchSchedule';
import {
  computeFrameCutDelta,
  computeMouthRegionMotion,
  detectWithFaceLandmarkerCanvas,
  filterPlausibleFaces,
  mapBlazeFaceDetections,
  rectOverlapMinRatio,
  type RawFaceDetection,
} from './faceVisionHelpers';

export interface WorkerEmbedCropRequest {
  trackId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  needEmbed: boolean;
  needThumb: boolean;
}

export interface WorkerEmbedCropResult {
  trackId: number;
  embedding?: number[];
  thumb?: string;
}

export type FaceAnalysisInMsg =
  | {
      type: 'open';
      origin: string;
      preferGpu: boolean;
      trackingMode: Exclude<CameraTrackMode, 'off'>;
      needBlendshapes: boolean;
    }
  | {
      type: 'frame';
      seq: number;
      bitmap: ImageBitmap;
      width: number;
      height: number;
      videoTsMs: number;
      clipChanged: boolean;
      trackingMode: Exclude<CameraTrackMode, 'off'>;
      framesSinceSearch: number;
      lastSearchAdded: number;
      searchEveryFrames: number;
    }
  | {
      type: 'embedCrops';
      seq: number;
      requests: WorkerEmbedCropRequest[];
    }
  | { type: 'close' };

export type FaceAnalysisOutMsg =
  | {
      type: 'opened';
      ok: true;
      engineLabel: string;
      delegate: 'GPU' | 'CPU';
      hasLandmarker: boolean;
      hasDetector: boolean;
      hasEmbedder: boolean;
    }
  | { type: 'opened'; ok: false; reason: string }
  | {
      type: 'frameResult';
      seq: number;
      frameCutDelta: number;
      rawFaces: RawFaceDetection[];
      mouthMotions: number[];
      ranSearch: boolean;
      lastSearchAdded: number;
      searchCouldHelpFlag: boolean;
    }
  | {
      type: 'embedResult';
      seq: number;
      results: WorkerEmbedCropResult[];
    }
  | { type: 'error'; seq?: number; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: FaceAnalysisOutMsg) => ctx.postMessage(msg);
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

const BENIGN_TFLITE_RE =
  /^(?:INFO:\s*Created TensorFlow Lite|WARNING:\s*All log messages before absl::InitializeLog|[IW]\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+.*(?:gl_context|feedback_manager|inference_feedback|landmark_projection|xnnpack|tflite)|Created TensorFlow Lite XNNPACK delegate)/i;

let logFilterDepth = 0;
let origConsoleError: typeof console.error | null = null;

function withQuietLogsSync<T>(fn: () => T): T {
  if (logFilterDepth === 0) {
    origConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      const txt = args
        .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : ''))
        .join(' ')
        .trim();
      if (txt && BENIGN_TFLITE_RE.test(txt)) return;
      origConsoleError?.apply(console, args);
    };
  }
  logFilterDepth++;
  try {
    return fn();
  } finally {
    logFilterDepth = Math.max(0, logFilterDepth - 1);
    if (logFilterDepth === 0 && origConsoleError) {
      console.error = origConsoleError;
      origConsoleError = null;
    }
  }
}

async function withQuietLogs<T>(fn: () => Promise<T>): Promise<T> {
  if (logFilterDepth === 0) {
    origConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      const txt = args
        .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : ''))
        .join(' ')
        .trim();
      if (txt && BENIGN_TFLITE_RE.test(txt)) return;
      origConsoleError?.apply(console, args);
    };
  }
  logFilterDepth++;
  try {
    return await fn();
  } finally {
    logFilterDepth = Math.max(0, logFilterDepth - 1);
    if (logFilterDepth === 0 && origConsoleError) {
      console.error = origConsoleError;
      origConsoleError = null;
    }
  }
}

let visionWasm: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
let loadedModels = 0;
let visionMod: typeof import('@mediapipe/tasks-vision') | null = null;
let landmarkerVideo: FaceLandmarker | null = null;
let landmarkerImage: FaceLandmarker | null = null;
let detector: FaceDetector | null = null;
let embedder: ImageEmbedder | null = null;

let originBase = '';
let workerPreferGpu = true;
let workerNeedBlendshapes = true;
let tileSkipCounter = 0;

let scanW = 640;
let scanH = 360;
let offCanvas: OffscreenCanvas | null = null;
let offCtx: OffscreenCanvasRenderingContext2D | null = null;

let motionW = 160;
let motionH = 90;
let motionCanvas: OffscreenCanvas | null = null;
let motionCtx: OffscreenCanvasRenderingContext2D | null = null;
let prevRgba: Uint8ClampedArray | null = null;

let tileCanvas: OffscreenCanvas | null = null;
let tileCtx: OffscreenCanvasRenderingContext2D | null = null;

let cropCanvas: OffscreenCanvas | null = null;
let cropCtx: OffscreenCanvasRenderingContext2D | null = null;

function ensureCanvases(w: number, h: number) {
  if (!offCanvas || offCanvas.width !== w || offCanvas.height !== h || !offCtx) {
    scanW = w;
    scanH = h;
    offCanvas = new OffscreenCanvas(w, h);
    offCtx = offCanvas.getContext('2d');
    motionW = Math.max(80, Math.round(w / 4));
    motionH = Math.max(80, Math.round(h / 4));
    motionCanvas = new OffscreenCanvas(motionW, motionH);
    motionCtx = motionCanvas.getContext('2d', { willReadFrequently: true });
    prevRgba = null;
  }
  if (!tileCanvas || !tileCtx) {
    tileCanvas = new OffscreenCanvas(360, 360);
    tileCtx = tileCanvas.getContext('2d');
  }
  if (!cropCanvas || !cropCtx) {
    cropCanvas = new OffscreenCanvas(112, 112);
    cropCtx = cropCanvas.getContext('2d');
  }
}

/**
 * The WASM files for one more model. Each model consumes the factory its loader
 * script registers, and a module is only run once per URL, so every model needs
 * a loader URL of its own.
 */
function nextVisionWasm() {
  return { ...visionWasm!, wasmLoaderPath: `${visionWasm!.wasmLoaderPath}?model=${++loadedModels}` };
}

async function createLandmarker(runningMode: 'VIDEO' | 'IMAGE'): Promise<{
  instance: FaceLandmarker;
  delegate: 'GPU' | 'CPU';
} | null> {
  if (!visionWasm || !visionMod) return null;
  const { FaceLandmarker: Ctor } = visionMod;
  const modelUrl = `${originBase}/mediapipe/models/face_landmarker.task`;
  const tryCreate = async (delegate: 'GPU' | 'CPU') =>
    await Ctor.createFromOptions(nextVisionWasm(), {
      baseOptions: { modelAssetPath: modelUrl, delegate },
      runningMode,
      numFaces: 4,
      minFaceDetectionConfidence: 0.42,
      minFacePresenceConfidence: 0.42,
      minTrackingConfidence: 0.42,
      outputFaceBlendshapes: workerNeedBlendshapes,
      outputFacialTransformationMatrixes: false,
    });
  if (workerPreferGpu) {
    try {
      return { instance: await tryCreate('GPU'), delegate: 'GPU' };
    } catch {
      // fall back cleanly to CPU
    }
  }
  try {
    return { instance: await tryCreate('CPU'), delegate: 'CPU' };
  } catch {
    return null;
  }
}

async function handleOpen(msg: Extract<FaceAnalysisInMsg, { type: 'open' }>) {
  originBase = msg.origin.replace(/\/+$/, '');
  workerPreferGpu = msg.preferGpu;
  workerNeedBlendshapes = msg.needBlendshapes;

  await withQuietLogs(async () => {
    try {
      if (typeof OffscreenCanvas === 'undefined') {
        post({ type: 'opened', ok: false, reason: 'no-offscreen-canvas' });
        return;
      }
      visionMod = await import('@mediapipe/tasks-vision');
      // This is a module worker, which has no importScripts: ask for the ES module
      // build of the WASM loader. The classic one loads here but never registers.
      visionWasm = await visionMod.FilesetResolver.forVisionTasks(`${originBase}/mediapipe/wasm`, true);

      const lm = await createLandmarker('VIDEO');
      landmarkerVideo = lm?.instance ?? null;
      const lmDelegate = lm?.delegate ?? null;

      let detDelegate: 'GPU' | 'CPU' | null = null;
      const tryDetector = async (delegate: 'GPU' | 'CPU') =>
        await visionMod!.FaceDetector.createFromOptions(nextVisionWasm(), {
          baseOptions: {
            modelAssetPath: `${originBase}/mediapipe/models/blaze_face_short_range.tflite`,
            delegate,
          },
          runningMode: 'IMAGE',
          minDetectionConfidence: 0.46,
          minSuppressionThreshold: 0.35,
        });
      if (workerPreferGpu) {
        try {
          detector = await tryDetector('GPU');
          detDelegate = 'GPU';
        } catch {
          // fallback below
        }
      }
      if (!detector) {
        try {
          detector = await tryDetector('CPU');
          detDelegate = 'CPU';
        } catch {
          detector = null;
        }
      }

      if (!landmarkerVideo && !detector) {
        post({ type: 'opened', ok: false, reason: 'models-failed-to-load' });
        return;
      }

      const tryEmbedder = async (delegate: 'GPU' | 'CPU') =>
        await visionMod!.ImageEmbedder.createFromOptions(nextVisionWasm(), {
          baseOptions: {
            modelAssetPath: `${originBase}/mediapipe/models/mobilenet_v3_small_embedder.tflite`,
            delegate,
          },
          runningMode: 'IMAGE',
          l2Normalize: true,
          quantize: false,
        });
      if (workerPreferGpu) {
        try {
          embedder = await tryEmbedder('GPU');
        } catch {
          // fallback below
        }
      }
      if (!embedder) {
        try {
          embedder = await tryEmbedder('CPU');
        } catch {
          embedder = null;
        }
      }

      const activeDelegate: 'GPU' | 'CPU' = lmDelegate ?? detDelegate ?? 'CPU';
      const engineLabel = landmarkerVideo
        ? detector
          ? `FaceLandmarker + BlazeFace (${activeDelegate})`
          : `MediaPipe FaceLandmarker (${activeDelegate})`
        : `MediaPipe BlazeFace (${activeDelegate})`;

      post({
        type: 'opened',
        ok: true,
        engineLabel,
        delegate: activeDelegate,
        hasLandmarker: Boolean(landmarkerVideo),
        hasDetector: Boolean(detector),
        hasEmbedder: Boolean(embedder),
      });
    } catch (e) {
      post({
        type: 'opened',
        ok: false,
        reason: e instanceof Error ? e.message : String(e),
      });
    }
  });
}

async function refineWithCropLandmarker(cand: RawFaceDetection): Promise<RawFaceDetection> {
  if (!landmarkerVideo || !tileCanvas || !tileCtx || !offCanvas) return cand;
  try {
    if (!landmarkerImage) {
      const created = await withQuietLogs(() => createLandmarker('IMAGE'));
      landmarkerImage = created?.instance ?? null;
    }
    if (!landmarkerImage) return cand;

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
    const subFaces = withQuietLogsSync(() =>
      detectWithFaceLandmarkerCanvas(landmarkerImage!, tileCanvas!)
    );
    if (subFaces.length > 0) {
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
    // keep BlazeFace candidate box
  }
  return cand;
}

async function handleFrame(msg: Extract<FaceAnalysisInMsg, { type: 'frame' }>) {
  try {
    ensureCanvases(msg.width, msg.height);
    if (msg.clipChanged) prevRgba = null;

    if (!offCanvas || !offCtx || !motionCtx) {
      post({
        type: 'frameResult',
        seq: msg.seq,
        frameCutDelta: 0,
        rawFaces: [],
        mouthMotions: [],
        ranSearch: false,
        lastSearchAdded: 0,
        searchCouldHelpFlag: false,
      });
      return;
    }

    offCtx.clearRect(0, 0, scanW, scanH);
    offCtx.drawImage(msg.bitmap, 0, 0, scanW, scanH);
  } finally {
    try {
      msg.bitmap.close();
    } catch {
      // ignore
    }
  }

  motionCtx!.drawImage(offCanvas!, 0, 0, motionW, motionH);
  const curRgba = motionCtx!.getImageData(0, 0, motionW, motionH).data;
  const frameCutDelta = computeFrameCutDelta(curRgba, prevRgba, motionW, motionH);

  let rawFaces: RawFaceDetection[] = [];
  if (landmarkerVideo) {
    try {
      rawFaces = withQuietLogsSync(() =>
        detectWithFaceLandmarkerCanvas(landmarkerVideo!, offCanvas!, msg.videoTsMs)
      );
    } catch {
      // fall through cleanly to BlazeFace
    }
  }

  const searchInput = {
    trackingMode: msg.trackingMode,
    landmarkerFaces: rawFaces.length,
    landmarkerAvailable: Boolean(landmarkerVideo),
    clipChanged: msg.clipChanged,
    frameDelta: frameCutDelta,
    framesSinceSearch: msg.framesSinceSearch,
    lastSearchAdded: msg.lastSearchAdded,
    searchEveryFrames: msg.searchEveryFrames,
  };
  const couldHelp = Boolean(detector) && searchCouldHelp(searchInput);
  const runSearch = Boolean(detector) && shouldRunFaceSearch(searchInput);
  let nextLastSearchAdded = couldHelp ? msg.lastSearchAdded : 0;

  if (detector && runSearch) {
    const facesBefore = rawFaces.length;
    try {
      const addUnique = async (cands: RawFaceDetection[]) => {
        for (const cand of cands) {
          const dup = rawFaces.some((ex) => rectOverlapMinRatio(ex, cand) > 0.35);
          if (!dup && rawFaces.length < 6) {
            rawFaces.push(await refineWithCropLandmarker(cand));
          }
        }
      };

      const fullRes = withQuietLogsSync(() =>
        detector!.detect(offCanvas as unknown as HTMLCanvasElement)
      );
      await addUnique(
        mapBlazeFaceDetections(fullRes.detections, 0, 0, scanW, scanH, scanW, scanH, scanW, scanH)
      );

      const runTiles =
        Boolean(tileCanvas && tileCtx) &&
        shouldRunLandscapeTiles({
          trackingMode: msg.trackingMode,
          rawFacesCount: rawFaces.length,
          clipChanged: msg.clipChanged,
          frameDelta: frameCutDelta,
          scanW,
          scanH,
          tileSkipCounter,
        });
      if (rawFaces.length === 1 && msg.trackingMode === 'active_speaker' && !msg.clipChanged && frameCutDelta <= 0.12) {
        tileSkipCounter++;
      } else {
        tileSkipCounter = 0;
      }

      if (tileCanvas && tileCtx && runTiles) {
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
          tileCtx.drawImage(offCanvas!, reg.sx, reg.sy, reg.sw, reg.sh, 0, 0, tw, th);
          const tileRes = withQuietLogsSync(() =>
            detector!.detect(tileCanvas as unknown as HTMLCanvasElement)
          );
          await addUnique(
            mapBlazeFaceDetections(
              tileRes.detections,
              reg.sx,
              reg.sy,
              reg.sw,
              reg.sh,
              tw,
              th,
              scanW,
              scanH
            )
          );
        }
      }
    } catch {
      // ignore single-frame GPU hiccup
    }
    nextLastSearchAdded = Math.max(0, rawFaces.length - facesBefore);
  }

  rawFaces = filterPlausibleFaces(rawFaces, scanW, scanH);

  const isVisualCut = msg.clipChanged || frameCutDelta > 0.28;
  const mouthMotions = rawFaces.map((f) =>
    isVisualCut ? 0.12 : computeMouthRegionMotion(curRgba, prevRgba, motionW, motionH, f)
  );

  prevRgba = curRgba;

  post({
    type: 'frameResult',
    seq: msg.seq,
    frameCutDelta,
    rawFaces,
    mouthMotions,
    ranSearch: runSearch,
    lastSearchAdded: nextLastSearchAdded,
    searchCouldHelpFlag: couldHelp,
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function handleEmbedCrops(msg: Extract<FaceAnalysisInMsg, { type: 'embedCrops' }>) {
  const results: WorkerEmbedCropResult[] = [];
  if (offCanvas && cropCanvas && cropCtx) {
    for (const req of msg.requests) {
      const side = Math.max(req.w * scanW, req.h * scanH) * 1.25;
      const sx = clamp((req.x + req.w / 2) * scanW - side / 2, 0, Math.max(0, scanW - side));
      const sy = clamp((req.y + req.h / 2) * scanH - side / 2, 0, Math.max(0, scanH - side));
      cropCtx.clearRect(0, 0, 112, 112);
      cropCtx.drawImage(offCanvas, sx, sy, side, side, 0, 0, 112, 112);

      const out: WorkerEmbedCropResult = { trackId: req.trackId };
      if (req.needEmbed && embedder) {
        try {
          const emb = withQuietLogsSync(() =>
            embedder!.embed(cropCanvas as unknown as HTMLCanvasElement)
          ).embeddings[0]?.floatEmbedding;
          if (emb?.length) out.embedding = Array.from(emb);
        } catch {
          // skip failed crop embedding
        }
      }
      if (req.needThumb) {
        try {
          const blob = await cropCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          out.thumb = `data:image/jpeg;base64,${bytesToBase64(bytes)}`;
        } catch {
          // skip failed thumbnail
        }
      }
      results.push(out);
    }
  }
  post({ type: 'embedResult', seq: msg.seq, results });
}

function disposeAll() {
  const safeClose = (obj: { close?: () => void } | null) => {
    try {
      obj?.close?.();
    } catch {
      // ignore
    }
  };
  safeClose(landmarkerVideo);
  safeClose(landmarkerImage);
  safeClose(detector);
  safeClose(embedder);
  landmarkerVideo = null;
  landmarkerImage = null;
  detector = null;
  embedder = null;
  visionWasm = null;
  visionMod = null;
  offCanvas = null;
  offCtx = null;
  motionCanvas = null;
  motionCtx = null;
  tileCanvas = null;
  tileCtx = null;
  cropCanvas = null;
  cropCtx = null;
  prevRgba = null;
}

// Serialize incoming messages strictly in order so async open/frame/embed calls never overlap.
let chain: Promise<void> = Promise.resolve();
ctx.onmessage = (ev: MessageEvent<FaceAnalysisInMsg>) => {
  const m = ev.data;
  if (m.type === 'close') {
    disposeAll();
    ctx.close();
    return;
  }
  chain = chain
    .then(async () => {
      if (m.type === 'open') {
        await handleOpen(m);
      } else if (m.type === 'frame') {
        await handleFrame(m);
      } else if (m.type === 'embedCrops') {
        await handleEmbedCrops(m);
      }
    })
    .catch((err) => {
      post({
        type: 'error',
        seq: 'seq' in m ? m.seq : undefined,
        message: err instanceof Error ? err.message : String(err),
      });
    });
};
