import type {
  CameraTrackKeyframe,
  Language,
  MediaAsset,
  TimelineClip,
} from '../types/studio';

/**
 * Automatic Content Type Classifier & Screen Recording Cursor/UI Tracker.
 *
 * Adapted from claude-shorts `detect_content.py` and `compute_reframe.py`:
 *   1. Classifies sampled frames into `talking_head`, `podcast`, or `screen`
 *      based on face count, face area ratio, and horizontal center bias.
 *   2. For screen recordings / tutorials / demos (where no face is present),
 *      detects small moving cursor/UI interaction clusters via consecutive
 *      grayscale frame differencing while rejecting full-screen scroll flashes,
 *      then smooths the pan path into standard `CameraTrackKeyframe[]`.
 */

export type DetectedContentType = 'talking_head' | 'podcast' | 'screen';

export interface FaceSampleStatsInput {
  faceCount: number;
  /** Fraction of frame area (0..1) per detected face. */
  faceAreas: number[];
  /** Normalized X centers (0..1) per detected face. */
  faceCenterXs: number[];
}

export interface ContentClassificationResult {
  contentType: DetectedContentType;
  confidence: number;
  avgFaceCount: number;
  avgFaceAreaPct: number;
  centerBias: number;
}

/**
 * Classify footage as `talking_head`, `podcast`, or `screen`
 * using the exact heuristic thresholds from claude-shorts `detect_content.py`.
 */
export function classifyVideoContentType(
  samples: FaceSampleStatsInput[]
): ContentClassificationResult {
  if (samples.length === 0) {
    return {
      contentType: 'screen',
      confidence: 0.5,
      avgFaceCount: 0,
      avgFaceAreaPct: 0,
      centerBias: 0,
    };
  }

  let totalFaces = 0;
  const allAreas: number[] = [];
  const allCenterXs: number[] = [];
  let multiFaceFrames = 0;

  for (const s of samples) {
    totalFaces += s.faceCount;
    if (s.faceCount >= 2) multiFaceFrames++;
    for (const a of s.faceAreas) allAreas.push(a * 100);
    for (const x of s.faceCenterXs) allCenterXs.push(x);
  }

  const avgFaceCount = totalFaces / samples.length;
  const avgFaceAreaPct =
    allAreas.length > 0 ? allAreas.reduce((s, v) => s + v, 0) / allAreas.length : 0;
  const centerBias =
    allCenterXs.length > 0
      ? 1 -
        (allCenterXs.reduce((s, x) => s + Math.abs(x - 0.5), 0) / allCenterXs.length) * 2
      : 0;

  // Rule 1: Podcast / multi-speaker (2+ faces in at least 35% of frames or avg >= 1.55)
  if (avgFaceCount >= 1.55 || multiFaceFrames / samples.length >= 0.35) {
    return {
      contentType: 'podcast',
      confidence: Number(Math.min(0.98, 0.72 + (avgFaceCount - 1.2) * 0.25).toFixed(2)),
      avgFaceCount: Number(avgFaceCount.toFixed(2)),
      avgFaceAreaPct: Number(avgFaceAreaPct.toFixed(2)),
      centerBias: Number(centerBias.toFixed(3)),
    };
  }

  // Rule 2: Screen recording (< 0.5 avg faces, or tiny corner PiP webcam < 4.2% area)
  if (avgFaceCount < 0.5 || avgFaceAreaPct < 4.2) {
    return {
      contentType: 'screen',
      confidence: Number(Math.min(0.96, avgFaceCount < 0.2 ? 0.92 : 0.78).toFixed(2)),
      avgFaceCount: Number(avgFaceCount.toFixed(2)),
      avgFaceAreaPct: Number(avgFaceAreaPct.toFixed(2)),
      centerBias: Number(centerBias.toFixed(3)),
    };
  }

  // Rule 3: Single-speaker talking head
  return {
    contentType: 'talking_head',
    confidence: Number(Math.min(0.97, 0.75 + Math.max(0, centerBias) * 0.2).toFixed(2)),
    avgFaceCount: Number(avgFaceCount.toFixed(2)),
    avgFaceAreaPct: Number(avgFaceAreaPct.toFixed(2)),
    centerBias: Number(centerBias.toFixed(3)),
  };
}

export interface CursorPointSample {
  t: number;
  xNorm: number;
  yNorm: number;
  detected: boolean;
}

/**
 * Detect a cursor / small UI focus change between two grayscale luma buffers (`0..255`).
 * Uses a fast 2D grid clustering pass to isolate small moving blobs (0.15%..14% of frame area)
 * while ignoring full-screen scroll flashes (> 22% changed pixels).
 */
export function detectCursorPointFromLuma(
  prevLuma: Uint8Array,
  currLuma: Uint8Array,
  width: number,
  height: number,
  lastX = 0.5,
  lastY = 0.5,
  diffThreshold = 26
): { xNorm: number; yNorm: number; detected: boolean } {
  const totalPx = width * height;
  if (totalPx === 0 || prevLuma.length < totalPx || currLuma.length < totalPx) {
    return { xNorm: lastX, yNorm: lastY, detected: false };
  }

  // Coarse 16x9 grid accumulator for fast cursor-sized cluster localization
  const cols = 16;
  const rows = 9;
  const cellCounts = new Uint32Array(cols * rows);
  const cellSumX = new Float32Array(cols * rows);
  const cellSumY = new Float32Array(cols * rows);
  let totalChanged = 0;

  for (let y = 0; y < height; y++) {
    const r = Math.min(rows - 1, Math.floor((y * rows) / height));
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      if (Math.abs(currLuma[idx] - prevLuma[idx]) > diffThreshold) {
        totalChanged++;
        const c = Math.min(cols - 1, Math.floor((x * cols) / width));
        const ci = r * cols + c;
        cellCounts[ci]++;
        cellSumX[ci] += x;
        cellSumY[ci] += y;
      }
    }
  }

  const changedRatio = totalChanged / totalPx;
  // Reject completely static frames (<0.05%) and full-screen scroll/scene flashes (>22%)
  if (changedRatio < 0.0005 || changedRatio > 0.22) {
    return { xNorm: lastX, yNorm: lastY, detected: false };
  }

  // Find candidate active cells with cursor/UI-interaction density, preferring proximity to lastX/lastY
  const minCellPx = Math.max(3, Math.round(totalPx * 0.0004));
  const maxCellPx = Math.max(25, Math.round((totalPx / (cols * rows)) * 0.85));
  let bestScore = Infinity;
  let bestX = lastX;
  let bestY = lastY;
  let found = false;

  for (let ci = 0; ci < cols * rows; ci++) {
    const cnt = cellCounts[ci];
    if (cnt < minCellPx || cnt > maxCellPx) continue;
    const cx = cellSumX[ci] / cnt / width;
    const cy = cellSumY[ci] / cnt / height;
    const dist = Math.hypot(cx - lastX, (cy - lastY) * 0.6);
    // Favor close continuity while rewarding crisper cursor motion
    const score = dist - Math.min(0.15, (cnt / maxCellPx) * 0.12);
    if (score < bestScore) {
      bestScore = score;
      bestX = cx;
      bestY = cy;
      found = true;
    }
  }

  return {
    xNorm: Number(Math.max(0.08, Math.min(0.92, bestX)).toFixed(4)),
    yNorm: Number(Math.max(0.1, Math.min(0.9, bestY)).toFixed(4)),
    detected: found,
  };
}

/** Moving-average smoother for cursor pan samples (adapted from claude-shorts compute_reframe.py). */
export function smoothCursorSamples(
  samples: CursorPointSample[],
  windowSize = 5
): CursorPointSample[] {
  if (samples.length < windowSize || windowSize <= 1) return samples;
  const half = Math.floor(windowSize / 2);
  return samples.map((s, i) => {
    if (i < half || i >= samples.length - half) return s;
    let sumX = 0;
    let sumY = 0;
    for (let k = i - half; k <= i + half; k++) {
      sumX += samples[k].xNorm;
      sumY += samples[k].yNorm;
    }
    return {
      ...s,
      xNorm: Number((sumX / windowSize).toFixed(4)),
      yNorm: Number((sumY / windowSize).toFixed(4)),
    };
  });
}

/** Convert smoothed cursor samples into standard studio CameraTrackKeyframes for 9:16 vertical panning. */
export function cursorSamplesToKeyframes(
  samples: CursorPointSample[],
  zoom = 1.65
): CameraTrackKeyframe[] {
  const smoothed = smoothCursorSamples(samples, 5);
  return smoothed.map((s) => ({
    time: Number(s.t.toFixed(3)),
    // Convert normalized [0..1] into studio focalX/focalY [-1..1]
    focalX: Number(Math.max(-0.85, Math.min(0.85, (s.xNorm - 0.5) * 2)).toFixed(4)),
    focalY: Number(Math.max(-0.5, Math.min(0.5, (s.yNorm - 0.5) * 1.2)).toFixed(4)),
    zoom,
    activeSpeakerId: null,
    faces: [],
    verticalLayout: 'auto_speaker',
  }));
}

function rgbaToLuma(rgba: Uint8ClampedArray, out: Uint8Array): void {
  const n = out.length;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    out[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
}

/**
 * Scan timeline video clips at ~2.5 FPS to track mouse cursor / active UI motion
 * in screen recordings and tutorials without blocking the main UI.
 */
export async function scanTimelineForCursorTracking(params: {
  clips: TimelineClip[];
  assets: Map<string, MediaAsset>;
  lang?: Language;
  onProgress?: (progress: number, statusLabel: string) => void;
  signal?: AbortSignal;
}): Promise<{ keyframes: CameraTrackKeyframe[]; rawKeyframes: CameraTrackKeyframe[]; samplesCount: number }> {
  const { clips, assets, lang = 'tr', onProgress, signal } = params;
  const videoClips = clips
    .filter((c) => c.type === 'video' && c.duration > 0)
    .sort((a, b) => a.startTime - b.startTime);

  if (videoClips.length === 0) {
    return { keyframes: [], rawKeyframes: [], samplesCount: 0 };
  }

  const totalDur = Math.max(...videoClips.map((c) => c.startTime + c.duration));
  const sampleStep = Math.max(0.35, Math.min(0.6, totalDur / 240));
  const scanW = 160;
  const scanH = 90;

  const canvas = document.createElement('canvas');
  canvas.width = scanW;
  canvas.height = scanH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { keyframes: [], rawKeyframes: [], samplesCount: 0 };

  const hiddenVideos = new Map<string, HTMLVideoElement>();
  const getVideo = async (assetId: string): Promise<HTMLVideoElement | null> => {
    if (hiddenVideos.has(assetId)) return hiddenVideos.get(assetId)!;
    const asset = assets.get(assetId);
    if (!asset?.url) return null;
    const v = document.createElement('video');
    v.src = asset.url;
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.crossOrigin = 'anonymous';
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      v.onloadeddata = done;
      v.onerror = done;
      setTimeout(done, 4000);
    });
    hiddenVideos.set(assetId, v);
    return v;
  };

  const samples: CursorPointSample[] = [];
  let prevLuma: Uint8Array | null = null;
  let currLuma = new Uint8Array(scanW * scanH);
  let lastX = 0.5;
  let lastY = 0.5;
  const totalSteps = Math.max(1, Math.ceil(totalDur / sampleStep));

  try {
    for (let step = 0; step <= totalSteps; step++) {
      if (signal?.aborted) throw new DOMException('Cursor scan cancelled', 'AbortError');
      const t = Math.min(totalDur, step * sampleStep);
      const clip = videoClips.find((c) => t >= c.startTime && t <= c.startTime + c.duration);
      if (!clip) continue;
      const video = await getVideo(clip.assetId);
      if (!video || video.readyState < 2) continue;

      const srcTime = Math.max(
        0,
        Math.min(
          Math.max(0, (video.duration || clip.sourceDuration) - 0.05),
          clip.sourceOffset + (t - clip.startTime) * (clip.speed || 1)
        )
      );
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
        try {
          video.currentTime = srcTime;
        } catch {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        }
        setTimeout(() => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        }, 450);
      });

      ctx.drawImage(video, 0, 0, scanW, scanH);
      const imgData = ctx.getImageData(0, 0, scanW, scanH).data;
      rgbaToLuma(imgData, currLuma);

      if (prevLuma) {
        const pt = detectCursorPointFromLuma(prevLuma, currLuma, scanW, scanH, lastX, lastY);
        lastX = pt.xNorm;
        lastY = pt.yNorm;
        samples.push({ t, xNorm: lastX, yNorm: lastY, detected: pt.detected });
      } else {
        samples.push({ t, xNorm: 0.5, yNorm: 0.5, detected: false });
      }

      const tmp: Uint8Array = prevLuma ?? new Uint8Array(scanW * scanH);
      tmp.set(currLuma);
      prevLuma = tmp;

      if (step % 4 === 0) {
        onProgress?.(
          Math.min(0.95, 0.08 + (step / totalSteps) * 0.85),
          lang === 'tr'
            ? `Ekran / İmleç takibi taranıyor (${Math.round((step / totalSteps) * 100)}%)...`
            : `Scanning screen / cursor motion (${Math.round((step / totalSteps) * 100)}%)...`
        );
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    hiddenVideos.forEach((v) => {
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {
        // ignore
      }
    });
    hiddenVideos.clear();
  }

  const keyframes = cursorSamplesToKeyframes(samples, 1.65);
  onProgress?.(1, lang === 'tr' ? 'Ekran / İmleç takibi hazır' : 'Screen / cursor tracking ready');
  return { keyframes, rawKeyframes: keyframes, samplesCount: samples.length };
}
