import { replaceSmallest } from "./heap.ts";
import type { Failure } from "./types.ts";

/** What `serve` returns when the request was turned away. */
export const FULL = -1;

export type Window = Pick<Failure, "at" | "mode" | "until">;

/**
 * A server with a fixed number of slots and a first-come, first-served queue.
 * Start and finish times are known as soon as a request arrives, so requests
 * need no events of their own. That is what makes the engine fast.
 */
export class Target {
  /** When each slot is next free. Kept as a heap. */
  private readonly free: Float64Array;
  /** When each waiting request will start. A ring, in order. */
  private readonly starts: Float64Array;
  private first = 0;
  private waiting = 0;
  private readonly failures: Window[];
  private readonly queue: number;
  /** The failure in progress, if any. */
  down: Window | null = null;

  constructor(slots: number, queue: number, failures: Window[]) {
    this.free = new Float64Array(slots);
    this.starts = new Float64Array(queue);
    this.queue = queue;
    this.failures = failures;
  }

  /** The failure that will cut off work in progress, if one is coming. */
  get next(): Window | undefined {
    return this.failures[0];
  }

  fail(): void {
    this.down = this.failures.shift() ?? null;
  }

  /** Comes back empty: whatever it was working on is gone. */
  recover(at: number): void {
    this.down = null;
    this.free.fill(at);
    this.waiting = 0;
  }

  /**
   * Returns the finish time, or FULL. `hold` is how long the slot stays busy,
   * which differs from the service time when only a sample is simulated.
   */
  serve(now: number, serviceTime: number, hold: number): number {
    while (this.waiting > 0 && (this.starts[this.first] as number) <= now) {
      this.first = this.first + 1 === this.queue ? 0 : this.first + 1;
      this.waiting--;
    }
    let start = this.free[0] as number;
    if (start <= now) {
      start = now;
    } else {
      if (this.waiting === this.queue) return FULL;
      const slot = this.first + this.waiting;
      this.starts[slot >= this.queue ? slot - this.queue : slot] = start;
      this.waiting++;
    }
    replaceSmallest(this.free, this.free.length, start + hold);
    return start + serviceTime;
  }
}
