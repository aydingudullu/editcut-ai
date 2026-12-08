export interface FilmstripFrame {
  time: number;
  url: string;
}

export interface ExtractFilmstripOptions {
  /** Video object URL or source URL */
  url: string;
  /** Video duration in seconds */
  duration: number;
  /** Optional progressive callback fired as batches of frames are decoded */
  onBatch?: (frames: FilmstripFrame[]) => void;
  /** Optional abort signal */
  signal?: AbortSignal;
}

interface DynamicAssetWorker {
  url: string;
  duration: number;
  aspectRatio: number;
  queue: number[];
  running: boolean;
  generation: number;
  probe: HTMLVideoElement | null;
  probeReady: boolean;
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
  idleTimer: number | null;
}

const MAX_CACHED_FRAMES_PER_ASSET = 260;
const PROBE_IDLE_RELEASE_MS = 6000;

const dynamicCache = new Map<string, Map<number, string>>();
const assetWorkers = new Map<string, DynamicAssetWorker>();
const listeners = new Set<(assetId: string) => void>();

function notifyFilmstripListeners(assetId: string) {
  for (const cb of listeners) {
    try {
      cb(assetId);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function subscribeFilmstripUpdates(listener: (assetId: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function toMsKey(sec: number): number {
  return Math.max(0, Math.round(sec * 1000));
}

function storeCachedFrame(assetId: string, timeSec: number, dataUrl: string) {
  let map = dynamicCache.get(assetId);
  if (!map) {
    map = new Map<number, string>();
    dynamicCache.set(assetId, map);
  }
  const key = toMsKey(timeSec);
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, dataUrl);
  while (map.size > MAX_CACHED_FRAMES_PER_ASSET) {
    const oldestKey = map.keys().next().value;
    if (typeof oldestKey === 'number') {
      map.delete(oldestKey);
    } else {
      break;
    }
  }
}

function disposeWorkerProbe(worker: DynamicAssetWorker) {
  if (worker.idleTimer !== null) {
    window.clearTimeout(worker.idleTimer);
    worker.idleTimer = null;
  }
  if (worker.probe) {
    try {
      worker.probe.pause();
      worker.probe.removeAttribute('src');
      worker.probe.load();
    } catch {
      // ignore cleanup errors
    }
    worker.probe = null;
    worker.probeReady = false;
  }
  worker.canvas = null;
  worker.ctx = null;
}

function scheduleProbeIdleRelease(assetId: string, worker: DynamicAssetWorker) {
  if (worker.idleTimer !== null) {
    window.clearTimeout(worker.idleTimer);
  }
  worker.idleTimer = window.setTimeout(() => {
    const current = assetWorkers.get(assetId);
    if (current === worker && !worker.running) {
      disposeWorkerProbe(worker);
    }
  }, PROBE_IDLE_RELEASE_MS);
}

async function ensureWorkerProbe(worker: DynamicAssetWorker): Promise<boolean> {
  if (worker.probe && worker.probeReady && worker.ctx) return true;

  disposeWorkerProbe(worker);

  const probe = document.createElement('video');
  probe.src = worker.url;
  probe.muted = true;
  probe.playsInline = true;
  probe.preload = 'auto';
  probe.crossOrigin = 'anonymous';
  worker.probe = probe;

  const loaded = await new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => resolve(probe.readyState >= 2), 2500);
    probe.onloadeddata = () => {
      window.clearTimeout(timer);
      resolve(true);
    };
    probe.onerror = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
  });

  if (!loaded || worker.probe !== probe) {
    return false;
  }

  const vw = probe.videoWidth || Math.round(160 * worker.aspectRatio);
  const vh = probe.videoHeight || 90;
  const thumbH = 72;
  const thumbW = Math.max(64, Math.min(160, Math.round((vw / Math.max(1, vh)) * thumbH)));

  const canvas = document.createElement('canvas');
  canvas.width = thumbW;
  canvas.height = thumbH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  worker.canvas = canvas;
  worker.ctx = ctx;
  worker.probeReady = true;
  return true;
}

async function runDynamicWorker(assetId: string, worker: DynamicAssetWorker) {
  if (worker.running) return;
  worker.running = true;

  if (worker.idleTimer !== null) {
    window.clearTimeout(worker.idleTimer);
    worker.idleTimer = null;
  }

  try {
    const ready = await ensureWorkerProbe(worker);
    if (!ready || !worker.probe || !worker.ctx || !worker.canvas) {
      worker.queue = [];
      return;
    }

    const probe = worker.probe;
    const ctx = worker.ctx;
    const canvas = worker.canvas;
    const safeMaxTime = Math.max(0.05, worker.duration - 0.05);
    let decodedSinceNotify = 0;

    while (worker.queue.length > 0) {
      const myGen = worker.generation;
      const targetSec = worker.queue.shift();
      if (typeof targetSec !== 'number') break;

      const clampedSec = Math.min(safeMaxTime, Math.max(0.01, targetSec));
      const existing = dynamicCache.get(assetId);
      if (existing && existing.has(toMsKey(clampedSec))) {
        continue;
      }

      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          probe.onseeked = null;
          resolve();
        };
        const timer = window.setTimeout(finish, 380);
        probe.onseeked = () => {
          window.clearTimeout(timer);
          finish();
        };
        try {
          probe.currentTime = clampedSec;
        } catch {
          window.clearTimeout(timer);
          finish();
        }
      });

      if (worker.generation !== myGen && worker.queue.length === 0) {
        break;
      }

      try {
        ctx.drawImage(probe, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.62);
        if (dataUrl && dataUrl.length > 100) {
          storeCachedFrame(assetId, clampedSec, dataUrl);
          decodedSinceNotify += 1;
        }
      } catch {
        // Ignore single frame draw failure
      }

      if (decodedSinceNotify >= 3) {
        decodedSinceNotify = 0;
        notifyFilmstripListeners(assetId);
      }

      // Yield briefly to keep scrolling, zooming, and playback at 60fps
      await new Promise((r) => window.setTimeout(r, 6));
    }

    if (decodedSinceNotify > 0) {
      notifyFilmstripListeners(assetId);
    }
  } finally {
    worker.running = false;
    if (worker.queue.length > 0) {
      void runDynamicWorker(assetId, worker);
    } else {
      scheduleProbeIdleRelease(assetId, worker);
    }
  }
}

/**
 * Quantizes a video timestamp based on the current timeline zoom & tile width
 * so zooming in requests finer-grained intermediate frames while minor scrolls reuse cache.
 */
export function quantizeFilmstripTime(
  sourceTime: number,
  pxPerSec: number,
  tileWidthPx: number
): number {
  const secPerTile = tileWidthPx / Math.max(12, pxPerSec);
  const bucketSec = secPerTile >= 4 ? 0.5 : secPerTile >= 1.2 ? 0.2 : 0.08;
  return Math.max(0.01, Number((Math.round(sourceTime / bucketSec) * bucketSec).toFixed(3)));
}

/**
 * Looks up the closest cached frame across both the zoom-dynamic cache and the
 * initial base filmstrip. Returns `isExact: false` when the closest frame is
 * further than `maxDeltaSec` away so the timeline can request an on-demand decode.
 */
export function getDynamicFilmstripUrl(
  assetId: string,
  sourceTime: number,
  baseFilmstrip: FilmstripFrame[] | undefined,
  fallbackUrl: string | undefined,
  maxDeltaSec: number
): { url: string | undefined; isExact: boolean } {
  let bestUrl: string | undefined = fallbackUrl;
  let bestDelta = Number.POSITIVE_INFINITY;

  const dynMap = dynamicCache.get(assetId);
  if (dynMap && dynMap.size > 0) {
    const targetMs = toMsKey(sourceTime);
    const exact = dynMap.get(targetMs);
    if (exact) {
      return { url: exact, isExact: true };
    }
    for (const [kMs, url] of dynMap.entries()) {
      const delta = Math.abs(kMs / 1000 - sourceTime);
      if (delta < bestDelta) {
        bestDelta = delta;
        bestUrl = url;
        if (bestDelta <= 0.04) break;
      }
    }
  }

  if (baseFilmstrip && baseFilmstrip.length > 0) {
    let lo = 0;
    let hi = baseFilmstrip.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (baseFilmstrip[mid].time < sourceTime) lo = mid + 1;
      else hi = mid;
    }
    const candidates = lo > 0 ? [baseFilmstrip[lo - 1], baseFilmstrip[lo]] : [baseFilmstrip[lo]];
    for (const cand of candidates) {
      const delta = Math.abs(cand.time - sourceTime);
      if (delta < bestDelta) {
        bestDelta = delta;
        bestUrl = cand.url;
      }
    }
  }

  return {
    url: bestUrl,
    isExact: bestDelta <= maxDeltaSec,
  };
}

/**
 * Queues exact video timestamps for on-demand decoding for currently visible
 * timeline tiles at the active zoom level. Replaces any stale pending queue.
 */
export function requestDynamicFilmstripTimes(
  assetId: string,
  url: string,
  duration: number,
  targetTimes: number[],
  aspectRatio = 16 / 9
) {
  if (!assetId || !url || !Number.isFinite(duration) || duration <= 0 || targetTimes.length === 0) {
    return;
  }

  const cache = dynamicCache.get(assetId);
  const deduped: number[] = [];
  const seen = new Set<number>();

  for (const t of targetTimes) {
    const clamped = Math.min(Math.max(0.01, duration - 0.05), Math.max(0.01, t));
    const key = toMsKey(clamped);
    if (seen.has(key) || cache?.has(key)) continue;
    seen.add(key);
    deduped.push(clamped);
  }

  if (deduped.length === 0) return;

  let worker = assetWorkers.get(assetId);
  if (!worker || worker.url !== url) {
    if (worker) disposeWorkerProbe(worker);
    worker = {
      url,
      duration,
      aspectRatio,
      queue: [],
      running: false,
      generation: 0,
      probe: null,
      probeReady: false,
      canvas: null,
      ctx: null,
      idleTimer: null,
    };
    assetWorkers.set(assetId, worker);
  }

  worker.duration = duration;
  worker.aspectRatio = aspectRatio;
  worker.generation += 1;
  worker.queue = deduped.slice(0, 48);

  if (!worker.running) {
    void runDynamicWorker(assetId, worker);
  }
}

/**
 * Releases cached dynamic frames and pooled video decoder for a deleted asset.
 */
export function clearDynamicFilmstripCache(assetId: string) {
  dynamicCache.delete(assetId);
  const worker = assetWorkers.get(assetId);
  if (worker) {
    worker.queue = [];
    disposeWorkerProbe(worker);
    assetWorkers.delete(assetId);
  }
}

/**
 * Extracts evenly spaced base thumbnail frames across a video's full duration using
 * an isolated off-screen <video> element so main playback is never interrupted.
 */
export async function extractVideoFilmstrip({
  url,
  duration,
  onBatch,
  signal,
}: ExtractFilmstripOptions): Promise<FilmstripFrame[]> {
  if (!url || !Number.isFinite(duration) || duration <= 0) return [];

  const targetCount = Math.max(
    10,
    Math.min(36, Math.round(duration <= 20 ? 12 : duration <= 120 ? 24 : 36))
  );

  const probe = document.createElement('video');
  probe.src = url;
  probe.muted = true;
  probe.playsInline = true;
  probe.preload = 'auto';
  probe.crossOrigin = 'anonymous';

  const cleanup = () => {
    try {
      probe.pause();
      probe.removeAttribute('src');
      probe.load();
    } catch {
      // ignore cleanup errors
    }
  };

  try {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      const timer = window.setTimeout(resolve, 2500);
      probe.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      probe.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Video load failed'));
      };
    });

    const vw = probe.videoWidth || 160;
    const vh = probe.videoHeight || 90;
    const thumbH = 72;
    const thumbW = Math.max(64, Math.min(160, Math.round((vw / Math.max(1, vh)) * thumbH)));

    const canvas = document.createElement('canvas');
    canvas.width = thumbW;
    canvas.height = thumbH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const frames: FilmstripFrame[] = [];
    const safeMaxTime = Math.max(0.05, duration - 0.08);

    for (let i = 0; i < targetCount; i++) {
      if (signal?.aborted) break;
      const ratio = targetCount === 1 ? 0 : i / (targetCount - 1);
      const t = Number(Math.min(safeMaxTime, Math.max(0.02, ratio * safeMaxTime)).toFixed(3));

      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          probe.onseeked = null;
          resolve();
        };
        const timer = window.setTimeout(finish, 450);
        probe.onseeked = () => {
          window.clearTimeout(timer);
          finish();
        };
        try {
          probe.currentTime = t;
        } catch {
          window.clearTimeout(timer);
          finish();
        }
      });

      if (signal?.aborted) break;

      try {
        ctx.drawImage(probe, 0, 0, thumbW, thumbH);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.62);
        if (dataUrl && dataUrl.length > 100) {
          frames.push({ time: t, url: dataUrl });
        }
      } catch {
        // Ignore single frame draw failure
      }

      if (onBatch && (frames.length === 4 || frames.length % 6 === 0)) {
        onBatch([...frames]);
      }

      await new Promise((r) => window.setTimeout(r, 8));
    }

    if (onBatch && frames.length > 0) {
      onBatch([...frames]);
    }
    return frames;
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

/**
 * Fast binary search returning the frame URL closest to `sourceTime`.
 */
export function findNearestFilmstripUrl(
  filmstrip: FilmstripFrame[] | undefined,
  sourceTime: number,
  fallbackUrl?: string
): string | undefined {
  if (!filmstrip || filmstrip.length === 0) return fallbackUrl;
  if (filmstrip.length === 1) return filmstrip[0].url;

  let lo = 0;
  let hi = filmstrip.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (filmstrip[mid].time < sourceTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const idx = lo;
  if (idx === 0) return filmstrip[0].url;
  const prev = filmstrip[idx - 1];
  const curr = filmstrip[idx];
  return Math.abs(sourceTime - prev.time) <= Math.abs(curr.time - sourceTime)
    ? prev.url
    : curr.url;
}
