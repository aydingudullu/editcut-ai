import { describe, expect, it } from 'vitest';
import {
  FaceTracker,
  countIdSwitches,
  hungarian,
  iou,
  type TrackerDetection,
} from '../tracking/faceTracker';

const face = (cx: number, cy: number, h = 0.2, score = 0.9, descriptor?: number[]): TrackerDetection => ({
  x: cx - (h * 0.56) / 2,
  y: cy - h / 2,
  w: h * 0.56,
  h,
  score,
  descriptor,
});

describe('hungarian', () => {
  it('finds the globally best assignment, not the greedy one', () => {
    // Greedy would take (0,0)=1 and then be forced into (1,1)=10.
    const cost = [
      [1, 2],
      [2, 10],
    ];
    expect(hungarian(cost)).toEqual([1, 0]);
  });

  it('handles more rows than columns', () => {
    const res = hungarian([[5], [1], [3]]);
    expect(res.filter((c) => c === 0)).toHaveLength(1);
    expect(res[1]).toBe(0);
  });
});

describe('FaceTracker', () => {
  it('keeps one id for a face moving faster than its own width between samples', () => {
    const tr = new FaceTracker();
    const ids: number[] = [];
    // 0.25 s sampling, face crosses the frame at ~0.5 widths per second.
    for (let k = 0; k < 16; k++) {
      const res = tr.update(k * 0.25, [face(0.15 + k * 0.045, 0.4)]);
      ids.push(res.trackIds[0]!);
    }
    expect(new Set(ids).size).toBe(1);
  });

  it('does not swap two faces that cross each other', () => {
    const tr = new FaceTracker();
    const frames: Array<Array<{ gt: string; track: number | null }>> = [];
    for (let k = 0; k <= 20; k++) {
      const t = k * 0.2;
      const a = face(0.2 + k * 0.03, 0.4, 0.18);
      const b = face(0.8 - k * 0.03, 0.45, 0.22);
      const res = tr.update(t, [a, b]);
      frames.push([
        { gt: 'A', track: res.trackIds[0] },
        { gt: 'B', track: res.trackIds[1] },
      ]);
    }
    expect(countIdSwitches(frames)).toBe(0);
    expect(frames.at(-1)![0].track).not.toBe(frames.at(-1)![1].track);
  });

  it('keeps the id through a short detector dropout', () => {
    const tr = new FaceTracker();
    const first = tr.update(0, [face(0.3, 0.4)]).trackIds[0];
    tr.update(0.25, [face(0.32, 0.4)]);
    tr.update(0.5, []);
    tr.update(0.75, []);
    const after = tr.update(1.0, [face(0.4, 0.4)]).trackIds[0];
    expect(after).toBe(first);
  });

  it('uses low-confidence detections only to extend tracks', () => {
    const tr = new FaceTracker();
    const id = tr.update(0, [face(0.5, 0.4)]).trackIds[0];
    tr.update(0.2, [face(0.5, 0.4)]);
    // Motion blur: the same face, low score, plus a low-score blob elsewhere.
    const res = tr.update(0.4, [face(0.52, 0.4, 0.2, 0.3), face(0.1, 0.8, 0.1, 0.3)]);
    expect(res.trackIds[0]).toBe(id);
    expect(res.trackIds[1]).toBeNull();
    expect(res.created).toHaveLength(0);
  });

  it('never confirms a one-frame false positive', () => {
    const tr = new FaceTracker();
    tr.update(0, [face(0.3, 0.4)]);
    tr.update(0.2, [face(0.3, 0.4), face(0.85, 0.2, 0.08)]);
    tr.update(0.4, [face(0.3, 0.4)]);
    const confirmed = tr.snapshot().filter((t) => t.state === 'confirmed');
    expect(confirmed).toHaveLength(1);
  });

  it('re-links a face that comes back after a long occlusion by its descriptor', () => {
    const tr = new FaceTracker({ maxLostSec: 3 });
    const descA = [1, 0, 0.2, 0.1];
    const id = tr.update(0, [face(0.2, 0.4, 0.2, 0.9, descA)]).trackIds[0];
    tr.update(0.25, [face(0.2, 0.4, 0.2, 0.9, descA)]);
    for (let k = 2; k < 8; k++) tr.update(k * 0.25, []);
    // Reappears on the other side of the frame.
    const res = tr.update(2.0, [face(0.75, 0.4, 0.2, 0.9, [0.98, 0.02, 0.21, 0.1])]);
    expect(res.trackIds[0]).toBe(id);
    expect(res.relinked).toEqual([id]);
  });

  it('refuses a match when descriptors clearly disagree', () => {
    const tr = new FaceTracker();
    const id = tr.update(0, [face(0.5, 0.4, 0.2, 0.9, [1, 0, 0])]).trackIds[0];
    tr.update(0.2, [face(0.5, 0.4, 0.2, 0.9, [1, 0, 0])]);
    // A different person steps into the same spot.
    const res = tr.update(0.4, [face(0.51, 0.4, 0.2, 0.9, [0, 1, 0])]);
    expect(res.trackIds[0]).not.toBe(id);
  });

  it('forgets tracks after maxLostSec and on reset', () => {
    const tr = new FaceTracker({ maxLostSec: 0.5 });
    const id = tr.update(0, [face(0.3, 0.4)]).trackIds[0];
    tr.update(0.2, [face(0.3, 0.4)]);
    const later = tr.update(1.0, [face(0.3, 0.4)]).trackIds[0];
    expect(later).not.toBe(id);
    tr.reset();
    expect(tr.snapshot()).toHaveLength(0);
  });

  it('computes IoU', () => {
    expect(iou({ x: 0, y: 0, w: 1, h: 1 }, { x: 0.5, y: 0, w: 1, h: 1 })).toBeCloseTo(1 / 3);
  });
});
