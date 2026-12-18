// Picking and dragging text and solid layers on the player. The compositor
// reports where each layer rests (LayerBox, in canvas pixels); these helpers
// turn a pointer on the player into a layer and a drag into a new position.
import { invertCaptionYPercent, type LayerBox } from './compositor';

/** The part of the element that shows the canvas, as `object-fit: contain` draws it. */
export function canvasContentRect(
  el: { left: number; top: number; width: number; height: number },
  canvasW: number,
  canvasH: number
): { left: number; top: number; width: number; height: number } {
  if (canvasW <= 0 || canvasH <= 0 || el.width <= 0 || el.height <= 0) return el;
  const scale = Math.min(el.width / canvasW, el.height / canvasH);
  const width = canvasW * scale;
  const height = canvasH * scale;
  return { left: el.left + (el.width - width) / 2, top: el.top + (el.height - height) / 2, width, height };
}

function contains(box: LayerBox, x: number, y: number, slop: number): boolean {
  // Undo the layer's rotation around its centre, then test the plain box.
  const rad = (-box.rotation * Math.PI) / 180;
  const dx = x - box.cx;
  const dy = y - box.cy;
  const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
  return Math.abs(rx) <= box.w / 2 + slop && Math.abs(ry) <= box.h / 2 + slop;
}

/**
 * The layer under the canvas point (x, y): the one drawn last (on top) wins,
 * and a small layer wins over a full-frame one it sits on.
 */
export function hitTestLayerBoxes(boxes: LayerBox[], x: number, y: number, slop = 4): LayerBox | null {
  const hits = boxes.filter((b) => contains(b, x, y, slop));
  if (hits.length === 0) return null;
  const topmost = hits[hits.length - 1];
  const smallest = hits.reduce((a, b) => (b.w * b.h < a.w * a.h ? b : a));
  // A text on a full-frame solid: pick the text even if the solid is on top.
  return smallest.w * smallest.h < topmost.w * topmost.h * 0.5 ? smallest : topmost;
}

export interface SnappedMove {
  dx: number;
  dy: number;
  /** Centre lines the layer snapped to, to show while dragging. */
  guideV: boolean;
  guideH: boolean;
}

/**
 * A drag of (dx, dy) canvas pixels from the box's resting place, pulled onto
 * the frame's centre lines when the layer's centre comes within `threshold`.
 */
export function snapLayerMove(
  box: LayerBox,
  dx: number,
  dy: number,
  width: number,
  height: number,
  threshold = Math.min(width, height) * 0.015
): SnappedMove {
  let outDx = dx;
  let outDy = dy;
  const cx = box.cx + dx;
  const cy = box.cy + dy;
  const guideV = Math.abs(cx - width / 2) <= threshold;
  const guideH = Math.abs(cy - height / 2) <= threshold;
  if (guideV) outDx = width / 2 - box.cx;
  if (guideH) outDy = height / 2 - box.cy;
  return { dx: outDx, dy: outDy, guideV, guideH };
}

/**
 * Converts a dragged caption center (cx, cy) in canvas pixels to CaptionStyle
 * percentages (positionX, positionY in 5..95), inverting the portrait lower-third
 * curve so the caption tracks the user's pointer 1:1 on every aspect ratio.
 */
export function captionPositionFromCanvas(
  cx: number,
  cy: number,
  width: number,
  height: number
): { positionX: number; positionY: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const rawX = Math.max(5, Math.min(95, (cx / safeW) * 100));
  const visualY = Math.max(5, Math.min(95, (cy / safeH) * 100));
  const rawY = invertCaptionYPercent(visualY, safeW, safeH);
  return {
    positionX: Math.round(rawX),
    positionY: Math.round(rawY),
  };
}
