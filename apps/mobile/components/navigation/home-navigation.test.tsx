// @vitest-environment jsdom
import type { NativeStackNavigationOptions } from "expo-router";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ADD_SERVER } from "../../lib/api/server-menu";
import { PaneLayoutContext } from "../../lib/layout/pane-layout";
import { drawerHome, drawerOpen } from "../../lib/navigation/drawer";
import { HomeNavigation } from "./home-navigation";

const mocks = vi.hoisted(() => ({
  options: {} as NativeStackNavigationOptions,
  onServerAction: vi.fn(),
  organizationSwitchActions: vi.fn((): { id: string; title: string }[] => []),
}));

vi.mock("expo-router", () => {
  const nav = { isFocused: () => true };
  const router = { push: vi.fn() };
  return {
    Stack: {
      Screen: ({ options }: { options: NativeStackNavigationOptions }) => {
        mocks.options = options;
        return null;
      },
    },
    useNavigation: () => nav,
    useRouter: () => router,
  };
});
vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("../../lib/api/api", () => ({
  currentApiBase: () => "https://default.example",
  selectedSpaceId: () => "space-1",
  subscribeSpaceSelection: () => () => {},
}));
vi.mock("../../lib/api/api-server", () => ({ selectSpace: vi.fn() }));
vi.mock("../../lib/api/saved-servers", () => ({ savedServers: () => [] }));
vi.mock("../../lib/api/server-config", () => ({ DEFAULT_API: "https://default.example" }));
vi.mock("../../lib/api/use-server-menu-action", () => ({
  useServerMenuAction: () => mocks.onServerAction,
}));
vi.mock("../../lib/query/query", () => ({ rpcQuery: vi.fn() }));
vi.mock("../../lib/query/screen-query", () => ({
  useScreenQuery: () => ({ data: { spaces: [{ id: "space-1", name: "Studio" }] } }),
}));
vi.mock("../../lib/spaces/organizations", () => ({
  activeOrganization: () => ({ name: "Studio" }),
  organizationSwitchActions: mocks.organizationSwitchActions,
  useOrganizations: () => ({}),
}));
vi.mock("../../lib/specialists/use-specialists", () => ({ useSpecialists: () => ({}) }));
vi.mock("../../lib/native/native-controls", () => ({ iosAtLeast: () => true }));
vi.mock("../../lib/thread/scroll/thread-edges", () => ({ threadEdgeOptions: () => ({}) }));
vi.mock("../thread/header/chat-header-title", () => ({ ChatHeaderTitle: () => null }));
vi.mock("../native/glass-icon-button", () => ({ GlassIconButton: () => null }));

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("opens server recovery from the home header with a session and only the default server", () => {
  act(() => root.render(<HomeNavigation signedIn chief={null} />));
  const button = mocks.options.unstable_headerLeftItems?.({ tintColor: undefined })[0];
  if (button?.type !== "button") throw new Error("Missing drawer button");

  act(() => button.onPress());

  expect(drawerOpen()).toBe(true);
  const menu = drawerHome()?.menu;
  expect(menu?.actions).toContainEqual(expect.objectContaining({ id: ADD_SERVER }));
  menu?.onAction(ADD_SERVER);
  expect(mocks.onServerAction).toHaveBeenCalledWith(ADD_SERVER);
});

it("names the only Space without offering a switch to itself", () => {
  act(() => root.render(<HomeNavigation signedIn chief={{ id: "chief", name: "Chief" }} />));
  expect(drawerHome()?.menu).toMatchObject({ title: "Studio", actions: [] });
});

it("shows a shared Space and organization name once without removing any choices", () => {
  const choices = [
    { id: "organization:studio", title: "Studio" },
    { id: "organization:other", title: "Other" },
  ];
  mocks.organizationSwitchActions.mockReturnValueOnce(choices);
  act(() => root.render(<HomeNavigation signedIn chief={{ id: "chief", name: "Chief" }} />));

  expect(drawerHome()?.menu).toMatchObject({
    title: "Studio",
    detail: [],
    actions: [{ id: "organizations", subactions: choices }],
  });
});

it("withdraws the menu and its header button when the session ends", () => {
  act(() => root.render(<HomeNavigation signedIn chief={null} />));
  act(() => root.render(<HomeNavigation signedIn={false} chief={null} />));

  expect(drawerHome()).toBeNull();
  expect(mocks.options.unstable_headerLeftItems).toBeUndefined();
});

it("shows the menu opener only while the menu is not a sidebar", () => {
  const pane = (persistent: boolean) => (
    <PaneLayoutContext.Provider
      value={{ width: 700, start: 300, persistent, sheet: { left: 0, right: 0 } }}
    >
      <HomeNavigation signedIn chief={null} />
    </PaneLayoutContext.Provider>
  );

  act(() => root.render(pane(true)));
  expect(mocks.options.headerLeft).toBeUndefined();
  expect(mocks.options.unstable_headerLeftItems).toBeUndefined();

  act(() => root.render(pane(false)));
  expect(mocks.options.unstable_headerLeftItems?.({ tintColor: undefined })).toHaveLength(1);
});
