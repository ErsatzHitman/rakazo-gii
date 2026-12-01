import { bestEffort } from "@rakazo/logging/best-effort";
import type { RefObject } from "react";
import type { createSpaceRpc, RpcClient } from "../../lib/query/rpc";
import { selectedSpaceId, selectSpace } from "../../lib/query/rpc";
import type { useSpaceRoster } from "./sidebar/use-space-roster";

type Roster = ReturnType<typeof useSpaceRoster>;

/** Renames a space, then shows the new name even when the refresh that follows fails. */
export async function commitSpaceRename(input: {
  rename: () => Promise<void>;
  apply: () => void;
  refresh: () => Promise<void>;
}): Promise<void> {
  await input.rename();
  input.apply();
  await bestEffort("refresh the space list after a rename", input.refresh());
}

/** Renaming, removing, and leaving a space; leaving the open one reloads like a space switch. */
export function useSpaceActions({
  rpc,
  alive,
  setSpaces,
  refreshBots,
  bootstrapMe,
  closePanel,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  alive: RefObject<boolean>;
  setSpaces: Roster["setSpaces"];
  refreshBots: Roster["refreshBots"];
  bootstrapMe: Roster["bootstrapMe"];
  closePanel: () => void;
}) {
  async function renameSpace(spaceId: string, name: string, client: RpcClient) {
    await commitSpaceRename({
      rename: async () => {
        await client.spaces.rename({ spaceId, name });
      },
      apply: () => {
        setSpaces((current) =>
          current.map((space) => (space.id === spaceId ? { ...space, name } : space)),
        );
      },
      refresh: () => refreshBots(),
    });
  }

  async function removeSpace(spaceId: string) {
    const result = await rpc.spaces.remove({ spaceId });
    if (!alive.current) return;
    closePanel();
    const effectiveSpaceId = selectedSpaceId() ?? bootstrapMe?.spaceId;
    if (effectiveSpaceId === spaceId) {
      // The auth boundary changed, so reload like a space switch.
      if (selectSpace(result.activeSpaceId)) {
        window.location.assign("/app");
        return;
      }
    }
    await refreshBots();
  }

  async function leftSpace(spaceId: string, activeSpaceId: string) {
    const effectiveSpaceId = selectedSpaceId() ?? bootstrapMe?.spaceId;
    // Leaving the open space changes the auth boundary, so reload like a space switch.
    if (effectiveSpaceId === spaceId && selectSpace(activeSpaceId)) {
      window.location.assign("/app");
      return;
    }
    await refreshBots();
  }

  return { renameSpace, removeSpace, leftSpace };
}
