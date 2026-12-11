import { DependencyList, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

type Listener = () => void;

class PlayheadStore {
  private time = 0;
  private audioPeak = 0;
  private timeListeners = new Set<Listener>();
  private audioListeners = new Set<Listener>();

  getTime = (): number => this.time;
  getAudioPeak = (): number => this.audioPeak;

  setTime = (nextTime: number): void => {
    const safe = Number.isFinite(nextTime) ? Math.max(0, nextTime) : 0;
    if (Math.abs(safe - this.time) < 1e-4) return;
    this.time = safe;
    this.timeListeners.forEach((l) => l());
  };

  setAudioPeak = (nextPeak: number): void => {
    const clamped = Number.isFinite(nextPeak) ? Math.max(0, Math.min(1, nextPeak)) : 0;
    if (Math.abs(clamped - this.audioPeak) < 0.005) return;
    this.audioPeak = clamped;
    this.audioListeners.forEach((l) => l());
  };

  subscribeTime = (listener: Listener): (() => void) => {
    this.timeListeners.add(listener);
    return () => {
      this.timeListeners.delete(listener);
    };
  };

  subscribeAudioPeak = (listener: Listener): (() => void) => {
    this.audioListeners.add(listener);
    return () => {
      this.audioListeners.delete(listener);
    };
  };

  reset = (): void => {
    this.time = 0;
    this.audioPeak = 0;
    this.timeListeners.forEach((l) => l());
    this.audioListeners.forEach((l) => l());
  };
}

export const playheadStore = new PlayheadStore();

export function usePlayheadTime(): number {
  return useSyncExternalStore(
    playheadStore.subscribeTime,
    playheadStore.getTime,
    playheadStore.getTime
  );
}

export function useAudioPeak(): number {
  return useSyncExternalStore(
    playheadStore.subscribeAudioPeak,
    playheadStore.getAudioPeak,
    playheadStore.getAudioPeak
  );
}

/**
 * Runs `apply` with the playhead time on every store change, outside React
 * rendering. Use it to move a DOM node (a needle, a progress bar) at full frame
 * rate without re-rendering the component that owns it.
 */
export function usePlayheadEffect(apply: (time: number) => void, deps: DependencyList): void {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useLayoutEffect(() => {
    const run = () => applyRef.current(playheadStore.getTime());
    run();
    return playheadStore.subscribeTime(run);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
