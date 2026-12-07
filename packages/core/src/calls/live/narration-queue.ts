// Stub from ws1-foundation; owner replaces the body and keeps every signature.
import type { VoiceUpdate } from "./voice-updates.js";

export class NarrationQueue {
  // biome-ignore lint/complexity/noUselessConstructor: the frozen signature takes options the owner will use
  constructor(_options?: { now?: () => number }) {}

  offer(_update: VoiceUpdate): void {}

  setSpeech(_state: { user: boolean; assistant: boolean }): void {}

  setRunWorking(_working: boolean): void {}

  noteDelegateAck(): void {}

  /** Barge-in: clears pending status, keeps an unspoken result. */
  hush(): void {}

  /** Hang-up. */
  clear(): void {}

  /** The spoken update that is due now, or undefined. */
  take(): VoiceUpdate | undefined {
    return undefined;
  }

  /** Milliseconds until something may be due; undefined when nothing is pending. */
  nextDueInMs(): number | undefined {
    return undefined;
  }
}
