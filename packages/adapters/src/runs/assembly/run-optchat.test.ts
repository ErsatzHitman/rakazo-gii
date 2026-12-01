import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { userTurnInstructions } from "./run-instructions.prompt.js";
import { optchatRunOf, ownTurnStartSeq } from "./run-optchat.js";
import { optchatIdentityInstruction, optchatViewInstruction } from "./run-optchat.prompt.js";

const chatThread = {
  id: "thread-1",
  botId: "bot-1",
  bot: { kind: "chief" },
  groupId: null,
  externalConversationId: null,
};
const base = {
  run: { trigger: "user", botId: "bot-1", sourceMessageId: "message-3" },
  conversationRun: { trigger: "user" },
  followUpFromUser: false,
  conversationThread: chatThread,
  readsAppConversation: true,
};

describe("which runs remember their conversation as a view", () => {
  it("gives a member's turns in the Chief of Staff's own chat the view of that chat, in a shared space too", () => {
    for (const trigger of ["user", "call_end"])
      expect(
        optchatRunOf({ ...base, run: { ...base.run, trigger }, conversationRun: { trigger } }),
      ).toEqual({ role: "chief", threadId: "thread-1" });
    // A steering continuation is a turn like any other, started by the message it answers.
    expect(
      optchatRunOf({
        ...base,
        run: { ...base.run, trigger: "follow_up" },
        conversationRun: { trigger: "follow_up" },
        followUpFromUser: true,
      }),
    ).toMatchObject({ role: "chief" });
  });

  it("gives the result of a specialist the chat that started it", () => {
    expect(
      optchatRunOf({
        ...base,
        run: { ...base.run, trigger: "helper_result", sourceMessageId: null },
      }),
    ).toEqual({ role: "chief", threadId: "thread-1" });
  });

  it("gives a specialist its parent chat, ending at the card that started it", () => {
    expect(
      optchatRunOf({
        ...base,
        run: { trigger: "helper", botId: "bot-1", sourceMessageId: "card-1" },
      }),
    ).toEqual({ role: "specialist", threadId: "thread-1", cardMessageId: "card-1" });
    expect(
      optchatRunOf({
        ...base,
        run: { trigger: "helper", botId: "bot-1", sourceMessageId: null },
      }),
    ).toBeUndefined();
  });

  it.each([
    [
      "a run for someone else, in a connected chat or a routine with its owner's computer",
      { readsAppConversation: false },
    ],
    [
      "a routine, which reads only what its owner wrote",
      { conversationRun: { trigger: "routine" } },
    ],
    ["a webhook", { conversationRun: { trigger: "webhook" } }],
    ["a creation intro, which reads no history", { conversationRun: { trigger: "created" } }],
    ["a connected chat's message", { conversationRun: { trigger: "messaging" } }],
    ["a follow-up the bot wrote itself", { conversationRun: { trigger: "follow_up" } }],
    ["a group chat", { conversationThread: { ...chatThread, groupId: "group-1" } }],
    [
      "a connected chat's thread",
      { conversationThread: { ...chatThread, externalConversationId: "external-1" } },
    ],
    ["a thread that is not the bot's own", { conversationThread: { ...chatThread, botId: null } }],
    [
      "a bot's chat that is not the Chief of Staff's",
      { conversationThread: { ...chatThread, bot: { kind: null } } },
    ],
    ["another bot's chat", { conversationThread: { ...chatThread, botId: "bot-2" } }],
  ])("keeps replaying history for %s", (_name, change) => {
    expect(optchatRunOf({ ...base, ...change })).toBeUndefined();
  });
});

describe("where a turn's own messages start", () => {
  const message = (id: string, seq: number, waiting = false) => ({
    id,
    seq,
    steeringMessages: waiting ? [{ id: `steering-${id}` }] : [],
  });
  const turn = { runId: "run-1", sourceMessageId: "m3", nextMessageSeq: 6 };
  const prisma = (joined: string[] = []) => {
    const findMany = vi.fn(async () => joined.map((messageId) => ({ messageId })));
    return { client: { steeringMessage: { findMany } } as unknown as PrismaClient, findMany };
  };

  it("is the message that started the turn", async () => {
    const { client, findMany } = prisma();
    const recent = [message("m3", 3), message("m2", 2), message("m1", 1)];
    expect(await ownTurnStartSeq(client, turn, recent)).toBe(3);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("is the end of the chat for a turn no message started", async () => {
    const { client } = prisma();
    expect(
      await ownTurnStartSeq(client, { ...turn, sourceMessageId: null }, [message("m1", 1)]),
    ).toBe(6);
  });

  it("never reaches a message that waits for its own run", async () => {
    const { client } = prisma();
    const recent = [message("m5", 5, true), message("m4", 4, true), message("m3", 3)];
    expect(await ownTurnStartSeq(client, turn, recent)).toBe(3);
    expect(await ownTurnStartSeq(client, { ...turn, sourceMessageId: null }, recent)).toBe(4);
  });

  it("keeps messages that joined the turn out of the view, and still starts at its message", async () => {
    const { client } = prisma(["m4"]);
    expect(await ownTurnStartSeq(client, turn, [message("m4", 4), message("m3", 3)])).toBe(3);
  });

  it("reaches the end of the chat when a reply came after the message, which only a view can tell", async () => {
    const { client } = prisma();
    const recent = [message("reply", 4), message("m3", 3), message("m2", 2)];
    expect(await ownTurnStartSeq(client, turn, recent)).toBe(6);
    const waiting = [message("m5", 5, true), ...recent];
    expect(await ownTurnStartSeq(client, turn, waiting)).toBe(5);
  });
});

describe("what a run that remembers its conversation is told", () => {
  const instructions = (role: "chief" | "specialist") =>
    userTurnInstructions({
      botInstructions: "",
      groupContext: undefined,
      messagingContext: undefined,
      redactedMemoryContext: undefined,
      redactedScratchpadContext: undefined,
      hasHistoricalContext: false,
      historyRetrievalEnabled: true,
      computerInstruction: "",
      pageBrowserAllowed: true,
      workspaceInstruction: "",
      agentEnvironmentInstruction: undefined,
      botDirectory: "Teammates: Ada",
      pluginLine: undefined,
      agentSkillsLine: undefined,
      taughtSkillsLine: undefined,
      replyGuidance: "",
      offeredFleetTools: ["list_fleet", "create_group"],
      backgroundHelpersAllowed: true,
      optchat: role,
    })
      .filter(Boolean)
      .join("\n\n");

  it.each(["chief", "specialist"] as const)(
    "explains the view and drops what has no use in it, as a %s",
    (role) => {
      const text = instructions(role);
      expect(text).toContain(optchatViewInstruction(role));
      expect(text).toContain("zoom");
      for (const dead of [
        "search_history",
        "read_history",
        "Teammates: Ada",
        "list_fleet",
        "spawn_bot",
        "archive_bot",
        "message_bot",
        "handoff_to_bot",
        "A bot and a subagent are different",
      ])
        expect(text, dead).not.toContain(dead);
    },
  );

  it("makes the chief a delegating Chief of Staff, and says when it cannot delegate", () => {
    const delegating = optchatIdentityInstruction("chief", {
      delegates: true,
      ownInstructions: "",
    });
    expect(delegating).toContain("Chief of Staff");
    expect(delegating).toContain("run_subagent");
    expect(delegating).toContain("never wait for them or poll");
    expect(
      optchatIdentityInstruction("chief", { delegates: false, ownInstructions: "" }),
    ).not.toContain("run_subagent");
    expect(
      optchatIdentityInstruction("chief", { delegates: true, ownInstructions: " Be brief. " }),
    ).toMatch(/standing instructions:\nBe brief\.$/);
  });

  it("adds the specialist decision rule only where the saved specialists can be used", () => {
    const base = optchatIdentityInstruction("chief", { delegates: true, ownInstructions: "" });
    const withSpecialists = optchatIdentityInstruction("chief", {
      delegates: true,
      specialists: true,
      ownInstructions: "",
    });
    expect(withSpecialists.startsWith(base)).toBe(true);
    expect(withSpecialists).toContain("find_specialist");
    expect(
      optchatIdentityInstruction("chief", {
        delegates: false,
        specialists: true,
        ownInstructions: "",
      }),
    ).not.toContain("find_specialist");
  });

  it("keeps what varies per run out of the prompt", () => {
    const all = [
      optchatViewInstruction("chief"),
      optchatViewInstruction("specialist"),
      optchatIdentityInstruction("chief", { delegates: true, ownInstructions: "" }),
      optchatIdentityInstruction("specialist", { delegates: false, ownInstructions: "" }),
    ].join("\n");
    expect(all).not.toMatch(/\d{4}-\d{2}-\d{2}|message-\d|thread-\d/);
  });
});
