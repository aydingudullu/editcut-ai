import { describe, expect, it } from 'vitest';
import {
  classifyWhisperHardwareTier,
  computeWasmParallelism,
  formatWhisperEta,
  formatWhisperSpeedXrt,
  pickBestMeasuredBatchSize,
  planWhisperExecution,
  resolveWebGpuBatchSize,
  resolveWhisperDtype,
  type WhisperHardwareProfile,
} from '../whisperHardware';
import {
  buildDurationBucketedBatches,
  orderSegmentsForWorkStealing,
} from '../whisperWorkerPool';
import { buildWhisperCheckpointKey } from '../whisperCheckpoint';

const baseHw: WhisperHardwareProfile = {
  cpuCores: 8,
  deviceMemoryGb: 16,
  crossOriginIsolated: false,
  hasWebGpu: true,
  hasShaderF16: true,
  gpuLabel: 'NVIDIA RTX A4000',
  gpuVendor: 'nvidia',
  gpuArchitecture: 'ampere',
  gpuMaxBufferBytes: 2 * 1024 * 1024 * 1024,
};

describe('whisperHardware smart GPU/CPU tier planner', () => {
  it('detects RTX A4000 as workstation_gpu and selects 1 WebGPU worker + batch 4', () => {
    const plan = planWhisperExecution({
      hardware: baseHw,
      modelId: 'whisper_large_v3_turbo',
      computeDevice: 'auto',
      accuracyMode: 'balanced',
      durationSec: 7200,
      totalSegments: 240,
    });
    expect(plan.hardwareTier).toBe('workstation_gpu');
    expect(plan.preferredDevice).toBe('webgpu');
    expect(plan.workerCount).toBe(1);
    expect(plan.batchSize).toBe(4);
    expect(plan.dtype).toEqual({ encoder_model: 'fp16', decoder_model_merged: 'q4' });
    expect(plan.maxSegmentSec).toBe(24);
    expect(plan.numBeams).toBe(1);
    expect(plan.skipSecondTimingPass).toBe(true);
    expect(plan.maxPoolWorkersIfWasmFallback).toBeGreaterThanOrEqual(2);
  });

  it('detects masked Ampere adapter info as workstation_gpu via architecture + f16', () => {
    const tier = classifyWhisperHardwareTier({
      cpuCores: 12,
      deviceMemoryGb: 32,
      crossOriginIsolated: false,
      hasWebGpu: true,
      hasShaderF16: true,
      gpuVendor: 'nvidia',
      gpuArchitecture: 'ampere',
    });
    expect(tier).toBe('workstation_gpu');
  });

  it('classifies Intel UHD integrated GPU as integrated_gpu with safe batchSize 1', () => {
    const tier = classifyWhisperHardwareTier({
      cpuCores: 8,
      deviceMemoryGb: 16,
      crossOriginIsolated: false,
      hasWebGpu: true,
      hasShaderF16: false,
      gpuLabel: 'Intel(R) UHD Graphics 620',
    });
    expect(tier).toBe('integrated_gpu');
    expect(
      resolveWebGpuBatchSize({ tier, modelId: 'seda', hasShaderF16: false, totalSegments: 50 })
    ).toBe(1);
  });

  it('uses conservative batch size 2 on workstation GPU for whisper_medium', () => {
    expect(
      resolveWebGpuBatchSize({
        tier: 'workstation_gpu',
        modelId: 'whisper_medium',
        hasShaderF16: true,
        totalSegments: 40,
      })
    ).toBe(2);
  });

  it('avoids wasteful fp32 on WebGPU for Small/Base models', () => {
    expect(resolveWhisperDtype('whisper_turbo', 'webgpu', true).dtype).toBe('fp16');
    expect(resolveWhisperDtype('whisper_turbo', 'webgpu', false).dtype).toBe('q8');
    expect(resolveWhisperDtype('seda', 'webgpu', true).dtype).toBe('fp16');
    expect(resolveWhisperDtype('seda', 'webgpu', false).dtype).toBe('q8');
    expect(resolveWhisperDtype('mihu', 'webgpu', true).dtype).toBe('fp16');
    expect(resolveWhisperDtype('mihu', 'webgpu', false).dtype).toBe('q8');
    expect(resolveWhisperDtype('mihu', 'wasm', true).dtype).toBe('q8');
    expect(resolveWhisperDtype('duyu', 'wasm', false).dtype).toBe('q8');
    expect(resolveWhisperDtype('whisper_medium', 'webgpu', false).dtype).toEqual({
      encoder_model: 'q8',
      decoder_model_merged: 'q4',
    });
  });

  it('scales out to up to 8 WASM workers on high-core/high-RAM CPU without SharedArrayBuffer', () => {
    const plan = planWhisperExecution({
      hardware: {
        cpuCores: 16,
        deviceMemoryGb: 32,
        crossOriginIsolated: false,
        hasWebGpu: false,
        hasShaderF16: false,
      },
      modelId: 'seda',
      computeDevice: 'auto',
      accuracyMode: 'balanced',
      durationSec: 7200,
      totalSegments: 180,
    });
    expect(plan.hardwareTier).toBe('high_cpu');
    expect(plan.preferredDevice).toBe('wasm');
    expect(plan.workerCount).toBe(8);
    expect(plan.batchSize).toBe(1);
    expect(plan.wasmThreadsPerWorker).toBe(1);
  });

  it('balances worker count and WASM threads when crossOriginIsolated is enabled', () => {
    const sizing = computeWasmParallelism({
      cpuCores: 8,
      deviceMemoryGb: 16,
      crossOriginIsolated: true,
      modelApproxMb: 195,
      totalSegments: 100,
    });
    expect(sizing.workerCount).toBeGreaterThanOrEqual(2);
    expect(sizing.wasmThreadsPerWorker).toBeGreaterThanOrEqual(2);
    expect(sizing.workerCount * sizing.wasmThreadsPerWorker).toBeLessThanOrEqual(7);
  });

  it('clamps worker count to prevent OOM on low-RAM machines with large models', () => {
    const sizing = computeWasmParallelism({
      cpuCores: 16,
      deviceMemoryGb: 4,
      crossOriginIsolated: false,
      modelApproxMb: 820,
      totalSegments: 100,
    });
    expect(sizing.workerCount).toBe(1);
  });

  it('forces WASM for duyu while still enabling multi-core parallel workers', () => {
    const plan = planWhisperExecution({
      hardware: { ...baseHw, hasWebGpu: true, cpuCores: 8, deviceMemoryGb: 16 },
      modelId: 'duyu',
      computeDevice: 'auto',
      accuracyMode: 'fast',
      durationSec: 600,
      totalSegments: 40,
    });
    expect(plan.hardwareTier).toBe('high_cpu');
    expect(plan.preferredDevice).toBe('wasm');
    expect(plan.workerCount).toBeGreaterThanOrEqual(3);
  });

  it('keeps beam search at 2 and preserves second timing pass for explicit accurate mode', () => {
    const plan = planWhisperExecution({
      hardware: baseHw,
      modelId: 'whisper_large_v3_turbo',
      computeDevice: 'webgpu',
      accuracyMode: 'accurate',
      durationSec: 7200,
      totalSegments: 240,
    });
    expect(plan.numBeams).toBe(2);
    expect(plan.skipSecondTimingPass).toBe(false);
  });

  it('orders segments longest-first and buckets similar durations into batches', () => {
    const segs = [
      { segIdx: 0, startSec: 0, endSec: 4 },
      { segIdx: 1, startSec: 4, endSec: 28 },
      { segIdx: 2, startSec: 28, endSec: 50 },
      { segIdx: 3, startSec: 50, endSec: 56 },
      { segIdx: 4, startSec: 56, endSec: 79 },
    ];
    expect(orderSegmentsForWorkStealing(segs)).toEqual([1, 4, 2, 3, 0]);
    expect(buildDurationBucketedBatches(segs, 2)).toEqual([
      [1, 4],
      [2, 3],
      [0],
    ]);
  });

  it('formats ETA and real-time speed multipliers cleanly', () => {
    expect(formatWhisperEta(null, 'tr')).toBe('Hesaplanıyor...');
    expect(formatWhisperEta(42, 'tr')).toBe('42 sn');
    expect(formatWhisperEta(125, 'tr')).toBe('2 dk 5 sn');
    expect(formatWhisperEta(3720, 'en')).toBe('1h 2m');
    expect(formatWhisperSpeedXrt(0)).toBe('—');
    expect(formatWhisperSpeedXrt(4.36)).toBe('4.4x');
    expect(formatWhisperSpeedXrt(12.8)).toBe('13x');
  });

  it('auto-tunes WebGPU batch size from real measured xRT with a 5% hysteresis threshold', () => {
    // Batch 4 clearly faster (>= 5% win) -> keep 4
    expect(
      pickBestMeasuredBatchSize({ largeBatch: 4, largeXrt: 9.2, smallBatch: 2, smallXrt: 8.0 })
    ).toBe(4);
    // Nearly tied (< 5% gain) -> prefer lighter batch 2 to save VRAM
    expect(
      pickBestMeasuredBatchSize({ largeBatch: 4, largeXrt: 8.2, smallBatch: 2, smallXrt: 8.0 })
    ).toBe(2);
    // Batch 2 faster -> pick 2
    expect(
      pickBestMeasuredBatchSize({ largeBatch: 4, largeXrt: 6.5, smallBatch: 2, smallXrt: 7.9 })
    ).toBe(2);
  });

  it('builds deterministic checkpoint keys sensitive to audio, model, and language', () => {
    const pcmA = new Float32Array([0.1, -0.2, 0.35, 0.5, -0.4, 0.25, 0.05, -0.15]);
    const pcmB = new Float32Array([0.1, -0.2, 0.35, 0.5, -0.4, 0.25, 0.05, 0.85]);

    const k1 = buildWhisperCheckpointKey({
      cacheKey: 'match-1',
      modelId: 'whisper_large_v3_turbo',
      language: 'tr',
      durationSec: 7200,
      segmentCount: 300,
      pcm: pcmA,
    });
    const k2 = buildWhisperCheckpointKey({
      cacheKey: 'match-1',
      modelId: 'whisper_large_v3_turbo',
      language: 'tr',
      durationSec: 7200,
      segmentCount: 300,
      pcm: pcmA,
    });
    const kDiffAudio = buildWhisperCheckpointKey({
      cacheKey: 'match-1',
      modelId: 'whisper_large_v3_turbo',
      language: 'tr',
      durationSec: 7200,
      segmentCount: 300,
      pcm: pcmB,
    });
    const kDiffLang = buildWhisperCheckpointKey({
      cacheKey: 'match-1',
      modelId: 'whisper_large_v3_turbo',
      language: 'en',
      durationSec: 7200,
      segmentCount: 300,
      pcm: pcmA,
    });

    expect(k1).toBe(k2);
    expect(k1).not.toBe(kDiffAudio);
    expect(k1).not.toBe(kDiffLang);
  });
});
