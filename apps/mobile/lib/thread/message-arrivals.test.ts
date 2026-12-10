import { describe, expect, it } from "vitest";
import { observeLatestMessage } from "./message-arrivals";

describe("message entrances", () => {
  it("opens on existing history without animating it", () => {
    expect(observeLatestMessage(null, "chat", 4, true).entering).toBeNull();
  });

  it("admits the first message in an empty chat and each subsequent sequence", () => {
    const empty = observeLatestMessage(null, "chat", 0, true);
    const first = observeLatestMessage(empty, "chat", 1, true);
    expect(first.entering).toBe(1);
    expect(observeLatestMessage(first, "chat", 2, true).entering).toBe(2);
  });

  it("does not replay a displayed sequence after confirmation or remount", () => {
    const displayed = { threadId: "chat", through: 3, entering: null };
    expect(observeLatestMessage(displayed, "chat", 3, true)).toBe(displayed);
  });

  it("starts with the new thread's own sequence when switching chats", () => {
    const old = observeLatestMessage(null, "first", 2, true);
    expect(observeLatestMessage(old, "second", 6, true).entering).toBeNull();
  });

  it("keeps messages received while viewing history still on return", () => {
    const old = observeLatestMessage(null, "chat", 5, true);
    const history = observeLatestMessage(old, "chat", 7, false);
    expect(observeLatestMessage(history, "chat", 7, true).entering).toBeNull();
  });
});
