import { judge } from "@loadbeam/cockpit/judge.ts";
import { INITIAL } from "@loadbeam/cockpit/state.ts";
import { type Bill, bill } from "@loadbeam/engine/cost/bill.ts";
import type { Verdict } from "@loadbeam/engine/engine/goal.ts";
import { SAMPLE_LIMIT } from "@loadbeam/engine/engine/simulate.ts";
import type { Result } from "@loadbeam/engine/engine/types.ts";
import { listed, OWN } from "@loadbeam/engine/scenarios/own.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";
import type { Shared } from "@loadbeam/engine/scenarios/share.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { useEffect, useState } from "react";
import type { Answer, RunJob } from "./jobs.ts";
import { type Results, SIDES, type Side } from "./use-results.ts";

/** What Finish needs to show a run that has already finished. */
export interface Sample {
  shared: Shared;
  results: Results;
  verdicts: Record<Side, Record<string, Verdict>>;
  bills: Record<Side, Bill>;
}

/** The first example, every built-in failure tested, opening on its own. */
const FAILURE = "region";
const TESTS = listed().filter((id) => id !== OWN);
const plan = INITIAL.plan;

const billOf = (setup: Setup): Bill =>
  bill(
    buildStack(setup),
    setup.instanceType,
    buildUsage(plan.load),
    AWS_PRICES,
  );

function sampleOf(found: Results): Sample {
  const verdictOf = (side: Side) =>
    Object.fromEntries(
      TESTS.map((id) => [id, judge(found[side][id] as Result, plan)]),
    );
  return {
    shared: { ...plan, failure: FAILURE, tests: TESTS },
    results: found,
    verdicts: { today: verdictOf("today"), proposed: verdictOf("proposed") },
    bills: { today: billOf(plan.today), proposed: billOf(plan.proposed) },
  };
}

/**
 * Simulates the sample in a worker of its own once `wanted`, so the cockpit's
 * results and the visitor's setup are left alone.
 */
export function useSample(wanted: boolean): Sample | Error | null {
  const [sample, setSample] = useState<Sample | Error | null>(null);
  const missing = sample === null;
  useEffect(() => {
    if (!wanted || !missing) return;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    });
    const found: Results = { today: {}, proposed: {} };
    const order = SIDES.flatMap((side) => TESTS.map((id) => ({ side, id })));
    const asked = [...order];
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      const { side, id } = asked.shift() as (typeof order)[number];
      if (data.kind !== "run") {
        setSample(new Error("The sample could not be made."));
        worker.terminate();
        return;
      }
      found[side][id] = data.result;
      if (asked.length > 0) return;
      setSample(sampleOf(found));
      worker.terminate();
    };
    // A worker that cannot load answers nothing, which would leave the tour waiting.
    worker.onerror = () => {
      setSample(new Error("The sample could not be made."));
      worker.terminate();
    };
    for (const { side, id } of order) {
      const job: RunJob = {
        kind: "run",
        stack: buildStack(plan[side]),
        scenario: buildScenario(plan.load),
        failure: id,
        own: null,
        counts: plan.counts,
        sampleLimit: SAMPLE_LIMIT,
      };
      worker.postMessage(job);
    }
    return () => worker.terminate();
  }, [wanted, missing]);
  return sample;
}
