import {
  DEFAULT_COLOR_GRADE,
  type AiProviderId,
  type ColorGrade,
  type Language,
  type ProjectState,
  type VideoEffectId,
} from '../types/studio';
import type { CustomClipPreset } from './customPresets';

/**
 * Reference Video Style Cloning Client (adapted from ghost-editor `reference_study.py`).
 *
 * Extracts evenly spaced keyframes from a user-provided reference Reel/Short,
 * analyzes them via the app's active AI provider (`POST /api/style-clone`),
 * builds a reusable Style Recipe preset, and applies it cleanly to the current project.
 */

const ALLOWED_EFFECTS = new Set<VideoEffectId>([
  'none',
  'zoom_pulse',
  'dreamy_glow',
  'light_leak',
  'rgb_glitch',
  'vhs_retro',
  'cinema_bars',
  'vignette_focus',
]);

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export async function extractReferenceFramesFromFile(
  file: File,
  sampleCount = 5
): Promise<{ framesBase64: string[]; durationSec: number }> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Referans video okunamadı.'));
      setTimeout(() => resolve(), 5000);
    });

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
    const targetW = Math.min(480, video.videoWidth || 480);
    const ratio = video.videoHeight && video.videoWidth ? video.videoHeight / video.videoWidth : 16 / 9;
    const targetH = Math.max(64, Math.round(targetW * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { framesBase64: [], durationSec };

    const framesBase64: string[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const ts = Math.min(Math.max(0.1, durationSec - 0.1), ((i + 0.5) / sampleCount) * durationSec);
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
        try {
          video.currentTime = ts;
        } catch {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        }
        setTimeout(() => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        }, 700);
      });
      ctx.drawImage(video, 0, 0, targetW, targetH);
      framesBase64.push(canvas.toDataURL('image/jpeg', 0.72));
    }

    return { framesBase64, durationSec };
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // ignore
    }
    URL.revokeObjectURL(url);
  }
}

export function normalizeClonedRecipeToPreset(
  raw: Record<string, unknown>,
  meta: { fallbackName: string; providerUsed?: string }
): CustomClipPreset {
  const c = (raw.color && typeof raw.color === 'object' ? raw.color : {}) as Record<string, unknown>;
  const cap = (raw.captionStyle && typeof raw.captionStyle === 'object'
    ? raw.captionStyle
    : {}) as Record<string, unknown>;

  const ALLOWED_LUTS = new Set(['none', 'kodachrome', 'teal_orange', 'matte_film', 'noir', 'rec709']);
  const lutRaw = typeof c.lut === 'string' && ALLOWED_LUTS.has(c.lut) ? c.lut : 'none';

  const color: ColorGrade = {
    ...DEFAULT_COLOR_GRADE,
    lut: lutRaw as ColorGrade['lut'],
    contrast: clampNum(c.contrast, -40, 50, 8),
    saturation: clampNum(c.saturation, -50, 50, 6),
    temperature: clampNum(c.temperature, -40, 40, 0),
    tint: clampNum(c.tint, -30, 30, 0),
    exposure: clampNum(c.exposure, -30, 30, 0),
    highlights: clampNum(c.highlights, -40, 40, 0),
    shadows: clampNum(c.shadows, -40, 40, 0),
    vignette: clampNum(c.vignette, 0, 60, 12),
  };

  const effectRaw = String(raw.videoEffect ?? 'none') as VideoEffectId;
  const videoEffect: VideoEffectId = ALLOWED_EFFECTS.has(effectRaw) ? effectRaw : 'none';
  const pacingRaw = String(raw.pacing ?? 'balanced');
  const pacing: 'fast' | 'balanced' | 'slow' =
    pacingRaw === 'fast' || pacingRaw === 'slow' ? pacingRaw : 'balanced';
  const sfxRaw = String(raw.sfxDensity ?? 'standard');
  const sfxDensity: 'restrained' | 'standard' | 'rich' =
    sfxRaw === 'restrained' || sfxRaw === 'rich' ? sfxRaw : 'standard';

  const name = String(raw.name || meta.fallbackName).trim().slice(0, 48) || meta.fallbackName;

  return {
    id: `cstyle_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    createdAt: Date.now(),
    color,
    videoEffect,
    videoEffectIntensity: videoEffect === 'none' ? 0 : 0.45,
    styleRecipe: {
      pacing,
      avgCutDurationSec: clampNum(raw.avgCutDurationSec, 0.8, 8.0, 2.5),
      zoomPulse: clampNum(raw.zoomPulse, 1.0, 1.25, 1.06),
      sfxDensity,
      captionStyle: {
        fontFamily: typeof cap.fontFamily === 'string' ? cap.fontFamily : 'Plus Jakarta Sans',
        textColor: typeof cap.textColor === 'string' ? cap.textColor : '#FFFFFF',
        activeColor: typeof cap.activeColor === 'string' ? cap.activeColor : '#E5A93C',
        textTransform: cap.textTransform === 'uppercase' ? 'uppercase' : 'none',
        positionY: clampNum(cap.positionY, 18, 74, 68),
        wordsPerLine: Math.round(clampNum(cap.wordsPerLine, 2, 6, 3)),
      },
      sourceNote: typeof raw.sourceNote === 'string' ? raw.sourceNote.slice(0, 180) : undefined,
      providerUsed: meta.providerUsed,
    },
  };
}

export async function cloneStyleFromReferenceVideo(params: {
  file: File;
  provider: AiProviderId;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
  lang: Language;
  onStatus?: (message: string) => void;
}): Promise<{ preset: CustomClipPreset; providerUsed: string }> {
  params.onStatus?.(
    params.lang === 'tr' ? 'Referans kareler çıkarılıyor...' : 'Extracting reference frames...'
  );
  const { framesBase64, durationSec } = await extractReferenceFramesFromFile(params.file, 5);
  if (framesBase64.length === 0) {
    throw new Error(
      params.lang === 'tr'
        ? 'Referans videodan analiz karesi çıkarılamadı.'
        : 'Could not sample frames from reference video.'
    );
  }
  params.onStatus?.(
    params.lang === 'tr' ? 'AI stil tarifini analiz ediyor...' : 'AI analyzing style recipe...'
  );

  const res = await fetch('/api/style-clone', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: params.provider,
      ollamaModel: params.ollamaModel,
      ollamaBaseUrl: params.ollamaBaseUrl,
      language: params.lang,
      referenceName: params.file.name,
      durationSec,
      framesBase64,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    providerUsed?: string;
    recipe?: Record<string, unknown>;
  };

  if (!res.ok || !data.recipe) {
    throw new Error(
      data.error ||
        (params.lang === 'tr'
          ? 'Referans stil klonlama başarısız oldu.'
          : 'Reference style cloning failed.')
    );
  }

  const preset = normalizeClonedRecipeToPreset(data.recipe, {
    fallbackName: params.file.name.replace(/\.[^.]+$/, '').slice(0, 32) || 'Cloned Style',
    providerUsed: data.providerUsed ?? params.provider,
  });

  return {
    preset,
    providerUsed: data.providerUsed ?? params.provider,
  };
}

/** Apply a cloned Style Recipe preset across the current project's video clips & caption style. */
export function applyStyleRecipeToProject(
  project: ProjectState,
  preset: CustomClipPreset
): ProjectState {
  const recipe = preset.styleRecipe;
  const capPatch = recipe?.captionStyle;
  return {
    ...project,
    clips: project.clips.map((c) => {
      if (c.type !== 'video') return c;
      return {
        ...c,
        color: { ...preset.color },
        videoEffect: preset.videoEffect ?? c.videoEffect,
        videoEffectIntensity: preset.videoEffectIntensity ?? c.videoEffectIntensity,
      };
    }),
    captionStyle: capPatch
      ? {
          ...project.captionStyle,
          fontFamily: capPatch.fontFamily ?? project.captionStyle.fontFamily,
          textColor: capPatch.textColor ?? project.captionStyle.textColor,
          activeColor: capPatch.activeColor ?? project.captionStyle.activeColor,
          textTransform: capPatch.textTransform ?? project.captionStyle.textTransform,
          positionY: capPatch.positionY ?? project.captionStyle.positionY,
          wordsPerLine: capPatch.wordsPerLine ?? project.captionStyle.wordsPerLine,
          faceSafePlacement: project.aspectRatio === '9:16' ? true : project.captionStyle.faceSafePlacement,
        }
      : project.captionStyle,
  };
}
