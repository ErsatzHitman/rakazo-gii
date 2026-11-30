import type { Bot, Me, Space, SpaceBot } from "@rakazo/contracts";
import { useMemo, useState } from "react";
import { useDesktopBadge } from "../../../lib/platform/use-desktop-badge";
import {
  readBotsSidebarCollapsed,
  writeBotsSidebarCollapsed,
} from "../../../lib/preferences/bots-sidebar-pref";

/** One Space as the sidebar lists it: its name, who shares it, and its Chief of Staff. */
export type SidebarSpace = {
  id: string;
  name: string;
  shared: boolean;
  hasGuests: boolean;
  bots: readonly SpaceBot[];
};

/** What the sidebar shows: whether it is collapsed, every Space with its assistant, and the Dock badge. */
export function useSidebarView({
  userId,
  isMobile,
  bootstrapMe,
  spaces,
  bots,
}: {
  userId: string | undefined;
  isMobile: boolean;
  bootstrapMe: Me | null | undefined;
  spaces: Space[];
  bots: Bot[];
}) {
  // Read while rendering, so returning to chats does not animate the sidebar shut.
  const [collapsed, setCollapsed] = useState(() => readBotsSidebarCollapsed(userId));
  const [collapsedFor, setCollapsedFor] = useState(userId);
  if (collapsedFor !== userId) {
    setCollapsedFor(userId);
    setCollapsed(readBotsSidebarCollapsed(userId));
  }
  function setCollapsedPref(next: boolean) {
    setCollapsed(next);
    writeBotsSidebarCollapsed(userId, next);
  }
  const mini = collapsed && !isMobile;

  const sidebarSpaces = useMemo<SidebarSpace[]>(() => {
    const listed = spaces.length > 0 ? spaces : bootstrapMe ? [undefined] : [];
    return listed.map((space) => {
      const id = space?.id ?? bootstrapMe?.spaceId ?? "";
      return {
        id,
        name: space?.name ?? "",
        shared: space?.shared === true,
        hasGuests: space?.hasGuests === true,
        // The open Space's assistant is the live one; the others are as the last read left them.
        bots: id === bootstrapMe?.spaceId ? bots : (space?.bots ?? []),
      };
    });
  }, [bootstrapMe, bots, spaces]);
  // The Dock badge counts unread chats in every Space.
  const unreadChatCount = sidebarSpaces.reduce(
    (count, space) => count + space.bots.filter((bot) => bot.unread).length,
    0,
  );
  useDesktopBadge(userId ? unreadChatCount : 0);

  return { collapsed, setCollapsed, setCollapsedPref, mini, sidebarSpaces };
}
