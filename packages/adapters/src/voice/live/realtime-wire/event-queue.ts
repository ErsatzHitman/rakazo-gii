import { LiveVoiceError } from "@rakazo/adapter-kit";

const DEFAULT_CAPACITY = 2048;

/**
 * The event stream of one live session. Items pushed before iteration starts are buffered, one
 * consumer may iterate, and a consumer that falls too far behind fails the session.
 */
export class LiveEventQueue<T> implements AsyncIterable<T> {
  private readonly items: T[] = [];
  private waiting: ((result: IteratorResult<T>) => void) | undefined;
  private ended = false;
  private iterated = false;

  constructor(private readonly capacity = DEFAULT_CAPACITY) {}

  /** Throws LiveVoiceError("protocol") when the buffer is full. */
  push(item: T): void {
    if (this.ended) return;
    const waiting = this.waiting;
    if (waiting) {
      this.waiting = undefined;
      waiting({ value: item, done: false });
      return;
    }
    if (this.items.length >= this.capacity) {
      throw new LiveVoiceError("protocol", "The live event stream overflowed.");
    }
    this.items.push(item);
  }

  /** The consumer receives what is already buffered, then finishes. */
  end(): void {
    this.ended = true;
    const waiting = this.waiting;
    this.waiting = undefined;
    waiting?.({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    if (this.iterated) throw new Error("A live event stream has one consumer.");
    this.iterated = true;
    return {
      next: () => {
        if (this.items.length > 0)
          return Promise.resolve({ value: this.items.shift() as T, done: false });
        if (this.ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise<IteratorResult<T>>((resolve) => {
          this.waiting = resolve;
        });
      },
      return: () => {
        this.items.length = 0;
        this.end();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
