/// <reference lib="webworker" />
// Decodes a video file front to back with WebCodecs and hands back small,
// display-oriented frames at the times the face scan asks for. Replaces
// seeking a <video> element once per sample, which is slow and can show a
// stale frame. One worker per media file.
import {
  ALL_FORMATS,
  BlobSource,
  EncodedPacketSink,
  Input,
  type EncodedPacket,
} from 'mediabunny';
import { blobReader, readMp4VideoIndex, keyIndexForTime, type Mp4VideoIndex } from './mp4VideoIndex';
import { displaySize, needsSeek, selectFrame, type DecodeCursor } from './decodePlan';

export type ScanHardwareMode = 'gpu' | 'cpu' | 'unknown';
export type ScanDemuxerMode = 'mp4-index' | 'mediabunny';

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
      decoderMode: ScanHardwareMode;
      demuxer: ScanDemuxerMode;
    }
  | { type: 'opened'; ok: false; reason: string }
  | { type: 'frame'; time: number; pts: number | null; bitmap: ImageBitmap | null }
  /** Still decoding; sent now and then so a long seek is not taken for a hang. */
  | { type: 'alive' }
  | { type: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: SequentialFrameOutMsg, transfer: Transferable[] = []) => ctx.postMessage(m, transfer);

let index: Mp4VideoIndex | null = null;
let blob: Blob | null = null;
let mbInput: Input | null = null;
let mbSink: EncodedPacketSink | null = null;
let mbIter: AsyncGenerator<EncodedPacket, void, unknown> | null = null;
let mbEof = false;
let mbRotation = 0;
let demuxerMode: ScanDemuxerMode = 'mp4-index';

let decoder: VideoDecoder | null = null;
let baseConfig: VideoDecoderConfig | null = null;
let config: VideoDecoderConfig | null = null;
let decoderMode: ScanHardwareMode = 'unknown';
let triedSoftwareFallback = false;
let closed = false;

const cursor: DecodeCursor = { started: false, nextSample: 0, lastPts: null };
/** Longest wait for a decoder that neither takes input nor gives a frame. */
const DECODER_STALL_MS = 8000;
class DecoderStalledError extends Error {
  constructor() {
    super('Video decoder stopped responding');
  }
}
let flushState: 'idle' | 'pending' | 'done' = 'idle';
/** Goes up on every restart, so a flush from before it is ignored. */
let decodeSession = 0;
let lastActivityAt = 0;
let lastAlivePostAt = 0;
/** Set once the software decoder stalled too: the rest is answered empty at once. */
let gaveUp = false;
let decodeError: Error | null = null;
const decoded: VideoFrame[] = [];
let held: VideoFrame | null = null;
let lookahead: VideoFrame | null = null;
let wake: (() => void) | null = null;

const requests: Array<{ t: number; w: number; h: number }> = [];
let credits = 0;
let pumping = false;

const READ_CHUNK_BYTES = 2 * 1024 * 1024;
let readBufStart = 0;
let readBufEnd = 0;
let readBuf: Uint8Array | null = null;
let renderCanvas: OffscreenCanvas | null = null;
let renderCtx: OffscreenCanvasRenderingContext2D | null = null;

async function readSampleBytes(offset: number, size: number): Promise<Uint8Array> {
  const end = offset + size;
  if (!readBuf || offset < readBufStart || end > readBufEnd) {
    const fetchEnd = Math.min(blob!.size, Math.max(end, offset + READ_CHUNK_BYTES));
    readBuf = new Uint8Array(await blob!.slice(offset, fetchEnd).arrayBuffer());
    readBufStart = offset;
    readBufEnd = readBufStart + readBuf.byteLength;
  }
  return readBuf.subarray(offset - readBufStart, end - readBufStart);
}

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

async function closeMbIterator() {
  if (mbIter) {
    const it = mbIter;
    mbIter = null;
    try {
      await it.return(undefined);
    } catch {
      // ignore iterator cleanup errors
    }
  }
  mbEof = false;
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

async function negotiateConfig(base: VideoDecoderConfig): Promise<{
  config: VideoDecoderConfig;
  mode: ScanHardwareMode;
} | null> {
  const attempts: Array<{ pref: HardwareAcceleration; mode: ScanHardwareMode }> = [
    { pref: 'prefer-hardware', mode: 'gpu' },
    { pref: 'prefer-software', mode: 'cpu' },
    { pref: 'no-preference', mode: 'unknown' },
  ];
  for (const { pref, mode } of attempts) {
    const candidate: VideoDecoderConfig = { ...base, hardwareAcceleration: pref, optimizeForLatency: false };
    const support = await VideoDecoder.isConfigSupported(candidate).catch(() => null);
    if (support?.supported) {
      const effectiveHw = support.config?.hardwareAcceleration ?? pref;
      const reported: ScanHardwareMode =
        effectiveHw === 'prefer-software'
          ? 'cpu'
          : effectiveHw === 'prefer-hardware'
            ? 'gpu'
            : mode;
      return {
        config: {
          ...candidate,
          ...(support.config ?? {}),
          hardwareAcceleration: effectiveHw,
          optimizeForLatency: false,
        },
        mode: reported,
      };
    }
  }
  return null;
}

async function seekTo(t: number) {
  decodeSession++;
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
  flushState = 'idle';
  cursor.started = true;
  cursor.lastPts = null;

  if (demuxerMode === 'mp4-index' && index) {
    cursor.nextSample = keyIndexForTime(index, t);
  } else if (mbSink) {
    await closeMbIterator();
    const safeT = Math.max(0, t);
    let key = await mbSink.getKeyPacket(safeT, { verifyKeyPackets: true });
    if (!key) key = await mbSink.getKeyPacket(safeT);
    if (!key) key = await mbSink.getFirstKeyPacket();
    if (!key) key = await mbSink.getFirstPacket();
    if (!key) {
      mbEof = true;
      return;
    }
    mbIter = mbSink.packets(key);
    mbEof = false;
  }
}

/** Hands the decoder more input; returns how many chunks it took. */
async function feedSome(): Promise<number> {
  const d = decoder!;
  let fed = 0;
  if (demuxerMode === 'mp4-index' && index) {
    while (cursor.nextSample < index.samples.length && d.decodeQueueSize < 12 && decoded.length < 6 && fed < 16) {
      const s = index.samples[cursor.nextSample];
      const data = await readSampleBytes(s.offset, s.size);
      if (closed || decoder !== d) return fed;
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
    return fed;
  }

  if (mbIter && !mbEof) {
    while (d.decodeQueueSize < 12 && decoded.length < 6 && fed < 16 && !mbEof) {
      const next = await mbIter.next();
      if (closed || decoder !== d) return fed;
      if (next.done || !next.value) {
        mbEof = true;
        break;
      }
      d.decode(next.value.toEncodedVideoChunk());
      fed++;
    }
  }
  return fed;
}

/** Records that the decoder is making progress and lets the main thread know, at most every 2 s. */
function noteActivity() {
  lastActivityAt = performance.now();
  if (lastActivityAt - lastAlivePostAt > 2000) {
    lastAlivePostAt = lastActivityAt;
    post({ type: 'alive' });
  }
}

/**
 * Ask for the frames still inside the decoder. Never awaited: a hardware
 * decoder has few output surfaces, and it can only finish the flush while the
 * caller keeps taking and closing the frames it hands out.
 */
function startFlush() {
  const d = decoder!;
  const session = decodeSession;
  flushState = 'pending';
  d.flush().then(
    () => {
      if (session !== decodeSession) return;
      flushState = 'done';
      notify();
    },
    (e) => {
      if (session !== decodeSession) return;
      decodeError = e instanceof Error ? e : new Error(String(e));
      notify();
    }
  );
}

/** Next frame out of the decoder in presentation order, or null at the end of the file. */
async function nextDecodedFrame(): Promise<VideoFrame | null> {
  noteActivity();
  while (!closed) {
    if (decodeError) throw decodeError;
    if (decoded.length) {
      noteActivity();
      return decoded.shift()!;
    }
    const hasMore =
      demuxerMode === 'mp4-index' && index
        ? cursor.nextSample < index.samples.length
        : Boolean(mbIter && !mbEof);
    if (hasMore) {
      if ((await feedSome()) > 0) noteActivity();
    } else if (flushState === 'idle') {
      startFlush();
    } else if (flushState === 'done') {
      return null;
    }
    if (decoded.length || decodeError || closed) continue;
    if (performance.now() - lastActivityAt > DECODER_STALL_MS) throw new DecoderStalledError();
    await waitForChange();
  }
  return null;
}

function render(frame: VideoFrame, w: number, h: number): ImageBitmap {
  const cw = Math.max(1, Math.round(w));
  const ch = Math.max(1, Math.round(h));
  if (!renderCanvas || renderCanvas.width !== cw || renderCanvas.height !== ch || !renderCtx) {
    renderCanvas = new OffscreenCanvas(cw, ch);
    renderCtx = renderCanvas.getContext('2d');
  }
  const g = renderCtx!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  const rot = demuxerMode === 'mp4-index' && index ? index.rotation : mbRotation;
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
  return renderCanvas.transferToImageBitmap();
}

function shouldSeekRequest(t: number): boolean {
  if (demuxerMode === 'mp4-index' && index) {
    return needsSeek(index, cursor, t);
  }
  if (!cursor.started) return true;
  if (cursor.lastPts != null && t < cursor.lastPts - 0.002) return true;
  if (cursor.lastPts != null && t - cursor.lastPts > 3.0) return true;
  return false;
}

async function trySoftwareFallback(t: number): Promise<boolean> {
  if (triedSoftwareFallback || !baseConfig) return false;
  triedSoftwareFallback = true;
  const swCandidate: VideoDecoderConfig = {
    ...baseConfig,
    hardwareAcceleration: 'prefer-software',
    optimizeForLatency: false,
  };
  const support = await VideoDecoder.isConfigSupported(swCandidate).catch(() => null);
  if (!support?.supported) return false;
  config = {
    ...swCandidate,
    ...(support.config ?? {}),
    hardwareAcceleration: 'prefer-software',
    optimizeForLatency: false,
  };
  decoderMode = 'cpu';
  try {
    if (decoder && decoder.state !== 'closed') decoder.close();
  } catch {
    // ignore
  }
  decoder = null;
  await seekTo(t);
  return true;
}

async function serve(req: { t: number; w: number; h: number }) {
  if (shouldSeekRequest(req.t)) await seekTo(req.t);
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
      if (gaveUp) {
        post({ type: 'frame', time: req.t, pts: null, bitmap: null });
        continue;
      }
      try {
        await serve(req);
      } catch (err) {
        let e: unknown = err;
        if (await trySoftwareFallback(req.t)) {
          try {
            await serve(req);
            continue;
          } catch (again) {
            e = again; // fall through to emit empty frame
          }
        }
        if (e instanceof DecoderStalledError) gaveUp = true;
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

    if (index) {
      demuxerMode = 'mp4-index';
      const base: VideoDecoderConfig = {
        codec: index.codec,
        codedWidth: index.codedWidth,
        codedHeight: index.codedHeight,
        ...(index.description ? { description: index.description } : {}),
        optimizeForLatency: false,
      };
      baseConfig = base;
      const negotiated = await negotiateConfig(base);
      if (!negotiated) {
        post({ type: 'opened', ok: false, reason: `unsupported-codec ${index.codec}` });
        return;
      }
      config = negotiated.config;
      decoderMode = negotiated.mode;
      triedSoftwareFallback = negotiated.mode === 'cpu';
      const size = displaySize(index);
      post({
        type: 'opened',
        ok: true,
        codec: index.codec,
        width: size.width,
        height: size.height,
        rotation: index.rotation,
        durationSec: index.durationSec,
        hardware: decoderMode === 'gpu',
        decoderMode,
        demuxer: 'mp4-index',
      });
      return;
    }

    // Fallback to mediabunny for fragmented MP4, WebM, MKV, VP9/AV1, and complex MOV files
    mbInput = new Input({
      source: new BlobSource(blob),
      formats: ALL_FORMATS,
    });
    const track = await mbInput.getPrimaryVideoTrack();
    if (!track) {
      mbInput.dispose();
      mbInput = null;
      post({ type: 'opened', ok: false, reason: 'unsupported-container' });
      return;
    }
    const mbBase = await track.getDecoderConfig();
    if (!mbBase) {
      mbInput.dispose();
      mbInput = null;
      post({ type: 'opened', ok: false, reason: 'missing-decoder-config' });
      return;
    }
    baseConfig = { ...mbBase, optimizeForLatency: false };
    const negotiated = await negotiateConfig(baseConfig);
    if (!negotiated) {
      mbInput.dispose();
      mbInput = null;
      post({ type: 'opened', ok: false, reason: `unsupported-codec ${mbBase.codec}` });
      return;
    }
    demuxerMode = 'mediabunny';
    mbSink = new EncodedPacketSink(track);
    mbRotation = (((await track.getRotation().catch(() => 0)) % 360) + 360) % 360;
    const dispW = await track.getDisplayWidth().catch(() => mbBase.codedWidth ?? 0);
    const dispH = await track.getDisplayHeight().catch(() => mbBase.codedHeight ?? 0);
    const durSec = await mbInput.computeDuration().catch(() => 0);

    config = negotiated.config;
    decoderMode = negotiated.mode;
    triedSoftwareFallback = negotiated.mode === 'cpu';
    post({
      type: 'opened',
      ok: true,
      codec: mbBase.codec,
      width: dispW,
      height: dispH,
      rotation: mbRotation,
      durationSec: durSec,
      hardware: decoderMode === 'gpu',
      decoderMode,
      demuxer: 'mediabunny',
    });
  } catch (e) {
    if (mbInput) {
      try {
        mbInput.dispose();
      } catch {
        // ignore
      }
      mbInput = null;
    }
    post({ type: 'opened', ok: false, reason: e instanceof Error ? e.message : String(e) });
  }
}

ctx.onmessage = (ev: MessageEvent<InMsg>) => {
  const m = ev.data;
  if (m.type === 'open') {
    void open(m.src);
  } else if (m.type === 'frames') {
    if ((!index && !mbSink) || !config) {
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
    void closeMbIterator();
    if (mbInput) {
      try {
        mbInput.dispose();
      } catch {
        // ignore
      }
      mbInput = null;
    }
    mbSink = null;
    readBuf = null;
    readBufStart = 0;
    readBufEnd = 0;
    renderCanvas = null;
    renderCtx = null;
    try {
      if (decoder && decoder.state !== 'closed') decoder.close();
    } catch {
      // already closed
    }
    notify();
    ctx.close();
  }
};
