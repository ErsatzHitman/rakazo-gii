import { randomUUID } from "node:crypto";
import type { BackgroundJob, JobPublisher } from "@rakazo/adapter-kit";
import { routineJobKey } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import {
  appendEvent,
  asSystem,
  CHIEF_KIND,
  createDb,
  provisionMessagingIdentity,
  runAsSystem,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRunExecutor } from "../runs/executor/executor.js";
import { PREP_TOOL_SCOPE } from "./prep-delivery.js";
import { prepKey, prepState } from "./prep-source.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

const MINUTE = 60_000;
const source = { connectorId: "composio", app: "outlook", calendarId: "cal-a", eventId: "ev-1" };

describePostgres("waking a meeting preparation (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let owner: { userId: string; spaceId: string; botId: string; threadId: string };
  let startsAt: Date;
  const address = `prep-wake-${randomUUID()}@rakazo.test`;
  const queued: BackgroundJob[] = [];
  const cancelled: string[] = [];
  const jobs = {
    cancelIn: async (_tx: unknown, key: string) => {
      cancelled.push(key);
    },
    enqueueIn: async (_tx: unknown, job: BackgroundJob) => {
      queued.push(job);
    },
    enqueue: async (job: BackgroundJob) => {
      queued.push(job);
    },
    cancel: async () => undefined,
    close: async () => undefined,
  } as unknown as JobPublisher;
  const calendarProvider = {
    supportsCalendar: () => true,
    calendar: async () => ({
      status: "ok",
      data: {
        truncated: false,
        events: [
          {
            id: source.eventId,
            title: "Budget review",
            calendar: { source: "connected", accountId: "account", calendarId: source.calendarId },
            start: startsAt.toISOString(),
            end: new Date(startsAt.getTime() + 30 * MINUTE).toISOString(),
            allDay: false,
            response: "accepted",
            others: 1,
            details: { people: [{ email: "ana@example.test" }] },
          },
        ],
      },
    }),
  };
  const executor = () =>
    createRunExecutor({
      prisma: system,
      jobs,
      connectors: { managed: () => ({ calendarProvider }) },
      events: {
        append: (input: Parameters<typeof appendEvent>[1]) => appendEvent(system, input),
        notify: async () => undefined,
        publishSpaceChange: async () => undefined,
      },
    } as unknown as Parameters<typeof createRunExecutor>[0]);

  async function wake() {
    const row = await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        threadId: owner.threadId,
        name: "Prepare",
        prompt: "Prepare.",
        crons: ["@once"],
        active: true,
        nextRunAt: new Date(Date.now() - MINUTE),
        endsAt: startsAt,
        taskKey: prepKey(source, source.eventId),
        watchState: prepState(source),
      },
    });
    await executor().wakeRoutine(row.id, row.nextRunAt!.toISOString());
    return row;
  }

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    owner = (await runAsSystem("prep wake fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    ))!;
    await system.bot.update({ where: { id: owner.botId }, data: { kind: CHIEF_KIND } });
  });
  beforeEach(async () => {
    await system.routine.deleteMany({ where: { botId: owner.botId } });
    await system.connection.deleteMany({ where: { spaceId: owner.spaceId } });
    await system.connection.create({
      data: {
        spaceId: owner.spaceId,
        userId: owner.userId,
        connectorId: source.connectorId,
        provider: source.app,
        displayName: "Work",
        providerRef: "ref",
        status: "connected",
      },
    });
    startsAt = new Date(Date.now() + 15 * MINUTE);
    queued.length = 0;
  });
  afterAll(async () => {
    if (owner) {
      await system.routine.deleteMany({ where: { botId: owner.botId } });
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: owner.spaceId } });
      await system.user.deleteMany({ where: { id: owner.userId } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  it("starts a run limited to the preparation tools and queues the delivery check", async () => {
    await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        name: "Outlook monitor",
        prompt: "Watch.",
        crons: ["@once"],
        active: true,
        watch: {
          kind: "tool",
          tool: "list_calendar_events",
          args: { windowHours: 36, connectorId: source.connectorId, app: source.app },
          everyMinutes: 5,
        },
      },
    });
    const row = await wake();
    const run = await system.run.findFirstOrThrow({
      where: { routineId: row.id },
      include: { task: true },
    });
    expect(run.specialistToolScope).toEqual([...PREP_TOOL_SCOPE]);
    expect(run.specialistProfileId).toBeTruthy();
    expect(run.task.prompt).toContain("Budget review");
    expect(queued.map((job) => job.name)).toContain("routine.prep-check");
  });

  it("starts no run and removes the preparation when the owner's watch is gone", async () => {
    const row = await wake();
    expect(await system.routine.findUnique({ where: { id: row.id } })).toBeNull();
    expect(await system.run.count({ where: { routineId: row.id } })).toBe(0);
    expect(cancelled).toContain(routineJobKey(row.id));
    expect(queued.map((job) => job.name)).not.toContain("routine.prep-check");
  });
});
