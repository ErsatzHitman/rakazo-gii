import type { LiveClientEvent } from "@rakazo/contracts";
import { sliceWellFormed } from "../../primitives/utf8.js";
import type { CallExchange } from "../call-session.js";

export const LIVE_CAPTION_TAIL_CHARS = 160;
/** One turn stops growing here; the stream bounds each event, this bounds what is kept. */
const MAX_TURN_CHARS = 32 * 1024;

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

/** The last `LIVE_CAPTION_TAIL_CHARS` of `text`, never starting inside a surrogate pair. */
function captionTail(text: string): string {
  if (text.length <= LIVE_CAPTION_TAIL_CHARS) return text;
  let start = text.length - LIVE_CAPTION_TAIL_CHARS;
  const unit = text.charCodeAt(start);
  if (unit >= 0xdc00 && unit <= 0xdfff) start += 1;
  return text.slice(start).trimStart();
}

/**
 * Each caption event carries the whole text of its item so far (its tail), so a later event for
 * an item replaces the earlier one. A late user final never replaces the assistant tail; a turn
 * stops growing at 32 KiB.
 */
export function createLiveCaptions(): LiveCaptions {
  let current = EMPTY;
  /** The newest item of each speaker: an older item's late event must not take its tail back. */
  const newest: { user?: string; assistant?: string } = {};
  const seen = new Set<string>();
  const exchangeIndex = new Map<string, number>();

  const follows = (role: "user" | "assistant", itemId: string): boolean => {
    const key = `${role}:${itemId}`;
    if (!seen.has(key)) {
      seen.add(key);
      newest[role] = itemId;
    }
    return newest[role] === itemId;
  };

  const withFinal = (
    state: LiveCaptionState,
    role: "user" | "assistant",
    itemId: string,
    text: string,
  ): LiveCaptionState => {
    const line: CallExchange = { role: role === "user" ? "user" : "bot", text };
    const at = exchangeIndex.get(`${role}:${itemId}`);
    if (at === undefined) {
      exchangeIndex.set(`${role}:${itemId}`, state.exchanges.length);
      return { ...state, exchanges: [...state.exchanges, line] };
    }
    return {
      ...state,
      exchanges: state.exchanges.map((existing, index) => (index === at ? line : existing)),
    };
  };

  const apply = (event: LiveClientEvent): LiveCaptionState => {
    switch (event.type) {
      case "caption": {
        const text =
          event.text.length > MAX_TURN_CHARS
            ? sliceWellFormed(event.text, MAX_TURN_CHARS)
            : event.text;
        let next = current;
        if (follows(event.role, event.itemId)) {
          const tail = captionTail(text);
          next = event.role === "assistant" ? { ...next, caption: tail } : { ...next, heard: tail };
        }
        if (event.final && text) next = withFinal(next, event.role, event.itemId, text);
        current = next;
        return current;
      }
      case "speaking": {
        const key = event.who === "assistant" ? "assistantSpeaking" : "userSpeaking";
        if (current[key] !== event.speaking) current = { ...current, [key]: event.speaking };
        return current;
      }
      case "interrupted":
        if (current.assistantSpeaking) current = { ...current, assistantSpeaking: false };
        return current;
      case "ended":
        if (current.assistantSpeaking || current.userSpeaking) {
          current = { ...current, assistantSpeaking: false, userSpeaking: false };
        }
        return current;
      default:
        return current;
    }
  };

  return {
    apply,
    state: () => current,
    reset: () => {
      current = EMPTY;
      newest.user = undefined;
      newest.assistant = undefined;
      seen.clear();
      exchangeIndex.clear();
    },
  };
}
