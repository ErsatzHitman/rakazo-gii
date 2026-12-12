import { optchatSummarizeJob, runContinueJob } from "@rakazo/adapter-kit";
import { settleRunSubagents } from "@rakazo/core";
import type * as Db from "@rakazo/db";
import { appendEventInTransaction, createThreadMessageInTransaction } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { aiRecipient } from "../models/ai-consent.js";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { ToolCall } from "../runs/tools/run-tool-gate.js";
import { messagingTools } from "../runs/tools/run-tools-messaging.js";
import { fleetTools } from "../tools/builtin-fleet.tool-definition.js";
import {
  recordHelperReport,
  returnHelperOutcome,
  startBackgroundHelper,
} from "./background-helpers.js";
import { HELPER_MODEL_DECLINED, startedNote } from "./background-helpers.prompt.js";

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof Db>()),
  assertRunCanWriteHistory: vi.fn(async () => undefined),
  createThreadMessageInTransaction: vi.fn(async () => ({ id: "card" })),
  appendEventInTransaction: vi.fn(async () => ({ seq: 7 })),
}));

const SCHEDULED_PREFIX = "background-helper:scheduled:";
const SCHEDULED_HELPER = `${SCHEDULED_PREFIX}effect-0`;
const SCHEDULED_RESULT = "helper-result:scheduled:helper-0";

const START = {
  name: "scout",
  task: "compare the venues",
  instructions: "",
  modelProvider: "",
  modelId: "",
  executionId: "call-1",
  effectKey: "effect-1",
};

function providerIds(provider: unknown): string[] | null {
  if (typeof provider === "string") return [provider];
  if (provider && typeof provider === "object" && "in" in provider) {
    const ids = provider.in;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : null;
  }
  return null;
}

function profileRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "profile-1",
    spaceId: "space",
    userId: "user",
    name: "Venue scout",
    description: "Compares venues",
    instructions: "Always rank venues by price.",
    skills: ["Venue checklist"],
    toolScope: ["web", "read_file"],
    modelProvider: null,
    modelId: null,
    version: 3,
    source: "chief",
    useCount: 0,
    lastUsedAt: null,
    retiredAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

function harness(
  overrides: {
    trigger?: string;
    clientNonce?: string | null;
    offered?: { name: string; readOnly?: boolean }[];
    ownerWords?: string;
    threadBotId?: string | null;
    providers?: string[];
    profiles?: Record<string, unknown>[];
  } = {},
) {
  const createRun = vi.fn(async (_args: unknown) => ({ id: "helper-run" }));
  const credentials = (overrides.providers ?? []).map((provider) => ({
    id: `credential-${provider}`,
    userId: "user",
    provider,
    label: provider,
    secretId: `secret-${provider}`,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    defaultModel: null,
    thinkingLevel: null,
    userPreferences: [],
  }));
  const secrets = credentials.map((credential) => ({
    id: credential.secretId,
    ciphertext: credential.secretId,
  }));
  const tx = {
    $queryRaw: vi.fn(async () => []),
    steeringMessage: {
      findMany: vi.fn(async (_args: unknown): Promise<{ messageId: string }[]> => []),
    },
    message: {
      findFirst: vi.fn(async (): Promise<{ id: string } | null> => ({ id: "parent-card" })),
      findMany: vi.fn(async (_args: unknown): Promise<{ id: string; blocks: unknown[] }[]> => []),
    },
    thread: { create: vi.fn(async () => ({ id: "helper-thread" })) },
    task: { create: vi.fn(async (_args: unknown) => ({ id: "helper-task" })) },
    run: {
      findFirst: vi.fn(async () => null),
      count: vi.fn(async () => 0),
      create: createRun,
    },
    specialistProfile: { updateMany: vi.fn(async (_args: unknown) => ({ count: 1 })) },
  };
  const prisma = {
    $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    specialistProfile: {
      findMany: vi.fn(async () => overrides.profiles ?? []),
      findFirst: vi.fn(async () => overrides.profiles?.[0] ?? null),
    },
    thread: { findFirst: vi.fn(async () => ({ id: "chat", groupId: null })) },
    agentSkill: {
      findMany: vi.fn(async () => [
        {
          id: "skill-1",
          name: "Venue checklist",
          description: "What to check",
          content: "Check capacity, price and access.",
          source: "user",
        },
      ]),
    },
    userModelCredential: {
      findMany: vi.fn(async (args?: { where?: { provider?: unknown } }) => {
        const ids = providerIds(args?.where?.provider);
        if (!ids) return credentials;
        return credentials.filter((row) => ids.includes(row.provider));
      }),
      findFirst: vi.fn(async (args?: { where?: { provider?: unknown } }) => {
        const ids = providerIds(args?.where?.provider);
        if (!ids) return credentials[0] ?? null;
        return credentials.find((row) => ids.includes(row.provider)) ?? null;
      }),
    },
    userModelPreference: {
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async () => null),
    },
    aiDataDecline: {
      findMany: vi.fn(async (): Promise<{ recipientKey: string }[]> => []),
    },
    secret: {
      findMany: vi.fn(async () => secrets),
      findFirst: vi.fn(async (args?: { where?: { id?: string } }) => {
        return secrets.find((secret) => secret.id === args?.where?.id) ?? null;
      }),
    },
  };
  const enqueue = vi.fn(async () => undefined);
  const ctx = {
    deps: {
      prisma,
      events: { notify: vi.fn(async () => undefined) },
      jobs: { enqueue },
      secretStore: { load: vi.fn(async () => "fake-api-key") },
      billingEnabled: false,
    },
    run: {
      id: "run-1",
      spaceId: "space",
      userId: "user",
      trigger: overrides.trigger ?? "user",
      clientNonce: overrides.clientNonce ?? null,
    },
    runId: "run-1",
    source: { conversationThreadId: "chat" },
    tools: { offered: overrides.offered ?? [] },
    bot: { id: "bot" },
    secrets: [],
    trust: { loadOwnerWords: vi.fn(async () => overrides.ownerWords ?? "") },
    thread: {
      id: "chat",
      botId: overrides.threadBotId === undefined ? "bot" : overrides.threadBotId,
    },
  } as unknown as RunContext;
  return { ctx, prisma, createRun, enqueue, tx };
}

describe("starting a background helper", () => {
  it("starts one from the owner's own chat and queues its run", async () => {
    const h = harness();
    await expect(startBackgroundHelper(h.ctx, START)).resolves.toMatchObject({ ok: true });
    expect(h.createRun).toHaveBeenCalledWith({
      data: expect.objectContaining({
        threadId: "helper-thread",
        trigger: "helper",
        sourceMessageId: "card",
        status: "queued",
      }),
      select: { id: true },
    });
    expect(h.createRun.mock.calls[0]?.[0]).not.toHaveProperty("data.modelPinned");
    expect(h.enqueue).toHaveBeenCalledExactlyOnceWith(runContinueJob("helper-run"));
    // It takes the chat's lock, which a snapshot read can hold for a while.
    expect(h.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 20_000,
    });
  });

  describe("the owner's original request", () => {
    function runSubagent(h: ReturnType<typeof harness>) {
      const call = {
        name: "run_subagent",
        args: { name: "scout", task: START.task },
        executionId: "call-1",
        effectKey: "effect-1",
        finish: async (result: unknown) => result,
      } as unknown as ToolCall;
      return messagingTools.run_subagent!(h.ctx, call);
    }

    it("reaches the helper before the Chief's task when the owner's own turn started it", async () => {
      const h = harness({ ownerWords: "  Just check the first venue  " });
      await runSubagent(h);
      const prompt = String(
        (h.tx.task.create.mock.calls[0] as unknown as [{ data: { prompt: string } }])[0].data
          .prompt,
      );
      expect(prompt).toContain(
        ["<owner_request>", "Just check the first venue", "</owner_request>"].join("\n"),
      );
      expect(prompt.indexOf("<owner_request>")).toBeLessThan(prompt.indexOf(START.task));
      expect(prompt).toContain(`(not from the user):\n${START.task}`);
    });

    it("is not sent by a scheduled run that starts a helper, which has no turn from the owner", async () => {
      const h = harness({
        trigger: "routine",
        offered: [{ name: "recall_memory" }, { name: "run_subagent" }],
        ownerWords: "Run the weekly review",
      });
      await expect(runSubagent(h)).resolves.toMatchObject({ ok: true });
      const prompt = String(
        (h.tx.task.create.mock.calls[0] as unknown as [{ data: { prompt: string } }])[0].data
          .prompt,
      );
      expect(prompt).toContain("Nobody can answer questions");
      expect(prompt).not.toContain("owner_request");
      expect(prompt).not.toContain("Run the weekly review");
      expect(h.ctx.trust.loadOwnerWords).not.toHaveBeenCalled();
    });
  });

  it("preserves the source user's attachments on the independent run", async () => {
    const h = harness();
    h.ctx.run.sourceMessageId = "user-message";
    const file = {
      kind: "file",
      artifactId: "artifact-1",
      name: "notes.txt",
      mimeType: "text/plain",
      size: 12,
    };
    h.tx.steeringMessage.findMany.mockResolvedValue([{ messageId: "steering-message" }]);
    h.tx.message.findMany.mockResolvedValue([
      { id: "user-message", blocks: [{ kind: "text", text: "Summarize this" }, file] },
    ]);
    await startBackgroundHelper(h.ctx, START);
    expect(h.tx.steeringMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { runId: "run-1", claimedAt: { not: null } },
        select: { messageId: true },
      }),
    );
    expect(h.tx.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          threadId: "chat",
          role: "user",
          id: { in: ["user-message", "steering-message"] },
        }),
      }),
    );
    expect(createThreadMessageInTransaction).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        threadId: "helper-thread",
        runId: "helper-run",
        role: "user",
        blocks: [file],
        markUnread: false,
      }),
    );
  });

  it("keeps its card running when the turn that started it ends", async () => {
    const h = harness();
    await startBackgroundHelper(h.ctx, START);
    const [, input] = vi.mocked(createThreadMessageInTransaction).mock.lastCall!;
    const [, event] = vi.mocked(appendEventInTransaction).mock.lastCall!;
    // The turn's run.completed settles that turn's helper cards on every live client.
    const card = { id: "card", runId: input.runId, blocks: input.blocks };
    expect(settleRunSubagents([card], h.ctx.runId)).toEqual([card]);
    expect(event.runId).toBeUndefined();
  });

  it.each([{ threadBotId: null }, { trigger: "messaging" }])(
    "delegates from any chat surface",
    async (overrides) => {
      const h = harness(overrides);
      await expect(startBackgroundHelper(h.ctx, START)).resolves.toMatchObject({ ok: true });
      expect(h.createRun).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            delegatedFromRunId: "run-1",
            sourceMessageId: "card",
          }),
        }),
      );
    },
  );

  it("delegates again from the turn a specialist's report starts", async () => {
    const h = harness({ trigger: "helper_result" });
    await expect(startBackgroundHelper(h.ctx, START)).resolves.toMatchObject({ ok: true });
    expect(h.createRun).toHaveBeenCalled();
  });

  describe("a saved specialist handing off independent work", () => {
    function nested() {
      const h = harness({
        trigger: "helper",
        clientNonce: "background-helper:first",
        offered: [{ name: "run_subagent" }, { name: "web_fetch" }, { name: "send_email" }],
        profiles: [profileRow()],
      });
      h.ctx.thread.id = "parent-private";
      h.ctx.run.sourceMessageId = "parent-card";
      h.ctx.run.specialistProfileId = "profile-parent";
      return h;
    }
    const request = { ...START, name: "", specialist: "Venue scout" };

    it("shows the card in the Chief's conversation and keeps only common tools", async () => {
      const h = nested();
      await expect(startBackgroundHelper(h.ctx, request)).resolves.toMatchObject({ ok: true });
      expect(createThreadMessageInTransaction).toHaveBeenLastCalledWith(
        h.tx,
        expect.objectContaining({ threadId: "chat" }),
      );
      expect(h.createRun.mock.calls[0]?.[0]).toMatchObject({
        data: {
          delegatedFromRunId: "run-1",
          specialistProfileId: "profile-1",
          clientNonce: "nested-helper:effect-1",
          specialistToolScope: ["web_fetch"],
        },
      });
    });

    it("does not let a specialist ask itself again under another display name", async () => {
      const h = nested();
      h.ctx.run.specialistProfileId = "profile-1";
      await expect(
        startBackgroundHelper(h.ctx, { ...request, name: "Other" }),
      ).resolves.toHaveProperty("error");
      expect(h.createRun).not.toHaveBeenCalled();
    });

    it("blocks a third hop even if the runtime emits another delegation", async () => {
      const h = nested();
      h.ctx.run.clientNonce = "nested-helper:first";
      await expect(startBackgroundHelper(h.ctx, request)).resolves.toHaveProperty("error");
      expect(h.createRun).not.toHaveBeenCalled();
    });

    it("does not recreate a delegated card after the conversation was cleared", async () => {
      const h = nested();
      h.tx.message.findFirst.mockResolvedValue(null);
      await expect(startBackgroundHelper(h.ctx, request)).resolves.toHaveProperty("error");
      expect(h.createRun).not.toHaveBeenCalled();
    });
  });

  describe("an assigned routine", () => {
    const assignment = {
      ...START,
      name: "",
      specialistProfileId: "profile-1",
      cardTask: "Review",
      notify: false,
      task: "Private context",
    };

    it("starts the assigned webhook specialist by id without exposing the payload or consuming optional helper slots", async () => {
      const h = harness({
        trigger: "webhook",
        profiles: [profileRow({ name: "Renamed scout" })],
        offered: [{ name: "read_file" }, { name: "send_email" }],
      });
      h.ctx.run.specialistProfileId = "profile-1";
      h.ctx.run.routineId = "routine";
      h.tx.run.count.mockResolvedValue(10);
      await expect(startBackgroundHelper(h.ctx, assignment)).resolves.toMatchObject({
        ok: true,
        name: "Renamed scout",
      });
      expect(h.prisma.specialistProfile.findFirst).toHaveBeenCalledWith({
        where: { id: "profile-1", spaceId: "space", userId: "user", retiredAt: null },
      });
      expect(createThreadMessageInTransaction).toHaveBeenLastCalledWith(
        h.tx,
        expect.objectContaining({ blocks: [expect.objectContaining({ task: "Review" })] }),
      );
      expect(h.createRun.mock.calls[0]?.[0]).toMatchObject({
        data: {
          clientNonce: "background-helper:scheduled:assigned:quiet:effect-1",
          specialistToolScope: ["read_file"],
        },
      });
    });

    it("runs the assigned specialist on the model and effort selected by the routine", async () => {
      const h = harness({
        trigger: "routine",
        profiles: [profileRow({ modelProvider: "fixture", modelId: "profile" })],
      });
      const pin = {
        modelPinned: true,
        modelProvider: "fixture",
        modelId: "routine",
        thinkingLevel: "high",
      };
      Object.assign(h.ctx.run, pin, { specialistProfileId: "profile-1" });
      await startBackgroundHelper(h.ctx, assignment);
      expect(h.createRun.mock.calls[0]?.[0]).toMatchObject({ data: pin });
    });

    it("never falls back to unrestricted execution for a missing profile", async () => {
      const h = harness({ trigger: "routine" });
      h.ctx.run.specialistProfileId = "profile-1";
      await expect(startBackgroundHelper(h.ctx, assignment)).resolves.toHaveProperty("error");
      expect(h.createRun).not.toHaveBeenCalled();
    });

    it("does not let a model override a server assignment by name", async () => {
      const h = harness({ trigger: "routine", profiles: [profileRow()] });
      h.ctx.run.specialistProfileId = "assigned";
      await expect(
        startBackgroundHelper(h.ctx, { ...START, specialist: "Venue scout" }),
      ).resolves.toHaveProperty("error");
      expect(h.createRun).not.toHaveBeenCalled();
    });
  });

  it("signals the specialists list once the start commits", async () => {
    const h = harness();
    const publishSpaceChange = vi.fn(async () => undefined);
    Object.assign(h.ctx.deps.events, { publishSpaceChange });
    await startBackgroundHelper(h.ctx, START);
    expect(publishSpaceChange).toHaveBeenCalledExactlyOnceWith("space", "specialists");
  });

  it.each([
    ["another bot's request", { trigger: "bot_message" }],
    ["a specialist", { trigger: "helper" }],
    ["a specialist a scheduled run started", { trigger: "helper", clientNonce: SCHEDULED_HELPER }],
    ["the report of one", { trigger: "helper_result", clientNonce: SCHEDULED_RESULT }],
  ])("refuses to start one from %s", async (_label, overrides) => {
    const h = harness(overrides);
    await expect(startBackgroundHelper(h.ctx, START)).resolves.toEqual({
      error: expect.stringContaining("cannot delegate further"),
    });
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("runs up to eight specialists at once for a bot", async () => {
    const seven = harness();
    seven.tx.run.count.mockResolvedValue(7);
    await expect(startBackgroundHelper(seven.ctx, START)).resolves.toMatchObject({ ok: true });
    const eight = harness();
    eight.tx.run.count.mockResolvedValue(8);
    await expect(startBackgroundHelper(eight.ctx, START)).resolves.toEqual({
      error: expect.stringContaining("8 specialists are already working"),
    });
    expect(eight.createRun).not.toHaveBeenCalled();
  });

  it("inherits a model explicitly pinned on the parent run", async () => {
    const h = harness();
    Object.assign(h.ctx.run, { modelPinned: true, modelProvider: "fixture", modelId: "pinned" });
    await startBackgroundHelper(h.ctx, START);
    expect(h.createRun).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          modelProvider: "fixture",
          modelId: "pinned",
          modelPinned: true,
        }),
      }),
    );
  });

  describe("from a scheduled run", () => {
    const OFFERED = [
      { name: "recall_memory" },
      { name: "web_fetch" },
      { name: "write_file" },
      { name: "run_subagent" },
      { name: "ask_user" },
      { name: "mail_search_threads", readOnly: true },
      { name: "mail_send_message", readOnly: true },
    ];

    /** What the three kinds of count see, told apart by the filter each one asks with. */
    function counting(counts: { scheduled?: number; chat?: number; perRun?: number }) {
      return async ({ where }: { where: Record<string, unknown> }) => {
        if (where.delegatedFromRunId) return counts.perRun ?? 0;
        return "OR" in where ? (counts.chat ?? 0) : (counts.scheduled ?? 0);
      };
    }

    it("starts a read-only helper limited to what the run was offered", async () => {
      const h = harness({ trigger: "routine", offered: OFFERED });
      await expect(startBackgroundHelper(h.ctx, START)).resolves.toMatchObject({ ok: true });
      expect(h.createRun).toHaveBeenCalledWith({
        data: expect.objectContaining({
          trigger: "helper",
          delegatedFromRunId: "run-1",
          clientNonce: "background-helper:scheduled:effect-1",
          specialistToolScope: ["recall_memory", "web_fetch", "mail_search_threads"],
        }),
        select: { id: true },
      });
      expect(h.tx.task.create.mock.calls[0]?.[0]).toMatchObject({
        data: { prompt: expect.stringContaining("Nobody can answer questions") },
      });
    });

    it("narrows a saved specialist further, and never widens it", async () => {
      const h = harness({
        trigger: "routine",
        offered: OFFERED,
        profiles: [profileRow({ toolScope: ["web", "write_file"] })],
      });
      await startBackgroundHelper(h.ctx, { ...START, name: "", specialist: "venue scout" });
      expect(h.createRun).toHaveBeenCalledWith({
        data: expect.objectContaining({ specialistToolScope: ["web_fetch"] }),
        select: { id: true },
      });
    });

    it("refuses a fourth helper at once for the bot without queueing", async () => {
      const h = harness({ trigger: "routine", offered: OFFERED });
      h.tx.run.count.mockImplementation(counting({ scheduled: 3 }) as never);
      await expect(startBackgroundHelper(h.ctx, START)).resolves.toEqual({
        error: expect.stringContaining("cannot start more specialists"),
      });
      expect(h.createRun).not.toHaveBeenCalled();
      expect(h.enqueue).not.toHaveBeenCalled();
    });

    it("refuses a sixth helper from one run", async () => {
      const h = harness({ trigger: "routine", offered: OFFERED });
      h.tx.run.count.mockImplementation(counting({ perRun: 5 }) as never);
      await expect(startBackgroundHelper(h.ctx, START)).resolves.toMatchObject({
        error: expect.stringContaining("cannot start more specialists"),
      });
      expect(h.createRun).not.toHaveBeenCalled();
    });

    it("is not held up by the chat's helpers, and holds none of their slots", async () => {
      const scheduled = harness({ trigger: "routine", offered: OFFERED });
      scheduled.tx.run.count.mockImplementation(counting({ chat: 8 }) as never);
      await expect(startBackgroundHelper(scheduled.ctx, START)).resolves.toMatchObject({
        ok: true,
      });
      const chat = harness();
      chat.tx.run.count.mockImplementation(counting({ scheduled: 3, perRun: 5 }) as never);
      await expect(startBackgroundHelper(chat.ctx, START)).resolves.toMatchObject({ ok: true });
      // A chat helper whose nonce is missing still counts against the chat.
      expect(chat.tx.run.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          OR: [{ clientNonce: null }, { NOT: { clientNonce: { startsWith: SCHEDULED_PREFIX } } }],
        }),
      });
    });
  });

  describe("a saved specialist", () => {
    const SAVED = { ...START, name: "", specialist: "venue scout" };

    it("runs from its profile at the version it was read, and counts the use", async () => {
      const h = harness({ profiles: [profileRow()] });
      await expect(startBackgroundHelper(h.ctx, SAVED)).resolves.toMatchObject({
        ok: true,
        name: "Venue scout",
      });
      expect(h.tx.specialistProfile.updateMany).toHaveBeenCalledWith({
        where: { id: "profile-1", spaceId: "space", version: 3, retiredAt: null },
        data: { useCount: { increment: 1 }, lastUsedAt: expect.any(Date) },
      });
      expect(h.createRun).toHaveBeenCalledWith({
        data: expect.objectContaining({
          specialistProfileId: "profile-1",
          specialistProfileVersion: 3,
          specialistToolScope: ["web", "read_file"],
        }),
        select: { id: true },
      });
      const [{ data }] = h.tx.task.create.mock.calls[0] as unknown as [
        { data: { prompt: string } },
      ];
      expect(data.prompt).toContain("Always rank venues by price.");
      expect(data.prompt).toContain("Check capacity, price and access.");
      expect(data.prompt.startsWith("You are a background helper")).toBe(true);
    });

    it("starts nothing when the profile changed or was retired since it was read", async () => {
      const h = harness({ profiles: [profileRow()] });
      h.tx.specialistProfile.updateMany.mockResolvedValue({ count: 0 });
      await expect(startBackgroundHelper(h.ctx, SAVED)).resolves.toEqual({
        error: expect.stringContaining("changed or was retired"),
      });
      expect(h.createRun).not.toHaveBeenCalled();
      const missing = harness();
      await expect(startBackgroundHelper(missing.ctx, SAVED)).resolves.toEqual({
        error: expect.stringContaining("find_specialist"),
      });
      expect(missing.prisma.$transaction).not.toHaveBeenCalled();
    });

    it("prefers a model named in the call to its own, and falls back when its own is gone", async () => {
      const own = { modelProvider: "opencode-go", modelId: "claude-haiku-5-5" };
      const called = harness({
        providers: ["opencode-go", "opencode"],
        profiles: [profileRow(own)],
      });
      await startBackgroundHelper(called.ctx, {
        ...SAVED,
        modelProvider: "opencode",
        modelId: "gpt-5-5",
      });
      expect(called.createRun.mock.calls[0]?.[0]).toMatchObject({
        data: { modelProvider: "opencode", modelPinned: true },
      });
      const gone = harness({ profiles: [profileRow(own)] });
      await expect(startBackgroundHelper(gone.ctx, SAVED)).resolves.toMatchObject({
        ok: true,
        note: expect.stringContaining("saved model was not used"),
      });
      expect(gone.createRun.mock.calls[0]?.[0]).not.toHaveProperty("data.modelPinned");
    });
  });

  it("refuses a model whose provider the user declined in this Space", async () => {
    const h = harness({ providers: ["opencode-go"] });
    const declined = aiRecipient({ provider: "opencode-go", use: "model" })!;
    h.prisma.aiDataDecline.findMany.mockResolvedValue([{ recipientKey: declined.key }]);
    await expect(
      startBackgroundHelper(h.ctx, {
        ...START,
        modelProvider: "opencode-go",
        modelId: "claude-haiku-5-5",
      }),
    ).resolves.toEqual({ error: HELPER_MODEL_DECLINED });
    expect(h.createRun).not.toHaveBeenCalled();
  });

  it("pins the model it was asked for, and needs both halves of it", async () => {
    const h = harness({ providers: ["opencode-go"] });
    await expect(
      startBackgroundHelper(h.ctx, {
        ...START,
        modelProvider: "opencode-go",
        modelId: "claude-haiku-5-5",
      }),
    ).resolves.toEqual({ ok: true, name: "scout", note: startedNote("scout") });
    expect(h.createRun).toHaveBeenCalledWith({
      data: expect.objectContaining({
        modelProvider: "opencode-go",
        modelId: "claude-haiku-5-5",
        modelPinned: true,
      }),
      select: { id: true },
    });
    const half = harness();
    await expect(
      startBackgroundHelper(half.ctx, { ...START, modelProvider: "openai" }),
    ).resolves.toEqual({ error: "model_provider and model_id must both be set" });
    expect(half.prisma.$transaction).not.toHaveBeenCalled();
    expect(half.createRun).not.toHaveBeenCalled();
  });

  it("run-subagent-label-prefixed-pair starts pinned to the canonical provider and model", async () => {
    const h = harness({ providers: ["opencode-go"] });
    await expect(
      startBackgroundHelper(h.ctx, {
        ...START,
        modelProvider: "OpenCode Go",
        modelId: "opencode-go/claude-haiku-5-5",
      }),
    ).resolves.toEqual({ ok: true, name: "scout", note: startedNote("scout") });
    expect(h.createRun).toHaveBeenCalledWith({
      data: expect.objectContaining({
        modelProvider: "opencode-go",
        modelId: "claude-haiku-5-5",
        modelPinned: true,
      }),
      select: { id: true },
    });
    expect(h.enqueue).toHaveBeenCalledExactlyOnceWith(runContinueJob("helper-run"));
  });

  it("run-subagent-label-prefixed-pair trims the tool fields before pinning the canonical model", async () => {
    // The same model id is offered by two connected providers. Only the trimmed provider id
    // selects one of them.
    const h = harness({ providers: ["opencode", "opencode-go"] });
    const call = {
      name: "run_subagent",
      args: {
        name: "scout",
        task: "compare the venues",
        model_provider: "  opencode-go  ",
        model_id: "  claude-haiku-5-5  ",
      },
      executionId: "call-1",
      effectKey: "effect-1",
      finish: async (result: unknown) => result,
    } as unknown as ToolCall;
    await expect(messagingTools.run_subagent!(h.ctx, call)).resolves.toEqual({
      ok: true,
      name: "scout",
      note: startedNote("scout"),
    });
    expect(h.createRun).toHaveBeenCalledWith({
      data: expect.objectContaining({
        modelProvider: "opencode-go",
        modelId: "claude-haiku-5-5",
        modelPinned: true,
      }),
      select: { id: true },
    });
  });

  it("returns an error and starts nothing when the model pair cannot be resolved", async () => {
    const h = harness({ providers: ["opencode-go"] });
    await expect(
      startBackgroundHelper(h.ctx, {
        ...START,
        modelProvider: "not-a-provider",
        modelId: "nope",
      }),
    ).resolves.toEqual({
      error: 'No model matches "nope". The user can connect a model provider in Settings.',
    });
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(h.createRun).not.toHaveBeenCalled();
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  it("returns the connection error and starts nothing when resolve accepts a disconnected provider", async () => {
    const h = harness({ providers: ["opencode-go"] });
    await expect(
      startBackgroundHelper(h.ctx, { ...START, modelProvider: "openai", modelId: "gpt-x" }),
    ).resolves.toEqual({ error: "Connect that model provider first" });
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(h.createRun).not.toHaveBeenCalled();
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  it("describes model_provider as a provider id and model_id as an id or provider/id", () => {
    const tool = fleetTools.find((entry) => entry.name === "run_subagent");
    expect(tool?.inputSchema).toMatchObject({
      properties: {
        model_provider: {
          description: "Provider id (e.g. opencode-go). Set together with model_id.",
        },
        model_id: {
          description: "Model id or provider/id. Set together with model_provider.",
        },
      },
    });
  });
});

describe("returning a helper's outcome", () => {
  it("waits for the chat's lock with the thread-lock budget", async () => {
    const tx = {
      $queryRaw: vi.fn(async () => []),
      run: { updateMany: vi.fn(async () => ({ count: 0 })) },
    };
    const prisma = {
      message: { findUnique: vi.fn(async () => ({ threadId: "chat" })) },
      $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    };
    const run = { id: "helper-run", spaceId: "space", botId: "bot", userId: "user" };
    await returnHelperOutcome(
      { prisma, events: { notify: vi.fn() } } as never,
      { ...run, sourceMessageId: "card" },
      { status: "completed", text: "done" },
    );
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 20_000 });
  });
});

describe("passing a helper's result back in a shared space", () => {
  const promptOf = (h: { createTask: { mock: { calls: unknown[][] } } }) =>
    (h.createTask.mock.calls[0]![0] as { data: { prompt: string } }).data.prompt;

  // The bot was made by "creator"; "member" shares the space and started the helper.
  function shared(
    overrides: {
      member?: boolean;
      archived?: boolean;
      attachments?: unknown[];
      botKind?: string | null;
      /** The scheduled run that started the helper. */
      scheduledParent?: {
        clientNonce: string | null;
        specialistToolScope: unknown;
        status?: string;
        modelPinned?: boolean;
        modelProvider?: string;
        modelId?: string;
        thinkingLevel?: string;
      };
      assigned?: boolean;
      parentGone?: boolean;
      status?: "completed" | "failed";
      report?: unknown;
      resultSinceStart?: boolean;
    } = {},
  ) {
    const createRun = vi.fn(async (_args: unknown) => ({ id: "wake" }));
    const tx = {
      $queryRaw: vi.fn(async () => []),
      run: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        create: createRun,
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          where.id === "helper-run"
            ? {
                clientNonce: overrides.assigned
                  ? "background-helper:scheduled:assigned:quiet:run"
                  : overrides.scheduledParent
                    ? SCHEDULED_HELPER
                    : "background-helper:e",
                delegatedFromRunId: "parent-run",
              }
            : overrides.scheduledParent && overrides.parentGone !== true
              ? { id: "parent-run", ...overrides.scheduledParent }
              : null,
        ),
        findFirst: vi.fn(async () => (overrides.resultSinceStart ? { id: "other-result" } : null)),
      },
      message: {
        findMany: vi.fn(async () =>
          overrides.attachments ? [{ id: "helper-file", blocks: overrides.attachments }] : [],
        ),
        findFirst: vi.fn(async () => ({
          id: "card",
          threadId: "chat",
          createdAt: new Date(0),
          blocks: [
            {
              kind: "subagent",
              agentId: "call-1",
              name: "scout",
              task: "t",
              status: "running",
              ...(overrides.report ? { report: overrides.report } : {}),
            },
          ],
        })),
        update: vi.fn(async (_args: unknown) => ({})),
      },
      spaceMember: {
        findUnique: vi.fn(async () => (overrides.member === false ? null : { id: "membership" })),
      },
      bot: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
          overrides.archived ||
          (where.userId !== undefined && where.userId !== "creator") ||
          where.archivedAt !== null
            ? null
            : { id: "bot" },
        ),
      },
      task: { create: vi.fn(async (_args: unknown) => ({ id: "wake-task" })) },
    };
    const prisma = {
      message: { findUnique: vi.fn(async () => ({ threadId: "chat" })) },
      thread: {
        findUnique: vi.fn(async () => ({
          id: "chat",
          spaceId: "space",
          userId: "creator",
          botId: "bot",
          bot: { kind: overrides.botKind === undefined ? "chief" : overrides.botKind },
        })),
      },
      $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    };
    const enqueue = vi.fn(async () => undefined);
    const run = {
      id: "helper-run",
      spaceId: "space",
      botId: "bot",
      userId: "member",
      sourceMessageId: "card",
    };
    const publishSpaceChange = vi.fn(async () => undefined);
    const returned = returnHelperOutcome(
      {
        prisma,
        events: { notify: vi.fn(async () => undefined), publishSpaceChange },
        jobs: { enqueue },
      } as never,
      run,
      { status: overrides.status ?? "completed", text: "found three venues" },
    );
    return {
      tx,
      returned,
      createRun,
      enqueue,
      publishSpaceChange,
      createTask: tx.task.create,
      updateMessage: tx.message.update,
    };
  }

  it("returns attached files to the conversation under the result run", async () => {
    const file = {
      kind: "file",
      artifactId: "file-1",
      name: "notes.txt",
      mimeType: "text/plain",
      size: 12,
    };
    const h = shared({ attachments: [file] });
    await h.returned;
    expect(createThreadMessageInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ threadId: "chat", runId: "wake", blocks: [file] }),
    );
  });

  it("signals the specialists list that the report is in", async () => {
    const h = shared();
    await h.returned;
    expect(h.publishSpaceChange).toHaveBeenCalledExactlyOnceWith("space", "specialists");
  });

  it("brings it back for a member who did not make the bot, as their own turn", async () => {
    const h = shared();
    await h.returned;
    expect(h.createRun).toHaveBeenCalledWith({
      data: expect.objectContaining({
        threadId: "chat",
        userId: "member",
        trigger: "helper_result",
        clientNonce: "helper-result:helper-run",
      }),
      select: { id: true },
    });
    expect(h.enqueue).toHaveBeenCalledTimes(2);
    expect(h.enqueue).toHaveBeenCalledWith(runContinueJob("wake"));
    expect(h.enqueue).toHaveBeenCalledWith(optchatSummarizeJob("chat", "member"));
  });

  it("tells the Chief what a helper that needs the owner asked, from its recorded state", async () => {
    const h = shared({
      report: { state: "needs_input", summary: "Two venues fit.", question: "Which one?" },
    });
    await h.returned;
    const prompt = promptOf(h);
    expect(prompt).toContain('status="completed" state="needs_input"');
    expect(prompt).toContain("Question for the owner: Which one?");
  });

  it("settles the card as failed when the helper reports failure, and keeps what it recorded", async () => {
    const h = shared({ report: { state: "failed", summary: "No access." } });
    await h.returned;
    const saved = (h.updateMessage.mock.calls[0]![0] as { data: { blocks: unknown[] } }).data
      .blocks[0];
    expect(saved).toMatchObject({
      status: "failed",
      result: "found three venues",
      report: { state: "failed" },
    });
    expect(promptOf(h)).toContain('status="failed" state="failed"');
  });

  it("ignores a report left by a run that then failed", async () => {
    const h = shared({
      report: { state: "ready", summary: "Done." },
      status: "failed",
    });
    await h.returned;
    const saved = (h.updateMessage.mock.calls[0]![0] as { data: { blocks: unknown[] } }).data
      .blocks[0];
    expect((saved as { report?: unknown }).report).toBeUndefined();
    expect(promptOf(h)).not.toContain("state=");
  });

  it("wakes the Chief for a dropped report when another helper's result reached it meanwhile", async () => {
    const h = shared({
      report: { state: "dropped", summary: "Covered." },
      resultSinceStart: true,
    });
    await h.returned;
    expect(promptOf(h)).toContain('state="dropped"');
  });

  it("leaves a card in a thread that has no conversation log alone", async () => {
    const h = shared({ botKind: null });
    await h.returned;
    expect(h.enqueue).toHaveBeenCalledExactlyOnceWith(runContinueJob("wake"));
  });

  describe("a helper a scheduled run started", () => {
    const BRIEFING_SCOPE = ["recall_memory", "reflect_memory", "look_up_notes", "scratchpad_list"];

    it.each([
      [
        "a briefing",
        { clientNonce: "routine:1", specialistToolScope: BRIEFING_SCOPE },
        BRIEFING_SCOPE,
      ],
      [
        "a daily check-in",
        { clientNonce: "strategic-initiative:bot:1", specialistToolScope: null },
        [],
      ],
    ])("brings its report back no wider than %s", async (_label, scheduledParent, scope) => {
      const h = shared({ scheduledParent });
      await h.returned;
      expect(h.createRun).toHaveBeenCalledWith({
        data: expect.objectContaining({
          trigger: "helper_result",
          clientNonce: "helper-result:scheduled:helper-run",
          specialistToolScope: scope,
        }),
        select: { id: true },
      });
      expect(h.tx.task.create.mock.calls[0]?.[0]).toMatchObject({
        data: { prompt: expect.stringContaining("NO_RESPONSE") },
      });
    });

    it("brings the assigned specialist's failure to the Chief when it is the only result", async () => {
      const h = shared({
        scheduledParent: { clientNonce: "routine:1", specialistToolScope: null },
        assigned: true,
        status: "failed",
      });
      await h.returned;
      expect(h.createRun.mock.calls[0]?.[0]).toMatchObject({
        data: {
          trigger: "helper_result",
          clientNonce: "helper-result:scheduled:assigned:quiet:helper-run",
        },
      });
      expect(promptOf(h)).not.toContain("NO_RESPONSE");
    });

    it("uses the routine's selected model for presenting its specialist's report", async () => {
      const pin = {
        modelPinned: true,
        modelProvider: "fixture",
        modelId: "routine",
        thinkingLevel: "high",
      };
      const h = shared({
        scheduledParent: { clientNonce: "routine:1", specialistToolScope: null, ...pin },
        assigned: true,
      });
      await h.returned;
      expect(h.createRun.mock.calls[0]?.[0]).toMatchObject({ data: pin });
    });

    it("does not wake the Chief after a cancelled assignment", async () => {
      const h = shared({
        scheduledParent: {
          clientNonce: "routine:1",
          specialistToolScope: null,
          status: "cancelled",
        },
        assigned: true,
      });
      await h.returned;
      expect(h.createRun).not.toHaveBeenCalled();
    });

    it("leaves a plain routine's tools as they are", async () => {
      const h = shared({
        scheduledParent: { clientNonce: "routine:1", specialistToolScope: null },
      });
      await h.returned;
      expect(h.createRun.mock.calls[0]?.[0]).not.toHaveProperty("data.specialistToolScope");
    });

    it("reads a parent that is gone or unreadable as asking only", async () => {
      const gone = shared({
        scheduledParent: { clientNonce: "routine:1", specialistToolScope: null },
        parentGone: true,
      });
      await gone.returned;
      const broken = shared({
        scheduledParent: { clientNonce: "routine:1", specialistToolScope: { not: "a list" } },
      });
      await broken.returned;
      for (const h of [gone, broken])
        expect(h.createRun).toHaveBeenCalledWith({
          data: expect.objectContaining({ specialistToolScope: [] }),
          select: { id: true },
        });
    });

    it.each([
      ["dropped", { state: "dropped", summary: "Covered." }],
      ["failed", { state: "failed", summary: "No access." }],
    ])("only settles its card when it reported %s", async (_state, report) => {
      const h = shared({
        scheduledParent: { clientNonce: "routine:1", specialistToolScope: BRIEFING_SCOPE },
        report,
        resultSinceStart: true,
      });
      await h.returned;
      expect(h.createRun).not.toHaveBeenCalled();
    });

    it("keeps the scheduled follow-up's silence and scope when it reports blocked", async () => {
      const h = shared({
        scheduledParent: { clientNonce: "routine:1", specialistToolScope: BRIEFING_SCOPE },
        report: { state: "blocked", summary: "Login wall." },
      });
      await h.returned;
      expect(h.createRun).toHaveBeenCalledWith({
        data: expect.objectContaining({ specialistToolScope: BRIEFING_SCOPE }),
        select: { id: true },
      });
      const prompt = (h.tx.task.create.mock.calls[0]![0] as { data: { prompt: string } }).data
        .prompt;
      expect(prompt).toContain('state="blocked"');
      expect(prompt).toContain("NO_RESPONSE");
      expect(prompt).not.toContain("Ask the owner");
    });

    it("only settles its card when it failed, so the scheduled run's own output stands", async () => {
      const h = shared({
        scheduledParent: { clientNonce: "routine:1", specialistToolScope: BRIEFING_SCOPE },
        status: "failed",
      });
      await h.returned;
      expect(h.tx.message.update).toHaveBeenCalledOnce();
      expect(h.createRun).not.toHaveBeenCalled();
      expect(h.enqueue).not.toHaveBeenCalledWith(runContinueJob("wake"));
    });
  });

  it.each([
    ["the member has left the space", { member: false }],
    ["the bot is archived", { archived: true }],
    ["the helper reported its work dropped", { report: { state: "dropped", summary: "Covered." } }],
  ])("only settles the card when %s", async (_label, overrides) => {
    const h = shared(overrides);
    await h.returned;
    expect(h.updateMessage).toHaveBeenCalledOnce();
    expect(h.createRun).not.toHaveBeenCalled();
    // The settled card is still a message the conversation log needs to read.
    expect(h.enqueue).toHaveBeenCalledExactlyOnceWith(optchatSummarizeJob("chat", "member"));
  });
});

describe("recording a helper's report", () => {
  function card(status: "running" | "completed") {
    const tx = {
      $queryRaw: vi.fn(async () => []),
      message: {
        findFirst: vi.fn(async () => ({
          id: "card",
          blocks: [{ kind: "subagent", agentId: "call-1", name: "scout", task: "t", status }],
        })),
        update: vi.fn(async (_args: unknown) => ({})),
      },
    };
    const prisma = {
      message: { findUnique: vi.fn(async () => ({ threadId: "chat" })) },
      $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    };
    return { tx, prisma };
  }
  const report = { state: "blocked" as const, summary: "Login wall." };

  it("keeps the report on the running card, under the chat's lock", async () => {
    const { tx, prisma } = card("running");
    await expect(
      recordHelperReport({ prisma } as never, { sourceMessageId: "card" }, report),
    ).resolves.toBe(true);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.message.update).toHaveBeenCalledWith({
      where: { id: "card" },
      data: { blocks: [expect.objectContaining({ status: "running", report })] },
    });
  });

  it("leaves a card that already settled as it is", async () => {
    const { tx, prisma } = card("completed");
    await expect(
      recordHelperReport({ prisma } as never, { sourceMessageId: "card" }, report),
    ).resolves.toBe(false);
    expect(tx.message.update).not.toHaveBeenCalled();
  });
});
