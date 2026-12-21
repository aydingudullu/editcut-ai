/**
 * Client for the studio server's GPU queue (/api/gpu). The heavy models run in
 * a separate Python worker; this side uploads media, starts jobs, follows them
 * and turns results into studio data (captions, speakers, scenes, face tracks).
 */
import type { CaptionWord, SpeakerProfile } from '../types/studio';

export type GpuJobType = 'transcribe' | 'diarize' | 'scenes' | 'active_speaker' | 'render';
export type GpuJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface GpuStatus {
  configured: boolean;
  online: boolean;
  capabilities: GpuJobType[];
  workers: Array<{ gpu?: string; version?: string; capabilities: GpuJobType[] }>;
}

export interface GpuJobView {
  id: string;
  type: GpuJobType;
  status: GpuJobStatus;
  progress: number;
  stage?: string;
  error?: string;
  attempts: number;
  hasResult: boolean;
  hasArtifact: boolean;
}

export interface GpuTranscriptResult {
  language: string;
  duration: number;
  model?: string;
  aligned?: boolean;
  speakers: string[];
  segments: Array<{ start: number; end: number; text: string }>;
  words: Array<{ start: number; end: number; text: string; prob?: number; speaker?: string }>;
  warnings?: string[];
}

export interface GpuScenesResult {
  engine: string;
  duration: number;
  scenes: Array<{ start: number; end: number }>;
}

export interface GpuActiveSpeakerResult {
  engine: string;
  fps: number;
  tracks: Array<{
    id: string;
    samples: Array<{ t: number; x: number; y: number; w: number; h: number; score: number; speaking: boolean }>;
  }>;
}

const OFFLINE: GpuStatus = { configured: false, online: false, capabilities: [], workers: [] };

async function errorOf(resp: Response): Promise<string> {
  try {
    const data = (await resp.json()) as { error?: string };
    return data.error || `HTTP ${resp.status}`;
  } catch {
    return `HTTP ${resp.status}`;
  }
}

export async function fetchGpuStatus(signal?: AbortSignal): Promise<GpuStatus> {
  try {
    const resp = await fetch('/api/gpu/status', { signal });
    if (!resp.ok) return OFFLINE;
    const data = (await resp.json()) as Partial<GpuStatus>;
    return {
      configured: Boolean(data.configured),
      online: Boolean(data.online),
      capabilities: Array.isArray(data.capabilities) ? data.capabilities : [],
      workers: Array.isArray(data.workers) ? data.workers : [],
    };
  } catch {
    return OFFLINE;
  }
}

export function gpuCan(status: GpuStatus | null | undefined, type: GpuJobType): boolean {
  return Boolean(status?.online && status.capabilities.includes(type));
}

export async function uploadGpuMedia(body: Blob, signal?: AbortSignal): Promise<string> {
  const type = body.type || 'application/octet-stream';
  const resp = await fetch('/api/gpu/media', { method: 'POST', headers: { 'Content-Type': type }, body, signal });
  if (!resp.ok) throw new Error(await errorOf(resp));
  return ((await resp.json()) as { mediaId: string }).mediaId;
}

export async function submitGpuJob(
  type: GpuJobType,
  mediaId: string,
  options: Record<string, unknown> = {},
  signal?: AbortSignal
): Promise<GpuJobView> {
  const resp = await fetch('/api/gpu/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, mediaId, options }),
    signal,
  });
  if (!resp.ok) throw new Error(await errorOf(resp));
  return ((await resp.json()) as { job: GpuJobView }).job;
}

export async function cancelGpuJob(id: string): Promise<void> {
  await fetch(`/api/gpu/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined);
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });

/**
 * Follows a job until it finishes. Aborting the signal cancels the job on the
 * server too, so the GPU is freed.
 */
export async function waitForGpuJob<T = unknown>(
  id: string,
  opts: { signal?: AbortSignal; onProgress?: (job: GpuJobView) => void; intervalMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<{ job: GpuJobView; result: T }> {
  const f = opts.fetchImpl ?? fetch;
  let delay = opts.intervalMs ?? 1500;
  let misses = 0;
  try {
    for (;;) {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      let resp: Response | null = null;
      try {
        resp = await f(`/api/gpu/jobs/${encodeURIComponent(id)}`, { signal: opts.signal });
      } catch (err) {
        if ((err as { name?: string }).name === 'AbortError') throw err;
        resp = null;
      }
      if (resp && resp.status === 404) throw new Error('The GPU job is gone from the server.');
      if (resp && resp.ok) {
        misses = 0;
        const data = (await resp.json()) as { job: GpuJobView; result?: T };
        opts.onProgress?.(data.job);
        if (data.job.status === 'done') return { job: data.job, result: data.result as T };
        if (data.job.status === 'failed') throw new Error(data.job.error || 'The GPU job failed.');
        if (data.job.status === 'cancelled') throw new Error('The GPU job was cancelled.');
      } else if (++misses > 20) {
        throw new Error('Lost contact with the server while waiting for the GPU job.');
      }
      await sleep(delay, opts.signal);
      delay = Math.min(5000, delay * 1.15);
    }
  } catch (err) {
    if ((err as { name?: string }).name === 'AbortError') void cancelGpuJob(id);
    throw err;
  }
}

/** 16-bit mono WAV from 16 kHz float samples (what the speech models want). */
export function pcm16kToWavBlob(pcm: Float32Array, sampleRate = 16000): Blob {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + pcm.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export interface EncodedGpuAudio {
  blob: Blob;
  codec: 'opus' | 'wav';
  rawBytes: number;
  encodedBytes: number;
  compressionRatio: number;
}

/**
 * Compresses 16 kHz mono PCM to Opus inside WebM using WebCodecs offline encoding
 * (via mediabunny) before uploading to `/api/gpu/media`. Shrinks a 2-hour match
 * from ~230 MB WAV down to ~22-30 MB Opus (~8-10x smaller), and transparently
 * falls back to WAV if Opus WebCodecs encoding is unavailable or slower/larger.
 */
export async function encodePcm16kForGpuUpload(
  pcm: Float32Array,
  sampleRate = 16000,
  opts: { bitrate?: number; signal?: AbortSignal } = {}
): Promise<EncodedGpuAudio> {
  const rawBytes = 44 + pcm.length * 2;
  const wavFallback = (): EncodedGpuAudio => {
    const blob = pcm16kToWavBlob(pcm, sampleRate);
    return {
      blob,
      codec: 'wav',
      rawBytes,
      encodedBytes: blob.size,
      compressionRatio: 1,
    };
  };

  // Very short clips (< 3 s) do not benefit from Opus container overhead.
  if (pcm.length < sampleRate * 3 || typeof AudioEncoder === 'undefined') {
    return wavFallback();
  }

  const bitrate = opts.bitrate ?? 32_000;

  try {
    const mb = await import('mediabunny');
    let encodeRate = sampleRate;
    let supported = await mb.canEncodeAudio('opus', {
      numberOfChannels: 1,
      sampleRate: encodeRate,
      bitrate,
    });
    if (!supported && sampleRate === 16000) {
      encodeRate = 48000;
      supported = await mb.canEncodeAudio('opus', {
        numberOfChannels: 1,
        sampleRate: encodeRate,
        bitrate,
      });
    }
    if (!supported) {
      return wavFallback();
    }

    const target = new mb.BufferTarget();
    const output = new mb.Output({
      format: new mb.WebMOutputFormat(),
      target,
    });
    const source = new mb.AudioSampleSource({
      codec: 'opus',
      bitrate,
    });
    output.addAudioTrack(source);
    await output.start();

    const chunkSamples = sampleRate; // 1 second of 16 kHz PCM per chunk
    const upsample3x = encodeRate === 48000 && sampleRate === 16000;

    for (let offset = 0; offset < pcm.length; offset += chunkSamples) {
      if (opts.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const end = Math.min(pcm.length, offset + chunkSamples);
      const srcSlice = pcm.subarray(offset, end);
      let data: Float32Array;
      if (upsample3x) {
        data = new Float32Array(srcSlice.length * 3);
        for (let i = 0; i < srcSlice.length; i++) {
          const cur = srcSlice[i];
          const next = i + 1 < srcSlice.length ? srcSlice[i + 1] : cur;
          const base = i * 3;
          data[base] = cur;
          data[base + 1] = cur + (next - cur) / 3;
          data[base + 2] = cur + ((next - cur) * 2) / 3;
        }
      } else {
        data = new Float32Array(srcSlice);
      }

      const sample = new mb.AudioSample({
        format: 'f32',
        sampleRate: encodeRate,
        numberOfChannels: 1,
        timestamp: offset / sampleRate,
        data,
      });
      await source.add(sample);
      sample.close();
    }

    source.close();
    await output.finalize();

    const encodedBuffer = target.buffer;
    if (!encodedBuffer || encodedBuffer.byteLength === 0 || encodedBuffer.byteLength >= rawBytes * 0.9) {
      return wavFallback();
    }

    const blob = new Blob([encodedBuffer], { type: 'audio/webm;codecs=opus' });
    return {
      blob,
      codec: 'opus',
      rawBytes,
      encodedBytes: blob.size,
      compressionRatio: Number((rawBytes / Math.max(1, blob.size)).toFixed(2)),
    };
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') throw err;
    console.warn('[gpu-audio] Opus encoding unavailable, falling back to WAV:', err);
    return wavFallback();
  }
}

const SPEAKER_COLORS = ['#E5A93C', '#2FB37E', '#38BDF8', '#A78BFA', '#F472B6', '#FB923C'];

/**
 * Words on the timeline: audio time is divided by the clip speed and shifted to
 * where the clip starts. Speakers become studio speaker profiles.
 */
export function gpuTranscriptToCaptions(
  result: GpuTranscriptResult,
  opts: {
    timelineStart: number;
    clipSpeed?: number;
    idPrefix?: string;
    lang?: 'tr' | 'en';
    isCensored?: (text: string) => boolean;
    existingSpeakers?: SpeakerProfile[];
  }
): { words: CaptionWord[]; speakers: SpeakerProfile[] } {
  const speed = Math.max(0.25, opts.clipSpeed ?? 1);
  const prefix = opts.idPrefix ?? `w_gpu_${Date.now()}`;
  const speakerIds = new Map<string, string>();
  const speakers: SpeakerProfile[] = [];
  const existing = opts.existingSpeakers ?? [];
  const label = (n: number) => (opts.lang === 'en' ? `Speaker ${n}` : `Konuşmacı ${n}`);
  const speakerFor = (raw: string | undefined) => {
    if (!raw) return undefined;
    let id = speakerIds.get(raw);
    if (!id) {
      const n = speakerIds.size + 1;
      id = `spk_gpu_${n}`;
      speakerIds.set(raw, id);
      // Keep names and voices the user already set for the same speaker id.
      const prev = existing.find((s) => s.id === id);
      speakers.push(prev ?? { id, name: label(n), color: SPEAKER_COLORS[(n - 1) % SPEAKER_COLORS.length] });
    }
    return id;
  };
  const words: CaptionWord[] = [];
  let prevEnd = opts.timelineStart;
  (result.words ?? []).forEach((w, i) => {
    const text = String(w.text ?? '').trim();
    const s = Number(w.start);
    const e = Number(w.end);
    if (!text || !Number.isFinite(s) || !Number.isFinite(e)) return;
    const start = Number(Math.max(prevEnd, opts.timelineStart + s / speed).toFixed(3));
    const end = Number(Math.max(start + 0.05, opts.timelineStart + e / speed).toFixed(3));
    prevEnd = end;
    const speakerId = speakerFor(w.speaker);
    words.push({
      id: `${prefix}_${i}`,
      text,
      startTime: start,
      endTime: end,
      censored: opts.isCensored ? opts.isCensored(text) : false,
      ...(speakerId ? { speakerId } : {}),
    });
  });
  return { words, speakers };
}

/** Scene boundaries (source seconds) as cut times, without 0 and the end. */
export function gpuScenesToCutTimes(result: GpuScenesResult): number[] {
  return (result.scenes ?? []).slice(1).map((s) => s.start);
}

/**
 * The speaking face at each sample time: the track with the highest positive
 * score. Gives a camera path the face tracker can follow.
 */
export function activeSpeakerPath(
  result: GpuActiveSpeakerResult
): Array<{ t: number; x: number; y: number; w: number; h: number; trackId: string }> {
  const byTime = new Map<number, { score: number; trackId: string; x: number; y: number; w: number; h: number }>();
  for (const tr of result.tracks ?? []) {
    for (const s of tr.samples) {
      if (!s.speaking) continue;
      const key = Math.round(s.t * 1000);
      const cur = byTime.get(key);
      if (!cur || s.score > cur.score) byTime.set(key, { score: s.score, trackId: tr.id, x: s.x, y: s.y, w: s.w, h: s.h });
    }
  }
  return [...byTime.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, v]) => ({ t: k / 1000, x: v.x, y: v.y, w: v.w, h: v.h, trackId: v.trackId }));
}
