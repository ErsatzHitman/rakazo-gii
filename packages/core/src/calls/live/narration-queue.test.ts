import type { NarrationKind } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { NarrationQueue } from "./narration-queue.js";
import type { VoiceUpdate } from "./voice-updates.js";

function setup() {
  let clock = 1_000_000;
  const queue = new NarrationQueue({ now: () => clock });
  return {
    queue,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const update = (
  kind: NarrationKind,
  text: string,
  extra: Partial<VoiceUpdate> = {},
): VoiceUpdate => ({
  key: `run-1:${kind}:${text}`,
  kind,
  text,
  runId: "run-1",
  speak: true,
  ...extra,
});

describe("NarrationQueue", () => {
  it("speaks failures, asks and screens before results, and results before status", () => {
    const { queue, advance } = setup();
    queue.noteDelegateAck();
    advance(9000);
    queue.offer(update("status", "Working"));
    queue.offer(update("result", "Done."));
    queue.offer(update("screen", "This needs you on screen."));
    queue.offer(update("failure", "Failed"));
    expect(queue.take()?.kind).toBe("screen");
    expect(queue.take()?.kind).toBe("failure");
    expect(queue.take()?.kind).toBe("result");
    expect(queue.take()).toBeUndefined();
  });

  it("holds spoken items while anyone talks, and lets an urgent one go after three seconds", () => {
    const { queue, advance } = setup();
    queue.setSpeech({ user: true, assistant: false });
    queue.offer(update("result", "Done."));
    queue.offer(update("ask", "Which city?"));
    expect(queue.take()).toBeUndefined();
    advance(2999);
    expect(queue.take()).toBeUndefined();
    advance(1);
    expect(queue.take()?.kind).toBe("ask");
    // The result keeps waiting for a gap however long it takes.
    advance(60_000);
    expect(queue.take()).toBeUndefined();
    queue.setSpeech({ user: false, assistant: false });
    expect(queue.take()?.kind).toBe("result");
  });

  describe("status", () => {
    it("waits eight seconds after the delegate ack, then at least ten between lines", () => {
      const { queue, advance } = setup();
      queue.noteDelegateAck();
      queue.offer(update("status", "Step one"));
      advance(7999);
      expect(queue.take()).toBeUndefined();
      advance(1);
      expect(queue.take()?.text).toBe("Step one");
      queue.offer(update("status", "Step two"));
      advance(9999);
      expect(queue.take()).toBeUndefined();
      advance(1);
      expect(queue.take()?.text).toBe("Step two");
    });

    it("says at most three per run and keeps the rest silent", () => {
      const { queue, advance } = setup();
      queue.noteDelegateAck();
      for (const step of ["one", "two", "three"]) {
        advance(10_000);
        queue.offer(update("status", step));
        expect(queue.take()?.text).toBe(step);
      }
      advance(10_000);
      queue.offer(update("status", "four"));
      expect(queue.take()).toBeUndefined();
      expect(queue.nextDueInMs()).toBeUndefined();
    });

    it("skips a line that says what the last spoken one said", () => {
      const { queue, advance } = setup();
      queue.noteDelegateAck();
      advance(8000);
      queue.offer(update("status", "Reading"));
      expect(queue.take()).toBeDefined();
      advance(10_000);
      queue.offer(update("status", "Reading", { key: "run-1:status:again" }));
      expect(queue.take()).toBeUndefined();
    });

    it("keeps only the latest pending line", () => {
      const { queue, advance } = setup();
      queue.noteDelegateAck();
      queue.offer(update("status", "Older"));
      queue.offer(update("status", "Newer"));
      advance(8000);
      expect(queue.take()?.text).toBe("Newer");
      expect(queue.take()).toBeUndefined();
    });

    it.each(["result", "ask", "screen", "failure"] as const)("is dropped by a %s", (kind) => {
      const { queue, advance } = setup();
      queue.noteDelegateAck();
      queue.offer(update("status", "Working"));
      queue.offer(update(kind, "Something that matters"));
      advance(20_000);
      expect(queue.take()?.kind).toBe(kind);
      expect(queue.take()).toBeUndefined();
    });

    it("stops once the run is no longer working and starts again when it is", () => {
      const { queue, advance } = setup();
      queue.noteDelegateAck();
      queue.offer(update("status", "Working"));
      queue.setRunWorking(false);
      queue.offer(update("status", "Still working", { key: "k2" }));
      advance(20_000);
      expect(queue.take()).toBeUndefined();
      queue.setRunWorking(true);
      queue.offer(update("status", "Back to it", { key: "k3" }));
      expect(queue.take()?.text).toBe("Back to it");
    });

    it("never speaks a heartbeat", () => {
      const { queue, advance } = setup();
      queue.offer(update("heartbeat", "Running", { speak: false }));
      queue.offer(update("heartbeat", "Running again"));
      advance(60_000);
      expect(queue.take()).toBeUndefined();
      expect(queue.nextDueInMs()).toBeUndefined();
    });
  });

  it("hush drops the pending status and keeps an unspoken result", () => {
    const { queue, advance } = setup();
    queue.noteDelegateAck();
    queue.offer(update("status", "Working"));
    queue.offer(update("result", "Done."));
    queue.hush();
    advance(20_000);
    expect(queue.take()?.text).toBe("Done.");
    expect(queue.take()).toBeUndefined();
  });

  it("clear empties everything", () => {
    const { queue, advance } = setup();
    queue.offer(update("result", "Done."));
    queue.offer(update("status", "Working"));
    queue.clear();
    advance(20_000);
    expect(queue.take()).toBeUndefined();
    expect(queue.nextDueInMs()).toBeUndefined();
  });

  it("sends the same key once", () => {
    const { queue } = setup();
    queue.offer(update("result", "Done.", { key: "same" }));
    queue.offer(update("result", "Done.", { key: "same" }));
    expect(queue.take()).toBeDefined();
    expect(queue.take()).toBeUndefined();
    queue.offer(update("result", "Done.", { key: "same" }));
    expect(queue.take()).toBeUndefined();
  });

  describe("nextDueInMs", () => {
    it("is undefined with nothing pending and 0 for an item that can go now", () => {
      const { queue } = setup();
      expect(queue.nextDueInMs()).toBeUndefined();
      queue.offer(update("result", "Done."));
      expect(queue.nextDueInMs()).toBe(0);
    });

    it("counts down to an urgent item's three seconds while someone talks", () => {
      const { queue, advance } = setup();
      queue.setSpeech({ user: false, assistant: true });
      queue.offer(update("failure", "Failed"));
      advance(1000);
      expect(queue.nextDueInMs()).toBe(2000);
    });

    it("waits for the talk to stop rather than guessing for a result", () => {
      const { queue } = setup();
      queue.setSpeech({ user: true, assistant: false });
      queue.offer(update("result", "Done."));
      expect(queue.nextDueInMs()).toBeUndefined();
    });

    it("counts down to the first status line", () => {
      const { queue, advance } = setup();
      queue.noteDelegateAck();
      queue.offer(update("status", "Working"));
      advance(3000);
      expect(queue.nextDueInMs()).toBe(5000);
    });
  });
});
