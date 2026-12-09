// Pure helpers for voice-print speaker diarization: choosing the audio window
// for each phrase and clustering speaker embeddings into speakers. No browser
// APIs here, so the worker and the unit tests can both use it.

export interface PhraseSpan {
  start: number; // seconds
  end: number; // seconds
}

export interface SampleWindow {
  start: number; // sample index (inclusive)
  end: number; // sample index (exclusive)
}

/**
 * The audio window used to fingerprint a phrase: the phrase itself, widened to
 * at least `minSec` (short words carry too little voice) and trimmed to its
 * centre `maxSec` (long phrases cost time and add little).
 */
export function phraseWindows(
  spans: PhraseSpan[],
  sampleRate: number,
  totalSamples: number,
  minSec = 1.0,
  maxSec = 4.0
): SampleWindow[] {
  const minLen = Math.round(minSec * sampleRate);
  const maxLen = Math.round(maxSec * sampleRate);
  return spans.map((s) => {
    let a = Math.max(0, Math.floor(s.start * sampleRate));
    let b = Math.min(totalSamples, Math.ceil(s.end * sampleRate));
    if (b < a) b = a;
    const len = b - a;
    if (len > maxLen) {
      const mid = a + Math.floor(len / 2);
      a = mid - Math.floor(maxLen / 2);
      b = a + maxLen;
    } else if (len < minLen) {
      const pad = Math.ceil((minLen - len) / 2);
      a = Math.max(0, a - pad);
      b = Math.min(totalSamples, a + minLen);
      a = Math.max(0, b - minLen);
    }
    return { start: a, end: b };
  });
}

/** Indices of at most `budget` phrases to fingerprint, spread across time, longest first within each slot. */
export function pickEmbeddingBudget(spans: PhraseSpan[], budget: number): number[] {
  if (spans.length <= budget) return spans.map((_, i) => i);
  const picked: number[] = [];
  const slot = spans.length / budget;
  for (let k = 0; k < budget; k++) {
    const from = Math.floor(k * slot);
    const to = Math.max(from + 1, Math.floor((k + 1) * slot));
    let best = from;
    for (let i = from; i < to && i < spans.length; i++) {
      if (spans[i].end - spans[i].start > spans[best].end - spans[best].start) best = i;
    }
    picked.push(best);
  }
  return picked;
}

function normalize(v: ArrayLike<number>): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export interface ClusterResult {
  /** Cluster index per input vector, 0..k-1. */
  labels: number[];
  k: number;
  /** 0..1: how well clusters separate (mean silhouette, clamped). 1 for a single clear speaker. */
  confidence: number;
}

export interface ClusterOptions {
  /** Exact speaker count, or 0 to decide automatically. */
  requested: number;
  /** Auto mode: clusters whose average cosine distance exceeds this stay apart. */
  distanceThreshold?: number;
  maxSpeakers?: number;
  /** Weight per vector (e.g. phrase duration) for absorbing tiny clusters. */
  weights?: number[];
  /** Clusters holding less than this share of total weight are merged into their nearest neighbour (auto mode). */
  minShare?: number;
}

/**
 * Average-linkage agglomerative clustering on cosine distance, built with the
 * nearest-neighbour chain algorithm (O(n²) time and memory). The dendrogram is
 * then cut at the requested count, or at the distance threshold in auto mode.
 */
export function clusterSpeakerEmbeddings(vectors: ArrayLike<number>[], opts: ClusterOptions): ClusterResult {
  const n = vectors.length;
  if (n === 0) return { labels: [], k: 0, confidence: 0 };
  if (n === 1) return { labels: [0], k: 1, confidence: 1 };
  const maxSpeakers = Math.max(1, opts.maxSpeakers ?? 6);
  const threshold = opts.distanceThreshold ?? 0.3;
  const unit = vectors.map(normalize);

  // Pairwise cosine distance.
  const D = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = 1 - dot(unit[i], unit[j]);
      D[i * n + j] = d;
      D[j * n + i] = d;
    }
  }
  const dist = D.slice(); // working copy updated with Lance–Williams

  const size = new Array<number>(n).fill(1);
  const active = new Array<boolean>(n).fill(true);
  const merges: Array<{ a: number; b: number; h: number }> = [];
  const chain: number[] = [];
  let remaining = n;

  while (remaining > 1) {
    if (chain.length === 0) {
      chain.push(active.indexOf(true));
    }
    const top = chain[chain.length - 1];
    const prev = chain.length > 1 ? chain[chain.length - 2] : -1;
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < n; j++) {
      if (!active[j] || j === top) continue;
      const d = dist[top * n + j];
      // Prefer the previous chain element on ties so the chain terminates.
      if (d < bestD || (d === bestD && j === prev)) {
        bestD = d;
        best = j;
      }
    }
    if (best === prev) {
      chain.pop();
      chain.pop();
      const a = Math.min(top, best);
      const b = Math.max(top, best);
      merges.push({ a, b, h: bestD });
      // Merge b into a (average linkage).
      const sa = size[a];
      const sb = size[b];
      for (let j = 0; j < n; j++) {
        if (!active[j] || j === a || j === b) continue;
        const d = (sa * dist[a * n + j] + sb * dist[b * n + j]) / (sa + sb);
        dist[a * n + j] = d;
        dist[j * n + a] = d;
      }
      size[a] = sa + sb;
      active[b] = false;
      remaining--;
    } else {
      chain.push(best);
    }
  }

  // Replay merges in height order with union–find to cut the tree.
  merges.sort((x, y) => x.h - y.h);
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const target = opts.requested > 0 ? Math.min(n, Math.max(1, Math.round(opts.requested))) : 0;
  let clusters = n;
  for (const m of merges) {
    if (target > 0) {
      if (clusters <= target) break;
    } else if (m.h > threshold && clusters <= maxSpeakers) {
      break;
    }
    const ra = find(m.a);
    const rb = find(m.b);
    if (ra !== rb) {
      parent[rb] = ra;
      clusters--;
    }
  }

  let labels = relabel(Array.from({ length: n }, (_, i) => find(i)));

  if (target === 0) {
    labels = absorbSmallClusters(labels, unit, opts.weights ?? new Array<number>(n).fill(1), opts.minShare ?? 0.04);
  }
  const k = new Set(labels).size;
  return { labels, k, confidence: k <= 1 ? 1 : silhouette(labels, D, n) };
}

function relabel(raw: number[]): number[] {
  const map = new Map<number, number>();
  return raw.map((r) => {
    if (!map.has(r)) map.set(r, map.size);
    return map.get(r)!;
  });
}

function centroids(labels: number[], unit: Float32Array[]): Float32Array[] {
  const k = Math.max(...labels) + 1;
  const dim = unit[0].length;
  const sums = Array.from({ length: k }, () => new Float32Array(dim));
  labels.forEach((l, i) => {
    const s = sums[l];
    for (let d = 0; d < dim; d++) s[d] += unit[i][d];
  });
  return sums.map(normalize);
}

/** Folds clusters with too little speech into the nearest larger cluster (they are usually noise, laughs or overlaps). */
function absorbSmallClusters(labels: number[], unit: Float32Array[], weights: number[], minShare: number): number[] {
  let current = labels;
  for (;;) {
    const k = Math.max(...current) + 1;
    if (k <= 1) return current;
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const share = new Array<number>(k).fill(0);
    current.forEach((l, i) => (share[l] += weights[i]));
    let smallest = -1;
    for (let c = 0; c < k; c++) {
      if (share[c] / total < minShare && (smallest < 0 || share[c] < share[smallest])) smallest = c;
    }
    if (smallest < 0) return current;
    const cents = centroids(current, unit);
    let nearest = -1;
    let bestSim = -Infinity;
    for (let c = 0; c < k; c++) {
      if (c === smallest) continue;
      const s = dot(cents[smallest], cents[c]);
      if (s > bestSim) {
        bestSim = s;
        nearest = c;
      }
    }
    current = relabel(current.map((l) => (l === smallest ? nearest : l)));
  }
}

function silhouette(labels: number[], D: Float32Array, n: number): number {
  const k = Math.max(...labels) + 1;
  let sum = 0;
  let counted = 0;
  const step = Math.max(1, Math.floor(n / 400)); // sample for long inputs
  for (let i = 0; i < n; i += step) {
    const tot = new Array<number>(k).fill(0);
    const cnt = new Array<number>(k).fill(0);
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      tot[labels[j]] += D[i * n + j];
      cnt[labels[j]]++;
    }
    const own = labels[i];
    if (cnt[own] === 0) continue;
    const a = tot[own] / cnt[own];
    let b = Infinity;
    for (let c = 0; c < k; c++) if (c !== own && cnt[c] > 0) b = Math.min(b, tot[c] / cnt[c]);
    if (!Number.isFinite(b)) continue;
    sum += (b - a) / Math.max(a, b, 1e-6);
    counted++;
  }
  return counted ? Math.max(0, Math.min(1, sum / counted)) : 0;
}

/**
 * Speaker for phrases that were not fingerprinted (budget exceeded): take the
 * label of the nearest fingerprinted phrase in time.
 */
export function fillUnembeddedLabels(total: number, embeddedIdx: number[], embeddedLabels: number[]): number[] {
  const out = new Array<number>(total).fill(-1);
  embeddedIdx.forEach((p, i) => (out[p] = embeddedLabels[i]));
  if (embeddedIdx.length === 0) return out.map(() => 0);
  const sorted = [...embeddedIdx].sort((a, b) => a - b);
  let ptr = 0;
  for (let p = 0; p < total; p++) {
    if (out[p] >= 0) continue;
    while (ptr + 1 < sorted.length && sorted[ptr + 1] <= p) ptr++;
    const left = sorted[ptr];
    const right = sorted[Math.min(sorted.length - 1, ptr + 1)];
    const near = Math.abs(p - left) <= Math.abs(right - p) ? left : right;
    out[p] = out[near];
  }
  return out;
}
