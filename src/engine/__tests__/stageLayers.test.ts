import { describe, expect, it } from 'vitest';
import { CAPTION_LAYER_ID, getCanvasResolution, layerOffsetScale, mapCaptionYPercent, type LayerBox } from '../compositor';
import type { CropFrame } from '../../types/studio';
import { layerAnimationState } from '../layerAnimation';
import {
  canvasContentRect,
  captionPositionFromCanvas,
  hitTestLayerBoxes,
  snapLayerMove,
} from '../stageLayers';

const box = (clipId: string, cx: number, cy: number, w: number, h: number, rotation = 0): LayerBox => ({
  clipId,
  cx,
  cy,
  w,
  h,
  rotation,
});

describe('picking a layer on the player', () => {
  it('finds the layer under the pointer and the one on top when they overlap', () => {
    const boxes = [box('a', 500, 300, 200, 100), box('b', 560, 320, 200, 100)];
    expect(hitTestLayerBoxes(boxes, 430, 280)?.clipId).toBe('a');
    expect(hitTestLayerBoxes(boxes, 560, 320)?.clipId).toBe('b');
    expect(hitTestLayerBoxes(boxes, 50, 50)).toBeNull();
  });

  it('picks a title sitting on a full-frame solid', () => {
    const boxes = [box('title', 960, 540, 400, 120), box('solid', 960, 540, 1920, 1080)];
    expect(hitTestLayerBoxes(boxes, 960, 540)?.clipId).toBe('title');
    expect(hitTestLayerBoxes(boxes, 100, 100)?.clipId).toBe('solid');
  });

  it('picks a caption layer drawn on top of a background layer', () => {
    const boxes: LayerBox[] = [
      box('solid', 960, 540, 1920, 1080),
      { clipId: CAPTION_LAYER_ID, kind: 'caption', cx: 960, cy: 864, w: 620, h: 84, rotation: 0 },
    ];
    expect(hitTestLayerBoxes(boxes, 960, 864)?.clipId).toBe(CAPTION_LAYER_ID);
  });

  it('follows the layer rotation', () => {
    const tilted = [box('t', 500, 500, 400, 40, 90)];
    expect(hitTestLayerBoxes(tilted, 500, 680)?.clipId).toBe('t');
    expect(hitTestLayerBoxes(tilted, 680, 500)).toBeNull();
  });

  it('maps the player to the canvas when the canvas is letterboxed', () => {
    const r = canvasContentRect({ left: 0, top: 0, width: 800, height: 800 }, 1920, 1080);
    expect(r.width).toBe(800);
    expect(r.height).toBe(450);
    expect(r.top).toBe(175);
  });
});

describe('dragging a layer', () => {
  it('snaps the layer centre to the frame centre lines and says which', () => {
    const b = box('a', 400, 300, 100, 50);
    const near = snapLayerMove(b, 555, 237, 1920, 1080);
    expect(near).toEqual({ dx: 560, dy: 240, guideV: true, guideH: true });
    const far = snapLayerMove(b, 100, 20, 1920, 1080);
    expect(far).toEqual({ dx: 100, dy: 20, guideV: false, guideH: false });
  });

  it('maps dragged caption canvas positions 1:1 on both 16:9 landscape and 9:16 portrait', () => {
    // 16:9 landscape: direct percentage mapping with clamping to 5..95
    expect(captionPositionFromCanvas(960, 216, 1920, 1080)).toEqual({ positionX: 50, positionY: 20 });
    expect(captionPositionFromCanvas(10, 1075, 1920, 1080)).toEqual({ positionX: 5, positionY: 95 });

    // 9:16 portrait: round-trips through mapCaptionYPercent without drift
    for (const storedY of [16, 50, 74, 80, 88, 94]) {
      const visualY = mapCaptionYPercent(storedY, 1080, 1920);
      const canvasY = (visualY / 100) * 1920;
      const recovered = captionPositionFromCanvas(540, canvasY, 1080, 1920);
      expect(recovered.positionX).toBe(50);
      expect(recovered.positionY).toBe(storedY);
    }
  });
});

describe('text and solid entrance and exit animations', () => {
  const clip = { type: 'text' as const, duration: 4, layerAnimDuration: 0.5 };

  it('does nothing without an animation', () => {
    expect(layerAnimationState(clip, 0)).toEqual({ alpha: 1, dx: 0, dy: 0, scale: 1, blurPx: 0, reveal: 1 });
  });

  it('slides up into place and away upwards', () => {
    const c = { ...clip, layerAnimIn: 'slide_up' as const, layerAnimOut: 'slide_up' as const };
    expect(layerAnimationState(c, 0).dy).toBeGreaterThan(0);
    expect(layerAnimationState(c, 0.5).dy).toBeCloseTo(0);
    expect(layerAnimationState(c, 2).alpha).toBe(1);
    expect(layerAnimationState(c, 3.99).dy).toBeLessThan(0);
  });

  it('types the text in letter by letter', () => {
    const c = { ...clip, layerAnimIn: 'typewriter' as const };
    expect(layerAnimationState(c, 0.25).reveal).toBeCloseTo(0.5);
    expect(layerAnimationState(c, 1).reveal).toBe(1);
  });

  it('fades a solid instead of typing it', () => {
    const c = { type: 'solid' as const, duration: 4, layerAnimIn: 'typewriter' as const };
    const s = layerAnimationState(c, 0.1);
    expect(s.reveal).toBe(1);
    expect(s.alpha).toBeLessThan(1);
  });

  it('fits both animations into a short clip', () => {
    const c = { type: 'text' as const, duration: 0.6, layerAnimIn: 'fade' as const, layerAnimOut: 'fade' as const };
    expect(layerAnimationState(c, 0.3).alpha).toBeCloseTo(1, 1);
  });
});

describe('layer offsets', () => {
  it('keep a layer at the same share of the frame in the player, its half-quality mode and every export', () => {
    const crop = { freeWidthRatio: 1, freeHeightRatio: 1 } as CropFrame;
    const full = getCanvasResolution('16:9', crop);
    expect(layerOffsetScale('16:9', crop, full.width)).toBe(1);
    for (const width of [getCanvasResolution('16:9', crop, 'half').width, 1280, 1920, 3840]) {
      expect((260 * layerOffsetScale('16:9', crop, width)) / width).toBeCloseTo(260 / full.width);
    }
  });
});
