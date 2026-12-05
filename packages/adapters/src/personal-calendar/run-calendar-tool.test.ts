import type { ConnectedConnector } from "@rakazo/adapter-kit";
import { describe, expect, it } from "vitest";
import type { RunContext } from "../runs/assembly/run-context.js";
import { calendarTool } from "./run-calendar-tool.js";

const account: ConnectedConnector = {
  id: "account-1",
  connectorId: "composio",
  externalId: "outlook",
  displayName: "Work",
  providerRef: "ref",
};
const event = {
  id: "event-1",
  title: "Board",
  calendar: { source: "connected", accountId: account.id, calendarId: "cal" },
  start: "2026-12-04T14:00:00.000Z",
  end: "2026-12-04T15:00:00.000Z",
  allDay: false,
  attendees: { count: 2, digest: "0123456789abcdef" },
};

function run() {
  const ctx = {
    run: { id: "run-1", userId: "user-1", spaceId: "space-1", trigger: "chat" },
    bot: { userId: "user-1" },
    thread: { groupId: null, externalConversationId: null },
    source: { ownerStartedRun: true },
    trust: { receivedOutsideMessage: async () => false },
    context: { connectedConnections: [account] },
    deps: {
      prisma: {
        connection: {
          findMany: async () => [
            {
              id: account.id,
              connectorId: account.connectorId,
              provider: "OUTLOOK",
              providerRef: account.providerRef,
              displayName: account.displayName,
              organizationId: null,
              status: "connected",
            },
          ],
        },
      },
      connectors: {
        managed: () => ({
          calendarProvider: {
            supportsCalendar: () => true,
            calendar: async () => ({
              status: "ok",
              data: {
                events: [{ ...event, details: { people: [{ email: "ana@example.test" }] } }],
                truncated: false,
              },
            }),
          },
        }),
      },
    },
  } as unknown as RunContext;
  return ctx;
}

describe("reading calendar events in a run", () => {
  it("keeps the attendee digest and the detail only code asks for from the model", async () => {
    const ctx = run();
    let result: unknown;
    await calendarTool(ctx, {
      name: "list_calendar_events",
      args: {
        calendar: event.calendar,
        window: { from: "2026-12-04T00:00:00.000Z", to: "2026-12-05T00:00:00.000Z" },
      },
      finish: (value: unknown) => {
        result = value;
        return value;
      },
    } as never);
    expect(JSON.stringify(result)).toContain("Board");
    expect(JSON.stringify(result)).not.toContain("ana@example.test");
    expect(JSON.stringify(result)).not.toContain("attendees");
    expect(JSON.stringify(result)).not.toContain("0123456789abcdef");
  });
});
