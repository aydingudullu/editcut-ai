/**
 * GPU job queue (Faz 2).
 *
 * The studio server keeps a small persistent queue. One or more Python GPU
 * workers (see /worker) *pull* jobs over HTTPS with a shared token, so a
 * worker can run on another machine behind NAT. Heavy models (WhisperX,
 * pyannote, LR-ASD, PySceneDetect, FFmpeg NVENC) live only in the worker.
 *
 * Client routes:  /api/gpu/*        (behind the studio login once it is on)
 * Worker routes:  /gpu-worker/*     (Authorization: Bearer GPU_WORKER_TOKEN)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';

export const GPU_JOB_TYPES = ['transcribe', 'diarize', 'scenes', 'active_speaker', 'render'] as const;
export type GpuJobType = (typeof GPU_JOB_TYPES)[number];
export type GpuJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface GpuJob {
  id: string;
  type: GpuJobType;
  status: GpuJobStatus;
  mediaId: string;
  options: Record<string, unknown>;
  ownerId?: string;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  maxAttempts: number;
  progress: number;
  stage?: string;
  workerId?: string;
  leaseUntil?: number;
  error?: string;
  hasResult?: boolean;
  hasArtifact?: boolean;
}

export interface GpuWorkerInfo {
  workerId: string;
  capabilities: GpuJobType[];
  gpu?: string;
  version?: string;
  lastSeen: number;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

// ----------------------------------------------------------------- validation

const WHISPER_MODELS = ['large-v3', 'large-v3-turbo', 'distil-large-v3', 'medium', 'small', 'base'] as const;
const LANG_RE = /^(auto|[a-z]{2,3})$/;
const MEDIA_ID_RE = /^[a-f0-9]{32}\.(wav|mp3|m4a|aac|ogg|flac|mp4|mov|m4v|webm|mkv)$/;
const JOB_ID_RE = /^[a-f0-9]{32}$/;
const WORKER_ID_RE = /^[\w.-]{1,64}$/;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const clampInt = (v: unknown, lo: number, hi: number) => {
  const n = num(v);
  return n === undefined ? undefined : Math.max(lo, Math.min(hi, Math.round(n)));
};

export function isMediaId(v: unknown): v is string {
  return typeof v === 'string' && MEDIA_ID_RE.test(v);
}

export function isJobId(v: unknown): v is string {
  return typeof v === 'string' && JOB_ID_RE.test(v);
}

/** Speaker count limits shared by transcribe (+diarize) and diarize. */
function speakerLimits(o: Record<string, unknown>): ValidationResult<{ minSpeakers?: number; maxSpeakers?: number }> {
  const minSpeakers = clampInt(o.minSpeakers, 1, 20);
  const maxSpeakers = clampInt(o.maxSpeakers, 1, 20);
  if (minSpeakers && maxSpeakers && minSpeakers > maxSpeakers) {
    return { ok: false, error: 'minSpeakers is larger than maxSpeakers.' };
  }
  return { ok: true, value: { ...(minSpeakers ? { minSpeakers } : {}), ...(maxSpeakers ? { maxSpeakers } : {}) } };
}

const MAX_RENDER_SEGMENTS = 500;
const MAX_CROP_KEYS = 20_000;
const MAX_ASS_BYTES = 2 * 1024 * 1024;

/**
 * Whitelists the options of a job. Unknown keys are dropped so nothing the
 * client sends reaches the worker's command line unchecked.
 */
export function validateJobOptions(type: GpuJobType, raw: unknown): ValidationResult<Record<string, unknown>> {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  switch (type) {
    case 'transcribe': {
      const language = typeof o.language === 'string' ? o.language.toLowerCase() : 'auto';
      if (!LANG_RE.test(language)) return { ok: false, error: 'Invalid language code.' };
      const model = typeof o.model === 'string' ? o.model : 'large-v3';
      if (!(WHISPER_MODELS as readonly string[]).includes(model)) return { ok: false, error: 'Unknown Whisper model.' };
      const sp = speakerLimits(o);
      if (!sp.ok) return sp;
      const initialPrompt =
        typeof o.initialPrompt === 'string' ? o.initialPrompt.replace(/[\u0000-\u001f]/g, ' ').slice(0, 400) : undefined;
      return {
        ok: true,
        value: {
          language,
          model,
          diarize: o.diarize === true,
          align: o.align !== false,
          ...sp.value,
          ...(initialPrompt ? { initialPrompt } : {}),
        },
      };
    }
    case 'diarize':
      return speakerLimits(o);
    case 'scenes': {
      const threshold = num(o.threshold);
      const minSceneSec = num(o.minSceneSec);
      return {
        ok: true,
        value: {
          threshold: threshold === undefined ? 27 : Math.max(5, Math.min(60, threshold)),
          minSceneSec: minSceneSec === undefined ? 0.6 : Math.max(0.2, Math.min(10, minSceneSec)),
        },
      };
    }
    case 'active_speaker': {
      const sampleFps = num(o.sampleFps);
      return { ok: true, value: { sampleFps: sampleFps === undefined ? 25 : Math.max(5, Math.min(30, sampleFps)) } };
    }
    case 'render':
      return validateRenderSpec(o);
  }
}

export interface RenderSpec {
  segments: Array<{ start: number; end: number }>;
  output: { width: number; height: number; fps: number; codec: 'h264' | 'hevc'; quality: number };
  crop?: { keyframes: Array<{ t: number; x: number; y: number; w: number; h: number }> };
  subtitlesAss?: string;
  loudnessLufs?: number;
}

export function validateRenderSpec(o: Record<string, unknown>): ValidationResult<Record<string, unknown>> {
  if (!Array.isArray(o.segments) || o.segments.length === 0 || o.segments.length > MAX_RENDER_SEGMENTS) {
    return { ok: false, error: `Render needs 1-${MAX_RENDER_SEGMENTS} segments.` };
  }
  const segments: RenderSpec['segments'] = [];
  for (const s of o.segments) {
    const start = num((s as Record<string, unknown>)?.start);
    const end = num((s as Record<string, unknown>)?.end);
    if (start === undefined || end === undefined || start < 0 || end - start < 0.04 || end > 86_400) {
      return { ok: false, error: 'Invalid render segment.' };
    }
    segments.push({ start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) });
  }
  const out = (o.output ?? {}) as Record<string, unknown>;
  const width = clampInt(out.width, 16, 3840) ?? 1080;
  const height = clampInt(out.height, 16, 3840) ?? 1920;
  const fps = clampInt(out.fps, 12, 60) ?? 30;
  const codec = out.codec === 'hevc' ? 'hevc' : 'h264';
  const quality = clampInt(out.quality, 14, 35) ?? 21;
  const spec: Record<string, unknown> = {
    segments,
    // Encoders want even sizes.
    output: { width: width - (width % 2), height: height - (height % 2), fps, codec, quality },
  };
  if (o.crop !== undefined) {
    const keys = (o.crop as Record<string, unknown>)?.keyframes;
    if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX_CROP_KEYS) {
      return { ok: false, error: 'Invalid crop keyframes.' };
    }
    const keyframes: NonNullable<RenderSpec['crop']>['keyframes'] = [];
    for (const k of keys) {
      const r = k as Record<string, unknown>;
      const t = num(r?.t);
      const x = num(r?.x);
      const y = num(r?.y);
      const w = num(r?.w);
      const h = num(r?.h);
      // Normalised 0..1 rectangle in the source frame.
      if ([t, x, y, w, h].some((v) => v === undefined)) return { ok: false, error: 'Invalid crop keyframe.' };
      if (w! <= 0.02 || h! <= 0.02 || x! < 0 || y! < 0 || x! + w! > 1.0001 || y! + h! > 1.0001 || t! < 0) {
        return { ok: false, error: 'Crop keyframe is outside the frame.' };
      }
      keyframes.push({ t: t!, x: x!, y: y!, w: w!, h: h! });
    }
    keyframes.sort((a, b) => a.t - b.t);
    spec.crop = { keyframes };
  }
  if (o.subtitlesAss !== undefined) {
    if (typeof o.subtitlesAss !== 'string' || Buffer.byteLength(o.subtitlesAss) > MAX_ASS_BYTES) {
      return { ok: false, error: 'Invalid subtitles.' };
    }
    if (!o.subtitlesAss.includes('[Script Info]')) return { ok: false, error: 'Subtitles must be ASS.' };
    spec.subtitlesAss = o.subtitlesAss;
  }
  const lufs = num(o.loudnessLufs);
  if (lufs !== undefined) spec.loudnessLufs = Math.max(-30, Math.min(-8, lufs));
  return { ok: true, value: spec };
}

// ---------------------------------------------------------------------- queue

export interface GpuQueueOptions {
  leaseMs?: number;
  maxAttempts?: number;
  workerOnlineMs?: number;
  /** Keep finished jobs this long. */
  retainMs?: number;
  maxJobs?: number;
  now?: () => number;
  persist?: (jobs: GpuJob[]) => void;
}

export class GpuJobQueue {
  readonly jobs = new Map<string, GpuJob>();
  readonly results = new Map<string, unknown>();
  readonly workers = new Map<string, GpuWorkerInfo>();
  private readonly leaseMs: number;
  private readonly maxAttempts: number;
  private readonly workerOnlineMs: number;
  private readonly retainMs: number;
  private readonly maxJobs: number;
  private readonly now: () => number;
  private readonly persist?: (jobs: GpuJob[]) => void;

  constructor(opts: GpuQueueOptions = {}, initial: GpuJob[] = []) {
    this.leaseMs = opts.leaseMs ?? 90_000;
    this.maxAttempts = opts.maxAttempts ?? 3;
    this.workerOnlineMs = opts.workerOnlineMs ?? 30_000;
    this.retainMs = opts.retainMs ?? 7 * 86_400_000;
    this.maxJobs = opts.maxJobs ?? 500;
    this.now = opts.now ?? Date.now;
    this.persist = opts.persist;
    for (const j of initial) this.jobs.set(j.id, j);
  }

  private save() {
    this.persist?.([...this.jobs.values()]);
  }

  private touch(job: GpuJob) {
    job.updatedAt = this.now();
  }

  enqueue(input: { type: GpuJobType; mediaId: string; options: Record<string, unknown>; ownerId?: string }): GpuJob {
    this.prune();
    const active = [...this.jobs.values()].filter((j) => j.status === 'queued' || j.status === 'running');
    if (active.length >= this.maxJobs) throw new Error('The GPU queue is full.');
    const t = this.now();
    const job: GpuJob = {
      id: crypto.randomBytes(16).toString('hex'),
      type: input.type,
      status: 'queued',
      mediaId: input.mediaId,
      options: input.options,
      ...(input.ownerId ? { ownerId: input.ownerId } : {}),
      createdAt: t,
      updatedAt: t,
      attempts: 0,
      maxAttempts: this.maxAttempts,
      progress: 0,
    };
    this.jobs.set(job.id, job);
    this.save();
    return job;
  }

  /** Requeues running jobs whose worker went quiet. */
  expireLeases() {
    const t = this.now();
    let changed = false;
    for (const job of this.jobs.values()) {
      if (job.status === 'running' && (job.leaseUntil ?? 0) < t) {
        changed = true;
        if (job.attempts >= job.maxAttempts) {
          job.status = 'failed';
          job.error = 'The GPU worker stopped responding.';
        } else {
          job.status = 'queued';
          job.stage = undefined;
          job.progress = 0;
        }
        job.workerId = undefined;
        job.leaseUntil = undefined;
        this.touch(job);
      }
    }
    if (changed) this.save();
  }

  seenWorker(info: Omit<GpuWorkerInfo, 'lastSeen'>) {
    this.workers.set(info.workerId, { ...info, lastSeen: this.now() });
  }

  onlineWorkers(): GpuWorkerInfo[] {
    const t = this.now();
    for (const [id, w] of this.workers) if (t - w.lastSeen > this.workerOnlineMs * 10) this.workers.delete(id);
    return [...this.workers.values()].filter((w) => t - w.lastSeen <= this.workerOnlineMs);
  }

  lease(workerId: string, capabilities: GpuJobType[]): GpuJob | null {
    this.expireLeases();
    const next = [...this.jobs.values()]
      .filter((j) => j.status === 'queued' && capabilities.includes(j.type))
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!next) return null;
    next.status = 'running';
    next.attempts += 1;
    next.workerId = workerId;
    next.leaseUntil = this.now() + this.leaseMs;
    next.error = undefined;
    next.hasArtifact = false;
    this.touch(next);
    this.save();
    return next;
  }

  private owned(id: string, workerId: string): GpuJob | { error: string; code: number } {
    const job = this.jobs.get(id);
    if (!job) return { error: 'Unknown job.', code: 404 };
    if (job.status === 'cancelled') return { error: 'The job was cancelled.', code: 409 };
    if (job.status !== 'running' || job.workerId !== workerId) {
      return { error: 'This worker does not hold the job.', code: 409 };
    }
    return job;
  }

  heartbeat(id: string, workerId: string, progress?: number, stage?: string) {
    const job = this.owned(id, workerId);
    if ('code' in job) return job;
    if (progress !== undefined && Number.isFinite(progress)) job.progress = Math.max(0, Math.min(1, progress));
    if (typeof stage === 'string') job.stage = stage.slice(0, 120);
    job.leaseUntil = this.now() + this.leaseMs;
    this.touch(job);
    return job;
  }

  complete(id: string, workerId: string, result: unknown) {
    const job = this.owned(id, workerId);
    if ('code' in job) return job;
    job.status = 'done';
    job.progress = 1;
    job.stage = undefined;
    job.leaseUntil = undefined;
    job.hasResult = true;
    this.results.set(id, result);
    this.touch(job);
    this.save();
    return job;
  }

  fail(id: string, workerId: string, error: string, retryable: boolean) {
    const job = this.owned(id, workerId);
    if ('code' in job) return job;
    job.error = error.slice(0, 500);
    job.leaseUntil = undefined;
    job.workerId = undefined;
    if (retryable && job.attempts < job.maxAttempts) {
      job.status = 'queued';
      job.progress = 0;
      job.stage = undefined;
    } else {
      job.status = 'failed';
    }
    this.touch(job);
    this.save();
    return job;
  }

  cancel(id: string) {
    const job = this.jobs.get(id);
    if (!job) return null;
    if (job.status === 'queued' || job.status === 'running') {
      job.status = 'cancelled';
      job.leaseUntil = undefined;
      this.touch(job);
      this.save();
    }
    return job;
  }

  /** Drops old finished jobs. Returns the ids that were dropped. */
  prune(): string[] {
    const t = this.now();
    const dropped: string[] = [];
    for (const job of this.jobs.values()) {
      const finished = job.status === 'done' || job.status === 'failed' || job.status === 'cancelled';
      if (finished && t - job.updatedAt > this.retainMs) dropped.push(job.id);
    }
    for (const id of dropped) {
      this.jobs.delete(id);
      this.results.delete(id);
    }
    if (dropped.length) this.save();
    return dropped;
  }

  /** Media still needed by a queued or running job. */
  mediaInUse(): Set<string> {
    return new Set(
      [...this.jobs.values()].filter((j) => j.status === 'queued' || j.status === 'running').map((j) => j.mediaId)
    );
  }
}

/** What a client may see of a job (no worker or lease internals). */
export function publicJob(job: GpuJob) {
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    progress: job.progress,
    stage: job.stage,
    error: job.error,
    attempts: job.attempts,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    hasResult: Boolean(job.hasResult),
    hasArtifact: Boolean(job.hasArtifact),
  };
}

// ---------------------------------------------------------------------- files

const MEDIA_TYPES: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/webm': 'webm',
  'audio/webm': 'webm',
  'video/x-matroska': 'mkv',
};

export function mediaExtensionFor(contentType: string | undefined): string | null {
  const base = (contentType ?? '').split(';')[0].trim().toLowerCase();
  return MEDIA_TYPES[base] ?? null;
}

class ByteLimit extends Transform {
  bytes = 0;
  constructor(private readonly max: number) {
    super();
  }
  _transform(chunk: Buffer, _enc: BufferEncoding, cb: (err?: Error | null, data?: Buffer) => void) {
    this.bytes += chunk.length;
    if (this.bytes > this.max) cb(Object.assign(new Error('too_large'), { code: 'TOO_LARGE' }));
    else cb(null, chunk);
  }
}

/** Streams a request body to `dir/name`, atomically, with a size cap. */
export async function saveStream(req: Request, dir: string, name: string, maxBytes: number): Promise<number> {
  fs.mkdirSync(dir, { recursive: true });
  const finalPath = path.join(dir, name);
  const tmp = `${finalPath}.${crypto.randomBytes(4).toString('hex')}.part`;
  const limit = new ByteLimit(maxBytes);
  try {
    await pipeline(req, limit, fs.createWriteStream(tmp, { flags: 'wx' }));
    fs.renameSync(tmp, finalPath);
    return limit.bytes;
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

function timingSafeEqualStr(a: string, b: string) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

// --------------------------------------------------------------------- routes

export interface GpuRoutesOptions {
  dataDir: string;
  workerToken?: string;
  maxMediaBytes?: number;
  maxArtifactBytes?: number;
  queue?: GpuJobQueue;
  /** Media without an active job is deleted after this long. */
  mediaTtlMs?: number;
}

type OwnedRequest = Request & { authUser?: { id?: number | string; role?: string } };

const ownerOf = (req: Request) => {
  const u = (req as OwnedRequest).authUser;
  return u?.id !== undefined ? String(u.id) : undefined;
};
const isAdmin = (req: Request) => (req as OwnedRequest).authUser?.role === 'admin';

/** Uploads made while signed in remember their owner in a small file beside the media. */
const OWNER_SUFFIX = '.owner';

function mayUseMedia(req: Request, mediaDir: string, mediaId: string): boolean {
  let owner: string;
  try {
    owner = fs.readFileSync(path.join(mediaDir, mediaId + OWNER_SUFFIX), 'utf8').trim();
  } catch {
    // No note: uploaded with login turned off, so there is no owner to protect.
    return true;
  }
  return isAdmin(req) || ownerOf(req) === owner;
}

function loadJobs(file: string): GpuJob[] {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(raw) ? (raw.filter((j) => j && isJobId(j.id)) as GpuJob[]) : [];
  } catch {
    return [];
  }
}

export function registerGpuRoutes(app: Express, opts: GpuRoutesOptions) {
  const root = path.join(opts.dataDir, 'gpu');
  const mediaDir = path.join(root, 'media');
  const resultDir = path.join(root, 'results');
  const artifactDir = path.join(root, 'artifacts');
  for (const d of [mediaDir, resultDir, artifactDir]) fs.mkdirSync(d, { recursive: true });
  const jobsFile = path.join(root, 'jobs.json');
  const maxMedia = opts.maxMediaBytes ?? 4 * 1024 ** 3;
  const maxArtifact = opts.maxArtifactBytes ?? 4 * 1024 ** 3;
  const mediaTtl = opts.mediaTtlMs ?? 24 * 3_600_000;
  const token = (opts.workerToken ?? '').trim();

  let saveTimer: NodeJS.Timeout | null = null;
  let unsaved: GpuJob[] | null = null;
  const save = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (!unsaved) return;
    const tmp = `${jobsFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(unsaved));
    fs.renameSync(tmp, jobsFile);
    unsaved = null;
  };
  const persist = (jobs: GpuJob[]) => {
    unsaved = jobs;
    if (saveTimer) return;
    saveTimer = setTimeout(save, 200);
    saveTimer.unref?.();
  };
  // Jobs that were running when the server stopped go back to the queue on the next lease.
  const queue = opts.queue ?? new GpuJobQueue({ persist }, loadJobs(jobsFile));

  const readResult = (id: string): unknown => {
    if (queue.results.has(id)) return queue.results.get(id);
    try {
      return JSON.parse(fs.readFileSync(path.join(resultDir, `${id}.json`), 'utf8'));
    } catch {
      return undefined;
    }
  };

  const sweep = () => {
    for (const id of queue.prune()) {
      fs.rmSync(path.join(resultDir, `${id}.json`), { force: true });
      fs.rmSync(path.join(artifactDir, `${id}.mp4`), { force: true });
    }
    const inUse = queue.mediaInUse();
    const t = Date.now();
    for (const f of fs.readdirSync(mediaDir)) {
      // Owner notes outlive nothing: drop one once its media is gone.
      if (f.endsWith(OWNER_SUFFIX)) {
        const media = f.slice(0, -OWNER_SUFFIX.length);
        if (isMediaId(media) && !fs.existsSync(path.join(mediaDir, media))) {
          fs.rmSync(path.join(mediaDir, f), { force: true });
        }
        continue;
      }
      if (!isMediaId(f) || inUse.has(f)) continue;
      try {
        if (t - fs.statSync(path.join(mediaDir, f)).mtimeMs > mediaTtl) fs.rmSync(path.join(mediaDir, f));
      } catch {
        /* already gone */
      }
    }
  };
  const sweeper = setInterval(sweep, 10 * 60_000);
  sweeper.unref?.();

  const visible = (req: Request, job: GpuJob | undefined): job is GpuJob => {
    if (!job) return false;
    const me = ownerOf(req);
    return !job.ownerId || job.ownerId === me || isAdmin(req);
  };

  // ---- client side ------------------------------------------------------
  const client = express.Router();
  const json = express.json({ limit: '4mb' });

  client.get('/status', (_req, res) => {
    const workers = queue.onlineWorkers();
    const capabilities = [...new Set(workers.flatMap((w) => w.capabilities))];
    res.json({
      configured: Boolean(token),
      online: workers.length > 0,
      capabilities,
      workers: workers.map((w) => ({ gpu: w.gpu, version: w.version, capabilities: w.capabilities })),
    });
  });

  client.post('/media', async (req, res) => {
    const ext = mediaExtensionFor(req.headers['content-type']);
    if (!ext) {
      res.status(415).json({ error: 'Upload an audio or video file.' });
      return;
    }
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxMedia) {
      res.status(413).json({ error: 'The file is too large for the GPU queue.' });
      return;
    }
    const mediaId = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    try {
      const bytes = await saveStream(req, mediaDir, mediaId, maxMedia);
      if (bytes === 0) {
        fs.rmSync(path.join(mediaDir, mediaId), { force: true });
        res.status(400).json({ error: 'The upload was empty.' });
        return;
      }
      const owner = ownerOf(req);
      if (owner !== undefined) fs.writeFileSync(path.join(mediaDir, mediaId + OWNER_SUFFIX), owner);
      res.json({ mediaId, bytes });
    } catch (err) {
      const tooLarge = (err as { code?: string }).code === 'TOO_LARGE';
      if (!res.headersSent) res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'The file is too large for the GPU queue.' : 'Upload failed.' });
    }
  });

  client.post('/jobs', json, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!(GPU_JOB_TYPES as readonly string[]).includes(body.type as string)) {
      res.status(400).json({ error: 'Unknown job type.' });
      return;
    }
    const type = body.type as GpuJobType;
    if (
      !isMediaId(body.mediaId) ||
      !fs.existsSync(path.join(mediaDir, body.mediaId)) ||
      !mayUseMedia(req, mediaDir, body.mediaId)
    ) {
      // Someone else's upload reads the same as a missing one.
      res.status(400).json({ error: 'Upload the media first.' });
      return;
    }
    const options = validateJobOptions(type, body.options);
    if (!options.ok) {
      res.status(400).json({ error: options.error });
      return;
    }
    try {
      const job = queue.enqueue({ type, mediaId: body.mediaId, options: options.value, ownerId: ownerOf(req) });
      // Keep the media alive while it is queued.
      fs.utimesSync(path.join(mediaDir, body.mediaId), new Date(), new Date());
      res.status(201).json({ job: publicJob(job) });
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : 'Queue error.' });
    }
  });

  client.get('/jobs', (req, res) => {
    queue.expireLeases();
    const jobs = [...queue.jobs.values()]
      .filter((j) => visible(req, j))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 100)
      .map(publicJob);
    res.json({ jobs });
  });

  client.get('/jobs/:id', (req, res) => {
    queue.expireLeases();
    const job = isJobId(req.params.id) ? queue.jobs.get(req.params.id) : undefined;
    if (!visible(req, job)) {
      res.status(404).json({ error: 'Unknown job.' });
      return;
    }
    const out: Record<string, unknown> = { job: publicJob(job) };
    if (job.status === 'done' && job.hasResult) out.result = readResult(job.id) ?? null;
    res.json(out);
  });

  client.delete('/jobs/:id', (req, res) => {
    const job = isJobId(req.params.id) ? queue.jobs.get(req.params.id) : undefined;
    if (!visible(req, job)) {
      res.status(404).json({ error: 'Unknown job.' });
      return;
    }
    res.json({ job: publicJob(queue.cancel(job.id)!) });
  });

  client.get('/jobs/:id/artifact', (req, res) => {
    const job = isJobId(req.params.id) ? queue.jobs.get(req.params.id) : undefined;
    if (!visible(req, job) || !job.hasArtifact) {
      res.status(404).json({ error: 'No rendered file.' });
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="clipcut-${job.id.slice(0, 8)}.mp4"`);
    res.sendFile(path.join(artifactDir, `${job.id}.mp4`));
  });

  app.use('/api/gpu', client);

  // ---- worker side ------------------------------------------------------
  const worker = express.Router();
  worker.use((req: Request, res: Response, next: NextFunction) => {
    if (!token) {
      res.status(503).json({ error: 'GPU_WORKER_TOKEN is not set on the server.' });
      return;
    }
    const header = req.headers.authorization ?? '';
    const presented = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!presented || !timingSafeEqualStr(presented, token)) {
      res.status(401).json({ error: 'Invalid worker token.' });
      return;
    }
    next();
  });
  const wjson = express.json({ limit: '64mb' });

  const workerIdOf = (req: Request) => {
    const id = req.headers['x-worker-id'];
    return typeof id === 'string' && WORKER_ID_RE.test(id) ? id : null;
  };

  worker.post('/lease', wjson, (req, res) => {
    const workerId = workerIdOf(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const caps = Array.isArray(body.capabilities)
      ? (body.capabilities.filter((c) => (GPU_JOB_TYPES as readonly string[]).includes(c as string)) as GpuJobType[])
      : [];
    if (!workerId || caps.length === 0) {
      res.status(400).json({ error: 'Send X-Worker-Id and capabilities.' });
      return;
    }
    queue.seenWorker({
      workerId,
      capabilities: caps,
      gpu: typeof body.gpu === 'string' ? body.gpu.slice(0, 80) : undefined,
      version: typeof body.version === 'string' ? body.version.slice(0, 32) : undefined,
    });
    const job = queue.lease(workerId, caps);
    if (!job) {
      res.status(204).end();
      return;
    }
    res.json({ job: { id: job.id, type: job.type, mediaId: job.mediaId, options: job.options, attempt: job.attempts } });
  });

  const withJob =
    (fn: (req: Request, res: Response, workerId: string, id: string) => void | Promise<void>) =>
    (req: Request, res: Response) => {
      const workerId = workerIdOf(req);
      if (!workerId || !isJobId(req.params.id)) {
        res.status(400).json({ error: 'Bad request.' });
        return;
      }
      return fn(req, res, workerId, req.params.id);
    };

  const reply = (res: Response, r: GpuJob | { error: string; code: number }) => {
    if ('code' in r) res.status(r.code).json({ error: r.error });
    else res.json({ ok: true, status: r.status });
  };

  worker.get(
    '/jobs/:id/media',
    withJob((_req, res, workerId, id) => {
      const job = queue.jobs.get(id);
      if (!job || job.status !== 'running' || job.workerId !== workerId) {
        res.status(409).json({ error: 'This worker does not hold the job.' });
        return;
      }
      res.sendFile(path.join(mediaDir, job.mediaId));
    })
  );

  worker.post(
    '/jobs/:id/progress',
    wjson,
    withJob((req, res, workerId, id) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      reply(res, queue.heartbeat(id, workerId, num(b.progress), typeof b.stage === 'string' ? b.stage : undefined));
    })
  );

  worker.post(
    '/jobs/:id/complete',
    wjson,
    withJob((req, res, workerId, id) => {
      const result = (req.body ?? {}).result;
      if (result === undefined || result === null || typeof result !== 'object') {
        res.status(400).json({ error: 'Send a result object.' });
        return;
      }
      const job = queue.jobs.get(id);
      if (job?.type === 'render' && !job.hasArtifact) {
        res.status(400).json({ error: 'Upload the rendered file first.' });
        return;
      }
      const r = queue.complete(id, workerId, result);
      if (!('code' in r)) {
        fs.writeFileSync(path.join(resultDir, `${id}.json`), JSON.stringify(result));
        queue.results.delete(id); // served from disk from now on
      }
      reply(res, r);
    })
  );

  worker.post(
    '/jobs/:id/fail',
    wjson,
    withJob((req, res, workerId, id) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const error = typeof b.error === 'string' && b.error.trim() ? b.error : 'The GPU worker failed.';
      reply(res, queue.fail(id, workerId, error, b.retryable === true));
    })
  );

  worker.put(
    '/jobs/:id/artifact',
    withJob(async (req, res, workerId, id) => {
      const job = queue.jobs.get(id);
      if (!job || job.status !== 'running' || job.workerId !== workerId || job.type !== 'render') {
        res.status(409).json({ error: 'This worker does not hold a render job with this id.' });
        return;
      }
      if (mediaExtensionFor(req.headers['content-type']) !== 'mp4') {
        res.status(415).json({ error: 'Rendered files are MP4.' });
        return;
      }
      try {
        await saveStream(req, artifactDir, `${id}.mp4`, maxArtifact);
        job.hasArtifact = true;
        res.json({ ok: true });
      } catch (err) {
        const tooLarge = (err as { code?: string }).code === 'TOO_LARGE';
        if (!res.headersSent) res.status(tooLarge ? 413 : 400).json({ error: 'Artifact upload failed.' });
      }
    })
  );

  app.use('/gpu-worker', worker);

  const close = () => {
    clearInterval(sweeper);
    // Write now what the delayed save still holds, so nothing touches the disk after closing.
    save();
  };
  return { queue, sweep, close };
}
