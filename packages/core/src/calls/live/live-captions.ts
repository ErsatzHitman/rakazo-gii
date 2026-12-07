// Stub from ws1-foundation; owner replaces the body and keeps every signature.
import type { LiveClientEvent } from "@rakazo/contracts";
import type { CallExchange } from "../call-session.js";

export const LIVE_CAPTION_TAIL_CHARS = 160;

export interface LiveCaptionState {
  /** Tail of what the assistant is saying or just said. */
  caption: string;
  /** Tail of what the user said last. */
  heard: string;
  /** Finals only. */
  exchanges: readonly CallExchange[];
  assistantSpeaking: boolean;
  userSpeaking: boolean;
}

export interface LiveCaptions {
  apply(event: LiveClientEvent): LiveCaptionState;
  state(): LiveCaptionState;
  reset(): void;
}

const EMPTY: LiveCaptionState = {
  caption: "",
  heard: "",
  exchanges: [],
  assistantSpeaking: false,
  userSpeaking: false,
};

/** A late user final never replaces the assistant tail; a turn stops growing at 32 KiB. */
export function createLiveCaptions(): LiveCaptions {
  let current = EMPTY;
  return {
    apply: (_event) => current,
    state: () => current,
    reset: () => {
      current = EMPTY;
    },
  };
}
