import { routineJobKey, routineWakeupJob } from "@rakazo/adapter-kit";
import {
  advisoryLock,
  MORNING_BRIEFING_NAME,
  MORNING_BRIEFING_PROMPT,
  savedAccountZone,
} from "@rakazo/adapters";
import type { Actor, MorningBriefing } from "@rakazo/contracts";
import { CreateRoutineInput, MORNING_BRIEFING_UNAVAILABLE } from "@rakazo/contracts";
import {
  ClientError,
  cronFromPreset,
  isOneShotRoutineCrons,
  nextCronDateAcross,
  presetFromCron,
  ROUTINE_SCHEDULE_TIMES,
} from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import { findChiefId, isUniqueViolation, MORNING_BRIEFING, USER_ROUTINES } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { RouterDeps } from "../router.js";
import type { RouterContext } from "../routes/context.js";
import { actorOwnsChief, ensureCalendarWatch } from "./app-watch.js";
import { routineNextRunAt, routineRowData } from "./routines.js";

const DEFAULT_TIME = "8:00 AM";

type BriefingDeps = Pick<RouterContext, "deps" | "repos">;
type BriefingRow = {
  id: string;
  active: boolean;
  crons: string[];
  timezone: string;
  watch: unknown;
  nextRunAt: Date | null;
  resumeOnRestore: boolean;
};

/** Only the owner of this Space's Chief has a briefing, so nobody else is offered the switch. */
export class MorningBriefingUnavailableError extends ClientError {
  constructor() {
    super(
      "FORBIDDEN",
      "Only the owner of this assistant can set up its morning briefing.",
      MORNING_BRIEFING_UNAVAILABLE,
    );
  }
}

export class MorningBriefingTimeError extends ClientError {
  constructor() {
    super("BAD_REQUEST", "Choose one of the offered times.", "briefing_time");
  }
}

class TimeZoneRequiredError extends ClientError {
  constructor() {
    super("BAD_REQUEST", "Your time zone is needed to schedule the briefing.", "timezone_required");
  }
}

const UNAVAILABLE: MorningBriefing = {
  available: false,
  enabled: false,
  time: null,
  routineId: null,
};

const isOfferedTime = (time: string) =>
  (ROUTINE_SCHEDULE_TIMES as readonly string[]).includes(time);

const dailyCron = (time: string) => cronFromPreset({ freq: "Every day", time });

/** The clock when the schedule is every day at an offered time, else null: the owner set it elsewhere. */
function briefingTime(row: Pick<BriefingRow, "crons" | "watch">): string | null {
  const [cron] = row.crons;
  if (row.watch != null || row.crons.length !== 1 || cron === undefined) return null;
  const preset = presetFromCron(cron);
  return preset.freq === "Every day" && isOfferedTime(preset.time) ? preset.time : null;
}

function briefingView(row: BriefingRow | null): MorningBriefing {
  return {
    available: true,
    enabled: row?.active ?? false,
    time: row ? briefingTime(row) : null,
    routineId: row?.id ?? null,
  };
}

/** The schedule a switched-on row runs on: the wanted time, else the saved crons, else the default. */
function briefingSchedule(row: Pick<BriefingRow, "crons" | "timezone" | "watch">, time?: string) {
  const saved = row.watch == null && !isOneShotRoutineCrons(row.crons) ? row.crons : [];
  const wanted = time === undefined ? saved : [dailyCron(time)];
  const next = wanted.length > 0 ? nextCronDateAcross(wanted, new Date(), row.timezone) : null;
  if (next) return { crons: wanted, nextRunAt: next };
  const crons = [dailyCron(DEFAULT_TIME)];
  return { crons, nextRunAt: nextCronDateAcross(crons, new Date(), row.timezone) };
}

function briefingScope(actor: Actor, chiefId: string) {
  return {
    builtin: MORNING_BRIEFING,
    spaceId: actor.spaceId,
    botId: chiefId,
    userId: actor.userId,
  };
}

const briefingSelect = {
  id: true,
  active: true,
  crons: true,
  timezone: true,
  watch: true,
  nextRunAt: true,
  resumeOnRestore: true,
} as const;

/** Whether the viewer has the briefing on for `botId`, which only this Space's Chief can have. */
export async function getMorningBriefing(
  { deps, repos }: BriefingDeps,
  actor: Actor,
  botId: string,
): Promise<MorningBriefing> {
  await repos.getBot(actor, botId);
  const chiefId = await findChiefId(deps.prisma, actor.spaceId);
  if (chiefId !== botId || !(await actorOwnsChief(deps, actor))) return UNAVAILABLE;
  const row = await deps.prisma.routine.findFirst({
    where: { ...USER_ROUTINES, ...briefingScope(actor, chiefId) },
    select: briefingSelect,
  });
  return briefingView(row);
}

type Change = {
  row: BriefingRow | null;
  paused: boolean;
  resumed: boolean;
  created: Awaited<ReturnType<RouterDeps["prisma"]["routine"]["create"]>> | null;
};

type SetInput = { enabled: boolean; time?: string; timeZone?: string };

/** Makes, resumes, retimes or pauses the viewer's briefing under their lock. */
async function changeBriefing(
  tx: Prisma.TransactionClient,
  deps: Pick<RouterDeps, "jobs">,
  actor: Actor,
  chiefId: string,
  { enabled, time, timeZone }: SetInput,
): Promise<Change> {
  await advisoryLock(tx, "morning_briefing", `${actor.spaceId}:${actor.userId}`);
  const row = await tx.routine.findFirst({
    where: { ...USER_ROUTINES, ...briefingScope(actor, chiefId) },
    select: briefingSelect,
  });
  if (!enabled) {
    if (!row || !(row.active || row.nextRunAt || row.resumeOnRestore)) {
      return { row, paused: false, resumed: false, created: null };
    }
    const paused = await tx.routine.update({
      where: { id: row.id },
      data: { active: false, nextRunAt: null, resumeOnRestore: false },
      select: briefingSelect,
    });
    return { row: paused, paused: true, resumed: false, created: null };
  }
  if (!row) {
    // A zone saved on the account moves the routine when the account's zone changes; a device
    // zone only starts a row on an account that has none.
    const timezone = (await savedAccountZone(tx, actor.userId)) ?? timeZone;
    if (!timezone) throw new TimeZoneRequiredError();
    const routine = CreateRoutineInput.parse({
      botId: chiefId,
      name: MORNING_BRIEFING_NAME,
      prompt: MORNING_BRIEFING_PROMPT,
      crons: [dailyCron(time ?? DEFAULT_TIME)],
      timezone,
      notify: true,
      inChat: false,
      active: true,
    });
    const created = await tx.routine.create({
      data: {
        ...routineRowData(actor, routine, routineNextRunAt(routine)),
        builtin: MORNING_BRIEFING,
      },
    });
    if (created.nextRunAt) {
      await deps.jobs.enqueueIn(tx, routineWakeupJob(created.id, created.nextRunAt));
    }
    return { row: created, paused: false, resumed: false, created };
  }
  if (row.active && (time === undefined || time === briefingTime(row))) {
    return { row, paused: false, resumed: false, created: null };
  }
  const schedule = briefingSchedule(row, time);
  const woken = await tx.routine.update({
    where: { id: row.id },
    data: {
      active: true,
      resumeOnRestore: false,
      // failurePausedAt stays: it bounds the failure streak, so clearing it would re-pause the
      // row on its first miss.
      accountFailures: 0,
      crons: schedule.crons,
      nextRunAt: schedule.nextRunAt,
    },
    select: briefingSelect,
  });
  if (woken.nextRunAt) {
    await deps.jobs.enqueueIn(tx, routineWakeupJob(woken.id, woken.nextRunAt));
  }
  return { row: woken, paused: false, resumed: !row.active, created: null };
}

/**
 * Turns the morning briefing on or off by making, waking or pausing the viewer's routine on the
 * Space's Chief. Idempotent, and serialized per person so two taps never leave two routines. The
 * routine is paused, not deleted, so what the owner added to it and its history survive a toggle.
 */
export async function setMorningBriefing(
  ctx: Pick<RouterContext, "deps" | "repos" | "announceRoutine">,
  actor: Actor,
  input: SetInput,
): Promise<MorningBriefing> {
  const { deps, repos, announceRoutine } = ctx;
  if (input.enabled && input.time !== undefined && !isOfferedTime(input.time)) {
    throw new MorningBriefingTimeError();
  }
  const chiefId = await findChiefId(deps.prisma, actor.spaceId);
  if (!chiefId) {
    if (!input.enabled) return UNAVAILABLE;
    throw new ClientError("NOT_FOUND", "This Space has no assistant to brief you.", "no_assistant");
  }
  if (!(await actorOwnsChief(deps, actor))) throw new MorningBriefingUnavailableError();
  const bot = await repos.getBot(actor, chiefId);
  let outcome: Change;
  try {
    outcome = await deps.prisma.$transaction((tx) =>
      changeBriefing(tx, deps, actor, chiefId, input),
    );
  } catch (error) {
    // The unique slot backs up the lock: a create that slipped past it already made the row.
    if (!isUniqueViolation(error)) throw error;
    return getMorningBriefing(ctx, actor, chiefId);
  }
  if (outcome.paused && outcome.row) {
    await bestEffort(
      "cancel the briefing wake-up",
      deps.jobs.cancel(routineJobKey(outcome.row.id)),
    );
  }
  if (outcome.created) {
    await announceRoutine(actor, bot, outcome.created);
    // The first switch on also watches the calendar, so today's meetings get their preparation.
    await bestEffort(
      "switch on calendar watching for the briefing",
      ensureCalendarWatch(ctx, actor),
    );
  } else if (outcome.resumed && outcome.row && bot.thread) {
    await deps.events.append({
      spaceId: actor.spaceId,
      threadId: bot.thread.id,
      botId: bot.id,
      type: "routine.updated",
      payload: { routineId: outcome.row.id, active: true },
    });
  }
  return briefingView(outcome.row);
}
