import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PrismaClient } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeUpcoming = hasDb ? describe : describe.skip;

describeUpcoming("the Chief's task list", () => {
  let app: App;
  let prisma: PrismaClient;
  let stop: () => Promise<void>;
  const stamp = Date.now();
  const dataDir = mkdtempSync(path.join(tmpdir(), "rakazo-upcoming-"));

  beforeAll(async () => {
    const { createApp } = await import("@rakazo/api/app");
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
    });
    app = handles.app;
    prisma = asSystem(handles.prisma);
    stop = handles.stop;
  });
  afterAll(async () => {
    await stop?.();
  });

  it("lists a task only in Coming up, cancels it, and refuses one that is not the caller's", async () => {
    const cookie = await signup(app, `upcoming-${stamp}@rakazo.test`, "Upcoming");
    const botId = (await rpc<{ botId: string }>(app, cookie, "onboarding/firstBot", {})).botId;
    const thread = await prisma.thread.findUniqueOrThrow({ where: { botId } });
    const task = await prisma.routine.create({
      data: {
        spaceId: thread.spaceId,
        userId: thread.userId,
        botId,
        threadId: thread.id,
        name: "Prepare for the Fri 11:00 AM meeting",
        prompt: "Get the owner ready.",
        crons: ["@once"],
        active: true,
        nextRunAt: new Date(Date.now() + 3_600_000),
        taskKey: "prep:event-1",
      },
    });
    const recurring = await rpc<{ id: string }>(app, cookie, "routines/create", {
      botId,
      name: "Morning brief",
      prompt: "Send the morning brief",
      crons: ["0 8 * * *"],
      timezone: "UTC",
      active: true,
      notify: false,
    });

    // It shows in Coming up and nowhere in the routine list; the routine is the other way round.
    await expect(rpc(app, cookie, "upcoming/list", { botId })).resolves.toEqual([
      { id: task.id, name: task.name, runAt: task.nextRunAt?.toISOString() },
    ]);
    const listed = await rpc<Array<{ id: string }>>(app, cookie, "routines/list", { botId });
    expect(listed.map((routine) => routine.id)).toEqual([recurring.id]);
    // The routine editor cannot reach a task by its id.
    await expect(
      rpc(app, cookie, "routines/update", { routineId: task.id, prompt: "x" }),
    ).rejects.toThrow();
    await expect(rpc(app, cookie, "routines/remove", { routineId: task.id })).rejects.toThrow();
    // Cancelling Coming up never removes a routine.
    await expect(rpc(app, cookie, "upcoming/cancel", { botId, id: recurring.id })).rejects.toThrow(
      /NOT_FOUND|not found/i,
    );

    const other = await signup(app, `upcoming-other-${stamp}@rakazo.test`, "Someone else");
    await expect(rpc(app, other, "upcoming/cancel", { botId, id: task.id })).rejects.toThrow();
    expect(await prisma.routine.count({ where: { id: task.id } })).toBe(1);

    await expect(rpc(app, cookie, "upcoming/cancel", { botId, id: task.id })).resolves.toEqual({
      ok: true,
    });
    await expect(rpc(app, cookie, "upcoming/list", { botId })).resolves.toEqual([]);
    expect(await prisma.routine.count({ where: { id: recurring.id } })).toBe(1);
  });
});

async function signup(app: App, email: string, name: string) {
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ email, password: "test-password-123", name }),
  });
  expect(response.status).toBeLessThan(400);
  return sessionCookieHeader(response);
}

async function rpc<T>(app: App, cookie: string, proc: string, body: unknown = {}): Promise<T> {
  const res = await app.request(`/rpc/${proc}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ json: body }),
  });
  const text = await res.text();
  const parsed = JSON.parse(text) as { json?: T; error?: { message?: string } };
  if (res.status >= 400 || parsed.error) {
    throw new Error(`${proc} ${res.status}: ${parsed.error?.message ?? text}`);
  }
  return parsed.json as T;
}
