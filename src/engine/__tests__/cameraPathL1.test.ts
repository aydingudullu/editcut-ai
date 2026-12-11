import { describe, expect, it } from 'vitest';
import {
  countMovingSamples,
  measurePathShake,
  solveL1CameraPath,
  solveL1CameraPathWithCuts,
} from '../tracking/cameraPathL1';

function noise(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647 - 0.5;
  };
}

describe('L1 camera path', () => {
  it('holds a perfectly still camera on a talking head with detector jitter', () => {
    const rnd = noise(7);
    const subject = Array.from({ length: 150 }, () => 0.45 + rnd() * 0.05);
    const { path } = solveL1CameraPath(subject);
    expect(countMovingSamples(path)).toBe(0);
    expect(measurePathShake(path)).toBeLessThan(measurePathShake(subject) / 1000);
    // Still framed on the subject (close to the median).
    expect(Math.abs(path[0] - 0.45)).toBeLessThan(0.02);
  });

  it('turns a walking subject into a smooth constant-speed pan', () => {
    const rnd = noise(11);
    const n = 150;
    const subject = Array.from({ length: n }, (_, t) => 0.2 + (0.5 * t) / (n - 1) + rnd() * 0.03);
    const { path } = solveL1CameraPath(subject);
    expect(measurePathShake(path)).toBeLessThan(measurePathShake(subject) / 100);
    const meanDev = path.reduce((a, p, t) => a + Math.abs(p - subject[t]), 0) / n;
    expect(meanDev).toBeLessThan(0.015);
    // Moves in one direction only: no back-and-forth wobble.
    for (let t = 1; t < n; t++) expect(path[t]).toBeGreaterThanOrEqual(path[t - 1] - 1e-4);
  });

  it('never lets the subject leave the safe area', () => {
    const rnd = noise(3);
    const subject = Array.from({ length: 200 }, (_, t) => 0.5 + 0.25 * Math.sin(t / 15) + rnd() * 0.04);
    const slack = 0.05;
    const { path } = solveL1CameraPath(subject, { slack });
    path.forEach((p, t) => expect(Math.abs(p - subject[t])).toBeLessThanOrEqual(slack + 1e-9));
  });

  it('keeps the crop inside the frame limits', () => {
    const subject = Array.from({ length: 60 }, (_, t) => (t < 30 ? 0.05 : 0.95));
    const path = solveL1CameraPathWithCuts(subject, { min: 0.2, max: 0.8 });
    path.forEach((p) => {
      expect(p).toBeGreaterThanOrEqual(0.2);
      expect(p).toBeLessThanOrEqual(0.8);
    });
  });

  it('cuts instead of sweeping when the subject jumps', () => {
    const rnd = noise(5);
    const subject = Array.from({ length: 120 }, (_, t) => (t < 60 ? 0.3 : 0.7) + rnd() * 0.02);
    const path = solveL1CameraPathWithCuts(subject);
    expect(path).toHaveLength(120);
    // Still on each side, one jump in the middle.
    expect(countMovingSamples(path.slice(0, 60))).toBe(0);
    expect(countMovingSamples(path.slice(60))).toBe(0);
    expect(path[60] - path[59]).toBeGreaterThan(0.3);
  });

  it('handles tiny inputs', () => {
    expect(solveL1CameraPath([]).path).toEqual([]);
    expect(solveL1CameraPath([0.4, 0.42]).path).toHaveLength(2);
  });

  it('solves a ten-minute track quickly', () => {
    const rnd = noise(9);
    const subject = Array.from({ length: 3000 }, (_, t) => 0.5 + 0.2 * Math.sin(t / 200) + rnd() * 0.03);
    const start = performance.now();
    const { path } = solveL1CameraPath(subject);
    expect(performance.now() - start).toBeLessThan(3000);
    expect(path).toHaveLength(3000);
  });
});

describe('resmoothFocalTrack with the L1 solver', () => {
  it('holds a jittery talking head still and keeps every keyframe in range', async () => {
    const { resmoothFocalTrack } = await import('../faceTrackingEngine');
    const rnd = noise(21);
    const raw = Array.from({ length: 80 }, (_, k) => ({
      time: k * 0.25,
      focalX: 0,
      focalY: 0,
      targetNormX: 0.55 + rnd() * 0.06,
      targetNormY: 0.34 + rnd() * 0.04,
      zoom: 1.1,
      activeSpeakerId: 1,
      faces: [],
    }));
    const out = resmoothFocalTrack(raw, 'balanced', { pathSolver: 'l1' }, '9:16');
    expect(out).toHaveLength(80);
    const xs = out.map((k) => k.targetNormX!);
    expect(countMovingSamples(xs)).toBe(0);
    out.forEach((k) => {
      expect(k.targetNormX!).toBeGreaterThanOrEqual(0.06);
      expect(k.targetNormX!).toBeLessThanOrEqual(0.94);
    });
  });

  it('follows a walking subject without the rule-based stair steps', async () => {
    const { resmoothFocalTrack } = await import('../faceTrackingEngine');
    const rnd = noise(4);
    const raw = Array.from({ length: 100 }, (_, k) => ({
      time: k * 0.25,
      focalX: 0,
      focalY: 0,
      targetNormX: 0.2 + 0.6 * (k / 99) + rnd() * 0.04,
      targetNormY: 0.35,
      zoom: 1.1,
      activeSpeakerId: 1,
      faces: [],
    }));
    const l1 = resmoothFocalTrack(raw, 'balanced', { pathSolver: 'l1' }, '9:16').map((k) => k.targetNormX!);
    const rules = resmoothFocalTrack(raw, 'balanced', {}, '9:16').map((k) => k.targetNormX!);
    expect(measurePathShake(l1)).toBeLessThan(measurePathShake(rules));
  });
});
