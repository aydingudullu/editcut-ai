type ProgressListener = (detail: string) => void;

const listeners = new Set<ProgressListener>();

export function emitMagicProgress(detail: string): void {
  const clean = detail.trim();
  if (!clean) return;
  listeners.forEach((fn) => {
    try {
      fn(clean);
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribeMagicProgress(listener: ProgressListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
