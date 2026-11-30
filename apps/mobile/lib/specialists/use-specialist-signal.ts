import { abortableDelay, isRetryableError, reconnectDelayMs, retryDelayMs } from "@rakazo/core";
import { useEffect, useRef } from "react";
import { subscribeSpecialist } from "../api/api-live";
import { currentSessionGeneration } from "../api/session";
import { useAppForeground } from "../platform/app-foreground";

/**
 * Runs `onChange` while enabled and in the foreground: when the stream of one specialist opens,
 * which catches up on anything missed, and each time its conversation changes.
 */
export function useSpecialistSignal(
  runId: string | undefined,
  onChange: () => unknown,
  enabled: boolean,
) {
  const foreground = useAppForeground();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    if (!runId || !enabled || !foreground) return;
    const abort = new AbortController();
    const generation = currentSessionGeneration();
    void (async () => {
      let backoff = 1_000;
      while (!abort.signal.aborted && generation === currentSessionGeneration()) {
        let failure: unknown;
        let opened = false;
        try {
          await subscribeSpecialist(
            runId,
            () => {
              opened = true;
              void onChangeRef.current();
            },
            abort.signal,
          );
        } catch (error) {
          failure = error;
        }
        if (abort.signal.aborted) return;
        // Asking again cannot change a refusal, such as a specialist that is gone.
        if (failure !== undefined && !isRetryableError(failure)) return;
        if (opened) backoff = 1_000;
        await abortableDelay(
          opened ? reconnectDelayMs(failure) : retryDelayMs(failure, backoff),
          abort.signal,
        );
        backoff = Math.min(backoff * 2, 30_000);
      }
    })();
    return () => abort.abort();
  }, [runId, enabled, foreground]);
}
