// Shared, DOM-free face vision math & MediaPipe extraction helpers used by both
// the dedicated background ML Web Worker (OffscreenCanvas) and the main-thread fallback.
import type { FaceDetector, FaceLandmarker } from '@mediapipe/tasks-vision';
import { landmarkGeometry } from '../faceIdentity';

export interface RawFaceDetection {
  x: number;
  y: number;
  w: number;
  h: number;
  mouthX?: number;
  mouthY?: number;
  eyeY?: number;
  mouthOpenRatio?: number;
  jawBlendshape?: number;
  gazeYaw?: number;
  confidence: number;
  fromLandmarker?: boolean;
  /** Scale-invariant landmark shape for identity matching across shots. */
  geometry?: number[];
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function rectOverlapMinRatio(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const minA = Math.min(a.w * a.h, b.w * b.h);
  return minA > 0 ? (ix * iy) / minA : 0;
}

/** Fast visual cut detector between consecutive downsampled frames. */
export function computeFrameCutDelta(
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

/** Forehead-compensated frame-to-frame lip luminance delta (fallback / supplement). */
export function computeMouthRegionMotion(
  curRgba: Uint8ClampedArray,
  prevRgba: Uint8ClampedArray | null,
  w: number,
  h: number,
  box: RawFaceDetection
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

/** Extract normalized face boxes, MAR, jaw blendshape, gaze yaw, and geometry from FaceLandmarker. */
export function detectWithFaceLandmarkerCanvas(
  landmarker: FaceLandmarker,
  canvas: HTMLCanvasElement | OffscreenCanvas,
  videoTimestampMs?: number
): RawFaceDetection[] {
  const aspect = canvas.width / Math.max(1, canvas.height);
  const res =
    videoTimestampMs != null
      ? landmarker.detectForVideo(canvas as unknown as HTMLCanvasElement, videoTimestampMs)
      : landmarker.detect(canvas as unknown as HTMLCanvasElement);
  const landmarksList = res.faceLandmarks || [];
  const blendshapesList = res.faceBlendshapes || [];
  const faces: RawFaceDetection[] = [];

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
    const eyeCenterX = (leftEye.x + rightEye.x) * 0.5;
    const eyeSpan = Math.max(0.015, Math.abs(rightEye.x - leftEye.x));
    const gazeYaw = noseTip ? clamp((noseTip.x - eyeCenterX) / (eyeSpan * 0.5), -1, 1) : 0;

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

/** Map BlazeFace pixel detections back into full-frame normalized coordinates. */
export function mapBlazeFaceDetections(
  dets: ReturnType<FaceDetector['detect']>['detections'],
  srcX: number,
  srcY: number,
  srcW: number,
  srcH: number,
  canvasW: number,
  canvasH: number,
  scanW: number,
  scanH: number
): RawFaceDetection[] {
  return (dets || [])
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
        mouthX: mouthKp ? clamp((srcX + mouthKp.x * srcW) / scanW, 0, 1) : nx + nw * 0.5,
        mouthY: mouthKp ? clamp((srcY + mouthKp.y * srcH) / scanH, 0, 1) : ny + nh * 0.74,
        confidence: score,
      };
    });
}

/** Universal false-positive geometry filter rejecting tiny background artifacts & implausible boxes. */
export function filterPlausibleFaces(
  faces: RawFaceDetection[],
  scanW: number,
  scanH: number
): RawFaceDetection[] {
  let filtered = faces.filter((f) => {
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

  if (filtered.length > 1) {
    const maxArea = Math.max(...filtered.map((f) => f.w * f.h));
    if (maxArea > 0.01) {
      filtered = filtered.filter((f) => f.w * f.h >= Math.max(0.0024, maxArea * 0.18));
    }
  }
  return filtered;
}
