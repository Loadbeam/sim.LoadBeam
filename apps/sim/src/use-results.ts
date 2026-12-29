import { SIDES, type Side } from "@loadbeam/cockpit/sides.ts";
import type { Plan } from "@loadbeam/cockpit/state.ts";
import type { Prices } from "@loadbeam/engine/cost/prices.ts";
import type { Goal } from "@loadbeam/engine/engine/goal.ts";
import { SAMPLE_LIMIT } from "@loadbeam/engine/engine/simulate.ts";
import type { Result, Scenario, Stack } from "@loadbeam/engine/engine/types.ts";
import {
  COUNTED,
  type Counted,
  type Counts,
} from "@loadbeam/engine/scenarios/failures.ts";
import type { Fix } from "@loadbeam/engine/scenarios/fixes.ts";
import {
  listed,
  OWN,
  type Own,
  ownOf,
} from "@loadbeam/engine/scenarios/own.ts";
import { spareRegion } from "@loadbeam/engine/scenarios/places.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
} from "@loadbeam/engine/scenarios/setup.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { useEffect, useRef, useState } from "react";
import type { Answer, Job } from "./jobs.ts";
import { Pool } from "./pool.ts";

/** Quick enough for the diagram to follow a slider. */
const QUICK_SAMPLE = 50_000;
/** About ten attempts. Each result is a few hundred KB. */
const REMEMBERED = 150;

export { SIDES, type Side } from "@loadbeam/cockpit/sides.ts";
/** By failure id. Missing until the answer for that very plan arrives. */
export type Results = Record<Side, Record<string, Result>>;

const createWorker = () =>
  new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

const keyOf = (
  stack: Stack,
  scenario: Scenario,
  failure: string,
  own: Own | null,
  counts: Counts,
) =>
  JSON.stringify([
    failure,
    failure === OWN && own,
    COUNTED.includes(failure as Counted) && counts[failure as Counted],
    stack,
    scenario,
  ]);

export function keysFor(plan: Plan, side: Side): Record<string, string> {
  const stack = buildStack(plan[side]);
  const scenario = buildScenario(plan.load);
  const own = plan.own && ownOf(plan.own, side);
  return Object.fromEntries(
    listed(plan.own).map((id) => [
      id,
      keyOf(stack, scenario, id, own, plan.counts),
    ]),
  );
}

export interface Simulation {
  results: Results;
  /** Complete results only, by key, for attempts and the ghost. */
  remembered: ReadonlyMap<string, Result>;
  /** Undefined while the search runs. */
  fix: Fix | null | undefined;
  /** Why the plan cannot run, in words for the user. */
  error: string | null;
}

/**
 * Keeps results in step with the plan. A stack that did not change is never
 * rerun, because its results are remembered by everything that decides them.
 */
export function useResults(
  plan: Plan,
  /** The plan on screen, which may be an earlier one. */
  view: Plan,
  failure: string,
  /** The failures whose results are needed. */
  wanted: readonly string[],
  dragging: boolean,
  wantsFix: (result: Result) => boolean,
): Simulation {
  const [pool, setPool] = useState<Pool | null>(null);
  const remembered = useRef(new Map<string, Result>());
  /** The latest quick answer, while a slider moves. */
  const quick = useRef<{ key: string; result: Result } | null>(null);
  const fixes = useRef(new Map<string, Fix | null>());
  const errors = useRef(new Map<string, string>());
  const [, refresh] = useState(0);

  useEffect(() => {
    const threads = Math.max(1, Math.min(4, navigator.hardwareConcurrency - 1));
    const next = new Pool(createWorker, threads);
    setPool(next);
    return () => next.close();
  }, []);

  const keys = {
    today: keysFor(plan, "today"),
    proposed: keysFor(plan, "proposed"),
  };
  const collect = (from: Record<Side, Record<string, string>>): Results => {
    const results: Results = { today: {}, proposed: {} };
    for (const side of SIDES) {
      for (const [id, key] of Object.entries(from[side])) {
        const known = remembered.current.get(key);
        if (known) {
          results[side][id] = known;
          // Still in use, so it becomes the newest and is not the next to go.
          remembered.current.delete(key);
          remembered.current.set(key, known);
        } else if (quick.current?.key === key) {
          results[side][id] = quick.current.result;
        }
      }
    }
    return results;
  };
  const own = collect(keys);
  const results =
    view === plan
      ? own
      : collect({
          today: keysFor(view, "today"),
          proposed: keysFor(view, "proposed"),
        });
  const planKey = JSON.stringify(plan);

  // planKey stands for the whole plan here, which is a new object each time.
  useEffect(() => {
    if (!pool) return;
    const scenario = buildScenario(plan.load);
    const answer = (key: string, complete: boolean) => (reply: Answer) => {
      if (reply.kind === "error") errors.current.set(key, reply.message);
      if (reply.kind === "run") {
        const { result } = reply;
        if (complete) remember(remembered.current, key, result);
        else quick.current = { key, result };
      }
      refresh((n) => n + 1);
    };
    const run = (side: Side, id: string, sampleLimit: number): Job => ({
      kind: "run",
      stack: buildStack(plan[side]),
      scenario,
      failure: id,
      own: plan.own && ownOf(plan.own, side),
      counts: plan.counts,
      sampleLimit,
    });

    if (dragging) {
      pool.submit("runs", []);
      pool.submit("fix", []);
      const key = keys.proposed[failure] ?? "";
      if (remembered.current.has(key)) return;
      pool.submit("drag", [
        {
          job: run("proposed", failure, QUICK_SAMPLE),
          done: answer(key, false),
        },
      ]);
      return;
    }
    pool.submit("drag", []);
    const order = [failure, ...wanted.filter((id) => id !== failure)];
    pool.submit(
      "runs",
      order.flatMap((id) =>
        SIDES.flatMap((side) => {
          const key = keys[side][id] ?? "";
          if (remembered.current.has(key) || errors.current.has(key)) return [];
          return [
            {
              job: run(side, id, SAMPLE_LIMIT),
              done: answer(key, true),
            },
          ];
        }),
      ),
    );
  }, [pool, planKey, failure, wanted.join(), dragging]);

  const selected = remembered.current.get(keys.proposed[failure] ?? "");
  const fixKey = fixKeyFor(keys.proposed[failure] ?? "", plan);
  const searching = !dragging && selected !== undefined && wantsFix(selected);

  // fixKey stands for the whole plan here, which is a new object each time.
  useEffect(() => {
    if (!pool) return;
    if (!searching || fixes.current.has(fixKey)) {
      pool.submit("fix", []);
      return;
    }
    const setup = plan.proposed;
    const main = setup.regions[0]?.id ?? "us-east-1";
    const spare = spareRegion(main);
    pool.submit("fix", [
      {
        job: {
          kind: "fix",
          stack: buildStack(setup),
          scenario: buildScenario(plan.load),
          failure,
          own: plan.own && ownOf(plan.own, "proposed"),
          counts: plan.counts,
          instanceType: setup.instanceType,
          goal: plan.goal,
          usage: buildUsage(plan.load),
          spareRegion: spare,
          prices: pricesFor([...setup.regions.map(({ id }) => id), spare]),
        },
        done: (reply) => {
          if (reply.kind === "run") return;
          // A search that failed found nothing, rather than searching forever.
          fixes.current.set(fixKey, reply.kind === "fix" ? reply.fix : null);
          refresh((n) => n + 1);
        },
      },
    ]);
  }, [pool, searching, fixKey]);

  return {
    results,
    remembered: remembered.current,
    fix: searching ? fixes.current.get(fixKey) : null,
    error:
      errors.current.get(keys.today[failure] ?? "") ??
      errors.current.get(keys.proposed[failure] ?? "") ??
      null,
  };
}

/** The bill decides which fix is cheapest, so what it depends on counts too. */
function fixKeyFor(key: string, { goal, load, proposed }: Plan): string {
  return JSON.stringify([
    key,
    goal satisfies Goal,
    load,
    proposed.instanceType,
  ]);
}

function remember(
  results: Map<string, Result>,
  key: string,
  result: Result,
): void {
  results.set(key, result);
  // A map keeps the order keys were added in, so the first is the oldest.
  const [oldest] = results.keys();
  if (results.size > REMEMBERED && oldest !== undefined) results.delete(oldest);
}

/** AWS's prices, cut down to some regions. */
function pricesFor(regions: string[]): Prices {
  return {
    ...AWS_PRICES,
    regions: Object.fromEntries(
      Object.entries(AWS_PRICES.regions).filter(([id]) => regions.includes(id)),
    ),
  };
}
