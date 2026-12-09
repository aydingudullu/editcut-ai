import { lazy } from 'react';

// Modals are only needed after the user opens them, so their code (and the
// engines only they use) is split out of the initial bundle.
const loadStudioModals = () => import('./StudioModals');
const loadSettingsModal = () => import('./SettingsModal');
const loadTrailerStudioModal = () => import('./TrailerStudioModal');

export const MagicModal = lazy(() => loadStudioModals().then((m) => ({ default: m.MagicModal })));
export const ExportModal = lazy(() => loadStudioModals().then((m) => ({ default: m.ExportModal })));
export const SettingsModal = lazy(() => loadSettingsModal().then((m) => ({ default: m.SettingsModal })));
export const TrailerStudioModal = lazy(() =>
  loadTrailerStudioModal().then((m) => ({ default: m.TrailerStudioModal }))
);

/** Warm the modal chunks once the browser is idle so the first open feels instant. */
export function prefetchModalChunks(): void {
  const run = () => {
    void loadStudioModals().catch(() => undefined);
    void loadSettingsModal().catch(() => undefined);
    void loadTrailerStudioModal().catch(() => undefined);
  };
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === 'function') {
    ric(run, { timeout: 4000 });
  } else {
    window.setTimeout(run, 2000);
  }
}
