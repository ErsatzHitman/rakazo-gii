import type { Href } from "expo-router";

export type DrawerDestinationId =
  | "chat"
  | "specialists"
  | "board"
  | "meetings"
  | "routines"
  | "pages"
  | "artifacts"
  | "integrations";

/** A row in the drawer, and where it goes. Chat is the open conversation: it only closes. */
export type DrawerDestination = { id: DrawerDestinationId; href: Href | null };

/**
 * The drawer's places, in order of use. Each opens with the params the Chief of Staff's profile
 * passes, so it shows the same data there; a place that needs the Chief of Staff waits for it.
 */
export function drawerDestinations({
  chief,
  specialists,
  board,
}: {
  chief: { id: string; name: string; meetingsEnabled: boolean } | null;
  /** The Chief of Staff has started specialists. */
  specialists: boolean;
  /** The account has the Board lab on. */
  board: boolean;
}): DrawerDestination[] {
  const botId = chief?.id;
  return [
    ...(chief ? [{ id: "chat" as const, href: null }] : []),
    ...(chief && specialists
      ? [{ id: "specialists" as const, href: "/specialists" as const }]
      : []),
    ...(board ? [{ id: "board" as const, href: "/board" as const }] : []),
    ...(botId && chief.meetingsEnabled
      ? [{ id: "meetings" as const, href: { pathname: "/meetings", params: { botId } } as const }]
      : []),
    ...(botId
      ? [
          {
            id: "routines" as const,
            href: { pathname: "/routines", params: { botId, name: chief.name } } as const,
          },
          { id: "pages" as const, href: { pathname: "/pages", params: { botId } } as const },
        ]
      : []),
    {
      id: "artifacts",
      href: botId ? { pathname: "/artifacts", params: { botId } } : "/artifacts",
    },
    { id: "integrations", href: "/integrations" },
  ];
}
