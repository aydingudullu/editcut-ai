import type { Language, ViralClipCandidate } from '../types/studio';

export const MOBILECLIP_S2_MODEL_ID = 'Xenova/mobileclip_s2';

export interface MobileClipQueryScore {
  label: string;
  cosine: number;
  probability: number;
}

export interface MobileClipTestResult {
  modelId: string;
  device: 'webgpu' | 'wasm';
  dtype: string;
  loadMs: number;
  inferenceMs: number;
  embeddingDim: number;
  results: MobileClipQueryScore[];
}

export interface VisualViralConcept {
  prompt: string;
  labelTr: string;
  labelEn: string;
}

export interface VisualViralAdjustment {
  boost: number;
  visualHookScore: number;
  topTag: string;
  margin: number;
}

export interface IndexedVisualFrame {
  timeSec: number;
  embedding: number[];
}

export interface VisualFrameSearchHit {
  timeSec: number;
  score: number;
}

export const VISUAL_VIRAL_POSITIVE_CONCEPTS: VisualViralConcept[] = [
  {
    prompt: 'goal celebration players celebrating',
    labelTr: 'Gol / Sevinç',
    labelEn: 'Goal / Celebration',
  },
  {
    prompt: 'dynamic sports action close-up',
    labelTr: 'Yüksek Aksiyon',
    labelEn: 'High Action',
  },
  {
    prompt: 'emotional facial expression close-up',
    labelTr: 'Güçlü Duygu',
    labelEn: 'Strong Emotion',
  },
  {
    prompt: 'crowd cheering stadium energy',
    labelTr: 'Tribün Coşkusu',
    labelEn: 'Crowd Energy',
  },
  {
    prompt: 'dramatic goalkeeper save or tackle',
    labelTr: 'Kritik An',
    labelEn: 'Clutch Moment',
  },
  {
    prompt: 'expressive speaker looking at camera',
    labelTr: 'Etkileyici Sunum',
    labelEn: 'Engaging Hook',
  },
];

export const VISUAL_VIRAL_NEGATIVE_CONCEPTS: string[] = [
  'empty static wide shot',
  'black screen or transition card',
  'blurry low quality frame',
  'loading logo or static text slide',
];

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const av = Number(a[i]);
    const bv = Number(b[i]);
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export function softmaxScores(scores: number[], logitScale = 30): number[] {
  if (scores.length === 0) return [];
  const scaled = scores.map((s) => s * logitScale);
  const maxVal = Math.max(...scaled);
  const exps = scaled.map((s) => Math.exp(s - maxVal));
  const sum = exps.reduce((acc, v) => acc + v, 0) || 1;
  return exps.map((e) => e / sum);
}

/**
 * Pure ranking helper: computes cosine similarity and relative softmax probability
 * between a single image embedding and candidate text embeddings.
 */
export function rankQueriesBySimilarity(
  imageEmbed: ArrayLike<number>,
  labels: string[],
  textEmbeds: ArrayLike<number>[]
): MobileClipQueryScore[] {
  const cosines = labels.map((_, idx) =>
    textEmbeds[idx] ? cosineSimilarity(imageEmbed, textEmbeds[idx]) : 0
  );
  const probs = softmaxScores(cosines, 30);
  return labels
    .map((label, idx) => ({
      label,
      cosine: Number(cosines[idx].toFixed(4)),
      probability: Number((probs[idx] * 100).toFixed(1)),
    }))
    .sort((a, b) => b.cosine - a.cosine);
}

/**
 * Pure scoring helper: converts positive vs negative CLIP concept similarities
 * into a bounded viral score adjustment (-6..+12) and normalized 0..100 hook score.
 */
export function computeVisualViralAdjustment(
  imageEmbed: ArrayLike<number>,
  positiveLabels: string[],
  positiveEmbeds: ArrayLike<number>[],
  negativeEmbeds: ArrayLike<number>[]
): VisualViralAdjustment {
  if (imageEmbed.length === 0 || positiveEmbeds.length === 0) {
    return { boost: 0, visualHookScore: 50, topTag: '', margin: 0 };
  }

  let bestPos = -Infinity;
  let bestIdx = 0;
  for (let i = 0; i < positiveEmbeds.length; i++) {
    const c = cosineSimilarity(imageEmbed, positiveEmbeds[i]);
    if (c > bestPos) {
      bestPos = c;
      bestIdx = i;
    }
  }

  let avgNeg = 0;
  if (negativeEmbeds.length > 0) {
    let negSum = 0;
    for (let i = 0; i < negativeEmbeds.length; i++) {
      negSum += cosineSimilarity(imageEmbed, negativeEmbeds[i]);
    }
    avgNeg = negSum / negativeEmbeds.length;
  }

  const margin = bestPos - avgNeg;
  const boost = Math.max(-6, Math.min(12, Math.round(margin * 80)));
  const visualHookScore = Math.max(0, Math.min(100, Math.round(50 + margin * 280)));

  return {
    boost,
    visualHookScore,
    topTag: positiveLabels[bestIdx] ?? '',
    margin: Number(margin.toFixed(4)),
  };
}

type LoadedMobileClipBundle = {
  tokenizer: (
    texts: string[],
    opts?: Record<string, unknown>
  ) => Record<string, unknown>;
  textModel: ((inputs: Record<string, unknown>) => Promise<{
    text_embeds: { normalize?: () => { tolist: () => number[][] }; tolist: () => number[][] };
  }>) & { dispose?: () => Promise<void> | void };
  processor: (image: unknown) => Promise<Record<string, unknown>>;
  visionModel: ((inputs: Record<string, unknown>) => Promise<{
    image_embeds: { normalize?: () => { tolist: () => number[][] }; tolist: () => number[][] };
  }>) & { dispose?: () => Promise<void> | void };
  RawImage: { read: (input: string) => Promise<unknown> };
  device: 'webgpu' | 'wasm';
  dtype: string;
};

let cachedBundlePromise: Promise<LoadedMobileClipBundle> | null = null;
let cachedConceptEmbedsPromise: Promise<{
  positiveEmbeds: number[][];
  negativeEmbeds: number[][];
}> | null = null;
let cachedMatchGoalEmbedsPromise: Promise<{
  positiveEmbeds: number[][];
  negativeEmbeds: number[][];
  onPitchEmbeds: number[][];
  offPitchEmbeds: number[][];
}> | null = null;
let lastLoadMs = 0;

function extractEmbedRows(tensorLike: {
  normalize?: () => { tolist: () => number[][] };
  tolist: () => number[][];
}): number[][] {
  const normalized = typeof tensorLike.normalize === 'function' ? tensorLike.normalize() : tensorLike;
  const rows = normalized.tolist();
  if (!Array.isArray(rows) || rows.length === 0) return [];
  return Array.isArray(rows[0]) ? rows : [rows as unknown as number[]];
}

async function detectMobileClipBackend(): Promise<{ device: 'webgpu' | 'wasm'; dtype: 'fp16' | 'q8' }> {
  try {
    const nav = navigator as Navigator & {
      gpu?: { requestAdapter?: () => Promise<{ features?: { has?: (f: string) => boolean } } | null> };
    };
    const adapter = await nav.gpu?.requestAdapter?.();
    if (adapter) {
      const hasF16 = Boolean(adapter.features?.has?.('shader-f16'));
      return { device: 'webgpu', dtype: hasF16 ? 'fp16' : 'q8' };
    }
  } catch {
    // Fallback to WASM
  }
  return { device: 'wasm', dtype: 'q8' };
}

async function loadMobileClipBundle(
  onProgress?: (pct: number, statusText: string) => void
): Promise<LoadedMobileClipBundle> {
  if (!cachedBundlePromise) {
    const t0 = performance.now();
    cachedBundlePromise = (async () => {
      const t = await import('@huggingface/transformers');
      t.env.allowLocalModels = false;
      t.env.useBrowserCache = true;

      const progress_callback = (info: { status?: string; progress?: number; file?: string }) => {
        if (typeof info.progress === 'number') {
          onProgress?.(
            Math.max(5, Math.min(98, Math.round(info.progress))),
            info.file ? `${info.file} (${Math.round(info.progress)}%)` : `${Math.round(info.progress)}%`
          );
        } else if (info.status) {
          onProgress?.(10, info.status);
        }
      };

      const preferred = await detectMobileClipBackend();

      const build = async (device: 'webgpu' | 'wasm', dtype: 'fp16' | 'q8') => {
        const [tokenizer, textModel, processor, visionModel] = await Promise.all([
          t.AutoTokenizer.from_pretrained(MOBILECLIP_S2_MODEL_ID, { progress_callback }),
          t.CLIPTextModelWithProjection.from_pretrained(MOBILECLIP_S2_MODEL_ID, {
            device,
            dtype,
            progress_callback,
          } as Record<string, unknown>),
          t.AutoProcessor.from_pretrained(MOBILECLIP_S2_MODEL_ID, { progress_callback }),
          t.CLIPVisionModelWithProjection.from_pretrained(MOBILECLIP_S2_MODEL_ID, {
            device,
            dtype,
            progress_callback,
          } as Record<string, unknown>),
        ]);
        return {
          tokenizer: tokenizer as unknown as LoadedMobileClipBundle['tokenizer'],
          textModel: textModel as unknown as LoadedMobileClipBundle['textModel'],
          processor: processor as unknown as LoadedMobileClipBundle['processor'],
          visionModel: visionModel as unknown as LoadedMobileClipBundle['visionModel'],
          RawImage: t.RawImage as unknown as LoadedMobileClipBundle['RawImage'],
          device,
          dtype,
        };
      };

      let bundle: LoadedMobileClipBundle;
      try {
        bundle = await build(preferred.device, preferred.dtype);
      } catch (err) {
        console.warn('[mobileclip] preferred backend failed, falling back to wasm q8:', err);
        onProgress?.(15, 'WebGPU başarısız oldu, WASM (q8) deneniyor...');
        bundle = await build('wasm', 'q8');
      }

      lastLoadMs = Math.round(performance.now() - t0);
      return bundle;
    })().catch((err) => {
      cachedBundlePromise = null;
      cachedConceptEmbedsPromise = null;
      throw err;
    });
  }
  return cachedBundlePromise;
}

export async function embedTextsWithMobileClip(
  texts: string[],
  onProgress?: (pct: number, statusText: string) => void
): Promise<number[][]> {
  const clean = texts.map((q) => q.trim()).filter(Boolean);
  if (clean.length === 0) return [];
  const bundle = await loadMobileClipBundle(onProgress);
  const textInputs = bundle.tokenizer(clean, { padding: 'max_length', truncation: true });
  const textOut = await bundle.textModel(textInputs);
  return extractEmbedRows(textOut.text_embeds);
}

export async function embedImageDataUrlWithMobileClip(
  imageDataUrl: string,
  onProgress?: (pct: number, statusText: string) => void
): Promise<number[]> {
  const bundle = await loadMobileClipBundle(onProgress);
  const image = await bundle.RawImage.read(imageDataUrl);
  const imageInputs = await bundle.processor(image);
  const visionOut = await bundle.visionModel(imageInputs);
  const rows = extractEmbedRows(visionOut.image_embeds);
  return rows[0] ?? [];
}

async function getViralConceptEmbeddings(
  onProgress?: (pct: number, statusText: string) => void
): Promise<{ positiveEmbeds: number[][]; negativeEmbeds: number[][] }> {
  if (!cachedConceptEmbedsPromise) {
    const posPrompts = VISUAL_VIRAL_POSITIVE_CONCEPTS.map((c) => c.prompt);
    cachedConceptEmbedsPromise = embedTextsWithMobileClip(
      [...posPrompts, ...VISUAL_VIRAL_NEGATIVE_CONCEPTS],
      onProgress
    )
      .then((all) => ({
        positiveEmbeds: all.slice(0, posPrompts.length),
        negativeEmbeds: all.slice(posPrompts.length),
      }))
      .catch((err) => {
        cachedConceptEmbedsPromise = null;
        throw err;
      });
  }
  return cachedConceptEmbedsPromise;
}

export async function scoreImageAgainstQueriesWithMobileClip(params: {
  imageDataUrl: string;
  queries: string[];
  onProgress?: (pct: number, statusText: string) => void;
}): Promise<MobileClipTestResult> {
  const cleanQueries = params.queries.map((q) => q.trim()).filter(Boolean);
  if (cleanQueries.length === 0) {
    throw new Error('At least one text query is required.');
  }
  const bundle = await loadMobileClipBundle(params.onProgress);
  const t0 = performance.now();

  const textEmbeds = await embedTextsWithMobileClip(cleanQueries);
  const imageVec = await embedImageDataUrlWithMobileClip(params.imageDataUrl);

  const results = rankQueriesBySimilarity(imageVec, cleanQueries, textEmbeds);
  return {
    modelId: MOBILECLIP_S2_MODEL_ID,
    device: bundle.device,
    dtype: bundle.dtype,
    loadMs: lastLoadMs,
    inferenceMs: Math.round(performance.now() - t0),
    embeddingDim: imageVec.length,
    results,
  };
}

function isCrossOriginUrl(videoUrl: string): boolean {
  if (!videoUrl || videoUrl.startsWith('blob:') || videoUrl.startsWith('data:')) return false;
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  try {
    const parsed = new URL(videoUrl, window.location.href);
    return parsed.origin !== window.location.origin;
  } catch {
    return false;
  }
}

function describeVideoError(video: HTMLVideoElement, fallback: string): string {
  const code = video.error?.code;
  const msg = video.error?.message;
  if (msg) return `${fallback} (${msg})`;
  if (code === 1) return `${fallback} (MEDIA_ERR_ABORTED)`;
  if (code === 2) return `${fallback} (MEDIA_ERR_NETWORK)`;
  if (code === 3) return `${fallback} (MEDIA_ERR_DECODE)`;
  if (code === 4) return `${fallback} (MEDIA_ERR_SRC_NOT_SUPPORTED)`;
  return fallback;
}

function seekVideoElement(video: HTMLVideoElement, timeSec: number, timeoutMs = 12000): Promise<void> {
  return new Promise((resolve, reject) => {
    const target = Math.max(0, Math.min(Math.max(0, (video.duration || 0) - 0.05), timeSec));
    if (Math.abs(video.currentTime - target) < 0.05 && video.readyState >= 2) {
      resolve();
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Video frame seek timed out at ${target.toFixed(1)}s.`));
    }, timeoutMs);
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    const onSeeked = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => window.setTimeout(resolve, 20));
      } else {
        window.setTimeout(resolve, 25);
      }
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(describeVideoError(video, 'Video frame seek failed')));
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    try {
      video.currentTime = target;
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    }
  });
}

async function openOffscreenVideo(videoUrl: string, timeoutMs = 20000): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  if (isCrossOriginUrl(videoUrl)) {
    video.crossOrigin = 'anonymous';
  }
  video.src = videoUrl;
  const scheme = videoUrl.split(':')[0] || 'unknown';

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      const diag = `scheme=${scheme}, readyState=${video.readyState}, size=${video.videoWidth}x${video.videoHeight}, dur=${video.duration}`;
      cleanup();
      disposeOffscreenVideo(video);
      reject(new Error(`Video load timed out after ${Math.round(timeoutMs / 1000)}s (${diag}).`));
    }, timeoutMs);
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onReady);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('error', onErr);
    };
    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onErr = () => {
      if (settled) return;
      settled = true;
      cleanup();
      disposeOffscreenVideo(video);
      reject(new Error(describeVideoError(video, 'Video could not be loaded for visual analysis')));
    };
    video.addEventListener('loadedmetadata', onReady, { once: true });
    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('canplay', onReady, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.load();
  });
  return video;
}

function captureCanvasDataUrl(video: HTMLVideoElement, maxWidth: number): string | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const w = Math.max(64, Math.round(video.videoWidth * scale));
  const h = Math.max(64, Math.round(video.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.8);
}

function disposeOffscreenVideo(video: HTMLVideoElement | null): void {
  if (!video) return;
  try {
    video.pause();
    video.removeAttribute('src');
    video.load();
  } catch {
    // ignore cleanup errors
  }
}

export async function extractVideoFrameDataUrl(
  videoUrl: string,
  timeSec: number,
  maxWidth = 384
): Promise<string | null> {
  if (!videoUrl || typeof document === 'undefined') return null;
  let video: HTMLVideoElement | null = null;
  try {
    video = await openOffscreenVideo(videoUrl);
    await seekVideoElement(video, timeSec);
    return captureCanvasDataUrl(video, maxWidth);
  } catch {
    return null;
  } finally {
    disposeOffscreenVideo(video);
  }
}

export async function extractVideoFramesForVisualIndex(
  videoUrl: string,
  timestampsSec: number[],
  maxWidth = 320,
  signal?: AbortSignal
): Promise<Array<{ timeSec: number; dataUrl: string }>> {
  if (!videoUrl || timestampsSec.length === 0 || typeof document === 'undefined') return [];
  let video: HTMLVideoElement | null = null;
  const out: Array<{ timeSec: number; dataUrl: string }> = [];
  try {
    video = await openOffscreenVideo(videoUrl);
    for (const ts of timestampsSec) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      try {
        await seekVideoElement(video, ts);
        const dataUrl = captureCanvasDataUrl(video, maxWidth);
        if (dataUrl) out.push({ timeSec: ts, dataUrl });
      } catch {
        // Skip unreadable individual frame
      }
    }
    return out;
  } finally {
    disposeOffscreenVideo(video);
  }
}

export async function searchVisualFramesWithMobileClip(
  frames: IndexedVisualFrame[],
  query: string,
  opts?: { topK?: number; minCosine?: number }
): Promise<VisualFrameSearchHit[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery || frames.length === 0) return [];
  const [queryVec] = await embedTextsWithMobileClip([cleanQuery]);
  if (!queryVec || queryVec.length === 0) return [];

  const minCosine = opts?.minCosine ?? 0.14;
  const topK = opts?.topK ?? 12;

  return frames
    .map((f) => ({
      timeSec: f.timeSec,
      score: Number(cosineSimilarity(queryVec, f.embedding).toFixed(4)),
    }))
    .filter((h) => h.score >= minCosine)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * Enriches viral clip candidates with MobileCLIP-S2 visual hook scoring.
 * Gracefully falls back to the original candidates if video frames, WebGPU/WASM,
 * or the model download fail — never breaking viral detection, AI Kurgu, or MCP.
 */
export async function enrichViralCandidatesWithVisualScore(params: {
  candidates: ViralClipCandidate[];
  videoUrl: string;
  lang: Language;
  signal?: AbortSignal;
  maxCandidates?: number;
  onProgress?: (done: number, total: number, stage: string) => void;
}): Promise<ViralClipCandidate[]> {
  const { candidates, videoUrl, lang, signal, maxCandidates = 12, onProgress } = params;
  if (!videoUrl || candidates.length === 0 || typeof document === 'undefined') {
    return candidates;
  }

  const targetList = candidates.slice(0, Math.min(maxCandidates, candidates.length));
  const labels = VISUAL_VIRAL_POSITIVE_CONCEPTS.map((c) => (lang === 'tr' ? c.labelTr : c.labelEn));

  let video: HTMLVideoElement | null = null;
  try {
    onProgress?.(
      0,
      targetList.length,
      lang === 'tr'
        ? 'MobileCLIP-S2 görsel analiz modeli hazırlanıyor...'
        : 'Preparing MobileCLIP-S2 visual analysis model...'
    );
    const [{ positiveEmbeds, negativeEmbeds }, loadedVideo] = await Promise.all([
      getViralConceptEmbeddings((pct) => {
        onProgress?.(
          0,
          targetList.length,
          lang === 'tr'
            ? `MobileCLIP-S2 yükleniyor (${pct}%)...`
            : `Loading MobileCLIP-S2 (${pct}%)...`
        );
      }),
      openOffscreenVideo(videoUrl),
    ]);
    video = loadedVideo;

    const updatedById = new Map<string, ViralClipCandidate>();
    for (let i = 0; i < targetList.length; i++) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      const cand = targetList[i];
      onProgress?.(
        i + 1,
        targetList.length,
        lang === 'tr'
          ? `Görsel kanca analizi (${i + 1}/${targetList.length})...`
          : `Visual hook scoring (${i + 1}/${targetList.length})...`
      );
      try {
        const sampleTime = Math.max(
          cand.startTime,
          Math.min(cand.endTime, cand.startTime + Math.min(cand.durationSec * 0.35, 12))
        );
        await seekVideoElement(video, sampleTime);
        const dataUrl = captureCanvasDataUrl(video, 384);
        if (!dataUrl) continue;

        const imageVec = await embedImageDataUrlWithMobileClip(dataUrl);
        if (imageVec.length === 0) continue;

        const adj = computeVisualViralAdjustment(imageVec, labels, positiveEmbeds, negativeEmbeds);
        const nextScore = Math.max(25, Math.min(99, cand.viralScore + adj.boost));
        const visualNote =
          lang === 'tr'
            ? `Görsel (${adj.topTag}): ${adj.boost >= 0 ? `+${adj.boost}` : adj.boost}.`
            : `Visual (${adj.topTag}): ${adj.boost >= 0 ? `+${adj.boost}` : adj.boost}.`;
        const nextScoredBy = cand.scoredBy.includes('MobileCLIP')
          ? cand.scoredBy
          : `${cand.scoredBy} · MobileCLIP-S2`;

        updatedById.set(cand.id, {
          ...cand,
          viralScore: nextScore,
          visualHookScore: adj.visualHookScore,
          visualHookTag: adj.topTag,
          reason: cand.reason ? `${cand.reason} ${visualNote}` : visualNote,
          scoredBy: nextScoredBy,
        });
      } catch (frameErr) {
        if ((frameErr as { name?: string })?.name === 'AbortError' || signal?.aborted) {
          throw frameErr;
        }
        // Keep original candidate score if an individual frame fails
      }
    }

    if (updatedById.size === 0) return candidates;
    return candidates
      .map((cand) => updatedById.get(cand.id) ?? cand)
      .sort((a, b) => b.viralScore - a.viralScore);
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError' || signal?.aborted) {
      throw err;
    }
    console.warn('[mobileclip] visual viral enrichment skipped:', err);
    return candidates;
  } finally {
    disposeOffscreenVideo(video);
  }
}

export const MATCH_GOAL_POSITIVE_CONCEPTS: VisualViralConcept[] = [
  {
    prompt: 'goal celebration players celebrating',
    labelTr: 'Gol Sevinci',
    labelEn: 'Goal Celebration',
  },
  {
    prompt: 'soccer ball entering goal net',
    labelTr: 'Gol Anı',
    labelEn: 'Ball In Net',
  },
  {
    prompt: 'goalkeeper diving save',
    labelTr: 'Kaleci Kurtarışı',
    labelEn: 'Goalkeeper Save',
  },
  {
    prompt: 'crowd cheering stadium energy',
    labelTr: 'Tribün Coşkusu',
    labelEn: 'Crowd Energy',
  },
];

export const MATCH_GOAL_NEGATIVE_CONCEPTS: string[] = [
  'wide pitch view routine pass',
  'empty static wide shot',
  'replay logo or scoreboard graphic',
  'players walking calmly midfield',
];

/** What a broadcast shows when the match is on, and when it is not. */
export const MATCH_ON_PITCH_PROMPTS: string[] = [
  'football players on a grass pitch',
  'wide view of a football match in a stadium',
  'close-up of a football player during a match',
  'football fans in the stands',
];
export const MATCH_OFF_PITCH_PROMPTS: string[] = [
  'presenters sitting in a television studio',
  'a commercial advertisement for a product',
  'a full screen title graphic with text',
  'a person giving an interview in front of a sponsor board',
];

/** Off the pitch only when most frames look more like a studio or an advert than like a match. */
export function isOffPitch(frames: number[][], onPitch: number[][], offPitch: number[][]): boolean {
  const best = (v: number[], set: number[][]) => Math.max(...set.map((e) => cosineSimilarity(v, e)));
  const off = frames.filter((v) => best(v, offPitch) > best(v, onPitch)).length;
  return frames.length >= 2 && off * 2 > frames.length;
}

export interface MatchMomentVisualScore {
  key: string;
  timeSec: number;
  topTag: string;
  margin: number;
  visualHookScore: number;
  /** Most frames show a studio, an advert or a graphic instead of the match. */
  offPitch: boolean;
}

async function getMatchGoalConceptEmbeddings(): Promise<{
  positiveEmbeds: number[][];
  negativeEmbeds: number[][];
  onPitchEmbeds: number[][];
  offPitchEmbeds: number[][];
}> {
  if (!cachedMatchGoalEmbedsPromise) {
    const posPrompts = MATCH_GOAL_POSITIVE_CONCEPTS.map((c) => c.prompt);
    cachedMatchGoalEmbedsPromise = embedTextsWithMobileClip([
      ...posPrompts,
      ...MATCH_GOAL_NEGATIVE_CONCEPTS,
      ...MATCH_ON_PITCH_PROMPTS,
      ...MATCH_OFF_PITCH_PROMPTS,
    ])
      .then((all) => {
        const take = (n: number) => all.splice(0, n);
        return {
          positiveEmbeds: take(posPrompts.length),
          negativeEmbeds: take(MATCH_GOAL_NEGATIVE_CONCEPTS.length),
          onPitchEmbeds: take(MATCH_ON_PITCH_PROMPTS.length),
          offPitchEmbeds: take(MATCH_OFF_PITCH_PROMPTS.length),
        };
      })
      .catch((err) => {
        cachedMatchGoalEmbedsPromise = null;
        throw err;
      });
  }
  return cachedMatchGoalEmbedsPromise;
}

/**
 * Scores candidate football match moments (goals, saves, or uncaptured audio spikes)
 * using the shared cached MobileCLIP-S2 vision/text encoder. Gracefully returns [] on failure.
 */
export async function scoreMatchMomentFramesWithMobileClip(params: {
  videoUrl: string;
  sourceVideo?: HTMLVideoElement | null;
  moments: Array<{ key: string; timesSec: number[] }>;
  lang: Language;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  onError?: (message: string) => void;
}): Promise<MatchMomentVisualScore[]> {
  const { videoUrl, sourceVideo, moments, lang, signal, onProgress, onError } = params;
  if (!videoUrl || moments.length === 0 || typeof document === 'undefined') return [];

  const labels = MATCH_GOAL_POSITIVE_CONCEPTS.map((c) => (lang === 'tr' ? c.labelTr : c.labelEn));
  const borrowed =
    sourceVideo &&
    sourceVideo.readyState >= 1 &&
    sourceVideo.videoWidth > 0 &&
    Number.isFinite(sourceVideo.duration) &&
    sourceVideo.duration > 0
      ? sourceVideo
      : null;
  const prevTime = borrowed ? borrowed.currentTime : 0;
  const prevMuted = borrowed ? borrowed.muted : true;
  let video: HTMLVideoElement | null = null;
  let lastFrameErr: string | undefined;
  const out: MatchMomentVisualScore[] = [];
  try {
    const { positiveEmbeds, negativeEmbeds, onPitchEmbeds, offPitchEmbeds } =
      await getMatchGoalConceptEmbeddings();
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (borrowed) {
      if (!borrowed.paused) borrowed.pause();
      borrowed.muted = true;
      video = borrowed;
    } else {
      video = await openOffscreenVideo(videoUrl);
    }

    for (let i = 0; i < moments.length; i++) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      const m = moments[i];
      onProgress?.(i + 1, moments.length);
      try {
        const vecs: number[][] = [];
        for (const t of m.timesSec) {
          await seekVideoElement(video, t);
          const dataUrl = captureCanvasDataUrl(video, 384);
          const vec = dataUrl ? await embedImageDataUrlWithMobileClip(dataUrl) : [];
          if (vec.length > 0) vecs.push(vec);
        }
        if (vecs.length === 0) continue;
        const best = vecs
          .map((v) => computeVisualViralAdjustment(v, labels, positiveEmbeds, negativeEmbeds))
          .reduce((x, y) => (y.margin > x.margin ? y : x));
        out.push({
          key: m.key,
          timeSec: m.timesSec[0],
          topTag: best.topTag,
          margin: best.margin,
          visualHookScore: best.visualHookScore,
          offPitch: isOffPitch(vecs, onPitchEmbeds, offPitchEmbeds),
        });
      } catch (frameErr) {
        if ((frameErr as { name?: string })?.name === 'AbortError' || signal?.aborted) {
          throw frameErr;
        }
        lastFrameErr = frameErr instanceof Error ? frameErr.message : String(frameErr);
      }
    }
    if (out.length === 0 && lastFrameErr) {
      onError?.(lastFrameErr);
    }
    return out;
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError' || signal?.aborted) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[mobileclip] match moment scoring skipped:', err);
    onError?.(msg);
    return [];
  } finally {
    if (borrowed) {
      try {
        borrowed.muted = prevMuted;
        if (Number.isFinite(prevTime)) borrowed.currentTime = prevTime;
      } catch {
        // ignore restore errors
      }
    } else {
      disposeOffscreenVideo(video);
    }
  }
}

export async function disposeMobileClipModels(): Promise<void> {
  if (!cachedBundlePromise) return;
  try {
    const bundle = await cachedBundlePromise;
    await bundle.textModel.dispose?.();
    await bundle.visionModel.dispose?.();
  } catch {
    // ignore cleanup errors
  } finally {
    cachedBundlePromise = null;
    cachedConceptEmbedsPromise = null;
    cachedMatchGoalEmbedsPromise = null;
    lastLoadMs = 0;
  }
}
