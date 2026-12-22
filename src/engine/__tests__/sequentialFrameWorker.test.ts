import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SequentialFrameOutMsg } from '../scan/sequentialFrameWorker';

const VIDEO = join(__dirname, 'fixtures', 'h264-bframes.mp4');

/**
 * Runs the real worker against a decoder that, like a hardware one, owns a
 * fixed number of output surfaces and waits when all of them are in use.
 */
async function decodeAll(surfaces: number, opts: { dead?: boolean } = {}) {
  let inUse = 0;
  let kick = () => {};
  class FakeFrame {
    private closed = false;
    constructor(readonly timestamp: number) {
      inUse++;
    }
    close() {
      if (this.closed) return;
      this.closed = true;
      inUse--;
      kick();
    }
  }
  class FakeDecoder {
    static isConfigSupported = async (config: VideoDecoderConfig) => ({ supported: true, config });
    state = 'unconfigured';
    private queue: Array<{ timestamp: number }> = [];
    private flushed: (() => void) | null = null;
    private busy = false;
    constructor(private cb: { output: (f: unknown) => void }) {
      kick = () => this.step();
    }
    get decodeQueueSize() {
      return this.queue.length;
    }
    configure() {
      this.state = 'configured';
    }
    reset() {
      this.queue = [];
    }
    close() {
      this.state = 'closed';
    }
    decode(chunk: { timestamp: number }) {
      this.queue.push(chunk);
      this.step();
    }
    flush() {
      return new Promise<void>((resolve) => {
        this.flushed = resolve;
        this.step();
      });
    }
    private step() {
      if (this.busy || opts.dead) return;
      this.busy = true;
      setTimeout(() => {
        this.busy = false;
        // Four frames are held back for reordering until a flush.
        if (this.queue.length > (this.flushed ? 0 : 4)) {
          if (inUse >= surfaces) return;
          this.queue.sort((a, b) => a.timestamp - b.timestamp);
          this.cb.output(new FakeFrame(this.queue.shift()!.timestamp));
          this.step();
        } else if (this.flushed) {
          const done = this.flushed;
          this.flushed = null;
          done();
        }
      }, 2);
    }
  }

  const messages: SequentialFrameOutMsg[] = [];
  const scope: {
    onmessage?: (e: { data: unknown }) => void;
    postMessage: (m: SequentialFrameOutMsg) => void;
    close: () => void;
  } = { postMessage: (m) => messages.push(m), close: () => {} };
  vi.stubGlobal('self', scope);
  vi.stubGlobal('VideoDecoder', FakeDecoder);
  vi.stubGlobal('EncodedVideoChunk', class { constructor(init: object) { Object.assign(this, init); } });
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(public width: number, public height: number) {}
      getContext = () => ({ setTransform() {}, drawImage() {} });
      transferToImageBitmap = () => ({ close() {} });
    }
  );
  vi.resetModules();
  await import('../scan/sequentialFrameWorker');
  const send = (data: unknown) => scope.onmessage!({ data });

  send({ type: 'open', src: new Blob([readFileSync(VIDEO)]) });
  await vi.waitFor(() => expect(messages.some((m) => m.type === 'opened')).toBe(true));
  const times = Array.from({ length: 20 }, (_, i) => i / 10);
  send({ type: 'credit', n: 100 });
  send({ type: 'frames', times, width: 64, height: 48 });
  const frames = () => messages.filter((m) => m.type === 'frame');
  return { times, frames, stop: () => send({ type: 'close' }) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sequential frame worker', () => {
  it('delivers the last frames of a file when the decoder has few surfaces', async () => {
    const run = await decodeAll(6);
    await vi.waitFor(() => expect(run.frames().length).toBe(run.times.length), { timeout: 4000 });
    expect(run.frames().every((f) => f.bitmap != null)).toBe(true);
    run.stop();
  });

  it('answers every frame empty when the decoder never responds', async () => {
    // The worker waits 8 s for the hardware decoder, then for the software one: run its clock faster.
    const realNow = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => realNow() * 40);
    const run = await decodeAll(6, { dead: true });
    await vi.waitFor(() => expect(run.frames().length).toBe(run.times.length), { timeout: 4000 });
    expect(run.frames().every((f) => f.bitmap == null)).toBe(true);
    run.stop();
  });
});
