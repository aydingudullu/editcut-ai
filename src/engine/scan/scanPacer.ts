// The face scan runs its detectors on the main thread, the same thread that
// draws the player. Left alone it holds that thread for tens of milliseconds
// at a time, and the player drops to a handful of frames a second while the
// sound (played by the browser itself) stays smooth.
//
// The pacer splits the scan into slices. While the player is playing, each
// slice starts only after the browser has painted a frame and stops once it
// has used its small budget, so the player gets a paint between slices. While
// the player is idle the scan runs in longer slices, at full speed.

export interface ScanPacerOptions {
  /** True while the player is playing and needs every frame. */
  isBusy?: () => boolean;
  /** Work allowed per painted frame while busy, in ms. */
  budgetMs?: number;
  /** Longest run before giving other tasks a turn while idle, in ms. */
  idleSliceMs?: number;
  now?: () => number;
  /** Resolves once the browser has painted the next frame. */
  nextFrame?: () => Promise<void>;
  /** Resolves on a fresh task (lets input and timers run). */
  yieldTask?: () => Promise<void>;
}

export interface ScanPacer {
  /** Call between heavy steps; waits when the current slice is used up. */
  checkpoint(): Promise<void>;
  /** How often to report progress: rarer while busy, since each report redraws the panel. */
  progressIntervalMs(): number;
  /** How many times the scan stepped aside for a paint (for tests and logs). */
  readonly paintsYielded: number;
}

export const BUSY_BUDGET_MS = 6;
export const IDLE_SLICE_MS = 48;
export const BUSY_PROGRESS_MS = 600;
export const IDLE_PROGRESS_MS = 120;

const defaultNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const defaultYieldTask = () => new Promise<void>((r) => setTimeout(r, 0));

/** After the next paint: a task posted from a frame callback runs once that frame is drawn. */
const defaultNextFrame = () =>
  new Promise<void>((resolve) => {
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
    const hidden = typeof document !== 'undefined' && document.hidden;
    if (!raf || hidden) {
      setTimeout(resolve, 0);
      return;
    }
    raf(() => setTimeout(resolve, 0));
  });

export function createScanPacer(opts: ScanPacerOptions = {}): ScanPacer {
  const isBusy = opts.isBusy ?? (() => false);
  const budgetMs = opts.budgetMs ?? BUSY_BUDGET_MS;
  const idleSliceMs = opts.idleSliceMs ?? IDLE_SLICE_MS;
  const now = opts.now ?? defaultNow;
  const nextFrame = opts.nextFrame ?? defaultNextFrame;
  const yieldTask = opts.yieldTask ?? defaultYieldTask;

  let sliceStart = now();
  let paints = 0;

  return {
    async checkpoint() {
      const busy = isBusy();
      const elapsed = now() - sliceStart;
      if (busy) {
        if (elapsed >= budgetMs) {
          await nextFrame();
          paints++;
          sliceStart = now();
        }
      } else if (elapsed >= idleSliceMs) {
        await yieldTask();
        sliceStart = now();
      }
    },
    progressIntervalMs() {
      return isBusy() ? BUSY_PROGRESS_MS : IDLE_PROGRESS_MS;
    },
    get paintsYielded() {
      return paints;
    },
  };
}
