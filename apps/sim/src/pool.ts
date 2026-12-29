import type { Answer, Job } from "./jobs.ts";

/** The parts of a Worker the pool uses, so that tests can stand in for one. */
export interface Thread {
  postMessage(job: Job): void;
  onmessage: ((event: MessageEvent<Answer>) => void) | null;
  terminate(): void;
}

/** Most urgent first. A new batch replaces the last one of the same kind. */
export type Lane = "drag" | "runs" | "fix";
const LANES: readonly Lane[] = ["drag", "runs", "fix"];

interface Batch {
  waiting: { job: Job; done: (answer: Answer) => void }[];
  running: Set<Thread>;
}

/**
 * Shares jobs between a few workers. Answers to a replaced batch are dropped,
 * so results never arrive out of order.
 */
export class Pool {
  private readonly create: () => Thread;
  private readonly idle: Thread[];
  private readonly all: Set<Thread>;
  private readonly batches = new Map<Lane, Batch>();

  constructor(create: () => Thread, size: number) {
    this.create = create;
    this.idle = Array.from({ length: size }, create);
    this.all = new Set(this.idle);
  }

  /** Runs jobs in order. An empty list cancels what the lane was doing. */
  submit(lane: Lane, jobs: Batch["waiting"]): void {
    // A search for a fix takes seconds, and a worker cannot be interrupted. So
    // it is replaced, or it would hold up whoever comes next.
    if (lane === "fix") {
      for (const thread of this.batches.get(lane)?.running ?? []) {
        thread.terminate();
        this.all.delete(thread);
        const fresh = this.create();
        this.all.add(fresh);
        this.idle.push(fresh);
      }
    }
    this.batches.set(lane, { waiting: [...jobs], running: new Set() });
    this.next();
  }

  close(): void {
    this.batches.clear();
    for (const thread of this.all) thread.terminate();
  }

  private next(): void {
    for (const lane of LANES) {
      const batch = this.batches.get(lane);
      while (batch && batch.waiting.length > 0) {
        const thread = this.idle.pop();
        if (!thread) return;
        const { job, done } = batch.waiting.shift() as Batch["waiting"][number];
        batch.running.add(thread);
        thread.onmessage = ({ data }) => {
          batch.running.delete(thread);
          this.idle.push(thread);
          if (this.batches.get(lane) === batch) done(data);
          this.next();
        };
        thread.postMessage(job);
      }
    }
  }
}
