// Searches the picture of the timeline: samples frames from the video clips, embeds them on the
// device with MobileCLIP-S2 and ranks them against a description. Frames are kept per source
// file, so later searches and re-cut timelines reuse them.
import type { IndexedVisualFrame, VisualFrameSearchHit } from '../engine/mobileClipEngine';
import type { MediaAsset, TimelineClip } from '../types/studio';
import type { AgentContext } from './chatAgentTools';

const MAX_FRAMES_PER_SEARCH = 120;
const MIN_STEP_SEC = 1;
const BATCH = 8;

/** The parts of the MobileCLIP engine a search needs; tests pass their own. */
export interface VisualEngine {
  extractVideoFramesForVisualIndex: (
    url: string,
    timesSec: number[],
    maxWidth?: number,
    signal?: AbortSignal
  ) => Promise<Array<{ timeSec: number; dataUrl: string }>>;
  embedImageDataUrlWithMobileClip: (dataUrl: string) => Promise<number[]>;
  searchVisualFramesWithMobileClip: (
    frames: IndexedVisualFrame[],
    query: string,
    opts?: { topK?: number; minCosine?: number }
  ) => Promise<VisualFrameSearchHit[]>;
}

/** assetId -> source second -> embedding */
const frameIndex = new Map<string, Map<number, number[]>>();

export interface VisualSample {
  asset: MediaAsset;
  clip: TimelineClip;
  timelineSec: number;
  sourceSec: number;
}

/** Evenly spread sample points over the video clips inside [from, to]. */
export function planVisualSamples(
  clips: TimelineClip[],
  assets: MediaAsset[],
  from: number,
  to: number,
  maxFrames = MAX_FRAMES_PER_SEARCH
): { samples: VisualSample[]; stepSec: number } {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const parts = clips
    .filter((c) => c.type === 'video' && byId.get(c.assetId)?.type === 'video' && byId.get(c.assetId)?.url)
    .map((clip) => ({
      clip,
      start: Math.max(from, clip.startTime),
      end: Math.min(to, clip.startTime + clip.duration),
    }))
    .filter((p) => p.end > p.start)
    .sort((a, b) => a.start - b.start);
  const length = parts.reduce((n, p) => n + p.end - p.start, 0);
  const stepSec = Math.max(MIN_STEP_SEC, length / maxFrames);
  const samples: VisualSample[] = [];
  let offset = stepSec / 2; // distance to the next sample point, carried across clips
  for (const { clip, start, end } of parts) {
    let t = start + offset;
    for (; t < end && samples.length < maxFrames; t += stepSec) {
      samples.push({
        asset: byId.get(clip.assetId)!,
        clip,
        timelineSec: Number(t.toFixed(2)),
        // Whole seconds let searches over the same stretch share frames
        sourceSec: Math.round(clip.sourceOffset + (t - clip.startTime) * Math.max(0.1, clip.speed || 1)),
      });
    }
    offset = t - end;
  }
  return { samples, stepSec: Number(stepSec.toFixed(2)) };
}

export async function searchTimelineVisually(
  ctx: Pick<AgentContext, 'project' | 'assets'>,
  args: { query?: unknown; startSec?: unknown; endSec?: unknown; maxResults?: unknown },
  signal?: AbortSignal,
  engine?: VisualEngine
): Promise<Record<string, unknown>> {
  const query = String(args.query ?? '').trim();
  if (!query) return { error: 'query is required: describe the picture in English.' };
  const from = typeof args.startSec === 'number' ? Math.max(0, args.startSec) : 0;
  const to = typeof args.endSec === 'number' ? args.endSec : Infinity;
  const { samples, stepSec } = planVisualSamples(ctx.project.clips, ctx.assets, from, to);
  if (samples.length === 0) return { error: 'There is no video on the timeline in that range.' };

  const clip = engine ?? (await import('../engine/mobileClipEngine'));
  const stop = () => {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
  };
  try {
    for (const asset of new Set(samples.map((s) => s.asset))) {
      const known = frameIndex.get(asset.id) ?? new Map<number, number[]>();
      frameIndex.set(asset.id, known);
      const missing = [...new Set(samples.filter((s) => s.asset === asset).map((s) => s.sourceSec))].filter(
        (t) => !known.has(t)
      );
      for (let i = 0; i < missing.length; i += BATCH) {
        stop();
        const frames = await clip.extractVideoFramesForVisualIndex(asset.url, missing.slice(i, i + BATCH), 320, signal);
        for (const f of frames) {
          stop();
          const embedding = await clip.embedImageDataUrlWithMobileClip(f.dataUrl);
          if (embedding.length > 0) known.set(f.timeSec, embedding);
        }
      }
    }
    // Rank by position on the timeline: a source second can be used by more than one clip
    const frames = samples.flatMap((s): IndexedVisualFrame[] => {
      const embedding = frameIndex.get(s.asset.id)?.get(s.sourceSec);
      return embedding ? [{ timeSec: s.timelineSec, embedding }] : [];
    });
    if (frames.length === 0) return { error: 'No frame of the video could be read.' };
    const topK = Math.max(1, Math.min(20, Number(args.maxResults) || 8));
    const hits = await clip.searchVisualFramesWithMobileClip(frames, query, { topK });
    const clipAt = new Map(samples.map((s) => [s.timelineSec, s.clip.id]));
    return {
      matchCount: hits.length,
      framesSearched: frames.length,
      secondsBetweenFrames: stepSec,
      hits: hits.map((h) => ({ time: h.timeSec, score: h.score, clipId: clipAt.get(h.timeSec) })),
      ...(stepSec > 3
        ? { note: 'Short moments can fall between frames. Search again with startSec/endSec around a hit to place it.' }
        : {}),
    };
  } catch (err) {
    if (signal?.aborted || (err as { name?: string })?.name === 'AbortError') throw err;
    return { error: `Picture search did not run: ${err instanceof Error ? err.message : String(err)}` };
  }
}
