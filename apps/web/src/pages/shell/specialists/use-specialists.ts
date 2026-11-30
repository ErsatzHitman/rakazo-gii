import type { Specialist } from "@rakazo/contracts";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../../../lib/query/query";

const NONE: Specialist[] = [];

/**
 * The Chief of Staff's specialists in the selected Space, as the server orders them. Read once;
 * the server's "specialists" and "runs" signals read it again.
 */
export function useSpecialists(): Specialist[] {
  const queries = useSpaceQueries();
  return useQuery(queries.specialists.list.queryOptions()).data ?? NONE;
}
