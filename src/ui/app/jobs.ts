import type { Usage } from "../../cost/bill.ts";
import type { Goal } from "../../engine/goal.ts";
import { simulate } from "../../engine/simulate.ts";
import type { Result, Scenario, Stack } from "../../engine/types.ts";
import { type Fix, suggestFix } from "../../scenarios/fixes.ts";
import { failuresFor, type Own } from "../../scenarios/own.ts";
import { AWS_PRICES } from "../../vendors/aws-prices.ts";

/** Everything here is copied between threads, so it holds no functions. */
interface Question {
  stack: Stack;
  scenario: Scenario;
  failure: string;
  /** What was broken by hand, when that is the failure. */
  own: Own | null;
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
    const build = (on: Stack) => failuresFor(job.failure, job.own, on);
    if (job.kind === "fix") {
      const question = { ...job, build, prices: AWS_PRICES, uniform: true };
      return { kind: "fix", fix: suggestFix(question) };
    }
    const { stack, scenario, sampleLimit } = job;
    const failures = build(stack);
    const result = simulate({ ...scenario, failures }, stack, sampleLimit);
    const cannotHappen =
      failures.length === 0
        ? "This stack has nothing in the places you broke."
        : result.cannotHappen;
    return { kind: "run", result: { ...result, cannotHappen } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "error", message };
  }
}
