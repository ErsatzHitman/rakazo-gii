import { t } from "@lingui/core/macro";
import type { LiveClientEvent } from "@rakazo/contracts";
import type { CallExchange, LiveThreadState } from "@rakazo/core";
import { createLiveCaptions, retry } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { CallState } from "../call-session.js";

type Shown = Pick<CallState, "phase" | "caption" | "heard" | "exchanges" | "work">;

export interface LiveEventDriver {
  apply(event: LiveClientEvent): void;
  setThread(thread: LiveThreadState): void;
  /** The call picked up: show what the events said while it was ringing. */
  activate(): void;
}

/**
 * Turns the call's events and its thread into what the card shows. Captions come from the server's
 * neutral events; the thread says whether work is running and whether the caller must act on screen.
 */
export function createLiveEventDriver(patch: (patch: Partial<CallState>) => void): LiveEventDriver {
  const captions = createLiveCaptions();
  let thread: LiveThreadState = { work: "idle", secretPending: false, approvalPending: false };
  let active = false;
  let shown: Shown | undefined;
  let exchangesFrom: readonly CallExchange[] | undefined;
  let exchanges: CallExchange[] = [];

  const show = () => {
    if (!active) return;
    const heard = captions.state();
    if (heard.exchanges !== exchangesFrom) {
      exchangesFrom = heard.exchanges;
      exchanges = [...heard.exchanges];
    }
    // What the caller must do on screen outranks the assistant's words, which outrank the caller's.
    const notice = thread.secretPending
      ? t`Hang up, then enter the code on screen.`
      : thread.approvalPending
        ? t`Approve or deny it on screen.`
        : "";
    const next: Shown = {
      phase: heard.assistantSpeaking
        ? "speaking"
        : thread.work === "working"
          ? "thinking"
          : "listening",
      caption: notice || heard.caption,
      heard: thread.secretPending ? "" : heard.heard,
      exchanges,
      work: thread.work,
    };
    if (
      shown &&
      shown.phase === next.phase &&
      shown.caption === next.caption &&
      shown.heard === next.heard &&
      shown.exchanges === next.exchanges &&
      shown.work === next.work
    )
      return;
    shown = next;
    patch(next);
  };

  return {
    apply(event) {
      captions.apply(event);
      show();
    },
    setThread(next) {
      thread = next;
      show();
    },
    activate() {
      active = true;
      show();
    },
  };
}

/**
 * Reads the call's event stream, opening it again after a short outage. If it stays down the call
 * keeps its audio and orb, and only the captions stop.
 */
export async function followLiveEvents(
  open: (signal: AbortSignal) => Promise<AsyncIterable<LiveClientEvent>>,
  onEvent: (event: LiveClientEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  await bestEffort(
    "follow live call events",
    retry(
      async () => {
        for await (const event of await open(signal)) {
          if (signal.aborted) return;
          onEvent(event);
        }
      },
      { attempts: 3, signal },
    ),
  );
}
