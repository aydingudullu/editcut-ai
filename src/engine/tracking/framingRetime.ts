// Camera framing (face-tracking keyframes and manual scene locks) is stored in
// timeline seconds. When an edit moves clips, the framing has to move with them.
import type { CropFrame, TimelineClip } from '../../types/studio';

const r3 = (n: number) => Number(n.toFixed(3));

/**
 * Moves framing with `mapTime`, which gives the new time of a timeline moment
 * or null when that moment was removed. `mapEdge` places the ends of a manual
 * lock, which can start or end inside a removed part.
 */
export function retimeFraming(
  crop: CropFrame,
  mapTime: (t: number) => number | null,
  mapEdge: (t: number, edge: 'start' | 'end') => number
): CropFrame {
  const move = <T extends { time: number }>(track: T[]): T[] =>
    track
      .flatMap((k) => {
        const time = mapTime(k.time);
        return time == null ? [] : [{ ...k, time: r3(Math.max(0, time)) }];
      })
      .sort((a, b) => a.time - b.time);
  return {
    ...crop,
    focalTrack: move(crop.focalTrack ?? []),
    rawFocalTrack: crop.rawFocalTrack ? move(crop.rawFocalTrack) : crop.rawFocalTrack,
    manualOverrides: crop.manualOverrides
      ?.map((o) => ({
        ...o,
        startTime: r3(Math.max(0, mapEdge(o.startTime, 'start'))),
        endTime: r3(mapEdge(o.endTime, 'end')),
      }))
      .filter((o) => o.endTime - o.startTime > 0.04),
  };
}

const mainVideoClips = (clips: TimelineClip[]) =>
  clips.filter((c) => c.trackId === 'V1' && c.type !== 'audio').sort((a, b) => a.startTime - b.startTime);

/**
 * Framing after an edit that only removes whole clips or slides them (ripple
 * delete, close gaps). Framing belongs to the V1 clip it sits on: it moves
 * with that clip and goes away with it.
 */
export function moveFramingWithClips(
  crop: CropFrame,
  before: TimelineClip[],
  after: TimelineClip[]
): CropFrame {
  const old = mainVideoClips(before);
  const newStart = new Map(mainVideoClips(after).map((c) => [c.id, c.startTime]));
  if (old.every((c) => newStart.get(c.id) === c.startTime)) return crop;

  // The clip playing at t; in a gap, the clip before it.
  const clipIndexAt = (t: number) => {
    let at = -1;
    for (let i = 0; i < old.length && old[i].startTime <= t + 0.001; i++) at = i;
    return at;
  };
  const mapTime = (t: number): number | null => {
    const i = clipIndexAt(t);
    if (i < 0) return t;
    const start = newStart.get(old[i].id);
    return start == null ? null : t + start - old[i].startTime;
  };
  const mapEdge = (t: number, edge: 'start' | 'end'): number => {
    // An end on a clip boundary belongs to the clip that ends there.
    const i = clipIndexAt(edge === 'end' ? t - 0.002 : t);
    if (i < 0) return t;
    const start = newStart.get(old[i].id);
    if (start != null) return t + start - old[i].startTime;
    if (edge === 'start') {
      const next = old.slice(i + 1).find((c) => newStart.has(c.id));
      return next ? newStart.get(next.id)! : Infinity;
    }
    const prev = old.slice(0, i).reverse().find((c) => newStart.has(c.id));
    return prev ? newStart.get(prev.id)! + prev.duration : 0;
  };
  return retimeFraming(crop, mapTime, mapEdge);
}
