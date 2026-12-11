import { describe, expect, it } from 'vitest';
import {
  BUSY_BUDGET_MS,
  BUSY_PROGRESS_MS,
  IDLE_PROGRESS_MS,
  IDLE_SLICE_MS,
  createScanPacer,
} from '../scan/scanPacer';

function harness(busy: boolean) {
  let t = 0;
  let frames = 0;
  let tasks = 0;
  const state = { busy };
  const pacer = createScanPacer({
    isBusy: () => state.busy,
    now: () => t,
    nextFrame: async () => {
      frames++;
      t += 16; // the browser paints, a display frame passes
    },
    yieldTask: async () => {
      tasks++;
    },
  });
  return {
    pacer,
    state,
    work: (ms: number) => {
      t += ms;
    },
    get frames() {
      return frames;
    },
    get tasks() {
      return tasks;
    },
  };
}

describe('scan pacer', () => {
  it('lets the player paint between heavy steps while it plays', async () => {
    const h = harness(true);
    // Five detector steps of 20 ms each, as one scanned frame might take.
    for (let i = 0; i < 5; i++) {
      h.work(20);
      await h.pacer.checkpoint();
    }
    expect(h.frames).toBe(5);
    expect(h.pacer.paintsYielded).toBe(5);
  });

  it('runs small steps back to back until the budget is used', async () => {
    const h = harness(true);
    h.work(1);
    await h.pacer.checkpoint();
    h.work(1);
    await h.pacer.checkpoint();
    expect(h.frames).toBe(0);
    h.work(BUSY_BUDGET_MS);
    await h.pacer.checkpoint();
    expect(h.frames).toBe(1);
  });

  it('keeps full speed while the player is idle, only giving other tasks a turn', async () => {
    const h = harness(false);
    for (let i = 0; i < 10; i++) {
      h.work(20);
      await h.pacer.checkpoint();
    }
    expect(h.frames).toBe(0);
    // 20 ms steps against a 48 ms slice: a turn after every third step.
    expect(IDLE_SLICE_MS).toBe(48);
    expect(h.tasks).toBe(3);
  });

  it('switches pace when playback starts and stops', async () => {
    const h = harness(false);
    h.work(20);
    await h.pacer.checkpoint();
    expect(h.frames).toBe(0);
    h.state.busy = true;
    await h.pacer.checkpoint();
    expect(h.frames).toBe(1);
    h.state.busy = false;
    h.work(20);
    await h.pacer.checkpoint();
    expect(h.frames).toBe(1);
  });

  it('reports progress less often while the player plays', () => {
    const h = harness(true);
    expect(h.pacer.progressIntervalMs()).toBe(BUSY_PROGRESS_MS);
    h.state.busy = false;
    expect(h.pacer.progressIntervalMs()).toBe(IDLE_PROGRESS_MS);
  });

  it('defaults to idle when no playback signal is given', async () => {
    let t = 0;
    const pacer = createScanPacer({ now: () => t, yieldTask: async () => {} });
    t += 1000;
    await pacer.checkpoint();
    expect(pacer.paintsYielded).toBe(0);
    expect(pacer.progressIntervalMs()).toBe(IDLE_PROGRESS_MS);
  });
});
