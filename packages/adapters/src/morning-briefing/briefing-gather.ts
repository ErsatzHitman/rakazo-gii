import type {
  AdapterContext,
  ConnectedConnector,
  ManagedConnectorProvider,
} from "@rakazo/adapter-kit";
import type { CalendarEvent } from "@rakazo/contracts";
import type { ActionApprovalRule } from "@rakazo/core";
import {
  deadlineSignal,
  validTimezoneOrUtc,
  wallClock,
  watchToolRefusal,
  withAbort,
} from "@rakazo/core";
import { listApprovalRules } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { mailTaskHandle } from "../mail-tasks/mail-task-handle.js";
import { isMeeting } from "../meeting-prep/prep-eligibility.js";
import type { PrepGatherDeps } from "../meeting-prep/prep-gather.js";
import { reconcilePrepTasks } from "../meeting-prep/prep-reconcile.js";
import { calendarWatchId } from "../meeting-prep/prep-watch.js";
import { isPrivateSpace } from "../office-notes/office-notes-access.js";
import {
  CALENDAR_WATCH_TOOL,
  listCalendars,
  listEvents,
} from "../personal-calendar/calendar-watch.js";
import { mailAccountFor, mailReadRefusal } from "../personal-mail/mail-account.js";
import type { TaskDeps } from "../routines/chief-tasks.js";
import { toolContext } from "../routines/routine-watch.js";
import { RoutineWatchRetry } from "../routines/routine-watch-errors.js";
import { userTimeZone } from "../routines/user-time-zone.js";
import { localDay } from "./briefing-window.js";
import type { BriefingNoteFacts, BriefingSourceStatus } from "./morning-briefing.prompt.js";
import { briefingNote } from "./morning-briefing.prompt.js";

/** One deadline for everything read at fire time; a slow provider never holds the briefing back. */
export const BRIEFING_GATHER_DEADLINE_MS = 20_000;
/** The inbox a briefing reads, and the one record_mail_tasks reads again to check the tasks against. */
export const BRIEFING_MAIL_WINDOW_MS = 24 * 3_600_000;
export const BRIEFING_MAIL_TOTAL = 20;
const MAX_CALENDAR_ACCOUNTS = 3;

export type BriefingGatherDeps = PrepGatherDeps & Pick<TaskDeps, "jobs" | "events">;

export type BriefingRoutine = {
  id: string;
  spaceId: string;
  userId: string;
  botId: string;
  timezone: string;
};

export type BriefingGatherInput = {
  threadId: string;
  /** The assistant's owner; a routine of anyone else reads nothing. */
  ownerUserId: string;
  /** The occurrence being briefed: its local day is the day of the briefing. */
  scheduledAt: Date;
  now: Date;
};

type Calendar = BriefingNoteFacts["calendar"];
type Mail = BriefingNoteFacts["mail"];
type Failure = "denied" | "unavailable" | "timeout";
type ReadCalendar = { calendarId: string; events: CalendarEvent[] };
type AccountRead = { calendars: ReadCalendar[]; failure?: Failure };
type CalendarAccount = {
  connection: ConnectedConnector;
  provider: NonNullable<ManagedConnectorProvider["calendarProvider"]>;
};
type Connectors = { managed(id: string): ManagedConnectorProvider | undefined } | undefined;

const emptyCalendar = (status: BriefingSourceStatus): Calendar => ({ status, events: [] });
const emptyMail = (status: BriefingSourceStatus): Mail => ({
  status,
  unread: 0,
  messages: [],
  more: false,
});

const failureOf = (error: Error): Failure =>
  error instanceof RoutineWatchRetry ? "unavailable" : "denied";

/** The worst failure wins: access that was refused matters more than a passing outage. */
const worstFailure = (failures: Failure[]): Failure | undefined =>
  (["denied", "timeout", "unavailable"] as const).find((failure) => failures.includes(failure));

async function readAccount(
  { connection, provider }: CalendarAccount,
  window: { from: string; to: string },
  ctx: AdapterContext,
): Promise<AccountRead> {
  try {
    const listed = await withAbort(listCalendars(provider, connection, ctx), ctx.signal);
    if (!listed.ok) return { calendars: [], failure: failureOf(listed.error) };
    const reads = await Promise.all(
      listed.data.map(async (calendarId) => ({
        calendarId,
        read: await withAbort(
          listEvents(provider, { connection, calendarId }, window, ctx),
          ctx.signal,
        ),
      })),
    );
    const failure = reads.flatMap(({ read }) => (read.ok ? [] : [failureOf(read.error)]));
    return {
      calendars: reads.flatMap(({ calendarId, read }) =>
        read.ok ? [{ calendarId, events: read.data }] : [],
      ),
      ...(failure.length ? { failure: worstFailure(failure) } : {}),
    };
  } catch {
    return { calendars: [], failure: ctx.signal.aborted ? "timeout" : "unavailable" };
  }
}

/** Today's events in local wall-clock time, the same event on two accounts once, in time order. */
function calendarFacts(
  events: readonly CalendarEvent[],
  zone: string,
  sharedSpace: boolean,
): Calendar["events"] {
  const seen = new Set<string>();
  return events
    .flatMap((event) => {
      const meeting = isMeeting(event);
      const key = `${event.title}\n${event.start}`;
      // In a shared Space only meetings with other people reach a chat every member can read.
      if (seen.has(key) || (sharedSpace && !meeting)) return [];
      seen.add(key);
      const local = (value: string) =>
        event.allDay || !Number.isFinite(Date.parse(value))
          ? value
          : wallClock(new Date(value), zone).slice(0, 16);
      return [
        {
          title: event.title,
          start: local(event.start),
          end: local(event.end),
          allDay: event.allDay,
          others: event.others,
          response: event.response,
          meeting,
        },
      ];
    })
    .sort((a, b) => a.start.localeCompare(b.start));
}

function calendarAccountsOf(
  connectors: Connectors,
  ctx: Pick<AdapterContext, "connectedConnections">,
): CalendarAccount[] {
  return (ctx.connectedConnections ?? [])
    .flatMap((connection) => {
      const provider = connectors?.managed(connection.connectorId)?.calendarProvider;
      return !connection.organizationId && provider?.supportsCalendar(connection)
        ? [{ connection, provider }]
        : [];
    })
    .slice(0, MAX_CALENDAR_ACCOUNTS);
}

/** The mailbox a briefing reads: the first calendar account's when it has mail, else the only one. */
export const briefingMailAccount = (
  connectors: Connectors,
  ctx: Pick<AdapterContext, "connectedConnections">,
) => mailAccountFor(connectors, ctx, calendarAccountsOf(connectors, ctx)[0]?.connection.id);

async function readMail(
  deps: BriefingGatherDeps,
  ctx: AdapterContext,
  rules: ActionApprovalRule[],
  calendarAccounts: readonly CalendarAccount[],
): Promise<Mail> {
  const account = briefingMailAccount(deps.connectors, ctx);
  if (!account) {
    // A calendar app that has no readable mail is a missing capability, not a fault.
    const calendarHasMail = calendarAccounts.some(({ connection }) =>
      deps.connectors?.managed(connection.connectorId)?.mailProvider?.supportsMail(connection),
    );
    return emptyMail(calendarAccounts.length && !calendarHasMail ? "unsupported" : "no_account");
  }
  if (mailReadRefusal(account, rules)) return emptyMail("blocked");
  try {
    const response = await withAbort(
      account.provider.recentInbox(
        account.connection,
        { sinceMs: BRIEFING_MAIL_WINDOW_MS, total: BRIEFING_MAIL_TOTAL, bodies: true },
        ctx,
      ),
      ctx.signal,
    );
    if (response.status !== "ok") return emptyMail(response.status);
    const messages = response.messages.map((message) => ({
      id: mailTaskHandle(message.id),
      from: message.fromName ? `${message.fromName} (${message.fromAddress})` : message.fromAddress,
      subject: message.subject,
      preview: message.preview,
      ...(message.body ? { body: message.body } : {}),
      receivedAt: message.receivedAt,
      unread: message.unread,
      important: message.important,
      focused: message.focused,
    }));
    return {
      status: messages.length ? "ok" : "none",
      unread: messages.filter((message) => message.unread).length,
      messages,
      more: response.more,
    };
  } catch {
    return emptyMail(ctx.signal.aborted ? "timeout" : "unavailable");
  }
}

async function readBriefing(
  deps: BriefingGatherDeps,
  routine: BriefingRoutine,
  input: BriefingGatherInput,
): Promise<BriefingNoteFacts> {
  const timeZone = validTimezoneOrUtc(routine.timezone);
  const day = localDay(input.scheduledAt, timeZone);
  const base = { today: day.today, timeZone };
  // Like the calendar watch: a routine taken over by someone else reads no one's accounts.
  if (routine.userId !== input.ownerUserId)
    return { ...base, calendar: emptyCalendar("skipped"), mail: emptyMail("skipped") };
  const [context, rules, privateSpace] = await Promise.all([
    toolContext(deps.prisma, { ...routine, watch: null, watchState: null }),
    listApprovalRules(deps.prisma, {
      userId: routine.userId,
      spaceId: routine.spaceId,
    }) as Promise<ActionApprovalRule[]>,
    isPrivateSpace(deps.prisma, routine),
  ]);
  const ctx: AdapterContext = {
    ...context,
    signal: deadlineSignal(deps.deadlineMs ?? BRIEFING_GATHER_DEADLINE_MS),
  };
  const accounts = calendarAccountsOf(deps.connectors, ctx);
  const window = { from: day.from.toISOString(), to: day.to.toISOString() };
  const calendarRefused = watchToolRefusal({
    toolName: CALENDAR_WATCH_TOOL,
    readOnly: true,
    rules,
  });
  // Which watch covers each account is a database read the provider reads need not wait for.
  const watchIds = calendarRefused
    ? undefined
    : bestEffort(
        "look up the owner's calendar watches",
        Promise.all(
          accounts.map(({ connection }) =>
            calendarWatchId(deps.prisma, {
              userId: routine.userId,
              botId: routine.botId,
              connectorId: connection.connectorId,
              app: connection.externalId,
            }),
          ),
        ),
      );
  const [reads, mail] = await Promise.all([
    calendarRefused
      ? Promise.resolve([])
      : Promise.all(accounts.map((account) => readAccount(account, window, ctx))),
    privateSpace ? readMail(deps, ctx, rules, accounts) : Promise.resolve(emptyMail("skipped")),
  ]);
  const failure = worstFailure(reads.flatMap((read) => (read.failure ? [read.failure] : [])));
  const events = reads.flatMap((read) => read.calendars.flatMap((calendar) => calendar.events));
  const shown = calendarFacts(events, timeZone, !privateSpace);
  const calendar: Calendar = calendarRefused
    ? emptyCalendar("blocked")
    : !accounts.length
      ? emptyCalendar("no_account")
      : { status: failure ?? (shown.length ? "ok" : "none"), events: shown };
  const prep = await keepPreparationsInStep(
    deps,
    routine,
    input,
    day.to,
    accounts,
    reads,
    await watchIds,
  );
  return {
    ...base,
    ...(privateSpace ? {} : { shared: true as const }),
    calendar,
    mail,
    ...(prep ? { prep } : {}),
  };
}

/**
 * Puts the day's meeting preparations in step with what was read, so the briefing never promises
 * one that does not exist. Only a calendar the owner's watch covers gets any, and only one read in
 * full is touched, so a short read cannot remove a row. A failure here never costs the briefing:
 * the next calendar check makes it good.
 */
async function keepPreparationsInStep(
  deps: BriefingGatherDeps,
  routine: BriefingRoutine,
  input: BriefingGatherInput,
  dayEnd: Date,
  accounts: readonly CalendarAccount[],
  reads: readonly AccountRead[],
  watchIds: readonly (string | null)[] | undefined,
): Promise<"scheduled" | "off" | undefined> {
  const covered: Array<{ watchId: string; calendars: ReadCalendar[]; account: CalendarAccount }> =
    [];
  let read = false;
  for (const [index, account] of accounts.entries()) {
    const accountRead = reads[index];
    if (!accountRead?.calendars.length) continue;
    read = true;
    const watchId = watchIds?.[index];
    if (watchId) covered.push({ watchId, calendars: accountRead.calendars, account });
  }
  // A failed watch lookup leaves it unknown whether preparation is on, so the note says nothing.
  if (!read || !watchIds) return undefined;
  if (!covered.length) return "off";
  await bestEffort(
    "reconcile meeting preparation for the briefing",
    (async () => {
      const timeZone = await userTimeZone(deps.prisma, routine.userId);
      for (const { watchId, calendars, account } of covered)
        await reconcilePrepTasks(
          deps,
          {
            watchId,
            spaceId: routine.spaceId,
            botId: routine.botId,
            userId: routine.userId,
            threadId: input.threadId,
            timeZone,
          },
          {
            calendars: calendars.map(({ calendarId, events }) => ({
              calendar: {
                connectorId: account.connection.connectorId,
                app: account.connection.externalId,
                calendarId,
              },
              events,
            })),
            // A meeting at the next midnight is outside the day's read, so it is never "unwanted".
            until: new Date(dayEnd.getTime() - 1),
          },
          input.now,
        );
    })(),
  );
  return "scheduled";
}

/** Every source unread: the note a briefing starts with when gathering itself broke. */
function unavailableFacts(routine: BriefingRoutine, scheduledAt: Date): BriefingNoteFacts {
  const timeZone = validTimezoneOrUtc(routine.timezone);
  return {
    today: localDay(scheduledAt, timeZone).today,
    timeZone,
    calendar: emptyCalendar("unavailable"),
    mail: emptyMail("unavailable"),
  };
}

/**
 * Reads today's calendar and the last day of inbox mail with no model, just before the briefing
 * runs, and puts them in a note. It never throws and never waits past one deadline: a source that
 * cannot be read, is refused by the owner's rules or does not answer in time is a status in the
 * note, so the briefing is always posted.
 */
export async function gatherBriefingFacts(
  deps: BriefingGatherDeps,
  routine: BriefingRoutine,
  input: BriefingGatherInput,
): Promise<{ note: string }> {
  const facts =
    (await bestEffort("gather the morning briefing", readBriefing(deps, routine, input))) ??
    unavailableFacts(routine, input.scheduledAt);
  return { note: briefingNote(facts) };
}
