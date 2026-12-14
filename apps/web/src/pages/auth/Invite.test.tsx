// @vitest-environment jsdom
import { ORPCError } from "@orpc/client";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../lib/query/query";
import { InvitePage } from "./Invite";
import { JoinOrganizationPage } from "./JoinOrganization";

const { preview, accept, selectSpace } = vi.hoisted(() => ({
  preview: vi.fn(),
  accept: vi.fn(),
  selectSpace: vi.fn(() => true),
}));

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  Button: ({
    pendingLabel: _pendingLabel,
    ...props
  }: ComponentProps<"button"> & { pendingLabel?: ReactNode }) => <button {...props} />,
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(" "),
}));
vi.mock("./Auth", () => ({
  submitClass: "",
  AuthFrame: ({
    title,
    onSubmit,
    children,
  }: {
    title: ReactNode;
    onSubmit: (event: React.FormEvent) => void;
    children: ReactNode;
  }) => (
    <form onSubmit={onSubmit}>
      <h1>{title}</h1>
      {children}
    </form>
  ),
}));
vi.mock("../../lib/query/rpc", () => {
  const rpc = {
    spaces: { invites: { preview, accept } },
    organizations: { invitations: { preview, accept } },
  };
  return { rpc, selectSpace, selectedSpaceId: () => null, createSpaceRpc: () => rpc };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render(path = "/invite/token-1") {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/invite/:token" element={<InvitePage />} />
          <Route
            path="/join/:invitationId"
            element={
              <QueryClientProvider client={queryClient}>
                <JoinOrganizationPage />
              </QueryClientProvider>
            }
          />
          <Route path="/app" element={<p>App</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}

async function submit() {
  await act(async () => host.querySelector("form")?.requestSubmit());
}

it("joins the space and opens it", async () => {
  preview.mockResolvedValue({
    spaceId: "space-shared",
    spaceName: "Home",
    inviterName: "Ada",
    alreadyMember: false,
  });
  accept.mockResolvedValue({ spaceId: "space-shared" });
  await render();
  // Without the remembered space, so recovery from a stale one cannot lose the invite.
  expect(preview).toHaveBeenCalledWith({ token: "token-1" }, { context: { spaceId: null } });
  expect(host.querySelector("h1")?.textContent).toBe("Join Home");
  expect(host.textContent).toContain("Ada invited you");
  expect(accept).not.toHaveBeenCalled();

  await submit();
  expect(accept).toHaveBeenCalledWith({ token: "token-1" }, { context: { spaceId: null } });
  expect(selectSpace).toHaveBeenCalledWith("space-shared");
  expect(host.textContent).toBe("App");
});

it("opens the space straight away for someone already in it", async () => {
  preview.mockResolvedValue({
    spaceId: "space-shared",
    spaceName: "Home",
    inviterName: "Ada",
    alreadyMember: true,
  });
  await render();
  expect(accept).not.toHaveBeenCalled();
  expect(selectSpace).toHaveBeenCalledWith("space-shared");
  expect(host.textContent).toBe("App");
});

it("says a used or expired link is no longer valid", async () => {
  preview.mockRejectedValue(new ORPCError("NOT_FOUND"));
  await render();
  expect(host.querySelector("h1")?.textContent).toBe("This invite link is no longer valid.");
  await submit();
  expect(selectSpace).not.toHaveBeenCalled();
  expect(host.textContent).toBe("App");
});

it.each([
  ["the server cannot be reached", new TypeError("Failed to fetch")],
  ["the server rate limits the request", new ORPCError("TOO_MANY_REQUESTS")],
] as const)("offers a Space preview retry when %s", async (_, error) => {
  preview.mockRejectedValueOnce(error).mockResolvedValueOnce({
    spaceId: "space-shared",
    spaceName: "Home",
    inviterName: "Ada",
    alreadyMember: false,
  });
  await render();
  expect(host.querySelector("button")?.textContent).toBe("Retry");
  await submit();
  expect(host.querySelector("h1")?.textContent).toBe("Join Home");
  expect(accept).not.toHaveBeenCalled();
});

it("keeps the organization invitation open after a timeout until Join is pressed again", async () => {
  preview.mockResolvedValueOnce({ organizationName: "Studio", inviterName: "Ada" });
  accept
    .mockRejectedValueOnce(new ORPCError("TIMEOUT"))
    .mockResolvedValueOnce({ spaceId: "studio" });
  await render("/join/invitation-1");
  await submit();
  expect(host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  expect(host.querySelector("button")?.textContent).toBe("Join");
  expect(accept).toHaveBeenCalledTimes(1);
  expect(selectSpace).not.toHaveBeenCalled();
  await submit();
  expect(accept).toHaveBeenCalledTimes(2);
  expect(selectSpace).toHaveBeenCalledWith("studio");
  expect(host.textContent).toBe("App");
});
