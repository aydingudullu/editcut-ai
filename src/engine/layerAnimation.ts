// Entrance and exit animations for text and solid layers. Unlike clip
// transitions, which move the whole frame, these move the layer around its own
// place on screen. Pure, so preview and export draw the same frame.
import type { LayerAnimation, TimelineClip } from '../types/studio';

export const LAYER_ANIMATIONS: Array<{ id: LayerAnimation; tr: string; en: string }> = [
  { id: 'none', tr: 'Yok', en: 'None' },
  { id: 'fade', tr: 'Belirme', en: 'Fade' },
  { id: 'pop', tr: 'Zıplama', en: 'Pop' },
  { id: 'slide_up', tr: 'Yukarı kay', en: 'Slide up' },
  { id: 'slide_down', tr: 'Aşağı kay', en: 'Slide down' },
  { id: 'slide_left', tr: 'Sola kay', en: 'Slide left' },
  { id: 'slide_right', tr: 'Sağa kay', en: 'Slide right' },
  { id: 'zoom', tr: 'Yakınlaş', en: 'Zoom' },
  { id: 'blur', tr: 'Bulanıklık', en: 'Blur' },
  { id: 'typewriter', tr: 'Daktilo', en: 'Typewriter' },
];

export const DEFAULT_LAYER_ANIM_DURATION = 0.5;

export interface LayerAnimState {
  alpha: number;
  /** Offset as a share of the frame height (so it reads the same in any size). */
  dx: number;
  dy: number;
  scale: number;
  blurPx: number;
  /** Share of the text shown, for the typewriter (1 = all). */
  reveal: number;
}

const SLIDE = 0.12;

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const backOut = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

function apply(state: LayerAnimState, anim: LayerAnimation, rawP: number, entering: boolean, isText: boolean) {
  const p = Math.max(0, Math.min(1, rawP));
  const e = easeOut(p);
  // How far the layer still is from its place (entering) or has gone (leaving).
  const away = 1 - e;
  switch (anim) {
    case 'fade':
      state.alpha *= e;
      break;
    case 'pop':
      state.scale *= 0.55 + 0.45 * backOut(p);
      state.alpha *= Math.min(1, p * 2.5);
      break;
    case 'slide_up':
      // Rises from below into place, and leaves upwards.
      state.dy += (entering ? 1 : -1) * away * SLIDE;
      state.alpha *= e;
      break;
    case 'slide_down':
      state.dy += (entering ? -1 : 1) * away * SLIDE;
      state.alpha *= e;
      break;
    case 'slide_left':
      // Comes in from the right, and leaves to the left.
      state.dx += (entering ? 1 : -1) * away * SLIDE;
      state.alpha *= e;
      break;
    case 'slide_right':
      state.dx += (entering ? -1 : 1) * away * SLIDE;
      state.alpha *= e;
      break;
    case 'zoom':
      state.scale *= 1 + away * 0.4;
      state.alpha *= e;
      break;
    case 'blur':
      state.blurPx = Math.max(state.blurPx, away * 14);
      state.alpha *= e;
      break;
    case 'typewriter':
      if (isText) state.reveal = Math.min(state.reveal, p);
      else state.alpha *= e;
      break;
    default:
      break;
  }
}

export function layerAnimationState(
  clip: Pick<TimelineClip, 'type' | 'duration' | 'layerAnimIn' | 'layerAnimOut' | 'layerAnimDuration'>,
  localTime: number
): LayerAnimState {
  const state: LayerAnimState = { alpha: 1, dx: 0, dy: 0, scale: 1, blurPx: 0, reveal: 1 };
  const animIn = clip.layerAnimIn ?? 'none';
  const animOut = clip.layerAnimOut ?? 'none';
  if (animIn === 'none' && animOut === 'none') return state;
  const both = animIn !== 'none' && animOut !== 'none';
  const dur = Math.max(
    0.05,
    Math.min(clip.layerAnimDuration ?? DEFAULT_LAYER_ANIM_DURATION, clip.duration * (both ? 0.45 : 0.9))
  );
  const isText = clip.type === 'text';
  if (animIn !== 'none' && localTime < dur) apply(state, animIn, localTime / dur, true, isText);
  const remaining = clip.duration - localTime;
  if (animOut !== 'none' && remaining < dur) apply(state, animOut, remaining / dur, false, isText);
  return state;
}
