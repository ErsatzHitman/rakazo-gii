import type { AdapterContext } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { ConnectorRegistry } from "../../../integrations/connector-registry.js";
import type { RoutineWatchTickDeps } from "../../../routines/routine-watch.js";
import { checkRoutineWatch } from "../../../routines/routine-watch.js";
import { composioAppWatch, resolveComposioWatchCall } from "./composio-app-watch.js";
import { ComposioConnector } from "./composio-connector.js";
import { FakeComposioClient } from "./composio-fake.js";

describe("Composio app watch", () => {
  function inboxWatch() {
    const client = new FakeComposioClient();
    const userId = "user-1";
    const accountId = client.connect(userId, "gmail");
    const preset = composioAppWatch("gmail")!;
    const deps = {
      prisma: {
        connection: {
          findMany: vi.fn(async () => [
            {
              id: "connection-1",
              connectorId: "composio",
              organizationId: null,
              provider: "gmail",
              providerRef: accountId,
              displayName: "Gmail",
              status: "connected",
            },
          ]),
        },
        spaceSettingOverride: { findUnique: vi.fn(async () => null) },
        actionApprovalRule: { findMany: vi.fn(async () => []) },
        userActionApprovalRule: { findMany: vi.fn(async () => []) },
      },
      connector: new ConnectorRegistry([new ComposioConnector({ client })]),
    } as unknown as RoutineWatchTickDeps;
    const routine = {
      id: "routine-1",
      spaceId: "space-1",
      userId,
      botId: "bot-1",
      watch: { kind: "tool", ...preset, quietGone: true },
      watchState: null as unknown,
    };
    const deliver = (messageId: string, subject: string, ageMs = 0) => {
      const mailbox = client.mailboxFor(userId)!;
      mailbox.messages.push({
        messageId,
        threadId: messageId,
        subject,
        sender: "legal@example.test",
        to: "me@example.test",
        snippet: subject,
        messageText: subject,
        labelIds: ["INBOX", "UNREAD"],
        internalDate: String(Date.now() - ageMs),
      });
    };
    const archive = (messageId: string) => {
      const mailbox = client.mailboxFor(userId)!;
      mailbox.messages = mailbox.messages.filter((message) => message.messageId !== messageId);
    };
    return { deps, routine, deliver, archive };
  }

  it("reads the inbox as a baseline, then names a newly delivered message", async () => {
    const { deps, routine, deliver } = inboxWatch();
    const baseline = await checkRoutineWatch(deps, routine);
    expect(baseline).toMatchObject({ changed: false, state: { outcome: "baseline" } });

    deliver("new-1", "Contract needs a signature");
    const changed = await checkRoutineWatch(deps, { ...routine, watchState: baseline.state });
    expect(changed).toMatchObject({
      changed: true,
      state: { outcome: "changed", detail: "New: Contract needs a signature" },
    });
  });

  it("stays quiet when mail is archived or an older message is never listed", async () => {
    const { deps, routine, deliver, archive } = inboxWatch();
    deliver("recent-1", "Lunch tomorrow");
    deliver("old-1", "Last month's invoice", 3 * 86_400_000);
    const baseline = await checkRoutineWatch(deps, routine);
    expect(baseline.state.entries).toHaveProperty("recent-1");
    expect(baseline.state.entries).not.toHaveProperty("old-1");

    archive("recent-1");
    const archived = await checkRoutineWatch(deps, { ...routine, watchState: baseline.state });
    expect(archived).toMatchObject({ changed: false, state: { outcome: "unchanged" } });
    expect(archived.state.entries).not.toHaveProperty("recent-1");
  });

  it("resolves its tool for one personal account only, since the tool router may not list it", () => {
    const account = (id: string, organizationId?: string) => ({
      id,
      connectorId: "composio",
      externalId: "GMAIL",
      displayName: "Gmail",
      ...(organizationId ? { organizationId } : {}),
    });
    const call = { tool: "GMAIL_FETCH_EMAILS", args: {}, executionId: "e" };
    const context = (accounts: ReturnType<typeof account>[]) =>
      ({ connectedConnections: accounts }) as AdapterContext;
    expect(resolveComposioWatchCall(call, context([account("a")]))?.tool).toMatchObject({
      readOnly: true,
      route: { connectorId: "composio", toolName: "GMAIL_FETCH_EMAILS" },
    });
    expect(resolveComposioWatchCall(call, context([account("a"), account("b")]))).toBeUndefined();
    expect(resolveComposioWatchCall(call, context([account("a", "org-1")]))).toBeUndefined();
    expect(
      resolveComposioWatchCall({ ...call, tool: "GMAIL_SEND_EMAIL" }, context([account("a")])),
    ).toBeUndefined();
  });
});
