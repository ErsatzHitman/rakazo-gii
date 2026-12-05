import { createSpaceForMember, recordAuditEvent, SpaceLimitError } from "@rakazo/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { archiveSpawnedBot } from "../../bots/child-bots.js";
import { recordHelperReport } from "../../tasks/background-helpers.js";
import { publishMessage } from "../assembly/run-messages.js";
import { fleetTools } from "./run-tools-fleet.js";
import { SELF_ARCHIVED_NOTE } from "./run-tools-fleet.prompt.js";

// Creating a Space needs its tables; what this file checks is what the tool reports about it.
vi.mock("@rakazo/db", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createSpaceForMember: vi.fn(async (_prisma: unknown, input: { name: string }) => ({
    id: "space-2",
    name: input.name,
  })),
  recordAuditEvent: vi.fn(async () => undefined),
}));

function fakeRun() {
  const publishRosterChange = vi.fn(async () => undefined);
  const ctx = {
    deps: { prisma: {}, events: { publishRosterChange } },
    run: {
      id: "run-1",
      userId: "user-1",
      spaceId: "space-1",
      botId: "bot-1",
      threadId: "thread-1",
    },
    bot: { id: "bot-1", name: "Helper" },
  };
  const call = (args: Record<string, unknown>) =>
    fleetTools.create_space!(
      ctx as never,
      {
        name: "create_space",
        args,
        executionId: "call-1",
        finish: async (result: unknown) => result,
      } as never,
    );
  return { publishRosterChange, call };
}

vi.mock("../../bots/child-bots.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  archiveSpawnedBot: vi.fn(),
}));
vi.mock("../../tasks/background-helpers.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordHelperReport: vi.fn(async () => true),
}));
vi.mock("../assembly/run-messages.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  publishMessage: vi.fn(async () => undefined),
}));

beforeEach(() => {
  vi.mocked(recordAuditEvent).mockClear();
});

describe("create_space", () => {
  it("records the creation and tells the member's apps to re-read their Space list", async () => {
    const { publishRosterChange, call } = fakeRun();
    await expect(call({ name: "Support" })).resolves.toEqual({
      ok: true,
      spaceId: "space-2",
      name: "Support",
    });
    expect(recordAuditEvent).toHaveBeenCalledExactlyOnceWith({
      action: "space.created",
      actor: { type: "bot", id: "bot-1", label: "Helper" },
      spaceId: "space-2",
      target: { type: "space", id: "space-2", label: "Support" },
      runId: "run-1",
      threadId: "thread-1",
    });
    expect(publishRosterChange).toHaveBeenCalledExactlyOnceWith({ userIds: ["user-1"] });
  });

  it("records nothing when the Space is refused", async () => {
    const { publishRosterChange, call } = fakeRun();
    vi.mocked(createSpaceForMember).mockRejectedValueOnce(new SpaceLimitError());
    await expect(call({ name: "Support" })).resolves.toHaveProperty("error");
    expect(recordAuditEvent).not.toHaveBeenCalled();
    expect(publishRosterChange).not.toHaveBeenCalled();
  });
});

describe("archive_bot", () => {
  function archive(botId: string) {
    vi.mocked(archiveSpawnedBot).mockResolvedValueOnce({ ok: true, botId, name: "Scout" });
    const append = vi.fn(async () => undefined);
    const ctx = {
      deps: { prisma: {}, events: { append } },
      run: { id: "run-1", userId: "user-1", spaceId: "space-1", botId: "bot-1" },
      bot: { id: "bot-1", name: "Scout" },
      thread: { id: "thread-1" },
      context: {},
      state: {} as { selfArchived?: true },
    };
    const result = fleetTools.archive_bot!(
      ctx as never,
      {
        name: "archive_bot",
        args: { confirm_name: "Scout" },
        executionId: "call-1",
        finish: async (value: unknown) => value,
        persistEffectResult: async () => true,
      } as never,
    );
    return { result, append, state: ctx.state };
  }

  it("archives the asking bot itself and tells it to finish its reply", async () => {
    const { result, state } = archive("bot-1");
    await expect(result).resolves.toEqual({
      ok: true,
      botId: "bot-1",
      name: "Scout",
      note: SELF_ARCHIVED_NOTE,
    });
    expect(archiveSpawnedBot).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ spawnedByBotId: "bot-1", runId: "run-1" }),
      expect.anything(),
    );
    expect(publishMessage).toHaveBeenCalled();
    expect(state.selfArchived).toBe(true);
  });

  it("reports another bot's archive without the note", async () => {
    const { result, state } = archive("peer-1");
    await expect(result).resolves.toEqual({
      ok: true,
      botId: "peer-1",
      name: "Scout",
    });
    expect(state.selfArchived).toBeUndefined();
  });
});

describe("report_outcome", () => {
  function report(args: Record<string, unknown>, run: Record<string, unknown> = {}) {
    vi.mocked(recordHelperReport).mockClear();
    const ctx = {
      deps: { prisma: {} },
      run: { trigger: "helper", sourceMessageId: "card-1", ...run },
      secrets: ["hunter2"],
    };
    return fleetTools.report_outcome!(
      ctx as never,
      {
        name: "report_outcome",
        args,
        executionId: "call-1",
        finish: async (value: unknown) => value,
      } as never,
    );
  }

  it("records the report on the helper's card, with secrets redacted", async () => {
    await expect(
      report({ state: "needs_input", summary: "Token hunter2 expired.", question: "Renew it?" }),
    ).resolves.toMatchObject({ ok: true });
    expect(recordHelperReport).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ sourceMessageId: "card-1" }),
      { state: "needs_input", summary: "Token [redacted] expired.", question: "Renew it?" },
    );
  });

  it("drops a question that is not what the helper stopped on", async () => {
    await report({ state: "ready", summary: "Done.", question: "Anything else?" });
    expect(recordHelperReport).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.anything(),
      {
        state: "ready",
        summary: "Done.",
      },
    );
  });

  it.each([
    ["needs_input without a question", { state: "needs_input", summary: "Stuck." }, {}],
    [
      "needs_input from a scheduled helper, which nobody can answer",
      { state: "needs_input", summary: "Stuck.", question: "Which one?" },
      { clientNonce: "background-helper:scheduled:parent" },
    ],
    [
      "a run that is not a background helper",
      { state: "ready", summary: "Done." },
      { trigger: "user" },
    ],
  ])("records nothing for %s", async (_label, args, run) => {
    await expect(report(args, run)).resolves.toHaveProperty("error");
    expect(recordHelperReport).not.toHaveBeenCalled();
  });
});
