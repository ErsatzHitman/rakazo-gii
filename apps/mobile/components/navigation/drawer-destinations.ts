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

const destinationRoutes: Record<Exclude<DrawerDestinationId, "chat">, readonly string[]> = {
  specialists: ["/specialists", "/specialist"],
  board: ["/board", "/new-ticket"],
  meetings: ["/meetings", "/meeting-calendar", "/meeting-transcript"],
  routines: ["/routines", "/routine", "/routine-runs"],
  pages: ["/pages", "/page-review", "/shared-pages", "/page-share"],
  artifacts: ["/artifacts", "/artifact"],
  integrations: ["/integrations", "/mcp-server", "/skills", "/skill", "/plugin", "/tool-source"],
};

/** iOS presents these as sheets over the screen, so no row is selected for them. */
const sheetsOnIos: readonly DrawerDestinationId[] = ["specialists", "integrations"];

/** The place a route belongs to, or null when no row stands for it. */
export function destinationForPathname(pathname: string, os: string): DrawerDestinationId | null {
  if (pathname === "/") return "chat";
  for (const [id, routes] of Object.entries(destinationRoutes) as [
    keyof typeof destinationRoutes,
    readonly string[],
  ][]) {
    if (!routes.includes(pathname)) continue;
    return os === "ios" && sheetsOnIos.includes(id) ? null : id;
  }
  return null;
}
