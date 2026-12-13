// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act, createContext } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RootScreen, useRouteSession } from "./root-screen";

const router = { canGoBack: vi.fn(() => false), back: vi.fn(), dismissTo: vi.fn() };
const readSession = vi.fn<() => Promise<string | undefined>>();
let generation = 0;
let saving = false;
let focused = true;
vi.mock("expo-router", () => ({ useIsFocused: () => focused, useRouter: () => router }));
vi.mock("../bots/avatar-life", () => ({ AvatarScreenFocus: createContext(true) }));
vi.mock("../api/session", () => ({
  currentSessionGeneration: () => generation,
  subscribeSessionGeneration: () => () => {},
  sessionSaveInProgress: () => saving,
  snapshotSessionToken: async () => {
    const value = await readSession();
    return value === undefined ? { ok: false } : { ok: true, value };
  },
}));

let root: ReturnType<typeof createRoot>;
const Screen = vi.fn(() => null);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  generation = 0;
  saving = false;
  focused = true;
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function Stack({ name, ready }: { name: string; ready: number }) {
  const signedIn = useRouteSession(ready, name);
  return (
    <RootScreen key={name} name={name} signedIn={signedIn}>
      <Screen />
    </RootScreen>
  );
}

function show(name: string, ready = generation) {
  return act(async () => root.render(<Stack name={name} ready={ready} />));
}

it("returns a signed-out Settings link to Home without starting any Settings reads", async () => {
  readSession.mockResolvedValueOnce("");
  await show("(settings)");
  expect(Screen).not.toHaveBeenCalled();
  expect(router.dismissTo).toHaveBeenCalledExactlyOnceWith("/");
});

it("waits for a signed-in cold link and opens later screens without another read", async () => {
  const session = deferred<string>();
  readSession.mockReturnValueOnce(session.promise);
  await show("board");
  expect(Screen).not.toHaveBeenCalled();
  await act(async () => session.resolve("test-session"));
  expect(Screen).toHaveBeenCalled();
  Screen.mockClear();
  await show("(settings)");
  expect(Screen).toHaveBeenCalled();
  expect(readSession).toHaveBeenCalledTimes(1);
  expect(router.dismissTo).not.toHaveBeenCalled();
});

it("ignores an old read and waits for the new session to settle before redirecting", async () => {
  const previous = deferred<string>();
  readSession.mockReturnValueOnce(previous.promise).mockResolvedValueOnce("");
  await show("board");
  saving = true;
  generation++;
  await show("board", 0);
  await act(async () => previous.resolve("previous-session"));
  expect(readSession).toHaveBeenCalledTimes(1);
  expect(router.dismissTo).not.toHaveBeenCalled();
  saving = false;
  await show("board");
  expect(Screen).not.toHaveBeenCalled();
  expect(router.dismissTo).toHaveBeenCalledExactlyOnceWith("/");
});

it("tries the next link after an unreadable store instead of caching a sign-out", async () => {
  readSession.mockResolvedValueOnce(undefined).mockResolvedValueOnce("test-session");
  await show("index");
  Screen.mockClear();
  await show("(settings)");
  expect(Screen).toHaveBeenCalled();
  expect(router.dismissTo).not.toHaveBeenCalled();
});

it("returns to sign-in after a failed save that never published a ready generation", async () => {
  readSession.mockResolvedValueOnce("");
  await show("sign-in");
  generation++;
  saving = true;
  await show("sign-in", 0);
  saving = false;
  router.canGoBack.mockReturnValueOnce(true);
  Screen.mockClear();
  await show("(settings)", 0);
  expect(Screen).not.toHaveBeenCalled();
  expect(router.back).toHaveBeenCalledOnce();
});

it("waits for an in-progress rotation before admitting a new link", async () => {
  readSession.mockResolvedValueOnce("test-session").mockResolvedValueOnce("rotated-session");
  await show("index");
  generation++;
  saving = true;
  Screen.mockClear();
  await show("board", 0);
  expect(Screen).not.toHaveBeenCalled();
  expect(router.dismissTo).not.toHaveBeenCalled();
  saving = false;
  // A rotation finishes its write before it publishes the ready session.
  await show("board", 0);
  expect(router.dismissTo).not.toHaveBeenCalled();
  await show("board");
  expect(Screen).toHaveBeenCalled();
});

it("leaves sign-out navigation to the open screen but blocks a new link afterwards", async () => {
  readSession.mockResolvedValueOnce("test-session").mockResolvedValueOnce("");
  await show("(settings)");
  generation++;
  await show("(settings)");
  expect(router.dismissTo).not.toHaveBeenCalled();
  await show("sign-in");
  Screen.mockClear();
  router.canGoBack.mockReturnValueOnce(true);
  await show("(settings)");
  expect(Screen).not.toHaveBeenCalled();
  expect(router.back).toHaveBeenCalledTimes(1);
  expect(router.dismissTo).not.toHaveBeenCalled();
});

it("does not dismiss a public screen covering a signed-out link", async () => {
  readSession.mockResolvedValueOnce("");
  focused = false;
  await show("board");
  expect(router.canGoBack).not.toHaveBeenCalled();
  focused = true;
  await show("board");
  expect(router.dismissTo).toHaveBeenCalledExactlyOnceWith("/");
});

it("keeps Home, sign-in, server setup, incoming shares and unknown links available", async () => {
  readSession.mockResolvedValueOnce("");
  for (const name of ["index", "sign-in", "server", "share", "+not-found"]) {
    Screen.mockClear();
    await show(name);
    expect(Screen, name).toHaveBeenCalled();
  }
  expect(router.dismissTo).not.toHaveBeenCalled();
});
