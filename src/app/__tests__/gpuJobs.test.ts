import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GpuJobQueue,
  mediaExtensionFor,
  registerGpuRoutes,
  validateJobOptions,
  validateRenderSpec,
} from '../../../server/gpuJobs';

describe('GPU job options', () => {
  it('whitelists transcribe options', () => {
    const r = validateJobOptions('transcribe', { language: 'TR', model: 'large-v3', diarize: true, minSpeakers: 2, maxSpeakers: 4, junk: '$(rm -rf /)' });
    expect(r).toEqual({ ok: true, value: { language: 'tr', model: 'large-v3', diarize: true, align: true, minSpeakers: 2, maxSpeakers: 4 } });
    expect(validateJobOptions('transcribe', { language: 'tr;ls' }).ok).toBe(false);
    expect(validateJobOptions('transcribe', { model: '../../etc' }).ok).toBe(false);
    expect(validateJobOptions('transcribe', { minSpeakers: 5, maxSpeakers: 2 }).ok).toBe(false);
  });

  it('clamps scene and speaker options', () => {
    expect(validateJobOptions('scenes', { threshold: 900, minSceneSec: -1 })).toEqual({ ok: true, value: { threshold: 60, minSceneSec: 0.2 } });
    expect(validateJobOptions('active_speaker', {})).toEqual({ ok: true, value: { sampleFps: 25 } });
  });

  it('checks render specs', () => {
    const ok = validateRenderSpec({
      segments: [{ start: 1, end: 4 }],
      output: { width: 1081, height: 1920, fps: 30, codec: 'h264', quality: 99 },
      crop: { keyframes: [{ t: 2, x: 0.1, y: 0, w: 0.3, h: 1 }, { t: 0, x: 0, y: 0, w: 0.3, h: 1 }] },
      subtitlesAss: '[Script Info]\n',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect((ok.value.output as { width: number; quality: number }).width).toBe(1080);
      expect((ok.value.output as { quality: number }).quality).toBe(35);
      expect((ok.value.crop as { keyframes: Array<{ t: number }> }).keyframes[0].t).toBe(0);
    }
    expect(validateRenderSpec({ segments: [] }).ok).toBe(false);
    expect(validateRenderSpec({ segments: [{ start: 3, end: 2 }] }).ok).toBe(false);
    expect(validateRenderSpec({ segments: [{ start: 0, end: 2 }], crop: { keyframes: [{ t: 0, x: 0.9, y: 0, w: 0.3, h: 1 }] } }).ok).toBe(false);
    expect(validateRenderSpec({ segments: [{ start: 0, end: 2 }], subtitlesAss: 'not ass' }).ok).toBe(false);
  });

  it('maps upload types', () => {
    expect(mediaExtensionFor('audio/wav')).toBe('wav');
    expect(mediaExtensionFor('video/mp4; codecs=avc1')).toBe('mp4');
    expect(mediaExtensionFor('text/html')).toBeNull();
    expect(mediaExtensionFor(undefined)).toBeNull();
  });
});

describe('GpuJobQueue', () => {
  const setup = () => {
    let t = 1000;
    const q = new GpuJobQueue({ leaseMs: 100, maxAttempts: 2, now: () => t });
    return { q, tick: (ms: number) => (t += ms) };
  };

  it('leases the oldest job the worker can run', () => {
    const { q, tick } = setup();
    const a = q.enqueue({ type: 'render', mediaId: 'm', options: {} });
    tick(1);
    const b = q.enqueue({ type: 'transcribe', mediaId: 'm', options: {} });
    expect(q.lease('w1', ['transcribe'])?.id).toBe(b.id);
    expect(q.lease('w1', ['transcribe'])).toBeNull();
    expect(q.lease('w2', ['render', 'transcribe'])?.id).toBe(a.id);
  });

  it('requeues a job whose worker went quiet, then fails it after the last attempt', () => {
    const { q, tick } = setup();
    const job = q.enqueue({ type: 'scenes', mediaId: 'm', options: {} });
    q.lease('w1', ['scenes']);
    tick(50);
    expect('code' in q.heartbeat(job.id, 'w1', 0.4, 'x')).toBe(false);
    tick(120);
    q.expireLeases();
    expect(job.status).toBe('queued');
    expect(q.lease('w2', ['scenes'])?.attempts).toBe(2);
    // The old worker lost the job and can no longer report on it.
    expect(q.complete(job.id, 'w1', {})).toMatchObject({ code: 409 });
    tick(200);
    q.expireLeases();
    expect(job.status).toBe('failed');
  });

  it('retries retryable failures only while attempts remain', () => {
    const { q } = setup();
    const job = q.enqueue({ type: 'render', mediaId: 'm', options: {} });
    q.lease('w', ['render']);
    q.fail(job.id, 'w', 'oom', true);
    expect(job.status).toBe('queued');
    q.lease('w', ['render']);
    q.fail(job.id, 'w', 'oom', true);
    expect(job.status).toBe('failed');
    const other = q.enqueue({ type: 'render', mediaId: 'm', options: {} });
    q.lease('w', ['render']);
    q.fail(other.id, 'w', 'bad input', false);
    expect(other.status).toBe('failed');
  });

  it('tells a worker when its job was cancelled', () => {
    const { q } = setup();
    const job = q.enqueue({ type: 'render', mediaId: 'm', options: {} });
    q.lease('w', ['render']);
    q.cancel(job.id);
    expect(q.heartbeat(job.id, 'w', 0.5)).toMatchObject({ code: 409 });
    expect(q.complete(job.id, 'w', {})).toMatchObject({ code: 409 });
    expect(job.status).toBe('cancelled');
  });

  it('prunes old finished jobs and reports media still in use', () => {
    let t = 0;
    const q = new GpuJobQueue({ retainMs: 10, now: () => t });
    const done = q.enqueue({ type: 'scenes', mediaId: 'a', options: {} });
    q.enqueue({ type: 'scenes', mediaId: 'b', options: {} });
    q.lease('w', ['scenes']);
    q.complete(done.id, 'w', { scenes: [] });
    t = 100;
    expect(q.prune()).toEqual([done.id]);
    expect([...q.mediaInUse()]).toEqual(['b']);
  });
});

describe('GPU routes', () => {
  const TOKEN = 'test-worker-token';
  let base = '';
  let dir = '';
  let close: () => void = () => {};
  let server: ReturnType<express.Express['listen']>;
  let user: { id: number; role: string } | undefined;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipcut-gpu-'));
    const app = express();
    app.use((req, _res, next) => {
      if (user) (req as unknown as { authUser: typeof user }).authUser = user;
      next();
    });
    const gpu = registerGpuRoutes(app, { dataDir: dir, workerToken: TOKEN, maxMediaBytes: 1024 * 1024 });
    close = gpu.close;
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    close();
    server?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const workerHeaders = (extra: Record<string, string> = {}) => ({
    Authorization: `Bearer ${TOKEN}`,
    'X-Worker-Id': 'test-gpu-1',
    'Content-Type': 'application/json',
    ...extra,
  });

  it('runs a transcribe job from upload to result', async () => {
    user = { id: 7, role: 'user' };
    const wav = Buffer.alloc(2048, 1);
    const up = await fetch(`${base}/api/gpu/media`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav });
    expect(up.status).toBe(200);
    const { mediaId } = (await up.json()) as { mediaId: string };
    expect(mediaId).toMatch(/^[a-f0-9]{32}\.wav$/);

    const created = await fetch(`${base}/api/gpu/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'transcribe', mediaId, options: { language: 'tr', diarize: true } }),
    });
    expect(created.status).toBe(201);
    const { job } = (await created.json()) as { job: { id: string; status: string } };
    expect(job.status).toBe('queued');

    const status0 = (await (await fetch(`${base}/api/gpu/status`)).json()) as { online: boolean };
    expect(status0.online).toBe(false);

    const lease = await fetch(`${base}/gpu-worker/lease`, {
      method: 'POST',
      headers: workerHeaders(),
      body: JSON.stringify({ capabilities: ['transcribe', 'bogus'], gpu: 'RTX 4090' }),
    });
    const leased = (await lease.json()) as { job: { id: string; options: Record<string, unknown> } };
    expect(leased.job.id).toBe(job.id);
    expect(leased.job.options).toMatchObject({ language: 'tr', diarize: true });

    const status1 = (await (await fetch(`${base}/api/gpu/status`)).json()) as { online: boolean; capabilities: string[] };
    expect(status1).toMatchObject({ online: true, capabilities: ['transcribe'] });

    const media = await fetch(`${base}/gpu-worker/jobs/${job.id}/media`, { headers: workerHeaders() });
    expect(Buffer.from(await media.arrayBuffer()).equals(wav)).toBe(true);

    await fetch(`${base}/gpu-worker/jobs/${job.id}/progress`, {
      method: 'POST',
      headers: workerHeaders(),
      body: JSON.stringify({ progress: 0.5, stage: 'Transcribing' }),
    });
    const mid = (await (await fetch(`${base}/api/gpu/jobs/${job.id}`)).json()) as { job: { progress: number; stage: string } };
    expect(mid.job).toMatchObject({ progress: 0.5, stage: 'Transcribing' });

    const result = { language: 'tr', words: [{ start: 0, end: 0.4, text: 'Merhaba', speaker: 'spk_1' }] };
    const done = await fetch(`${base}/gpu-worker/jobs/${job.id}/complete`, {
      method: 'POST',
      headers: workerHeaders(),
      body: JSON.stringify({ result }),
    });
    expect(done.status).toBe(200);
    const fin = (await (await fetch(`${base}/api/gpu/jobs/${job.id}`)).json()) as { job: { status: string }; result: unknown };
    expect(fin.job.status).toBe('done');
    expect(fin.result).toEqual(result);

    // Another account can't see it; an admin can.
    user = { id: 8, role: 'user' };
    expect((await fetch(`${base}/api/gpu/jobs/${job.id}`)).status).toBe(404);
    expect(((await (await fetch(`${base}/api/gpu/jobs`)).json()) as { jobs: unknown[] }).jobs).toHaveLength(0);
    user = { id: 1, role: 'admin' };
    expect((await fetch(`${base}/api/gpu/jobs/${job.id}`)).status).toBe(200);
    user = undefined;
  });

  it("does not start jobs on another account's upload", async () => {
    user = { id: 21, role: 'user' };
    const up = await fetch(`${base}/api/gpu/media`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(512, 2) });
    const { mediaId } = (await up.json()) as { mediaId: string };
    const start = () =>
      fetch(`${base}/api/gpu/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'scenes', mediaId, options: {} }),
      });
    user = { id: 22, role: 'user' };
    const other = await start();
    expect(other.status).toBe(400);
    expect(((await other.json()) as { error: string }).error).toBe('Upload the media first.');
    user = { id: 21, role: 'user' };
    const own = await start();
    expect(own.status).toBe(201);
    user = { id: 1, role: 'admin' };
    const admin = await start();
    expect(admin.status).toBe(201);
    // Leave the queue empty for the next tests.
    for (const r of [own, admin]) {
      const { job } = (await r.json()) as { job: { id: string } };
      expect((await fetch(`${base}/api/gpu/jobs/${job.id}`, { method: 'DELETE' })).status).toBe(200);
    }
    user = undefined;
  });

  it('refuses bad uploads and unknown media', async () => {
    expect((await fetch(`${base}/api/gpu/media`, { method: 'POST', headers: { 'Content-Type': 'text/html' }, body: '<x>' })).status).toBe(415);
    const big = await fetch(`${base}/api/gpu/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'video/mp4' },
      body: Buffer.alloc(2 * 1024 * 1024),
    });
    expect(big.status).toBe(413);
    expect(fs.readdirSync(path.join(dir, 'gpu', 'media')).some((f) => f.endsWith('.part'))).toBe(false);
    const bad = await fetch(`${base}/api/gpu/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'scenes', mediaId: '../../etc/passwd' }),
    });
    expect(bad.status).toBe(400);
  });

  it('guards the worker routes with the token', async () => {
    const noToken = await fetch(`${base}/gpu-worker/lease`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(noToken.status).toBe(401);
    const wrong = await fetch(`${base}/gpu-worker/lease`, {
      method: 'POST',
      headers: workerHeaders({ Authorization: 'Bearer nope' }),
      body: JSON.stringify({ capabilities: ['scenes'] }),
    });
    expect(wrong.status).toBe(401);
    const idle = await fetch(`${base}/gpu-worker/lease`, {
      method: 'POST',
      headers: workerHeaders(),
      body: JSON.stringify({ capabilities: ['scenes'] }),
    });
    expect(idle.status).toBe(204);
  });

  it('needs the rendered file before a render job completes, then serves it', async () => {
    const up = await fetch(`${base}/api/gpu/media`, { method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: Buffer.alloc(64, 2) });
    const { mediaId } = (await up.json()) as { mediaId: string };
    const created = await fetch(`${base}/api/gpu/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'render', mediaId, options: { segments: [{ start: 0, end: 2 }] } }),
    });
    const { job } = (await created.json()) as { job: { id: string } };
    await fetch(`${base}/gpu-worker/lease`, { method: 'POST', headers: workerHeaders(), body: JSON.stringify({ capabilities: ['render'] }) });
    const early = await fetch(`${base}/gpu-worker/jobs/${job.id}/complete`, {
      method: 'POST',
      headers: workerHeaders(),
      body: JSON.stringify({ result: { encoder: 'libx264' } }),
    });
    expect(early.status).toBe(400);
    const put = await fetch(`${base}/gpu-worker/jobs/${job.id}/artifact`, {
      method: 'PUT',
      headers: workerHeaders({ 'Content-Type': 'video/mp4' }),
      body: Buffer.from('fake-mp4-bytes'),
    });
    expect(put.status).toBe(200);
    await fetch(`${base}/gpu-worker/jobs/${job.id}/complete`, {
      method: 'POST',
      headers: workerHeaders(),
      body: JSON.stringify({ result: { encoder: 'libx264' } }),
    });
    const file = await fetch(`${base}/api/gpu/jobs/${job.id}/artifact`);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe('fake-mp4-bytes');
  });

  it('closes worker routes when no token is configured', async () => {
    const app = express();
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'clipcut-gpu-'));
    const gpu = registerGpuRoutes(app, { dataDir: d });
    const srv = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const res = await fetch(`${url}/gpu-worker/lease`, { method: 'POST', headers: { Authorization: 'Bearer x' } });
    expect(res.status).toBe(503);
    const st = (await (await fetch(`${url}/api/gpu/status`)).json()) as { configured: boolean };
    expect(st.configured).toBe(false);
    gpu.close();
    srv.close();
    fs.rmSync(d, { recursive: true, force: true });
  });

  it('writes every queued job when it closes, and nothing after that', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'clipcut-gpu-'));
    const gpu = registerGpuRoutes(express(), { dataDir: d, workerToken: TOKEN });
    const file = path.join(d, 'gpu', 'jobs.json');
    gpu.queue.enqueue({ type: 'scenes', mediaId: 'a'.repeat(32), options: {} });
    gpu.queue.enqueue({ type: 'scenes', mediaId: 'b'.repeat(32), options: {} });
    gpu.close();
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toHaveLength(2);
    fs.rmSync(file);
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(fs.existsSync(file)).toBe(false);
    fs.rmSync(d, { recursive: true, force: true });
  });
});
