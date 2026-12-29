import type { Usage } from "@loadbeam/engine/cost/bill.ts";
import type { Prices } from "@loadbeam/engine/cost/prices.ts";
import type { Goal } from "@loadbeam/engine/engine/goal.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import type { Result, Scenario, Stack } from "@loadbeam/engine/engine/types.ts";
import type { Counts } from "@loadbeam/engine/scenarios/failures.ts";
import { type Fix, suggestFix } from "@loadbeam/engine/scenarios/fixes.ts";
import { failuresFor, type Own } from "@loadbeam/engine/scenarios/own.ts";

/** Everything here is copied between threads, so it holds no functions. */
interface Question {
  stack: Stack;
  scenario: Scenario;
  failure: string;
  /** What was broken by hand, when that is the failure. */
  own: Own | null;
  /** How many targets, zones or regions each counted failure breaks. */
  counts: Counts;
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
  /** Only the regions the fix can use, so the worker loads no price file. */
  prices: Prices;
}

export type Job = RunJob | FixJob;
export type Answer =
  | { kind: "run"; result: Result }
  | { kind: "fix"; fix: Fix | null }
  | { kind: "error"; message: string };

export function work(job: Job): Answer {
  try {
    const build = (on: Stack) =>
      failuresFor(job.failure, job.own, on, job.counts);
    if (job.kind === "fix") {
      const question = { ...job, build, uniform: true };
      return { kind: "fix", fix: suggestFix(question) };
    }
    const { stack, scenario, sampleLimit } = job;
    const failures = build(stack);
    const result = simulate({ ...scenario, failures }, stack, sampleLimit);
    return { kind: "run", result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "error", message };
  }
}
