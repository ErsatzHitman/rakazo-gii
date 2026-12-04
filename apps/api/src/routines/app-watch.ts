import type { AppWatchPreset } from "@rakazo/adapter-kit";
import { routineJobKey, routineWakeupJob } from "@rakazo/adapter-kit";
import {
  advisoryLock,
  appMonitorPrompt,
  CALENDAR_WATCH_TOOL,
  calendarMonitorPrompt,
  calendarWatchArgs,
  connectedContext,
  deleteAppPreparations,
  firstWatchCheck,
  parseRoutineWatch,
  publishUpcoming,
  stableStringify,
} from "@rakazo/adapters";
import type { Actor, ConnectionCatalogItem, RoutineWatch } from "@rakazo/contracts";
import { CreateRoutineInput, WATCH_UNAVAILABLE } from "@rakazo/contracts";
import type { ActionApprovalRule } from "@rakazo/core";
import {
  ClientError,
  connectorKindFromToolName,
  FEATURED_CONNECTOR_LABELS,
  humanizeToolName,
  matchFeaturedConnectorId,
  watchToolRefusal,
} from "@rakazo/core";
import { connectionIn, findChiefId, listApprovalRules, USER_ROUTINES } from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import type { RouterContext } from "../routes/context.js";
import { routineNextRunAt, routineRowData } from "./routines.js";

/** Why an app cannot be watched; the message is for the person who toggled it. */
export class AppWatchUnavailableError extends ClientError {
  constructor(message = "This app can't be watched.") {
    super("BAD_REQUEST", message, WATCH_UNAVAILABLE);
  }
}

type WatchApp = { connectorId: string; provider: string };
type WatchDeps = Pick<RouterDeps, "prisma" | "connectors" | "jobs" | "events">;

const appKey = ({ connectorId, provider }: WatchApp) =>
  `${connectorId}:${provider.trim().toLowerCase()}`;

async function presetFor(deps: Pick<RouterDeps, "connectors">, app: WatchApp) {
  return deps.connectors.managed(app.connectorId)?.appWatch?.(app.provider);
}

/** What switching an app on creates: the watch, the instructions it runs with, and what it reads. */
type WatchPlan = {
  watch: RoutineWatch;
  prompt: (label: string) => string;
  readTool: string;
  connectorKind?: string;
  /** Whether a stored watch is this plan's own. */
  isOwn: (stored: unknown) => boolean;
};

const CALENDAR_CHECK_MINUTES = 5;

function presetPlan(preset: AppWatchPreset, app: WatchApp): WatchPlan {
  return {
    watch: {
      kind: "tool",
      tool: preset.tool,
      args: preset.args,
      track: preset.track,
      everyMinutes: preset.everyMinutes,
      loud: false,
      quietGone: true,
    },
    prompt: appMonitorPrompt,
    readTool: preset.tool,
    connectorKind: connectorKindFromToolName(preset.tool, [app.provider]),
    isOwn: (stored) => isPresetWatch(stored, preset),
  };
}

/** A calendar is watched by connector and app, so the same routine follows a reconnected account. */
function calendarIdentity(app: WatchApp) {
  return calendarWatchArgs({
    connectorId: app.connectorId,
    app: app.provider.trim().toLowerCase(),
  });
}

function calendarPlan(app: WatchApp): WatchPlan {
  const identity = calendarIdentity(app);
  return {
    watch: {
      kind: "tool",
      tool: CALENDAR_WATCH_TOOL,
      args: identity,
      everyMinutes: CALENDAR_CHECK_MINUTES,
      loud: false,
      quietGone: false,
    },
    prompt: (label) => calendarMonitorPrompt(label, identity.windowHours),
    readTool: CALENDAR_WATCH_TOOL,
    isOwn: (stored) => isCalendarWatchOf(stored, identity),
  };
}

function isCalendarWatchOf(
  stored: unknown,
  identity: { connectorId: string; app: string },
): boolean {
  const watch = parseRoutineWatch(stored);
  return (
    watch?.kind === "tool" &&
    watch.tool === CALENDAR_WATCH_TOOL &&
    watch.args?.connectorId === identity.connectorId &&
    watch.args?.app === identity.app
  );
}

/** Whether the app is a calendar its connector reads, known from the app alone. */
function offersCalendar(deps: Pick<WatchDeps, "connectors">, app: WatchApp): boolean {
  return Boolean(
    deps.connectors.managed(app.connectorId)?.calendarProvider?.supportsCalendar({
      id: "",
      connectorId: app.connectorId,
      externalId: app.provider,
      displayName: app.provider,
    }),
  );
}

/**
 * The plans of the apps the viewer may switch watching on for: signed in with their own single
 * account. With two accounts of an app, which mailbox to read would be a guess. A calendar is
 * read as the Chief's owner, so only the owner is offered it.
 */
async function watchablePlans(deps: WatchDeps, actor: Actor, apps: WatchApp[]) {
  const plans = new Map<string, WatchPlan>();
  const candidates: Array<{ app: WatchApp; preset?: AppWatchPreset }> = [];
  for (const app of apps) {
    const preset = await presetFor(deps, app);
    if (preset || offersCalendar(deps, app)) candidates.push({ app, preset });
  }
  if (candidates.length === 0) return plans;
  const rows = await deps.prisma.connection.findMany({
    where: {
      ...connectionIn(actor),
      status: "connected",
      connectorId: { in: [...new Set(candidates.map(({ app }) => app.connectorId))] },
    },
    select: {
      id: true,
      connectorId: true,
      provider: true,
      displayName: true,
      providerRef: true,
      organizationId: true,
    },
  });
  const accounts = new Map<
    string,
    { count: number; shared: boolean; row: (typeof rows)[number] }
  >();
  for (const row of rows) {
    const key = appKey(row);
    const account = accounts.get(key);
    accounts.set(key, {
      count: (account?.count ?? 0) + 1,
      shared: Boolean(account?.shared || row.organizationId),
      row,
    });
  }
  let ownsChief: boolean | undefined;
  for (const { app, preset } of candidates) {
    const account = accounts.get(appKey(app));
    if (account?.count !== 1 || account.shared) continue;
    if (preset) {
      plans.set(appKey(app), presetPlan(preset, app));
      continue;
    }
    const [connection] = connectedContext([account.row]).connectedConnections ?? [];
    const calendar = deps.connectors.managed(app.connectorId)?.calendarProvider;
    if (!connection || !calendar?.supportsCalendar(connection)) continue;
    ownsChief ??= await actorOwnsChief(deps, actor);
    if (ownsChief) plans.set(appKey(app), calendarPlan(app));
  }
  return plans;
}

export async function actorOwnsChief(
  deps: Pick<WatchDeps, "prisma">,
  actor: Actor,
): Promise<boolean> {
  const chiefId = await findChiefId(deps.prisma, actor.spaceId);
  if (!chiefId) return false;
  const chief = await deps.prisma.bot.findUnique({
    where: { id: chiefId },
    select: { userId: true },
  });
  return chief?.userId === actor.userId;
}

/**
 * A watch routine is the Chief's ordinary tool watch with the preset's tool and arguments. The
 * rest (name, prompt, interval) stays the owner's to edit while the switch reads on.
 */
function isPresetWatch(stored: unknown, preset: AppWatchPreset): boolean {
  const watch = parseRoutineWatch(stored);
  return (
    watch?.kind === "tool" &&
    watch.tool === preset.tool &&
    stableStringify(watch.args ?? {}) === stableStringify(preset.args)
  );
}

function appLabel(provider: string): string {
  const featured = matchFeaturedConnectorId(provider);
  return featured ? FEATURED_CONNECTOR_LABELS[featured] : humanizeToolName(provider);
}

/** Marks the connected apps the viewer can have watched, and whether they are. */
export async function withAppWatches(
  deps: WatchDeps,
  actor: Actor,
  items: ConnectionCatalogItem[],
): Promise<ConnectionCatalogItem[]> {
  const apps = items
    .filter((item) => item.connected)
    .map((item) => ({ connectorId: item.connectorId, provider: item.slug }));
  const plans = await watchablePlans(deps, actor, apps);
  if (plans.size === 0) return items;
  const chiefId = await findChiefId(deps.prisma, actor.spaceId);
  if (!chiefId) return items;
  const routines = await deps.prisma.routine.findMany({
    where: {
      ...USER_ROUTINES,
      spaceId: actor.spaceId,
      botId: chiefId,
      userId: actor.userId,
      active: true,
    },
    select: { watch: true },
  });
  return items.map((item) => {
    const plan = plans.get(appKey({ connectorId: item.connectorId, provider: item.slug }));
    if (!plan) return item;
    const enabled = routines.some((routine) => plan.isOwn(routine.watch));
    return { ...item, watch: { enabled } };
  });
}

/**
 * Turns watching an app on or off by making, waking or deleting the viewer's routine on the
 * Space's Chief of Staff. Idempotent, and serialized per person and app so two taps never leave
 * two routines.
 */
export async function setAppWatch(
  { deps, repos, announceRoutine }: Pick<RouterContext, "deps" | "repos" | "announceRoutine">,
  actor: Actor,
  input: WatchApp & { enabled: boolean },
): Promise<{ enabled: boolean }> {
  const plan = input.enabled
    ? (await watchablePlans(deps, actor, [input])).get(appKey(input))
    : undefined;
  if (input.enabled && !plan) throw new AppWatchUnavailableError();
  // Turning off needs no account: a watch is matched by what it reads, so a removed or
  // reconnected app can still be switched off.
  const preset = plan ? undefined : await presetFor(deps, input);
  const own = (stored: unknown) =>
    plan
      ? plan.isOwn(stored)
      : (preset !== undefined && isPresetWatch(stored, preset)) ||
        isCalendarWatchOf(stored, calendarIdentity(input));
  const chiefId = await findChiefId(deps.prisma, actor.spaceId);
  if (!chiefId) {
    if (!input.enabled) return { enabled: false };
    throw new ClientError(
      "NOT_FOUND",
      "This Space has no assistant to watch for you.",
      "no_assistant",
    );
  }
  if (plan) {
    const rules = (await listApprovalRules(deps.prisma, actor)) as ActionApprovalRule[];
    const refused = watchToolRefusal({
      toolName: plan.readTool,
      readOnly: true,
      connectorKind: plan.connectorKind,
      rules,
    });
    if (refused) {
      throw new AppWatchUnavailableError("Allow this app's read actions, then try again.");
    }
  }
  const bot = await repos.getBot(actor, chiefId);
  const label = appLabel(input.provider);
  const lockKey = `${actor.spaceId}:${actor.userId}:${appKey(input)}`;
  const { woken, created, removed, preparations } = await deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "app_watch", lockKey);
    const matching = (
      await tx.routine.findMany({
        where: {
          ...USER_ROUTINES,
          spaceId: actor.spaceId,
          botId: chiefId,
          userId: actor.userId,
        },
      })
    ).filter((routine) => own(routine.watch));
    if (!input.enabled) {
      await tx.routine.deleteMany({ where: { id: { in: matching.map(({ id }) => id) } } });
      // Preparations read from this app go with its watch, so none fires for a switch that is off.
      const preparations = await deleteAppPreparations(tx, {
        userId: actor.userId,
        botId: chiefId,
        connectorId: input.connectorId,
        app: input.provider,
      });
      return { removed: matching, woken: null, created: null, preparations };
    }
    if (!plan || matching.some((routine) => routine.active))
      return { removed: [], woken: null, created: null, preparations: [] };
    const prompt = plan.prompt(label);
    // Only the built-in watch is woken. A routine with another prompt or a pinned model (one handed
    // over when its writer left the Space, say) stays paused for its owner to read, and a fresh
    // watch is made instead.
    const paused = matching.find(
      (routine) => routine.prompt === prompt && !routine.modelProvider && !routine.modelId,
    );
    if (paused) {
      // Resumes where it stopped, so what arrived while it was off still counts as new.
      const woken = await tx.routine.update({
        where: { id: paused.id },
        data: { active: true, resumeOnRestore: false, nextRunAt: firstWatchCheck() },
      });
      return { removed: [], woken, created: null, preparations: [] };
    }
    const routine = CreateRoutineInput.parse({
      botId: chiefId,
      name: `${label} monitor`,
      prompt,
      timezone: "UTC",
      active: true,
      watch: plan.watch,
    });
    const row = await tx.routine.create({
      data: routineRowData(actor, routine, routineNextRunAt(routine)),
    });
    return { removed: [], woken: null, created: row, preparations: [] };
  });
  for (const routine of removed) await deps.jobs.cancel(routineJobKey(routine.id));
  for (const id of preparations) await deps.jobs.cancel(routineJobKey(id));
  if (preparations.length) await publishUpcoming(deps, actor.spaceId);
  if (created) await announceRoutine(actor, bot, created);
  if (woken?.nextRunAt) {
    await deps.jobs.enqueue(routineWakeupJob(woken.id, woken.nextRunAt));
    if (bot.thread) {
      await deps.events.append({
        spaceId: actor.spaceId,
        threadId: bot.thread.id,
        botId: bot.id,
        type: "routine.updated",
        payload: { routineId: woken.id, active: true },
      });
    }
  }
  return { enabled: input.enabled };
}

/**
 * Watches the viewer's calendar for them when it is plain which one that is: exactly one of their
 * connected apps offers a calendar they may have watched. Two apps, none, a shared account or a
 * refusing approval rule would each be a guess, so nothing is made and the watch stays the
 * owner's switch on the app's page. The watch itself is `setAppWatch`, unchanged.
 */
export async function ensureCalendarWatch(
  ctx: Pick<RouterContext, "deps" | "repos" | "announceRoutine">,
  actor: Actor,
): Promise<void> {
  const rows = await ctx.deps.prisma.connection.findMany({
    where: { ...connectionIn(actor), status: "connected" },
    select: { connectorId: true, provider: true },
  });
  const apps = [...new Map(rows.map((row) => [appKey(row), row])).values()].filter((app) =>
    offersCalendar(ctx.deps, app),
  );
  const plans = await watchablePlans(ctx.deps, actor, apps);
  const watchable = apps.filter((app) => plans.get(appKey(app))?.readTool === CALENDAR_WATCH_TOOL);
  const [only, ...others] = watchable;
  if (only && others.length === 0) await setAppWatch(ctx, actor, { ...only, enabled: true });
}
