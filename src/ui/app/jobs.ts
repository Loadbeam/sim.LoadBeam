import type { Usage } from "../../cost/bill.ts";
import type { Goal } from "../../engine/goal.ts";
import { simulate } from "../../engine/simulate.ts";
import type { Result, Scenario, Stack } from "../../engine/types.ts";
import { FAILURES } from "../../scenarios/failures.ts";
import { type Fix, suggestFix } from "../../scenarios/fixes.ts";
import { AWS_PRICES } from "../../vendors/aws-prices.ts";

/** Everything here is copied between threads, so it holds no functions. */
interface Question {
  stack: Stack;
  scenario: Scenario;
  failure: string;
}

export interface RunJob extends Question {
  kind: "run";
  /** Fewer requests for a quick answer while something is being dragged. */
  sampleLimit: number;
}

export interface FixJob extends Question {
  kind: "fix";
  instanceType: string;
  goal: Goal;
  usage: Usage;
  spareRegion: string | null;
}

export type Job = RunJob | FixJob;
export type Answer =
  | { kind: "run"; result: Result }
  | { kind: "fix"; fix: Fix | null }
  | { kind: "error"; message: string };

export function work(job: Job): Answer {
  try {
    const failure = FAILURES.find(({ id }) => id === job.failure);
    if (!failure) throw new Error(`Unknown failure "${job.failure}".`);
    if (job.kind === "fix") {
      const question = { ...job, failure, prices: AWS_PRICES, uniform: true };
      return { kind: "fix", fix: suggestFix(question) };
    }
    const { stack, scenario, sampleLimit } = job;
    const failures = [failure.build(stack)];
    const result = simulate({ ...scenario, failures }, stack, sampleLimit);
    return { kind: "run", result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "error", message };
  }
}
