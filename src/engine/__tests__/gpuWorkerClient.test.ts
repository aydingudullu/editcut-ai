import { describe, expect, it, vi } from 'vitest';
import {
  activeSpeakerPath,
  gpuCan,
  gpuScenesToCutTimes,
  gpuTranscriptToCaptions,
  pcm16kToWavBlob,
  waitForGpuJob,
  type GpuJobView,
} from '../gpuWorkerClient';

const job = (status: GpuJobView['status'], extra: Partial<GpuJobView> = {}): GpuJobView => ({
  id: 'j',
  type: 'transcribe',
  status,
  progress: 0,
  attempts: 1,
  hasResult: status === 'done',
  hasArtifact: false,
  ...extra,
});

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('gpuWorkerClient', () => {
  it('maps a GPU transcript onto the timeline with speakers', () => {
    const { words, speakers } = gpuTranscriptToCaptions(
      {
        language: 'tr',
        duration: 4,
        speakers: ['spk_1', 'spk_2'],
        segments: [],
        words: [
          { start: 0, end: 0.5, text: ' Merhaba ', speaker: 'spk_2' },
          { start: 0.4, end: 0.45, text: 'dünya', speaker: 'spk_2' },
          { start: 1, end: 1.4, text: 'kahretsin', speaker: 'spk_1' },
          { start: 2, end: 2.2, text: '' },
        ],
      },
      {
        timelineStart: 10,
        clipSpeed: 2,
        idPrefix: 'w',
        isCensored: (t) => t === 'kahretsin',
        existingSpeakers: [{ id: 'spk_gpu_1', name: 'Ayşe', color: '#000' }],
      }
    );
    expect(words.map((w) => [w.text, w.startTime, w.speakerId, w.censored])).toEqual([
      ['Merhaba', 10, 'spk_gpu_1', false],
      ['dünya', 10.25, 'spk_gpu_1', false],
      ['kahretsin', 10.5, 'spk_gpu_2', true],
    ]);
    expect(words[1].endTime).toBeGreaterThan(words[1].startTime);
    expect(speakers.map((s) => s.name)).toEqual(['Ayşe', 'Konuşmacı 2']);
  });

  it('writes a valid 16-bit WAV header', async () => {
    const blob = pcm16kToWavBlob(new Float32Array([0, 1, -1, 0.5]));
    const v = new DataView(await blob.arrayBuffer());
    expect(blob.type).toBe('audio/wav');
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint32(40, true)).toBe(8);
    expect(v.getInt16(46, true)).toBe(32767);
    expect(v.getInt16(48, true)).toBe(-32768);
  });

  it('turns scenes and speaking faces into cuts and a camera path', () => {
    expect(gpuScenesToCutTimes({ engine: 'x', duration: 9, scenes: [{ start: 0, end: 3 }, { start: 3, end: 9 }] })).toEqual([3]);
    const path = activeSpeakerPath({
      engine: 'LR-ASD',
      fps: 25,
      tracks: [
        { id: 'a', samples: [{ t: 0, x: 0.1, y: 0.1, w: 0.1, h: 0.2, score: 1, speaking: true }, { t: 0.2, x: 0.1, y: 0.1, w: 0.1, h: 0.2, score: -1, speaking: false }] },
        { id: 'b', samples: [{ t: 0, x: 0.6, y: 0.1, w: 0.1, h: 0.2, score: 0.5, speaking: true }, { t: 0.2, x: 0.6, y: 0.1, w: 0.1, h: 0.2, score: 2, speaking: true }] },
      ],
    });
    expect(path.map((p) => [p.t, p.trackId])).toEqual([[0, 'a'], [0.2, 'b']]);
  });

  it('knows which job types a worker offers', () => {
    expect(gpuCan({ configured: true, online: true, capabilities: ['render'], workers: [] }, 'render')).toBe(true);
    expect(gpuCan({ configured: true, online: false, capabilities: ['render'], workers: [] }, 'render')).toBe(false);
    expect(gpuCan(null, 'transcribe')).toBe(false);
  });

  it('follows a job to its result and reports progress', async () => {
    const replies = [respond({ job: job('queued') }), respond({ job: job('running', { progress: 0.5 }) }), respond({ job: job('done'), result: { ok: 1 } })];
    const fetchImpl = vi.fn(async () => replies.shift()!);
    const seen: string[] = [];
    const out = await waitForGpuJob('j', { fetchImpl: fetchImpl as unknown as typeof fetch, intervalMs: 1, onProgress: (j) => seen.push(j.status) });
    expect(out.result).toEqual({ ok: 1 });
    expect(seen).toEqual(['queued', 'running', 'done']);
  });

  it('rides out network blips but stops on a failed job', async () => {
    const replies: Array<Response | Error> = [new Error('offline'), respond({}, 502), respond({ job: job('failed', { error: 'GPU out of memory' }) })];
    const fetchImpl = vi.fn(async () => {
      const r = replies.shift()!;
      if (r instanceof Error) throw r;
      return r;
    });
    await expect(waitForGpuJob('j', { fetchImpl: fetchImpl as unknown as typeof fetch, intervalMs: 1 })).rejects.toThrow('GPU out of memory');
  });

  it('cancels the job on the server when the caller aborts', async () => {
    const ctrl = new AbortController();
    const calls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(url)}`);
      return respond({});
    }) as unknown as typeof fetch;
    try {
      const fetchImpl = vi.fn(async () => {
        ctrl.abort();
        return respond({ job: job('running') });
      });
      await expect(
        waitForGpuJob('abc', { fetchImpl: fetchImpl as unknown as typeof fetch, intervalMs: 50, signal: ctrl.signal })
      ).rejects.toThrow();
      expect(calls).toContain('DELETE /api/gpu/jobs/abc');
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
