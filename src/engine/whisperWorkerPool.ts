import {
  getWhisperTierLabel,
  pickBestMeasuredBatchSize,
  type WhisperExecutionPlan,
  type WhisperHardwareProfile,
  type WhisperTelemetry,
} from './whisperHardware';
import type { WhisperWorkerInMsg, WhisperWorkerOutMsg } from './whisperWorker';

export interface WhisperSegmentJob {
  segIdx: number;
  startSec: number;
  endSec: number;
  pcm: Float32Array;
}

export interface WhisperSegmentOutput {
  segIdx: number;
  text?: string;
  chunks?: Array<{ text: string; timestamp?: [number | null, number | null] }>;
  timestampMode: 'word' | 'chunk' | 'none';
}

/**
 * Longest-Processing-Time-First (LPT) ordering so parallel workers start with the heaviest
 * segments first and finish tightly together instead of waiting on one long tail chunk.
 */
export function orderSegmentsForWorkStealing(
  segments: Array<{ segIdx: number; startSec: number; endSec: number }>
): number[] {
  return [...segments]
    .sort((a, b) => b.endSec - b.startSec - (a.endSec - a.startSec) || a.segIdx - b.segIdx)
    .map((s) => s.segIdx);
}

/**
 * Groups similar-duration segments into batches so WebGPU matrix passes waste minimal
 * zero-padding compute (especially effective on high-VRAM workstation GPUs like RTX A4000).
 */
export function buildDurationBucketedBatches(
  segments: Array<{ segIdx: number; startSec: number; endSec: number }>,
  batchSize: number
): number[][] {
  const safeSize = Math.max(1, Math.floor(batchSize));
  const ordered = orderSegmentsForWorkStealing(segments);
  const batches: number[][] = [];
  for (let i = 0; i < ordered.length; i += safeSize) {
    batches.push(ordered.slice(i, i + safeSize));
  }
  return batches;
}

interface WorkerSlot {
  worker: Worker;
  pending: Map<
    number,
    {
      resolve: (msg: WhisperWorkerOutMsg) => void;
      reject: (err: Error) => void;
      onProgress?: (pct: number, statusText: string) => void;
    }
  >;
  busy: boolean;
  dead: boolean;
}

// Keep the primary worker warm for 60s between consecutive jobs so WebGPU shaders
// & ONNX sessions don't recompile on back-to-back clips.
const WARM_WORKER_TTL_MS = 60_000;

interface WarmWorkerEntry {
  cacheKey: string;
  slot: WorkerSlot;
  actualDevice: 'webgpu' | 'wasm';
  dtypeLabel: string;
  fallbackUsed: boolean;
  wasmThreads: number;
  timer: ReturnType<typeof setTimeout>;
}

let warmWorker: WarmWorkerEntry | null = null;

function createWorkerSlot(): WorkerSlot {
  const worker = new Worker(new URL('./whisperWorker.ts', import.meta.url), {
    type: 'module',
  });
  const pending = new Map<
    number,
    {
      resolve: (msg: WhisperWorkerOutMsg) => void;
      reject: (err: Error) => void;
      onProgress?: (pct: number, statusText: string) => void;
    }
  >();

  const slot: WorkerSlot = { worker, pending, busy: false, dead: false };

  worker.onmessage = (ev: MessageEvent<WhisperWorkerOutMsg>) => {
    const data = ev.data;
    const entry = pending.get(data.id);
    if (!entry) return;
    if (data.type === 'progress') {
      entry.onProgress?.(data.progress, data.statusText);
      return;
    }
    pending.delete(data.id);
    if (data.type === 'error') {
      entry.reject(new Error(data.message));
    } else {
      entry.resolve(data);
    }
  };

  worker.onerror = (ev: ErrorEvent) => {
    slot.dead = true;
    const err = new Error(ev.message || 'Whisper worker crashed.');
    for (const entry of pending.values()) {
      entry.reject(err);
    }
    pending.clear();
  };

  return slot;
}

function terminateSlot(slot: WorkerSlot): void {
  slot.dead = true;
  slot.busy = false;
  for (const entry of slot.pending.values()) {
    entry.reject(new Error('Whisper worker terminated.'));
  }
  slot.pending.clear();
  try {
    slot.worker.postMessage({ type: 'dispose' } satisfies WhisperWorkerInMsg);
  } catch {
    // ignore
  }
  try {
    slot.worker.terminate();
  } catch {
    // ignore
  }
}

/** Immediately releases any idle warm Whisper worker (e.g. on cache clear or model delete). */
export function disposeWarmWhisperWorker(): void {
  if (!warmWorker) return;
  clearTimeout(warmWorker.timer);
  const slot = warmWorker.slot;
  warmWorker = null;
  terminateSlot(slot);
}

function claimWarmWorker(cacheKey: string): Omit<WarmWorkerEntry, 'timer'> | null {
  if (!warmWorker) return null;
  if (warmWorker.cacheKey === cacheKey && !warmWorker.slot.dead) {
    clearTimeout(warmWorker.timer);
    const claimed = warmWorker;
    warmWorker = null;
    return claimed;
  }
  // Different model/device requested: release old warm worker so VRAM/RAM stays bounded.
  disposeWarmWhisperWorker();
  return null;
}

function parkWarmWorker(entry: Omit<WarmWorkerEntry, 'timer'>): void {
  disposeWarmWhisperWorker();
  if (entry.slot.dead) return;
  const timer = setTimeout(() => {
    disposeWarmWhisperWorker();
  }, WARM_WORKER_TTL_MS);
  warmWorker = { ...entry, timer };
}

export async function runWhisperWorkerPool(params: {
  modelId: string;
  hfModelId: string;
  isLargeTier: boolean;
  isTinyQuant: boolean;
  hardware: WhisperHardwareProfile;
  plan: WhisperExecutionPlan;
  allowFallbackToWasm: boolean;
  segments: WhisperSegmentJob[];
  /** Previously checkpointed results (e.g. resumed after reload). */
  preCompletedResults?: WhisperSegmentOutput[];
  languageSamplesForDetect?: Float32Array[];
  resolveWhisperLanguageName?: (code: string) => string | undefined;
  baseOptions: Record<string, unknown>;
  initialTimestampMode: 'word' | 'chunk' | 'none';
  modelLabel: string;
  uiLang?: 'tr' | 'en';
  signal?: AbortSignal;
  onProgress?: (pct: number, statusText: string) => void;
  onTelemetry?: (telemetry: WhisperTelemetry) => void;
  onLanguageDetected?: (code: string) => void;
  /** Fires whenever new segments complete so callers can checkpoint & stream live words. */
  onSegmentsCompleted?: (allResultsSoFar: WhisperSegmentOutput[], detectedLang: string | null) => void;
}): Promise<{
  results: WhisperSegmentOutput[];
  detectedLanguageCode: string | null;
  actualDevice: 'webgpu' | 'wasm';
  dtypeLabel: string;
  workerCount: number;
  fallbackUsed: boolean;
  aborted: boolean;
  resumedSegments: number;
}> {
  const {
    modelId,
    hfModelId,
    isLargeTier,
    isTinyQuant,
    hardware,
    plan,
    allowFallbackToWasm,
    segments,
    preCompletedResults = [],
    languageSamplesForDetect,
    resolveWhisperLanguageName,
    baseOptions,
    initialTimestampMode,
    modelLabel,
    uiLang = 'tr',
    signal,
    onProgress,
    onTelemetry,
    onLanguageDetected,
    onSegmentsCompleted,
  } = params;

  const totalAudioSec = segments.reduce((sum, s) => sum + Math.max(0.2, s.endSec - s.startSec), 0);
  const runStartMs = performance.now();
  let nextReqId = 1;
  const slots: WorkerSlot[] = [];

  let aborted = Boolean(signal?.aborted);
  const resultsByIdx = new Map<number, WhisperSegmentOutput>();
  const segmentByIdx = new Map<number, WhisperSegmentJob>();
  for (const s of segments) segmentByIdx.set(s.segIdx, s);

  let resumedSegments = 0;
  let resumedAudioSec = 0;
  for (const prev of preCompletedResults) {
    const job = segmentByIdx.get(prev.segIdx);
    if (job) {
      resultsByIdx.set(prev.segIdx, prev);
      resumedSegments += 1;
      resumedAudioSec += Math.max(0.2, job.endSec - job.startSec);
    }
  }

  const buildOrderedResults = (): WhisperSegmentOutput[] => {
    const out: WhisperSegmentOutput[] = [];
    for (const s of segments) {
      const r = resultsByIdx.get(s.segIdx);
      if (r) out.push(r);
    }
    return out;
  };

  if (aborted || resultsByIdx.size >= segments.length) {
    return {
      results: buildOrderedResults(),
      detectedLanguageCode: null,
      actualDevice: plan.preferredDevice,
      dtypeLabel: plan.dtypeLabel,
      workerCount: 0,
      fallbackUsed: false,
      aborted,
      resumedSegments,
    };
  }

  const onAbort = () => {
    aborted = true;
    for (const s of slots) terminateSlot(s);
    slots.length = 0;
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const sendMsg = (
    slot: WorkerSlot,
    msg: WhisperWorkerInMsg,
    transfer: Transferable[] = [],
    onMsgProgress?: (pct: number, statusText: string) => void
  ): Promise<WhisperWorkerOutMsg> => {
    const id = 'id' in msg ? msg.id : nextReqId++;
    return new Promise((resolve, reject) => {
      if (aborted || slot.dead) {
        reject(new Error(aborted ? 'Aborted' : 'Worker is closed'));
        return;
      }
      slot.pending.set(id, { resolve, reject, onProgress: onMsgProgress });
      try {
        slot.worker.postMessage(msg, transfer);
      } catch (err) {
        slot.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };

  const warmKey = `${modelId}:${plan.preferredDevice}:${plan.dtypeLabel}:${plan.wasmThreadsPerWorker}`;
  let actualDevice: 'webgpu' | 'wasm' = plan.preferredDevice;
  let dtypeLabel = plan.dtypeLabel;
  let fallbackUsed = false;
  let effectiveWasmThreads = plan.wasmThreadsPerWorker;
  let detectedLanguageCode: string | null = null;
  let activeBatchSize = plan.preferredDevice === 'webgpu' ? Math.max(1, plan.batchSize) : 1;
  let batchBackoffTriggered = false;
  let batchAutoTuned = false;
  let recoveredErrors = 0;
  let keepPrimaryWarm = false;

  try {
    // Step 1: Reuse warm worker if available, otherwise boot Worker 0 FIRST
    // so weights download once and we detect the real runtime device.
    const claimed = claimWarmWorker(warmKey);
    if (claimed) {
      slots.push(claimed.slot);
      actualDevice = claimed.actualDevice;
      dtypeLabel = claimed.dtypeLabel;
      fallbackUsed = claimed.fallbackUsed;
      effectiveWasmThreads = claimed.wasmThreads;
      onProgress?.(
        53,
        uiLang === 'tr'
          ? `${modelLabel} sıcak bellekten hazır (${actualDevice === 'webgpu' ? 'WebGPU' : 'WASM'})...`
          : `${modelLabel} ready from warm worker (${actualDevice === 'webgpu' ? 'WebGPU' : 'WASM'})...`
      );
    } else {
      const primary = createWorkerSlot();
      slots.push(primary);

      const initMsg: Extract<WhisperWorkerInMsg, { type: 'init' }> = {
        type: 'init',
        id: nextReqId++,
        modelId,
        hfModelId,
        device: plan.preferredDevice,
        allowFallbackToWasm,
        hasShaderF16: hardware.hasShaderF16,
        isLargeTier,
        isTinyQuant,
        wasmThreads: plan.preferredDevice === 'wasm' ? plan.wasmThreadsPerWorker : 1,
        dtype: plan.dtype,
      };

      const primaryReady = (await sendMsg(primary, initMsg, [], (pct, txt) => {
        onProgress?.(Math.min(54, pct), txt);
        onTelemetry?.({
          hardwareTier: plan.hardwareTier,
          hardwareTierLabel: getWhisperTierLabel(plan.hardwareTier, uiLang),
          device: plan.preferredDevice,
          dtypeLabel: plan.dtypeLabel,
          gpuLabel: hardware.gpuLabel,
          cpuCores: hardware.cpuCores,
          deviceMemoryGb: hardware.deviceMemoryGb,
          workerCount: 1,
          activeWorkers: 1,
          batchSize: plan.preferredDevice === 'webgpu' ? plan.batchSize : 1,
          batchBackoff: false,
          batchAutoTuned: false,
          resumedSegments,
          recoveredErrors: 0,
          wasmThreadsPerWorker: plan.wasmThreadsPerWorker,
          crossOriginIsolated: hardware.crossOriginIsolated,
          segmentsDone: resumedSegments,
          segmentsTotal: segments.length,
          audioSecDone: resumedAudioSec,
          audioSecTotal: totalAudioSec,
          speedXrt: 0,
          etaSec: null,
          elapsedSec: (performance.now() - runStartMs) / 1000,
          fallbackUsed: false,
          statusText: txt,
        });
      })) as Extract<WhisperWorkerOutMsg, { type: 'ready' }>;

      actualDevice = primaryReady.actualDevice;
      dtypeLabel = primaryReady.dtypeLabel;
      fallbackUsed = primaryReady.fallbackUsed;
      effectiveWasmThreads = primaryReady.wasmThreads;
    }

    if (aborted) {
      return {
        results: buildOrderedResults(),
        detectedLanguageCode,
        actualDevice,
        dtypeLabel,
        workerCount: slots.length,
        fallbackUsed,
        aborted: true,
        resumedSegments,
      };
    }

    activeBatchSize = actualDevice === 'webgpu' ? Math.max(1, plan.batchSize) : 1;

    const spawnWasmWorkers = async (targetCount: number, replaceAll: boolean) => {
      if (replaceAll) {
        for (const s of slots) terminateSlot(s);
        slots.length = 0;
      }
      const startIndex = slots.length;
      const extraInitPromises: Array<Promise<void>> = [];
      for (let wi = startIndex; wi < targetCount; wi++) {
        if (aborted) break;
        const slot = createWorkerSlot();
        slots.push(slot);
        extraInitPromises.push(
          sendMsg(slot, {
            type: 'init',
            id: nextReqId++,
            modelId,
            hfModelId,
            device: 'wasm',
            allowFallbackToWasm: false,
            hasShaderF16: false,
            isLargeTier,
            isTinyQuant,
            wasmThreads: effectiveWasmThreads,
          })
            .then((resp) => {
              if (resp.type === 'ready' && replaceAll && wi === 0) {
                dtypeLabel = resp.dtypeLabel;
                effectiveWasmThreads = resp.wasmThreads;
              }
            })
            .catch(() => {
              terminateSlot(slot);
              const idx = slots.indexOf(slot);
              if (idx >= 0) slots.splice(idx, 1);
            })
        );
      }
      await Promise.all(extraInitPromises);
    };

    // Step 2: Dynamically scale WASM workers if running on CPU (planned OR init fallback)
    const remainingCount = segments.length - resultsByIdx.size;
    if (actualDevice === 'wasm') {
      const desiredWorkers = Math.max(1, Math.min(plan.maxPoolWorkersIfWasmFallback, remainingCount));
      if (desiredWorkers > slots.length) {
        onProgress?.(
          54,
          uiLang === 'tr'
            ? `${hardware.cpuCores} çekirdek algılandı · ${desiredWorkers} paralel WASM worker başlatılıyor...`
            : `${hardware.cpuCores} cores detected · starting ${desiredWorkers} parallel WASM workers...`
        );
        await spawnWasmWorkers(desiredWorkers, false);
      }
    }

    // Step 3: Optional single-step language detection on Worker 0 before fan-out
    const effectiveBaseOptions = { ...baseOptions };
    if (!aborted && languageSamplesForDetect && languageSamplesForDetect.length > 0 && slots[0]) {
      onProgress?.(
        56,
        uiLang === 'tr' ? 'Videonun konuşma dili tespit ediliyor...' : 'Detecting spoken language...'
      );
      const sampleCopies = languageSamplesForDetect.map((s) => s.slice());
      try {
        const langResp = (await sendMsg(
          slots[0],
          { type: 'detectLanguage', id: nextReqId++, samples: sampleCopies },
          sampleCopies.map((s) => s.buffer)
        )) as Extract<WhisperWorkerOutMsg, { type: 'languageResult' }>;
        if (langResp.code) {
          detectedLanguageCode = langResp.code;
          const whisperLangName = resolveWhisperLanguageName?.(langResp.code);
          if (whisperLangName) {
            effectiveBaseOptions.language = whisperLangName;
          }
          onLanguageDetected?.(langResp.code);
        }
      } catch {
        // Non-fatal; continue with default options if language detection fails.
      }
    }

    // Step 4: Build remaining queue (excluding any checkpoint-resumed segments!)
    const remainingSegments = segments.filter((s) => !resultsByIdx.has(s.segIdx));
    const orderedIds = orderSegmentsForWorkStealing(remainingSegments);

    let sharedTimestampMode: 'word' | 'chunk' | 'none' = initialTimestampMode;
    let segmentsDone = resultsByIdx.size;
    let audioSecDone = resumedAudioSec;
    let sessionAudioSecDone = 0;
    const inferenceStartMs = performance.now();

    const computeTier = () => {
      const tier =
        actualDevice === 'wasm' && plan.preferredDevice === 'webgpu'
          ? hardware.cpuCores >= 8 && (hardware.deviceMemoryGb ?? 8) >= 8
            ? 'high_cpu'
            : 'standard_cpu'
          : plan.hardwareTier;
      return { tier, label: getWhisperTierLabel(tier, uiLang) };
    };

    const emitTelemetry = (statusText: string) => {
      const elapsedInferSec = Math.max(0.05, (performance.now() - inferenceStartMs) / 1000);
      const speedXrt = sessionAudioSecDone > 0 ? sessionAudioSecDone / elapsedInferSec : 0;
      const remainingAudio = Math.max(0, totalAudioSec - audioSecDone);
      const etaSec = speedXrt > 0.05 ? remainingAudio / speedXrt : null;
      const activeWorkers = slots.filter((s) => s.busy && !s.dead).length;
      const { tier, label } = computeTier();

      onTelemetry?.({
        hardwareTier: tier,
        hardwareTierLabel: label,
        device: actualDevice,
        dtypeLabel,
        gpuLabel: actualDevice === 'webgpu' ? hardware.gpuLabel : undefined,
        cpuCores: hardware.cpuCores,
        deviceMemoryGb: hardware.deviceMemoryGb,
        workerCount: Math.max(1, slots.length),
        activeWorkers,
        batchSize: activeBatchSize,
        batchBackoff: batchBackoffTriggered,
        batchAutoTuned,
        resumedSegments,
        recoveredErrors,
        wasmThreadsPerWorker: effectiveWasmThreads,
        crossOriginIsolated: hardware.crossOriginIsolated,
        segmentsDone,
        segmentsTotal: segments.length,
        audioSecDone,
        audioSecTotal: totalAudioSec,
        speedXrt,
        etaSec,
        elapsedSec: (performance.now() - runStartMs) / 1000,
        fallbackUsed,
        statusText,
      });
    };

    const recordCompletedJobs = (completedJobs: WhisperSegmentJob[]) => {
      for (const j of completedJobs) {
        segmentsDone = resultsByIdx.size;
        const dur = Math.max(0.2, j.endSec - j.startSec);
        audioSecDone += dur;
        sessionAudioSecDone += dur;
      }
      const pct = 58 + Math.round((segmentsDone / Math.max(1, segments.length)) * 38);
      const deviceTag =
        actualDevice === 'webgpu'
          ? `WebGPU${activeBatchSize > 1 ? ` b${activeBatchSize}` : ''}`
          : `${Math.max(1, slots.length)}x WASM`;
      const status = `${modelLabel} [${deviceTag}] (${segmentsDone}/${segments.length})`;
      onProgress?.(pct, status);
      emitTelemetry(status);
      onSegmentsCompleted?.(buildOrderedResults(), detectedLanguageCode);
    };

    // Helper: Resilient multi-worker WASM loop with per-worker crash isolation & segment retry
    const runResilientWasmQueue = async (pendingIds: number[]): Promise<void> => {
      const queue = [...pendingIds];
      const retryCount = new Map<number, number>();
      const MAX_SEGMENT_RETRIES = 2;

      const workerLoop = async (slot: WorkerSlot): Promise<void> => {
        while (!aborted && !slot.dead) {
          const segIdx = queue.shift();
          if (segIdx === undefined) break;
          const job = segmentByIdx.get(segIdx);
          if (!job || resultsByIdx.has(segIdx)) continue;

          slot.busy = true;
          emitTelemetry(
            `${modelLabel} · ${slots.length} worker (${segmentsDone}/${segments.length})`
          );

          try {
            const pcmTransfer = job.pcm.slice();
            const resp = (await sendMsg(
              slot,
              {
                type: 'transcribeSegment',
                id: nextReqId++,
                segIdx: job.segIdx,
                pcm: pcmTransfer,
                timestampMode: sharedTimestampMode,
                baseOptions: effectiveBaseOptions,
              },
              [pcmTransfer.buffer]
            )) as Extract<WhisperWorkerOutMsg, { type: 'segmentResult' }>;

            if (resp.timestampMode !== sharedTimestampMode) {
              sharedTimestampMode = resp.timestampMode;
            }
            resultsByIdx.set(job.segIdx, {
              segIdx: resp.segIdx,
              text: resp.text,
              chunks: resp.chunks,
              timestampMode: resp.timestampMode,
            });
            slot.busy = false;
            recordCompletedJobs([job]);
          } catch (err) {
            slot.busy = false;
            if (aborted) break;

            // Isolate single-worker crash: retire dead worker and re-queue segment for healthy siblings.
            recoveredErrors += 1;
            const attempts = (retryCount.get(segIdx) ?? 0) + 1;
            retryCount.set(segIdx, attempts);
            if (attempts <= MAX_SEGMENT_RETRIES) {
              queue.push(segIdx);
            }
            terminateSlot(slot);
            const idx = slots.indexOf(slot);
            if (idx >= 0) slots.splice(idx, 1);

            if (slots.length === 0) {
              throw err;
            }
            emitTelemetry(
              uiLang === 'tr'
                ? `1 WASM worker kurtarıldı · ${slots.length} worker devam ediyor`
                : `Recovered 1 WASM worker · continuing with ${slots.length} workers`
            );
            break;
          }
        }
      };

      emitTelemetry(
        uiLang === 'tr'
          ? `${modelLabel} hazır · ${slots.length} worker çalışıyor...`
          : `${modelLabel} ready · ${slots.length} workers running...`
      );
      await Promise.all([...slots].map((slot) => workerLoop(slot)));
    };

    // Step 5: Execute on WebGPU (1 worker + auto-tuned batching + mid-run WASM recovery) or WASM pool
    if (actualDevice === 'webgpu' && slots[0]) {
      const gpuSlot = slots[0];
      let cursor = 0;

      // Empirical micro-benchmark state when starting at batchSize >= 4 on powerful GPUs (e.g. RTX A4000)
      const shouldAutoTune = activeBatchSize >= 4 && orderedIds.length >= activeBatchSize + 2;
      const largeCandidate = activeBatchSize;
      const smallCandidate = Math.max(2, Math.floor(activeBatchSize / 2));
      let tunePhase: 'none' | 'measure_large' | 'measure_small' | 'done' = shouldAutoTune
        ? 'measure_large'
        : 'none';
      let largeXrt = 0;
      let smallXrt = 0;

      emitTelemetry(
        `${modelLabel} · WebGPU${activeBatchSize > 1 ? ` batch ${activeBatchSize}` : ''} (${segmentsDone}/${segments.length})...`
      );

      let gpuCrashedMidRun = false;

      while (!aborted && cursor < orderedIds.length) {
        const requestedBatch =
          tunePhase === 'measure_small' ? smallCandidate : activeBatchSize;
        const takeCount = Math.min(requestedBatch, orderedIds.length - cursor);
        const batchIds = orderedIds.slice(cursor, cursor + takeCount);
        const batchJobs = batchIds
          .map((id) => segmentByIdx.get(id))
          .filter((j): j is WhisperSegmentJob => j !== undefined && !resultsByIdx.has(j.segIdx));

        if (batchJobs.length === 0) {
          cursor += takeCount;
          continue;
        }

        const batchStartMs = performance.now();
        gpuSlot.busy = true;
        try {
          if (batchJobs.length === 1) {
            const job = batchJobs[0];
            const pcmTransfer = job.pcm.slice();
            const resp = (await sendMsg(
              gpuSlot,
              {
                type: 'transcribeSegment',
                id: nextReqId++,
                segIdx: job.segIdx,
                pcm: pcmTransfer,
                timestampMode: sharedTimestampMode,
                baseOptions: effectiveBaseOptions,
              },
              [pcmTransfer.buffer]
            )) as Extract<WhisperWorkerOutMsg, { type: 'segmentResult' }>;
            if (resp.timestampMode !== sharedTimestampMode) {
              sharedTimestampMode = resp.timestampMode;
            }
            resultsByIdx.set(job.segIdx, {
              segIdx: resp.segIdx,
              text: resp.text,
              chunks: resp.chunks,
              timestampMode: resp.timestampMode,
            });
          } else {
            const items = batchJobs.map((j) => ({ segIdx: j.segIdx, pcm: j.pcm.slice() }));
            const resp = (await sendMsg(
              gpuSlot,
              {
                type: 'transcribeBatch',
                id: nextReqId++,
                items,
                timestampMode: sharedTimestampMode,
                baseOptions: effectiveBaseOptions,
              },
              items.map((it) => it.pcm.buffer)
            )) as Extract<WhisperWorkerOutMsg, { type: 'batchResult' }>;

            if (resp.batchBackoff) {
              batchBackoffTriggered = true;
              activeBatchSize = Math.max(1, Math.min(activeBatchSize, resp.effectiveBatchSize));
              tunePhase = 'done';
            }
            for (const r of resp.results) {
              if (r.timestampMode !== sharedTimestampMode) {
                sharedTimestampMode = r.timestampMode;
              }
              resultsByIdx.set(r.segIdx, r);
            }
          }

          cursor += takeCount;
          gpuSlot.busy = false;

          // Empirical batch auto-tuning: compare measured xRT on batch 4 vs batch 2
          const batchElapsedSec = Math.max(0.05, (performance.now() - batchStartMs) / 1000);
          const batchAudioSec = batchJobs.reduce((s, j) => s + Math.max(0.2, j.endSec - j.startSec), 0);
          const measuredXrt = batchAudioSec / batchElapsedSec;

          if (tunePhase === 'measure_large') {
            largeXrt = measuredXrt;
            tunePhase = 'measure_small';
          } else if (tunePhase === 'measure_small') {
            smallXrt = measuredXrt;
            activeBatchSize = pickBestMeasuredBatchSize({
              largeBatch: largeCandidate,
              largeXrt,
              smallBatch: smallCandidate,
              smallXrt,
            });
            batchAutoTuned = true;
            tunePhase = 'done';
          }

          recordCompletedJobs(batchJobs);
        } catch (gpuErr) {
          gpuSlot.busy = false;
          if (aborted) break;

          // Mid-run WebGPU recovery (e.g. GPUDevice lost / VRAM OOM at minute 45):
          // Preserve EVERY completed segment and hand off ONLY unfinished segments to WASM pool!
          recoveredErrors += 1;
          gpuCrashedMidRun = true;
          if (!allowFallbackToWasm) {
            throw gpuErr;
          }
          actualDevice = 'wasm';
          fallbackUsed = true;
          activeBatchSize = 1;
          const unfinishedIds = orderedIds.filter((id) => !resultsByIdx.has(id));
          const targetWasmWorkers = Math.max(
            1,
            Math.min(plan.maxPoolWorkersIfWasmFallback, unfinishedIds.length)
          );
          onProgress?.(
            58 + Math.round((segmentsDone / Math.max(1, segments.length)) * 38),
            uiLang === 'tr'
              ? `WebGPU kesildi · ${segmentsDone} bölüm korundu, ${targetWasmWorkers} WASM worker ile devam ediliyor...`
              : `WebGPU interrupted · kept ${segmentsDone} segments, resuming with ${targetWasmWorkers} WASM workers...`
          );
          await spawnWasmWorkers(targetWasmWorkers, true);
          if (slots.length === 0) throw gpuErr;
          await runResilientWasmQueue(unfinishedIds);
          break;
        }
      }

      if (!aborted && !gpuCrashedMidRun && slots.length === 1 && !slots[0].dead) {
        keepPrimaryWarm = true;
      }
    } else if (!aborted) {
      await runResilientWasmQueue(orderedIds);
      if (!aborted && slots.length >= 1 && !slots[0].dead) {
        keepPrimaryWarm = true;
      }
    }

    return {
      results: buildOrderedResults(),
      detectedLanguageCode,
      actualDevice,
      dtypeLabel,
      workerCount: Math.max(1, slots.length),
      fallbackUsed,
      aborted,
      resumedSegments,
    };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (keepPrimaryWarm && !aborted && slots[0] && !slots[0].dead) {
      // Keep only Worker 0 warm for 60s; immediately free all extra WASM workers to keep RAM low.
      const primary = slots[0];
      for (let i = 1; i < slots.length; i++) {
        terminateSlot(slots[i]);
      }
      parkWarmWorker({
        cacheKey: warmKey,
        slot: primary,
        actualDevice,
        dtypeLabel,
        fallbackUsed,
        wasmThreads: effectiveWasmThreads,
      });
    } else {
      for (const slot of slots) terminateSlot(slot);
    }
  }
}
