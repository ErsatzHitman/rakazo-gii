import type {
  AdapterContext,
  ConnectedCalendarProvider,
  ConnectedConnector,
  ManagedConnectorProvider,
} from "@rakazo/adapter-kit";
import { MAIL_READ_POLICY_TOOL } from "@rakazo/adapter-kit";
import type { CalendarEvent } from "@rakazo/contracts";
import { CalendarResults } from "@rakazo/contracts";
import type { ActionApprovalRule } from "@rakazo/core";
import { deadlineSignal, watchToolRefusal, withAbort } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { JsonColumnMismatchError, listApprovalRules, reportJsonColumnOnce } from "@rakazo/db";
import { CALENDAR_WATCH_HOURS, CALENDAR_WATCH_TOOL } from "../personal-calendar/calendar-watch.js";
import { toolContext } from "../routines/routine-watch.js";
import type { PrepNoteFacts } from "./meeting-prep.prompt.js";
import { prepNote } from "./meeting-prep.prompt.js";
import { isMeeting } from "./prep-eligibility.js";
import type { PrepSource } from "./prep-source.js";
import { readPrepSource } from "./prep-source.js";
import { isCalendarWatched } from "./prep-watch.js";

/** One deadline for everything read at fire time; a slow provider never holds the briefing back. */
export const PREP_GATHER_DEADLINE_MS = 15_000;
const MAIL_PEOPLE = 5;
const MAIL_PER_PERSON = 3;
const MAIL_TOTAL = 8;
const MAIL_WINDOW_MS = 90 * 86_400_000;

export type PrepGatherDeps = {
  prisma: PrismaClient;
  connectors?: { managed(id: string): ManagedConnectorProvider | undefined };
  /** Shortens the one deadline; tests only. */
  deadlineMs?: number;
};

type PrepRoutine = {
  id: string;
  spaceId: string;
  userId: string;
  botId: string;
  watchState: unknown;
  endsAt: Date;
};

/**
 * What fire time found. `delete`: the meeting is gone, declined, solo or past, the calendar app
 * is no longer connected, or the owner's watch of it is off. `rearm`: it moved. `run`: the note the run starts with, which says
 * plainly what could not be read.
 */
export type PrepGather =
  | { kind: "delete" }
  | { kind: "rearm"; start: Date }
  | { kind: "run"; note: string };

type EventRead =
  | { status: "found"; event: CalendarEvent }
  | { status: "absent" }
  | { status: "unreadable" };

const mailStatus = (status: PrepNoteFacts["mail"]["status"]): PrepNoteFacts["mail"] => ({
  status,
  messages: [],
});

async function readEvent(
  provider: ConnectedCalendarProvider,
  connection: ConnectedConnector,
  source: PrepSource,
  ctx: AdapterContext,
  rules: ActionApprovalRule[],
  now: Date,
  detail: boolean,
): Promise<EventRead> {
  if (watchToolRefusal({ toolName: CALENDAR_WATCH_TOOL, readOnly: true, rules }))
    return { status: "unreadable" };
  try {
    const response = await withAbort(
      provider.calendar(
        connection,
        {
          action: "list_calendar_events",
          input: {
            calendar: {
              source: "connected",
              accountId: connection.id,
              calendarId: source.calendarId,
            },
            window: {
              from: now.toISOString(),
              to: new Date(now.getTime() + CALENDAR_WATCH_HOURS * 3_600_000).toISOString(),
            },
          },
        },
        ctx.operationId,
        ctx,
        { detail },
      ),
      ctx.signal,
    );
    if (response.status !== "ok") return { status: "unreadable" };
    const parsed = CalendarResults.list_calendar_events.safeParse(response.data);
    // A partial read cannot show an event is gone, so it counts as unreadable, not absent.
    if (!parsed.success || parsed.data.truncated) return { status: "unreadable" };
    const event = parsed.data.events.find((candidate) => candidate.id === source.eventId);
    return event ? { status: "found", event } : { status: "absent" };
  } catch {
    return { status: "unreadable" };
  }
}

/**
 * The briefing lands in the Chief's chat, which every member of a shared Space can read. Only in
 * a private Space does the run read the invite's people, notes and link, or any mail.
 */
async function isPrivateSpace(
  prisma: Pick<PrismaClient, "space">,
  routine: PrepRoutine,
): Promise<boolean> {
  const { userId } = routine;
  return (
    (await prisma.space.count({
      where: {
        id: routine.spaceId,
        memberships: { some: { userId }, every: { userId } },
        organization: { members: { every: { userId } } },
      },
    })) > 0
  );
}

async function readMail(
  deps: PrepGatherDeps,
  ctx: AdapterContext,
  calendarConnection: ConnectedConnector,
  event: CalendarEvent,
  rules: ActionApprovalRule[],
  privateSpace: boolean,
): Promise<PrepNoteFacts["mail"]> {
  if (!privateSpace) return mailStatus("skipped");
  const accounts = (ctx.connectedConnections ?? []).flatMap((connection) => {
    const provider = deps.connectors?.managed(connection.connectorId)?.mailProvider;
    return !connection.organizationId && provider?.supportsMail(connection)
      ? [{ connection, provider }]
      : [];
  });
  const account =
    accounts.find(({ connection }) => connection.id === calendarConnection.id) ??
    (accounts.length === 1 ? accounts[0] : undefined);
  if (!account) return mailStatus("no_account");
  const policy = account.provider.policy(account.connection);
  if (
    watchToolRefusal({
      toolName: MAIL_READ_POLICY_TOOL,
      toolAliases: policy.aliases,
      connectorKind: policy.connectorKind,
      readOnly: true,
      rules,
    })
  )
    return mailStatus("blocked");
  const addresses = (event.details?.people ?? [])
    .map((person) => person.email)
    .slice(0, MAIL_PEOPLE);
  if (!addresses.length) return mailStatus("none");
  if (ctx.signal.aborted) return mailStatus("skipped_timeout");
  try {
    const response = await withAbort(
      account.provider.recentWithPeople(
        account.connection,
        { addresses, perAddress: MAIL_PER_PERSON, total: MAIL_TOTAL, sinceMs: MAIL_WINDOW_MS },
        ctx,
      ),
      ctx.signal,
    );
    if (response.status !== "ok") return mailStatus(response.status);
    return {
      status: response.messages.length ? "ok" : "none",
      messages: response.messages.map((message) => ({
        with: message.with,
        fromThem: message.fromThem,
        date: message.receivedAt,
        subject: message.subject,
      })),
    };
  } catch {
    return mailStatus(ctx.signal.aborted ? "skipped_timeout" : "unavailable");
  }
}

/**
 * Reads the meeting again and what the Chief may know about it, with no model, before a
 * preparation runs. A read that fails, is refused by the owner's rules, or does not finish in
 * time never costs the reminder: the run starts with a note that says what is missing. Only a
 * clean read that shows the meeting is not one anymore removes it.
 */
export async function gatherPrepFacts(
  deps: PrepGatherDeps,
  routine: PrepRoutine,
  now = new Date(),
): Promise<PrepGather> {
  const unreadable: PrepGather = {
    kind: "run",
    note: prepNote({ event: "unreadable", mail: mailStatus("skipped") }),
  };
  let source: PrepSource;
  try {
    source = readPrepSource(routine);
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce("A meeting preparation's source is unreadable", error.row);
    return unreadable;
  }
  if (
    !(await isCalendarWatched(deps.prisma, {
      userId: routine.userId,
      botId: routine.botId,
      connectorId: source.connectorId,
      app: source.app,
    }))
  )
    return { kind: "delete" };
  const ctx: AdapterContext = {
    ...(await toolContext(deps.prisma, { ...routine, watch: null, watchState: null })),
    signal: deadlineSignal(deps.deadlineMs ?? PREP_GATHER_DEADLINE_MS),
  };
  const provider = deps.connectors?.managed(source.connectorId)?.calendarProvider;
  const accounts = (ctx.connectedConnections ?? []).filter(
    (connection) =>
      !connection.organizationId &&
      connection.connectorId === source.connectorId &&
      connection.externalId.toLowerCase() === source.app.toLowerCase() &&
      provider?.supportsCalendar(connection),
  );
  const connection = accounts[0];
  if (!provider || !connection) return { kind: "delete" };
  // Which of several accounts holds the calendar is unclear, so the reminder runs unread.
  if (accounts.length > 1) return unreadable;
  const rules = (await listApprovalRules(deps.prisma, {
    userId: routine.userId,
    spaceId: routine.spaceId,
  })) as ActionApprovalRule[];
  const privateSpace = await isPrivateSpace(deps.prisma, routine);
  const read = await readEvent(provider, connection, source, ctx, rules, now, privateSpace);
  if (read.status === "unreadable") return unreadable;
  if (read.status === "absent" || !isMeeting(read.event)) return { kind: "delete" };
  const { event } = read;
  const start = Date.parse(event.start);
  if (!Number.isFinite(start) || start <= now.getTime()) return { kind: "delete" };
  if (start !== routine.endsAt.getTime()) return { kind: "rearm", start: new Date(start) };
  const mail = await readMail(deps, ctx, connection, event, rules, privateSpace);
  return {
    kind: "run",
    note: prepNote({
      event: {
        title: event.title,
        start: event.start,
        end: event.end,
        location: event.details?.location,
        joinUrl: event.details?.joinUrl,
        notes: event.details?.notes,
        people: event.details?.people ?? [],
      },
      mail,
    }),
  };
}
