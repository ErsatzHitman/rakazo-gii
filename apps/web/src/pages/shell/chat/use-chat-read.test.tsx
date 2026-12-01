// @vitest-environment jsdom
import type { Bot } from "@rakazo/contracts";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { useChatRead } from "./use-chat-read";

type Request = {
  kind: "markRead" | "markUnread";
  input: { botId?: string; messageId?: string };
  resolve: () => void;
  reject: (error: Error) => void;
};

const botA = { id: "bot-a", unread: true } as Bot;
const botB = { id: "bot-b", unread: false } as Bot;

let requests: Request[];
let focused: boolean;
let root: Root;
let latest: {
  read: ReturnType<typeof useChatRead>;
  bots: Bot[];
};

function request(kind: Request["kind"]) {
  return (input: Request["input"]) =>
    new Promise((resolve, reject) => {
      requests.push({
        kind,
        input,
        resolve: () => resolve(kind === "markRead" ? { unreadAfterSeq: 5 } : {}),
        reject,
      });
    });
}

const rpc = {
  threads: { markRead: request("markRead"), markUnread: request("markUnread") },
} as unknown as ReturnType<typeof createSpaceRpc>;

function Harness({ active }: { active?: Bot }) {
  const [bots, setBots] = useState([botA, botB]);
  const read = useChatRead({ rpc, active, setBots });
  latest = { read, bots };
  return null;
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

async function open(chat: { active?: Bot }) {
  act(() => root.render(<Harness {...chat} />));
  await flush();
}

async function settle(index: number) {
  await flush();
  requests[index]!.resolve();
  await flush();
}

async function focus() {
  act(() => window.dispatchEvent(new Event("focus")));
  await flush();
}

const sent = () => requests.map(({ kind, input }) => [kind, input.botId]);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  requests = [];
  focused = true;
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useChatRead automatic reads", () => {
  it("reads an open bot and clears its unread flag", async () => {
    await open({ active: botA });
    expect(sent()).toEqual([["markRead", "bot-a"]]);
    await settle(0);
    expect(latest.bots.find((bot) => bot.id === "bot-a")?.unread).toBe(false);
    expect(latest.read.unreadAfterSeq).toBe(5);
  });

  it("skips a queued bot read once the window loses focus", async () => {
    await open({ active: botA });
    await focus();
    focused = false;
    await settle(0);
    expect(sent()).toEqual([["markRead", "bot-a"]]);
  });

  it("skips a queued bot read once the user opens another chat", async () => {
    await open({ active: botA });
    await focus();
    await open({ active: botB });
    await settle(0);
    expect(sent()).toEqual([
      ["markRead", "bot-a"],
      ["markRead", "bot-b"],
    ]);
  });
});

describe("useChatRead Mark as Unread", () => {
  it("queues a bot's unread write behind its read and skips reads queued before the hold", async () => {
    await open({ active: botA });
    await focus();
    const unread = latest.read.markBotUnread("bot-a", "message-1");
    await flush();
    expect(sent()).toEqual([["markRead", "bot-a"]]);

    await settle(0);
    expect(sent()).toEqual([
      ["markRead", "bot-a"],
      ["markUnread", "bot-a"],
    ]);
    await settle(1);
    await act(() => unread);
    expect(latest.bots.find((bot) => bot.id === "bot-a")?.unread).toBe(true);
    expect(latest.read.markedUnreadMessageId).toBe("message-1");
  });

  it("never lets an automatic read's answer clear the hold; opening the chat again does", async () => {
    await open({ active: botA });
    const unread = latest.read.markBotUnread("bot-a");
    await settle(0);
    await settle(1);
    await act(() => unread);
    expect(latest.bots.find((bot) => bot.id === "bot-a")?.unread).toBe(true);

    await focus();
    expect(sent()).toHaveLength(2);

    await open({ active: botB });
    await open({ active: botA });
    expect(sent().at(-1)).toEqual(["markRead", "bot-a"]);
  });
});
