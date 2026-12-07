import type { MessageBlock } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type { CallThread } from "../call-session.js";
import { liveThreadState } from "./live-call-state.js";

const approval: MessageBlock = {
  kind: "ask",
  text: "Send the email?",
  status: "pending",
  approvalEffectId: "effect-1",
  actions: [
    { id: "allow", label: "Allow" },
    { id: "deny", label: "Deny" },
  ],
};
const secret: MessageBlock = { kind: "ask", text: "Code?", input: "secret", status: "pending" };

const thread = (
  runs: { id: string; status: string }[],
  messages: CallThread["messages"] = [],
): CallThread => ({ run: runs[0] ?? null, activeRuns: runs, messages });

describe("liveThreadState", () => {
  it("is idle with no thread or no active run", () => {
    expect(liveThreadState(null)).toEqual({
      work: "idle",
      secretPending: false,
      approvalPending: false,
    });
    expect(liveThreadState(thread([{ id: "r", status: "completed" }])).work).toBe("idle");
  });

  it.each(["queued", "leased", "running"])("works while a run is %s", (status) => {
    expect(liveThreadState(thread([{ id: "r", status }])).work).toBe("working");
  });

  it.each(["waiting_input", "waiting_takeover"])(
    "awaits the person while a run is %s",
    (status) => {
      expect(liveThreadState(thread([{ id: "r", status }])).work).toBe("awaiting");
    },
  );

  it("awaits when any active run waits, even if the shown run works", () => {
    const state = liveThreadState(
      thread([
        { id: "r1", status: "running" },
        { id: "r2", status: "waiting_input" },
      ]),
    );
    expect(state.work).toBe("awaiting");
  });

  it("reads the single run when the thread lists no active runs", () => {
    expect(liveThreadState({ run: { id: "r", status: "running" }, messages: [] }).work).toBe(
      "working",
    );
  });

  it("flags a pending secret ask and a pending approval separately", () => {
    const waiting = [{ id: "r", status: "waiting_input" }];
    expect(
      liveThreadState(thread(waiting, [{ id: "m", runId: "r", blocks: [secret] }])),
    ).toMatchObject({
      secretPending: true,
      approvalPending: false,
    });
    expect(
      liveThreadState(thread(waiting, [{ id: "m", runId: "r", blocks: [approval] }])),
    ).toMatchObject({
      secretPending: false,
      approvalPending: true,
    });
  });
});
