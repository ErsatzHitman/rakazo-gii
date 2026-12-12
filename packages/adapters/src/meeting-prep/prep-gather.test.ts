import type {
  ConnectedCalendarOperation,
  ConnectedConnector,
  MailLookup,
  MailResponse,
} from "@rakazo/adapter-kit";
import type { CalendarEvent } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { gatherPrepFacts } from "./prep-gather.js";
import type { PrepSource } from "./prep-source.js";
import { prepState } from "./prep-source.js";

const now = new Date("2026-12-04T09:00:00.000Z");
const start = new Date(now.getTime() + 15 * 60_000);
const source: PrepSource = {
  connectorId: "composio",
  app: "outlook",
  calendarId: "cal-1",
  eventId: "event-1",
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
  id: source.eventId,
  title: "Budget review",
  calendar: { source: "connected", accountId: "account-1", calendarId: source.calendarId },
  start: start.toISOString(),
  end: new Date(start.getTime() + 3_600_000).toISOString(),
  allDay: false,
  response: "accepted",
  others: 1,
  details: {
    people: [{ name: "Ana", email: "ana@example.test" }],
    location: "HQ",
    joinUrl: "https://meet.example.test/x",
    notes: "Agenda",
  },
  ...extra,
});

type Setup = {
  accounts?: ReturnType<typeof account>[];
  rules?: Array<{ effect: string; matchKind: string; matchValue: string }>;
  calendar?: (operation: ConnectedCalendarOperation) => Promise<unknown>;
  mail?: (lookup: MailLookup) => Promise<MailResponse>;
  mailProvider?: boolean;
  /** Whether the calendar watch of the owner's switch is on (default) or gone. */
  watched?: boolean;
  /** Whether anyone but the owner belongs to the Space (default no). */
  sharedSpace?: boolean;
  watchState?: unknown;
  deadlineMs?: number;
  /** Holds the answer of the owner's watch lookup until it settles. */
  watchLookup?: Promise<unknown>;
};

function setup(options: Setup = {}) {
  const calendar = vi.fn(
    options.calendar ??
      (async () => ({ status: "ok", data: { events: [event()], truncated: false } })),
  );
  const mail = vi.fn(
    options.mail ??
      (async (): Promise<MailResponse> => ({
        status: "ok",
        messages: [
          {
            id: "m1",
            with: "ana@example.test",
            fromThem: true,
            subject: "Numbers",
            receivedAt: "2026-12-01T10:00:00.000Z",
          },
        ],
      })),
  );
  const policy = vi.fn(() => ({ aliases: ["OUTLOOK_LIST_MESSAGES"], connectorKind: "outlook" }));
  const provider = {
    calendarProvider: {
      supportsCalendar: (connection: ConnectedConnector) =>
        ["outlook", "googlecalendar"].includes(connection.externalId),
      calendar: (
        _connection: ConnectedConnector,
        operation: ConnectedCalendarOperation,
        _key: string,
        _context: unknown,
        callOptions?: { detail?: boolean },
      ) => calendar({ ...operation, detail: callOptions?.detail } as never),
    },
    ...(options.mailProvider === false
      ? {}
      : {
          mailProvider: {
            supportsMail: (connection: ConnectedConnector) => connection.externalId === "outlook",
            policy,
            recentWithPeople: (_connection: unknown, lookup: MailLookup) => mail(lookup),
          },
        }),
  };
  const databaseReads = {
    connection: vi.fn(async () => options.accounts ?? [account()]),
    space: vi.fn(async () => (options.sharedSpace ? 0 : 1)),
    rules: vi.fn(async () => options.rules ?? []),
  };
  const prisma = {
    routine: {
      findMany: async () => {
        await options.watchLookup;
        return options.watched === false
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
            ];
      },
    },
    space: { count: databaseReads.space },
    connection: { findMany: databaseReads.connection },
    spaceSettingOverride: { findUnique: async () => null },
    userActionApprovalRule: { findMany: databaseReads.rules },
    actionApprovalRule: { findMany: async () => options.rules ?? [] },
  } as unknown as PrismaClient;
  const routine = {
    id: "routine-1",
    spaceId: "space-1",
    userId: "user-1",
    botId: "bot-1",
    watchState: options.watchState === undefined ? prepState(source) : options.watchState,
    endsAt: start,
  };
  const run = () =>
    gatherPrepFacts(
      { prisma, connectors: { managed: () => provider as never }, deadlineMs: options.deadlineMs },
      routine,
      now,
    );
  return { run, calendar, mail, policy, databaseReads };
}

const noteOf = (gathered: Awaited<ReturnType<ReturnType<typeof setup>["run"]>>) => {
  expect(gathered.kind).toBe("run");
  const note = (gathered as { note: string }).note;
  return JSON.parse(note.slice(note.indexOf("{"))) as {
    event: "unreadable" | { title: string; people: unknown[] };
    mail: { status: string; messages: unknown[] };
  };
};

describe("what is read just before a preparation runs", () => {
  it("reads the stored calendar once for detail and puts the meeting and recent mail in the note", async () => {
    const { run, calendar, mail } = setup();
    const note = noteOf(await run());
    expect(calendar).toHaveBeenCalledTimes(1);
    expect(calendar).toHaveBeenCalledWith(
      expect.objectContaining({ action: "list_calendar_events", detail: true }),
    );
    expect(note.event).toMatchObject({
      title: "Budget review",
      people: [{ email: "ana@example.test" }],
    });
    expect(note.mail).toMatchObject({ status: "ok", messages: [{ subject: "Numbers" }] });
    expect(mail).toHaveBeenCalledWith(expect.objectContaining({ addresses: ["ana@example.test"] }));
  });

  it("re-arms when the meeting moved, and removes what is gone, declined, solo, all-day or past", async () => {
    const moved = new Date(start.getTime() + 3_600_000).toISOString();
    const read = (events: CalendarEvent[]) =>
      setup({ calendar: async () => ({ status: "ok", data: { events, truncated: false } }) }).run();
    await expect(read([event({ start: moved })])).resolves.toMatchObject({ kind: "rearm" });
    for (const gone of [
      [],
      [event({ response: "declined" })],
      [event({ others: 0 })],
      [event({ allDay: true })],
      [event({ start: new Date(now.getTime() - 60_000).toISOString() })],
    ])
      await expect(read(gone)).resolves.toEqual({ kind: "delete" });
  });

  it("reads the connections, rules and Space while the owner's watch lookup is still pending", async () => {
    const watch = deferred();
    const { run, databaseReads } = setup({ watchLookup: watch.promise });
    const gathered = run();
    await vi.waitFor(() => {
      expect(databaseReads.connection).toHaveBeenCalled();
      expect(databaseReads.rules).toHaveBeenCalled();
      expect(databaseReads.space).toHaveBeenCalled();
    });
    watch.resolve();
    noteOf(await gathered);
  });

  it("removes the preparation without reading anything when the owner's watch of the app is off", async () => {
    const { run, calendar, mail } = setup({ watched: false });
    await expect(run()).resolves.toEqual({ kind: "delete" });
    expect(calendar).not.toHaveBeenCalled();
    expect(mail).not.toHaveBeenCalled();
  });

  it("reads no mail and no invite details in a Space other people belong to, and still prepares the meeting", async () => {
    const { run, mail, calendar } = setup({ sharedSpace: true });
    const note = noteOf(await run());
    expect(note.mail.status).toBe("skipped");
    expect(note.event).toEqual({
      title: "Budget review",
      people: [],
      start: event().start,
      end: event().end,
    });
    expect(calendar).toHaveBeenCalledWith(expect.objectContaining({ detail: false }));
    expect(mail).not.toHaveBeenCalled();
  });

  it("removes the preparation when its calendar app is no longer connected", async () => {
    await expect(setup({ accounts: [] }).run()).resolves.toEqual({ kind: "delete" });
    await expect(setup({ accounts: [account("googlecalendar")] }).run()).resolves.toEqual({
      kind: "delete",
    });
  });

  it.each([
    ["throws", async () => Promise.reject(new Error("down"))],
    ["is refused", async () => ({ status: "denied" })],
    ["is cut off", async () => ({ status: "ok", data: { events: [], truncated: true } })],
    ["does not parse", async () => ({ status: "ok", data: { events: "x" } })],
  ])(
    "keeps the reminder when the calendar read %s, and says it could not read the event",
    async (_name, calendar) => {
      const { run, mail } = setup({ calendar });
      const note = noteOf(await run());
      expect(note.event).toBe("unreadable");
      expect(note.mail.status).toBe("skipped");
      expect(mail).not.toHaveBeenCalled();
    },
  );

  it("returns within its deadline when a provider never answers", async () => {
    const { run } = setup({ calendar: () => new Promise(() => undefined), deadlineMs: 20 });
    expect(noteOf(await run()).event).toBe("unreadable");
    const slowMail = setup({ mail: () => new Promise(() => undefined), deadlineMs: 50 });
    expect(noteOf(await slowMail.run()).mail.status).toBe("skipped_timeout");
  });

  it("keeps the reminder when the stored source cannot be read", async () => {
    const { run, calendar } = setup({ watchState: { prep: "nope" } });
    expect(noteOf(await run()).event).toBe("unreadable");
    expect(calendar).not.toHaveBeenCalled();
  });

  it("says mail was not checked when it cannot be, and still prepares the meeting", async () => {
    const status = async (options: Setup) => noteOf(await setup(options).run()).mail.status;
    await expect(status({ mailProvider: false })).resolves.toBe("no_account");
    await expect(status({ mail: async () => ({ status: "denied" }) })).resolves.toBe("denied");
    await expect(status({ mail: async () => ({ status: "unavailable" }) })).resolves.toBe(
      "unavailable",
    );
    await expect(status({ mail: async () => Promise.reject(new Error("x")) })).resolves.toBe(
      "unavailable",
    );
    await expect(status({ mail: async () => ({ status: "ok", messages: [] }) })).resolves.toBe(
      "none",
    );
  });

  it.each([
    [
      "a deny rule on the real tool name",
      { effect: "deny", matchKind: "tool", matchValue: "OUTLOOK_LIST_MESSAGES" },
    ],
    [
      "an ask rule on the real tool name",
      { effect: "require_approval", matchKind: "tool", matchValue: "OUTLOOK_LIST_MESSAGES" },
    ],
    [
      "a deny rule on the connector",
      { effect: "deny", matchKind: "connector", matchValue: "outlook" },
    ],
    [
      "an ask rule on the neutral name",
      { effect: "require_approval", matchKind: "tool", matchValue: "read_connected_mail" },
    ],
  ])("reads no mail under %s", async (_name, rule) => {
    const { run, mail } = setup({ rules: [rule] });
    const note = noteOf(await run());
    expect(note.mail.status).toBe("blocked");
    expect(mail).not.toHaveBeenCalled();
    expect(note.event).toMatchObject({ title: "Budget review" });
  });

  it("does not read the calendar under a rule on the calendar read", async () => {
    const { run, calendar } = setup({
      rules: [{ effect: "deny", matchKind: "tool", matchValue: "list_calendar_events" }],
    });
    expect(noteOf(await run()).event).toBe("unreadable");
    expect(calendar).not.toHaveBeenCalled();
  });

  it("puts no mail body or preview in the note", async () => {
    const { run } = setup({
      mail: async () => ({
        status: "ok",
        messages: [
          {
            id: "m1",
            with: "ana@example.test",
            fromThem: true,
            subject: "Numbers",
            receivedAt: "2026-12-01T10:00:00.000Z",
            body: "secret body",
            preview: "private preview",
          } as never,
        ],
      }),
    });
    const gathered = await run();
    expect(JSON.stringify(gathered)).not.toMatch(/secret body|private preview/u);
  });
});
