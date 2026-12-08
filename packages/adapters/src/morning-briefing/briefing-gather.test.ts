import type {
  ConnectedCalendarOperation,
  ConnectedConnector,
  InboxResponse,
} from "@rakazo/adapter-kit";
import type { CalendarEvent } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { mailTaskHandle } from "../mail-tasks/mail-task-handle.js";
import { gatherBriefingFacts } from "./briefing-gather.js";
import { BRIEFING_NOTE_START } from "./morning-briefing.prompt.js";

/** 8:00 in New York, the day of the briefing. */
const scheduledAt = new Date("2026-12-05T13:00:00.000Z");
const routine = {
  id: "routine-1",
  spaceId: "space-1",
  userId: "user-1",
  botId: "bot-1",
  timezone: "America/New_York",
};
const account = (externalId = "outlook", id = "account-1") => ({
  id,
  connectorId: "composio",
  provider: externalId,
  displayName: "Work",
  providerRef: `ref-${id}`,
  organizationId: null,
  status: "connected",
});
const event = (extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "event-1",
  title: "Budget review",
  calendar: { source: "connected", accountId: "account-1", calendarId: "cal-1" },
  start: "2026-12-05T15:00:00.000Z",
  end: "2026-12-05T16:00:00.000Z",
  allDay: false,
  response: "accepted",
  others: 1,
  ...extra,
});
const inbox: InboxResponse = {
  status: "ok",
  more: false,
  messages: [
    {
      id: "m1",
      fromName: "Ana",
      fromAddress: "ana@example.test",
      subject: "Numbers",
      preview: "Can you approve the numbers?",
      receivedAt: "2026-12-05T11:00:00.000Z",
      unread: true,
      important: true,
      focused: true,
    },
    {
      id: "m2",
      fromAddress: "news@example.test",
      subject: "Weekly digest",
      preview: "",
      receivedAt: "2026-12-05T10:00:00.000Z",
      unread: false,
      important: false,
      focused: false,
    },
  ],
};

type Setup = {
  accounts?: ReturnType<typeof account>[];
  rules?: Array<{ effect: string; matchKind: string; matchValue: string }>;
  events?: () => CalendarEvent[];
  calendar?: (operation: ConnectedCalendarOperation) => Promise<unknown>;
  mail?: () => Promise<InboxResponse>;
  /** Mail is readable on Outlook only, as the one provider today. */
  watched?: boolean;
  sharedSpace?: boolean;
  deadlineMs?: number;
  ownerUserId?: string;
  failConnections?: boolean;
  /** The owner's watch lookup fails. */
  failWatchLookup?: boolean;
};

function setup(options: Setup = {}) {
  const calendar = vi.fn(
    options.calendar ??
      (async (operation: ConnectedCalendarOperation) =>
        operation.action === "list_calendars"
          ? {
              status: "ok",
              data: {
                calendars: [
                  {
                    source: "connected",
                    accountId: "account-1",
                    calendarId: "cal-1",
                    name: "Calendar",
                    accountName: "Work",
                    writable: true,
                    owned: true,
                    primary: true,
                  },
                ],
              },
            }
          : {
              status: "ok",
              data: {
                events: (options.events ?? (() => [event()]))(),
                truncated: false,
              },
            }),
  );
  const mail = vi.fn(options.mail ?? (async () => inbox));
  const outlookOnly = (connection: ConnectedConnector) => connection.externalId === "outlook";
  const provider = {
    calendarProvider: {
      supportsCalendar: (connection: ConnectedConnector) =>
        ["outlook", "googlecalendar"].includes(connection.externalId),
      calendar: (_connection: ConnectedConnector, operation: ConnectedCalendarOperation) =>
        calendar(operation),
    },
    mailProvider: {
      supportsMail: outlookOnly,
      policy: () => ({ aliases: ["OUTLOOK_LIST_MESSAGES"], connectorKind: "outlook" }),
      recentWithPeople: async () => ({ status: "ok", messages: [] }),
      recentInbox: mail,
    },
  };
  const watchLookup = vi.fn(async () =>
    options.failWatchLookup
      ? Promise.reject(new Error("db down"))
      : options.watched === false
        ? []
        : [
            {
              id: "watch-1",
              watch: {
                kind: "tool",
                tool: "list_calendar_events",
                args: { windowHours: 36, connectorId: "composio", app: "outlook" },
                everyMinutes: 5,
              },
            },
          ],
  );
  const prisma = {
    routine: { findMany: watchLookup },
    space: { count: async () => (options.sharedSpace ? 0 : 1) },
    user: { findUnique: async () => ({ timezone: "America/New_York" }) },
    connection: {
      findMany: async () =>
        options.failConnections
          ? Promise.reject(new Error("db down"))
          : (options.accounts ?? [account()]),
    },
    spaceSettingOverride: { findUnique: async () => null },
    userActionApprovalRule: { findMany: async () => options.rules ?? [] },
    actionApprovalRule: { findMany: async () => options.rules ?? [] },
  } as unknown as PrismaClient;
  const run = async () => {
    const { note } = await gatherBriefingFacts(
      {
        prisma,
        connectors: { managed: () => provider as never },
        jobs: {} as never,
        events: {} as never,
        deadlineMs: options.deadlineMs,
      },
      routine,
      {
        threadId: "thread-1",
        ownerUserId: options.ownerUserId ?? "user-1",
        scheduledAt,
        now: scheduledAt,
      },
    );
    expect(note.startsWith(BRIEFING_NOTE_START)).toBe(true);
    return JSON.parse(note.slice(BRIEFING_NOTE_START.length)) as {
      today: string;
      shared?: true;
      prep?: string;
      calendar: {
        status: string;
        events: Array<{ title: string; start: string; meeting: boolean }>;
      };
      mail: {
        status: string;
        unread: number;
        messages: Array<{ from: string; id: string; preview?: string; body?: string }>;
        more: boolean;
      };
    };
  };
  return { run, calendar, mail, watchLookup };
}

describe("what is read just before the morning briefing", () => {
  it("puts today's events in local time and the last day of mail in the note, and says meetings are not prepared without the owner's watch", async () => {
    const { run, mail } = setup({ watched: false });
    const note = await run();
    expect(note).toMatchObject({
      today: "2026-12-05",
      calendar: { status: "ok", events: [{ title: "Budget review", start: "2026-12-05T10:00" }] },
      mail: { status: "ok", unread: 1, more: false },
      prep: "off",
    });
    expect(note.mail.messages.map(({ from }) => from)).toEqual([
      "Ana (ana@example.test)",
      "news@example.test",
    ]);
    expect(note.shared).toBeUndefined();
    expect(mail).toHaveBeenCalledWith(
      expect.anything(),
      { sinceMs: 24 * 3_600_000, total: 20, bodies: true },
      expect.anything(),
    );
  });

  it("gives each message a short id and its body in place of the preview when the mailbox sent one", async () => {
    const [withBody, withoutBody] = inbox.status === "ok" ? inbox.messages : [];
    const { run } = setup({
      mail: async () => ({
        status: "ok",
        more: false,
        messages: [{ ...withBody!, body: "Meet at 10.\n\nBring the deck." }, withoutBody!],
      }),
    });
    const [first, second] = (await run()).mail.messages;
    expect(first).toMatchObject({ id: mailTaskHandle("m1"), body: "Meet at 10. Bring the deck." });
    expect(first?.preview).toBeUndefined();
    expect(second).toMatchObject({ id: mailTaskHandle("m2"), preview: "" });
    expect(second?.body).toBeUndefined();
    expect(first?.id).toHaveLength(10);
  });

  it("says preparation is scheduled when the owner's watch covers the calendar that was read", async () => {
    const note = await setup({ events: () => [event({ others: 0 })] }).run();
    expect(note.prep).toBe("scheduled");
  });

  it("looks up the owner's watches while the calendar is still being read", async () => {
    const held = deferred();
    const { run, watchLookup, calendar } = setup({
      calendar: async (operation) => {
        await held.promise;
        return operation.action === "list_calendars"
          ? { status: "ok", data: { calendars: [] } }
          : { status: "ok", data: { events: [], truncated: false } };
      },
    });
    const gathered = run();
    await vi.waitFor(() => {
      expect(calendar).toHaveBeenCalled();
      expect(watchLookup).toHaveBeenCalled();
    });
    held.resolve();
    await gathered;
  });

  it("still gives the calendar and mail, and makes no claim about preparation, when the watch lookup fails", async () => {
    const note = await setup({ failWatchLookup: true }).run();
    expect(note.calendar).toMatchObject({ status: "ok", events: [{ title: "Budget review" }] });
    expect(note.mail.status).toBe("ok");
    expect(note.prep).toBeUndefined();
  });

  it("reads no mail in a Space other people belong to and keeps only meetings with others", async () => {
    const { run, mail } = setup({
      sharedSpace: true,
      watched: false,
      events: () => [event(), event({ id: "event-2", title: "Dentist", others: 0 })],
    });
    const note = await run();
    expect(note.shared).toBe(true);
    expect(note.mail.status).toBe("skipped");
    expect(note.calendar.events.map(({ title }) => title)).toEqual(["Budget review"]);
    expect(mail).not.toHaveBeenCalled();
  });

  it("keeps every event, with the same one on two accounts once, in a private Space", async () => {
    const { run } = setup({
      watched: false,
      accounts: [account("outlook", "account-1"), account("outlook", "account-2")],
      events: () => [event(), event({ id: "event-2", title: "Dentist", others: 0 })],
    });
    const note = await run();
    expect(note.calendar.events.map(({ title, meeting }) => [title, meeting])).toEqual([
      ["Budget review", true],
      ["Dentist", false],
    ]);
  });

  it("reads under no rule that asks or denies, and says what was blocked", async () => {
    const { run, calendar, mail } = setup({
      rules: [
        { effect: "deny", matchKind: "tool", matchValue: "list_calendar_events" },
        { effect: "require_approval", matchKind: "connector", matchValue: "outlook" },
      ],
    });
    const note = await run();
    expect(note.calendar.status).toBe("blocked");
    expect(note.mail.status).toBe("blocked");
    expect(calendar).not.toHaveBeenCalled();
    expect(mail).not.toHaveBeenCalled();
  });

  it("is not a fault when the calendar app has no readable mail or nothing is connected", async () => {
    const google = await setup({ accounts: [account("googlecalendar")] }).run();
    expect(google.calendar.status).toBe("ok");
    expect(google.mail.status).toBe("unsupported");
    const none = await setup({ accounts: [] }).run();
    expect(none.calendar.status).toBe("no_account");
    expect(none.mail.status).toBe("no_account");
    expect(none.prep).toBeUndefined();
  });

  it("names a source that was refused or is down, and still reads the other", async () => {
    const note = await setup({
      calendar: async () => ({ status: "denied" }),
      mail: async () => ({ status: "unavailable" }),
    }).run();
    expect(note.calendar.status).toBe("denied");
    expect(note.mail.status).toBe("unavailable");
    const quiet = await setup({
      events: () => [],
      mail: async () => ({ status: "ok", messages: [], more: false }),
    }).run();
    expect(quiet.calendar.status).toBe("none");
    expect(quiet.mail.status).toBe("none");
  });

  it("returns within its deadline when a provider never answers", async () => {
    const note = await setup({
      calendar: () => new Promise(() => undefined),
      mail: () => new Promise(() => undefined),
      deadlineMs: 20,
    }).run();
    expect(note.calendar.status).toBe("timeout");
    expect(note.mail.status).toBe("timeout");
  });

  it("reads nothing for a routine its assistant's owner does not own", async () => {
    const { run, calendar, mail } = setup({ ownerUserId: "someone-else" });
    const note = await run();
    expect(note.calendar.status).toBe("skipped");
    expect(note.mail.status).toBe("skipped");
    expect(calendar).not.toHaveBeenCalled();
    expect(mail).not.toHaveBeenCalled();
  });

  it("still gives a note, with every source unavailable, when gathering itself breaks", async () => {
    const note = await setup({ failConnections: true }).run();
    expect(note).toMatchObject({
      today: "2026-12-05",
      calendar: { status: "unavailable", events: [] },
      mail: { status: "unavailable", messages: [] },
    });
  });
});
