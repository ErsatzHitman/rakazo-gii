import { expect, it } from "vitest";
import { destinationForPathname, drawerDestinations } from "./drawer-destinations";

const chief = { id: "bot-1", name: "Chief of Staff", meetingsEnabled: false };
const ids = (input: Parameters<typeof drawerDestinations>[0]) =>
  drawerDestinations(input).map((destination) => destination.id);

it("lists the conversation's places in order of use, leaving out what the account lacks", () => {
  expect(ids({ chief, specialists: false, board: false })).toEqual([
    "chat",
    "routines",
    "pages",
    "artifacts",
    "integrations",
  ]);
});

it("adds specialists, the board and meetings only when there are any to open", () => {
  expect(
    ids({ chief: { ...chief, meetingsEnabled: true }, specialists: true, board: true }),
  ).toEqual([
    "chat",
    "specialists",
    "board",
    "meetings",
    "routines",
    "pages",
    "artifacts",
    "integrations",
  ]);
});

it("opens each place with the params the Chief of Staff's profile passes", () => {
  const hrefs = Object.fromEntries(
    drawerDestinations({
      chief: { ...chief, meetingsEnabled: true },
      specialists: true,
      board: true,
    }).map(({ id, href }) => [id, href]),
  );
  expect(hrefs).toEqual({
    chat: null,
    specialists: "/specialists",
    board: "/board",
    meetings: { pathname: "/meetings", params: { botId: "bot-1" } },
    routines: { pathname: "/routines", params: { botId: "bot-1", name: "Chief of Staff" } },
    pages: { pathname: "/pages", params: { botId: "bot-1" } },
    artifacts: { pathname: "/artifacts", params: { botId: "bot-1" } },
    integrations: "/integrations",
  });
});

it("keeps the places that need no Chief of Staff before the conversation has loaded", () => {
  expect(drawerDestinations({ chief: null, specialists: false, board: false })).toEqual([
    { id: "artifacts", href: "/artifacts" },
    { id: "integrations", href: "/integrations" },
  ]);
});

it("names the place a route belongs to, and none for a route without a row", () => {
  expect(destinationForPathname("/", "android")).toBe("chat");
  expect(destinationForPathname("/routine-runs", "android")).toBe("routines");
  expect(destinationForPathname("/page-review", "android")).toBe("pages");
  expect(destinationForPathname("/mcp-server", "android")).toBe("integrations");
  expect(destinationForPathname("/bot-profile", "android")).toBeNull();
  expect(destinationForPathname("/nowhere", "android")).toBeNull();
});

it("selects no row on iOS for the places it presents as sheets", () => {
  expect(destinationForPathname("/specialists", "ios")).toBeNull();
  expect(destinationForPathname("/skills", "ios")).toBeNull();
  expect(destinationForPathname("/routines", "ios")).toBe("routines");
});
