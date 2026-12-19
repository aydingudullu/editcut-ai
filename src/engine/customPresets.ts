import type {
  ColorGrade,
  TimelineClip,
  TransformKeyframe,
  TransformSettings,
  TransitionType,
  VideoEffectId,
} from '../types/studio';

export interface CustomClipPreset {
  id: string;
  name: string;
  createdAt: number;
  color: ColorGrade;
  videoEffect?: VideoEffectId;
  videoEffectIntensity?: number;
  transitionIn?: TransitionType;
  transitionOut?: TransitionType;
  transitionDuration?: number;
  transform?: TransformSettings;
  transformKeyframes?: TransformKeyframe[];
  /** Optional cloned reference style metadata (from Reference Style Cloner). */
  styleRecipe?: {
    pacing: 'fast' | 'balanced' | 'slow';
    avgCutDurationSec: number;
    zoomPulse: number;
    sfxDensity: 'restrained' | 'standard' | 'rich';
    captionStyle?: {
      fontFamily?: string;
      textColor?: string;
      activeColor?: string;
      textTransform?: 'none' | 'uppercase';
      positionY?: number;
      wordsPerLine?: number;
    };
    sourceNote?: string;
    providerUsed?: string;
  };
}

const STORAGE_KEY = 'clipcut_custom_presets_v1';
const MAX_PRESETS = 32;

export function loadCustomPresets(): CustomClipPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CustomClipPreset[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.color);
  } catch {
    return [];
  }
}

export function persistCustomPresets(presets: CustomClipPreset[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(presets.slice(0, MAX_PRESETS)));
  } catch {
    // ignore quota/private-mode storage errors
  }
}

export function createCustomPresetFromClip(
  name: string,
  clip: TimelineClip,
  includeMotion = true
): CustomClipPreset {
  const cleanName = name.trim() || 'Custom Preset';
  return {
    id: `cpreset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName.slice(0, 48),
    createdAt: Date.now(),
    color: { ...clip.color },
    videoEffect: clip.videoEffect ?? 'none',
    videoEffectIntensity: clip.videoEffectIntensity ?? 0.7,
    transitionIn: clip.transitionIn,
    transitionOut: clip.transitionOut,
    transitionDuration: clip.transitionDuration ?? 0.5,
    ...(includeMotion
      ? {
          transform: { ...clip.transform },
          transformKeyframes: clip.transformKeyframes?.map((k) => ({ ...k })),
        }
      : {}),
  };
}

export function saveCustomPreset(
  existing: CustomClipPreset[],
  preset: CustomClipPreset
): CustomClipPreset[] {
  const deduped = existing.filter(
    (p) => p.id !== preset.id && p.name.toLowerCase() !== preset.name.toLowerCase()
  );
  const next = [preset, ...deduped].slice(0, MAX_PRESETS);
  persistCustomPresets(next);
  return next;
}

export function deleteCustomPreset(
  existing: CustomClipPreset[],
  presetId: string
): CustomClipPreset[] {
  const next = existing.filter((p) => p.id !== presetId);
  persistCustomPresets(next);
  return next;
}

export function buildClipPatchFromCustomPreset(
  preset: CustomClipPreset,
  targetDurationSec?: number
): Partial<TimelineClip> {
  const patch: Partial<TimelineClip> = {
    color: { ...preset.color },
    videoEffect: preset.videoEffect ?? 'none',
    videoEffectIntensity: preset.videoEffectIntensity ?? 0.7,
    ...(preset.transitionIn ? { transitionIn: preset.transitionIn } : {}),
    ...(preset.transitionOut ? { transitionOut: preset.transitionOut } : {}),
    ...(typeof preset.transitionDuration === 'number'
      ? { transitionDuration: preset.transitionDuration }
      : {}),
  };

  if (preset.transform) {
    patch.transform = { ...preset.transform };
  }

  if (preset.transformKeyframes && preset.transformKeyframes.length > 0) {
    const dur = Math.max(0.2, targetDurationSec ?? 5);
    const maxSrcTime = Math.max(
      0.01,
      ...preset.transformKeyframes.map((k) => k.timeSec)
    );
    patch.transformKeyframes = preset.transformKeyframes.map((k, idx) => ({
      ...k,
      id: `tkf_p_${Date.now()}_${idx}`,
      // Scale keyframe timing proportionally to fit target clip duration cleanly
      timeSec: Number(((k.timeSec / maxSrcTime) * dur).toFixed(2)),
    }));
  }

  return patch;
}
