import type { AccuracyMode, ComputeDeviceMode, LocalModelId } from '../types/studio';
import { HARFIYEN_MODEL_SPECS } from './localModelCatalog';

export type WhisperHardwareTier =
  | 'workstation_gpu'
  | 'mid_gpu'
  | 'integrated_gpu'
  | 'high_cpu'
  | 'standard_cpu';

export interface WhisperHardwareProfile {
  cpuCores: number;
  deviceMemoryGb: number | null;
  crossOriginIsolated: boolean;
  hasWebGpu: boolean;
  hasShaderF16: boolean;
  gpuVendor?: string;
  gpuArchitecture?: string;
  gpuLabel?: string;
  gpuMaxBufferBytes?: number;
}

export interface WhisperExecutionPlan {
  hardwareTier: WhisperHardwareTier;
  hardwareTierLabelTr: string;
  hardwareTierLabelEn: string;
  preferredDevice: 'webgpu' | 'wasm';
  dtype: string | Record<string, string>;
  dtypeLabel: string;
  workerCount: number;
  batchSize: number;
  wasmThreadsPerWorker: number;
  maxSegmentSec: number;
  numBeams: number;
  skipSecondTimingPass: boolean;
  chunkLengthSec: number;
  strideLengthSec: number;
  maxPoolWorkersIfWasmFallback: number;
  reasonTr: string;
  reasonEn: string;
}

export interface WhisperTelemetry {
  hardwareTier: WhisperHardwareTier;
  hardwareTierLabel: string;
  device: 'webgpu' | 'wasm';
  dtypeLabel: string;
  gpuLabel?: string;
  cpuCores: number;
  deviceMemoryGb: number | null;
  workerCount: number;
  activeWorkers: number;
  batchSize: number;
  batchBackoff: boolean;
  batchAutoTuned?: boolean;
  resumedSegments?: number;
  recoveredErrors?: number;
  wasmThreadsPerWorker: number;
  crossOriginIsolated: boolean;
  segmentsDone: number;
  segmentsTotal: number;
  audioSecDone: number;
  audioSecTotal: number;
  speedXrt: number;
  etaSec: number | null;
  elapsedSec: number;
  fallbackUsed: boolean;
  statusText: string;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

const WORKSTATION_GPU_RE =
  /\b(rtx\s*a[4-6]000|rtx\s*(?:a\d{4}|[345]0(?:70|80|90)|[2345]000\s*ada)|a100|h100|h200|l40|l4\b|quadro|radeon\s*pro|rx\s*(?:6800|6900|6950|7800|7900|9070)|m[1-4]\s*(?:pro|max|ultra))\b/i;

const WORKSTATION_ARCH_RE = /\b(ampere|ada|hopper|blackwell|rdna-?3|rdna-?4)\b/i;

const INTEGRATED_GPU_RE =
  /\b(uhd|iris|intel\(r\)\s*hd|radeon\s*graphics|vega\s*[3-8]|swiftshader|llvmpipe|software|mesa\s*dri)\b/i;

export function getWhisperTierLabel(tier: WhisperHardwareTier, lang: 'tr' | 'en' = 'tr'): string {
  if (lang === 'tr') {
    switch (tier) {
      case 'workstation_gpu':
        return 'Güçlü GPU (İş İstasyonu)';
      case 'mid_gpu':
        return 'Orta GPU (WebGPU)';
      case 'integrated_gpu':
        return 'Entegre / Temel GPU';
      case 'high_cpu':
        return 'Çok Çekirdekli CPU';
      default:
        return 'Dengeli CPU';
    }
  }
  switch (tier) {
    case 'workstation_gpu':
      return 'Workstation GPU';
    case 'mid_gpu':
      return 'Mid-tier GPU (WebGPU)';
    case 'integrated_gpu':
      return 'Integrated / Basic GPU';
    case 'high_cpu':
      return 'High-Core CPU';
    default:
      return 'Standard CPU';
  }
}

/**
 * Classifies the user's machine into a hardware tier using GPU adapter info,
 * WebGPU limits (`maxBufferSize`), `shader-f16`, CPU cores, and device RAM.
 */
export function classifyWhisperHardwareTier(
  hardware: WhisperHardwareProfile,
  forceCpu = false
): WhisperHardwareTier {
  if (!forceCpu && hardware.hasWebGpu) {
    const fingerprint = [
      hardware.gpuLabel ?? '',
      hardware.gpuVendor ?? '',
      hardware.gpuArchitecture ?? '',
    ]
      .join(' ')
      .toLowerCase();

    const isIntegratedHint = INTEGRATED_GPU_RE.test(fingerprint);
    const isWorkstationName = WORKSTATION_GPU_RE.test(fingerprint);
    const isWorkstationArch =
      WORKSTATION_ARCH_RE.test(hardware.gpuArchitecture ?? '') && !isIntegratedHint;
    const hasHighBuffer = (hardware.gpuMaxBufferBytes ?? 0) >= 1 * GB;

    if (
      isWorkstationName ||
      (isWorkstationArch && hardware.hasShaderF16) ||
      (hasHighBuffer && hardware.hasShaderF16 && !isIntegratedHint)
    ) {
      return 'workstation_gpu';
    }

    if (!isIntegratedHint && (hardware.hasShaderF16 || (hardware.gpuMaxBufferBytes ?? 0) >= 512 * MB)) {
      return 'mid_gpu';
    }

    return 'integrated_gpu';
  }

  const memGb = hardware.deviceMemoryGb ?? 8;
  if (hardware.cpuCores >= 8 && memGb >= 8) {
    return 'high_cpu';
  }
  return 'standard_cpu';
}

function getSafeModelApproxMb(modelId: LocalModelId): number {
  const spec = HARFIYEN_MODEL_SPECS.find((m) => m.id === modelId);
  return spec?.approxMb && spec.approxMb > 0 ? spec.approxMb : 250;
}

/**
 * Estimates peak runtime RAM per WASM worker (model weights + ONNX activations + JS heap).
 * Conservative multiplier prevents tab OOM crashes when running parallel workers on long media.
 */
export function estimateWasmWorkerRamMb(modelApproxMb: number): number {
  return Math.max(420, Math.round(modelApproxMb * 2.1 + 220));
}

export function resolveWhisperDtype(
  modelId: LocalModelId,
  device: 'webgpu' | 'wasm',
  hasShaderF16: boolean
): { dtype: string | Record<string, string>; label: string } {
  const isLargeTier = modelId === 'whisper_large_v3_turbo' || modelId === 'whisper_medium';
  const isTinyQuant = modelId === 'mihu' || modelId === 'duyu';

  if (isLargeTier) {
    if (device === 'webgpu') {
      if (hasShaderF16) {
        return {
          dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' },
          label: 'enc:fp16 · dec:q4',
        };
      }
      return {
        dtype: { encoder_model: 'q8', decoder_model_merged: 'q4' },
        label: 'enc:q8 · dec:q4',
      };
    }
    return {
      dtype: { encoder_model: 'q8', decoder_model_merged: 'q4' },
      label: 'enc:q8 · dec:q4',
    };
  }

  if (isTinyQuant) {
    if (device === 'webgpu' && hasShaderF16) {
      return { dtype: 'fp16', label: 'fp16' };
    }
    return { dtype: 'q8', label: 'q8' };
  }

  // Small / Base models: avoid wasteful fp32 on WebGPU; prefer fp16 (when supported) or q8.
  if (device === 'webgpu') {
    if (hasShaderF16) {
      return { dtype: 'fp16', label: 'fp16' };
    }
    return { dtype: 'q8', label: 'q8' };
  }

  return { dtype: 'q8', label: 'q8' };
}

/**
 * Selects optimal WebGPU batch size for 1 dedicated GPU worker.
 * Larger workstation GPUs (e.g. RTX A4000 16GB) process multiple duration-bucketed segments
 * in a single GPU pass instead of duplicating VRAM across multiple workers.
 */
export function resolveWebGpuBatchSize(params: {
  tier: WhisperHardwareTier;
  modelId: LocalModelId;
  hasShaderF16: boolean;
  totalSegments?: number;
}): number {
  const { tier, modelId, hasShaderF16, totalSegments } = params;
  if (tier === 'integrated_gpu' || tier === 'high_cpu' || tier === 'standard_cpu') {
    return 1;
  }

  const isSmallOrBase = modelId === 'seda' || modelId === 'whisper_turbo' || modelId === 'mihu';
  const isTurboLarge = modelId === 'whisper_large_v3_turbo';

  let batch = 1;
  if (tier === 'workstation_gpu') {
    if (isSmallOrBase) {
      batch = hasShaderF16 ? 4 : 2;
    } else if (isTurboLarge) {
      // Turbo has only 4 decoder layers; workstation GPUs (16 GB+ class) handle batch 3-4 smoothly.
      batch = hasShaderF16 ? 4 : 2;
    } else {
      // whisper_medium (larger decoder)
      batch = hasShaderF16 ? 2 : 1;
    }
  } else if (tier === 'mid_gpu') {
    if (isSmallOrBase) {
      batch = hasShaderF16 ? 2 : 1;
    } else if (isTurboLarge) {
      batch = hasShaderF16 ? 2 : 1;
    } else {
      batch = 1;
    }
  }

  if (totalSegments && totalSegments > 0) {
    batch = Math.min(batch, totalSegments);
  }
  return Math.max(1, batch);
}

/**
 * Pure empirical auto-tuner: compares real measured xRT (audio sec / wall sec) between
 * a larger WebGPU batch (e.g. 4) and its half-size candidate (e.g. 2).
 * Prefers the larger batch only when it delivers a meaningful (>= 5%) throughput win;
 * otherwise locks the smaller batch to reduce VRAM pressure and latency.
 */
export function pickBestMeasuredBatchSize(params: {
  largeBatch: number;
  largeXrt: number;
  smallBatch: number;
  smallXrt: number;
}): number {
  const { largeBatch, largeXrt, smallBatch, smallXrt } = params;
  if (!Number.isFinite(largeXrt) || largeXrt <= 0) return Math.max(1, smallBatch);
  if (!Number.isFinite(smallXrt) || smallXrt <= 0) return Math.max(1, largeBatch);
  return largeXrt >= smallXrt * 1.05 ? Math.max(1, largeBatch) : Math.max(1, smallBatch);
}

/**
 * Computes optimal parallel worker count & WASM thread allocation for CPU execution,
 * respecting both physical/logical CPU cores and available RAM (`deviceMemory`).
 */
export function computeWasmParallelism(params: {
  cpuCores: number;
  deviceMemoryGb: number | null;
  crossOriginIsolated: boolean;
  modelApproxMb: number;
  totalSegments?: number;
}): { workerCount: number; wasmThreadsPerWorker: number } {
  const cores = Math.max(1, Math.min(32, Math.floor(params.cpuCores || 2)));
  // Reserve at least 1 core for UI, audio/video playback, and OS scheduling on >= 2 core machines.
  const usableCores = cores >= 12 ? cores - 2 : cores >= 2 ? cores - 1 : 1;

  // Memory budget: allocate ~45% of reported deviceMemory to Whisper workers
  // (when unknown, assume an 8 GB laptop so parallel CPU still engages safely).
  const memGb = params.deviceMemoryGb && params.deviceMemoryGb > 0 ? params.deviceMemoryGb : 8;
  const memBudgetMb = Math.max(600, memGb * 1024 * 0.45);
  const perWorkerMb = estimateWasmWorkerRamMb(params.modelApproxMb);
  const maxByRam = Math.max(1, Math.floor(memBudgetMb / perWorkerMb));

  const maxBySegments =
    params.totalSegments && params.totalSegments > 0 ? Math.max(1, params.totalSegments) : 8;

  if (params.crossOriginIsolated) {
    // SharedArrayBuffer available: mix worker parallelism with multi-threaded WASM.
    const desiredWorkers = Math.max(
      1,
      Math.min(maxByRam, maxBySegments, cores >= 12 ? 4 : cores >= 8 ? 3 : cores >= 4 ? 2 : 1)
    );
    const threadsPerWorker = Math.max(1, Math.min(4, Math.floor(usableCores / desiredWorkers)));
    return { workerCount: desiredWorkers, wasmThreadsPerWorker: threadsPerWorker };
  }

  // Without COOP/COEP (e.g. iframe preview), each WASM runtime is single-threaded.
  // Spawning isolated Workers scales across real CPU cores (up to 8 on workstation CPUs).
  const maxByCores = Math.max(1, Math.min(8, usableCores));
  const workerCount = Math.max(1, Math.min(maxByCores, maxByRam, maxBySegments));
  return { workerCount, wasmThreadsPerWorker: 1 };
}

/**
 * Pure planner that turns probed hardware + model/job settings into an optimal execution plan.
 * Safe to unit-test in Node without WebGPU/Worker globals.
 */
export function planWhisperExecution(params: {
  hardware: WhisperHardwareProfile;
  modelId: LocalModelId;
  computeDevice: ComputeDeviceMode;
  accuracyMode: AccuracyMode;
  durationSec: number;
  totalSegments?: number;
}): WhisperExecutionPlan {
  const { hardware, modelId, computeDevice, accuracyMode, durationSec, totalSegments } = params;
  const forceWasm = modelId === 'duyu';
  const modelApproxMb = getSafeModelApproxMb(modelId);
  const isLongMedia = durationSec >= 600; // >= 10 minutes (e.g. podcasts, full matches)
  const isVeryShort = durationSec > 0 && durationSec < 180;

  const preferredDevice: 'webgpu' | 'wasm' =
    forceWasm || computeDevice === 'wasm'
      ? 'wasm'
      : hardware.hasWebGpu
        ? 'webgpu'
        : 'wasm';

  const hardwareTier = classifyWhisperHardwareTier(hardware, preferredDevice === 'wasm');
  const hardwareTierLabelTr = getWhisperTierLabel(hardwareTier, 'tr');
  const hardwareTierLabelEn = getWhisperTierLabel(hardwareTier, 'en');

  const wasmSizing = computeWasmParallelism({
    cpuCores: hardware.cpuCores,
    deviceMemoryGb: hardware.deviceMemoryGb,
    crossOriginIsolated: hardware.crossOriginIsolated,
    modelApproxMb,
    totalSegments,
  });

  const { dtype, label: dtypeLabel } = resolveWhisperDtype(
    modelId,
    preferredDevice,
    hardware.hasShaderF16
  );

  // Larger segments cut encoder overhead in half on long videos while staying under Whisper's 30s context.
  const maxSegmentSec = isVeryShort ? 12 : isLongMedia ? 24 : 18;

  // Greedy decoding (num_beams: 1) delivers 2x-4x speedup with minimal quality loss on modern Whisper models.
  // Reserve beam search strictly for explicit 'accurate' mode (2 beams instead of costly 4).
  const numBeams = accuracyMode === 'accurate' ? 2 : 1;

  // Skip redundant second full-file whisper-base_timestamped pass on long audio unless user chose 'accurate'.
  const skipSecondTimingPass = isLongMedia && accuracyMode !== 'accurate';

  if (preferredDevice === 'webgpu') {
    const batchSize = resolveWebGpuBatchSize({
      tier: hardwareTier,
      modelId,
      hasShaderF16: hardware.hasShaderF16,
      totalSegments,
    });
    const gpuTag = hardware.gpuLabel ? ` (${hardware.gpuLabel})` : '';
    const batchTagTr = batchSize > 1 ? ` · batch ${batchSize}` : '';
    const batchTagEn = batchSize > 1 ? ` · batch ${batchSize}` : '';
    return {
      hardwareTier,
      hardwareTierLabelTr,
      hardwareTierLabelEn,
      preferredDevice: 'webgpu',
      dtype,
      dtypeLabel,
      // 1 dedicated GPU worker + duration-bucketed batching avoids VRAM duplication & contention.
      workerCount: 1,
      batchSize,
      wasmThreadsPerWorker: 1,
      maxSegmentSec,
      numBeams,
      skipSecondTimingPass,
      chunkLengthSec: 30,
      strideLengthSec: 5,
      maxPoolWorkersIfWasmFallback: wasmSizing.workerCount,
      reasonTr: `${hardwareTierLabelTr}${gpuTag} · 1 özel WebGPU worker${batchTagTr} · ${dtypeLabel}`,
      reasonEn: `${hardwareTierLabelEn}${gpuTag} · 1 dedicated WebGPU worker${batchTagEn} · ${dtypeLabel}`,
    };
  }

  const threadSuffixTr =
    hardware.crossOriginIsolated && wasmSizing.wasmThreadsPerWorker > 1
      ? ` × ${wasmSizing.wasmThreadsPerWorker} thread`
      : ' (çok çekirdekli havuz)';
  const threadSuffixEn =
    hardware.crossOriginIsolated && wasmSizing.wasmThreadsPerWorker > 1
      ? ` × ${wasmSizing.wasmThreadsPerWorker} threads`
      : ' (multi-core worker pool)';

  return {
    hardwareTier,
    hardwareTierLabelTr,
    hardwareTierLabelEn,
    preferredDevice: 'wasm',
    dtype,
    dtypeLabel,
    workerCount: wasmSizing.workerCount,
    batchSize: 1,
    wasmThreadsPerWorker: wasmSizing.wasmThreadsPerWorker,
    maxSegmentSec,
    numBeams,
    skipSecondTimingPass,
    chunkLengthSec: 30,
    strideLengthSec: 5,
    maxPoolWorkersIfWasmFallback: wasmSizing.workerCount,
    reasonTr: `${hardwareTierLabelTr} · ${hardware.cpuCores} çekirdek · ${wasmSizing.workerCount} paralel WASM worker${threadSuffixTr} · ${dtypeLabel}`,
    reasonEn: `${hardwareTierLabelEn} · ${hardware.cpuCores} cores · ${wasmSizing.workerCount} parallel WASM workers${threadSuffixEn} · ${dtypeLabel}`,
  };
}

let cachedHardwarePromise: Promise<WhisperHardwareProfile> | null = null;

/** Probes real browser CPU/RAM/WebGPU/COOP-COEP capabilities (cached per session). */
export async function detectWhisperHardware(forceRefresh = false): Promise<WhisperHardwareProfile> {
  if (!forceRefresh && cachedHardwarePromise) return cachedHardwarePromise;

  cachedHardwarePromise = (async (): Promise<WhisperHardwareProfile> => {
    const nav =
      typeof navigator !== 'undefined'
        ? (navigator as unknown as {
            hardwareConcurrency?: number;
            deviceMemory?: number;
            gpu?: {
              requestAdapter?: (opts?: { powerPreference?: string }) => Promise<{
                features?: { has?: (f: string) => boolean };
                limits?: { maxBufferSize?: number };
                info?: {
                  vendor?: string;
                  architecture?: string;
                  description?: string;
                  device?: string;
                };
                requestAdapterInfo?: () => Promise<{
                  vendor?: string;
                  architecture?: string;
                  description?: string;
                  device?: string;
                }>;
              } | null>;
            };
          })
        : undefined;

    const cpuCores = Math.max(1, nav?.hardwareConcurrency || 2);
    const deviceMemoryGb =
      typeof nav?.deviceMemory === 'number' &&
      Number.isFinite(nav.deviceMemory) &&
      nav.deviceMemory > 0
        ? nav.deviceMemory
        : null;
    const crossOriginIsolated = Boolean(
      typeof globalThis !== 'undefined' &&
        (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated
    );

    let hasWebGpu = false;
    let hasShaderF16 = false;
    let gpuVendor: string | undefined;
    let gpuArchitecture: string | undefined;
    let gpuLabel: string | undefined;
    let gpuMaxBufferBytes: number | undefined;

    if (nav?.gpu?.requestAdapter) {
      try {
        const adapter =
          (await nav.gpu.requestAdapter({ powerPreference: 'high-performance' })) ??
          (await nav.gpu.requestAdapter());
        if (adapter) {
          hasWebGpu = true;
          hasShaderF16 = Boolean(adapter.features?.has?.('shader-f16'));
          gpuMaxBufferBytes =
            typeof adapter.limits?.maxBufferSize === 'number'
              ? adapter.limits.maxBufferSize
              : undefined;
          let info = adapter.info;
          if (!info && typeof adapter.requestAdapterInfo === 'function') {
            try {
              info = await adapter.requestAdapterInfo();
            } catch {
              info = undefined;
            }
          }
          if (info) {
            gpuVendor = info.vendor || undefined;
            gpuArchitecture = info.architecture || undefined;
            const raw = [info.description, info.device, info.vendor, info.architecture]
              .map((s) => (s ?? '').trim())
              .filter(Boolean);
            gpuLabel = raw[0] || undefined;
          }
        }
      } catch {
        hasWebGpu = false;
      }
    }

    return {
      cpuCores,
      deviceMemoryGb,
      crossOriginIsolated,
      hasWebGpu,
      hasShaderF16,
      gpuVendor,
      gpuArchitecture,
      gpuLabel,
      gpuMaxBufferBytes: gpuMaxBufferBytes && gpuMaxBufferBytes > MB ? gpuMaxBufferBytes : undefined,
    };
  })();

  return cachedHardwarePromise;
}

export function formatWhisperEta(etaSec: number | null, lang: 'tr' | 'en' = 'tr'): string {
  if (etaSec === null || !Number.isFinite(etaSec) || etaSec < 0) {
    return lang === 'tr' ? 'Hesaplanıyor...' : 'Calculating...';
  }
  const total = Math.max(0, Math.round(etaSec));
  if (total < 60) {
    return lang === 'tr' ? `${total} sn` : `${total}s`;
  }
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) {
    return lang === 'tr' ? `${mins} dk ${secs} sn` : `${mins}m ${secs}s`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return lang === 'tr' ? `${hrs} sa ${remMins} dk` : `${hrs}h ${remMins}m`;
}

export function formatWhisperSpeedXrt(speedXrt: number): string {
  if (!Number.isFinite(speedXrt) || speedXrt <= 0) return '—';
  return speedXrt >= 10 ? `${speedXrt.toFixed(0)}x` : `${speedXrt.toFixed(1)}x`;
}
