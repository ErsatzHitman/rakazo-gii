import { useIsFocused } from "expo-router";
import { useSpaceChanges } from "../api/roster-signals";
import { rpcQuery } from "../query/query";
import { useScreenQuery } from "../query/screen-query";

/**
 * The specialists the Chief of Staff has started. Read once, then again on each signal that a
 * specialist started, moved on or ended, and when a run starts or ends.
 */
export function useSpecialists({ enabled = true }: { enabled?: boolean } = {}) {
  const focused = useIsFocused();
  const query = useScreenQuery(rpcQuery("specialists/list"), { enabled });
  const refetch = () => query.refetch({ cancelRefetch: false });
  useSpaceChanges("specialists", refetch, enabled && focused);
  useSpaceChanges("runs", refetch, enabled && focused);
  return query;
}
