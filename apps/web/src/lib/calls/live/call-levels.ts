/** How loud each side of a live call is right now, 0 to 1. */
export interface CallLevels {
  input: number;
  output: number;
}

const SILENT: CallLevels = { input: 0, output: 0 };
let sampler: (() => CallLevels) | null = null;

/** The live call installs a sampler while it runs; nothing is measured until something reads it. */
export function setLevelSampler(next: (() => CallLevels) | null): void {
  sampler = next;
}

export function readCallLevels(): CallLevels {
  return sampler?.() ?? SILENT;
}
