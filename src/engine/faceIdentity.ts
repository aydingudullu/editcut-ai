// Pure helpers for face identity across shots and for matching voices to faces.
// No browser APIs: the face scan feeds data in, unit tests can run it directly.
import type { CaptionWord, FaceIndex, FacePerson, FaceSample, SpeakerProfile } from '../types/studio';

// FaceMesh points that keep their relative layout for one person: eye corners,
// nose tip/bridge, mouth corners, chin, forehead, cheeks, brows.
const GEOMETRY_POINTS = [33, 133, 362, 263, 1, 6, 61, 291, 152, 10, 234, 454, 70, 300];

/**
 * Shape descriptor from 478 FaceMesh landmarks: all pairwise distances between
 * stable points, divided by the eye distance, so it does not depend on face
 * size. `aspect` = frame width / height (landmarks are normalised per axis).
 */
export function landmarkGeometry(lms: Array<{ x: number; y: number }>, aspect: number): number[] | null {
  if (!lms || lms.length < 455) return null;
  const pts = GEOMETRY_POINTS.map((i) => ({ x: lms[i].x * aspect, y: lms[i].y }));
  const eye = Math.hypot(pts[0].x - pts[3].x, pts[0].y - pts[3].y);
  if (eye < 1e-4) return null;
  const out: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      out.push(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) / eye);
    }
  }
  return out;
}

function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let d = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return d / (Math.sqrt(na * nb) || 1);
}

/** Similarity of two shape descriptors, 0..1 (1 = same layout). */
export function geometrySimilarity(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]) / Math.max(0.05, (a[i] + b[i]) / 2);
  const meanRel = s / a.length; // mean relative difference
  return Math.max(0, 1 - meanRel / 0.25);
}

export interface FaceTrackSummary {
  trackId: number;
  /** Sample indices where this track was seen. */
  frames: number[];
  /** Mean appearance embedding of the clearest crops (any length), if available. */
  appearance?: number[];
  /** Mean shape descriptor, if landmarks were available. */
  geometry?: number[];
}

/** Combined identity similarity, 0..1. */
export function trackSimilarity(a: FaceTrackSummary, b: FaceTrackSummary): number {
  const parts: Array<[number, number]> = [];
  if (a.appearance && b.appearance) parts.push([Math.max(0, cosine(a.appearance, b.appearance)), 0.6]);
  if (a.geometry && b.geometry) parts.push([geometrySimilarity(a.geometry, b.geometry), 0.4]);
  if (!parts.length) return 0;
  const w = parts.reduce((s, p) => s + p[1], 0);
  return parts.reduce((s, p) => s + p[0] * p[1], 0) / w;
}

/** Do two ascending frame lists share a frame? */
function sharesFrame(a: number[], b: number[]): boolean {
  if (!a.length || !b.length || a[a.length - 1] < b[0] || b[b.length - 1] < a[0]) return false;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) return true;
    if (a[i] < b[j]) i++;
    else j++;
  }
  return false;
}

/**
 * The grouping behind clusterFaceTracks, pausing (yield) after each row or
 * merge so a caller on the main thread can let the app draw in between.
 *
 * Group-to-group sums are kept and added up on each merge, and every group
 * remembers its best partner, so the work grows with the square of the number
 * of tracks. A film or a match can have thousands of them.
 */
function* clusterSteps(tracks: FaceTrackSummary[], minSimilarity: number): Generator<void, number[]> {
  const n = tracks.length;
  const frames = tracks.map((t) => [...t.frames].sort((a, b) => a - b));
  // sums[a * n + b]: total similarity between the members of groups a and b.
  const sums = new Float32Array(n * n);
  const apart = new Uint8Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (sharesFrame(frames[i], frames[j])) apart[i * n + j] = apart[j * n + i] = 1;
      sums[i * n + j] = sums[j * n + i] = trackSimilarity(tracks[i], tracks[j]);
    }
    yield;
  }

  const groups: Array<number[] | null> = tracks.map((_, i) => [i]);
  const partner = new Int32Array(n).fill(-1);
  const partnerSim = new Float64Array(n);
  const findPartner = (a: number) => {
    partner[a] = -1;
    partnerSim[a] = minSimilarity;
    const size = groups[a]!.length;
    for (let b = a + 1; b < n; b++) {
      const other = groups[b];
      if (!other || apart[a * n + b]) continue;
      const s = sums[a * n + b] / (size * other.length);
      if (s > partnerSim[a]) {
        partnerSim[a] = s;
        partner[a] = b;
      }
    }
  };
  for (let a = 0; a < n; a++) findPartner(a);

  for (;;) {
    let best = -1;
    for (let a = 0; a < n; a++) {
      if (groups[a] && partner[a] >= 0 && (best < 0 || partnerSim[a] > partnerSim[best])) best = a;
    }
    if (best < 0) break;
    const gone = partner[best];
    groups[best] = groups[best]!.concat(groups[gone]!);
    groups[gone] = null;
    for (let c = 0; c < n; c++) {
      if (!groups[c] || c === best) continue;
      sums[best * n + c] += sums[gone * n + c];
      sums[c * n + best] = sums[best * n + c];
      if (apart[gone * n + c]) apart[best * n + c] = apart[c * n + best] = 1;
    }
    findPartner(best);
    for (let c = 0; c < best; c++) {
      if (!groups[c]) continue;
      if (partner[c] === best || partner[c] === gone) {
        findPartner(c);
      } else if (!apart[c * n + best]) {
        const s = sums[c * n + best] / (groups[c]!.length * groups[best]!.length);
        if (s > partnerSim[c]) {
          partnerSim[c] = s;
          partner[c] = best;
        }
      }
    }
    for (let c = best + 1; c < gone; c++) if (groups[c] && partner[c] === gone) findPartner(c);
    yield;
  }

  const out = new Array<number>(n).fill(0);
  groups.filter((g): g is number[] => g != null).forEach((g, gi) => g.forEach((i) => (out[i] = gi)));
  return out;
}

/**
 * Groups face tracks from different shots into people. Average linkage on the
 * combined similarity; two tracks seen in the same frame are never merged.
 * Returns a person index per track.
 */
export function clusterFaceTracks(tracks: FaceTrackSummary[], minSimilarity = 0.72): number[] {
  const steps = clusterSteps(tracks, minSimilarity);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

/** clusterFaceTracks for the main thread: waits on `pause` between steps. */
export async function clusterFaceTracksInSlices(
  tracks: FaceTrackSummary[],
  pause: () => Promise<void>,
  minSimilarity = 0.72
): Promise<number[]> {
  const steps = clusterSteps(tracks, minSimilarity);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
    await pause();
  }
}

export function positionOf(cx: number): FacePerson['position'] {
  return cx < 0.4 ? 'left' : cx > 0.6 ? 'right' : 'center';
}

export function positionLabel(pos: FacePerson['position'], lang: 'tr' | 'en'): string {
  if (lang === 'tr') return pos === 'left' ? 'soldaki' : pos === 'right' ? 'sağdaki' : 'ortadaki';
  return pos === 'left' ? 'on the left' : pos === 'right' ? 'on the right' : 'in the centre';
}

export interface RawTrackSample {
  t: number;
  trackId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  mouth: number;
}

function computePersonIdOrder(
  samples: RawTrackSample[],
  trackPerson: Map<number, number>,
  stepSec: number
): {
  order: Array<[number, { time: number; cxSum: number; n: number }]>;
  personId: Map<number, string>;
} {
  const byPerson = new Map<number, { time: number; cxSum: number; n: number }>();
  for (const s of samples) {
    const p = trackPerson.get(s.trackId);
    if (p === undefined) continue;
    const e = byPerson.get(p) ?? { time: 0, cxSum: 0, n: 0 };
    e.time += stepSec;
    e.cxSum += s.x + s.w / 2;
    e.n++;
    byPerson.set(p, e);
  }
  const minTime = Math.max(stepSec * 2, 0.6);
  const order = [...byPerson.entries()]
    .filter(([, e]) => e.time >= minTime)
    .sort((a, b) => b[1].time - a[1].time);
  const personId = new Map<number, string>();
  order.forEach(([p], idx) => {
    personId.set(p, `face_${idx + 1}`);
  });
  return { order, personId };
}

/**
 * Maps each raw trackId to its final FaceIndex person ID (`face_1`, `face_2`, ...),
 * matching the exact screen-time-sorted IDs emitted by `buildFaceIndex`.
 */
export function buildTrackToPersonIdMap(
  samples: RawTrackSample[],
  trackPerson: Map<number, number>,
  stepSec: number
): Map<number, string> {
  const { personId } = computePersonIdOrder(samples, trackPerson, stepSec);
  const out = new Map<number, string>();
  trackPerson.forEach((clusterIdx, trackId) => {
    const pid = personId.get(clusterIdx);
    if (pid) out.set(trackId, pid);
  });
  return out;
}

/**
 * Builds the project's face index: maps tracks to people, drops people seen too
 * briefly to matter, orders people by screen time and names them.
 */
export function buildFaceIndex(
  samples: RawTrackSample[],
  trackPerson: Map<number, number>,
  stepSec: number,
  identityMethod: FaceIndex['identityMethod'],
  lang: 'tr' | 'en',
  thumbnails: Map<number, string> = new Map()
): FaceIndex {
  const { order, personId } = computePersonIdOrder(samples, trackPerson, stepSec);
  const people: FacePerson[] = order.map(([p, e], idx) => {
    const id = personId.get(p) ?? `face_${idx + 1}`;
    // Thumbnail from any track of this person.
    let thumbnail: string | undefined;
    for (const [tr, pp] of trackPerson) if (pp === p && thumbnails.has(tr)) thumbnail = thumbnail ?? thumbnails.get(tr);
    return {
      id,
      label: lang === 'tr' ? `Kişi ${idx + 1}` : `Person ${idx + 1}`,
      position: positionOf(e.cxSum / e.n),
      screenTimeSec: Math.round(e.time * 10) / 10,
      thumbnail,
    };
  });
  const frames = new Map<number, FaceSample>();
  for (const s of samples) {
    const pid = personId.get(trackPerson.get(s.trackId) ?? -1);
    if (!pid) continue;
    const key = Math.round(s.t * 100);
    const f = frames.get(key) ?? { t: Math.round(s.t * 100) / 100, faces: [] };
    f.faces.push({ p: pid, x: r3(s.x), y: r3(s.y), w: r3(s.w), h: r3(s.h), mouth: r3(s.mouth) });
    frames.set(key, f);
  }
  return {
    people,
    samples: [...frames.values()].sort((a, b) => a.t - b.t),
    stepSec,
    scannedAt: Date.now(),
    identityMethod,
  };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export interface SpeakerFaceLink {
  speakerId: string;
  personId: string;
  confidence: number;
}

/**
 * Matches voices to faces: a person whose mouth moves more while a given voice
 * speaks than while others speak is that voice. Each voice and each face is
 * used once; weak matches are left out.
 */
export function linkSpeakersToFaces(
  captions: CaptionWord[],
  speakers: SpeakerProfile[],
  index: FaceIndex,
  minMargin = 0.06
): SpeakerFaceLink[] {
  if (!speakers.length || !index.people.length || !index.samples.length) return [];
  const words = captions.filter((w) => !w.cut && w.speakerId).sort((a, b) => a.startTime - b.startTime);
  if (!words.length) return [];
  const speakerAt = (t: number): string | null => {
    let lo = 0;
    let hi = words.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const w = words[mid];
      if (t < w.startTime - 0.15) hi = mid - 1;
      else if (t > w.endTime + 0.15) lo = mid + 1;
      else return w.speakerId ?? null;
    }
    return null;
  };

  // mouth[speaker][person] = sum and count when that speaker talks; other = when someone else talks.
  const on = new Map<string, Map<string, { s: number; n: number }>>();
  const off = new Map<string, Map<string, { s: number; n: number }>>();
  const add = (m: Map<string, Map<string, { s: number; n: number }>>, spk: string, p: string, v: number) => {
    const inner = m.get(spk) ?? new Map();
    const e = inner.get(p) ?? { s: 0, n: 0 };
    e.s += v;
    e.n++;
    inner.set(p, e);
    m.set(spk, inner);
  };
  for (const sample of index.samples) {
    const spk = speakerAt(sample.t);
    if (!spk) continue;
    for (const f of sample.faces) {
      for (const sp of speakers) add(sp.id === spk ? on : off, sp.id, f.p, f.mouth);
    }
  }

  const candidates: SpeakerFaceLink[] = [];
  for (const sp of speakers) {
    for (const person of index.people) {
      const a = on.get(sp.id)?.get(person.id);
      if (!a || a.n < 3) continue;
      const b = off.get(sp.id)?.get(person.id);
      const meanOn = a.s / a.n;
      const meanOff = b && b.n > 0 ? b.s / b.n : 0;
      const margin = meanOn - meanOff;
      if (margin < minMargin) continue;
      const support = Math.min(1, a.n / 12);
      candidates.push({ speakerId: sp.id, personId: person.id, confidence: Math.min(1, (margin / 0.3) * support) });
    }
  }
  candidates.sort((x, y) => y.confidence - x.confidence);
  const usedS = new Set<string>();
  const usedP = new Set<string>();
  const links: SpeakerFaceLink[] = [];
  for (const c of candidates) {
    if (usedS.has(c.speakerId) || usedP.has(c.personId)) continue;
    usedS.add(c.speakerId);
    usedP.add(c.personId);
    links.push({ ...c, confidence: Math.round(c.confidence * 100) / 100 });
  }
  return links;
}

/** Writes voice↔face links into speakers and people (clearing stale links). */
export function applySpeakerFaceLinks(
  speakers: SpeakerProfile[],
  index: FaceIndex,
  links: SpeakerFaceLink[]
): { speakers: SpeakerProfile[]; faceIndex: FaceIndex } {
  const bySpeaker = new Map(links.map((l) => [l.speakerId, l]));
  const byPerson = new Map(links.map((l) => [l.personId, l]));
  return {
    speakers: speakers.map((s) => {
      const l = bySpeaker.get(s.id);
      const { faceId: _f, faceMatchConfidence: _c, ...rest } = s;
      return l ? { ...rest, faceId: l.personId, faceMatchConfidence: l.confidence } : rest;
    }),
    faceIndex: {
      ...index,
      people: index.people.map((p) => {
        const l = byPerson.get(p.id);
        const { speakerId: _s, ...rest } = p;
        return l ? { ...rest, speakerId: l.speakerId } : rest;
      }),
    },
  };
}
