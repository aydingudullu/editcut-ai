import { describe, expect, it } from 'vitest';
import { buildSpeechSegmentsFromProbabilities } from '../sileroVad';
import {
  assessExportRamRisk,
  assessMediaImportMemoryRisk,
} from '../mediaMemoryAdvisor';
import { encodePcm16kForGpuUpload } from '../gpuWorkerClient';

describe('Silero VAD probability post-processing', () => {
  it('filters brief stadium noise spikes and preserves real speech regions', () => {
    const frameSec = 512 / 16000; // 0.032s
    const totalFrames = Math.round(10 / frameSec); // 10 seconds
    const probs = new Float32Array(totalFrames).fill(0.05);

    // Brief 2-frame (64ms) whistle/clap spike should be ignored (< 0.25s minSpeechSec)
    probs[20] = 0.92;
    probs[21] = 0.88;

    // Continuous commentary from 3.0s to 5.5s
    const sStart = Math.round(3.0 / frameSec);
    const sEnd = Math.round(5.5 / frameSec);
    for (let i = sStart; i < sEnd; i++) probs[i] = 0.85;

    const segs = buildSpeechSegmentsFromProbabilities(probs, {
      frameSec,
      durationSec: 10,
      maxSegmentSec: 24,
    });

    expect(segs).toHaveLength(1);
    expect(segs[0].startSec).toBeGreaterThanOrEqual(2.7);
    expect(segs[0].startSec).toBeLessThanOrEqual(3.05);
    expect(segs[0].endSec).toBeGreaterThanOrEqual(5.45);
    expect(segs[0].endSec).toBeLessThanOrEqual(5.8);
  });

  it('splits continuous long speech runs near the lowest-probability valley within maxSegmentSec', () => {
    const frameSec = 0.1;
    const probs = new Float32Array(300).fill(0.85); // 30s continuous speech
    // Insert a brief dip around 9.0s (within 65%-100% of maxSegmentSec=12s)
    probs[90] = 0.18;

    const segs = buildSpeechSegmentsFromProbabilities(probs, {
      frameSec,
      durationSec: 30,
      maxSegmentSec: 12,
    });

    expect(segs.length).toBeGreaterThanOrEqual(3);
    for (const seg of segs) {
      expect(seg.endSec - seg.startSec).toBeLessThanOrEqual(12.2);
    }
    expect(segs[0].endSec).toBeCloseTo(9.0, 1);
  });
});

describe('Long-video RAM & container memory advisor', () => {
  it('flags large MKV/MOV containers while keeping normal MP4 quiet', () => {
    const bigMkv = assessMediaImportMemoryRisk({
      name: 'match_full.mkv',
      size: 1800 * 1024 * 1024,
      type: 'video/x-matroska',
    });
    expect(bigMkv?.severity).toBe('warning');
    expect(bigMkv?.code).toBe('LARGE_NON_MP4_CONTAINER');

    const smallMov = assessMediaImportMemoryRisk({
      name: 'clip.mov',
      size: 80 * 1024 * 1024,
      type: 'video/quicktime',
    });
    expect(smallMov).toBeNull();

    const normalMp4 = assessMediaImportMemoryRisk({
      name: 'match.mp4',
      size: 1500 * 1024 * 1024,
      type: 'video/mp4',
    });
    expect(normalMp4).toBeNull();
  });

  it('warns when long MP4 exports cannot stream directly to disk and clears warning when StreamTarget is available', () => {
    const streamed = assessExportRamRisk({
      durationSec: 7200,
      resolution: '1080p',
      format: 'mp4',
      canStreamToDisk: true,
    });
    expect(streamed.willStreamToDisk).toBe(true);
    expect(streamed.needsWarning).toBe(false);

    const bufferedLong = assessExportRamRisk({
      durationSec: 3600,
      resolution: '1080p',
      format: 'mp4',
      canStreamToDisk: false,
      deviceMemoryGb: 8,
    });
    expect(bufferedLong.willStreamToDisk).toBe(false);
    expect(bufferedLong.needsWarning).toBe(true);
    expect(bufferedLong.severity).toBe('critical');
    expect(bufferedLong.estimatedMb).toBeGreaterThan(5000);
  });
});

describe('GPU worker audio upload encoding', () => {
  it('gracefully falls back to WAV when WebCodecs AudioEncoder is unavailable', async () => {
    const pcm = new Float32Array(16000 * 5); // 5 seconds
    const result = await encodePcm16kForGpuUpload(pcm, 16000);
    expect(result.codec).toBe('wav');
    expect(result.blob.type).toBe('audio/wav');
    expect(result.encodedBytes).toBe(44 + pcm.length * 2);
    expect(result.compressionRatio).toBe(1);
  });
});
