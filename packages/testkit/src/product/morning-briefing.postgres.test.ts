import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { routineJobKey } from "@rakazo/adapter-kit";
import type { InMemoryJobQueue } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import type { MorningBriefing } from "@rakazo/contracts";
import { MORNING_BRIEFING } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chiefBot, legacyBot } from "../fixture-bots.js";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

type AppHandles = Awaited<ReturnType<typeof createApp>>;
type App = AppHandles["app"];
type Owner = { userId: string; spaceId: string };

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeBriefing = hasDb ? describe : describe.skip;

describeBriefing("the morning briefing switch", () => {
  let handles: AppHandles;
  let app: App;
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const dataDir = mkdtempSync(path.join(tmpdir(), "rakazo-briefing-"));

  beforeAll(async () => {
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
    });
    app = handles.app;
  });
  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function person(label: string) {
    const cookie = await signup(app, `briefing-${label}-${stamp}@rakazo.test`, label);
    const call = (procedure: string, input?: unknown) => rpc(app, cookie, procedure, input ?? {});
    const chief = await chiefBot(call);
    const me = await rpc<Owner>(app, cookie, "me");
    const rows = () =>
      asSystem(handles.prisma).routine.findMany({
        where: { userId: me.userId, botId: chief.id, builtin: MORNING_BRIEFING },
      });
    return {
      cookie,
      call,
      chief,
      me,
      rows,
      get: () => rpc<MorningBriefing>(app, cookie, "morningBriefing/get", { botId: chief.id }),
      set: (input: { enabled: boolean; time?: string; timeZone?: string }) =>
        rpc<MorningBriefing>(app, cookie, "morningBriefing/set", input),
    };
  }

  it("keeps one visible routine through repeated and concurrent switching, pausing it when off", async () => {
    const owner = await person("Switch");
    await expect(owner.get()).resolves.toEqual({
      available: true,
      enabled: false,
      time: null,
      routineId: null,
    });

    const [first, second] = await Promise.all([
      owner.set({ enabled: true, timeZone: "Europe/Berlin" }),
      owner.set({ enabled: true, timeZone: "Europe/Berlin" }),
    ]);
    const [row, ...others] = await owner.rows();
    expect(others).toEqual([]);
    expect(first).toEqual({ available: true, enabled: true, time: "7:30 AM", routineId: row?.id });
    expect(second).toEqual(first);
    expect(row).toMatchObject({
      name: "Morning briefing",
      crons: ["30 7 * * *"],
      timezone: "Europe/Berlin",
      active: true,
      inChat: false,
    });
    const queue = handles.jobs as unknown as InMemoryJobQueue;
    expect(queue.keyedJob(routineJobKey(row!.id))).toBeDefined();

    // It is a routine in the list and never a task under Coming up.
    const listed = await owner.call("routines/list", { botId: owner.chief.id });
    expect((listed as Array<{ id: string }>).map(({ id }) => id)).toEqual([row?.id]);
    await expect(owner.call("upcoming/list", { botId: owner.chief.id })).resolves.toEqual([]);

    // The owner's edit survives a toggle, because off pauses the row.
    await owner.call("routines/update", { routineId: row?.id, prompt: "Brief me, keep it short." });
    await expect(owner.set({ enabled: false })).resolves.toMatchObject({ enabled: false });
    expect(queue.keyedJob(routineJobKey(row!.id))).toBeUndefined();
    await expect(owner.rows()).resolves.toEqual([
      expect.objectContaining({ id: row?.id, active: false, nextRunAt: null }),
    ]);
    await expect(owner.set({ enabled: false })).resolves.toMatchObject({ enabled: false });

    await expect(owner.set({ enabled: true })).resolves.toMatchObject({
      enabled: true,
      routineId: row?.id,
    });
    const [resumed] = await owner.rows();
    expect(resumed).toMatchObject({ prompt: "Brief me, keep it short.", active: true });
    expect(resumed?.nextRunAt).toBeInstanceOf(Date);
  });

  it("resumes a row the failure pause turned off, and reads no time for a schedule set elsewhere", async () => {
    const owner = await person("Paused");
    await owner.set({ enabled: true, timeZone: "UTC" });
    const [row] = await owner.rows();
    await asSystem(handles.prisma).routine.update({
      where: { id: row!.id },
      data: { active: false, nextRunAt: null, accountFailures: 5, failurePausedAt: new Date() },
    });
    await expect(owner.get()).resolves.toMatchObject({ enabled: false, routineId: row?.id });

    await owner.set({ enabled: true });
    await expect(owner.rows()).resolves.toEqual([
      expect.objectContaining({ id: row?.id, active: true, accountFailures: 0 }),
    ]);

    for (const crons of [["0 8 * * 1-5"], ["45 7 * * *"], ["0 8 * * *", "0 12 * * *"]]) {
      await asSystem(handles.prisma).routine.update({ where: { id: row!.id }, data: { crons } });
      await expect(owner.get()).resolves.toMatchObject({ enabled: true, time: null });
    }
  });

  it("moves the clock, and refuses a time the app does not offer", async () => {
    const owner = await person("Clock");
    await owner.set({ enabled: true, time: "7:00 AM", timeZone: "UTC" });
    await expect(owner.get()).resolves.toMatchObject({ time: "7:00 AM" });
    const [before] = await owner.rows();

    await expect(owner.set({ enabled: true, time: "6:00 PM" })).resolves.toMatchObject({
      time: "6:00 PM",
    });
    const [after] = await owner.rows();
    expect(after?.crons).toEqual(["0 18 * * *"]);
    expect(after?.nextRunAt?.getTime()).not.toBe(before?.nextRunAt?.getTime());

    await expect(owner.set({ enabled: true, time: "7:45 AM" })).rejects.toThrow(
      "Choose one of the offered times.",
    );
    await expect(owner.rows()).resolves.toEqual([
      expect.objectContaining({ crons: ["0 18 * * *"] }),
    ]);
  });

  it("needs a time zone to create, takes the saved account zone first, and follows its change", async () => {
    const owner = await person("Zone");
    await expect(owner.set({ enabled: true })).rejects.toThrow(
      "Your time zone is needed to schedule the briefing.",
    );
    await expect(owner.rows()).resolves.toEqual([]);

    await owner.call("preferences/update", { timezone: "Asia/Tokyo" });
    await owner.set({ enabled: true, timeZone: "Europe/Berlin" });
    await expect(owner.rows()).resolves.toEqual([
      expect.objectContaining({ timezone: "Asia/Tokyo" }),
    ]);

    await owner.call("preferences/update", { timezone: "America/New_York" });
    await expect(owner.rows()).resolves.toEqual([
      expect.objectContaining({ timezone: "America/New_York", crons: ["30 7 * * *"] }),
    ]);
  });

  it("offers the switch only to the owner of the Space's assistant", async () => {
    const owner = await person("Owner");
    const other = await legacyBot(asSystem(handles.prisma), owner.call, { name: "Extra" });
    await expect(
      rpc<MorningBriefing>(app, owner.cookie, "morningBriefing/get", { botId: other.id }),
    ).resolves.toEqual({ available: false, enabled: false, time: null, routineId: null });

    const member = await person("Member");
    const space = await asSystem(handles.prisma).space.findUniqueOrThrow({
      where: { id: owner.me.spaceId },
      select: { organizationId: true },
    });
    // A trigger gives an organization member a place in its default Space.
    await asSystem(handles.prisma).member.create({
      data: {
        id: `briefing-member-${stamp}`,
        organizationId: space.organizationId,
        userId: member.me.userId,
        role: "member",
        createdAt: new Date(),
      },
    });
    await expect(
      rpc<MorningBriefing>(
        app,
        member.cookie,
        "morningBriefing/get",
        { botId: owner.chief.id },
        owner.me.spaceId,
      ),
    ).resolves.toMatchObject({ available: false, enabled: false });
    await expect(
      rpc(
        app,
        member.cookie,
        "morningBriefing/set",
        { enabled: true, timeZone: "UTC" },
        owner.me.spaceId,
      ),
    ).rejects.toThrow("Only the owner of this assistant");
    expect(await owner.rows()).toEqual([]);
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

async function rpc<T>(
  app: App,
  cookie: string,
  procedure: string,
  body: unknown = {},
  spaceId?: string,
): Promise<T> {
  const response = await app.request(`/rpc/${procedure}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie,
      ...(spaceId ? { "x-rakazo-space-id": spaceId } : {}),
      origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({ json: body }),
  });
  const text = await response.text();
  const parsed = JSON.parse(text) as { json?: T; error?: { message?: string } };
  if (response.status >= 400 || parsed.error) {
    throw new Error(`${procedure} ${response.status}: ${parsed.error?.message ?? text}`);
  }
  return parsed.json as T;
}
