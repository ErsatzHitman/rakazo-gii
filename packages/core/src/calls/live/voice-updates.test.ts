import type { MessageBlock } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type {
  LiveThreadMessage,
  LiveThreadRun,
  LiveThreadSnapshot,
} from "../../threads/thread-snapshot-events.js";
import { createVoiceUpdateLedger, VOICE_UPDATE_MAX_CHARS, voiceUpdates } from "./voice-updates.js";

const CALL = "call-1";
const message = (
  id: string,
  role: "user" | "bot",
  blocks: MessageBlock[],
  extra: Partial<LiveThreadMessage> = {},
): LiveThreadMessage => ({ id, role, blocks, runId: "run-1", ...extra });
const userTurn = message("u1", "user", [{ kind: "text", text: "look into pricing" }], {
  callId: CALL,
  seq: 1,
});
const snapshot = (
  status: string,
  messages: LiveThreadMessage[] = [],
  extra: Partial<LiveThreadSnapshot> = {},
): LiveThreadSnapshot => ({
  threadId: "t",
  olderCursor: null,
  messages: [userTurn, ...messages],
  run: { id: "run-1", status } as LiveThreadRun,
  ...extra,
});
const options = (sinceSeq = 1) => ({ callId: CALL, sinceSeq, ledger: createVoiceUpdateLedger() });

const approval: MessageBlock = {
  kind: "ask",
  text: "Send the email to Sam?",
  status: "pending",
  approvalEffectId: "effect-1",
  actions: [
    { id: "allow", label: "Allow" },
    { id: "deny", label: "Deny" },
  ],
};
const secret: MessageBlock = {
  kind: "ask",
  text: "Enter the code 424242",
  input: "secret",
  status: "pending",
};

describe("voiceUpdates", () => {
  it("tells a new result once, however often the same snapshots come back", () => {
    const o = options();
    const before = snapshot("running");
    const after = snapshot("completed", [
      message("b1", "bot", [{ kind: "text", text: "Pricing starts at ten dollars." }], { seq: 2 }),
    ]);
    const first = voiceUpdates(before, after, o);
    expect(first).toEqual([
      expect.objectContaining({
        kind: "result",
        text: "Pricing starts at ten dollars.",
        speak: true,
      }),
    ]);
    expect(voiceUpdates(before, after, o)).toEqual([]);
    expect(voiceUpdates(after, after, o)).toEqual([]);
  });

  it("recomputes from the snapshot after a reconnect without repeating what was told", () => {
    const ledger = createVoiceUpdateLedger();
    const result = message("b1", "bot", [{ kind: "text", text: "Done." }], { seq: 2 });
    expect(
      voiceUpdates(snapshot("running"), snapshot("completed", [result]), {
        callId: CALL,
        sinceSeq: 1,
        ledger,
      }),
    ).toHaveLength(1);
    // The stream restarts: no previous snapshot, same ledger.
    expect(
      voiceUpdates(null, snapshot("completed", [result]), { callId: CALL, sinceSeq: 1, ledger }),
    ).toEqual([]);
  });

  it("says nothing about what the thread held when the session began", () => {
    const o = options();
    const old = message("b0", "bot", [{ kind: "text", text: "Earlier answer." }], { seq: 1 });
    const failed = snapshot("failed", [old]);
    const first = voiceUpdates(null, failed, o);
    expect(first).toEqual([]);
    // The next snapshot still holds it: already told, not new.
    expect(voiceUpdates(failed, snapshot("failed", [old]), o)).toEqual([]);
  });

  it("skips bot messages at or below sinceSeq", () => {
    const old = message("b0", "bot", [{ kind: "text", text: "Earlier answer." }], { seq: 5 });
    expect(voiceUpdates(snapshot("running"), snapshot("completed", [old]), options(5))).toEqual([]);
  });

  it("reads a waiting plain ask, with its choices as spoken options", () => {
    const ask: MessageBlock = {
      kind: "ask",
      text: "Which city?",
      status: "pending",
      actions: [
        { id: "ber", label: "Berlin" },
        { id: "par", label: "Paris" },
      ],
    };
    const [update] = voiceUpdates(
      snapshot("running"),
      snapshot("waiting_input", [message("a1", "bot", [ask])]),
      options(),
    );
    expect(update).toMatchObject({ kind: "ask", runId: "run-1", speak: true });
    expect(update?.text).toBe("Which city? Options: Berlin, Paris.");
  });

  it("still reports an ask that was already waiting when the stream restarted, once", () => {
    const o = options();
    const ask = message("a1", "bot", [{ kind: "ask", text: "Which city?", status: "pending" }]);
    const waiting = snapshot("waiting_input", [ask]);
    expect(voiceUpdates(null, waiting, o)).toEqual([expect.objectContaining({ kind: "ask" })]);
    expect(voiceUpdates(waiting, waiting, o)).toEqual([]);
  });

  it.each([
    ["an approval ask", approval],
    ["a secret ask", secret],
  ])("sends %s to the screen with none of its text", (_name, block) => {
    const updates = voiceUpdates(
      snapshot("running"),
      snapshot("waiting_input", [message("a1", "bot", [block])]),
      options(),
    );
    expect(updates).toEqual([
      expect.objectContaining({ kind: "screen", text: "This needs you on screen." }),
    ]);
    expect(JSON.stringify(updates)).not.toMatch(/424242|Sam|code/);
  });

  it("sends a computer takeover to the screen", () => {
    expect(voiceUpdates(snapshot("running"), snapshot("waiting_takeover"), options())).toEqual([
      expect.objectContaining({ kind: "screen", text: "This needs you on screen." }),
    ]);
  });

  it("sends an instruction change proposal to the screen, not to voice", () => {
    const proposal: MessageBlock = {
      kind: "ask",
      text: "Change my instructions?",
      status: "pending",
      instructionUpdate: { botId: "b", before: "a", after: "b", reason: "r" },
    };
    expect(
      voiceUpdates(
        snapshot("running"),
        snapshot("waiting_input", [message("a1", "bot", [proposal])]),
        options(),
      ),
    ).toEqual([expect.objectContaining({ kind: "screen" })]);
  });

  it("caps a long result and points at the chat", () => {
    const long = "word ".repeat(600);
    const [update] = voiceUpdates(
      snapshot("running"),
      snapshot("completed", [message("b1", "bot", [{ kind: "text", text: long }], { seq: 2 })]),
      options(),
    );
    expect(update?.text.length).toBeLessThanOrEqual(VOICE_UPDATE_MAX_CHARS);
    expect(update?.text.length).toBeGreaterThan(VOICE_UPDATE_MAX_CHARS - 40);
    expect(update?.text.endsWith("The rest is in the chat.")).toBe(true);
  });

  it("puts a failure ahead of a result and a result ahead of status", () => {
    const result = message("b1", "bot", [{ kind: "text", text: "Partial findings." }], { seq: 2 });
    const failed = voiceUpdates(snapshot("running"), snapshot("failed", [result]), options());
    expect(failed.map((update) => update.kind)).toEqual(["failure", "result"]);
  });

  it("never reads cards, files, apps or credentials", () => {
    const blocks: MessageBlock[] = [
      { kind: "card", lines: [{ k: "Card", v: "4242 4242 4242 4242" }] },
      { kind: "file", name: "plan.pdf" } as unknown as MessageBlock,
      { kind: "app", name: "Dashboard" } as unknown as MessageBlock,
      { kind: "connect", name: "Mail" } as unknown as MessageBlock,
    ];
    const updates = voiceUpdates(
      snapshot("running"),
      snapshot("completed", [message("b1", "bot", blocks, { seq: 2 })]),
      options(),
    );
    expect(updates).toEqual([]);
  });

  it("ignores runs the call did not start", () => {
    const other = message("b9", "bot", [{ kind: "text", text: "Someone else's answer." }], {
      runId: "run-9",
      seq: 9,
    });
    expect(voiceUpdates(snapshot("running"), snapshot("running", [other]), options())).toEqual([
      expect.objectContaining({ kind: "heartbeat" }),
    ]);
  });

  it("ignores a user message from another call", () => {
    const next = snapshot("completed", [
      message("b1", "bot", [{ kind: "text", text: "Done." }], { seq: 2 }),
    ]);
    next.messages[0] = { ...userTurn, callId: "call-2" };
    expect(voiceUpdates(snapshot("running"), next, options())).toEqual([]);
  });

  describe("status", () => {
    const live = (blocks: MessageBlock[]) => message("progress:run-1", "bot", blocks);

    it("gives the latest progress text in one short line", () => {
      const text = "Reading the pricing page and comparing every plan against the last quarter";
      const [update] = voiceUpdates(
        snapshot("running"),
        snapshot("running", [live([{ kind: "progress", text }])]),
        options(),
      );
      expect(update).toMatchObject({ kind: "status", speak: true });
      expect(update?.text.length).toBeLessThanOrEqual(61);
      expect(update?.text.endsWith("…")).toBe(true);
      expect(text.startsWith(update?.text.slice(0, -1) ?? "?")).toBe(true);
    });

    it("reads a tool step label and a helper's progress", () => {
      const steps = snapshot("running", [
        live([{ kind: "steps", steps: [{ label: "Searching the web", count: 1 }] }]),
      ]);
      expect(voiceUpdates(snapshot("running"), steps, options())[0]?.text).toBe(
        "Searching the web",
      );
      const helper = snapshot("running", [
        message("subagent:h1", "bot", [
          {
            kind: "subagent",
            agentId: "h1",
            name: "Helper",
            task: "t",
            status: "running",
            progress: "Checking invoices",
          },
        ]),
      ]);
      expect(voiceUpdates(snapshot("running"), helper, options())[0]?.text).toBe(
        "Checking invoices",
      );
    });

    it("repeats nothing while the text is unchanged and speaks again when it changes", () => {
      const o = options();
      const one = snapshot("running", [live([{ kind: "progress", text: "Step one" }])]);
      const two = snapshot("running", [live([{ kind: "progress", text: "Step two" }])]);
      expect(voiceUpdates(snapshot("running"), one, o)).toHaveLength(1);
      expect(voiceUpdates(one, one, o)).toEqual([]);
      expect(voiceUpdates(one, two, o)).toEqual([expect.objectContaining({ text: "Step two" })]);
    });

    it("gives only a silent heartbeat when a working run has no status text", () => {
      expect(voiceUpdates(snapshot("running"), snapshot("running"), options())).toEqual([
        expect.objectContaining({ kind: "heartbeat", speak: false }),
      ]);
    });

    it("gives no status line to a run that is waiting or finished", () => {
      const stale = [live([{ kind: "progress", text: "Still going" }])];
      expect(voiceUpdates(snapshot("running"), snapshot("completed", stale), options())).toEqual(
        [],
      );
    });
  });
});
