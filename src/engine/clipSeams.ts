// Transitions between two clips that touch. A clip that dissolves, wipes or
// slides in needs the previous scene underneath, or the picture passes through
// black. These rules decide where that happens; the compositor draws it and
// SeamFrameCache supplies the previous clip's last picture.
import type { MediaAsset, TimelineClip, TransitionType } from '../types/studio';
import { clipSourceTime } from './faceTrackingEngine';
import { seekVideoAndWait } from './playbackSync';

/** Clips closer than this count as touching. */
const TOUCH_SEC = 0.05;
/** The held picture is taken a little before the end, where a frame always exists. */
const HOLD_BEFORE_END_SEC = 0.04;

/** Transitions that uncover the new scene. The rest (dips, flash, glitch, shake) cover the cut themselves. */
const BLEND_TRANSITIONS: ReadonlySet<TransitionType> = new Set<TransitionType>([
  'cross_dissolve',
  'blur_dissolve',
  'zoom_in',
  'zoom_out',
  'spin_zoom',
  'slide_left',
  'slide_right',
  'whip_pan',
  'wipe',
  'wipe_vertical',
  'split_reveal',
  'iris_circle',
]);

export interface ClipSeam {
  outgoing: TimelineClip;
  incoming: TimelineClip;
  type: TransitionType;
  /** Plays from the start of the incoming clip. */
  durationSec: number;
}

export function transitionSeconds(clip: Pick<TimelineClip, 'duration' | 'transitionDuration'>): number {
  return Math.max(0.15, Math.min(clip.duration * 0.48, clip.transitionDuration ?? 0.55));
}

/** The timeline time whose picture stands for the outgoing clip while it is held. */
export function heldClipTime(clip: Pick<TimelineClip, 'startTime' | 'duration'>): number {
  return clip.startTime + Math.max(0, clip.duration - HOLD_BEFORE_END_SEC);
}

const seamsByClips = new WeakMap<TimelineClip[], ClipSeam[]>();

/** Every place where one picture clip hands over to the next with a blend transition. */
export function findClipSeams(clips: TimelineClip[]): ClipSeam[] {
  const known = seamsByClips.get(clips);
  if (known) return known;

  const byTrack = new Map<string, TimelineClip[]>();
  for (const c of clips) {
    if (c.type === 'audio') continue;
    const list = byTrack.get(c.trackId);
    if (list) list.push(c);
    else byTrack.set(c.trackId, [c]);
  }

  const seams: ClipSeam[] = [];
  for (const list of byTrack.values()) {
    list.sort((a, b) => a.startTime - b.startTime);
    for (let i = 1; i < list.length; i++) {
      const outgoing = list[i - 1];
      const incoming = list[i];
      if (outgoing.type === 'text' || outgoing.type === 'solid') continue;
      if (incoming.type === 'text' || incoming.type === 'solid') continue;
      if (Math.abs(incoming.startTime - (outgoing.startTime + outgoing.duration)) > TOUCH_SEC) continue;
      // A clip faded to black has no picture left to blend from.
      if (outgoing.fadeOut > 0) continue;
      const tIn = incoming.transitionIn;
      const tOut = outgoing.transitionOut;
      if (tIn !== 'none' && !BLEND_TRANSITIONS.has(tIn)) continue;
      if (tOut !== 'none' && !BLEND_TRANSITIONS.has(tOut)) continue;
      if (tIn === 'none' && tOut === 'none') continue;
      const source = tIn !== 'none' ? incoming : outgoing;
      seams.push({
        outgoing,
        incoming,
        type: tIn !== 'none' ? tIn : tOut,
        durationSec: Math.min(
          transitionSeconds({ duration: incoming.duration, transitionDuration: source.transitionDuration }),
          incoming.duration
        ),
      });
    }
  }
  seamsByClips.set(clips, seams);
  return seams;
}

/** Looks up the held picture of an outgoing clip. */
export interface SeamFrameSource {
  get(clip: TimelineClip, asset: MediaAsset): HTMLCanvasElement | undefined;
}

const MAX_VIDEO_READERS = 2;
const MAX_READ_TRIES = 3;

/**
 * Last pictures of clips that a transition holds under the next one. They are
 * read with hidden video elements, so the player's own elements are not moved.
 */
export class SeamFrameCache implements SeamFrameSource {
  private frames = new Map<string, HTMLCanvasElement>();
  private pending = new Map<string, Promise<void>>();
  private failures = new Map<string, number>();
  private readers = new Map<string, HTMLVideoElement>();
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(
    private readonly maxEdge: number,
    private readonly maxFrames: number,
    private readonly onFrame?: () => void
  ) {}

  private key(clip: TimelineClip, asset: MediaAsset): string {
    return `${asset.id}|${asset.url}|${clipSourceTime(clip, heldClipTime(clip)).toFixed(2)}`;
  }

  get(clip: TimelineClip, asset: MediaAsset): HTMLCanvasElement | undefined {
    const key = this.key(clip, asset);
    const frame = this.frames.get(key);
    if (frame) {
      // Most recently used last.
      this.frames.delete(key);
      this.frames.set(key, frame);
    }
    return frame;
  }

  /** Reads the pictures needed between two timeline times. Resolves when they are there. */
  async prepare(
    clips: TimelineClip[],
    assets: Map<string, MediaAsset>,
    fromSec: number,
    toSec: number
  ): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const seam of findClipSeams(clips)) {
      const start = seam.incoming.startTime;
      if (start > toSec || start + seam.durationSec < fromSec) continue;
      if (seam.outgoing.type !== 'video') continue;
      const asset = assets.get(seam.outgoing.assetId);
      if (!asset?.url) continue;
      const key = this.key(seam.outgoing, asset);
      if (this.frames.has(key) || (this.failures.get(key) ?? 0) >= MAX_READ_TRIES) continue;
      let job = this.pending.get(key);
      if (!job) {
        const target = clipSourceTime(seam.outgoing, heldClipTime(seam.outgoing));
        job = this.queue.then(() => this.read(key, asset, target)).finally(() => this.pending.delete(key));
        this.queue = job;
        this.pending.set(key, job);
      }
      waits.push(job);
    }
    if (waits.length > 0) await Promise.all(waits);
  }

  dispose(): void {
    this.disposed = true;
    for (const el of this.readers.values()) releaseVideo(el);
    this.readers.clear();
    this.frames.clear();
  }

  private async read(key: string, asset: MediaAsset, targetSec: number): Promise<void> {
    if (this.disposed) return;
    try {
      const el = await this.reader(asset);
      const last = Number.isFinite(el.duration) && el.duration > 0 ? el.duration - 0.02 : targetSec;
      const ok = await seekVideoAndWait(el, Math.max(0, Math.min(last, targetSec)));
      if (this.disposed) return;
      if (!ok || !el.videoWidth || !el.videoHeight) {
        this.countFailure(key);
        return;
      }
      const scale = Math.min(1, this.maxEdge / Math.max(el.videoWidth, el.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(el.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(el.videoHeight * scale));
      canvas.getContext('2d')?.drawImage(el, 0, 0, canvas.width, canvas.height);
      this.frames.set(key, canvas);
      while (this.frames.size > this.maxFrames) {
        this.frames.delete(this.frames.keys().next().value as string);
      }
      this.onFrame?.();
    } catch {
      this.countFailure(key);
    }
  }

  private countFailure(key: string): void {
    this.failures.set(key, (this.failures.get(key) ?? 0) + 1);
  }

  private async reader(asset: MediaAsset): Promise<HTMLVideoElement> {
    const url = asset.url;
    const known = this.readers.get(url);
    if (known) {
      this.readers.delete(url);
      this.readers.set(url, known);
      return known;
    }
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    this.readers.set(url, el);
    while (this.readers.size > MAX_VIDEO_READERS) {
      const oldest = this.readers.keys().next().value as string;
      const old = this.readers.get(oldest);
      this.readers.delete(oldest);
      if (old) releaseVideo(old);
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Video did not load.')), 5000);
      el.addEventListener('loadeddata', () => (clearTimeout(timer), resolve()), { once: true });
      el.addEventListener('error', () => (clearTimeout(timer), reject(new Error('Video did not load.'))), {
        once: true,
      });
      el.src = url;
    }).catch((err) => {
      this.readers.delete(url);
      releaseVideo(el);
      throw err;
    });
    return el;
  }
}

function releaseVideo(el: HTMLVideoElement): void {
  el.pause();
  el.removeAttribute('src');
  el.load();
}
