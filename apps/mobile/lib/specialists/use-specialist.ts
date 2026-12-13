import { isSpecialistNotFound } from "@rakazo/core";
import { useIsFocused } from "expo-router";
import { useSpaceChanges } from "../api/roster-signals";
import { rpcQuery, useSave } from "../query/query";
import { useScreenQuery } from "../query/screen-query";
import { specialistForCard } from "./specialists";
import { useSpecialistSignal } from "./use-specialist-signal";

/**
 * One specialist, named by its run or by the card it left in the conversation. It is read again
 * on each signal, including its own stream while the screen is in front, and Stop ends it.
 */
export function useSpecialist({
  runId,
  cardMessageId,
}: {
  runId?: string;
  cardMessageId?: string;
}) {
  const focused = useIsFocused();
  const list = useScreenQuery(rpcQuery("specialists/list"), { enabled: !runId });
  const resolvedRunId = runId || specialistForCard(list.data, cardMessageId)?.runId;
  const read = rpcQuery("specialists/get", { runId: resolvedRunId ?? "" });
  const detail = useScreenQuery(
    {
      queryKey: [...read.queryKey, "optional"],
      async queryFn(context) {
        try {
          return await read.queryFn(context);
        } catch (error) {
          // Replace the cached report so a later failed refresh cannot bring it back.
          if (isSpecialistNotFound(error)) return null;
          throw error;
        }
      },
    },
    { enabled: Boolean(resolvedRunId) },
  );
  const refetch = () => detail.refetch({ cancelRefetch: false });
  const live = focused && Boolean(resolvedRunId);
  useSpaceChanges("specialists", refetch, live);
  useSpecialistSignal(resolvedRunId, refetch, live);
  const stop = useSave({
    save: (id: string, send) => send("specialists/stop", { runId: id }),
    stale: [read.queryKey, rpcQuery("specialists/list").queryKey],
  });
  return {
    detail,
    list,
    stop,
    runId: resolvedRunId,
    missing: resolvedRunId ? detail.isSuccess && detail.data === null : list.isSuccess,
  };
}
