import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_COLOR_GRADE,
  DEFAULT_TRANSFORM,
  TimelineClip,
} from '../../types/studio';
import {
  buildMotionPresetKeyframes,
  deleteTransformKeyframe,
  evaluateClipTransformAt,
  upsertTransformKeyframe,
} from '../transformKeyframes';
import {
  buildClipPatchFromCustomPreset,
  createCustomPresetFromClip,
  deleteCustomPreset,
  loadCustomPresets,
  saveCustomPreset,
} from '../customPresets';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip_1',
    assetId: 'asset_1',
    trackId: 'V1',
    type: 'video',
    name: 'Hook Clip',
    startTime: 0,
    duration: 4,
    sourceOffset: 0,
    sourceDuration: 10,
    volume: 1,
    speed: 1,
    speedRamp: 'constant',
    transitionIn: 'none',
    transitionOut: 'none',
    transitionDuration: 0.5,
    fadeIn: 0,
    fadeOut: 0,
    audioFadeIn: 0,
    audioFadeOut: 0,
    color: { ...DEFAULT_COLOR_GRADE },
    transform: { ...DEFAULT_TRANSFORM },
    ...overrides,
  };
}

describe('transformKeyframes engine', () => {
  it('falls back to static clip.transform when no keyframes exist', () => {
    const clip = makeClip({ transform: { ...DEFAULT_TRANSFORM, scale: 1.25, x: 18, y: -12 } });
    const evaluated = evaluateClipTransformAt(clip, 2.0);
    expect(evaluated.scale).toBe(1.25);
    expect(evaluated.x).toBe(18);
    expect(evaluated.y).toBe(-12);
  });

  it('interpolates scale and position smoothly and clamps boundaries', () => {
    const clip = makeClip({
      transformKeyframes: [
        { id: 'k1', timeSec: 1, scale: 1, x: 0, y: 0, easing: 'linear' },
        { id: 'k2', timeSec: 3, scale: 1.4, x: 40, y: -20, easing: 'linear' },
      ],
    });

    // Before first keyframe -> clamped to first
    expect(evaluateClipTransformAt(clip, 0).scale).toBe(1);
    expect(evaluateClipTransformAt(clip, 0).x).toBe(0);

    // Midpoint (t=2) -> exact midpoint with linear easing
    const mid = evaluateClipTransformAt(clip, 2);
    expect(mid.scale).toBeCloseTo(1.2, 3);
    expect(mid.x).toBeCloseTo(20, 1);
    expect(mid.y).toBeCloseTo(-10, 1);

    // After last keyframe -> clamped to last
    expect(evaluateClipTransformAt(clip, 5).scale).toBe(1.4);
    expect(evaluateClipTransformAt(clip, 5).x).toBe(40);
  });

  it('upserts, merges nearby timestamps, and deletes keyframes cleanly', () => {
    const first = upsertTransformKeyframe([], { timeSec: 1.0, scale: 1.1, x: 5, y: 0 }, 4);
    expect(first).toHaveLength(1);

    // Within merge tolerance (0.08s) updates existing keyframe in place
    const merged = upsertTransformKeyframe(first, { timeSec: 1.05, scale: 1.25, x: 12, y: -4 }, 4);
    expect(merged).toHaveLength(1);
    expect(merged[0].scale).toBe(1.25);
    expect(merged[0].x).toBe(12);

    // New timestamp gets sorted in chronological order
    const added = upsertTransformKeyframe(merged, { timeSec: 0.2, scale: 1.0, x: 0, y: 0 }, 4);
    expect(added).toHaveLength(2);
    expect(added[0].timeSec).toBe(0.2);
    expect(added[1].timeSec).toBe(1.05);

    const afterDelete = deleteTransformKeyframe(added, added[0].id);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].scale).toBe(1.25);
  });

  it('builds valid Reels motion presets within clip duration', () => {
    const slowZoom = buildMotionPresetKeyframes('slow_zoom_in', 5, DEFAULT_TRANSFORM);
    expect(slowZoom).toHaveLength(2);
    expect(slowZoom[0].timeSec).toBe(0);
    expect(slowZoom[1].timeSec).toBe(5);
    expect(slowZoom[1].scale).toBeGreaterThan(slowZoom[0].scale);

    const punch = buildMotionPresetKeyframes('punch_in', 3, DEFAULT_TRANSFORM);
    expect(punch).toHaveLength(3);
    expect(punch[1].scale).toBeGreaterThan(punch[0].scale);

    const pan = buildMotionPresetKeyframes('pan_left_right', 4, DEFAULT_TRANSFORM);
    expect(pan[0].x).toBeLessThan(0);
    expect(pan[1].x).toBeGreaterThan(0);

    const hook = buildMotionPresetKeyframes('dynamic_hook', 4, DEFAULT_TRANSFORM);
    expect(hook).toHaveLength(4);
    expect(hook[3].timeSec).toBe(4);
  });
});

describe('customPresets engine', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
      },
    });
  });

  it('saves, deduplicates by name, loads, and deletes custom presets', () => {
    const clip = makeClip({
      color: { ...DEFAULT_COLOR_GRADE, contrast: 18, saturation: 22 },
      videoEffect: 'dreamy_glow',
      transitionIn: 'cross_dissolve',
      transformKeyframes: buildMotionPresetKeyframes('slow_zoom_in', 4, DEFAULT_TRANSFORM),
    });

    const p1 = createCustomPresetFromClip('Reels Punch', clip, true);
    const list1 = saveCustomPreset([], p1);
    expect(list1).toHaveLength(1);
    expect(loadCustomPresets()).toHaveLength(1);

    // Saving same name (case-insensitive) replaces instead of duplicating
    const p2 = createCustomPresetFromClip('reels punch', clip, false);
    const list2 = saveCustomPreset(list1, p2);
    expect(list2).toHaveLength(1);
    expect(list2[0].transformKeyframes).toBeUndefined();

    const list3 = deleteCustomPreset(list2, list2[0].id);
    expect(list3).toHaveLength(0);
    expect(loadCustomPresets()).toHaveLength(0);
  });

  it('proportionally scales preset keyframes to fit target clip duration', () => {
    const clip = makeClip({
      duration: 4,
      transformKeyframes: [
        { id: 'a', timeSec: 0, scale: 1, x: 0, y: 0, easing: 'smooth' },
        { id: 'b', timeSec: 2, scale: 1.1, x: 10, y: 0, easing: 'smooth' },
        { id: 'c', timeSec: 4, scale: 1.2, x: 20, y: 0, easing: 'smooth' },
      ],
    });
    const preset = createCustomPresetFromClip('Zoom 4s', clip, true);
    const patch = buildClipPatchFromCustomPreset(preset, 8);

    expect(patch.transformKeyframes).toHaveLength(3);
    expect(patch.transformKeyframes?.[0].timeSec).toBe(0);
    expect(patch.transformKeyframes?.[1].timeSec).toBe(4);
    expect(patch.transformKeyframes?.[2].timeSec).toBe(8);
  });
});
