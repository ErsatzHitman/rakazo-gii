import type { Actor, Specialist, SpecialistDetail, SpecialistStatus } from "@rakazo/contracts";
import {
  ACTIVE_RUN_STATUSES,
  BACKGROUND_HELPER_TRIGGER,
  ClientError,
  helperCardState,
  isRunWaitingOnUser,
  truncatePlainText,
} from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { findChiefId, readJsonColumn, storedMessageBlocks } from "@rakazo/db";
import * as z from "zod";
import { loadMessagePage } from "../threads/thread-message-pages.js";
import type { ThreadTarget } from "../threads/thread-target.js";
import { resolveThreadTarget } from "../threads/thread-target.js";

const FINISHED_LIMIT = 20;
const FINISHED_WINDOW_MS = 24 * 60 * 60 * 1000;
const LIST_RESULT_LIMIT = 600;
const PROGRESS_LIMIT = 280;
/** How many of a run's latest progress events are read to rebuild its current text. */
const PROGRESS_EVENTS_READ = 200;
const TERMINAL_STATUSES = ["completed", "failed", "cancelled"];

export class SpecialistNotFoundError extends ClientError {
  constructor() {
    super("NOT_FOUND", "Specialist not found", "specialist_not_found");
    this.name = "SpecialistNotFoundError";
  }
}

const ProgressPayload = z.object({
  text: z.string().optional(),
  delta: z.string().optional(),
  reset: z.boolean().optional(),
});

const RUN_SELECT = {
  id: true,
  userId: true,
  status: true,
  threadId: true,
  sourceMessageId: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  specialistProfileId: true,
  specialistProfileVersion: true,
} satisfies Prisma.RunSelect;
type SpecialistRun = Prisma.RunGetPayload<{ select: typeof RUN_SELECT }>;

type ChiefChat = { spaceId: string; botId: string; threadId: string; target: ThreadTarget };

/** The Chief of Staff's conversation, when the Space has one the actor may open. */
async function chiefChat(prisma: PrismaClient, actor: Actor): Promise<ChiefChat | null> {
  const botId = await findChiefId(prisma, actor.spaceId);
  if (!botId) return null;
  const target = await resolveThreadTarget(prisma, actor, { botId });
  return { spaceId: actor.spaceId, botId, threadId: target.threadId, target };
}

const specialistRuns = (actor: Actor, chief: ChiefChat) => ({
  spaceId: actor.spaceId,
  botId: chief.botId,
  trigger: BACKGROUND_HELPER_TRIGGER,
  sourceMessage: { threadId: chief.threadId },
});

function statusOf(run: Pick<SpecialistRun, "status">): SpecialistStatus {
  if (isRunWaitingOnUser(run.status)) return "waiting";
  if ((ACTIVE_RUN_STATUSES as readonly string[]).includes(run.status)) return "running";
  if (run.status === "completed") return "completed";
  return run.status === "cancelled" ? "stopped" : "failed";
}

/** What a specialist is doing now: the last line of its streamed text, while it works. */
async function latestProgress(prisma: PrismaClient, run: SpecialistRun): Promise<string | null> {
  const events = await prisma.event.findMany({
    where: { threadId: run.threadId, runId: run.id, type: "thread.progress" },
    orderBy: { seq: "desc" },
    take: PROGRESS_EVENTS_READ,
    select: { id: true, payload: true },
  });
  let text = "";
  for (const event of events.reverse()) {
    const payload = readJsonColumn(
      ProgressPayload,
      event.payload,
      { table: "events", column: "payload", id: event.id },
      { fallback: {} },
    );
    if (payload.reset || payload.text !== undefined) text = payload.text ?? "";
    else text += payload.delta ?? "";
  }
  const last = text.trim().split("\n").at(-1)?.trim();
  return last ? truncatePlainText(last, PROGRESS_LIMIT) : null;
}

async function toSpecialists(
  prisma: PrismaClient,
  chief: ChiefChat,
  runs: SpecialistRun[],
  resultLimit?: number,
): Promise<Specialist[]> {
  const cards = new Map(
    (
      await prisma.message.findMany({
        where: {
          threadId: chief.threadId,
          id: { in: runs.flatMap((run) => (run.sourceMessageId ? [run.sourceMessageId] : [])) },
        },
        select: { id: true, blocks: true },
      })
    ).map((message) => [message.id, storedMessageBlocks(message)]),
  );
  const profileNames = new Map(
    (
      await prisma.specialistProfile.findMany({
        where: {
          spaceId: chief.spaceId,
          id: {
            in: runs.flatMap((run) => (run.specialistProfileId ? [run.specialistProfileId] : [])),
          },
        },
        select: { id: true, name: true },
      })
    ).map((profile) => [profile.id, profile.name]),
  );
  const rows = await Promise.all(
    runs.map(async (run): Promise<Specialist | null> => {
      const card = cards.get(run.sourceMessageId ?? "")?.find((block) => block.kind === "subagent");
      if (!card || !run.sourceMessageId) return null;
      const status =
        run.status === "completed" && card.status === "failed" ? "failed" : statusOf(run);
      const ended = status !== "running" && status !== "waiting";
      const body = ended ? helperCardState(card).body : "";
      return {
        runId: run.id,
        cardMessageId: run.sourceMessageId,
        name: card.name,
        task: card.task,
        profileId: run.specialistProfileId,
        profileName: run.specialistProfileId
          ? (profileNames.get(run.specialistProfileId) ?? null)
          : null,
        profileVersion: run.specialistProfileVersion,
        status,
        progress: ended ? null : await latestProgress(prisma, run),
        result: ended && body ? (resultLimit ? truncatePlainText(body, resultLimit) : body) : null,
        startedAt: (run.startedAt ?? run.createdAt).toISOString(),
        endedAt: ended ? (run.completedAt ?? run.createdAt).toISOString() : null,
      };
    }),
  );
  return rows.filter((row): row is Specialist => row !== null);
}

/** Working and waiting specialists first, then the latest that ended in the past day. */
export async function listSpecialists(
  prisma: PrismaClient,
  actor: Actor,
  now = new Date(),
): Promise<Specialist[]> {
  const chief = await chiefChat(prisma, actor);
  if (!chief) return [];
  const where = specialistRuns(actor, chief);
  const [active, finished] = await Promise.all([
    prisma.run.findMany({
      where: { ...where, status: { in: [...ACTIVE_RUN_STATUSES] } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: RUN_SELECT,
    }),
    prisma.run.findMany({
      where: {
        ...where,
        status: { in: TERMINAL_STATUSES },
        completedAt: { gte: new Date(now.getTime() - FINISHED_WINDOW_MS) },
      },
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      take: FINISHED_LIMIT,
      select: RUN_SELECT,
    }),
  ]);
  return toSpecialists(prisma, chief, [...active, ...finished], LIST_RESULT_LIMIT);
}

/** A specialist of the Chief of Staff's conversation, or a refusal naming nothing else. */
export async function findSpecialistRun(prisma: PrismaClient, actor: Actor, runId: string) {
  const chief = await chiefChat(prisma, actor);
  const run = chief
    ? await prisma.run.findFirst({
        where: { ...specialistRuns(actor, chief), id: runId },
        select: RUN_SELECT,
      })
    : null;
  if (!chief || !run) throw new SpecialistNotFoundError();
  return { chief, run };
}

/**
 * One specialist with its own conversation. What it did with its tools is private to the person
 * whose run it is, as in chat history: anyone else reads only the card.
 */
export async function getSpecialist(
  prisma: PrismaClient,
  actor: Actor,
  runId: string,
  transcriptPageSize: number,
): Promise<SpecialistDetail> {
  const { chief, run } = await findSpecialistRun(prisma, actor, runId);
  const [row] = await toSpecialists(prisma, chief, [run]);
  if (!row) throw new SpecialistNotFoundError();
  const page =
    run.userId === actor.userId
      ? await loadMessagePage(prisma, run.threadId, undefined, transcriptPageSize, undefined, true)
      : null;
  return { ...row, transcript: page?.messages ?? null };
}
