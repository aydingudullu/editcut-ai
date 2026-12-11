/// <reference lib="webworker" />
// Decodes a video file front to back with WebCodecs and hands back small,
// display-oriented frames at the times the face scan asks for. Replaces
// seeking a <video> element once per sample, which is slow and can show a
// stale frame. One worker per media file.
import { blobReader, readMp4VideoIndex, keyIndexForTime, type Mp4VideoIndex } from './mp4VideoIndex';
import { displaySize, needsSeek, selectFrame, type DecodeCursor } from './decodePlan';

type InMsg =
  | { type: 'open'; src: Blob | string }
  | { type: 'frames'; times: number[]; width: number; height: number }
  | { type: 'credit'; n: number }
  | { type: 'close' };

export type SequentialFrameOutMsg =
  | {
      type: 'opened';
      ok: true;
      codec: string;
      width: number;
      height: number;
      rotation: number;
      durationSec: number;
      hardware: boolean;
    }
  | { type: 'opened'; ok: false; reason: string }
  | { type: 'frame'; time: number; pts: number | null; bitmap: ImageBitmap | null }
  | { type: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: SequentialFrameOutMsg, transfer: Transferable[] = []) => ctx.postMessage(m, transfer);

let index: Mp4VideoIndex | null = null;
let blob: Blob | null = null;
let decoder: VideoDecoder | null = null;
let config: VideoDecoderConfig | null = null;
let closed = false;

const cursor: DecodeCursor = { started: false, nextSample: 0, lastPts: null };
let flushed = false;
let decodeError: Error | null = null;
const decoded: VideoFrame[] = [];
let held: VideoFrame | null = null;
let lookahead: VideoFrame | null = null;
let wake: (() => void) | null = null;

const requests: Array<{ t: number; w: number; h: number }> = [];
let credits = 0;
let pumping = false;

const notify = () => {
  const w = wake;
  wake = null;
  w?.();
};
const waitForChange = (ms = 40) =>
  new Promise<void>((resolve) => {
    wake = resolve;
    setTimeout(() => {
      if (wake === resolve) wake = null;
      resolve();
    }, ms);
  });

const ptsOf = (f: VideoFrame) => f.timestamp / 1e6;

function dropFrames() {
  held?.close();
  lookahead?.close();
  held = null;
  lookahead = null;
  while (decoded.length) decoded.shift()!.close();
}

function makeDecoder(): VideoDecoder {
  const d = new VideoDecoder({
    output: (frame) => {
      if (closed) {
        frame.close();
        return;
      }
      decoded.push(frame);
      notify();
    },
    error: (e) => {
      decodeError = e instanceof Error ? e : new Error(String(e));
      notify();
    },
  });
  d.configure(config!);
  return d;
}

function seekTo(t: number) {
  const idx = index!;
  dropFrames();
  if (decoder && decoder.state !== 'closed') {
    try {
      decoder.reset();
      decoder.configure(config!);
    } catch {
      decoder = null;
    }
  }
  if (!decoder || decoder.state === 'closed') decoder = makeDecoder();
  decodeError = null;
  flushed = false;
  cursor.started = true;
  cursor.nextSample = keyIndexForTime(idx, t);
  cursor.lastPts = null;
}

async function feedSome(): Promise<void> {
  const idx = index!;
  const d = decoder!;
  let fed = 0;
  while (cursor.nextSample < idx.samples.length && d.decodeQueueSize < 6 && decoded.length < 4 && fed < 8) {
    const s = idx.samples[cursor.nextSample];
    const data = new Uint8Array(await blob!.slice(s.offset, s.offset + s.size).arrayBuffer());
    if (closed || decoder !== d) return;
    d.decode(
      new EncodedVideoChunk({
        type: s.isKey ? 'key' : 'delta',
        timestamp: Math.round(s.pts * 1e6),
        duration: Math.max(0, Math.round(s.duration * 1e6)),
        data,
      })
    );
    cursor.nextSample++;
    fed++;
  }
}

/** Next frame out of the decoder in presentation order, or null at the end of the file. */
async function nextDecodedFrame(): Promise<VideoFrame | null> {
  const idx = index!;
  for (let guard = 0; guard < 100_000; guard++) {
    if (decodeError) throw decodeError;
    if (decoded.length) return decoded.shift()!;
    if (cursor.nextSample < idx.samples.length) {
      await feedSome();
      if (!decoded.length) await waitForChange();
      continue;
    }
    if (!flushed) {
      flushed = true;
      await decoder!.flush().catch((e) => {
        decodeError = e instanceof Error ? e : new Error(String(e));
      });
      continue;
    }
    return null;
  }
  return null;
}

function render(frame: VideoFrame, w: number, h: number): ImageBitmap {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  const g = canvas.getContext('2d')!;
  const rot = index!.rotation;
  const cw = canvas.width;
  const ch = canvas.height;
  if (rot === 90) {
    g.translate(cw, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(frame, 0, 0, ch, cw);
  } else if (rot === 270) {
    g.translate(0, ch);
    g.rotate(-Math.PI / 2);
    g.drawImage(frame, 0, 0, ch, cw);
  } else if (rot === 180) {
    g.translate(cw, ch);
    g.rotate(Math.PI);
    g.drawImage(frame, 0, 0, cw, ch);
  } else {
    g.drawImage(frame, 0, 0, cw, ch);
  }
  return canvas.transferToImageBitmap();
}

async function serve(req: { t: number; w: number; h: number }) {
  const idx = index!;
  if (needsSeek(idx, cursor, req.t)) seekTo(req.t);
  let answer: VideoFrame | null = null;
  for (;;) {
    if (!lookahead) lookahead = await nextDecodedFrame();
    const choice = selectFrame(held ? ptsOf(held) : null, lookahead ? ptsOf(lookahead) : null, req.t);
    if (choice === 'advance') {
      held?.close();
      held = lookahead;
      lookahead = null;
      cursor.lastPts = ptsOf(held!);
      continue;
    }
    answer = choice === 'answer-held' ? held : lookahead;
    break;
  }
  while (credits <= 0 && !closed) await waitForChange(200);
  if (closed) return;
  credits--;
  if (!answer) {
    post({ type: 'frame', time: req.t, pts: null, bitmap: null });
    return;
  }
  const bitmap = render(answer, req.w, req.h);
  post({ type: 'frame', time: req.t, pts: ptsOf(answer), bitmap }, [bitmap]);
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (requests.length && !closed) {
      const req = requests.shift()!;
      try {
        await serve(req);
      } catch (e) {
        // A broken stretch of the file: answer this request empty and restart cleanly at the next.
        cursor.started = false;
        if (credits > 0) credits--;
        post({ type: 'frame', time: req.t, pts: null, bitmap: null });
        post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    }
  } finally {
    pumping = false;
  }
}

async function open(src: Blob | string) {
  try {
    if (typeof VideoDecoder === 'undefined' || typeof OffscreenCanvas === 'undefined') {
      post({ type: 'opened', ok: false, reason: 'no-webcodecs' });
      return;
    }
    blob = typeof src === 'string' ? await (await fetch(src)).blob() : src;
    index = await readMp4VideoIndex(blobReader(blob), blob.size);
    if (!index) {
      post({ type: 'opened', ok: false, reason: 'unsupported-container' });
      return;
    }
    const base: VideoDecoderConfig = {
      codec: index.codec,
      codedWidth: index.codedWidth,
      codedHeight: index.codedHeight,
      ...(index.description ? { description: index.description } : {}),
      optimizeForLatency: false,
    };
    let hardware = true;
    let support = await VideoDecoder.isConfigSupported({ ...base, hardwareAcceleration: 'prefer-hardware' }).catch(() => null);
    if (!support?.supported) {
      hardware = false;
      support = await VideoDecoder.isConfigSupported(base).catch(() => null);
    }
    if (!support?.supported) {
      post({ type: 'opened', ok: false, reason: `unsupported-codec ${index.codec}` });
      return;
    }
    config = hardware ? { ...base, hardwareAcceleration: 'prefer-hardware' } : base;
    const size = displaySize(index);
    post({
      type: 'opened',
      ok: true,
      codec: index.codec,
      width: size.width,
      height: size.height,
      rotation: index.rotation,
      durationSec: index.durationSec,
      hardware,
    });
  } catch (e) {
    post({ type: 'opened', ok: false, reason: e instanceof Error ? e.message : String(e) });
  }
}

ctx.onmessage = (ev: MessageEvent<InMsg>) => {
  const m = ev.data;
  if (m.type === 'open') {
    void open(m.src);
  } else if (m.type === 'frames') {
    if (!index || !config) {
      for (const t of m.times) post({ type: 'frame', time: t, pts: null, bitmap: null });
      return;
    }
    for (const t of m.times) requests.push({ t, w: m.width, h: m.height });
    void pump();
  } else if (m.type === 'credit') {
    credits += m.n;
    notify();
  } else if (m.type === 'close') {
    closed = true;
    requests.length = 0;
    dropFrames();
    try {
      if (decoder && decoder.state !== 'closed') decoder.close();
    } catch {
      // already closed
    }
    notify();
    ctx.close();
  }
};
