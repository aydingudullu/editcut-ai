import type {
  TimelineClip,
  TransformKeyframe,
  TransformKeyframeEasing,
  TransformSettings,
} from '../types/studio';

export type MotionPresetId =
  | 'slow_zoom_in'
  | 'punch_in'
  | 'zoom_out'
  | 'pan_left_right'
  | 'dynamic_hook';

export interface MotionPresetSpec {
  id: MotionPresetId;
  labelTr: string;
  labelEn: string;
  descTr: string;
  descEn: string;
}

export const MOTION_PRESETS: MotionPresetSpec[] = [
  {
    id: 'slow_zoom_in',
    labelTr: 'Yavaş Zoom-In',
    labelEn: 'Slow Zoom-In',
    descTr: '100% → 114% akıcı yakınlaşma',
    descEn: 'Smooth 100% → 114% push-in',
  },
  {
    id: 'punch_in',
    labelTr: 'Hızlı Punch-In',
    labelEn: 'Hook Punch-In',
    descTr: 'İlk 0.6s içinde 118% vurgu',
    descEn: 'Quick 118% emphasis in 0.6s',
  },
  {
    id: 'zoom_out',
    labelTr: 'Geri Çekilme',
    labelEn: 'Zoom-Out Reveal',
    descTr: '116% → 100% açılış',
    descEn: '116% → 100% smooth reveal',
  },
  {
    id: 'pan_left_right',
    labelTr: 'Yatay Pan',
    labelEn: 'Horizontal Pan',
    descTr: '112% ölçekte sola → sağa kaydırma',
    descEn: '112% scale left → right glide',
  },
  {
    id: 'dynamic_hook',
    labelTr: 'Reels Kanca',
    labelEn: 'Reels Hook Pulse',
    descTr: 'Başta vurgu, ortada sabit, sonda nefes',
    descEn: 'Opening punch + steady hold + gentle lift',
  },
];

function applyEasing(u: number, easing: TransformKeyframeEasing = 'smooth'): number {
  const t = Math.max(0, Math.min(1, u));
  if (easing === 'linear') return t;
  if (easing === 'ease_in') return t * t;
  if (easing === 'ease_out') return 1 - (1 - t) * (1 - t);
  // Smoothstep (cubic ease-in-out)
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

/**
 * Evaluates a clip's effective TransformSettings at a clip-local timestamp (0..clip.duration).
 * Returns clip.transform unchanged when no transformKeyframes exist.
 */
export function evaluateClipTransformAt(
  clip: Pick<TimelineClip, 'transform' | 'transformKeyframes'>,
  localTimeSec: number
): TransformSettings {
  const base = clip.transform;
  const kfs = clip.transformKeyframes;
  if (!kfs || kfs.length === 0) return base;

  const sorted = kfs.length > 1 ? [...kfs].sort((a, b) => a.timeSec - b.timeSec) : kfs;
  const t = Math.max(0, localTimeSec);

  if (sorted.length === 1 || t <= sorted[0].timeSec) {
    const k = sorted[0];
    return {
      ...base,
      scale: k.scale,
      x: k.x,
      y: k.y,
      rotation: k.rotation ?? base.rotation,
      opacity: k.opacity ?? base.opacity,
    };
  }

  const last = sorted[sorted.length - 1];
  if (t >= last.timeSec) {
    return {
      ...base,
      scale: last.scale,
      x: last.x,
      y: last.y,
      rotation: last.rotation ?? base.rotation,
      opacity: last.opacity ?? base.opacity,
    };
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (t >= a.timeSec && t <= b.timeSec) {
      const span = Math.max(0.0001, b.timeSec - a.timeSec);
      const u = applyEasing((t - a.timeSec) / span, b.easing ?? a.easing ?? 'smooth');
      return {
        ...base,
        scale: Number(lerp(a.scale, b.scale, u).toFixed(4)),
        x: Number(lerp(a.x, b.x, u).toFixed(2)),
        y: Number(lerp(a.y, b.y, u).toFixed(2)),
        rotation: Number(lerp(a.rotation ?? base.rotation, b.rotation ?? base.rotation, u).toFixed(2)),
        opacity: Number(lerp(a.opacity ?? base.opacity, b.opacity ?? base.opacity, u).toFixed(3)),
      };
    }
  }

  return base;
}

/**
 * Adds or updates a transform keyframe near timeSec (merging within mergeToleranceSec).
 */
export function upsertTransformKeyframe(
  existing: TransformKeyframe[] | undefined,
  nextKf: Omit<TransformKeyframe, 'id'> & { id?: string },
  clipDurationSec: number,
  mergeToleranceSec = 0.08
): TransformKeyframe[] {
  const clampedTime = Number(
    Math.max(0, Math.min(Math.max(0.05, clipDurationSec), nextKf.timeSec)).toFixed(2)
  );
  const list = [...(existing ?? [])];
  const idx = list.findIndex((k) => Math.abs(k.timeSec - clampedTime) <= mergeToleranceSec);
  const entry: TransformKeyframe = {
    id: nextKf.id ?? (idx >= 0 ? list[idx].id : `tkf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    timeSec: clampedTime,
    scale: Number(Math.max(0.2, Math.min(3.0, nextKf.scale)).toFixed(3)),
    x: Math.round(Math.max(-500, Math.min(500, nextKf.x))),
    y: Math.round(Math.max(-500, Math.min(500, nextKf.y))),
    rotation: nextKf.rotation,
    opacity: nextKf.opacity,
    easing: nextKf.easing ?? 'smooth',
  };
  if (idx >= 0) {
    list[idx] = entry;
  } else {
    list.push(entry);
  }
  return list.sort((a, b) => a.timeSec - b.timeSec);
}

export function deleteTransformKeyframe(
  existing: TransformKeyframe[] | undefined,
  keyframeId: string
): TransformKeyframe[] {
  return (existing ?? []).filter((k) => k.id !== keyframeId);
}

/**
 * Generates ready-to-use keyframe animations tailored for short-form Reels/Shorts edits.
 */
export function buildMotionPresetKeyframes(
  presetId: MotionPresetId,
  clipDurationSec: number,
  base: TransformSettings
): TransformKeyframe[] {
  const dur = Math.max(0.4, clipDurationSec);
  const baseScale = Math.max(0.5, base.scale || 1);
  const mk = (
    suffix: string,
    timeSec: number,
    scale: number,
    x: number,
    y: number,
    easing: TransformKeyframeEasing = 'smooth'
  ): TransformKeyframe => ({
    id: `tkf_${presetId}_${suffix}`,
    timeSec: Number(Math.max(0, Math.min(dur, timeSec)).toFixed(2)),
    scale: Number(Math.max(0.2, Math.min(3.0, scale)).toFixed(3)),
    x: Math.round(x),
    y: Math.round(y),
    rotation: base.rotation,
    opacity: base.opacity,
    easing,
  });

  switch (presetId) {
    case 'slow_zoom_in':
      return [
        mk('0', 0, baseScale, base.x, base.y, 'smooth'),
        mk('1', dur, baseScale * 1.14, base.x, base.y, 'smooth'),
      ];
    case 'punch_in': {
      const punchAt = Math.min(dur * 0.45, 0.55);
      return [
        mk('0', 0, baseScale, base.x, base.y, 'ease_out'),
        mk('1', punchAt, baseScale * 1.18, base.x, base.y, 'ease_out'),
        mk('2', dur, baseScale * 1.18, base.x, base.y, 'linear'),
      ];
    }
    case 'zoom_out':
      return [
        mk('0', 0, baseScale * 1.16, base.x, base.y, 'smooth'),
        mk('1', dur, baseScale, base.x, base.y, 'smooth'),
      ];
    case 'pan_left_right':
      return [
        mk('0', 0, Math.max(baseScale, 1.12), base.x - 42, base.y, 'smooth'),
        mk('1', dur, Math.max(baseScale, 1.12), base.x + 42, base.y, 'smooth'),
      ];
    case 'dynamic_hook': {
      const t1 = Math.min(dur * 0.25, 0.7);
      const t2 = Math.max(t1 + 0.1, dur * 0.75);
      return [
        mk('0', 0, baseScale * 1.04, base.x, base.y, 'ease_out'),
        mk('1', t1, baseScale * 1.16, base.x, base.y - 8, 'ease_out'),
        mk('2', t2, baseScale * 1.12, base.x, base.y, 'smooth'),
        mk('3', dur, baseScale * 1.18, base.x, base.y, 'smooth'),
      ];
    }
  }
}
