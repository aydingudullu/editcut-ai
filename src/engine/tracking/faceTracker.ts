/**
 * Multi-face tracker in the style of ByteTrack (Zhang et al., ECCV 2022):
 *
 * - Each track carries a constant-velocity Kalman filter on box centre and
 *   size, so a face that moves between two sparse samples is matched where it
 *   is going to be, not where it was.
 * - Detections are assigned with the Hungarian algorithm (globally best),
 *   not greedily, so two faces passing each other do not swap identities.
 * - Two association stages: confident detections first, then low-confidence
 *   detections (blur, profile, partial occlusion) are used only to keep
 *   existing tracks alive, never to start new ones.
 * - New tracks are tentative until seen `minHits` times; a single false
 *   detection never becomes a person.
 * - Lost tracks are kept (and predicted) for `maxLostSec`, and an optional
 *   face descriptor re-links a returning face to its old track.
 *
 * Boxes are normalised to the source frame (0..1). Time is in seconds, so the
 * tracker works at any, even uneven, sampling rate.
 */

export interface TrackerBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TrackerDetection extends TrackerBox {
  score: number;
  /** Optional identity descriptor (appearance embedding or landmark geometry). */
  descriptor?: readonly number[];
}

export interface FaceTrackerOptions {
  /** Detections at or above this start new tracks and match in stage 1. */
  highScore?: number;
  /** Detections between lowScore and highScore only extend existing tracks. */
  lowScore?: number;
  /** A tentative track becomes confirmed after this many matched frames. */
  minHits?: number;
  /** Seconds a track survives without a detection. */
  maxLostSec?: number;
  /** Minimum similarity to accept a match in stage 1 / stage 2. */
  minSimilarity?: number;
  minSimilarityLow?: number;
  /** Centre distance (in face heights) still accepted when boxes do not overlap. */
  centreGateFaceHeights?: number;
  /** Cosine similarity needed to re-link a returning face to a lost track. */
  reidSimilarity?: number;
  /** Descriptors this dissimilar never match (protects against identity swaps). */
  vetoSimilarity?: number;
}

export type TrackState = 'tentative' | 'confirmed' | 'lost';

export interface TrackSnapshot {
  id: number;
  state: TrackState;
  box: TrackerBox;
  /** Velocity of the box centre in normalised units per second. */
  vx: number;
  vy: number;
  hits: number;
  lastSeen: number;
}

export interface TrackerAssignment {
  /** Track id for each input detection, or null when the detection was dropped. */
  trackIds: Array<number | null>;
  /** Ids created in this update (tentative). */
  created: number[];
  /** Ids that became confirmed in this update. */
  confirmed: number[];
  /** Ids re-linked to an old track by descriptor. */
  relinked: number[];
}

const DEFAULTS: Required<FaceTrackerOptions> = {
  highScore: 0.5,
  lowScore: 0.15,
  minHits: 2,
  maxLostSec: 0.95,
  minSimilarity: 0.1,
  minSimilarityLow: 0.3,
  centreGateFaceHeights: 1.6,
  reidSimilarity: 0.8,
  vetoSimilarity: 0.35,
};

/** 1-D constant-velocity Kalman filter (position, velocity). */
class AxisFilter {
  x: number;
  v = 0;
  // Covariance [[p00, p01], [p01, p11]]
  p00: number;
  p01 = 0;
  p11: number;

  constructor(x: number, posVar: number, velVar: number) {
    this.x = x;
    this.p00 = posVar;
    this.p11 = velVar;
  }

  predict(dt: number, q: number) {
    this.x += this.v * dt;
    // P = F P Fᵀ + Q with F = [[1, dt], [0, 1]], white-acceleration Q
    const p00 = this.p00 + dt * (2 * this.p01 + dt * this.p11) + (q * dt ** 4) / 4;
    const p01 = this.p01 + dt * this.p11 + (q * dt ** 3) / 2;
    const p11 = this.p11 + q * dt * dt;
    this.p00 = p00;
    this.p01 = p01;
    this.p11 = p11;
  }

  update(z: number, r: number) {
    const s = this.p00 + r;
    const k0 = this.p00 / s;
    const k1 = this.p01 / s;
    const y = z - this.x;
    this.x += k0 * y;
    this.v += k1 * y;
    const p00 = (1 - k0) * this.p00;
    const p01 = (1 - k0) * this.p01;
    const p11 = this.p11 - k1 * this.p01;
    this.p00 = p00;
    this.p01 = p01;
    this.p11 = p11;
  }
}

interface InternalTrack {
  id: number;
  state: TrackState;
  cx: AxisFilter;
  cy: AxisFilter;
  w: AxisFilter;
  h: AxisFilter;
  hits: number;
  lastSeen: number;
  lastPredicted: number;
  descriptor: number[] | null;
  descriptorN: number;
}

export function iou(a: TrackerBox, b: TrackerBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Hungarian algorithm (Kuhn–Munkres, O(n³)) for a rectangular cost matrix.
 * Returns, for each row, the assigned column or -1.
 */
export function hungarian(cost: number[][]): number[] {
  const rows = cost.length;
  if (rows === 0) return [];
  const cols = cost[0].length;
  if (cols === 0) return new Array(rows).fill(-1);
  const n = Math.max(rows, cols);
  const BIG = 1e9;
  const a = (i: number, j: number) => (i < rows && j < cols ? cost[i][j] : BIG / 1e3);
  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(n + 1).fill(Infinity);
    const used = new Uint8Array(n + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = a(i0 - 1, j - 1) - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const result = new Array<number>(rows).fill(-1);
  for (let j = 1; j <= n; j++) {
    const i = p[j] - 1;
    if (i >= 0 && i < rows && j - 1 < cols) result[i] = j - 1;
  }
  return result;
}

export class FaceTracker {
  private readonly opt: Required<FaceTrackerOptions>;
  private tracks: InternalTrack[] = [];
  private nextId: number;

  constructor(options: FaceTrackerOptions = {}, firstId = 1) {
    this.opt = { ...DEFAULTS, ...options };
    this.nextId = firstId;
  }

  /** Forget every track (call on a hard cut). Ids keep counting up. */
  reset() {
    this.tracks = [];
  }

  /** Next id the tracker will hand out. */
  get peekNextId() {
    return this.nextId;
  }

  snapshot(includeLost = true): TrackSnapshot[] {
    return this.tracks
      .filter((t) => includeLost || t.state !== 'lost')
      .map((t) => ({
        id: t.id,
        state: t.state,
        box: this.boxOf(t),
        vx: t.cx.v,
        vy: t.cy.v,
        hits: t.hits,
        lastSeen: t.lastSeen,
      }));
  }

  private boxOf(t: InternalTrack): TrackerBox {
    const w = Math.max(0.005, t.w.x);
    const h = Math.max(0.005, t.h.x);
    return { x: t.cx.x - w / 2, y: t.cy.x - h / 2, w, h };
  }

  private similarity(t: InternalTrack, d: TrackerDetection): number {
    const pb = this.boxOf(t);
    const overlap = iou(pb, d);
    // Sparse sampling: a face that moved more than its own width has IoU 0,
    // so fall back to centre distance measured in face heights.
    const dcx = pb.x + pb.w / 2 - (d.x + d.w / 2);
    const dcy = pb.y + pb.h / 2 - (d.y + d.h / 2);
    const scaleH = Math.max(0.02, (pb.h + d.h) / 2);
    const distH = Math.hypot(dcx, dcy * 1.25) / scaleH;
    const sizeRatio = Math.min(pb.h, d.h) / Math.max(pb.h, d.h);
    const centreSim =
      distH < this.opt.centreGateFaceHeights
        ? (1 - distH / this.opt.centreGateFaceHeights) * 0.6 * sizeRatio
        : 0;
    let sim = Math.max(overlap, centreSim);
    if (sim > 0 && t.descriptor && d.descriptor) {
      const cs = cosineSimilarity(t.descriptor, d.descriptor);
      if (cs < this.opt.vetoSimilarity) return 0;
      sim = sim * 0.85 + Math.max(0, cs) * 0.15;
    }
    return sim;
  }

  private matchStage(
    trackIdx: number[],
    detIdx: number[],
    dets: readonly TrackerDetection[],
    minSim: number
  ): Array<[number, number]> {
    if (trackIdx.length === 0 || detIdx.length === 0) return [];
    const sims = trackIdx.map((ti) => detIdx.map((di) => this.similarity(this.tracks[ti], dets[di])));
    const cost = sims.map((row) => row.map((s) => (s >= minSim ? 1 - s : 10)));
    const assign = hungarian(cost);
    const pairs: Array<[number, number]> = [];
    assign.forEach((col, r) => {
      if (col >= 0 && sims[r][col] >= minSim) pairs.push([trackIdx[r], detIdx[col]]);
    });
    return pairs;
  }

  private applyDetection(t: InternalTrack, d: TrackerDetection, time: number) {
    const r = (0.08 * Math.max(0.02, d.h)) ** 2 / Math.max(0.2, d.score);
    t.cx.update(d.x + d.w / 2, r);
    t.cy.update(d.y + d.h / 2, r);
    t.w.update(d.w, r);
    t.h.update(d.h, r);
    t.hits += 1;
    t.lastSeen = time;
    if (d.descriptor && d.descriptor.length) {
      if (!t.descriptor) {
        t.descriptor = [...d.descriptor];
        t.descriptorN = 1;
      } else if (t.descriptorN < 30) {
        const n = ++t.descriptorN;
        for (let i = 0; i < t.descriptor.length; i++) {
          t.descriptor[i] += ((d.descriptor[i] ?? 0) - t.descriptor[i]) / n;
        }
      }
    }
  }

  /**
   * Feed one frame of detections. Returns the track id assigned to each
   * detection (null when a low-confidence detection matched nothing).
   */
  update(time: number, detections: readonly TrackerDetection[]): TrackerAssignment {
    const o = this.opt;
    // Drop tracks that have been lost too long, then predict the rest to `time`.
    this.tracks = this.tracks.filter((t) => time - t.lastSeen <= o.maxLostSec);
    for (const t of this.tracks) {
      const dt = Math.max(0, time - t.lastPredicted);
      if (dt > 0) {
        const h = Math.max(0.02, t.h.x);
        const qPos = (h * 0.6) ** 2;
        const qSize = (h * 0.25) ** 2;
        t.cx.predict(dt, qPos);
        t.cy.predict(dt, qPos);
        t.w.predict(dt, qSize);
        t.h.predict(dt, qSize);
        t.lastPredicted = time;
      }
    }

    const trackIds: Array<number | null> = new Array(detections.length).fill(null);
    const created: number[] = [];
    const confirmed: number[] = [];
    const relinked: number[] = [];

    const high = detections.map((d, i) => (d.score >= o.highScore ? i : -1)).filter((i) => i >= 0);
    const low = detections
      .map((d, i) => (d.score >= o.lowScore && d.score < o.highScore ? i : -1))
      .filter((i) => i >= 0);

    const matchedTracks = new Set<number>();
    const matchedDets = new Set<number>();

    const commit = (ti: number, di: number) => {
      const t = this.tracks[ti];
      const wasConfirmed = t.state === 'confirmed' || (t.state === 'lost' && t.hits >= o.minHits);
      this.applyDetection(t, detections[di], time);
      t.state = t.hits >= o.minHits ? 'confirmed' : 'tentative';
      if (!wasConfirmed && t.state === 'confirmed') confirmed.push(t.id);
      trackIds[di] = t.id;
      matchedTracks.add(ti);
      matchedDets.add(di);
    };

    // Stage 1: confident detections against confirmed and lost tracks first,
    // so an established face wins over a fresh tentative one.
    const established = this.tracks.map((t, i) => (t.state !== 'tentative' ? i : -1)).filter((i) => i >= 0);
    for (const [ti, di] of this.matchStage(established, high, detections, o.minSimilarity)) commit(ti, di);

    const tentative = this.tracks.map((t, i) => (t.state === 'tentative' ? i : -1)).filter((i) => i >= 0);
    const restHigh = high.filter((di) => !matchedDets.has(di));
    for (const [ti, di] of this.matchStage(tentative, restHigh, detections, o.minSimilarity)) commit(ti, di);

    // Stage 2: low-confidence detections keep unmatched tracks alive.
    const unmatchedTracks = this.tracks.map((_, i) => i).filter((i) => !matchedTracks.has(i));
    for (const [ti, di] of this.matchStage(unmatchedTracks, low, detections, o.minSimilarityLow)) commit(ti, di);

    // Unmatched tracks become lost; tentative ones that miss a frame are dropped.
    this.tracks = this.tracks.filter((t, i) => {
      if (matchedTracks.has(i)) return true;
      if (t.state === 'tentative') return false;
      t.state = 'lost';
      return true;
    });

    // Remaining confident detections start tracks, or re-link to a lost one
    // whose descriptor matches.
    for (const di of high) {
      if (matchedDets.has(di)) continue;
      const d = detections[di];
      let relink: InternalTrack | null = null;
      if (d.descriptor) {
        let best = o.reidSimilarity;
        for (const t of this.tracks) {
          if (t.state !== 'lost' || !t.descriptor) continue;
          const cs = cosineSimilarity(t.descriptor, d.descriptor);
          if (cs >= best) {
            best = cs;
            relink = t;
          }
        }
      }
      if (relink) {
        // Re-seed the filter at the new position: the face came back elsewhere.
        relink.cx = new AxisFilter(d.x + d.w / 2, (d.h * 0.1) ** 2, (d.h * 2) ** 2);
        relink.cy = new AxisFilter(d.y + d.h / 2, (d.h * 0.1) ** 2, (d.h * 2) ** 2);
        relink.w = new AxisFilter(d.w, (d.w * 0.1) ** 2, (d.w * 0.5) ** 2);
        relink.h = new AxisFilter(d.h, (d.h * 0.1) ** 2, (d.h * 0.5) ** 2);
        relink.lastPredicted = time;
        this.applyDetection(relink, d, time);
        relink.state = 'confirmed';
        trackIds[di] = relink.id;
        relinked.push(relink.id);
        continue;
      }
      const t: InternalTrack = {
        id: this.nextId++,
        state: o.minHits <= 1 ? 'confirmed' : 'tentative',
        cx: new AxisFilter(d.x + d.w / 2, (d.h * 0.1) ** 2, (d.h * 2) ** 2),
        cy: new AxisFilter(d.y + d.h / 2, (d.h * 0.1) ** 2, (d.h * 2) ** 2),
        w: new AxisFilter(d.w, (d.w * 0.1) ** 2, (d.w * 0.5) ** 2),
        h: new AxisFilter(d.h, (d.h * 0.1) ** 2, (d.h * 0.5) ** 2),
        hits: 1,
        lastSeen: time,
        lastPredicted: time,
        descriptor: d.descriptor ? [...d.descriptor] : null,
        descriptorN: d.descriptor ? 1 : 0,
      };
      this.tracks.push(t);
      trackIds[di] = t.id;
      created.push(t.id);
      if (t.state === 'confirmed') confirmed.push(t.id);
    }

    return { trackIds, created, confirmed, relinked };
  }
}

/**
 * Identity switches against ground truth (the tracking metric from the
 * roadmap): counts frames where a ground-truth person is given a different
 * track id than the last time they were seen.
 */
export function countIdSwitches(
  frames: ReadonlyArray<ReadonlyArray<{ gt: number | string; track: number | null }>>
): number {
  const last = new Map<number | string, number>();
  let switches = 0;
  for (const frame of frames) {
    for (const { gt, track } of frame) {
      if (track == null) continue;
      const prev = last.get(gt);
      if (prev !== undefined && prev !== track) switches++;
      last.set(gt, track);
    }
  }
  return switches;
}
