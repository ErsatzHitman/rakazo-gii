import { abortableDelay, CALL_FAREWELL_TIMEOUT_MS } from "@rakazo/core";
import { LIVE_EXTEND_REMAINING_SECONDS } from "../../voice/live-metering.js";
import type { LiveLimits } from "./live-seams.js";

/** A goodbye closes the call once the assistant has said its own, or after this long. */
export const LIVE_FAREWELL_WAIT_MS = CALL_FAREWELL_TIMEOUT_MS;

/** How long a delegate waits for the user's final transcript that the model already acted on. */
export const LIVE_TRANSCRIPT_WAIT_MS = 1500;

/** Delegates one session may start in a rolling minute. */
export const LIVE_DELEGATES_PER_MINUTE = 6;
/** Stops have their own allowance, so a capped session can still be stopped. */
export const LIVE_STOPS_PER_MINUTE = 12;
export const LIVE_RATE_WINDOW_MS = 60_000;
/** This many refusals in a row, with no accepted request between, end the session. */
export const LIVE_MAX_CONSECUTIVE_TRIPS = 3;

/** A thread follow that fails this many times in a row, with nothing handled between, ends the call. */
export const LIVE_FOLLOW_MAX_FAILURES = 3;
export const LIVE_FOLLOW_RETRY_DELAYS_MS: readonly number[] = [250, 1000];

/** Seconds of quiet after which the call ends: the work's wait while a run is active, otherwise the idle wait. */
export function quietLimitSeconds(limits: LiveLimits, runActive: boolean): number {
  return runActive ? limits.standbyMaxSeconds : limits.idleTimeoutSeconds;
}

/** Milliseconds after the start of a call at which `reservedSeconds` of reservation will have 20 s left. */
export function extendDueMs(reservedSeconds: number): number {
  return Math.max(0, reservedSeconds - LIVE_EXTEND_REMAINING_SECONDS) * 1000;
}

/**
 * A timer that can be re-armed: arming replaces any pending firing. It waits with
 * `abortableDelay`, so cancelling is immediate and a stopped session leaves nothing running.
 */
export interface LiveTimer {
  arm(delayMs: number): void;
  cancel(): void;
}

export function createLiveTimer(onFire: () => void): LiveTimer {
  let pending: AbortController | undefined;
  const cancel = () => {
    pending?.abort();
    pending = undefined;
  };
  return {
    arm(delayMs) {
      cancel();
      const own = new AbortController();
      pending = own;
      void abortableDelay(delayMs, own.signal).then(() => {
        if (own.signal.aborted) return;
        pending = undefined;
        onFire();
      });
    },
    cancel,
  };
}

/** A rolling window that admits at most `limit` events in any `windowMs`. */
export interface LiveRateWindow {
  /** Records an event and returns true when it is within the allowance. */
  take(now: number): boolean;
}

export function createLiveRateWindow(
  limit: number,
  windowMs = LIVE_RATE_WINDOW_MS,
): LiveRateWindow {
  const taken: number[] = [];
  return {
    take(now) {
      while (taken.length > 0 && now - taken[0]! >= windowMs) taken.shift();
      if (taken.length >= limit) return false;
      taken.push(now);
      return true;
    },
  };
}
