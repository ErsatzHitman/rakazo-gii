import { LiveVoiceError } from "@rakazo/adapter-kit";
import { describe, expect, it } from "vitest";
import { LiveEventQueue } from "./event-queue.js";

async function drain<T>(queue: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of queue) items.push(item);
  return items;
}

describe("LiveEventQueue", () => {
  it("buffers events pushed before iteration and finishes at end()", async () => {
    const queue = new LiveEventQueue<number>();
    queue.push(1);
    queue.push(2);
    queue.end();
    expect(await drain(queue)).toEqual([1, 2]);
  });

  it("wakes a waiting consumer and ends it", async () => {
    const queue = new LiveEventQueue<number>();
    const consumed = drain(queue);
    queue.push(1);
    queue.end();
    expect(await consumed).toEqual([1]);
  });

  it("allows one consumer", () => {
    const queue = new LiveEventQueue<number>();
    queue[Symbol.asyncIterator]();
    expect(() => queue[Symbol.asyncIterator]()).toThrow();
  });

  it("fails the session with a protocol error when the buffer is full", () => {
    const queue = new LiveEventQueue<number>(2);
    queue.push(1);
    queue.push(2);
    expect(() => queue.push(3)).toThrow(expect.objectContaining({ code: "protocol" }));
    expect(() => queue.push(3)).toThrow(LiveVoiceError);
  });
});
