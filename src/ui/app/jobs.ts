import type { Usage } from "../../cost/bill.ts";
import type { Prices } from "../../cost/prices.ts";
import type { Goal } from "../../engine/goal.ts";
import { simulate } from "../../engine/simulate.ts";
import type { Result, Scenario, Stack } from "../../engine/types.ts";
import { type Fix, suggestFix } from "../../scenarios/fixes.ts";
import { failuresFor, type Own } from "../../scenarios/own.ts";

/** Everything here is copied between threads, so it holds no functions. */
interface Question {
  stack: Stack;
  scenario: Scenario;
  failure: string;
  /** What was broken by hand, when that is the failure. */
  own: Own | null;
  /** The region "Lose a region" takes down, or null for the main one. */
  lost: string | null;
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
      failuresFor(job.failure, job.own, on, job.lost);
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
