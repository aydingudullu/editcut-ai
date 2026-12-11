// Loudness envelope of the timeline's speech audio, used by the silence cut to
// put cut points where the voice really stops instead of where the
// transcript's word timings say it does. The math is pure; only
// decodeAssetEnvelope needs a browser.
import type { MediaAsset, TimelineClip } from '../types/studio';

/** Loudness in dBFS, one value per hop, starting at `start` seconds. */
export interface EnergyEnvelope {
  start: number;
  hop: number;
  db: Float32Array;
}

/** Envelope hop in seconds (10 ms). */
export const ENVELOPE_HOP = 0.01;
const SILENT_DB = -96;

/** RMS loudness of mono samples in dBFS, one value per `hop` seconds. */
export function computeRmsEnvelope(samples: Float32Array, sampleRate: number, hop = ENVELOPE_HOP): Float32Array {
  const step = Math.max(1, Math.round(sampleRate * hop));
  const frames = Math.ceil(samples.length / step);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const s = f * step;
    const e = Math.min(samples.length, s + step);
    let sum = 0;
    for (let i = s; i < e; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / Math.max(1, e - s));
    out[f] = rms > 1e-5 ? 20 * Math.log10(rms) : SILENT_DB;
  }
  return out;
}

/** Source-time envelope of one media asset. */
export interface AssetEnvelope {
  hop: number;
  db: Float32Array;
}

/**
 * Lays asset envelopes out on the timeline through the given clips (their
 * start, source offset, speed and direction). Where clips overlap the louder
 * one wins; where none plays the timeline is silent.
 */
export function timelineEnergyEnvelope(
  clips: TimelineClip[],
  assetEnvelopes: Map<string, AssetEnvelope>,
  hop = ENVELOPE_HOP
): EnergyEnvelope | null {
  const usable = clips.filter((c) => assetEnvelopes.has(c.assetId) && c.duration > 0);
  if (usable.length === 0) return null;
  const end = Math.max(...usable.map((c) => c.startTime + c.duration));
  const frames = Math.max(1, Math.ceil(end / hop));
  const db = new Float32Array(frames).fill(SILENT_DB);
  for (const clip of usable) {
    const env = assetEnvelopes.get(clip.assetId)!;
    const speed = clip.speed || 1;
    const first = Math.max(0, Math.floor(clip.startTime / hop));
    const last = Math.min(frames - 1, Math.ceil((clip.startTime + clip.duration) / hop) - 1);
    for (let f = first; f <= last; f++) {
      const local = f * hop + hop / 2 - clip.startTime;
      if (local < 0 || local > clip.duration) continue;
      const src =
        clip.frozenAt != null
          ? clip.frozenAt
          : clip.reversed
            ? clip.sourceOffset + (clip.duration - local) * speed
            : clip.sourceOffset + local * speed;
      const idx = Math.floor(src / env.hop);
      if (idx < 0 || idx >= env.db.length) continue;
      if (env.db[idx] > db[f]) db[f] = env.db[idx];
    }
  }
  return { start: 0, hop, db };
}

/** Largest file decoded whole for the envelope; bigger ones skip refinement. */
const MAX_DECODE_BYTES = 220 * 1024 * 1024;

/** Decodes an asset's audio and returns its loudness envelope, or null. */
export async function decodeAssetEnvelope(asset: MediaAsset): Promise<AssetEnvelope | null> {
  const file = asset.file;
  if (!file || file.size > MAX_DECODE_BYTES || typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData((await file.arrayBuffer()).slice(0));
    let mono = buf.getChannelData(0);
    if (buf.numberOfChannels > 1) {
      const r = buf.getChannelData(1);
      const mixed = new Float32Array(mono.length);
      for (let i = 0; i < mono.length; i++) mixed[i] = (mono[i] + r[i]) * 0.5;
      mono = mixed;
    }
    return { hop: ENVELOPE_HOP, db: computeRmsEnvelope(mono, buf.sampleRate) };
  } catch {
    return null;
  } finally {
    await ctx.close().catch(() => {});
  }
}
