import type { ConnectedCalendarOperation, ConnectedConnector } from "@rakazo/adapter-kit";
import { createAdapterContext } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { connectedCalendarProvider, executeConnectedCalendar } from "./calendar.js";

const connection: ConnectedConnector = {
  id: "account-b",
  connectorId: "composio",
  externalId: "googlecalendar",
  displayName: "Work",
  providerRef: "account-b-ref",
};
const calendar = {
  source: "connected",
  calendarId: "my calendar",
  accountId: connection.id,
} as const;
const draft: ConnectedCalendarOperation = {
  action: "create_calendar_event",
  input: {
    calendar,
    event: {
      title: "Practice",
      timing: {
        allDay: false,
        start: "2026-10-16T08:00:00-04:00",
        end: "2026-10-16T09:00:00-04:00",
        timeZone: "America/New_York",
      },
      recurrence: { frequency: "weekly", interval: 2, count: 4 },
    },
  },
};

describe("connected calendar contract", () => {
  it("propagates unexpected provider errors and marks a write timeout as uncertain", async () => {
    const proxyExecute = vi.fn();
    const provider = connectedCalendarProvider(async () => ({ proxyExecute }));
    const context = createAdapterContext({ spaceId: "space", userId: "user" }, "bot", "operation");
    const read = { action: "list_calendars", input: { source: "connected" } } as const;
    const programmingError = new TypeError("Unexpected proxy failure");
    proxyExecute.mockRejectedValueOnce(programmingError);
    await expect(provider.calendar(connection, read, "read", context)).rejects.toBe(
      programmingError,
    );

    proxyExecute
      .mockResolvedValueOnce({
        status: 200,
        data: { id: calendar.calendarId, accessRole: "owner" },
      })
      .mockRejectedValueOnce(Object.assign(new Error("Timeout"), { status: 408, headers: {} }));
    await expect(provider.calendar(connection, draft, "write", context)).resolves.toEqual({
      status: "uncertain",
    });
  });

  it("expands occurrences and keeps their calendar, source dates, and original occurrence", async () => {
    const proxy = vi.fn(async () => ({
      status: 200,
      data: {
        timeZone: "America/New_York",
        nextPageToken: "next",
        items: [
          {
            id: "event-instance",
            summary: "Away",
            start: { date: "2026-10-16" },
            end: { date: "2026-10-17" },
            recurringEventId: "series",
            originalStartTime: { date: "2026-10-15" },
          },
        ],
      },
    }));
    const result = await executeConnectedCalendar(
      proxy,
      connection,
      {
        action: "list_calendar_events",
        input: { calendar, window: { from: "2026-10-01T00:00:00Z", to: "2026-11-01T00:00:00Z" } },
      },
      "read",
    );
    expect(proxy).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: "https://www.googleapis.com/calendar/v3/calendars/my%20calendar/events",
        parameters: expect.arrayContaining([{ in: "query", name: "singleEvents", value: "true" }]),
      }),
    );
    expect(result).toEqual({
      status: "ok",
      data: {
        events: [
          {
            id: "event-instance",
            title: "Away",
            calendar,
            start: "2026-10-16",
            end: "2026-10-17",
            allDay: true,
            timeZone: "America/New_York",
            endTimeZone: "America/New_York",
            others: 0,
            recurrence: { seriesId: "series", originalStart: "2026-10-15" },
          },
        ],
        truncated: true,
      },
    });
  });

  it("summarizes who is invited as a count and an order-free digest, never the addresses", async () => {
    const read = async (emails: string[]) => {
      const proxy = vi.fn(async () => ({
        status: 200,
        data: {
          items: [
            {
              id: "e",
              summary: "Review",
              start: { dateTime: "2026-10-16T08:00:00Z" },
              end: { dateTime: "2026-10-16T09:00:00Z" },
              attendees: emails.map((email) => ({ email })),
            },
          ],
        },
      }));
      const result = await executeConnectedCalendar(
        proxy,
        connection,
        {
          action: "list_calendar_events",
          input: { calendar, window: { from: "2026-10-01T00:00:00Z", to: "2026-11-01T00:00:00Z" } },
        },
        "read",
      );
      return { proxy, result };
    };
    const first = await read(["Ana@example.test", "bo@example.test"]);
    const reordered = await read(["bo@example.test", "ana@example.test"]);
    const widened = await read(["ana@example.test", "bo@example.test", "cy@example.test"]);
    const attendees = (value: Awaited<ReturnType<typeof read>>) =>
      (
        value.result as {
          data: { events: Array<{ attendees: { count: number; digest: string } }> };
        }
      ).data.events[0]!.attendees;
    expect(attendees(first)).toEqual(attendees(reordered));
    expect(attendees(widened).digest).not.toBe(attendees(first).digest);
    expect(attendees(widened).count).toBe(3);
    expect(JSON.stringify(first.result)).not.toContain("example.test");
    expect(first.proxy).toHaveBeenCalledWith(
      expect.objectContaining({
        parameters: expect.arrayContaining([
          expect.objectContaining({
            name: "fields",
            value: expect.stringContaining("attendees(email"),
          }),
        ]),
      }),
    );
  });

  it("tells the owner's answer and how many others are invited, never zero while guests are hidden", async () => {
    const self = { self: true, email: "me@example.test" };
    const items = [
      { id: "mine", organizer: { self: true }, attendees: [self, { email: "bo@example.test" }] },
      { id: "solo", organizer: { self: true } },
      {
        id: "invited",
        organizer: { self: false },
        attendees: [{ ...self, responseStatus: "needsAction" }],
      },
      {
        id: "declined",
        attendees: [{ ...self, responseStatus: "declined" }, { email: "ana@example.test" }],
      },
      {
        id: "room",
        organizer: { self: true },
        attendees: [self, { email: "r@example.test", resource: true }],
      },
      { id: "hidden", organizer: { self: true }, attendees: [self], attendeesOmitted: true },
    ].map((item) => ({
      ...item,
      start: { dateTime: "2026-10-16T08:00:00Z" },
      end: { dateTime: "2026-10-16T09:00:00Z" },
    }));
    const result = (await executeConnectedCalendar(
      vi.fn(async () => ({ status: 200, data: { items } })),
      connection,
      {
        action: "list_calendar_events",
        input: { calendar, window: { from: "2026-10-01T00:00:00Z", to: "2026-11-01T00:00:00Z" } },
      },
      "read",
    )) as { data: { events: Array<{ id: string; response?: string; others: number }> } };
    expect(result.data.events.map(({ id, response, others }) => [id, response, others])).toEqual([
      ["mine", "organizer", 1],
      ["solo", "organizer", 0],
      ["invited", "none", 1],
      ["declined", "declined", 1],
      ["room", "organizer", 0],
      ["hidden", "organizer", 1],
    ]);
  });

  it("adds who is invited, the place, an https join link and an invite excerpt only when code asks for detail", async () => {
    const item = {
      id: "e",
      summary: "Review",
      start: { dateTime: "2026-10-16T08:00:00Z" },
      end: { dateTime: "2026-10-16T09:00:00Z" },
      organizer: { self: true },
      attendees: [
        { email: "me@example.test", self: true },
        { email: "ana@example.test", displayName: "Ana" },
        { email: "room@example.test", resource: true },
      ],
      location: "HQ 4",
      hangoutLink: "http://insecure.example.test/x",
      conferenceData: {
        entryPoints: [{ entryPointType: "video", uri: "https://meet.example.test/x" }],
      },
      description: "<b>Agenda</b>\n budget",
    };
    const read = async (options?: { detail?: boolean }) => {
      const proxy = vi.fn(async () => ({ status: 200, data: { items: [item] } }));
      const result = (await executeConnectedCalendar(
        proxy,
        connection,
        {
          action: "list_calendar_events",
          input: { calendar, window: { from: "2026-10-01T00:00:00Z", to: "2026-11-01T00:00:00Z" } },
        },
        "read",
        options,
      )) as { data: { events: Array<{ details?: unknown }> } };
      return { proxy, event: result.data.events[0]! };
    };
    const detailed = await read({ detail: true });
    expect(detailed.event.details).toEqual({
      people: [{ name: "Ana", email: "ana@example.test" }],
      location: "HQ 4",
      joinUrl: "https://meet.example.test/x",
      notes: "Agenda budget",
    });
    const plain = await read();
    expect(plain.event.details).toBeUndefined();
    expect(plain.proxy).toHaveBeenCalledWith(
      expect.objectContaining({
        parameters: expect.arrayContaining([
          expect.objectContaining({
            name: "fields",
            value: expect.not.stringContaining("description"),
          }),
        ]),
      }),
    );
  });

  it("reads Outlook's answer and invitees, and asks for the body excerpt and the owner's address only with detail", async () => {
    const event = (id: string, extra: object) => ({
      id,
      subject: id,
      isAllDay: false,
      start: { dateTime: "2026-10-16T08:00:00.0000000", timeZone: "UTC" },
      end: { dateTime: "2026-10-16T09:00:00.0000000", timeZone: "UTC" },
      ...extra,
    });
    const organizer = { emailAddress: { name: "Cy", address: "cy@example.test" } };
    const value = [
      event("invite", {
        isOrganizer: false,
        organizer,
        responseStatus: { response: "tentativelyAccepted" },
        attendees: [{ type: "required", emailAddress: { name: "Me", address: "ME@example.test" } }],
        location: { displayName: "HQ" },
        onlineMeeting: { joinUrl: "https://teams.example.test/j" },
        bodyPreview: "Budget",
      }),
      event("mine", {
        isOrganizer: true,
        responseStatus: { response: "organizer" },
        attendees: [],
      }),
      event("room", {
        isOrganizer: true,
        attendees: [{ type: "resource", emailAddress: { address: "room@example.test" } }],
      }),
    ];
    const proxy = vi.fn(async ({ endpoint }: { endpoint: string }) => ({
      status: 200,
      data: endpoint.endsWith("/me") ? { mail: "me@example.test" } : { value },
    }));
    const read = async (options?: { detail?: boolean }) =>
      (
        (await executeConnectedCalendar(
          proxy as never,
          { ...connection, externalId: "outlook" },
          {
            action: "list_calendar_events",
            input: {
              calendar,
              window: { from: "2026-10-01T00:00:00Z", to: "2026-11-01T00:00:00Z" },
            },
          },
          "read",
          options,
        )) as {
          data: {
            events: Array<{ id: string; response?: string; others: number; details?: unknown }>;
          };
        }
      ).data.events;
    const events = await read({ detail: true });
    expect(events.map(({ id, response, others }) => [id, response, others])).toEqual([
      ["invite", "tentative", 1],
      ["mine", "organizer", 0],
      ["room", "organizer", 0],
    ]);
    expect(events[0]?.details).toEqual({
      people: [{ name: "Cy", email: "cy@example.test" }],
      location: "HQ",
      joinUrl: "https://teams.example.test/j",
      notes: "Budget",
    });
    const plainCalls = proxy.mock.calls.length;
    await read();
    const asked = proxy.mock.calls.slice(plainCalls).map(([request]) => request);
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(asked[0])).not.toContain("bodyPreview");
    expect(JSON.stringify(asked[0])).toContain('outlook.timezone=\\"UTC\\"');
  });

  it("posts only to the explicitly writable calendar and reconciles the same event after a retry", async () => {
    const posted: Array<{ id: string }> = [];
    const proxy: Parameters<typeof executeConnectedCalendar>[0] = async ({
      method,
      endpoint,
      body,
    }) => {
      if (method === "POST") {
        const event = body as { id: string };
        posted.push(event);
        return { status: posted.length === 1 ? 201 : 409, data: event };
      }
      if (endpoint.includes("/calendarList/"))
        return { status: 200, data: { id: calendar.calendarId, accessRole: "writer" } };
      expect(endpoint).toMatch(new RegExp(`/calendars/my%20calendar/events/${posted[0]?.id}$`));
      return { status: 200, data: posted[0] };
    };
    const first = await executeConnectedCalendar(proxy, connection, draft, "same effect");
    const second = await executeConnectedCalendar(proxy, connection, draft, "same effect");
    expect(second).toEqual(first);
    expect(first).toMatchObject({ status: "ok", data: { calendar } });
    expect(posted).toHaveLength(2);
    expect(posted[0]).toEqual(posted[1]);
    expect(posted[0]).toMatchObject({
      start: { dateTime: "2026-10-16T08:00:00-04:00", timeZone: "America/New_York" },
      recurrence: ["RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=4"],
    });
  });

  it("reads Outlook events in Windows time zones on their local day and time", async () => {
    const event = (id: string, zone: string, allDay: boolean, start: string, end: string) => ({
      id,
      subject: id,
      isAllDay: allDay,
      start: { dateTime: start, timeZone: "UTC" },
      end: { dateTime: end, timeZone: "UTC" },
      originalStartTimeZone: zone,
      originalEndTimeZone: zone,
    });
    const proxy = vi.fn(async () => ({
      status: 200,
      data: {
        value: [
          event(
            "tokyo",
            "Tokyo Standard Time",
            true,
            "2026-11-19T15:00:00.0000000",
            "2026-11-20T15:00:00.0000000",
          ),
          event(
            "pacific",
            "Pacific Standard Time",
            true,
            "2026-11-20T08:00:00.0000000",
            "2026-11-21T08:00:00.0000000",
          ),
          event(
            "iana",
            "Asia/Tokyo",
            true,
            "2026-11-19T15:00:00.0000000",
            "2026-11-20T15:00:00.0000000",
          ),
          event(
            "unknown",
            "Custom Zone",
            true,
            "2026-11-19T15:00:00.0000000",
            "2026-11-20T15:00:00.0000000",
          ),
          event(
            "timed",
            "Pacific Standard Time",
            false,
            "2026-11-20T17:00:00.0000000",
            "2026-11-20T18:00:00.0000000",
          ),
        ],
      },
    }));
    const result = await executeConnectedCalendar(
      proxy,
      { ...connection, externalId: "outlook" },
      {
        action: "list_calendar_events",
        input: { calendar, window: { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z" } },
      },
      "read",
    );
    expect(result).toEqual({
      status: "ok",
      data: {
        truncated: false,
        events: [
          expect.objectContaining({
            id: "tokyo",
            start: "2026-11-20",
            end: "2026-11-21",
            timeZone: "Asia/Tokyo",
          }),
          expect.objectContaining({
            id: "pacific",
            start: "2026-11-20",
            end: "2026-11-21",
            timeZone: "America/Los_Angeles",
          }),
          expect.objectContaining({
            id: "iana",
            start: "2026-11-20",
            end: "2026-11-21",
            timeZone: "Asia/Tokyo",
          }),
          expect.objectContaining({
            id: "unknown",
            start: "2026-11-19T15:00:00.000Z",
            end: "2026-11-20T15:00:00.000Z",
            timeZone: "Custom Zone",
          }),
          expect.objectContaining({
            id: "timed",
            start: "2026-11-20T17:00:00.000Z",
            end: "2026-11-20T18:00:00.000Z",
            timeZone: "America/Los_Angeles",
          }),
        ],
      },
    });
  });

  it("marks only the calendars the account created as owned", async () => {
    const read = { action: "list_calendars", input: { source: "connected" } } as const;
    const owned = async (proxy: Parameters<typeof executeConnectedCalendar>[0], app: string) =>
      (
        (await executeConnectedCalendar(
          proxy,
          { ...connection, externalId: app },
          read,
          "read",
        )) as { data: { calendars: Array<{ calendarId: string; owned?: boolean }> } }
      ).data.calendars.map((item) => [item.calendarId, item.owned === true]);
    const google = vi.fn(async () => ({
      status: 200,
      data: {
        items: [
          { id: "Me@Example.test", accessRole: "owner", primary: true },
          { id: "side", accessRole: "owner", dataOwner: "me@example.test" },
          { id: "all-hands", accessRole: "owner", dataOwner: "team@example.test" },
          { id: "team", accessRole: "writer" },
        ],
      },
    }));
    expect(await owned(google, "googlecalendar")).toEqual([
      ["Me@Example.test", true],
      ["side", true],
      ["all-hands", false],
      ["team", false],
    ]);
    const outlook = vi.fn(async () => ({
      status: 200,
      data: {
        value: [
          {
            id: "default",
            name: "Calendar",
            canEdit: true,
            isDefaultCalendar: true,
            owner: { address: "Me@Example.test" },
          },
          { id: "side", name: "Side", canEdit: true, owner: { address: "me@example.test" } },
          { id: "team", name: "Team", canEdit: true, owner: { address: "team@example.test" } },
        ],
      },
    }));
    expect(await owned(outlook, "outlook")).toEqual([
      ["default", true],
      ["side", true],
      ["team", false],
    ]);
  });

  it("never posts for a read-only calendar or an account-relative calendar alias", async () => {
    const proxy = vi.fn(async () => ({
      status: 200,
      data: { id: calendar.calendarId, accessRole: "reader" },
    }));
    await expect(executeConnectedCalendar(proxy, connection, draft, "write")).resolves.toEqual({
      status: "denied",
    });
    expect(proxy).toHaveBeenCalledTimes(1);
    await expect(
      executeConnectedCalendar(
        proxy,
        connection,
        {
          ...draft,
          input: { ...draft.input, calendar: { ...calendar, calendarId: "primary" } },
        },
        "write",
      ),
    ).resolves.toEqual({ status: "unavailable" });
    expect(proxy).toHaveBeenCalledTimes(1);
  });

  it("pins Outlook writes to the selected calendar, local timezone and a stable transaction id", async () => {
    const proxy = vi
      .fn<Parameters<typeof executeConnectedCalendar>[0]>()
      .mockResolvedValueOnce({
        status: 200,
        data: { id: calendar.calendarId, name: "Work", canEdit: true },
      })
      .mockResolvedValueOnce({ status: 201, data: { id: "saved-event" } });
    await expect(
      executeConnectedCalendar(
        proxy,
        { ...connection, externalId: "outlook" },
        draft,
        "same effect",
      ),
    ).resolves.toEqual({ status: "ok", data: { id: "saved-event", calendar } });
    expect(proxy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        endpoint: "https://graph.microsoft.com/v1.0/me/calendars/my%20calendar/events",
        method: "POST",
        body: expect.objectContaining({
          transactionId: expect.stringMatching(/^[a-f\d]{64}$/u),
          start: { dateTime: "2026-10-16T08:00:00.000", timeZone: "America/New_York" },
          recurrence: {
            pattern: {
              type: "weekly",
              interval: 2,
              daysOfWeek: ["friday"],
              firstDayOfWeek: "friday",
            },
            range: {
              type: "numbered",
              startDate: "2026-10-16",
              numberOfOccurrences: 4,
              recurrenceTimeZone: "America/New_York",
            },
          },
        }),
      }),
    );
  });
});
