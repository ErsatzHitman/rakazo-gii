import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ComposioConnector,
  createJobReconciler,
  createRunTrustLoaders,
  createScheduleFromTool,
  DesktopSandboxProvider,
  DestinationEmulator,
  FakeComposioClient,
  FakeSandboxProvider,
  handoffToGroupBot,
  listPiCatalog,
  loadRunOrigin,
  MAX_PARALLEL_SUBAGENTS,
  returnHelperOutcome,
  startBackgroundHelper,
  toComputerRef,
} from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import type { ThreadSnapshot } from "@rakazo/contracts";
import {
  ACTIVE_RUN_STATUSES,
  answerableAskMessageIds,
  ONCE_ROUTINE_CRON,
  settleRunSubagents,
  stuckWorkStatusMessages,
} from "@rakazo/core";
import { openScreenCapability } from "@rakazo/core/node/screen-capability";
import { resolveScreenProxySecret } from "@rakazo/core/node/secrets-guard";
import { deferred } from "@rakazo/core/test-async";
import {
  appendEvent,
  createSpecialistProfile,
  createThreadEvents,
  createThreadMessage,
  runAsSystem,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { BotIntroHarness } from "../discard-bot-intro.js";
import { discardBotIntroFromCreate } from "../discard-bot-intro.js";
import { chiefBot, legacyBot, legacyGroup } from "../fixture-bots.js";
import { sessionCookieHeader } from "../index.js";
import { createModelConnectionFixtureFetch } from "../model-connection-fixture.js";
import { asSystem } from "../system-db.js";

type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };
process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeJourneys = hasDb ? describe : describe.skip;
let botIntroHarness: BotIntroHarness | undefined;

describeJourneys("required product journeys", () => {
  let app: App;
  let stop: () => Promise<void>;
  let prisma: Awaited<ReturnType<typeof createApp>>["prisma"];
  let appPrisma: Awaited<ReturnType<typeof createApp>>["prisma"];
  const connector = new DestinationEmulator();
  let executor: Awaited<ReturnType<typeof createApp>>["executor"];
  let jobs: Awaited<ReturnType<typeof createApp>>["jobs"];
  let sandbox: Awaited<ReturnType<typeof createApp>>["sandbox"];
  const stamp = Date.now();
  const dataDir = mkdtempSync(path.join(tmpdir(), "rakazo-journey-"));

  /** Runs every action without a card, for journeys about something other than approvals. */
  async function runWithoutAsking(cookie: string) {
    await rpc(app, cookie, "autoReview/set", { mode: "never" });
  }

  async function sendAndWait(app: App, cookie: string, botId: string, text: string) {
    const { runId } = await rpc<{ runId: string }>(app, cookie, "threads/send", { botId, text });
    let terminal = null as { status: string; error: string | null } | null;
    await waitForDatabase(async () => {
      terminal = await prisma.run.findUnique({
        where: { id: runId },
        select: { status: true, error: true },
      });
      return Boolean(terminal && ["completed", "failed", "cancelled"].includes(terminal.status));
    });
    if (!terminal) throw new Error(`run ${runId} was not found after completion`);
    if (terminal.status !== "completed") {
      throw new Error(
        `run ${runId} ended ${terminal.status}: ${terminal.error ?? "unknown error"}`,
      );
    }
    return {
      ...(await rpc<Snap>(app, cookie, "threads/get", { botId })),
      run: { id: runId, status: terminal.status },
    };
  }

  /** A run lets go of its computer a moment after its row turns terminal. */
  async function waitForComputerRelease(botId: string) {
    await waitForDatabase(
      async () =>
        (await prisma.computerExecutionLease.count({
          where: { botId, expiresAt: { gt: new Date() } },
        })) === 0,
    );
  }

  async function sendGroupAndWait(
    app: App,
    cookie: string,
    groupId: string,
    text: string,
    waitForBotId?: string,
  ) {
    const { runIds, runId } = await rpc<{ runId: string; runIds?: string[] }>(
      app,
      cookie,
      "threads/send",
      {
        groupId,
        text,
      },
    );
    let targets = runIds ?? [runId];
    if (waitForBotId) {
      const runs = await prisma.run.findMany({
        where: { id: { in: targets }, botId: waitForBotId },
        select: { id: true },
      });
      targets = runs.map((run) => run.id);
      if (targets.length === 0) {
        throw new Error(`no run scheduled for bot ${waitForBotId}`);
      }
    }
    for (const runId of targets) {
      let terminal = null as { status: string; error: string | null } | null;
      await waitForDatabase(async () => {
        terminal = await prisma.run.findUnique({
          where: { id: runId },
          select: { status: true, error: true },
        });
        return Boolean(terminal && ["completed", "failed", "cancelled"].includes(terminal.status));
      });
      if (!terminal) throw new Error(`run ${runId} was not found after completion`);
      if (terminal.status !== "completed") {
        throw new Error(
          `run ${runId} ended ${terminal.status}: ${terminal.error ?? "unknown error"}`,
        );
      }
    }
    return rpc<Snap>(app, cookie, "threads/get", { groupId });
  }

  beforeAll(async () => {
    const { createApp } = await import("@rakazo/api/app");
    const handles = await createApp({
      modelConnectionFetch: createModelConnectionFixtureFetch(listPiCatalog()),
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      composio: new ComposioConnector({ client: new FakeComposioClient() }),
      connectors: [connector],
    });
    app = handles.app;
    stop = handles.stop;
    prisma = asSystem(handles.prisma);
    appPrisma = handles.prisma;
    executor = handles.executor;
    jobs = handles.jobs;
    sandbox = handles.sandbox;
    botIntroHarness = handles;
  });

  afterAll(async () => {
    await stop?.();
  });

  it("computer updates preserve the workspace and reserve the shared computer until completion", async () => {
    const cookie = await signup(app, `maintenance-${stamp}@rakazo.test`, "Maintenance");
    const outsider = await signup(app, `maintenance-other-${stamp}@rakazo.test`, "Other workspace");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Writer",
        description: "Writes files",
        instructions: "Write files.",
      },
    );
    await waitForDatabase(
      async () =>
        (await prisma.run.count({
          where: { botId: bot.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
        })) === 0,
    );
    // A bot without a computer simply has no earlier versions.
    const { computerId } = await prisma.bot.findUniqueOrThrow({ where: { id: bot.id } });
    await prisma.bot.update({ where: { id: bot.id }, data: { computerId: null } });
    expect(await rpc(app, cookie, "computer/homeVersions", { botId: bot.id })).toEqual([]);
    await prisma.bot.update({ where: { id: bot.id }, data: { computerId } });
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    const original = await prisma.bot.findUniqueOrThrow({
      where: { id: bot.id },
      include: { computer: true },
    });
    const ctx = {
      operationId: "fixture",
      traceId: "fixture",
      spaceId: original.spaceId,
      userId: original.userId,
      botId: bot.id,
      signal: new AbortController().signal,
    };
    await sandbox.writeFile(
      toComputerRef(original.computer!),
      { path: "notes.txt", content: new TextEncoder().encode("durable work") },
      ctx,
    );
    const gate = deferred();
    const destroyed = vi.spyOn(sandbox, "destroy");
    const exportWorkspace = sandbox.exportWorkspace.bind(sandbox);
    const spy = vi
      .spyOn(sandbox, "exportWorkspace")
      .mockImplementation(async function* (ref, context) {
        await gate.promise;
        yield* exportWorkspace(ref, context);
      });
    try {
      const update = await rpc<{ id: string }>(app, cookie, "computer/update", { botId: bot.id });
      await waitForDatabase(
        async () =>
          (await prisma.computerUpdate.findUniqueOrThrow({ where: { id: update.id } })).stage ===
          "saving",
      );
      expect(await rpc(app, outsider, "computer/updates")).toEqual([]);
      const duplicate = await app.request("/rpc/computer/update", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ json: { botId: bot.id } }),
      });
      expect(duplicate.status).toBe(409);
      const stopped = await app.request("/rpc/computer/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ json: { botId: bot.id } }),
      });
      expect(stopped.status).toBe(409);
      const switched = await app.request("/rpc/bots/setComputer", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ json: { botId: bot.id, mode: "dedicated" } }),
      });
      expect(switched.status).toBe(409);
      gate.resolve();
      await waitForDatabase(
        async () =>
          (await prisma.computerUpdate.findUniqueOrThrow({ where: { id: update.id } })).status ===
          "completed",
      );
      const replacement = await prisma.computer.findUniqueOrThrow({
        where: { id: original.computerId! },
      });
      expect(replacement.maintenanceId).toBeNull();
      expect(destroyed).toHaveBeenCalledWith(
        expect.objectContaining({ providerRef: original.computer!.providerRef }),
        expect.anything(),
      );
      expect(
        new TextDecoder().decode(
          await sandbox.readFile(toComputerRef(replacement), "notes.txt", ctx),
        ),
      ).toBe("durable work");
    } finally {
      gate.resolve();
      spy.mockRestore();
      destroyed.mockRestore();
    }
  });

  it("switching computers answers not found when the bot is removed mid-switch", async () => {
    const cookie = await signup(app, `switch-removed-${stamp}@rakazo.test`, "Switch removed");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Mover",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      },
    );
    await waitForDatabase(
      async () =>
        (await prisma.run.count({
          where: { botId: bot.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
        })) === 0,
    );
    await rpc(app, cookie, "bots/setComputer", { botId: bot.id, mode: "dedicated" });
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    const gate = deferred();
    const stopStarted = deferred();
    const stop = sandbox.stop.bind(sandbox);
    const spy = vi.spyOn(sandbox, "stop").mockImplementationOnce(async (...args) => {
      stopStarted.resolve();
      await gate.promise;
      return stop(...args);
    });
    try {
      const switched = app.request("/rpc/bots/setComputer", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ json: { botId: bot.id, mode: "team" } }),
      });
      await stopStarted.promise;
      await rpc(app, cookie, "bots/remove", { botId: bot.id });
      gate.resolve();
      expect((await switched).status).toBe(404);
    } finally {
      gate.resolve();
      spy.mockRestore();
    }
  });

  it("updating a computer the user has taken over hands control back first", async () => {
    const cookie = await signup(app, `maintenance-control-${stamp}@rakazo.test`, "Maintenance");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Shell user",
        description: "Uses the shell",
        instructions: "Help.",
      },
    );
    await waitForDatabase(
      async () =>
        (await prisma.run.count({
          where: { botId: bot.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
        })) === 0,
    );
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    // Opening the Shell tab holds a user takeover with no run waiting on it.
    await rpc(app, cookie, "computer/takeover", { botId: bot.id });
    const update = await rpc<{ id: string }>(app, cookie, "computer/update", { botId: bot.id });
    await waitForDatabase(
      async () =>
        (await prisma.computerUpdate.findUniqueOrThrow({ where: { id: update.id } })).status ===
        "completed",
    );
    const computer = await prisma.computer.findFirstOrThrow({
      where: { bots: { some: { id: bot.id } } },
    });
    expect(computer.controlHolder).not.toBe("user");
    expect(computer.controlLeaseId).toBeNull();
  });

  it("recovering a computer the user has taken over hands control back first", async () => {
    const cookie = await signup(app, `maintenance-recover-${stamp}@rakazo.test`, "Maintenance");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Shell user",
        description: "Uses the shell",
        instructions: "Help.",
      },
    );
    await waitForDatabase(
      async () =>
        (await prisma.run.count({
          where: { botId: bot.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
        })) === 0,
    );
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    await rpc(app, cookie, "computer/takeover", { botId: bot.id });
    const update = await rpc<{ id: string }>(app, cookie, "computer/recover", { botId: bot.id });
    await waitForDatabase(
      async () =>
        (await prisma.computerUpdate.findUniqueOrThrow({ where: { id: update.id } })).status ===
        "completed",
    );
    const computer = await prisma.computer.findFirstOrThrow({
      where: { bots: { some: { id: bot.id } } },
    });
    expect(computer.controlHolder).not.toBe("user");
    expect(computer.controlLeaseId).toBeNull();
  });

  it("resetting a computer the user has taken over hands control back first", async () => {
    const cookie = await signup(app, `maintenance-reset-${stamp}@rakazo.test`, "Maintenance");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Shell user",
        description: "Uses the shell",
        instructions: "Help.",
      },
    );
    await waitForDatabase(
      async () =>
        (await prisma.run.count({
          where: { botId: bot.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
        })) === 0,
    );
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    await rpc(app, cookie, "computer/takeover", { botId: bot.id });
    await rpc(app, cookie, "computer/reset", { botId: bot.id });
    const computer = await prisma.computer.findFirstOrThrow({
      where: { bots: { some: { id: bot.id } } },
    });
    expect(computer.controlHolder).not.toBe("user");
    expect(computer.controlLeaseId).toBeNull();
  });

  it("maintenance leaves a run waiting on control", async () => {
    const cookie = await signup(app, `maintenance-waiting-${stamp}@rakazo.test`, "Maintenance");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, cookie, "threads/send", {
      botId: bot.id,
      text: "install the gsc cli and sign in",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_takeover",
    );
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    await rpc(app, cookie, "computer/takeover", { botId: bot.id });
    const runId = waiting.run?.id;
    if (!runId) throw new Error("waiting run missing");
    await waitForDatabase(async () => {
      const computer = await prisma.computer.findFirstOrThrow({
        where: { bots: { some: { id: bot.id } } },
      });
      return computer.controlHolder === "user" && computer.controlBotId === bot.id;
    });

    for (const proc of ["computer/update", "computer/recover", "computer/reset"] as const) {
      const response = await raw(app, cookie, proc, { botId: bot.id });
      expect(response.status).toBe(409);
    }

    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe("waiting_takeover");
    const computer = await prisma.computer.findFirstOrThrow({
      where: { bots: { some: { id: bot.id } } },
    });
    expect(computer.controlHolder).toBe("user");
    expect(computer.controlLeaseId).not.toBeNull();
    expect(
      await prisma.computerUpdate.count({
        where: { botId: bot.id, status: { in: ["queued", "running", "completed"] } },
      }),
    ).toBe(0);
  });

  it("1+2: users are isolated and workspace bots share the Team Computer", async () => {
    const ada = await signup(app, `ada-j-${stamp}@rakazo.test`, "Ada Journey");
    const bob = await signup(app, `bob-j-${stamp}@rakazo.test`, "Bob Journey");

    const adaMe = await rpc<Me>(app, ada, "me");
    const bobMe = await rpc<Me>(app, bob, "me");
    expect(adaMe.spaceId).not.toBe(bobMe.spaceId);

    const chief = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Chief",
        description: "Keeps work moving",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const coder = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Coder",
        description: "Writes code",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const bobBot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, bob, procedure, input),
      {
        name: "Chief",
        description: "Bob's bot",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const [chiefRecord, coderRecord, bobRecord] = await Promise.all(
      [chief.id, coder.id, bobBot.id].map((id) =>
        prisma.bot.findUniqueOrThrow({ where: { id }, include: { computer: true } }),
      ),
    );
    expect(chief.computerMode).toBe("team");
    expect(coder.computerMode).toBe("team");
    expect(chiefRecord!.computerId).toBe(coderRecord!.computerId);
    expect(chiefRecord!.computerId).not.toBe(bobRecord!.computerId);

    const forbidden = await raw(app, bob, "bots/get", { botId: chief.id });
    expect(forbidden.status).toBeGreaterThanOrEqual(400);

    const pinned = await rpc<Bot>(app, ada, "bots/update", { botId: coder.id, pinned: true });
    expect(pinned.pinned).toBe(true);
    await sendAndWait(
      app,
      ada,
      chief.id,
      "write a file in your home called notes/result.txt that says isolation-ok",
    );
    expect((await rpc<Bot>(app, ada, "bots/get", { botId: chief.id })).unread).toBe(true);
    await rpc(app, ada, "threads/markRead", { botId: chief.id });
    expect((await rpc<Bot>(app, ada, "bots/get", { botId: chief.id })).unread).toBe(false);
    await rpc(app, ada, "threads/markUnread", { botId: chief.id });
    expect((await rpc<Bot>(app, ada, "bots/get", { botId: chief.id })).unread).toBe(true);
    await sendAndWait(app, ada, coder.id, "remember that coder prefers rust");

    const chiefFile = await rpc<{ path: string; content: string }>(app, ada, "computer/readFile", {
      botId: chief.id,
      path: "notes/result.txt",
    });
    expect(chiefFile.content).toContain("isolation-ok");
    const computer = await rpc<{ state: string }>(app, ada, "computer/status", { botId: chief.id });
    expect(computer.state).toBe("running");
    // Stop is refused while another bot's run still holds the shared computer.
    await waitForComputerRelease(coder.id);
    await rpc(app, ada, "computer/stop", { botId: chief.id });
    const persisted = await rpc<{ content: string }>(app, ada, "computer/readFile", {
      botId: chief.id,
      path: "notes/result.txt",
    });
    expect(persisted.content).toContain("isolation-ok");
    const coderMem = await rpc<Array<{ content: string }>>(app, ada, "memory/list", {
      botId: coder.id,
    });
    expect(coderMem.some((m) => m.content.toLowerCase().includes("rust"))).toBe(true);
    const dedicated = await rpc<Bot>(app, ada, "bots/setComputer", {
      botId: coder.id,
      mode: "dedicated",
    });
    expect(dedicated.computerMode).toBe("dedicated");
    const dedicatedRecord = await prisma.bot.findUniqueOrThrow({
      where: { id: coder.id },
      include: { computer: true },
    });
    expect(dedicatedRecord.computerId).not.toBe(chiefRecord!.computerId);
    await rpc<Bot>(app, ada, "bots/setComputer", { botId: coder.id, mode: "team" });
    const backOnTeam = await prisma.bot.findUniqueOrThrow({ where: { id: coder.id } });
    expect(backOnTeam.computerId).toBe(chiefRecord!.computerId);
    await rpc<Bot>(app, ada, "bots/setComputer", { botId: coder.id, mode: "dedicated" });
    const reusedDedicated = await prisma.bot.findUniqueOrThrow({ where: { id: coder.id } });
    expect(reusedDedicated.computerId).toBe(dedicatedRecord.computerId);
    expect(bobBot.id).not.toBe(chief.id);
  });

  it("guards memory edits by revision while preserving legacy clients", async () => {
    const cookie = await signup(app, `memory-revision-${stamp}@rakazo.test`, "Memory revisions");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Keeper",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const [doc] = await rpc<Array<{ id: string; revision: number }>>(app, cookie, "memory/list", {
      botId: bot.id,
    });
    if (!doc) throw new Error("Missing seeded memory");
    await rpc(app, cookie, "memory/update", { documentId: doc.id, content: "A\nB" });
    const revisionCount = await prisma.memoryRevision.count({ where: { documentId: doc.id } });
    const stale = await raw(app, cookie, "memory/update", {
      documentId: doc.id,
      content: "A'",
      expectedRevision: doc.revision,
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ json: { code: "CONFLICT" } });
    expect(await prisma.memoryRevision.count({ where: { documentId: doc.id } })).toBe(
      revisionCount,
    );
    expect(await prisma.memoryDocument.findUniqueOrThrow({ where: { id: doc.id } })).toMatchObject({
      content: "A\nB",
      revision: doc.revision + 1,
    });
    expect(
      await rpc(app, cookie, "memory/update", {
        documentId: doc.id,
        content: "current",
        expectedRevision: doc.revision + 1,
      }),
    ).toMatchObject({ content: "current", revision: doc.revision + 2 });
    expect(
      await rpc(app, cookie, "memory/update", { documentId: doc.id, content: "legacy" }),
    ).toMatchObject({ content: "legacy", revision: doc.revision + 3 });
  });

  it("keeps saved memory from triggering scripted run commands", async () => {
    const cookie = await signup(app, `memory-scripted-${stamp}@rakazo.test`, "Memory fixture");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Keeper",
        description: "",
        instructions: "",
      },
    );
    const [doc] = await rpc<Array<{ id: string }>>(app, cookie, "memory/list", {
      botId: bot.id,
    });
    await rpc(app, cookie, "memory/update", {
      documentId: doc!.id,
      content: "The phrase for the failure drill is “fail this run”.",
    });
    await sendAndWait(app, cookie, bot.id, "Are you ready?");
  });

  it("2b: two Team bots send at once on distinct screens", async () => {
    const cookie = await signup(app, `parallel-j-${stamp}@rakazo.test`, "Parallel");
    const writer = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Writer",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const researcher = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Researcher",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const [writerSnap, researcherSnap] = await Promise.all([
      sendAndWait(app, cookie, writer.id, "observe your screen and type writer-desk"),
      sendAndWait(app, cookie, researcher.id, "observe your screen and type researcher-desk"),
    ]);
    expect(writerSnap.run?.status).toBe("completed");
    expect(researcherSnap.run?.status).toBe("completed");
    expect(
      (
        await rpc<{ busyBotName: string | null }>(app, cookie, "computer/status", {
          botId: writer.id,
        })
      ).busyBotName,
    ).toBeNull();
    expect(
      (
        await rpc<{ busyBotName: string | null }>(app, cookie, "computer/status", {
          botId: researcher.id,
        })
      ).busyBotName,
    ).toBeNull();
    const writerScreen = await rpc<{ url: string | null }>(app, cookie, "computer/screenUrl", {
      botId: writer.id,
    });
    const researcherScreen = await rpc<{ url: string | null }>(app, cookie, "computer/screenUrl", {
      botId: researcher.id,
    });
    const screenOf = (url: string | null) => {
      const sealed = new URL(url ?? "");
      const target = openScreenCapability(
        `${sealed.pathname}${sealed.search}`,
        resolveScreenProxySecret(),
      )?.target;
      return new URL(target?.path ?? "/", "http://screen.invalid").searchParams.get("screen");
    };
    expect(screenOf(writerScreen.url)).toBe(writer.id);
    expect(screenOf(researcherScreen.url)).toBe(researcher.id);
  });

  it("3: disconnect and reconnect from a cursor reconstructs the thread", async () => {
    const cookie = await signup(app, `cursor-j-${stamp}@rakazo.test`, "Cursor");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await sendAndWait(
      app,
      cookie,
      bot.id,
      "write a file in your home called notes/result.txt that says reconnect-ok",
    );
    const snap = await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id });
    expect(snap.messages.map((m) => m.seq)).toEqual(
      [...snap.messages].map((m) => m.seq).sort((a, b) => a - b),
    );
    expect(snap.messages.some((m) => JSON.stringify(m.blocks).includes("reconnect-ok"))).toBe(true);
    const again = await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id });
    expect(again.messages.length).toBe(snap.messages.length);
  });

  it("4: takeover login then resume without exposing credentials", async () => {
    const cookie = await signup(app, `takeover-j-${stamp}@rakazo.test`, "Takeover");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, cookie, "threads/send", {
      botId: bot.id,
      text: "install the gsc cli and sign in",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_takeover",
    );
    expect(JSON.stringify(waiting.messages)).not.toMatch(/password|secret|token/i);
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    await rpc(app, cookie, "computer/takeover", { botId: bot.id });
    await rpc(app, cookie, "computer/release", { botId: bot.id, reason: "done" });
    const done = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    expect(JSON.stringify(done.messages).toLowerCase()).toMatch(/signed in|session/);
    expect(done.run?.status ?? "completed").not.toBe("waiting_takeover");

    const releaseEvents = await prisma.event.count({
      where: { botId: bot.id, type: "computer.takeover.released" },
    });
    await rpc(app, cookie, "computer/release", { botId: bot.id });
    expect(
      await prisma.event.count({
        where: { botId: bot.id, type: "computer.takeover.released" },
      }),
    ).toBe(releaseEvents);
  });

  it("4d: skipping takeover resumes without treating login as done", async () => {
    const cookie = await signup(app, `takeover-skip-j-${stamp}@rakazo.test`, "Skip Takeover");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, cookie, "threads/send", {
      botId: bot.id,
      text: "install the gsc cli and sign in",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_takeover",
    );
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    await rpc(app, cookie, "computer/takeover", { botId: bot.id });
    await rpc(app, cookie, "computer/release", { botId: bot.id, reason: "skipped" });
    const done = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    expect(JSON.stringify(done.messages).toLowerCase()).toMatch(/skipped/);
    expect(JSON.stringify(done.messages).toLowerCase()).not.toMatch(/signed in/);
    expect(done.run?.status ?? "completed").not.toBe("waiting_takeover");
    const released = await prisma.event.findFirst({
      where: { botId: bot.id, type: "computer.takeover.released" },
      orderBy: { createdAt: "desc" },
    });
    expect(released).toMatchObject({
      runId: waiting.run?.id,
      payload: { reason: "skipped" },
    });
  });

  it("4e: deleting a group with a run waiting on takeover frees its bot's computer", async () => {
    const cookie = await signup(app, `takeover-group-delete-${stamp}@rakazo.test`, "Group Delete");
    const createBot = (name: string) =>
      legacyBot(botIntroHarness!.prisma, (procedure, input) => rpc(app, cookie, procedure, input), {
        name,
        description: "",
        instructions: "",
        notifyOnFinish: true,
      });
    const chief = await createBot("Chief");
    const mate = await createBot("Mate");
    const group = await legacyGroup(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Launch room",
        botIds: [chief.id, mate.id],
      },
    );
    await rpc(app, cookie, "threads/send", {
      groupId: group.id,
      text: "@Chief install the gsc cli and sign in",
    });
    let waitingRunId: string | undefined;
    await waitForDatabase(async () => {
      const run = await prisma.run.findFirst({
        where: { threadId: group.threadId, botId: chief.id, status: "waiting_takeover" },
        select: { id: true },
      });
      waitingRunId = run?.id;
      return Boolean(run);
    });
    // The takeover holds Chief's computer for a day.
    const held = await prisma.computerExecutionLease.findFirstOrThrow({
      where: { botId: chief.id, runId: waitingRunId },
    });
    expect(held.expiresAt.getTime()).toBeGreaterThan(Date.now() + 60 * 60_000);

    await rpc(app, cookie, "groups/remove", { groupId: group.id });

    expect(await prisma.run.findUnique({ where: { id: waitingRunId } })).toBeNull();
    // Chief's next run, in its own chat, takes the computer instead of waiting a day for it.
    const direct = await sendAndWait(app, cookie, chief.id, "hello again");
    expect(direct.run.status).toBe("completed");
    expect(
      await prisma.computerExecutionLease.findUniqueOrThrow({ where: { id: held.id } }),
    ).toMatchObject({ runId: direct.run.id, fence: held.fence + 1 });
  });

  it("4b: control lapses when the page stops checking in, and the bot keeps waiting", async () => {
    const cookie = await signup(app, `takeover-expiry-j-${stamp}@rakazo.test`, "Expiry");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, cookie, "threads/send", {
      botId: bot.id,
      text: "install the gsc cli and sign in",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_takeover",
    );
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    const lease = await rpc<{ leaseId: string; expiresAt: string }>(
      app,
      cookie,
      "computer/takeover",
      { botId: bot.id },
    );
    expect(new Date(lease.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(90_000);
    expect(
      (await rpc<{ url: string | null }>(app, cookie, "computer/screenUrl", { botId: bot.id })).url,
    ).toContain("view_only=false");
    await rpc(app, cookie, "computer/input", {
      botId: bot.id,
      kind: "key",
      payload: { key: "a" },
    });

    // The page went quiet for a minute.
    await prisma.computer.updateMany({
      where: { controlLeaseId: lease.leaseId },
      data: { controlLeaseExpiresAt: new Date(Date.now() - 1_000) },
    });
    expect(
      (await rpc<{ controlHolder: string }>(app, cookie, "computer/status", { botId: bot.id }))
        .controlHolder,
    ).toBe("none");
    await waitForDatabase(async () => {
      const storedBot = await prisma.bot.findUniqueOrThrow({
        where: { id: bot.id },
        include: { computer: true },
      });
      return storedBot.computer?.controlLeaseId === null;
    });
    expect(
      (await rpc<{ url: string | null }>(app, cookie, "computer/screenUrl", { botId: bot.id })).url,
    ).toContain("view_only=true");
    expect(
      (
        await raw(app, cookie, "computer/input", {
          botId: bot.id,
          kind: "key",
          payload: { key: "b" },
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      await prisma.event.findFirst({
        where: { botId: bot.id, type: "computer.takeover.released" },
        orderBy: { createdAt: "desc" },
      }),
    ).toMatchObject({ payload: { reason: "expired" } });
    // Only Done or Skip answers the bot.
    expect((await prisma.run.findUniqueOrThrow({ where: { id: waiting.run!.id } })).status).toBe(
      "waiting_takeover",
    );
    await rpc(app, cookie, "computer/release", { botId: bot.id, reason: "skipped" });
    await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
  });

  it("4c: a takeover authorizes input only on the controlled bot screen", async () => {
    const cookie = await signup(app, `takeover-scope-j-${stamp}@rakazo.test`, "Takeover Scope");
    const writer = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Writer",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const researcher = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Researcher",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );

    await rpc(app, cookie, "computer/boot", { botId: writer.id });
    await rpc(app, cookie, "computer/takeover", { botId: writer.id });
    expect(
      (
        await raw(app, cookie, "computer/input", {
          botId: researcher.id,
          kind: "key",
          payload: { key: "A" },
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    await rpc(app, cookie, "computer/release", { botId: writer.id });
  });

  it("4d: a stale Team release cannot clear a newer bot takeover", async () => {
    const cookie = await signup(
      app,
      `takeover-release-fence-j-${stamp}@rakazo.test`,
      "Release Fence",
    );
    const writer = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Writer",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const researcher = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Researcher",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );

    await rpc(app, cookie, "computer/boot", { botId: writer.id });
    await rpc(app, cookie, "threads/send", {
      botId: researcher.id,
      text: "install the gsc cli and sign in",
    });
    await waitFor(app, cookie, researcher.id, (snap) => snap.run?.status === "waiting_takeover");

    const writerLease = await rpc<{ leaseId: string; expiresAt: string }>(
      app,
      cookie,
      "computer/takeover",
      { botId: writer.id },
    );
    const releaseEventsBefore = await prisma.event.count({
      where: { botId: researcher.id, type: "computer.takeover.released" },
    });

    const originalSetScreenControl = sandbox.setScreenControl;
    const releaseRevocationReached = deferred();
    const releaseRevocationAllowed = deferred();
    const revokedLeases: string[] = [];
    sandbox.setScreenControl = async (_computer, interactive, context, controlToken) => {
      expect(interactive).toBe(false);
      revokedLeases.push(controlToken ?? "");
      if (revokedLeases.length !== 1) return;
      expect(context.botId).toBe(writer.id);
      expect(controlToken).toBe(writerLease.leaseId);
      releaseRevocationReached.resolve();
      await releaseRevocationAllowed.promise;
    };

    let staleRelease: Promise<{ ok: true }> | undefined;
    let researcherLease!: { leaseId: string; expiresAt: string };
    try {
      // Pause Release after it captures Writer's lease but before database finalization. The
      // replacement takeover then commits first, so the resumed Release must lose its lease CAS.
      staleRelease = rpc<{ ok: true }>(app, cookie, "computer/release", { botId: writer.id });
      await releaseRevocationReached.promise;
      researcherLease = await rpc<{ leaseId: string; expiresAt: string }>(
        app,
        cookie,
        "computer/takeover",
        { botId: researcher.id },
      );
      releaseRevocationAllowed.resolve();
      await staleRelease;
    } finally {
      releaseRevocationAllowed.resolve();
      await staleRelease?.catch(() => undefined);
      sandbox.setScreenControl = originalSetScreenControl;
    }

    expect(researcherLease.leaseId).not.toBe(writerLease.leaseId);
    expect(revokedLeases).toEqual([writerLease.leaseId, writerLease.leaseId]);

    const writerRecord = await prisma.bot.findUniqueOrThrow({
      where: { id: writer.id },
      include: { computer: true },
    });
    const researcherRecord = await prisma.bot.findUniqueOrThrow({
      where: { id: researcher.id },
      include: { computer: true },
    });
    const computerId = writerRecord.computer!.id;
    expect(researcherRecord.computer!.id).toBe(computerId);
    const afterStaleRelease = await prisma.computer.findUniqueOrThrow({
      where: { id: computerId },
    });
    expect(afterStaleRelease.controlHolder).toBe("user");
    expect(afterStaleRelease.controlBotId).toBe(researcher.id);
    expect(afterStaleRelease.controlLeaseId).toBe(researcherLease.leaseId);
    expect(afterStaleRelease.controlLeaseExpiresAt?.toISOString()).toBe(researcherLease.expiresAt);
    expect(
      await prisma.event.count({
        where: { botId: researcher.id, type: "computer.takeover.released" },
      }),
    ).toBe(releaseEventsBefore);
    expect(
      (
        await prisma.run.findFirstOrThrow({
          where: { botId: researcher.id, status: "waiting_takeover" },
        })
      ).status,
    ).toBe("waiting_takeover");

    await rpc(app, cookie, "computer/release", { botId: researcher.id });
    const afterOwnerRelease = await prisma.computer.findUniqueOrThrow({
      where: { id: computerId },
    });
    expect(afterOwnerRelease).toMatchObject({
      controlHolder: "none",
      controlBotId: null,
      controlLeaseId: null,
      controlLeaseExpiresAt: null,
    });
    const releaseEvent = await prisma.event.findFirstOrThrow({
      where: { botId: researcher.id, type: "computer.takeover.released" },
      orderBy: { seq: "desc" },
    });
    expect(releaseEvent.payload).toMatchObject({
      holder: "none",
      leaseId: researcherLease.leaseId,
      reason: "released",
    });
    // Handing back ends control only; the bot waits until its request is answered.
    expect(
      (
        await prisma.run.findFirstOrThrow({
          where: { botId: researcher.id },
          orderBy: { createdAt: "desc" },
        })
      ).status,
    ).toBe("waiting_takeover");

    await rpc(app, cookie, "computer/release", { botId: researcher.id, reason: "done" });
    await waitFor(
      app,
      cookie,
      researcher.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    expect(
      await prisma.event.count({
        where: { botId: researcher.id, type: "computer.takeover.released" },
      }),
    ).toBe(releaseEventsBefore + 2);
  });

  it("4e: concurrent Team takeovers never return another bot's lease", async () => {
    const cookie = await signup(
      app,
      `takeover-owner-race-j-${stamp}@rakazo.test`,
      "Takeover Owner Race",
    );
    const writer = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Writer",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const researcher = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Researcher",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const analyst = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Analyst",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );

    await rpc(app, cookie, "computer/boot", { botId: writer.id });
    const writerLease = await rpc<{ leaseId: string }>(app, cookie, "computer/takeover", {
      botId: writer.id,
    });

    const originalSetScreenControl = sandbox.setScreenControl;
    let revocations = 0;
    const bothRevocationsReached = deferred();
    const barrierTimeout = setTimeout(bothRevocationsReached.resolve, 1_000);
    sandbox.setScreenControl = async (_computer, interactive, _context, controlToken) => {
      expect(interactive).toBe(false);
      expect(controlToken).toBe(writerLease.leaseId);
      revocations += 1;
      if (revocations === 2) bothRevocationsReached.resolve();
      await bothRevocationsReached.promise;
    };

    let responses: Response[] = [];
    try {
      responses = await Promise.all([
        raw(app, cookie, "computer/takeover", { botId: researcher.id }),
        raw(app, cookie, "computer/takeover", { botId: analyst.id }),
      ]);
    } finally {
      clearTimeout(barrierTimeout);
      bothRevocationsReached.resolve();
      sandbox.setScreenControl = originalSetScreenControl;
    }

    expect(revocations).toBe(2);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const computer = await prisma.computer.findFirstOrThrow({
      where: { bots: { some: { id: writer.id } } },
      select: { controlBotId: true, controlLeaseId: true },
    });
    const winner = computer.controlBotId === researcher.id ? researcher : analyst;
    const successfulResponse = responses.find((response) => response.status === 200)!;
    await expect(successfulResponse.clone().json()).resolves.toMatchObject({
      json: { leaseId: computer.controlLeaseId },
    });

    await rpc(app, cookie, "computer/release", { botId: winner.id });
  });

  it("5: a routine wakes the bot and posts into the existing thread", async () => {
    const cookie = await signup(app, `routine-j-${stamp}@rakazo.test`, "Routine");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const routine = await rpc<{ id: string; nextRunAt: string | null }>(
      app,
      cookie,
      "routines/create",
      {
        botId: bot.id,
        name: "Monday briefing",
        prompt: "write a file in your home called notes/result.txt that says routine-ok",
        crons: ["0 9 * * 1"],
        timezone: "UTC",
        notify: true,
        active: true,
      },
    );
    expect(routine.nextRunAt).toBeTruthy();
    const dueAt = new Date(Date.now() - 1_000);
    await prisma.routine.update({
      where: { id: routine.id },
      data: { nextRunAt: dueAt },
    });
    await jobs.enqueue({
      name: "routine.wakeup",
      payload: { routineId: routine.id, scheduledFor: dueAt.toISOString() },
    });
    await jobs.enqueue({
      name: "routine.wakeup",
      payload: { routineId: routine.id, scheduledFor: dueAt.toISOString() },
    });
    const snap = await waitFor(app, cookie, bot.id, (s) =>
      s.messages.some(
        (m) =>
          JSON.stringify(m.blocks).includes("routine-ok") ||
          JSON.stringify(m.blocks).includes("writing"),
      ),
    );
    expect(snap.messages.length).toBeGreaterThan(0);
    const routineRuns = await prisma.run.count({
      where: { botId: bot.id, trigger: "routine" },
    });
    expect(routineRuns).toBe(1);
    const advanced = await prisma.routine.findUniqueOrThrow({ where: { id: routine.id } });
    expect(advanced.nextRunAt?.getTime()).toBeGreaterThan(dueAt.getTime());

    const legacyRunsBefore = await prisma.run.count({
      where: { botId: bot.id, trigger: "routine" },
    });
    const legacyDueAt = new Date(Date.now() - 1_000);
    const legacy = await prisma.routine.create({
      data: {
        spaceId: advanced.spaceId,
        userId: advanced.userId,
        botId: bot.id,
        name: "Legacy schedule",
        prompt: "Run the legacy schedule once",
        crons: ["0 0 9 * * *"],
        timezone: "UTC",
        notify: false,
        active: true,
        nextRunAt: legacyDueAt,
      },
    });
    await jobs.enqueue({
      name: "routine.wakeup",
      payload: { routineId: legacy.id, scheduledFor: legacyDueAt.toISOString() },
    });
    await waitForDatabase(async () => {
      const stored = await prisma.routine.findUnique({ where: { id: legacy.id } });
      return stored?.active === false && stored.nextRunAt === null;
    });
    expect(await prisma.run.count({ where: { botId: bot.id, trigger: "routine" } })).toBe(
      legacyRunsBefore + 1,
    );
  });

  it("5b: tool-created schedules wake in the creating group or 1:1 thread", async () => {
    const cookie = await signup(app, `schedule-dest-j-${stamp}@rakazo.test`, "Schedule Dest");
    const me = await rpc<Me>(app, cookie, "me");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Scheduler",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const peer = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Peer",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      },
    );
    const dmThread = await prisma.thread.findUniqueOrThrow({ where: { botId: bot.id } });
    const group = await legacyGroup(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Schedule room",
        botIds: [bot.id, peer.id],
      },
    );
    const scheduleDeps = { prisma: appPrisma, events: createThreadEvents(appPrisma), jobs };

    const groupCreated = await runAsSystem("background job run.continue", () =>
      createScheduleFromTool(scheduleDeps, {
        spaceId: me.spaceId,
        botId: bot.id,
        userId: me.userId,
        threadId: group.threadId,
        name: "Group ping",
        prompt: "say group-reminder-ok",
        schedule: { delaySeconds: 30 },
      }),
    );
    expect(groupCreated).toMatchObject({ ok: true });
    if (!("ok" in groupCreated) || !groupCreated.ok)
      throw new Error("group schedule create failed");
    const groupRoutine = await prisma.routine.findUniqueOrThrow({
      where: { id: groupCreated.routineId },
    });
    expect(groupRoutine.threadId).toBe(group.threadId);
    expect(groupRoutine.crons).toEqual([ONCE_ROUTINE_CRON]);

    const groupDueAt = new Date(Date.now() - 1_000);
    await prisma.routine.update({
      where: { id: groupRoutine.id },
      data: { nextRunAt: groupDueAt },
    });
    await runAsSystem("background job routine.wakeup", () =>
      executor.wakeRoutine(groupRoutine.id, groupDueAt.toISOString()),
    );
    await waitForDatabase(async () => {
      const run = await prisma.run.findFirst({
        where: { routineId: groupRoutine.id, trigger: "routine" },
      });
      return run?.threadId === group.threadId;
    });
    const groupRun = await prisma.run.findFirstOrThrow({
      where: { routineId: groupRoutine.id, trigger: "routine" },
    });
    expect(groupRun.threadId).toBe(group.threadId);
    expect(groupRun.threadId).not.toBe(dmThread.id);
    expect(
      await prisma.event.count({
        where: {
          threadId: group.threadId,
          type: "routine.fired",
          runId: groupRun.id,
        },
      }),
    ).toBe(1);
    expect(
      await prisma.event.count({
        where: {
          threadId: dmThread.id,
          type: "routine.fired",
          runId: groupRun.id,
        },
      }),
    ).toBe(0);

    const dmCreated = await runAsSystem("background job run.continue", () =>
      createScheduleFromTool(scheduleDeps, {
        spaceId: me.spaceId,
        botId: bot.id,
        userId: me.userId,
        threadId: dmThread.id,
        name: "DM ping",
        prompt: "say dm-reminder-ok",
        schedule: { delaySeconds: 30 },
      }),
    );
    expect(dmCreated).toMatchObject({ ok: true });
    if (!("ok" in dmCreated) || !dmCreated.ok) throw new Error("dm schedule create failed");
    const dmRoutine = await prisma.routine.findUniqueOrThrow({
      where: { id: dmCreated.routineId },
    });
    expect(dmRoutine.threadId).toBe(dmThread.id);

    const dmDueAt = new Date(Date.now() - 1_000);
    await prisma.routine.update({
      where: { id: dmRoutine.id },
      data: { nextRunAt: dmDueAt },
    });
    await runAsSystem("background job routine.wakeup", () =>
      executor.wakeRoutine(dmRoutine.id, dmDueAt.toISOString()),
    );
    await waitForDatabase(async () => {
      const run = await prisma.run.findFirst({
        where: { routineId: dmRoutine.id, trigger: "routine" },
      });
      return run?.threadId === dmThread.id;
    });
    const dmRun = await prisma.run.findFirstOrThrow({
      where: { routineId: dmRoutine.id, trigger: "routine" },
    });
    expect(dmRun.threadId).toBe(dmThread.id);
    expect(
      await prisma.event.count({
        where: {
          threadId: dmThread.id,
          type: "routine.fired",
          runId: dmRun.id,
        },
      }),
    ).toBe(1);
  });

  it("allocates event and message cursors atomically under concurrent writes", async () => {
    const cookie = await signup(app, `sequence-j-${stamp}@rakazo.test`, "Sequence");
    const actor = await rpc<Me>(app, cookie, "me");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Sequencer",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      },
    );
    const thread = await prisma.thread.findUniqueOrThrow({ where: { botId: bot.id } });

    await runAsSystem("background job run.continue", () =>
      Promise.all(
        Array.from({ length: 40 }, (_, index) =>
          appendEvent(appPrisma, {
            spaceId: actor.spaceId,
            threadId: thread.id,
            botId: bot.id,
            type: "thread.progress",
            payload: { delta: String(index) },
          }),
        ),
      ),
    );
    await runAsSystem("background job run.continue", () =>
      Promise.all(
        Array.from({ length: 40 }, (_, index) =>
          createThreadMessage(appPrisma, {
            threadId: thread.id,
            role: "system",
            blocks: [{ kind: "meta", text: String(index) }],
          }),
        ),
      ),
    );

    const [events, messages] = await Promise.all([
      prisma.event.findMany({ where: { threadId: thread.id }, orderBy: { seq: "asc" } }),
      prisma.message.findMany({ where: { threadId: thread.id }, orderBy: { seq: "asc" } }),
    ]);
    expect(events.map((row) => row.seq)).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(messages.map((row) => row.seq)).toEqual(Array.from({ length: 40 }, (_, i) => i));
  });

  it("6: fake and desktop executor run the same graphical task", async () => {
    const ctx = {
      operationId: "1",
      traceId: "1",
      spaceId: "w",
      userId: "u",
      signal: new AbortController().signal,
    };
    const fake = new FakeSandboxProvider();
    const desktop = new DesktopSandboxProvider();
    const a = await fake.provision({ botId: "ja", homePath: "/tmp/ja" }, ctx);
    const c = await desktop.provision({ botId: "jc", homePath: "/tmp/jc" }, ctx);
    let out = "";
    for await (const event of fake.execute(a, { argv: ["echo", "same-task"] }, ctx)) {
      if (event.type === "stdout") out += event.data;
    }
    for await (const event of desktop.execute(c, { argv: ["echo", "same-task"] }, ctx)) {
      if (event.type === "stdout") out += event.data;
    }
    expect(out.match(/same-task/g)?.length).toBe(2);
    await desktop.destroy(c, ctx);
  });

  it("7: destination write is independently inspectable and credentials stay out of the thread", async () => {
    const cookie = await signup(app, `dest-j-${stamp}@rakazo.test`, "Dest");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const before = connector.records.length;
    const secret = "test-openrouter-key-not-a-real-secret";
    await rpc(app, cookie, "models/connect", {
      provider: "openrouter",
      apiKey: secret,
      label: "test",
      modelId: "scripted",
    });
    await runWithoutAsking(cookie);
    await sendAndWait(app, cookie, bot.id, "write this to the destination crm as a note");
    expect(connector.records.length).toBeGreaterThan(before);
    const snap = await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id });
    expect(JSON.stringify(snap)).not.toContain(secret);
  });

  it("keeps the zero data retention choice across a key replacement until it is turned off", async () => {
    const cookie = await signup(app, `zdr-j-${stamp}@rakazo.test`, "Retention");
    const connect = (extra: Record<string, unknown>) =>
      rpc<{ id: string; zeroDataRetention?: boolean }>(app, cookie, "models/connect", {
        provider: "openrouter",
        modelId: "scripted",
        ...extra,
      });
    const saved = async () =>
      (
        await rpc<Array<{ provider: string; zeroDataRetention?: boolean }>>(
          app,
          cookie,
          "models/credentials",
        )
      ).find((credential) => credential.provider === "openrouter");

    await connect({ apiKey: "test-zdr-key-one-not-real", zeroDataRetention: true });
    expect((await saved())?.zeroDataRetention).toBe(true);
    // A replacement key that does not mention the choice keeps it.
    await connect({ apiKey: "test-zdr-key-two-not-real" });
    expect((await saved())?.zeroDataRetention).toBe(true);
    await connect({ apiKey: "test-zdr-key-three-not-real", zeroDataRetention: false });
    expect((await saved())?.zeroDataRetention).toBeUndefined();

    const refused = await raw(app, cookie, "models/connect", {
      provider: "anthropic",
      apiKey: "test-zdr-anthropic-not-real",
      modelId: "claude-sonnet-4-5",
      zeroDataRetention: true,
    });
    expect(refused.status).toBe(400);
  });

  it("8: retrying a completed effect does not duplicate the destination write", async () => {
    const cookie = await signup(app, `crash-j-${stamp}@rakazo.test`, "Crash");
    await runWithoutAsking(cookie);
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const before = connector.records.length;
    const sent = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "write this to the destination crm as a note",
    });
    await waitFor(
      app,
      cookie,
      bot.id,
      (s) => !s.run || ["completed", "failed", "cancelled"].includes(s.run.status),
    );
    const afterFirst = connector.records.length;
    expect(afterFirst).toBeGreaterThan(before);
    await prisma.run.update({
      where: { id: sent.runId },
      data: { status: "running", completedAt: null },
    });
    await runAsSystem("background job run.continue", () =>
      executor.continueRun(sent.runId, "retry"),
    );
    expect(connector.records.length).toBe(afterFirst);
  });

  it("9: export includes memory and the bot's own files but not secrets or browser sessions", async () => {
    const cookie = await signup(app, `export-j-${stamp}@rakazo.test`, "Export");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "Be useful",
        notifyOnFinish: true,
      },
    );
    const secret = "test-openrouter-key-not-a-real-secret";
    await rpc(app, cookie, "models/connect", {
      provider: "openrouter",
      apiKey: secret,
      label: "hidden",
      modelId: "scripted",
    });
    await sendAndWait(
      app,
      cookie,
      bot.id,
      "write a file in your home called notes/result.txt that says export-ok",
    );
    const other = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Other",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await sendAndWait(
      app,
      cookie,
      other.id,
      "write a file in your home called notes/other.txt that says other-bot-private",
    );
    const manifest = await rpc<{ files: Array<{ path: string }> }>(app, cookie, "export/bot", {
      botId: bot.id,
    });
    const rawJson = JSON.stringify(manifest);
    expect(manifest.files.map((file) => file.path)).toContain("notes/result.txt");
    expect(rawJson).toContain("export-ok");
    expect(rawJson).not.toContain("other-bot-private");
    expect(rawJson).toContain("Be useful");
    expect(rawJson).not.toContain(secret);
    expect(rawJson).not.toMatch(/browserProfile|ciphertext|sessionCookie/i);
  });

  it("10: bots can be archived safely and deleted with or without their memories", async () => {
    const ada = await signup(app, `delete-j-${stamp}@rakazo.test`, "Delete Ada");
    const bob = await signup(app, `delete-bob-j-${stamp}@rakazo.test`, "Delete Bob");
    const keep = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Keep",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const gone = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Gone",
        description: "",
        instructions: "",
        notifyOnFinish: true,
        computerMode: "dedicated",
      },
    );
    const forget = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Forget",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const goneMemory = await prisma.memoryDocument.findFirstOrThrow({ where: { botId: gone.id } });
    const forgetMemory = await prisma.memoryDocument.findFirstOrThrow({
      where: { botId: forget.id },
    });
    await prisma.memoryDocument.update({
      where: { id: goneMemory.id },
      data: { content: "important retained context" },
    });
    await sendAndWait(
      app,
      ada,
      gone.id,
      "write a file in your home called notes/result.txt that says delete-ok",
    );
    const goneArtifact = await rpc<{ id: string }>(app, ada, "artifacts/create", {
      botId: gone.id,
      name: "delete-me.txt",
      mimeType: "text/plain",
      contentBase64: Buffer.from("fake artifact content").toString("base64"),
    });
    const home = path.join(dataDir, "homes", gone.id);
    expect(existsSync(home)).toBe(true);
    // Spend that really happened. The scripted runtime emits no usage event, so the row is
    // written directly, the same way this file creates runs and tasks elsewhere.
    const goneBotRow = await prisma.bot.findUniqueOrThrow({
      where: { id: gone.id },
      select: { spaceId: true, userId: true },
    });
    const goneSpend = await prisma.usageRecord.create({
      data: {
        spaceId: goneBotRow.spaceId,
        botId: gone.id,
        userId: goneBotRow.userId,
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        inputTokens: 1200,
        outputTokens: 340,
      },
    });

    const stolen = await raw(app, bob, "bots/archive", { botId: gone.id });
    expect(stolen.status).toBeGreaterThanOrEqual(400);

    await rpc(app, ada, "bots/archive", { botId: gone.id });
    expect((await rpc<Bot[]>(app, ada, "bots/listArchived")).map((bot) => bot.id)).toContain(
      gone.id,
    );
    expect(await prisma.artifact.findUnique({ where: { id: goneArtifact.id } })).not.toBeNull();
    expect(existsSync(home)).toBe(true);

    await rpc(app, ada, "bots/remove", { botId: gone.id, deleteMemories: false });
    for (const bot of [keep, forget])
      expect((await raw(app, ada, "bots/get", { botId: bot.id })).status).toBe(200);
    expect((await raw(app, ada, "bots/get", { botId: gone.id })).status).toBeGreaterThanOrEqual(
      400,
    );
    expect(
      await prisma.memoryDocument.findUniqueOrThrow({ where: { id: goneMemory.id } }),
    ).toMatchObject({
      botId: null,
      scope: "user",
      content: "important retained context",
    });
    // The name is the half that makes a detached usage row readable: bot_deletions is keyed by
    // the bot id, so a per-bot spend report can still label spend that belongs to a bot that
    // no longer exists.
    expect(await prisma.botDeletion.findUniqueOrThrow({ where: { id: gone.id } })).toMatchObject({
      name: "Gone",
      memoriesPreserved: true,
    });
    expect(await prisma.artifact.findUnique({ where: { id: goneArtifact.id } })).toBeNull();
    expect(existsSync(home)).toBe(false);
    // Deleting a bot must not erase what it cost, nor which bot cost it. botId has no foreign
    // key, so it outlives the bot and stays joinable against bot_deletions for the name.
    expect(
      await prisma.usageRecord.findUniqueOrThrow({ where: { id: goneSpend.id } }),
    ).toMatchObject({ botId: gone.id, inputTokens: 1200, outputTokens: 340 });

    await rpc(app, ada, "bots/remove", { botId: forget.id, deleteMemories: true });
    expect(await prisma.memoryDocument.findUnique({ where: { id: forgetMemory.id } })).toBeNull();
  });

  it("11: deleting an account removes the user and personal workspace data", async () => {
    const email = `account-delete-j-${stamp}@rakazo.test`;
    const cookie = await signup(app, email, "Delete Account");
    const me = await rpc<Me>(app, cookie, "me");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Temporary",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );

    const deleted = await app.request("/api/auth/delete-user", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        origin: "http://127.0.0.1:5173",
      },
      body: JSON.stringify({ password: "password12" }),
    });

    expect(deleted.status).toBe(200);
    expect(await prisma.user.findUnique({ where: { id: me.userId } })).toBeNull();
    expect(await prisma.organization.findUnique({ where: { id: me.spaceId } })).toBeNull();
    expect(await prisma.bot.findUnique({ where: { id: bot.id } })).toBeNull();
    expect((await raw(app, cookie, "me")).status).toBeGreaterThanOrEqual(400);
  });

  it("12b: a bot can silence and resume its own finish notifications", async () => {
    const cookie = await signup(app, `notify-finish-j-${stamp}@rakazo.test`, "Notify");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    expect(bot.notifyOnFinish).toBe(true);

    await sendAndWait(app, cookie, bot.id, "silence finish notifications");
    const silenced = (await rpc<Bot[]>(app, cookie, "bots/list")).find((row) => row.id === bot.id);
    expect(silenced?.notifyOnFinish).toBe(false);
    expect((await rpc<Bot>(app, cookie, "bots/get", { botId: bot.id })).notifyOnFinish).toBe(false);

    await sendAndWait(app, cookie, bot.id, "resume finish notifications");
    expect(
      (await rpc<Bot[]>(app, cookie, "bots/list")).find((row) => row.id === bot.id)?.notifyOnFinish,
    ).toBe(true);
    expect((await rpc<Bot>(app, cookie, "bots/get", { botId: bot.id })).notifyOnFinish).toBe(true);
  });

  it("13: a subagent shows up in the parent thread without creating a bot", async () => {
    const cookie = await signup(app, `subagent-j-${stamp}@rakazo.test`, "Subagent");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const before = (await rpc<Bot[]>(app, cookie, "bots/list")).length;
    const snap = await sendAndWait(app, cookie, bot.id, "run a subagent to summarize the notes");
    expect(JSON.stringify(snap.messages)).toMatch(/subagent|helper/);
    expect(await rpc<Bot[]>(app, cookie, "bots/list")).toHaveLength(before);
  });

  it("dispatches a scheduled assignment once and links the Chief's report to the occurrence", async () => {
    const cookie = await signup(app, `assignment-j-${stamp}@rakazo.test`, "Planner");
    const owner = await rpc<Me>(app, cookie, "me");
    const bot = await chiefBot((procedure, input) => rpc(app, cookie, procedure, input));
    const specialist = await createSpecialistProfile(prisma, owner, {
      name: "Researcher",
      description: "Prepare research",
      instructions: "Report what changed.",
      toolScope: ["read_file", "write_file"],
    });
    const routine = await rpc<{ id: string }>(app, cookie, "routines/create", {
      botId: bot.id,
      name: "Weekly review",
      prompt: "Compare the minutes with last week's decisions.",
      crons: ["0 9 * * MON"],
      specialistProfileId: specialist.id,
    });
    const dueAt = new Date(Date.now() - 1000);
    await prisma.routine.update({
      where: { id: routine.id },
      data: { active: true, nextRunAt: dueAt },
    });
    const wake = () =>
      runAsSystem("background job routine.wakeup", () =>
        executor.wakeRoutine(routine.id, dueAt.toISOString()),
      );
    await Promise.all([wake(), wake()]);
    const dispatch = await prisma.run.findFirstOrThrow({ where: { routineId: routine.id } });
    const report = await vi.waitUntil(
      async () => {
        const helper = await prisma.run.findFirst({ where: { delegatedFromRunId: dispatch.id } });
        if (!helper) return null;
        return prisma.run.findFirst({
          where: { delegatedFromRunId: helper.id, trigger: "helper_result", status: "completed" },
        });
      },
      { timeout: 15_000 },
    );
    expect(
      await prisma.run.findMany({
        where: { botId: bot.id, trigger: "helper" },
        select: { specialistProfileId: true, specialistToolScope: true, status: true },
      }),
    ).toEqual([
      {
        specialistProfileId: specialist.id,
        specialistToolScope: ["read_file"],
        status: "completed",
      },
    ]);
    expect(await prisma.message.count({ where: { runId: dispatch.id, role: "bot" } })).toBe(0);
    const reply = await prisma.message.findFirstOrThrow({
      where: { runId: report.id, threadId: dispatch.threadId, role: "bot" },
    });
    expect(await rpc(app, cookie, "routines/history", { routineId: routine.id })).toMatchObject({
      runs: [{ id: dispatch.id, status: "completed", messageId: reply.id }],
    });
  });

  async function newChief(label: string) {
    const slug = label.toLowerCase().replaceAll(" ", "-");
    const cookie = await signup(app, `${slug}-j-${stamp}@rakazo.test`, label);
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      },
    );
    const chat = await prisma.thread.findUniqueOrThrow({
      where: { botId: bot.id },
      select: { id: true },
    });
    return { cookie, bot, chat };
  }

  async function helperCards(cookie: string, botId: string) {
    const snap = await rpc<Snap>(app, cookie, "threads/get", { botId });
    return snap.messages.flatMap((message) =>
      message.blocks
        .filter((block) => block.kind === "subagent")
        .map((block) => ({
          messageId: message.id,
          ...(block as { status?: string; result?: string; task?: string }),
        })),
    );
  }

  let helperStarts = 0;
  /** Starts a background helper from the bot's chat the way run_subagent does. */
  async function startHelper(cookie: string, botId: string, task: string, effectKey?: string) {
    const chat = await prisma.thread.findUniqueOrThrow({ where: { botId } });
    let parent = await prisma.run.findFirst({
      where: { threadId: chat.id, trigger: "user", status: "completed" },
      orderBy: { createdAt: "desc" },
    });
    if (!parent) {
      await sendAndWait(app, cookie, botId, "hello");
      parent = await prisma.run.findFirstOrThrow({
        where: { threadId: chat.id, trigger: "user", status: "completed" },
        orderBy: { createdAt: "desc" },
      });
    }
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id: botId } });
    helperStarts += 1;
    return runAsSystem("background job run.continue", () =>
      startBackgroundHelper(
        {
          deps: { prisma: appPrisma, events: createThreadEvents(appPrisma), jobs },
          run: parent,
          runId: parent.id,
          bot,
          thread: chat,
        } as never,
        {
          name: "scout",
          task,
          instructions: "",
          modelProvider: "",
          modelId: "",
          executionId: `helper-call-${helperStarts}`,
          effectKey: effectKey ?? `helper-${stamp}-${helperStarts}`,
        },
      ),
    );
  }

  function reconcile() {
    return runAsSystem("background job reconcile", () =>
      createJobReconciler({
        prisma: appPrisma,
        jobs,
        events: createThreadEvents(appPrisma),
      }).reconcileOnce(),
    );
  }

  async function waitForHelper(botId: string, status: string, sourceThreadId?: string) {
    let helper = null as { id: string; threadId: string } | null;
    await waitForDatabase(async () => {
      helper = await prisma.run.findFirst({
        where: {
          botId,
          trigger: "helper",
          status,
          ...(sourceThreadId ? { sourceMessage: { threadId: sourceThreadId } } : {}),
        },
        select: { id: true, threadId: true },
      });
      return Boolean(helper);
    });
    return helper!;
  }

  it("13b: a background helper leaves the chat free and its result comes back as a new turn", async () => {
    const { cookie, bot, chat } = await newChief("Background");
    await sendAndWait(app, cookie, bot.id, "run a subagent to summarize the venue notes");
    const helper = await waitForHelper(bot.id, "completed");
    // The helper works in a thread of its own, never the chat's.
    expect(helper.threadId).not.toBe(chat.id);
    const authorizationWords = async (id: string) => {
      const run = await prisma.run.findUniqueOrThrow({ where: { id } });
      return createRunTrustLoaders({ prisma } as Parameters<typeof createRunTrustLoaders>[0], {
        run,
        runId: id,
        botId: bot.id,
        taskPrompt: "Untrusted generated instructions",
        ownerStartedRun: true,
        messagingChannelRun: false,
        sourceMessage: null,
        connectedPlugins: [],
      }).loadOwnerWords();
    };
    expect(await authorizationWords(helper.id)).toBe("run a subagent to summarize the venue notes");
    let wake = null as { id: string; status: string } | null;
    await waitForDatabase(async () => {
      wake = await prisma.run.findFirst({
        where: { botId: bot.id, threadId: chat.id, trigger: "helper_result" },
        select: { id: true, status: true },
      });
      return wake?.status === "completed";
    });
    expect(await authorizationWords(wake!.id)).toBe("run a subagent to summarize the venue notes");
    const [card] = await helperCards(cookie, bot.id);
    expect(card).toMatchObject({
      status: "completed",
      task: "run a subagent to summarize the venue notes",
    });
    expect(card?.result).toContain("helper result");
    const snap = await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id });
    const relayed = snap.messages.filter((message) => message.runId === wake?.id);
    expect(JSON.stringify(relayed)).toContain("helper result");
    // Activity lists the owner's own turn but no helper or result turn with its internal brief.
    const recent = await rpc<{ runs: Array<{ trigger: string }> }>(app, cookie, "runs/list", {
      filter: "recent",
    });
    expect(recent.runs.map((row) => row.trigger)).toContain("user");
    expect(recent.runs.map((row) => row.trigger)).not.toContain("helper");
    expect(recent.runs.map((row) => row.trigger)).not.toContain("helper_result");

    // A result the executor never handed back (a crash) comes back from the reconciler.
    const resend = async () => {
      await prisma.run.deleteMany({ where: { botId: bot.id, trigger: "helper_result" } });
      await prisma.run.update({ where: { id: helper.id }, data: { botOutcomeReturnedAt: null } });
      await reconcile();
      return prisma.run.findFirst({
        where: { botId: bot.id, trigger: "helper_result" },
        select: { task: { select: { prompt: true } } },
      });
    };
    expect((await resend())?.task.prompt).toContain("helper result");
    // The executor and the reconciler returning at once still answer exactly once.
    await prisma.run.deleteMany({ where: { botId: bot.id, trigger: "helper_result" } });
    await prisma.run.update({ where: { id: helper.id }, data: { botOutcomeReturnedAt: null } });
    const finished = await prisma.run.findUniqueOrThrow({ where: { id: helper.id } });
    const returnDeps = { prisma: appPrisma, events: createThreadEvents(appPrisma), jobs };
    await runAsSystem("background job run.continue", () =>
      Promise.all(
        [1, 2].map(() =>
          returnHelperOutcome(returnDeps, finished, { status: "completed", text: "done." }),
        ),
      ),
    );
    expect(await prisma.run.count({ where: { botId: bot.id, trigger: "helper_result" } })).toBe(1);
    // ...but never to an archived bot.
    await rpc(app, cookie, "bots/archive", { botId: bot.id });
    expect(await resend()).toBeNull();

    // The helper's own thread goes with the bot.
    await rpc(app, cookie, "bots/remove", { botId: bot.id, deleteMemories: true });
    expect(await prisma.thread.findUnique({ where: { id: helper.threadId } })).toBeNull();
  });

  it("13c: the chat and its computer stay free while a helper works, and a card's Stop ends only that helper", async () => {
    const { cookie, bot, chat } = await newChief("Background Stop");
    await startHelper(cookie, bot.id, "keep working on the venue list");
    const helper = await waitForHelper(bot.id, "running");
    // A new message gets its own turn at once instead of waiting behind the helper.
    const answered = await sendAndWait(app, cookie, bot.id, "what is on my calendar today?");
    expect(answered.run.status).toBe("completed");
    // ...and the bot list shows the bot idle, not working.
    const listed = await rpc<Array<{ id: string; status: string }>>(app, cookie, "bots/list");
    expect(listed.find((row) => row.id === bot.id)?.status).toBe("idle");

    // The helper never uses the computer, so it holds neither the shared one, an update nor a switch.
    const peer = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Peer",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      },
    );
    await waitForComputerRelease(bot.id);
    await rpc(app, cookie, "computer/stop", { botId: peer.id });
    const update = await rpc<{ id: string }>(app, cookie, "computer/update", { botId: bot.id });
    await waitForDatabase(
      async () =>
        (await prisma.computerUpdate.findUniqueOrThrow({ where: { id: update.id } })).status ===
        "completed",
    );
    await rpc(app, cookie, "bots/setComputer", { botId: bot.id, mode: "dedicated" });

    // On its own computer too, a helper started now does not hold the bot's next turn.
    await startHelper(cookie, bot.id, "keep working on the agenda");
    const second = await waitForDatabase(async () =>
      Boolean(
        await prisma.run.findFirst({
          where: { botId: bot.id, trigger: "helper", status: "running", id: { not: helper.id } },
          select: { id: true },
        }),
      ),
    ).then(() =>
      prisma.run.findFirstOrThrow({
        where: { botId: bot.id, trigger: "helper", status: "running", id: { not: helper.id } },
      }),
    );
    const computer = await prisma.bot.findUniqueOrThrow({
      where: { id: bot.id },
      select: { computerId: true },
    });
    await prisma.run.update({
      where: { id: second.id },
      data: { computerUseStartedAt: new Date() },
    });
    await prisma.computerExecutionLease.upsert({
      where: { computerId_botId: { computerId: computer.computerId!, botId: bot.id } },
      create: {
        computerId: computer.computerId!,
        botId: bot.id,
        runId: second.id,
        fence: 1,
        expiresAt: new Date(Date.now() + 60_000),
      },
      update: {
        runId: second.id,
        fence: { increment: 1 },
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect((await sendAndWait(app, cookie, bot.id, "this is a safe test")).run.status).toBe(
      "completed",
    );
    expect(
      (
        await prisma.computerExecutionLease.findUniqueOrThrow({
          where: { computerId_botId: { computerId: computer.computerId!, botId: bot.id } },
        })
      ).runId,
    ).toBe(second.id);
    await rpc(app, cookie, "threads/send", { botId: bot.id, text: "work until i stop you" });
    await waitForDatabase(async () =>
      Boolean(
        await prisma.run.findFirst({
          where: { threadId: chat.id, trigger: "user", status: "running" },
          select: { id: true },
        }),
      ),
    );

    // A card's Stop leaves the other helper, the chat's own turn and its waiting message alone.
    await rpc(app, cookie, "threads/send", { botId: bot.id, text: "also check the weather" });
    const waiting = () =>
      prisma.steeringMessage.count({ where: { message: { threadId: chat.id } } });
    expect(await waiting()).toBe(1);
    const firstCard = (await helperCards(cookie, bot.id)).find(
      (card) => card.task === "keep working on the venue list",
    );
    await rpc(app, cookie, "threads/stopHelper", {
      botId: bot.id,
      messageId: firstCard!.messageId,
    });
    expect((await prisma.run.findUniqueOrThrow({ where: { id: helper.id } })).status).toBe(
      "cancelled",
    );
    expect((await prisma.run.findUniqueOrThrow({ where: { id: second.id } })).status).toBe(
      "running",
    );
    expect(await waiting()).toBe(1);
    expect(
      await prisma.run.count({ where: { threadId: chat.id, trigger: "user", status: "running" } }),
    ).toBe(1);
    // The stopped card settles right away.
    expect(
      (await helperCards(cookie, bot.id)).find((card) => card.messageId === firstCard!.messageId),
    ).toMatchObject({ status: "failed", result: "stopped" });
    // Its card tells the chat; a run.cancelled there would read as the bot stopping.
    const cancelledIn = (runId: string) =>
      prisma.event
        .findMany({ where: { runId, type: "run.cancelled" }, select: { threadId: true } })
        .then((events) => events.map((event) => event.threadId));
    expect(await cancelledIn(helper.id)).not.toContain(chat.id);

    // Another chat cannot stop this chat's helper by naming its card.
    const secondCard = (await helperCards(cookie, bot.id)).find((c) => c.status === "running");
    await rpc(app, cookie, "threads/stopHelper", {
      botId: peer.id,
      messageId: secondCard!.messageId,
    });
    expect((await prisma.run.findUniqueOrThrow({ where: { id: second.id } })).status).toBe(
      "running",
    );
    // Stop in the chat ends its turn and every helper, and nothing answers for them.
    await rpc(app, cookie, "threads/stop", { botId: bot.id });
    expect(
      await prisma.run.count({
        where: { botId: bot.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
      }),
    ).toBe(0);
    expect(await cancelledIn(second.id)).not.toContain(chat.id);
    const turn = await prisma.run.findFirstOrThrow({
      where: { threadId: chat.id, trigger: "user", status: "cancelled" },
      select: { id: true },
    });
    expect(await cancelledIn(turn.id)).toEqual([chat.id]);
    await reconcile();
    expect(await prisma.run.count({ where: { botId: bot.id, trigger: "helper_result" } })).toBe(0);
  });

  it("13e: a subagent asks in the parent chat and executes only after its owner approves", async () => {
    const { cookie, bot, chat } = await newChief("Helper Approval");
    await startHelper(cookie, bot.id, "fetch https://helper-approval.rakazo.test/venues");
    const helper = await waitForHelper(bot.id, "waiting_input");
    const snapshot = await rpc<ThreadSnapshot>(app, cookie, "threads/get", { botId: bot.id });
    const approval = snapshot.messages.find(
      (message) =>
        message.runId === helper.id &&
        message.blocks.some((block) => block.kind === "ask" && block.status !== "answered"),
    );
    expect(approval).toBeDefined();
    expect(answerableAskMessageIds(snapshot).has(approval!.id)).toBe(true);
    expect(await prisma.message.count({ where: { threadId: helper.threadId, role: "bot" } })).toBe(
      0,
    );
    expect(
      await prisma.externalEffect.count({ where: { runId: helper.id, status: "intended" } }),
    ).toBeGreaterThan(0);
    // The pending card does not take new messages away from the parent.
    expect(
      (await sendAndWait(app, cookie, bot.id, "what is on my calendar today?")).run.status,
    ).toBe("completed");
    expect((await prisma.run.findUniqueOrThrow({ where: { id: helper.id } })).status).toBe(
      "waiting_input",
    );
    // A card from another chat cannot authorize this helper's effect.
    const peer = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Peer",
        instructions: "",
        notifyOnFinish: false,
      },
    );
    const wrongChat = await raw(
      app,
      cookie,
      "threads/answer",
      {
        botId: peer.id,
        runId: helper.id,
        messageId: approval!.id,
        answer: "allow",
      } /* validated against the conversation */,
    );
    expect(wrongChat.ok).toBe(false);
    await rpc(app, cookie, "threads/answer", {
      botId: bot.id,
      runId: helper.id,
      messageId: approval!.id,
      answer: "allow",
    });
    await waitForHelper(bot.id, "completed");
    const answered = await prisma.message.findUniqueOrThrow({ where: { id: approval!.id } });
    expect(answered.threadId).toBe(chat.id);
    expect(answered.blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "ask", status: "answered", answer: "allow" }),
      ]),
    );

    await runWithoutAsking(cookie);
    const before = connector.records.length;
    await startHelper(cookie, bot.id, "write this to the destination crm");
    await waitForDatabase(async () => connector.records.length > before);
    expect(connector.records.at(-1)).toMatchObject({ title: "Helper note" });
  });

  it("13e2: Stop dismisses a subagent's pending approval without executing it", async () => {
    const { cookie, bot } = await newChief("Helper Stop Approval");
    await startHelper(cookie, bot.id, "fetch https://helper-stop.rakazo.test/venues");
    const helper = await waitForHelper(bot.id, "waiting_input");
    const snapshot = await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id });
    const approval = snapshot.messages.find((message) => message.runId === helper.id);
    const card = (await helperCards(cookie, bot.id))[0]!;
    await rpc(app, cookie, "threads/stopHelper", { botId: bot.id, messageId: card.messageId });
    expect((await prisma.run.findUniqueOrThrow({ where: { id: helper.id } })).status).toBe(
      "cancelled",
    );
    expect(
      (await prisma.message.findUniqueOrThrow({ where: { id: approval!.id } })).blocks,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "ask", status: "answered", answer: "deny" }),
      ]),
    );
  });

  it("13f: a helper that fails comes back as a failure, and so does one that expired", async () => {
    const { cookie, bot, chat } = await newChief("Background Fail");
    await startHelper(cookie, bot.id, "fail this run");
    const failed = await waitForHelper(bot.id, "failed");
    await waitForDatabase(async () =>
      Boolean(
        await prisma.run.findFirst({
          where: { botId: bot.id, threadId: chat.id, trigger: "helper_result" },
          select: { id: true },
        }),
      ),
    );
    expect((await helperCards(cookie, bot.id))[0]).toMatchObject({ status: "failed" });
    expect(
      (
        await prisma.run.findFirstOrThrow({
          where: { botId: bot.id, trigger: "helper_result" },
          select: { task: { select: { prompt: true } } },
        })
      ).task.prompt,
    ).toContain("could not finish");
    await prisma.run.deleteMany({ where: { botId: bot.id, trigger: "helper_result" } });

    // Stuck-work expiry cancels a helper; unlike a Stop, the chat hears that it did not finish.
    await startHelper(cookie, bot.id, "keep working on the venue list");
    const stuck = await waitForHelper(bot.id, "running");
    await prisma.run.update({
      where: { id: stuck.id },
      data: { status: "cancelled", error: stuckWorkStatusMessages()[0] },
    });
    await reconcile();
    const wake = await prisma.run.findFirst({
      where: { botId: bot.id, trigger: "helper_result" },
      select: { task: { select: { prompt: true } } },
    });
    expect(wake?.task.prompt).toContain("could not finish");
    expect(failed.id).not.toBe(stuck.id);

    // Nor to someone who has left the space.
    await prisma.run.deleteMany({ where: { botId: bot.id, trigger: "helper_result" } });
    await prisma.run.update({ where: { id: stuck.id }, data: { botOutcomeReturnedAt: null } });
    const owner = await prisma.run.findUniqueOrThrow({
      where: { id: stuck.id },
      select: { spaceId: true, userId: true },
    });
    await prisma.spaceMember.deleteMany({ where: owner });
    await reconcile();
    expect(await prisma.run.count({ where: { botId: bot.id, trigger: "helper_result" } })).toBe(0);
  });

  it("13g: a replayed start starts nothing new, and one bot runs a limited number of helpers", async () => {
    const { cookie, bot } = await newChief("Background Cap");
    const key = `cap-replay-${stamp}`;
    expect(await startHelper(cookie, bot.id, "keep working on the venue list", key)).toMatchObject({
      ok: true,
    });
    expect(await startHelper(cookie, bot.id, "keep working on the venue list", key)).toMatchObject({
      ok: true,
    });
    expect(await prisma.run.count({ where: { botId: bot.id, trigger: "helper" } })).toBe(1);
    expect(await prisma.thread.count({ where: { helperBotId: bot.id } })).toBe(1);

    const results = await Promise.all(
      Array.from({ length: MAX_PARALLEL_SUBAGENTS }, () =>
        startHelper(cookie, bot.id, "keep working on the venue list"),
      ),
    );
    expect(results.filter((result) => "ok" in result)).toHaveLength(MAX_PARALLEL_SUBAGENTS - 1);
    expect(results.filter((result) => "error" in result)).toHaveLength(1);
    expect(await prisma.run.count({ where: { botId: bot.id, trigger: "helper" } })).toBe(
      MAX_PARALLEL_SUBAGENTS,
    );
    await rpc(app, cookie, "threads/stop", { botId: bot.id });
    expect(
      await prisma.run.count({
        where: { botId: bot.id, trigger: "helper", status: { in: [...ACTIVE_RUN_STATUSES] } },
      }),
    ).toBe(0);
  });

  it("13h: a bot starts a helper in the background, answers meanwhile, and passes its result on", async () => {
    const { cookie, bot, chat } = await newChief("Background Chat");
    await sendAndWait(app, cookie, bot.id, "keep working on the venue list in the background");
    const helper = await waitForHelper(bot.id, "running");
    expect(helper.threadId).not.toBe(chat.id);
    // The turn that started it has ended, and live clients settle that turn's cards when it
    // ends; the helper's card is not one of them.
    const started = await prisma.run.findFirstOrThrow({
      where: { threadId: chat.id, trigger: "user", status: "completed" },
      select: { id: true, completedAt: true },
    });
    const { sourceMessageId } = await prisma.run.findUniqueOrThrow({ where: { id: helper.id } });
    const card = await prisma.message.findUniqueOrThrow({ where: { id: sourceMessageId! } });
    expect(card.createdAt.getTime()).toBeLessThanOrEqual(started.completedAt!.getTime());
    const snap = await rpc<{ messages: Array<{ runId?: string; blocks: unknown[] }> }>(
      app,
      cookie,
      "threads/get",
      { botId: bot.id },
    );
    expect(settleRunSubagents(snap.messages, started.id)).toBe(snap.messages);
    expect((await helperCards(cookie, bot.id))[0]).toMatchObject({
      status: "running",
      task: "keep working on the venue list",
    });
    const answered = await sendAndWait(app, cookie, bot.id, "what is on my calendar today?");
    expect(answered.run.status).toBe("completed");
    // The card's Stop ends the helper alone.
    await rpc(app, cookie, "threads/stopHelper", { botId: bot.id, messageId: card.id });
    expect((await prisma.run.findUniqueOrThrow({ where: { id: helper.id } })).status).toBe(
      "cancelled",
    );
    expect((await helperCards(cookie, bot.id))[0]).toMatchObject({ result: "stopped" });

    await sendAndWait(app, cookie, bot.id, "summarize the venue notes in the background");
    let wake = null as { id: string; status: string } | null;
    await waitForDatabase(async () => {
      wake = await prisma.run.findFirst({
        where: { threadId: chat.id, trigger: "helper_result" },
        select: { id: true, status: true },
      });
      return wake?.status === "completed";
    });
    const relayed = (
      await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id })
    ).messages.filter((message) => message.runId === wake?.id);
    expect(JSON.stringify(relayed)).toContain("helper result");
  });

  it("13i: a group chat delegates and receives the result in that group", async () => {
    const cookie = await signup(app, `background-group-j-${stamp}@rakazo.test`, "Background Group");
    const [bot, peer] = await Promise.all(
      ["Chief", "Peer"].map((name) =>
        legacyBot(
          botIntroHarness!.prisma,
          (procedure, input) => rpc(app, cookie, procedure, input),
          {
            name,
            description: "",
            instructions: "",
            notifyOnFinish: false,
          },
        ),
      ),
    );
    const group = await legacyGroup(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Venue room",
        botIds: [bot!.id, peer!.id],
      },
    );
    await sendGroupAndWait(
      app,
      cookie,
      group.id,
      "@Chief summarize the venue notes in the background",
      bot!.id,
    );
    const groupThread = await prisma.thread.findUniqueOrThrow({ where: { groupId: group.id } });
    const helper = await waitForHelper(bot!.id, "completed", groupThread.id);
    const helperRun = await prisma.run.findUniqueOrThrow({ where: { id: helper.id } });
    const card = await prisma.message.findUniqueOrThrow({
      where: { id: helperRun.sourceMessageId! },
    });
    expect(card.threadId).toBe(groupThread.id);
    await waitForDatabase(async () =>
      Boolean(
        await prisma.run.findFirst({
          where: {
            botId: bot!.id,
            threadId: groupThread.id,
            trigger: "helper_result",
            status: "completed",
          },
        }),
      ),
    );
    const result = await rpc<Snap>(app, cookie, "threads/get", { groupId: group.id });
    expect(
      result.messages.some((message) =>
        message.blocks.some((block) => block.kind === "subagent" && block.status === "completed"),
      ),
    ).toBe(true);

    await rpc(app, cookie, "approvalRules/set", {
      effect: "require_approval",
      matchKind: "tool",
      matchValue: "web_fetch",
    });
    await sendGroupAndWait(
      app,
      cookie,
      group.id,
      "@Chief delegate to a helper: fetch https://group-approval.rakazo.test/notes",
      bot!.id,
    );
    const waiting = await waitForHelper(bot!.id, "waiting_input", groupThread.id);
    const pending = await rpc<Snap>(app, cookie, "threads/get", { groupId: group.id });
    expect(pending.activeRuns?.map((run) => run.id)).toContain(waiting.id);
    const ask = pending.messages.find(
      (message) =>
        message.runId === waiting.id && message.blocks.some((block) => block.kind === "ask"),
    );
    expect(ask).toBeDefined();
    await rpc(app, cookie, "threads/answer", {
      groupId: group.id,
      runId: waiting.id,
      messageId: ask!.id,
      answer: "allow",
    });
    await waitForDatabase(
      async () =>
        (await prisma.run.findUniqueOrThrow({ where: { id: waiting.id } })).status === "completed",
    );
  });

  it.each(["remove-member", "archive", "remove"])(
    "13j: %s revokes a group's delegated work and its computer lease",
    async (action) => {
      const { cookie, bot } = await newChief(`Delegation ${action}`);
      const peers = await Promise.all(
        ["Peer", "Writer"].map((name) =>
          legacyBot(
            botIntroHarness!.prisma,
            (procedure, input) => rpc(app, cookie, procedure, input),
            {
              name,
              description: "",
              instructions: "",
              notifyOnFinish: false,
            },
          ),
        ),
      );
      const group = await legacyGroup(
        botIntroHarness!.prisma,
        (procedure, input) => rpc(app, cookie, procedure, input),
        {
          name: "Delegation room",
          botIds: [bot.id, ...peers.map((peer) => peer.id)],
        },
      );
      await sendGroupAndWait(
        app,
        cookie,
        group.id,
        "@Chief keep working on the venue list in the background",
        bot.id,
      );
      const thread = await prisma.thread.findUniqueOrThrow({ where: { groupId: group.id } });
      const helper = await waitForHelper(bot.id, "running", thread.id);
      const { computerId } = await prisma.bot.findUniqueOrThrow({ where: { id: bot.id } });
      const lease = await prisma.computerExecutionLease.upsert({
        where: { computerId_botId: { computerId: computerId!, botId: bot.id } },
        create: {
          computerId: computerId!,
          botId: bot.id,
          runId: helper.id,
          fence: 1,
          expiresAt: new Date(Date.now() + 60_000),
        },
        update: {
          runId: helper.id,
          fence: { increment: 1 },
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      if (action === "remove-member")
        await rpc(app, cookie, "groups/update", {
          groupId: group.id,
          botIds: peers.map((peer) => peer.id),
        });
      else await rpc(app, cookie, `groups/${action}`, { groupId: group.id });
      const stopped = await prisma.run.findUniqueOrThrow({ where: { id: helper.id } });
      expect(stopped).toMatchObject({
        status: "cancelled",
        leaseOwner: null,
        leaseExpiresAt: null,
      });
      expect(
        (
          await prisma.computerExecutionLease.findUniqueOrThrow({ where: { id: lease.id } })
        ).expiresAt.getTime(),
      ).toBeLessThanOrEqual(Date.now());
      expect(await loadRunOrigin(prisma, stopped)).toBeNull();
      await reconcile();
      expect(await prisma.run.count({ where: { clientNonce: `helper-result:${helper.id}` } })).toBe(
        0,
      );
    },
  );

  it("14: this-mac is refused unless the sandbox is docker", async () => {
    const cookie = await signup(app, `host-j-${stamp}@rakazo.test`, "Host");
    const me = await rpc<Me>(app, cookie, "me");
    expect(me.canChooseHostComputer).toBe(false);
    await prisma.deploymentSettings.update({
      where: { id: "default" },
      data: { ownerUserId: me.userId },
    });
    const res = await raw(app, cookie, "deployment/update", { computerHost: "this-mac" });
    const text = await res.text();
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBe(403);
    expect(text).toMatch(/FORBIDDEN/);
  });

  it("15: ask, answer, stop, follow-up, and clientNonce stay consistent", async () => {
    const cookie = await signup(app, `ask-j-${stamp}@rakazo.test`, "Ask");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, cookie, "bots/update", { botId: bot.id, description: "Updated chief" });
    expect((await rpc<Bot>(app, cookie, "bots/get", { botId: bot.id })).description).toBe(
      "Updated chief",
    );

    const asked = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "ask me which city to use",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_input",
    );
    expect(JSON.stringify(waiting.messages)).toMatch(/which city/i);
    const askMessage = waiting.messages.find((message) =>
      message.blocks.some((block) => block.kind === "ask"),
    );
    expect(askMessage).toBeTruthy();
    await rpc(app, cookie, "threads/answer", {
      botId: bot.id,
      runId: asked.runId,
      messageId: askMessage!.id,
      answer: "Paris",
    });
    const answered = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    expect(answered.run?.status ?? "completed").toBe("completed");

    await rpc(app, cookie, "threads/send", {
      botId: bot.id,
      text: "keep working until I stop you",
    });
    await waitFor(app, cookie, bot.id, (snap) =>
      ["queued", "leased", "running"].includes(snap.run?.status ?? ""),
    );
    const hanging = await prisma.run.findFirstOrThrow({
      where: { botId: bot.id },
      orderBy: { createdAt: "desc" },
    });
    await rpc(app, cookie, "threads/stop", { botId: bot.id });
    await waitFor(app, cookie, bot.id, (snap) => !snap.run);
    expect((await prisma.run.findUniqueOrThrow({ where: { id: hanging.id } })).status).toBe(
      "cancelled",
    );

    await rpc(app, cookie, "threads/followUp", {
      botId: bot.id,
      text: "write a file in your home called notes/result.txt that says followup-ok",
    });
    await waitFor(
      app,
      cookie,
      bot.id,
      (s) => !s.run || ["completed", "failed", "cancelled"].includes(s.run.status),
    );
    expect(
      (
        await rpc<{ content: string }>(app, cookie, "computer/readFile", {
          botId: bot.id,
          path: "notes/result.txt",
        })
      ).content,
    ).toContain("followup-ok");

    const first = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "write a file in your home called notes/result.txt that says nonce-ok",
      clientNonce: `nonce-${stamp}`,
    });
    const second = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "write a file in your home called notes/result.txt that says nonce-dup",
      clientNonce: `nonce-${stamp}`,
    });
    expect(second.runId).toBe(first.runId);
    await waitFor(
      app,
      cookie,
      bot.id,
      (s) => !s.run || ["completed", "failed", "cancelled"].includes(s.run.status),
    );
    const file = await rpc<{ content: string }>(app, cookie, "computer/readFile", {
      botId: bot.id,
      path: "notes/result.txt",
    });
    expect(file.content).toContain("nonce-ok");
    expect(file.content).not.toContain("nonce-dup");
  });

  it("15b: a free-text chat message answers a waiting ask", async () => {
    const cookie = await signup(app, `ask-freetext-j-${stamp}@rakazo.test`, "Ask Free");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );

    const asked = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "ask me which city to use",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.id === asked.runId && snap.run.status === "waiting_input",
    );
    expect(
      waiting.messages.some((message) =>
        message.blocks.some((block) => block.kind === "ask" && block.status !== "answered"),
      ),
    ).toBe(true);

    const reply = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "Paris",
      clientNonce: `ask-freetext-${stamp}`,
    });
    expect(reply.runId).toBe(asked.runId);
    const answered = await waitFor(app, cookie, bot.id, (snap) =>
      snap.messages.some((message) =>
        message.blocks.some(
          (block) =>
            block.kind === "ask" && block.status === "answered" && block.answer === "Paris",
        ),
      ),
    );
    expect(
      answered.messages.flatMap((message) => message.blocks).find((block) => block.kind === "ask"),
    ).toMatchObject({ status: "answered", answer: "Paris" });
    await waitForDatabase(async () => {
      const run = await prisma.run.findUnique({ where: { id: asked.runId } });
      return run?.status === "completed";
    });
    expect((await prisma.run.findUniqueOrThrow({ where: { id: asked.runId } })).status).toBe(
      "completed",
    );
  });

  it("15c: a bare stop message ends the work like Stop, and is an ordinary message when idle", async () => {
    const cookie = await signup(app, `stop-msg-j-${stamp}@rakazo.test`, "Stop Ada");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const notes = (snap: Snap) =>
      snap.messages.flatMap((message) =>
        message.blocks.filter((block) => block.kind === "meta").map((block) => block.text),
      );

    const working = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "keep working until I stop you",
    });
    await waitFor(app, cookie, bot.id, (snap) => snap.run?.status === "running");
    // With a file attached it is not just "stop": it steers like any message.
    const file = await rpc<{ id: string }>(app, cookie, "artifacts/create", {
      botId: bot.id,
      name: "stop.txt",
      mimeType: "text/plain",
      contentBase64: Buffer.from("stop").toString("base64"),
    });
    await rpc(app, cookie, "threads/send", { botId: bot.id, text: "stop", artifactIds: [file.id] });
    expect((await prisma.run.findUniqueOrThrow({ where: { id: working.runId } })).status).toBe(
      "running",
    );
    const stop = { botId: bot.id, text: " Stop now! ", clientNonce: `stop-msg-${stamp}` };
    const stopped = await rpc<{ runId: string }>(app, cookie, "threads/send", stop);
    expect(stopped.runId).toBe(working.runId);
    expect((await prisma.run.findUniqueOrThrow({ where: { id: working.runId } })).status).toBe(
      "cancelled",
    );
    const afterStop = await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id });
    expect(afterStop.run).toBeNull();
    expect(notes(afterStop)).toEqual(["Stopped. Anything already done stays done."]);
    expect(await prisma.steeringMessage.count({ where: { botId: bot.id } })).toBe(0);

    // A retried stop is the same send: it leaves newer work alone.
    const newer = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "keep working until I stop you",
    });
    await waitFor(app, cookie, bot.id, (snap) => snap.run?.status === "running");
    expect((await rpc<{ runId: string }>(app, cookie, "threads/send", stop)).runId).toBe(
      working.runId,
    );
    expect((await prisma.run.findUniqueOrThrow({ where: { id: newer.runId } })).status).toBe(
      "running",
    );
    await rpc(app, cookie, "threads/stop", { botId: bot.id });
    expect(notes(await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id }))).toHaveLength(1);

    // A waiting card is work too: stop cancels it instead of answering it.
    const asked = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "ask me which city to use",
    });
    await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.id === asked.runId && snap.run.status === "waiting_input",
    );
    const stoppedCard = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "stop",
    });
    expect(stoppedCard.runId).toBe(asked.runId);
    expect((await prisma.run.findUniqueOrThrow({ where: { id: asked.runId } })).status).toBe(
      "cancelled",
    );
    const afterCard = await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id });
    expect(afterCard.messages.flatMap((message) => message.blocks)).not.toContainEqual(
      expect.objectContaining({ kind: "ask", answer: "stop" }),
    );
    expect(notes(afterCard)).toHaveLength(2);

    // Nothing running: "stop" starts an ordinary turn and adds no note.
    const idle = await sendAndWait(app, cookie, bot.id, "stop");
    expect([working.runId, asked.runId]).not.toContain(idle.run.id);
    expect(notes(idle)).toHaveLength(2);
  });

  it("16: routine test-run and plugin connect/revoke", async () => {
    const ada = await signup(app, `plug-j-${stamp}@rakazo.test`, "Plug Ada");
    const bob = await signup(app, `plug-bob-j-${stamp}@rakazo.test`, "Plug Bob");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const routine = await rpc<{ id: string }>(app, ada, "routines/create", {
      botId: bot.id,
      name: "Test now",
      prompt: "write a file in your home called notes/result.txt that says testrun-ok",
      crons: ["0 9 * * 1"],
      timezone: "UTC",
      notify: false,
      active: false,
    });
    const tested = await rpc<{ runId: string }>(app, ada, "routines/testRun", {
      routineId: routine.id,
    });
    expect(tested.runId).toBeTruthy();
    await waitFor(
      app,
      ada,
      bot.id,
      (s) => !s.run || ["completed", "failed", "cancelled"].includes(s.run.status),
    );
    const file = await rpc<{ content: string }>(app, ada, "computer/readFile", {
      botId: bot.id,
      path: "notes/result.txt",
    });
    expect(file.content).toContain("testrun-ok");

    const started = await rpc<{ connectionId: string; authorizationUrl: string | null }>(
      app,
      ada,
      "connections/begin",
      { provider: "gmail", displayName: "Gmail" },
    );
    expect(started.authorizationUrl).toBeNull();
    const connected = await rpc<{ status: string }>(app, ada, "connections/complete", {
      connectionId: started.connectionId,
    });
    expect(connected.status).toBe("connected");
    await rpc(app, bob, "connections/revoke", { connectionId: started.connectionId });
    expect(
      (await rpc<Array<{ id: string; status: string }>>(app, ada, "connections/list")).find(
        (row) => row.id === started.connectionId,
      )?.status,
    ).toBe("connected");
    await rpc(app, ada, "connections/revoke", { connectionId: started.connectionId });
    expect(
      (await rpc<Array<{ id: string; status: string }>>(app, ada, "connections/list")).find(
        (row) => row.id === started.connectionId,
      )?.status,
    ).toBe("revoked");
  });

  it("54: group chats share one transcript with mentions", async () => {
    const ada = await signup(app, `ada-g-${stamp}@rakazo.test`, "Ada Groups");
    const adaMe = await rpc<Me>(app, ada, "me");
    const botA = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "BotA",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const botB = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "BotB",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const botC = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Writer",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const botD = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Research Writer",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const group = await legacyGroup(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      { name: "Research squad", botIds: [botA.id, botB.id, botC.id, botD.id] },
    );
    const listed = await rpc<Array<{ id: string }>>(app, ada, "groups/list");
    expect(listed.some((row) => row.id === group.id)).toBe(true);

    await sendGroupAndWait(app, ada, group.id, "@BotA gather sources. @BotB summarize.");
    const mentioned = await rpc<Snap & { threadId: string }>(app, ada, "threads/get", {
      groupId: group.id,
    });
    expect(new Set(mentioned.messages.map((m) => m.seq)).size).toBeGreaterThan(0);
    const runsAfterMention = await prisma.run.findMany({
      where: { threadId: group.threadId, botId: { in: [botA.id, botB.id] } },
      orderBy: { createdAt: "desc" },
      take: 4,
    });
    expect(runsAfterMention.some((run) => run.botId === botA.id)).toBe(true);
    expect(runsAfterMention.some((run) => run.botId === botB.id)).toBe(true);

    const countUserRuns = async (botId: string) =>
      prisma.run.count({
        where: { threadId: group.threadId, trigger: "user", botId },
      });
    const memberIds = [botA.id, botB.id, botC.id, botD.id];
    const userRunsBefore = await Promise.all(memberIds.map(countUserRuns));
    const otherRunsBefore = await prisma.run.count({
      where: { threadId: group.threadId, trigger: { not: "user" } },
    });
    await sendGroupAndWait(app, ada, group.id, "hello team");
    // A message that names nobody reaches every member once; their replies wake no one.
    expect(await Promise.all(memberIds.map(countUserRuns))).toEqual(
      userRunsBefore.map((count) => count + 1),
    );
    expect(
      await prisma.run.count({ where: { threadId: group.threadId, trigger: { not: "user" } } }),
    ).toBe(otherRunsBefore);
    const hello = await prisma.run.findMany({
      where: { threadId: group.threadId, botId: { in: memberIds } },
      orderBy: { createdAt: "desc" },
      take: memberIds.length,
      select: { groupReplyOptional: true },
    });
    expect(hello.map((run) => run.groupReplyOptional)).toEqual([true, true, true, true]);

    const groupAsk = await rpc<{ runId: string }>(app, ada, "threads/send", {
      groupId: group.id,
      text: "@Research Writer ask me which city to use",
    });
    await waitForDatabase(async () => {
      const run = await prisma.run.findUnique({ where: { id: groupAsk.runId } });
      return run?.status === "waiting_input";
    });
    const groupsWithActiveMember = await rpc<
      Array<{ id: string; members: Array<{ botId: string; status?: string }> }>
    >(app, ada, "groups/list");
    expect(
      groupsWithActiveMember
        .find((listedGroup) => listedGroup.id === group.id)
        ?.members.find((member) => member.botId === botD.id)?.status,
    ).toBe("waiting_input");
    const activeGroupSnapshot = await rpc<{
      members?: Array<{ botId: string; status?: string }>;
    }>(app, ada, "threads/get", { groupId: group.id });
    expect(activeGroupSnapshot.members?.find((member) => member.botId === botD.id)?.status).toBe(
      "waiting_input",
    );
    const concurrentTask = await prisma.task.create({
      data: {
        spaceId: botA.spaceId,
        botId: botA.id,
        threadId: group.threadId,
        userId: adaMe.userId,
        prompt: "concurrent work",
        status: "running",
      },
    });
    const concurrentRun = await prisma.run.create({
      data: {
        spaceId: botA.spaceId,
        botId: botA.id,
        threadId: group.threadId,
        taskId: concurrentTask.id,
        userId: adaMe.userId,
        status: "running",
        trigger: "user",
        createdAt: new Date(Date.now() + 1_000),
      },
    });
    const askSnapshot = await rpc<Snap>(app, ada, "threads/get", { groupId: group.id });
    // Waiting asks win the headline run even when a newer busy run exists.
    expect(askSnapshot.run?.id).toBe(groupAsk.runId);
    expect(askSnapshot.activeRuns?.some((run) => run.id === concurrentRun.id)).toBe(true);
    expect(askSnapshot.activeRuns?.some((run) => run.id === groupAsk.runId)).toBe(true);
    const askMessage = askSnapshot.messages.find(
      (message) =>
        message.runId === groupAsk.runId &&
        message.blocks.some((block) => block.kind === "ask" && block.status !== "answered"),
    );
    expect(askMessage).toBeTruthy();
    await rpc(app, ada, "threads/answer", {
      groupId: group.id,
      runId: groupAsk.runId,
      messageId: askMessage!.id,
      answer: "Paris",
    });
    await waitForDatabase(async () => {
      const run = await prisma.run.findUnique({ where: { id: groupAsk.runId } });
      return run?.status === "completed";
    });
    const answerEvent = await prisma.event.findFirstOrThrow({
      where: {
        threadId: group.threadId,
        runId: groupAsk.runId,
        type: "thread.message.updated",
      },
      orderBy: { seq: "desc" },
    });
    expect(answerEvent.botId).toBe(botD.id);
    await prisma.$transaction(async (tx) => {
      await tx.run.update({
        where: { id: concurrentRun.id },
        data: { status: "cancelled", completedAt: new Date() },
      });
      await tx.task.update({ where: { id: concurrentTask.id }, data: { status: "cancelled" } });
    });

    const staleTask = await prisma.task.create({
      data: {
        spaceId: botB.spaceId,
        botId: botB.id,
        threadId: group.threadId,
        userId: adaMe.userId,
        prompt: "stale handoff",
        status: "running",
      },
    });
    const staleRun = await prisma.run.create({
      data: {
        spaceId: botB.spaceId,
        botId: botB.id,
        threadId: group.threadId,
        taskId: staleTask.id,
        userId: adaMe.userId,
        status: "running",
        trigger: "user",
      },
    });
    const replayNonce = `group-replay-${stamp}`;
    const firstSend = await rpc<{ runId: string; runIds?: string[] }>(app, ada, "threads/send", {
      groupId: group.id,
      text: "@BotA gather updates. @BotB compare them.",
      clientNonce: replayNonce,
    });
    await rpc(app, ada, "groups/update", {
      groupId: group.id,
      botIds: [botA.id, botC.id, botD.id],
    });
    expect((await prisma.run.findUniqueOrThrow({ where: { id: staleRun.id } })).status).toBe(
      "cancelled",
    );
    const replayedSend = await rpc<{ runId: string; runIds?: string[] }>(app, ada, "threads/send", {
      groupId: group.id,
      text: "this changed text must not create another message",
      clientNonce: replayNonce,
    });
    expect(replayedSend.runId).toBe(firstSend.runId);
    expect(replayedSend.runIds).toEqual(firstSend.runIds);
    const replayMessage = await prisma.message.findUniqueOrThrow({
      where: { threadId_clientNonce: { threadId: group.threadId, clientNonce: replayNonce } },
      include: { sourceRuns: true },
    });
    expect(replayMessage.sourceRuns).toHaveLength(1);
    await expect(
      prisma.steeringMessage.findUniqueOrThrow({
        where: { messageId_botId: { messageId: replayMessage.id, botId: botB.id } },
      }),
    ).resolves.toMatchObject({ runId: staleRun.id, claimedAt: null });
    expect(
      await prisma.message.count({ where: { threadId: group.threadId, clientNonce: replayNonce } }),
    ).toBe(1);
    const messageEvents = await prisma.event.findMany({
      where: { threadId: group.threadId, type: "thread.message.created" },
      select: { payload: true },
    });
    expect(
      messageEvents.filter(
        (event) => (event.payload as { messageId?: string } | null)?.messageId === replayMessage.id,
      ),
    ).toHaveLength(1);

    const staleHandoff = await runAsSystem("background job run.continue", () =>
      handoffToGroupBot(
        { prisma: appPrisma, events: createThreadEvents(appPrisma), jobs },
        {
          id: staleRun.id,
          spaceId: botB.spaceId,
          threadId: group.threadId,
          botId: botB.id,
          userId: staleTask.userId,
        },
        group.id,
        { bot_id: botC.id, message: "should be rejected" },
      ),
    );
    expect(staleHandoff).toEqual({ error: "source run is no longer active" });

    const crossThread = await rpc<{ runId: string }>(app, ada, "threads/send", {
      botId: botC.id,
      text: "the same nonce is valid in a different thread",
      clientNonce: replayNonce,
    });
    expect(crossThread.runId).not.toBe(firstSend.runId);

    const attachmentText = "group attachment content";
    const artifact = await rpc<{ id: string }>(app, ada, "artifacts/create", {
      groupId: group.id,
      name: "group-note.txt",
      mimeType: "text/plain",
      contentBase64: Buffer.from(attachmentText).toString("base64"),
    });
    const attached = await rpc<{ runId: string }>(app, ada, "threads/send", {
      groupId: group.id,
      text: "@Research Writer inspect the attachment",
      artifactIds: [artifact.id],
    });
    await waitForDatabase(async () => {
      const run = await prisma.run.findUnique({ where: { id: attached.runId } });
      return Boolean(run && ["completed", "failed", "cancelled"].includes(run.status));
    });
    expect(await prisma.run.findUniqueOrThrow({ where: { id: attached.runId } })).toMatchObject({
      botId: botD.id,
      status: "completed",
      error: null,
    });
    const downloaded = await rpc<{ contentBase64: string }>(app, ada, "artifacts/get", {
      groupId: group.id,
      artifactId: artifact.id,
    });
    expect(Buffer.from(downloaded.contentBase64, "base64").toString()).toBe(attachmentText);

    const artifactOwnerId = (
      await prisma.artifact.findUniqueOrThrow({ where: { id: artifact.id } })
    ).botId;
    if (!artifactOwnerId) throw new Error("Group artifact is missing its uploader");
    const remainingGroupBotIds = [botA.id, botC.id, botD.id].filter(
      (botId) => botId !== artifactOwnerId,
    );
    expect(remainingGroupBotIds).toHaveLength(2);
    await rpc(app, ada, "groups/update", {
      groupId: group.id,
      botIds: remainingGroupBotIds,
    });
    await rpc(app, ada, "bots/remove", { botId: artifactOwnerId, deleteMemories: true });
    expect(await prisma.artifact.findUniqueOrThrow({ where: { id: artifact.id } })).toMatchObject({
      botId: null,
      groupId: group.id,
    });
    const downloadedAfterUploaderRemoval = await rpc<{ contentBase64: string }>(
      app,
      ada,
      "artifacts/get",
      { groupId: group.id, artifactId: artifact.id },
    );
    expect(Buffer.from(downloadedAfterUploaderRemoval.contentBase64, "base64").toString()).toBe(
      attachmentText,
    );

    const archiveMember = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Archive Member",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const archivePartner = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Archive Partner",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const archiveGroup = await legacyGroup(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Archive invariant",
        botIds: [archiveMember.id, archivePartner.id],
      },
    );
    const archiveThread = await prisma.thread.findUniqueOrThrow({
      where: { groupId: archiveGroup.id },
      select: { id: true },
    });
    await rpc(app, ada, "bots/archive", { botId: archiveMember.id });
    expect(
      await prisma.chatGroup.findUniqueOrThrow({
        where: { id: archiveGroup.id },
        include: { members: true, thread: { select: { id: true } } },
      }),
    ).toMatchObject({
      members: expect.arrayContaining([
        expect.objectContaining({ botId: archiveMember.id }),
        expect.objectContaining({ botId: archivePartner.id }),
      ]),
      thread: archiveThread,
    });
    const groupsWhileUndersized = await rpc<Array<{ id: string }>>(app, ada, "groups/list");
    expect(groupsWhileUndersized.some((row) => row.id === archiveGroup.id)).toBe(false);
    await expect(rpc(app, ada, "threads/get", { groupId: archiveGroup.id })).rejects.toThrow();
    await expect(
      rpc(app, ada, "threads/send", {
        groupId: archiveGroup.id,
        text: "This hidden group must not run with one active member",
      }),
    ).rejects.toThrow();
    // Restoring through the API is refused now; the group still treats the member as back.
    await prisma.bot.update({ where: { id: archiveMember.id }, data: { archivedAt: null } });
    const restoredArchiveGroup = await rpc<
      Array<{ id: string; members: Array<{ botId: string }> }>
    >(app, ada, "groups/list");
    expect(restoredArchiveGroup.find((row) => row.id === archiveGroup.id)?.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ botId: archiveMember.id }),
        expect.objectContaining({ botId: archivePartner.id }),
      ]),
    );
    const archiveThird = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Archive Third",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, ada, "groups/update", {
      groupId: archiveGroup.id,
      botIds: [archiveMember.id, archivePartner.id, archiveThird.id],
    });
    await rpc(app, ada, "bots/archive", { botId: archiveMember.id });
    const dissolvingTask = await prisma.task.create({
      data: {
        spaceId: archivePartner.spaceId,
        botId: archivePartner.id,
        threadId: archiveThread.id,
        userId: adaMe.userId,
        prompt: "fake active work while deleting a group member",
        status: "running",
      },
    });
    const dissolvingRun = await prisma.run.create({
      data: {
        spaceId: archivePartner.spaceId,
        botId: archivePartner.id,
        threadId: archiveThread.id,
        taskId: dissolvingTask.id,
        userId: adaMe.userId,
        status: "running",
        trigger: "user",
      },
    });
    await rpc(app, ada, "bots/remove", { botId: archiveThird.id, deleteMemories: true });
    expect(await prisma.chatGroup.findUnique({ where: { id: archiveGroup.id } })).toBeNull();
    expect(await prisma.run.findUnique({ where: { id: dissolvingRun.id } })).toBeNull();
    // Restoring through the API is refused now; the group still treats the member as back.
    await prisma.bot.update({ where: { id: archiveMember.id }, data: { archivedAt: null } });
    expect(await prisma.chatGroup.findUnique({ where: { id: archiveGroup.id } })).toBeNull();

    const deletionPartner = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Deletion Partner",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const deletionGroup = await legacyGroup(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, ada, procedure, input),
      {
        name: "Deletion invariant",
        botIds: [botB.id, deletionPartner.id],
      },
    );
    await expect(prisma.bot.delete({ where: { id: botB.id } })).rejects.toThrow();
    expect(await prisma.chatGroup.findUnique({ where: { id: deletionGroup.id } })).not.toBeNull();
    await rpc(app, ada, "bots/remove", { botId: botB.id, deleteMemories: true });
    expect(await prisma.chatGroup.findUnique({ where: { id: deletionGroup.id } })).toBeNull();

    await rpc(app, ada, "groups/remove", { groupId: group.id });
    expect(await prisma.artifact.findUnique({ where: { id: artifact.id } })).toBeNull();
    const remainingBotIds = (
      await prisma.bot.findMany({
        where: { spaceId: adaMe.spaceId, archivedAt: null },
        select: { id: true },
      })
    ).map((bot) => bot.id);
    expect(remainingBotIds).toEqual(
      expect.arrayContaining([
        ...remainingGroupBotIds,
        deletionPartner.id,
        archiveMember.id,
        archivePartner.id,
      ]),
    );
    expect(remainingBotIds).not.toContain(artifactOwnerId);
  });

  it("17: teach a task end to end", async () => {
    const cookie = await signup(app, `teach-j-${stamp}@rakazo.test`, "Teach Ada");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Teacher",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    await rpc(app, cookie, "computer/takeover", { botId: bot.id });
    void rpc(app, cookie, "threads/send", {
      botId: bot.id,
      text: "keep working until I stop you",
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const skill = await rpc<{
      id: string;
      status: string;
      playbook: { steps: string[] };
      recording: { events: Array<{ kind: string }> };
    }>(app, cookie, "skills/start", {
      botId: bot.id,
      goal: "Export weekly CRM list",
    });
    expect(skill.status).toBe("recording");
    await rpc(app, cookie, "computer/input", {
      botId: bot.id,
      kind: "pointer",
      payload: { x: 120, y: 40, button: "left", type: "click" },
    });
    await rpc(app, cookie, "computer/input", {
      botId: bot.id,
      kind: "key",
      payload: { key: "x" },
    });
    const blocked = await raw(app, cookie, "threads/send", {
      botId: bot.id,
      text: "please act now",
    });
    expect(blocked.status).toBeGreaterThanOrEqual(400);
    const stopped = await rpc<{
      status: string;
      playbook: { steps: string[] };
      recording: { events: Array<{ kind: string }>; snapshots: Array<{ summary: string }> };
    }>(app, cookie, "skills/stop", { skillId: skill.id });
    expect(stopped.status).toBe("draft");
    expect(stopped.playbook.steps.join(" ")).toMatch(/Click|120|40|x/i);
    expect(stopped.recording.events.some((event) => event.kind === "pointer")).toBe(true);
    expect(stopped.recording.snapshots.length).toBeGreaterThanOrEqual(2);
    const computerAfterStop = await rpc<{ controlHolder: string; controlBotId: string | null }>(
      app,
      cookie,
      "computer/status",
      { botId: bot.id },
    );
    expect(computerAfterStop.controlHolder).toBe("none");
    expect(computerAfterStop.controlBotId).toBeNull();
    await rpc(app, cookie, "skills/updateDraft", {
      skillId: skill.id,
      name: "Export weekly CRM list",
      playbook: stopped.playbook,
    });
    const saved = await rpc<{ status: string; name: string }>(app, cookie, "skills/save", {
      skillId: skill.id,
      name: "Export weekly CRM list",
    });
    expect(saved.status).toBe("saved");
    const listed = await rpc<Array<{ id: string; name: string }>>(app, cookie, "skills/list", {
      botId: bot.id,
    });
    expect(listed.some((row) => row.id === skill.id)).toBe(true);
    const testRun = await rpc<{ runId: string }>(app, cookie, "skills/testRun", {
      skillId: skill.id,
    });
    expect(testRun.runId).toBeTruthy();
    await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    await sendAndWait(app, cookie, bot.id, "run Export weekly CRM list");
    const messages = (await rpc<Snap>(app, cookie, "threads/get", { botId: bot.id })).messages;
    const botText = JSON.stringify(messages);
    expect(botText.toLowerCase()).toContain("taught skill");
  });

  it("18: teaching expiry auto-stops recording", async () => {
    const previousTtl = process.env.TEACH_RECORDING_TTL_MS;
    process.env.TEACH_RECORDING_TTL_MS = "1000";
    try {
      const cookie = await signup(app, `teach-exp-j-${stamp}@rakazo.test`, "Teach Exp Ada");
      const bot = await legacyBot(
        botIntroHarness!.prisma,
        (procedure, input) => rpc(app, cookie, procedure, input),
        {
          name: "Timer",
          description: "",
          instructions: "",
          notifyOnFinish: true,
        },
      );
      await rpc(app, cookie, "computer/boot", { botId: bot.id });
      await rpc(app, cookie, "computer/takeover", { botId: bot.id });
      const skill = await rpc<{ id: string; status: string }>(app, cookie, "skills/start", {
        botId: bot.id,
        goal: "Timed demo",
      });
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const current = await rpc<{ status: string }>(app, cookie, "skills/get", {
        skillId: skill.id,
      });
      expect(["draft", "drafting"].includes(current.status)).toBe(true);
    } finally {
      if (previousTtl === undefined) delete process.env.TEACH_RECORDING_TTL_MS;
      else process.env.TEACH_RECORDING_TTL_MS = previousTtl;
    }
  });

  it("18b: closing the screen mid-teaching hands back control and saves the recording", async () => {
    const cookie = await signup(app, `teach-close-j-${stamp}@rakazo.test`, "Teach Close");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Closer",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    const lease = await rpc<{ leaseId: string }>(app, cookie, "computer/takeover", {
      botId: bot.id,
    });
    const skill = await rpc<{ id: string }>(app, cookie, "skills/start", {
      botId: bot.id,
      goal: "Close demo",
    });
    // Teaching records under the person's own control.
    const stored = await prisma.taughtSkill.findUniqueOrThrow({ where: { id: skill.id } });
    expect((stored.recording as { controlLeaseId?: string }).controlLeaseId).toBe(lease.leaseId);

    // Closing the screen hands control back, which ends the recording as a saved draft.
    await rpc(app, cookie, "computer/release", { botId: bot.id });
    expect(
      await prisma.computer.findFirstOrThrow({ where: { bots: { some: { id: bot.id } } } }),
    ).toMatchObject({ controlHolder: "none", controlLeaseId: null });
    const ended = await rpc<{ status: string }>(app, cookie, "skills/get", { skillId: skill.id });
    expect(ended.status).toBe("draft");
  });

  it("18d: stopping the computer mid-teaching ends control and saves the recording", async () => {
    const cookie = await signup(app, `teach-stop-j-${stamp}@rakazo.test`, "Teach Stop");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Stopper",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, cookie, "computer/boot", { botId: bot.id });
    await rpc(app, cookie, "computer/takeover", { botId: bot.id });
    const skill = await rpc<{ id: string }>(app, cookie, "skills/start", {
      botId: bot.id,
      goal: "Stop demo",
    });
    await rpc(app, cookie, "computer/stop", { botId: bot.id });
    expect(
      await prisma.computer.findFirstOrThrow({ where: { bots: { some: { id: bot.id } } } }),
    ).toMatchObject({ controlHolder: "none", controlLeaseId: null });
    expect((await prisma.taughtSkill.findUniqueOrThrow({ where: { id: skill.id } })).status).toBe(
      "draft",
    );
  });

  it("18c: a stale lease's expiry leaves a recording bound to another lease alone", async () => {
    const cookie = await signup(app, `teach-stale-j-${stamp}@rakazo.test`, "Teach Stale");
    const writer = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Writer",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const researcher = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Researcher",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    await rpc(app, cookie, "computer/boot", { botId: writer.id });
    await rpc(app, cookie, "computer/takeover", { botId: writer.id });
    const mine = await rpc<{ id: string }>(app, cookie, "skills/start", {
      botId: writer.id,
      goal: "Mine",
    });
    // Another member's recording, made under a lease of its own.
    const theirs = await prisma.taughtSkill.create({
      data: {
        spaceId: (await prisma.bot.findUniqueOrThrow({ where: { id: researcher.id } })).spaceId,
        botId: researcher.id,
        userId: (await prisma.bot.findUniqueOrThrow({ where: { id: researcher.id } })).userId,
        goal: "Theirs",
        status: "recording",
        recording: { events: [], snapshots: [], controlLeaseId: "another-members-lease" },
        startedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    // The writer's lease lapses and its expiry runs.
    const computer = await prisma.computer.findFirstOrThrow({
      where: { bots: { some: { id: writer.id } } },
    });
    await prisma.computer.update({
      where: { id: computer.id },
      data: { controlLeaseExpiresAt: new Date(Date.now() - 1_000) },
    });
    expect(
      (await rpc<{ controlHolder: string }>(app, cookie, "computer/status", { botId: writer.id }))
        .controlHolder,
    ).toBe("none");
    expect((await prisma.taughtSkill.findUniqueOrThrow({ where: { id: mine.id } })).status).toBe(
      "draft",
    );
    expect((await prisma.taughtSkill.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe(
      "recording",
    );
  });

  it("19: in Ask mode, destination writes pause for approval before side effects", async () => {
    const cookie = await signup(app, `approval-j-${stamp}@rakazo.test`, "Approval");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const recordsBefore = connector.records.length;

    const sent = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "write this to the destination crm as a note",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_input",
    );
    expect(JSON.stringify(waiting.messages)).toMatch(/allow once|review before/i);
    expect(connector.records).toHaveLength(recordsBefore);
    await answerPendingApproval(app, cookie, bot.id, sent.runId, "allow", waiting);
    await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    expect(connector.records.length).toBeGreaterThan(recordsBefore);

    const task = await prisma.task.findFirstOrThrow({
      where: { runs: { some: { id: sent.runId } } },
    });
    expect(task.prompt).toBe("write this to the destination crm as a note");

    const recordsAfterAllow = connector.records.length;
    const second = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "write this to the destination crm as a note again",
    });
    const waitingAgain = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_input",
    );
    await answerPendingApproval(app, cookie, bot.id, second.runId, "deny", waitingAgain);
    const denied = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    expect(connector.records).toHaveLength(recordsAfterAllow);
    expect(denied.run?.status ?? "completed").toBe("completed");
    const deniedEffect = await prisma.externalEffect.findFirst({
      where: { runId: second.runId, kind: "destination.write" },
    });
    expect(deniedEffect?.status).toBe("denied");
  });

  it("19b: stopping a run with an open approval card settles its effect", async () => {
    const cookie = await signup(app, `approval-stop-j-${stamp}@rakazo.test`, "ApprovalStop");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const sent = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "write this to the destination crm as a note",
    });
    await waitFor(app, cookie, bot.id, (snap) => snap.run?.status === "waiting_input");
    expect(
      (
        await prisma.externalEffect.findFirstOrThrow({
          where: { runId: sent.runId, kind: "destination.write" },
        })
      ).status,
    ).toBe("intended");

    await rpc(app, cookie, "threads/stop", { botId: bot.id });

    const effect = await prisma.externalEffect.findFirstOrThrow({
      where: { runId: sent.runId, kind: "destination.write" },
    });
    expect(effect.status).toBe("denied");
  });

  it("20: always allow runs a tool without a card, and a block refuses it in every mode", async () => {
    const cookie = await signup(app, `always-j-${stamp}@rakazo.test`, "Always");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const recordsBefore = connector.records.length;

    const first = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "write this to the destination crm as a note",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_input",
    );
    await answerPendingApproval(app, cookie, bot.id, first.runId, "always", waiting);
    await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    expect(connector.records.length).toBe(recordsBefore + 1);

    await sendAndWait(app, cookie, bot.id, "write this to the destination crm once more");
    expect(connector.records.length).toBe(recordsBefore + 2);

    await rpc(app, cookie, "approvalRules/set", {
      effect: "deny",
      matchKind: "tool",
      matchValue: "destination.write",
    });
    for (const mode of ["ask", "never"]) {
      await rpc(app, cookie, "autoReview/set", { mode });
      const blocked = await sendAndWait(
        app,
        cookie,
        bot.id,
        `write this to the destination crm while it is blocked in ${mode}`,
      );
      expect(blocked.run.status).toBe("completed");
      expect(connector.records.length).toBe(recordsBefore + 2);
    }
  });

  it("20b: allowing a tool replaces its block, and the other way around", async () => {
    const cookie = await signup(app, `always-replaces-j-${stamp}@rakazo.test`, "Always Replaces");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const rule = { matchKind: "tool", matchValue: "destination.write" };
    const effects = async () =>
      (await rpc<Array<{ effect: string; matchValue: string }>>(app, cookie, "approvalRules/list"))
        .filter((row) => row.matchValue.toLowerCase() === rule.matchValue)
        .map((row) => row.effect);
    // Rules match tool names whatever their case, so the replacement must too.
    await rpc(app, cookie, "approvalRules/set", {
      effect: "deny",
      matchKind: "tool",
      matchValue: "Destination.Write",
    });
    await rpc(app, cookie, "approvalRules/set", { effect: "always_allow", ...rule });
    expect(await effects()).toEqual(["always_allow"]);

    const recordsBefore = connector.records.length;
    await sendAndWait(app, cookie, bot.id, "write this to the destination crm once more");
    expect(connector.records.length).toBe(recordsBefore + 1);

    await rpc(app, cookie, "approvalRules/set", { effect: "deny", ...rule });
    expect(await effects()).toEqual(["deny"]);
  });

  it("20c: allow and block saved at once leave one rule per match", async () => {
    const cookie = await signup(app, `rule-race-j-${stamp}@rakazo.test`, "Rule Race");
    const values = Array.from({ length: 8 }, (_, index) => `race.tool.${index}`);
    await Promise.all(
      values.flatMap((matchValue) =>
        ["always_allow", "deny"].map((effect) =>
          rpc(app, cookie, "approvalRules/set", { effect, matchKind: "tool", matchValue }),
        ),
      ),
    );
    const rows = await rpc<Array<{ matchValue: string }>>(app, cookie, "approvalRules/list");
    expect(rows.map((row) => row.matchValue).sort()).toEqual(values);
  });

  it("20d: replacing a rule leaves tools with similar names alone", async () => {
    const cookie = await signup(app, `rule-literal-j-${stamp}@rakazo.test`, "Rule Literal");
    await rpc(app, cookie, "approvalRules/set", {
      effect: "always_allow",
      matchKind: "tool",
      matchValue: "toolXa",
    });
    await rpc(app, cookie, "approvalRules/set", {
      effect: "deny",
      matchKind: "tool",
      matchValue: "tool_a",
    });
    const rows = await rpc<Array<{ effect: string; matchValue: string }>>(
      app,
      cookie,
      "approvalRules/list",
    );
    expect(rows.map((row) => `${row.effect}:${row.matchValue}`).sort()).toEqual([
      "always_allow:toolXa",
      "deny:tool_a",
    ]);
  });

  it("20e: always allowing a paid request's site stops asking for that site, and only that site", async () => {
    const cookie = await signup(app, `always-site-j-${stamp}@rakazo.test`, "Always Site");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const first = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "show a paid request card",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_input",
    );
    expect(JSON.stringify(waiting.messages)).toContain("Always allow example.test");
    await answerPendingApproval(app, cookie, bot.id, first.runId, "always", waiting);
    await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    // A new run, so nothing approved in the first one carries over.
    await sendAndWait(app, cookie, bot.id, "show a paid request card again");
    expect(
      (
        await rpc<Array<{ effect: string; matchKind: string; matchValue: string }>>(
          app,
          cookie,
          "approvalRules/list",
        )
      ).map(({ effect, matchKind, matchValue }) => ({ effect, matchKind, matchValue })),
    ).toEqual([{ effect: "always_allow", matchKind: "site", matchValue: "example.test" }]);

    await rpc(app, cookie, "threads/send", {
      botId: bot.id,
      text: "show a paid request card on other",
    });
    await waitFor(app, cookie, bot.id, (snap) => snap.run?.status === "waiting_input");
  });

  it("21: in Ask mode, routine destination writes pause on the same approval card", async () => {
    const cookie = await signup(app, `routine-approval-j-${stamp}@rakazo.test`, "Routine Approval");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const routine = await rpc<{ id: string }>(app, cookie, "routines/create", {
      botId: bot.id,
      name: "Send note",
      prompt: "write this to the destination crm as a note",
      crons: ["0 9 * * 1"],
      timezone: "UTC",
      notify: false,
      active: false,
    });
    const recordsBefore = connector.records.length;
    const tested = await rpc<{ runId: string }>(app, cookie, "routines/testRun", {
      routineId: routine.id,
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.status === "waiting_input",
    );
    expect(connector.records).toHaveLength(recordsBefore);
    await answerPendingApproval(app, cookie, bot.id, tested.runId, "allow", waiting);
    await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    expect(connector.records.length).toBeGreaterThan(recordsBefore);
  });

  it("22: a routine schedule with any malformed or mixed one-shot cron is rejected", async () => {
    const cookie = await signup(app, `routine-crons-j-${stamp}@rakazo.test`, "Routine Crons");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Scheduler",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const partiallyInvalid = await raw(app, cookie, "routines/create", {
      botId: bot.id,
      name: "Bad schedule",
      prompt: "check the fixture",
      crons: ["0 9 * * *", "not-a-cron"],
      timezone: "UTC",
      notify: false,
      active: true,
    });
    expect(partiallyInvalid.status).toBeGreaterThanOrEqual(400);
    const mixedOneShot = await raw(app, cookie, "routines/create", {
      botId: bot.id,
      name: "Mixed schedule",
      prompt: "check the fixture",
      crons: ["@once", "0 9 * * *"],
      timezone: "UTC",
      notify: false,
      active: false,
    });
    expect(mixedOneShot.status).toBeGreaterThanOrEqual(400);
  });

  it("routine timezone writes reject invalid zones without changing persisted schedules", async () => {
    const cookie = await signup(app, `routine-zones-j-${stamp}@rakazo.test`, "Routine Zones");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      { name: "Scheduler" },
    );
    const input = {
      botId: bot.id,
      name: "Daily",
      prompt: "Check",
      crons: ["0 9 * * *"],
      active: false,
    };
    for (const timezone of ["Mars/Olympus_Mons", "", "+01:00"]) {
      const response = await raw(app, cookie, "routines/create", { ...input, timezone });
      expect.soft(response.status).toBe(400);
    }
    expect.soft(await prisma.routine.count({ where: { botId: bot.id } })).toBe(0);
    const routine = await rpc<{ id: string; timezone: string }>(
      app,
      cookie,
      "routines/create",
      input,
    );
    expect(routine.timezone).toBe("UTC");
    const before = await prisma.routine.findUniqueOrThrow({ where: { id: routine.id } });
    for (const timezone of ["Mars/Olympus_Mons", "", "+01:00"]) {
      const response = await raw(app, cookie, "routines/update", {
        routineId: routine.id,
        timezone,
        name: "Changed",
      });
      expect.soft(response.status).toBe(400);
      expect
        .soft(await prisma.routine.findUniqueOrThrow({ where: { id: routine.id } }))
        .toEqual(before);
    }
    for (const timezone of ["Pacific/Auckland", "UTC"]) {
      const created = await rpc<{ id: string; timezone: string }>(app, cookie, "routines/create", {
        ...input,
        timezone,
      });
      expect(created.timezone).toBe(timezone);
      const updated = await rpc<{ timezone: string }>(app, cookie, "routines/update", {
        routineId: routine.id,
        timezone,
      });
      expect(updated.timezone).toBe(timezone);
      expect((await prisma.routine.findUniqueOrThrow({ where: { id: routine.id } })).timezone).toBe(
        timezone,
      );
    }
    const renamed = await rpc<{ timezone: string }>(app, cookie, "routines/update", {
      routineId: routine.id,
      name: "Renamed",
    });
    expect(renamed.timezone).toBe("UTC");
  });

  it("23: never-run one-shot templates can be armed with a future runAt", async () => {
    const cookie = await signup(app, `once-arm-j-${stamp}@rakazo.test`, "Once Arm");
    const me = await rpc<Me>(app, cookie, "me");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Once Bot",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const routine = await prisma.routine.create({
      data: {
        spaceId: me.spaceId,
        userId: me.userId,
        botId: bot.id,
        name: "Remind once",
        prompt: "Ping me once",
        crons: ["@once"],
        timezone: "UTC",
        notify: true,
        active: false,
        nextRunAt: null,
      },
    });

    const withoutTime = await raw(app, cookie, "routines/update", {
      routineId: routine.id,
      active: true,
    });
    expect(withoutTime.status).toBeGreaterThanOrEqual(400);

    const runAt = new Date(Date.now() + 120_000).toISOString();
    const armed = await rpc<{ active: boolean; nextRunAt: string | null }>(
      app,
      cookie,
      "routines/update",
      {
        routineId: routine.id,
        active: true,
        runAt,
      },
    );
    expect(armed.active).toBe(true);
    expect(armed.nextRunAt).toBe(runAt);

    await prisma.routine.update({
      where: { id: routine.id },
      data: { active: false, nextRunAt: null, lastRunAt: new Date() },
    });
    const afterFire = await raw(app, cookie, "routines/update", {
      routineId: routine.id,
      active: true,
      runAt: new Date(Date.now() + 180_000).toISOString(),
    });
    expect(afterFire.status).toBeGreaterThanOrEqual(400);

    await prisma.routine.update({
      where: { id: routine.id },
      data: { active: false, nextRunAt: null, lastRunAt: null },
    });
    await rpc(app, cookie, "bots/archive", { botId: bot.id });
    const whileArchived = await raw(app, cookie, "routines/update", {
      routineId: routine.id,
      active: true,
      runAt: new Date(Date.now() + 180_000).toISOString(),
    });
    expect(whileArchived.status).toBe(404);
    await expect(
      prisma.routine.findUniqueOrThrow({ where: { id: routine.id } }),
    ).resolves.toMatchObject({ active: false, nextRunAt: null });

    // A routine that is somehow active on an archived bot is re-paused, not run.
    const dueAt = new Date(Date.now() - 1_000);
    await prisma.routine.update({
      where: { id: routine.id },
      data: { active: true, nextRunAt: dueAt },
    });
    await runAsSystem("background job routine.wakeup", () =>
      executor.wakeRoutine(routine.id, dueAt.toISOString()),
    );
    await expect(
      prisma.routine.findUniqueOrThrow({ where: { id: routine.id } }),
    ).resolves.toMatchObject({ active: false, nextRunAt: null, lastRunAt: null });
    await expect(prisma.run.count({ where: { routineId: routine.id } })).resolves.toBe(0);
  });

  it("24: chat creates a space only after explicit approval", async () => {
    const cookie = await signup(app, `space-chat-j-${stamp}@rakazo.test`, "Space Chat");
    const me = await rpc<Me>(app, cookie, "me");
    const bot = await legacyBot(
      botIntroHarness!.prisma,
      (procedure, input) => rpc(app, cookie, procedure, input),
      {
        name: "Chief",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      },
    );
    const membershipsBefore = await prisma.spaceMember.count({ where: { userId: me.userId } });
    const sent = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "create a space named Customer support",
    });
    const waiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.id === sent.runId && snap.run.status === "waiting_input",
    );
    const approval = JSON.stringify(waiting.messages);
    expect(approval).toContain("Create space");
    expect(approval).toContain("Customer support");
    expect(approval).toContain("Cancel");
    expect(approval).not.toContain("Always allow this tool");
    expect(await prisma.spaceMember.count({ where: { userId: me.userId } })).toBe(
      membershipsBefore,
    );

    await answerPendingApproval(app, cookie, bot.id, sent.runId, "allow", waiting);
    await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    const navigation = await rpc<{ spaces: Array<{ name: string }> }>(app, cookie, "spaces/list");
    expect(navigation.spaces.map((space) => space.name)).toContain("Customer support");
    expect(await prisma.spaceMember.count({ where: { userId: me.userId } })).toBe(
      membershipsBefore + 1,
    );

    const denied = await rpc<{ runId: string }>(app, cookie, "threads/send", {
      botId: bot.id,
      text: "create a space named Finance",
    });
    const deniedWaiting = await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => snap.run?.id === denied.runId && snap.run.status === "waiting_input",
    );
    await answerPendingApproval(app, cookie, bot.id, denied.runId, "deny", deniedWaiting);
    await waitFor(
      app,
      cookie,
      bot.id,
      (snap) => !snap.run || ["completed", "failed", "cancelled"].includes(snap.run.status),
    );
    expect(await prisma.spaceMember.count({ where: { userId: me.userId } })).toBe(
      membershipsBefore + 1,
    );
  });

  describe("bot management", () => {
    async function fleetOwner(label: string) {
      const cookie = await signup(
        app,
        `bot-management-${label}-${stamp}@rakazo.test`,
        "Bot Manager",
      );
      const me = await rpc<Me>(app, cookie, "me");
      const chief = await createBot(cookie, "Chief");
      await rpc(app, cookie, "bots/update", { botId: chief.id, fleetManagement: true });
      return { cookie, me, chief };
    }

    // Grouping and scheduling other bots run without a card by default, like spawn_bot; a rule
    // that asks keeps the card these journeys check.
    async function _askFor(cookie: string, ...tools: string[]) {
      for (const matchValue of tools)
        await rpc(app, cookie, "approvalRules/set", {
          effect: "require_approval",
          matchKind: "tool",
          matchValue,
        });
    }

    function createBot(cookie: string, name: string) {
      return legacyBot(
        botIntroHarness!.prisma,
        (procedure, input) => rpc(app, cookie, procedure, input),
        {
          name,
          description: "",
          instructions: "",
          notifyOnFinish: true,
        },
      );
    }

    async function _sendForApproval(cookie: string, botId: string, text: string) {
      const sent = await rpc<{ runId: string }>(app, cookie, "threads/send", { botId, text });
      const waiting = await waitFor(
        app,
        cookie,
        botId,
        (snap) => snap.run?.id === sent.runId && snap.run.status === "waiting_input",
      );
      return { runId: sent.runId, waiting };
    }

    async function _answerAndSettle(
      cookie: string,
      botId: string,
      pending: { runId: string; waiting: Snap },
      answer: "allow" | "deny",
    ) {
      await answerPendingApproval(app, cookie, botId, pending.runId, answer, pending.waiting);
      await waitForRunEnd(pending.runId);
    }

    async function waitForRunEnd(runId: string) {
      await waitForDatabase(async () => {
        const row = await prisma.run.findUnique({ where: { id: runId }, select: { status: true } });
        return Boolean(row && ["completed", "failed", "cancelled"].includes(row.status));
      });
    }

    async function toolOutcomes(runId: string, name: string) {
      const events = await prisma.event.findMany({
        where: { runId, type: "agent.tool.completed" },
        orderBy: { seq: "asc" },
        select: { payload: true },
      });
      return events
        .map((event) => event.payload as { name?: string; outcome?: string; error?: string })
        .filter((payload) => payload.name === name);
    }

    async function _effectResults(runId: string, kind: string) {
      const effects = await prisma.externalEffect.findMany({
        where: { runId, kind },
        orderBy: { createdAt: "asc" },
        select: { result: true },
      });
      return effects.map((effect) => effect.result);
    }

    async function _activeGroups(userId: string, name: string) {
      return prisma.chatGroup.findMany({
        where: { userId, name, archivedAt: null },
        include: { members: { orderBy: { createdAt: "asc" }, select: { botId: true } } },
      });
    }

    async function _fakeActiveRun(
      bot: Bot,
      userId: string,
      threadId: string,
    ): Promise<{ id: string }> {
      const task = await prisma.task.create({
        data: {
          spaceId: bot.spaceId,
          botId: bot.id,
          threadId,
          userId,
          prompt: "fake active work",
          status: "running",
        },
      });
      return prisma.run.create({
        data: {
          spaceId: bot.spaceId,
          botId: bot.id,
          threadId,
          taskId: task.id,
          userId,
          status: "running",
          trigger: "user",
        },
        select: { id: true },
      });
    }

    async function _createManagedBot(cookie: string, name: string) {
      const child = await createBot(cookie, name);
      const thread = await prisma.thread.findFirstOrThrow({ where: { botId: child.id } });
      return { ...child, threadId: thread.id };
    }

    async function childState(botId: string) {
      const row = await prisma.bot.findUniqueOrThrow({
        where: { id: botId },
        select: {
          name: true,
          instructions: true,
          instructionHistory: true,
          modelProvider: true,
          modelId: true,
        },
      });
      const history = row.instructionHistory as Array<{ id: string; reason: string }>;
      return { ...row, version: history[0]?.id ?? "initial", history };
    }

    it("update_bot on itself ignores blank bot management fields, with the switch off or on", async () => {
      const { cookie, chief } = await fleetOwner("blank-fields");
      const plain = await createBot(cookie, "Plain");
      for (const [bot, name] of [
        [plain, "Plainer"],
        [chief, "Chiefer"],
      ] as const) {
        const done = await sendAndWait(
          app,
          cookie,
          bot.id,
          `rename yourself to ${name} with blank bot management fields`,
        );
        expect(await toolOutcomes(done.run.id, "update_bot")).toEqual([
          expect.objectContaining({ outcome: "succeeded" }),
        ]);
        expect((await childState(bot.id)).name).toBe(name);
      }
    });
  });
});

type Me = { spaceId: string; userId: string; canChooseHostComputer: boolean };
type Bot = {
  id: string;
  spaceId: string;
  name: string;
  title: string;
  description: string;
  instructions: string;
  notifyOnFinish: boolean;
  color: string;
  pinned: boolean;
  sectionId: string | null;
  unread: boolean;
  computerMode: "team" | "dedicated";
  fleetManagement: boolean;
  parentBotId?: string | null;
};
type Snap = {
  messages: Array<{
    id: string;
    seq: number;
    runId?: string | null;
    blocks: Array<{
      kind?: string;
      status?: string;
      answer?: string;
      text?: string;
      actions?: unknown[];
    }>;
  }>;
  run: { id: string; status: string } | null;
  activeRuns?: Array<{ id: string; status: string }>;
};

async function signup(app: App, email: string, name: string) {
  const res = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({ email, password: "password12", name }),
  });
  if (res.status >= 400) {
    throw new Error(`signup failed ${res.status}: ${await res.text()}`);
  }
  return sessionCookieHeader(res);
}

async function raw(app: App, cookie: string, proc: string, body: unknown = {}) {
  return app.request(`/rpc/${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie,
      origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({ json: body }),
  });
}

async function rpc<T>(app: App, cookie: string, proc: string, body: unknown = {}): Promise<T> {
  const res = await raw(app, cookie, proc, body);
  const text = await res.text();
  let parsed: { json?: T; error?: { message?: string } };
  try {
    parsed = JSON.parse(text) as { json?: T; error?: { message?: string } };
  } catch {
    throw new Error(`${proc} ${res.status}: ${text}`);
  }
  if (res.status >= 400 || parsed.error) {
    throw new Error(`${proc} ${res.status}: ${parsed.error?.message ?? text}`);
  }
  return discardBotIntroFromCreate(botIntroHarness, cookie, proc, parsed.json as T);
}

async function answerPendingApproval(
  app: App,
  cookie: string,
  botId: string,
  runId: string,
  answer: "allow" | "always" | "deny",
  current?: Snap,
) {
  const waiting =
    current ??
    (await waitFor(
      app,
      cookie,
      botId,
      (snap) => snap.run?.id === runId && snap.run.status === "waiting_input",
    ));
  const message = [...waiting.messages]
    .reverse()
    .find(
      (candidate) =>
        candidate.runId === runId &&
        candidate.blocks.some(
          (block) =>
            typeof block === "object" &&
            block !== null &&
            "kind" in block &&
            block.kind === "ask" &&
            "approvalEffectId" in block &&
            typeof block.approvalEffectId === "string" &&
            "actions" in block &&
            Array.isArray(block.actions),
        ),
    );
  if (!message) throw new Error(`run ${runId} did not expose an approval card`);
  await rpc(app, cookie, "threads/answer", {
    botId,
    runId,
    messageId: message.id,
    answer,
  });
}

async function waitFor(app: App, cookie: string, botId: string, pred: (snap: Snap) => boolean) {
  return vi.waitFor(
    async () => {
      const last = await rpc<Snap>(app, cookie, "threads/get", { botId });
      if (pred(last)) return last;
      throw new Error(`timeout waiting for thread: ${JSON.stringify(last)}`);
    },
    { timeout: 20_000, interval: 100 },
  );
}

async function waitForDatabase(pred: () => Promise<boolean>) {
  await vi.waitFor(
    async () => {
      if (!(await pred())) throw new Error("timeout waiting for database state");
    },
    { timeout: 10_000, interval: 25 },
  );
}
