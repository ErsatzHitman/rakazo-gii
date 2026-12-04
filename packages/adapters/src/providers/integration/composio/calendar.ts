import { createHash } from "node:crypto";
import type { Composio, ToolProxyParams } from "@composio/core";
import type {
  AdapterContext,
  ConnectedCalendarOperation,
  ConnectedCalendarProvider,
  ConnectedConnector,
} from "@rakazo/adapter-kit";
import type {
  CalendarEventDetails,
  CalendarInviteResponse,
  CalendarRef,
  CalendarResponse,
  EventDraft as EventDraftSchema,
} from "@rakazo/contracts";
import {
  CalendarEventDetails as CalendarEventDetailsSchema,
  CalendarResults,
} from "@rakazo/contracts";
import { getLogger } from "@rakazo/logging";
import * as z from "zod";
import { isComposioOutage } from "./composio-errors.js";
import { ianaZone } from "./windows-zones.js";

type ProxyRequest = Omit<ToolProxyParams, "connectedAccountId">;
type Proxy = (request: ProxyRequest) => Promise<{ status: number; data?: unknown }>;
type EventDraft = z.infer<typeof EventDraftSchema>;
const text = z.string();
const id = z.string().min(1);
const boolean = z.boolean();
const optionalText = text.nullish();
const pageSize = 100;

const googleCalendar = z.object({
  id,
  summary: optionalText,
  summaryOverride: optionalText,
  accessRole: text,
  timeZone: optionalText,
  primary: boolean.optional(),
  dataOwner: optionalText,
});
const googleTime = z.object({ date: optionalText, dateTime: optionalText, timeZone: optionalText });
const googleEvent = z.object({
  id,
  summary: optionalText,
  start: googleTime,
  end: googleTime,
  recurringEventId: optionalText,
  originalStartTime: googleTime.optional(),
  attendees: z
    .array(
      z.object({
        email: optionalText,
        displayName: optionalText,
        self: boolean.nullish(),
        resource: boolean.nullish(),
        responseStatus: optionalText,
      }),
    )
    .optional(),
  attendeesOmitted: boolean.nullish(),
  organizer: z.object({ self: boolean.nullish() }).nullish(),
  location: optionalText,
  hangoutLink: optionalText,
  conferenceData: z
    .object({
      entryPoints: z.array(z.object({ entryPointType: optionalText, uri: optionalText })).nullish(),
    })
    .nullish(),
  description: optionalText,
});
const graphCalendar = z.object({
  id,
  name: text,
  canEdit: boolean,
  isDefaultCalendar: boolean.optional(),
  owner: z.object({ address: optionalText }).nullish(),
});
const graphTime = z.object({ dateTime: text, timeZone: text });
const graphEvent = z.object({
  id,
  subject: optionalText,
  start: graphTime,
  end: graphTime,
  isAllDay: boolean,
  isCancelled: boolean.optional(),
  seriesMasterId: optionalText,
  type: optionalText,
  originalStart: optionalText,
  originalStartTimeZone: optionalText,
  originalEndTimeZone: optionalText,
  isOrganizer: boolean.nullish(),
  organizer: z
    .object({ emailAddress: z.object({ name: optionalText, address: optionalText }).optional() })
    .nullish(),
  responseStatus: z.object({ response: optionalText }).nullish(),
  location: z.object({ displayName: optionalText }).nullish(),
  onlineMeeting: z.object({ joinUrl: optionalText }).nullish(),
  bodyPreview: optionalText,
  attendees: z
    .array(
      z.object({
        type: optionalText,
        emailAddress: z.object({ name: optionalText, address: optionalText }).optional(),
      }),
    )
    .optional(),
});
const graphSelf = z.object({ mail: optionalText, userPrincipalName: optionalText });

type DetailOptions = { detail?: boolean };

const MAX_PEOPLE = 12;
const MAX_NOTES = 400;

/** Plain text of an invite body or description: markup removed, whitespace collapsed, clipped. */
function excerpt(value: string | null | undefined): string | undefined {
  const plain = (value ?? "")
    .replace(/<[^>]*>/gu, " ")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  return plain ? plain.slice(0, MAX_NOTES) : undefined;
}

function clipped(value: string | null | undefined, max: number): string | undefined {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

/** A join link only when it is a valid https URL; anything else is left out, not repaired. */
function httpsLink(value: string | null | undefined): string | undefined {
  const parsed = CalendarEventDetailsSchema.shape.joinUrl.safeParse(value ?? undefined);
  return parsed.success ? parsed.data : undefined;
}

function detailsOf(input: {
  people: Array<{ name?: string | null; email?: string | null }>;
  location?: string | null;
  joinUrl?: string | null;
  notes?: string | null;
}): CalendarEventDetails {
  const seen = new Set<string>();
  const people = input.people.flatMap(({ name, email }) => {
    const address = clipped(email, 254);
    if (!address || seen.has(address.toLowerCase())) return [];
    seen.add(address.toLowerCase());
    return [{ ...(clipped(name, 120) && { name: clipped(name, 120) }), email: address }];
  });
  const location = clipped(input.location, 200);
  const joinUrl = httpsLink(input.joinUrl);
  const notes = excerpt(input.notes);
  return {
    people: people.slice(0, MAX_PEOPLE),
    ...(location && { location }),
    ...(joinUrl && { joinUrl }),
    ...(notes && { notes }),
  };
}

const googleResponses: Record<string, CalendarInviteResponse> = {
  accepted: "accepted",
  tentative: "tentative",
  declined: "declined",
  needsAction: "none",
};

/** The owner's answer, and how many others are invited (never zero while guests are hidden). */
function googleInvite(item: z.infer<typeof googleEvent>): {
  response?: CalendarInviteResponse;
  others: number;
} {
  const attendees = item.attendees ?? [];
  const mine = attendees.find((attendee) => attendee.self);
  const answer = googleResponses[mine?.responseStatus ?? ""];
  const response =
    answer === "declined" ? answer : item.organizer?.self ? ("organizer" as const) : answer;
  const people = attendees.filter((attendee) => !attendee.self && !attendee.resource);
  const hidden = item.organizer?.self === false || item.attendeesOmitted === true;
  return {
    ...(response && { response }),
    others: Math.min(Math.max(people.length, hidden ? 1 : 0), 500),
  };
}

const graphResponses: Record<string, CalendarInviteResponse> = {
  organizer: "organizer",
  accepted: "accepted",
  tentativelyAccepted: "tentative",
  declined: "declined",
  none: "none",
  notResponded: "none",
};

function graphInvite(item: z.infer<typeof graphEvent>): {
  response?: CalendarInviteResponse;
  others: number;
} {
  const organizer = item.organizer?.emailAddress?.address?.toLowerCase();
  const answer = graphResponses[item.responseStatus?.response ?? ""];
  const response = answer ?? (item.isOrganizer ? ("organizer" as const) : undefined);
  const people = (item.attendees ?? []).filter(
    (attendee) =>
      attendee.type !== "resource" &&
      attendee.emailAddress?.address &&
      attendee.emailAddress.address.toLowerCase() !== organizer,
  );
  // An invitation from someone else always has at least that someone else.
  return {
    ...(response && { response }),
    others: Math.min(Math.max(people.length, item.isOrganizer === false ? 1 : 0), 500),
  };
}

/** How many are invited and a short digest of who, so a change shows without keeping addresses. */
function attendeeSummary(emails: ReadonlyArray<string | null | undefined> | undefined) {
  if (!emails) return undefined;
  const sorted = emails.flatMap((email) => (email ? [email.trim().toLowerCase()] : [])).sort();
  return {
    count: Math.min(sorted.length, 500),
    digest: createHash("sha256").update(sorted.join(",")).digest("hex").slice(0, 16),
  };
}

const googlePage = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item).default([]),
    nextPageToken: text.optional(),
    timeZone: text.optional(),
  });
const graphPage = <T extends z.ZodType>(item: T) =>
  z.object({ value: z.array(item), "@odata.nextLink": text.optional() });

const graphUrl = "https://graph.microsoft.com/v1.0";
const googleUrl = "https://www.googleapis.com/calendar/v3";
const googleWritable = (role: string) => role === "owner" || role === "writer";

export function supportsConnectedCalendar(connection: ConnectedConnector) {
  return (
    connection.externalId.toLowerCase() === "googlecalendar" ||
    connection.externalId.toLowerCase() === "outlook"
  );
}

function pathSegment(value: string) {
  // A dot segment is normalized by URL parsers even if percent-encoded.
  if (value === "." || value === ".." || /[/\\]/u.test(value)) return undefined;
  return encodeURIComponent(value);
}

function query(values: Record<string, string | number>): ProxyRequest["parameters"] {
  return Object.entries(values).map(([name, value]) => ({ in: "query", name, value }));
}

function okay({ status }: { status: number }) {
  return status >= 200 && status < 300;
}

function failure(status: number, write = false): CalendarResponse {
  if (status === 401 || status === 403) return { status: "denied" };
  return {
    status:
      write && (status < 400 || status === 408 || status >= 500) ? "uncertain" : "unavailable",
  };
}

function okayResult<A extends keyof typeof CalendarResults>(
  action: A,
  value: unknown,
): CalendarResponse {
  return { status: "ok", data: CalendarResults[action].parse(value) };
}

/** Uses the owner-checked, exact account reference from the existing connector. */
export function connectedCalendarProvider(
  toolsForAccount: (
    connection: ConnectedConnector,
    accountId: string,
    context: AdapterContext,
  ) => Promise<Pick<Composio["tools"], "proxyExecute"> | undefined>,
): ConnectedCalendarProvider {
  return {
    supportsCalendar: supportsConnectedCalendar,
    calendar: async (connection, operation, writeKey, context, options) => {
      const connectedAccountId = connection.providerRef?.trim();
      if (!connectedAccountId || !supportsConnectedCalendar(connection))
        return { status: "unavailable" };
      let sentWrite = false;
      try {
        const tools = await toolsForAccount(connection, connectedAccountId, context);
        if (!tools) return { status: "unavailable" };
        const proxy: Proxy = (request) => {
          context.signal.throwIfAborted();
          if (request.method === "POST") sentWrite = true;
          return tools.proxyExecute({ ...request, connectedAccountId }, { signal: context.signal });
        };
        return await executeConnectedCalendar(proxy, connection, operation, writeKey, options);
      } catch (error) {
        context.signal.throwIfAborted();
        if (!isComposioOutage(error)) throw error;
        getLogger().warn("Connected calendar operation failed", {
          operation: operation.action,
          errorType: error instanceof Error ? error.name : "unknown",
        });
        return { status: sentWrite ? "uncertain" : "unavailable" };
      }
    },
  };
}

export async function executeConnectedCalendar(
  proxy: Proxy,
  connection: ConnectedConnector,
  operation: ConnectedCalendarOperation,
  writeKey: string,
  options: DetailOptions = {},
): Promise<CalendarResponse> {
  const target = "calendar" in operation.input ? operation.input.calendar : undefined;
  if (
    !supportsConnectedCalendar(connection) ||
    (target && (target.source !== "connected" || target.accountId !== connection.id))
  )
    return { status: "unavailable" };
  const handler = connection.externalId.toLowerCase() === "googlecalendar" ? google : outlook;
  return handler(
    proxy,
    connection,
    operation,
    createHash("sha256").update(writeKey).digest("hex"),
    options,
  );
}

async function google(
  proxy: Proxy,
  connection: ConnectedConnector,
  operation: ConnectedCalendarOperation,
  eventId: string,
  options: DetailOptions,
): Promise<CalendarResponse> {
  const ref = (calendarId: string): CalendarRef => ({
    source: "connected",
    accountId: connection.id,
    calendarId,
  });
  if (operation.action === "list_calendars") {
    const response = await proxy({
      method: "GET",
      endpoint: `${googleUrl}/users/me/calendarList`,
      parameters: query({ maxResults: 200 }),
    });
    if (!okay(response)) return failure(response.status);
    const page = googlePage(googleCalendar).parse(response.data);
    // The owner role also goes to calendars others share with manage rights. The account's own
    // are its primary calendar (id is its address) and secondary ones it is the data owner of.
    const accountAddress = page.items.find((item) => item.primary)?.id.toLowerCase();
    const created = (item: z.infer<typeof googleCalendar>) =>
      item.accessRole === "owner" &&
      (item.primary ||
        (accountAddress !== undefined && item.dataOwner?.toLowerCase() === accountAddress));
    return okayResult(operation.action, {
      calendars: page.items.map((item) => ({
        ...ref(item.id),
        name: item.summaryOverride ?? item.summary ?? "",
        timeZone: item.timeZone ?? undefined,
        writable: googleWritable(item.accessRole),
        ...(created(item) ? { owned: true } : {}),
        ...(item.primary ? { primary: true } : {}),
        accountName: connection.displayName,
      })),
      truncated: Boolean(page.nextPageToken),
    });
  }
  const calendar = operation.input.calendar;
  const calendarId = pathSegment(calendar.calendarId);
  if (!calendarId || calendarId.toLowerCase() === "primary") return { status: "unavailable" };
  const endpoint = `${googleUrl}/calendars/${calendarId}/events`;
  if (operation.action === "list_calendar_events") {
    const { from, to } = operation.input.window;
    const response = await proxy({
      method: "GET",
      endpoint,
      parameters: query({
        timeMin: from,
        timeMax: to,
        singleEvents: "true",
        showDeleted: "false",
        orderBy: "startTime",
        maxResults: pageSize,
        fields: googleEventFields(Boolean(options.detail)),
      }),
    });
    if (!okay(response)) return failure(response.status);
    const page = googlePage(googleEvent).parse(response.data);
    return okayResult(operation.action, {
      events: page.items.map((item) => ({
        id: item.id,
        calendar,
        title: item.summary ?? "",
        start: item.start.date ?? item.start.dateTime,
        end: item.end.date ?? item.end.dateTime,
        allDay: Boolean(item.start.date),
        timeZone: item.start.timeZone ?? (item.start.date ? page.timeZone : undefined),
        endTimeZone: item.end.timeZone ?? (item.end.date ? page.timeZone : undefined),
        attendees: attendeeSummary(item.attendees?.map((attendee) => attendee.email)),
        ...googleInvite(item),
        ...(options.detail && { details: googleDetails(item) }),
        ...(item.recurringEventId && {
          recurrence: {
            seriesId: item.recurringEventId,
            originalStart:
              item.originalStartTime?.date ?? item.originalStartTime?.dateTime ?? undefined,
          },
        }),
      })),
      truncated: Boolean(page.nextPageToken),
    });
  }
  const target = await proxy({
    method: "GET",
    endpoint: `${googleUrl}/users/me/calendarList/${calendarId}`,
  });
  if (!okay(target)) return failure(target.status);
  const resolved = googleCalendar.parse(target.data);
  if (resolved.id !== calendar.calendarId || !googleWritable(resolved.accessRole))
    return { status: "denied" };
  const { event } = operation.input;
  const recurrence = event.recurrence;
  const { timing } = event;
  const time = (value: string) =>
    timing.allDay
      ? { date: value, timeZone: timing.timeZone }
      : { dateTime: value, timeZone: timing.timeZone };
  const response = await proxy({
    method: "POST",
    endpoint,
    body: {
      id: eventId,
      summary: event.title,
      start: time(timing.start),
      end: time(timing.end),
      description: event.notes,
      location: event.location,
      ...(recurrence && {
        recurrence: [
          `RRULE:FREQ=${recurrence.frequency.toUpperCase()};INTERVAL=${recurrence.interval}${recurrence.count ? `;COUNT=${recurrence.count}` : ""}`,
        ],
      }),
      extendedProperties: { private: { rakazoRequest: eventId } },
    },
  });
  const saved =
    response.status === 409
      ? await proxy({ method: "GET", endpoint: `${endpoint}/${eventId}` })
      : response;
  if (!okay(saved))
    return response.status === 409 ? { status: "uncertain" } : failure(saved.status, true);
  const result = z
    .object({ id, extendedProperties: z.object({ private: z.object({ rakazoRequest: text }) }) })
    .safeParse(saved.data);
  if (
    !result.success ||
    result.data.id !== eventId ||
    result.data.extendedProperties.private.rakazoRequest !== eventId
  )
    return { status: "uncertain" };
  return okayResult(operation.action, { id: eventId, calendar });
}

const googleEventFields = (detail: boolean) =>
  `items(id,summary,start,end,recurringEventId,originalStartTime,attendees(email,self,resource,responseStatus${detail ? ",displayName" : ""}),attendeesOmitted,organizer/self${detail ? ",location,hangoutLink,conferenceData/entryPoints(entryPointType,uri),description" : ""}),nextPageToken,timeZone`;

function googleDetails(item: z.infer<typeof googleEvent>): CalendarEventDetails {
  const video = item.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === "video");
  return detailsOf({
    people: (item.attendees ?? [])
      .filter((attendee) => !attendee.self && !attendee.resource)
      .map((attendee) => ({ name: attendee.displayName, email: attendee.email })),
    location: item.location,
    joinUrl: [item.hangoutLink, video?.uri].find((link) => httpsLink(link)),
    notes: item.description,
  });
}

function graphLocal(value: string, zone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    fractionalSecondDigits: 3,
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(value)).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond}`;
}

function graphDate(value: string, zone: string) {
  try {
    return graphLocal(value, zone).slice(0, 10);
  } catch (error) {
    // Graph can return a Windows timezone name or a legacy custom zone. Keep
    // its value and the precise boundary instant rather than guessing a date.
    if (error instanceof RangeError) return value;
    throw error;
  }
}

function ambiguousGraphTime(value: string, zone: string, local: string) {
  const time = Date.parse(value);
  const offsetAt = (ms: number) =>
    Date.parse(`${graphLocal(new Date(ms).toISOString(), zone)}Z`) - ms;
  const offset = offsetAt(time);
  const day = 86_400_000;
  return [time - day, time + day].some((other) => {
    const alternate = offsetAt(other);
    return (
      alternate !== offset &&
      graphLocal(new Date(time + offset - alternate).toISOString(), zone) === local
    );
  });
}

function graphUtc(value: z.infer<typeof graphTime>) {
  if (value.timeZone !== "UTC")
    throw new Error("Calendar response did not honor the UTC preference");
  return new Date(`${value.dateTime}Z`).toISOString();
}

function graphRecurrence(event: EventDraft, firstDay: string) {
  const { recurrence, timing } = event;
  if (!recurrence) return undefined;
  const weekday = new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "long" })
    .format(new Date(firstDay))
    .toLowerCase();
  return {
    pattern: {
      type: recurrence.frequency,
      interval: recurrence.interval,
      ...(recurrence.frequency === "weekly" && { daysOfWeek: [weekday], firstDayOfWeek: weekday }),
    },
    range: {
      type: recurrence.count ? "numbered" : "noEnd",
      startDate: firstDay,
      recurrenceTimeZone: timing.timeZone,
      ...(recurrence.count && { numberOfOccurrences: recurrence.count }),
    },
  };
}

/** The owner's own addresses, so an invite's people leave them out. Unknown when the read fails. */
async function graphSelfAddresses(proxy: Proxy): Promise<Set<string>> {
  const response = await proxy({
    method: "GET",
    endpoint: `${graphUrl}/me`,
    parameters: query({ $select: "mail,userPrincipalName" }),
  });
  if (!okay(response)) return new Set();
  const me = graphSelf.safeParse(response.data);
  return new Set(
    me.success
      ? [me.data.mail, me.data.userPrincipalName].flatMap((address) =>
          address ? [address.toLowerCase()] : [],
        )
      : [],
  );
}

function graphDetails(item: z.infer<typeof graphEvent>, self: Set<string>): CalendarEventDetails {
  const organizer = item.organizer?.emailAddress;
  const invited = (item.attendees ?? []).filter((attendee) => attendee.type !== "resource");
  return detailsOf({
    people: [
      ...(item.isOrganizer === false && organizer ? [organizer] : []),
      ...invited.flatMap((attendee) => (attendee.emailAddress ? [attendee.emailAddress] : [])),
    ]
      .filter((person) => !person.address || !self.has(person.address.toLowerCase()))
      .map((person) => ({
        name: person.name,
        email: person.address,
      })),
    location: item.location?.displayName,
    joinUrl: item.onlineMeeting?.joinUrl,
    notes: item.bodyPreview,
  });
}

const graphEventFields = (detail: boolean) =>
  `id,subject,start,end,isAllDay,isCancelled,seriesMasterId,type,originalStart,originalStartTimeZone,originalEndTimeZone,attendees,isOrganizer,organizer,responseStatus${detail ? ",location,onlineMeeting,bodyPreview" : ""}`;

async function outlook(
  proxy: Proxy,
  connection: ConnectedConnector,
  operation: ConnectedCalendarOperation,
  writeKey: string,
  options: DetailOptions,
): Promise<CalendarResponse> {
  const endpoint = `${graphUrl}/me/calendars`;
  if (operation.action === "list_calendars") {
    const response = await proxy({ method: "GET", endpoint, parameters: query({ $top: 200 }) });
    if (!okay(response)) return failure(response.status);
    const page = graphPage(graphCalendar).parse(response.data);
    // The account's own calendars share the default calendar's owner; shared ones name another.
    const accountAddress = page.value
      .find((item) => item.isDefaultCalendar)
      ?.owner?.address?.toLowerCase();
    return okayResult(operation.action, {
      calendars: page.value.map((item) => ({
        source: "connected",
        accountId: connection.id,
        calendarId: item.id,
        name: item.name,
        accountName: connection.displayName,
        writable: item.canEdit,
        ...(item.isDefaultCalendar ||
        (accountAddress && item.owner?.address?.toLowerCase() === accountAddress)
          ? { owned: true }
          : {}),
        ...(item.isDefaultCalendar ? { primary: true } : {}),
      })),
      truncated: Boolean(page["@odata.nextLink"]),
    });
  }
  const { calendar } = operation.input;
  const calendarId = pathSegment(calendar.calendarId);
  if (!calendarId) return { status: "unavailable" };
  const target = `${endpoint}/${calendarId}`;
  if (operation.action === "list_calendar_events") {
    const { from, to } = operation.input.window;
    const response = await proxy({
      method: "GET",
      endpoint: `${target}/calendarView`,
      parameters: [
        ...(query({
          startDateTime: from,
          endDateTime: to,
          $orderby: "start/dateTime",
          $top: pageSize,
          $select: graphEventFields(Boolean(options.detail)),
        }) ?? []),
        { in: "header", name: "Prefer", value: 'outlook.timezone="UTC"' },
      ],
    });
    if (!okay(response)) return failure(response.status);
    const page = graphPage(graphEvent).parse(response.data);
    const self = options.detail ? await graphSelfAddresses(proxy) : new Set<string>();
    const events = page.value
      .filter((item) => !item.isCancelled)
      .map((item) => {
        const start = graphUtc(item.start);
        const end = graphUtc(item.end);
        const timeZone = ianaZone(item.originalStartTimeZone ?? item.start.timeZone);
        const endTimeZone = ianaZone(item.originalEndTimeZone ?? item.end.timeZone);
        return {
          id: item.id,
          calendar,
          title: item.subject ?? "",
          allDay: item.isAllDay,
          start: item.isAllDay ? graphDate(start, timeZone) : start,
          end: item.isAllDay ? graphDate(end, endTimeZone) : end,
          timeZone,
          endTimeZone,
          attendees: attendeeSummary(
            item.attendees?.map((attendee) => attendee.emailAddress?.address),
          ),
          ...graphInvite(item),
          ...(options.detail && { details: graphDetails(item, self) }),
          ...(item.seriesMasterId && {
            recurrence: {
              seriesId: item.seriesMasterId,
              exception: item.type === "exception",
              originalStart: item.originalStart ?? undefined,
            },
          }),
        };
      });
    return okayResult(operation.action, { events, truncated: Boolean(page["@odata.nextLink"]) });
  }
  const details = await proxy({ method: "GET", endpoint: target });
  if (!okay(details)) return failure(details.status);
  const resolved = graphCalendar.parse(details.data);
  if (resolved.id !== calendar.calendarId || !resolved.canEdit) return { status: "denied" };
  const { event } = operation.input;
  const { timing } = event;
  const local = (value: string) =>
    timing.allDay ? `${value}T00:00:00` : graphLocal(value, timing.timeZone);
  const wallStart = local(timing.start);
  const wallEnd = local(timing.end);
  // Graph accepts a local datetime and a timezone. A repeated clock time
  // cannot carry the offset choice, so refuse it before posting.
  if (
    !timing.allDay &&
    (ambiguousGraphTime(timing.start, timing.timeZone, wallStart) ||
      ambiguousGraphTime(timing.end, timing.timeZone, wallEnd))
  )
    return { status: "unsupported" };
  const body = {
    subject: event.title,
    isAllDay: timing.allDay,
    start: { dateTime: wallStart, timeZone: timing.timeZone },
    end: { dateTime: wallEnd, timeZone: timing.timeZone },
    ...(event.notes && { body: { contentType: "text", content: event.notes } }),
    ...(event.location && { location: { displayName: event.location } }),
    recurrence: graphRecurrence(event, wallStart.slice(0, 10)),
    transactionId: writeKey,
  };
  const response = await proxy({ method: "POST", endpoint: `${target}/events`, body });
  if (!okay(response)) return failure(response.status, true);
  const saved = z.object({ id }).safeParse(response.data);
  return saved.success
    ? okayResult(operation.action, { id: saved.data.id, calendar })
    : { status: "uncertain" };
}
