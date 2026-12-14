// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { AdminPluginsPage } from "../plugins/AdminPluginsPage";
import { AdminPage } from "./AdminPage";

const me = vi.hoisted(() => vi.fn());
vi.mock("../../lib/query/query", () => ({
  useSpaceQueries: () => ({
    me: { queryOptions: () => ({ queryKey: ["me"], queryFn: me }) },
  }),
}));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
}));
vi.mock("../plugins/PluginSubmissionsPanel", () => ({
  PluginSubmissionsPanel: () => <p>Queue</p>,
}));

async function open(path: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createQueryRoot(
    host,
    new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const router = createMemoryRouter(
    [
      { path: "/app", element: <p>App</p> },
      { path: "/admin", element: <AdminPage /> },
      { path: "/admin/plugins", element: <AdminPluginsPage /> },
    ],
    { initialEntries: ["/app", path] },
  );
  onTestFinished(() => {
    act(() => root.unmount());
    router.dispose();
    root.queryClient.clear();
    me.mockReset();
    vi.unstubAllGlobals();
  });
  await act(async () => root.render(<RouterProvider router={router} />));
  await act(flush);
  return { host, router };
}

it("keeps the submissions deep link until Retry confirms admin access", async () => {
  me.mockRejectedValueOnce(new Error("Offline")).mockResolvedValue({ isAdmin: true });
  const { host, router } = await open("/admin/plugins");
  const retry = host.querySelector<HTMLButtonElement>('[role="alert"] button');
  expect(retry?.textContent).toBe("Retry");
  expect(router.state.location.pathname).toBe("/admin/plugins");
  expect(host.textContent).not.toContain("Queue");
  await act(async () => retry?.click());
  await act(flush);
  expect(host.textContent).toContain("Queue");
});

it("redirects a confirmed non-admin instead of rendering submissions", async () => {
  me.mockResolvedValue({ isAdmin: false });
  const { router } = await open("/admin/plugins");
  expect(router.state.location.pathname).toBe("/app");
});

it("replaces a direct submissions link with Admin so Back cannot reopen it", async () => {
  me.mockResolvedValue({ isAdmin: true });
  const { host, router } = await open("/admin/plugins");
  await act(async () => host.querySelector<HTMLAnchorElement>("header a")?.click());
  expect(router.state.location.pathname).toBe("/admin");
  await act(async () => router.navigate(-1));
  expect(router.state.location.pathname).toBe("/app");
});

it("returns to the original Admin entry when opened from the menu", async () => {
  me.mockResolvedValue({ isAdmin: true });
  const { host, router } = await open("/admin");
  const original = router.state.location.key;
  await act(async () => host.querySelector<HTMLAnchorElement>("nav a")?.click());
  expect(router.state.location.pathname).toBe("/admin/plugins");
  await act(async () => host.querySelector<HTMLAnchorElement>("header a")?.click());
  expect(router.state.location.key).toBe(original);
});
