export type LiveLevels = { mic: number; out: number };

const SILENT: LiveLevels = { mic: 0, out: 0 };
let current = SILENT;
const listeners = new Set<(levels: LiveLevels) => void>();

/** The latest smoothed audio levels, 0 to 1; no React state, so the orb reads it without renders. */
export function publishLevels(levels: LiveLevels): void {
  current = levels;
  for (const listener of listeners) listener(levels);
}

export function resetLevels(): void {
  publishLevels(SILENT);
}

export function currentLevels(): LiveLevels {
  return current;
}

export function subscribeLevels(listener: (levels: LiveLevels) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
