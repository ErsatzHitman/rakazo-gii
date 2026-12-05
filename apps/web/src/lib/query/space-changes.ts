import type { SpaceChangeKind } from "@rakazo/contracts";
import { CAPABILITY_READ_PATHS } from "@rakazo/contracts";
import { refreshQueriesAfterSignal } from "@rakazo/core";
import type { QueryFilters } from "@tanstack/react-query";
import { queryClient } from "./query";
import type { RpcClient } from "./rpc";

type ReadChangeKind = Exclude<SpaceChangeKind, "computerUpdates">;
/** A procedure as its query key ends, typed so a renamed procedure fails to compile here. */
type Procedure = {
  [Router in keyof RpcClient & string]: readonly [Router, keyof RpcClient[Router] & string];
}[keyof RpcClient & string];

const READS: Record<ReadChangeKind, readonly Procedure[]> = {
  deploymentModel: [],
  capabilities: [],
  integrations: [
    ["connections", "catalog"],
    ["connections", "list"],
    ["connections", "tools"],
  ],
  preferences: [
    ["mcpClients", "list"],
    ["approvalRules", "list"],
    ["approvalRules", "effective"],
    ["autoReview", "get"],
    ["spaceSettings", "overrides"],
  ],
  runs: [
    ["runs", "list"],
    ["routines", "history"],
    ["usage", "breakdown"],
    ["specialists", "list"],
  ],
  specialists: [
    ["specialists", "list"],
    ["specialists", "get"],
    ["specialistProfiles", "list"],
    ["specialistProfiles", "get"],
  ],
  routines: [
    ["routines", "list"],
    ["upcoming", "list"],
    ["morningBriefing", "get"],
  ],
  nativeCalendar: [],
  meetingCalendar: [["meetingCalendar", "upcoming"]],
  meetings: [
    ["meetings", "list"],
    ["meetings", "transcript"],
  ],
  artifacts: [["artifacts", "listSpace"]],
  pages: [
    ["pages", "get"],
    ["pages", "list"],
    ["pageReviews", "get"],
    ["pageReviews", "list"],
    ["pageReviews", "grants"],
    ["pageReviews", "comments"],
    ["pageReviews", "draft"],
  ],
};

const listeners = new Set<(kind: ReadChangeKind) => void>();

/** Calls `listener` on each signal of one kind, for a screen that re-reads something no shared read covers. */
export function onSpaceChange(kind: ReadChangeKind, listener: () => void): () => void {
  const entry = (changed: ReadChangeKind) => {
    if (changed === kind) listener();
  };
  listeners.add(entry);
  return () => {
    listeners.delete(entry);
  };
}

export const isReadChangeKind = (kind: string): kind is ReadChangeKind =>
  Object.hasOwn(READS, kind);

/** Reads again what the server says may have changed; only screens showing it refetch. */
export function spaceChanged(kind: ReadChangeKind, client = queryClient): Promise<void> {
  for (const listener of listeners) listener(kind);
  const procedures = READS[kind].map((procedure) => procedure.join("."));
  const filters: QueryFilters = {
    predicate: ({ queryKey: [path] }) => {
      if (!Array.isArray(path)) return false;
      if (kind === "deploymentModel") return path[2] === "me" || path[2] === "models";
      if (
        kind === "preferences" &&
        (path[2] === "me" ||
          path.slice(-3).join(".") === "models.organizationConnections.available")
      )
        return true;
      if (kind === "capabilities") {
        return CAPABILITY_READ_PATHS.some(
          (procedure) => path.slice(-procedure.split("/").length).join("/") === procedure,
        );
      }
      return procedures.includes(path.slice(-2).join("."));
    },
  };
  return refreshQueriesAfterSignal(client, filters);
}
