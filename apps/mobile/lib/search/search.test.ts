import type { SearchHit } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { mobileSearchDestination } from "./search-destination.js";

describe("mobileSearchDestination", () => {
  const base = {
    botId: "bot-1",
    botName: "Chief of Staff",
    title: "Result",
    snippet: "match",
  } as const;

  it("opens a conversation hit on the conversation, at the newest message", () => {
    const hit: SearchHit = {
      ...base,
      kind: "conversation",
      messageId: "older-reply",
      seq: 2,
    };
    expect(mobileSearchDestination(hit)).toEqual({ pathname: "/", params: {} });
  });

  it("opens message matches in the conversation at that message", () => {
    const hit: SearchHit = { ...base, kind: "message", messageId: "message-1", seq: 4 };
    expect(mobileSearchDestination(hit)).toEqual({
      pathname: "/",
      params: { messageId: "message-1" },
    });
  });

  it("opens routine matches on the routine detail screen", () => {
    const hit: SearchHit = { ...base, kind: "routine", routineId: "routine-1" };
    expect(mobileSearchDestination(hit)).toEqual({
      pathname: "/routine",
      params: { botId: "bot-1", botName: "Chief of Staff", routineId: "routine-1" },
    });
  });
});
