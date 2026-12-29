import { replaceSmallest } from "./heap.ts";
import type { Reason } from "./types.ts";

/** What `serve` returns when the request was turned away. */
const FULL = -1;

export interface Window {
  at: number;
  until?: number | undefined;
  mode: "refuse" | "hang";
  /** Stopped or terminated, which EC2 health checks see. */
  off?: boolean;
}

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
  /** Above 1, every new request takes this many times longer. */
  pace = 1;
  /** Slot-seconds of work accepted since this was last reset. */
  busy = 0;

  constructor(slots: number, queue: number, failures: Window[]) {
    this.free = new Float64Array(slots);
    this.starts = new Float64Array(queue);
    this.queue = queue;
    this.failures = failures;
  }

  get slots(): number {
    return this.free.length;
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
  private serve(now: number, serviceTime: number, hold: number): number {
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
    this.busy += hold;
    return start + serviceTime;
  }

  /** Why the last `attempt` failed, or null. A field, to avoid an object each. */
  reason: Reason | null = null;

  /** Sends one request. Returns when the caller learns how it ended. */
  attempt(
    now: number,
    serviceTime: number,
    hold: number,
    connectBy: number,
    answerBy: number,
  ): number {
    if (this.down) {
      const refused = this.down.mode === "refuse";
      this.reason = refused ? "refused" : "timedOut";
      return refused ? now : connectBy;
    }
    const finish = this.serve(now, serviceTime * this.pace, hold * this.pace);
    if (finish === FULL) {
      this.reason = "targetFull";
      return now;
    }
    const crash = this.failures[0];
    const cutOff = crash !== undefined && finish > crash.at;
    if (cutOff && crash.mode === "refuse" && crash.at <= answerBy) {
      // A dying process closes its connections, so the caller hears at once.
      this.reason = "refused";
      return crash.at;
    }
    if (cutOff || finish > answerBy) {
      this.reason = "timedOut";
      return answerBy;
    }
    this.reason = null;
    return finish;
  }
}
