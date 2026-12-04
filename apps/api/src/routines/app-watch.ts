import type { AppWatchPreset } from "@rakazo/adapter-kit";
import { routineJobKey, routineWakeupJob } from "@rakazo/adapter-kit";
import {
  advisoryLock,
  appMonitorPrompt,
  firstWatchCheck,
  parseRoutineWatch,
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
import { connectionIn, findChiefId, listApprovalRules } from "@rakazo/db";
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

/**
 * The presets of the apps the viewer may switch watching on for: signed in with their own single
 * account. With two accounts of an app, which mailbox to read would be a guess.
 */
async function watchablePresets(deps: WatchDeps, actor: Actor, apps: WatchApp[]) {
  const presets = new Map<string, AppWatchPreset>();
  for (const app of apps) {
    const preset = await presetFor(deps, app);
    if (preset) presets.set(appKey(app), preset);
  }
  if (presets.size === 0) return presets;
  const rows = await deps.prisma.connection.findMany({
    where: {
      ...connectionIn(actor),
      status: "connected",
      connectorId: { in: [...new Set(apps.map((app) => app.connectorId))] },
    },
    select: { connectorId: true, provider: true, organizationId: true },
  });
  const accounts = new Map<string, { count: number; shared: boolean }>();
  for (const row of rows) {
    const key = appKey(row);
    const account = accounts.get(key) ?? { count: 0, shared: false };
    accounts.set(key, {
      count: account.count + 1,
      shared: account.shared || Boolean(row.organizationId),
    });
  }
  for (const key of [...presets.keys()]) {
    const account = accounts.get(key);
    if (account?.count !== 1 || account.shared) presets.delete(key);
  }
  return presets;
}

function presetWatch(preset: AppWatchPreset): RoutineWatch {
  return {
    kind: "tool",
    tool: preset.tool,
    args: preset.args,
    track: preset.track,
    everyMinutes: preset.everyMinutes,
    loud: false,
    quietGone: true,
  };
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
  const presets = await watchablePresets(deps, actor, apps);
  if (presets.size === 0) return items;
  const chiefId = await findChiefId(deps.prisma, actor.spaceId);
  if (!chiefId) return items;
  const routines = await deps.prisma.routine.findMany({
    where: { spaceId: actor.spaceId, botId: chiefId, userId: actor.userId, active: true },
    select: { watch: true },
  });
  return items.map((item) => {
    const preset = presets.get(appKey({ connectorId: item.connectorId, provider: item.slug }));
    if (!preset) return item;
    const enabled = routines.some((routine) => isPresetWatch(routine.watch, preset));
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
  const preset = input.enabled
    ? (await watchablePresets(deps, actor, [input])).get(appKey(input))
    : await presetFor(deps, input);
  if (!preset) throw new AppWatchUnavailableError();
  const chiefId = await findChiefId(deps.prisma, actor.spaceId);
  if (!chiefId) {
    if (!input.enabled) return { enabled: false };
    throw new ClientError(
      "NOT_FOUND",
      "This Space has no assistant to watch for you.",
      "no_assistant",
    );
  }
  if (input.enabled) {
    const rules = (await listApprovalRules(deps.prisma, actor)) as ActionApprovalRule[];
    const refused = watchToolRefusal({
      toolName: preset.tool,
      readOnly: true,
      connectorKind: connectorKindFromToolName(preset.tool, [input.provider]),
      rules,
    });
    if (refused) {
      throw new AppWatchUnavailableError("Allow this app's read actions, then try again.");
    }
  }
  const bot = await repos.getBot(actor, chiefId);
  const label = appLabel(input.provider);
  const lockKey = `${actor.spaceId}:${actor.userId}:${appKey(input)}`;
  const { woken, created, removed } = await deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "app_watch", lockKey);
    const matching = (
      await tx.routine.findMany({
        where: { spaceId: actor.spaceId, botId: chiefId, userId: actor.userId },
      })
    ).filter((routine) => isPresetWatch(routine.watch, preset));
    if (!input.enabled) {
      await tx.routine.deleteMany({ where: { id: { in: matching.map(({ id }) => id) } } });
      return { removed: matching, woken: null, created: null };
    }
    if (matching.some((routine) => routine.active))
      return { removed: [], woken: null, created: null };
    const prompt = appMonitorPrompt(label);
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
      return { removed: [], woken, created: null };
    }
    const routine = CreateRoutineInput.parse({
      botId: chiefId,
      name: `${label} monitor`,
      prompt,
      timezone: "UTC",
      active: true,
      watch: presetWatch(preset),
    });
    const row = await tx.routine.create({
      data: routineRowData(actor, routine, routineNextRunAt(routine)),
    });
    return { removed: [], woken: null, created: row };
  });
  for (const routine of removed) await deps.jobs.cancel(routineJobKey(routine.id));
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
