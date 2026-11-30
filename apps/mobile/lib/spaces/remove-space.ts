import { ph, t } from "@lingui/core/macro";
import { selectedSpaceId } from "../api/api";
import { adoptDeletedSpaceFallback, selectSpace } from "../api/api-server";
import type { MobileSpace } from "../api/mobile-types";
import type { SaveSend } from "../query/query";

export function canDeleteSpace(space: Pick<MobileSpace, "isDefault" | "canDelete">) {
  return !space.isDefault && space.canDelete === true;
}

/** Names every bot that goes with the space, archived and other members' included. */
export function deleteSpaceTitle(space: Pick<MobileSpace, "name" | "botCount">) {
  const bots = space.botCount ?? 0;
  if (bots === 0) return t`Delete ${ph({ name: space.name })}?`;
  if (bots === 1) return t`Delete ${ph({ name: space.name })} and its bot?`;
  return t`Delete ${ph({ name: space.name })} and its ${ph({ count: bots })} bots?`;
}

/** Deletes the space, and moves to the one the server falls back to when it was the selected one. */
export async function removeSpace(spaceId: string, send: SaveSend) {
  const { activeSpaceId } = await send("spaces/remove", { spaceId });
  if (selectedSpaceId() !== spaceId) return;
  if (await selectSpace(activeSpaceId)) return;
  if (!(await adoptDeletedSpaceFallback(activeSpaceId)))
    throw new Error(t`Could not switch spaces`);
}
