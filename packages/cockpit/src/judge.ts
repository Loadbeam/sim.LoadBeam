import {
  assess,
  type Goal,
  type Verdict,
} from "@loadbeam/engine/engine/goal.ts";
import type { Result } from "@loadbeam/engine/engine/types.ts";
import { FAILURES } from "@loadbeam/engine/scenarios/failures.ts";
import {
  buildScenario,
  buildStack,
  type Load,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";

/** The availability targets offered, which the report also compares against. */
export const AVAILABILITY = [0.99, 0.999, 0.9995, 0.9999];

/** Requests a second on an ordinary day, which the month's budget comes from. */
export const normalRate = ({ traffic }: Load) => traffic;

/** Every run first fails at the same moment, so any failure will do here. */
export function judge(
  result: Result,
  { load, today, goal }: { load: Load; today: Setup; goal: Goal },
): Verdict {
  const [first] = FAILURES;
  const failures = first ? first.build(buildStack(today)) : [];
  const scenario = { ...buildScenario(load), failures };
  return assess(result, scenario, goal, normalRate(load));
}
