import {
  DEFAULT_CAPTION_STYLE,
  DEFAULT_COLOR_GRADE,
  DEFAULT_CROP_FRAME,
  DEFAULT_TRANSFORM,
  Language,
  MediaAsset,
  TimelineClip,
  TimelineTrack,
  VideoSceneAnalysis,
} from '../types/studio';
import { renderStudioFrame } from './compositor';

export interface SampledClipFrames {
  assetId: string;
  assetName: string;
  duration: number;
  framesBase64: string[];
  frameTimestampsSec: number[];
  thumbnailDataUrl: string;
}

const SAMPLE_W = 384;
const SAMPLE_H = 216;

function buildSampleTimestamps(duration: number, framesPerClip: number): number[] {
  const safeDur = Math.max(0.2, duration);
  const count = Math.max(1, Math.min(12, Math.round(framesPerClip)));
  if (count === 1) return [Number(Math.min(Math.max(0, safeDur - 0.1), safeDur * 0.35).toFixed(2))];
  const startRatio = 0.08;
  const endRatio = 0.92;
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const ratio = startRatio + ((endRatio - startRatio) * i) / (count - 1);
    const t = Math.min(Math.max(0, safeDur - 0.1), safeDur * ratio);
    times.push(Number(t.toFixed(2)));
  }
  return times;
}

// Extract lightweight JPEG keyframes from real local videos, images, or synthetic studio clips
export async function extractKeyframesForAssets(
  assets: MediaAsset[],
  mediaElements: Map<string, HTMLVideoElement | HTMLImageElement>,
  framesPerClip = 2
): Promise<SampledClipFrames[]> {
  const visualAssets = assets.filter((a) => a.type === 'video' || a.type === 'image').slice(0, 6);
  const results: SampledClipFrames[] = [];

  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_W;
  canvas.height = SAMPLE_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return results;

  for (const asset of visualAssets) {
    const framesBase64: string[] = [];
    const frameTimestampsSec: number[] = [];
    const el = mediaElements.get(asset.id);

    if (asset.syntheticKind) {
      const dummyTrack: TimelineTrack[] = [
        { id: 'V1', name: 'Video', type: 'video', muted: false, solo: false, locked: false, volume: 1, pan: 0 },
      ];
      const dummyClip: TimelineClip = {
        id: 'sample_tmp',
        assetId: asset.id,
        trackId: 'V1',
        name: asset.name,
        type: 'video',
        startTime: 0,
        duration: asset.duration || 5,
        sourceOffset: 0,
        sourceDuration: asset.duration || 5,
        color: { ...DEFAULT_COLOR_GRADE },
        speed: 1,
        speedRamp: 'constant',
        transform: { ...DEFAULT_TRANSFORM },
        transitionIn: 'none',
        transitionOut: 'none',
        fadeIn: 0,
        fadeOut: 0,
        volume: 0,
        audioFadeIn: 0,
        audioFadeOut: 0,
      };
      const assetMap = new Map<string, MediaAsset>([[asset.id, asset]]);
      const times = buildSampleTimestamps(asset.duration || 5, framesPerClip);
      for (const t of times) {
        renderStudioFrame({
          ctx,
          width: SAMPLE_W,
          height: SAMPLE_H,
          currentTime: t,
          tracks: dummyTrack,
          clips: [dummyClip],
          assets: assetMap,
          mediaElements,
          captions: [],
          captionStyle: DEFAULT_CAPTION_STYLE,
          aspectRatio: '16:9',
          cropFrame: DEFAULT_CROP_FRAME,
          showSafeMargins: false,
        });
        framesBase64.push(canvas.toDataURL('image/jpeg', 0.72));
        frameTimestampsSec.push(t);
      }
    } else if (el instanceof HTMLImageElement) {
      ctx.fillStyle = '#050507';
      ctx.fillRect(0, 0, SAMPLE_W, SAMPLE_H);
      try {
        ctx.drawImage(el, 0, 0, SAMPLE_W, SAMPLE_H);
        framesBase64.push(canvas.toDataURL('image/jpeg', 0.72));
        frameTimestampsSec.push(0);
      } catch {
        // Skip tainted image
      }
    } else if (el instanceof HTMLVideoElement) {
      const prevTime = el.currentTime;
      const wasPaused = el.paused;
      if (!wasPaused) el.pause();

      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : asset.duration || 4;
      const sampleTimes = buildSampleTimestamps(dur, framesPerClip);

      for (const st of sampleTimes) {
        try {
          el.currentTime = Math.max(0, st);
          await new Promise<void>((resolve) => {
            const onSeeked = () => {
              el.removeEventListener('seeked', onSeeked);
              resolve();
            };
            el.addEventListener('seeked', onSeeked);
            setTimeout(() => {
              el.removeEventListener('seeked', onSeeked);
              resolve();
            }, 600);
          });
          ctx.fillStyle = '#050507';
          ctx.fillRect(0, 0, SAMPLE_W, SAMPLE_H);
          ctx.drawImage(el, 0, 0, SAMPLE_W, SAMPLE_H);
          framesBase64.push(canvas.toDataURL('image/jpeg', 0.72));
          frameTimestampsSec.push(st);
        } catch {
          // Codec draw fallback
        }
      }

      try {
        el.currentTime = prevTime;
      } catch {
        // ignore
      }
    } else if (asset.thumbnailUrl) {
      framesBase64.push(asset.thumbnailUrl);
      frameTimestampsSec.push(0);
    }

    if (framesBase64.length > 0) {
      results.push({
        assetId: asset.id,
        assetName: asset.name,
        duration: asset.duration,
        framesBase64,
        frameTimestampsSec,
        thumbnailDataUrl: framesBase64[0],
      });
    }
  }

  return results;
}

// Fast local visual heuristic fallback when running offline without remote AI provider
export function buildLocalSceneAnalyses(
  sampled: SampledClipFrames[],
  assets: MediaAsset[],
  lang: Language
): VideoSceneAnalysis[] {
  return sampled.map((item, idx) => {
    const asset = assets.find((a) => a.id === item.assetId);
    const kind = asset?.syntheticKind;
    let summary =
      lang === 'tr'
        ? `${item.assetName} — ${item.duration.toFixed(1)}s sahne, dengeli görsel kompozisyon.`
        : `${item.assetName} — ${item.duration.toFixed(1)}s clip with balanced composition.`;
    let mood = lang === 'tr' ? 'Sinematik' : 'Cinematic';
    let energy: 'low' | 'medium' | 'high' = idx % 3 === 2 ? 'high' : idx % 3 === 1 ? 'medium' : 'low';
    let tags = ['video', `clip-${idx + 1}`];

    if (kind === 'istanbul_night') {
      summary =
        lang === 'tr'
          ? 'Gece şehir atmosferi, sıcak ışık yansımaları ve geniş açılış kadrajı.'
          : 'Atmospheric night cityscape with warm highlights and wide establishing framing.';
      mood = lang === 'tr' ? 'Atmosferik & Gizemli' : 'Atmospheric & Moody';
      energy = 'low';
      tags = ['gece', 'geniş-plan', 'açılış'];
    } else if (kind === 'studio_interview') {
      summary =
        lang === 'tr'
          ? 'Stüdyo röportaj / ana karakter odaklı yakın çekim sahnesi.'
          : 'Focused studio keynote / interview medium close-up shot.';
      mood = lang === 'tr' ? 'Anlatı Odaklı' : 'Narrative Focus';
      energy = 'medium';
      tags = ['diyalog', 'yakın-plan', 'hikaye'];
    } else if (kind === 'kinetic_broll') {
      summary =
        lang === 'tr'
          ? 'Yüksek enerjili makro detay ve hızlı montaja uygun aksiyon B-roll.'
          : 'High-energy macro B-roll ideal for rapid montage and climax cuts.';
      mood = lang === 'tr' ? 'Yüksek Tempo' : 'High Energy';
      energy = 'high';
      tags = ['aksiyon', 'b-roll', 'zirve'];
    }

    return {
      assetId: item.assetId,
      assetName: item.assetName,
      summary,
      mood,
      energy,
      highlightTimeSec: Number((item.duration * 0.45).toFixed(2)),
      tags,
      thumbnailDataUrl: item.thumbnailDataUrl,
    };
  });
}
