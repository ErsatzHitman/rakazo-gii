import { describe, expect, it } from "vitest";
import type { MobileMessage } from "../api/mobile-types";
import { messageRowLayout } from "./message-row-layout";

const layout = (blocks: MobileMessage["blocks"]) =>
  messageRowLayout(blocks, { inGroup: false, columnWidth: 390 });

describe("messageRowLayout", () => {
  it("lets a message from another bot span the column so its line centers", () => {
    const row = layout([
      { kind: "bot_message_received", fromBotId: "b", fromBotName: "Research", text: "Done" },
    ]);
    expect(row.width).toBe("100%");
    expect(row.menuFullWidth).toBe(true);
  });

  it("gives tool activity the full column even when the finished reply is short", () => {
    const row = layout([
      { kind: "steps", steps: [{ label: "List files", count: 1 }], durationMs: 1200 },
      { kind: "text", text: "Done." },
    ]);
    expect(row.width).toBe("100%");
    expect(row.menuFullWidth).toBe(true);
  });

  it("keeps an ordinary text bubble to its content", () => {
    expect(layout([{ kind: "text", text: "Hi" }]).menuFullWidth).toBe(false);
  });
});
