import type { Result, Scenario } from "./types.ts";
import { range } from "./validate.ts";

export interface Goal {
  /** Every failure must be over within this many seconds. */
  recovery: number;
  /** Share of a month's requests that must succeed, such as 0.999. */
  availability: number;
}

export interface Verdict {
  met: boolean;
  /** Set when the failure cannot happen to this stack. */
  why: string | null;
  /** Share of the month's error budget this failure used. 1 is all of it. */
  budgetUsed: number;
  /**
   * Seconds from the failure until the month's error budget is gone, when the
   * stack does not recover. Null when it recovers, or when the budget lasts the
   * month anyway.
   */
  budgetGoneAfter: number | null;
}

/** The month that prices use too. */
export const MONTH = 730 * 3600;
/** The end of the run shows how fast an ongoing outage uses the budget. */
const STEADY = 30;

/**
 * `normalRate` is requests a second on an ordinary day. The month's budget comes
 * from that, while failures are tested at peak.
 */
export function assess(
  result: Result,
  scenario: Scenario,
  goal: Goal,
  normalRate: number,
): Verdict {
  range("Recovery goal in seconds", goal.recovery, 0, 3600);
  range("Availability target", goal.availability, 0.5, 0.999999);
  const { timeToRecovery, cannotHappen, sampleRatio } = result;
  if (cannotHappen !== null) {
    return {
      met: true,
      why: cannotHappen,
      budgetUsed: 0,
      budgetGoneAfter: null,
    };
  }
  const budget = normalRate * MONTH * (1 - goal.availability);
  const verdict = {
    met: timeToRecovery !== null && timeToRecovery <= goal.recovery,
    why: null,
    budgetUsed: result.failed / sampleRatio / budget,
    budgetGoneAfter: null,
  };
  const start = scenario.failures.reduce(
    (first, { at }) => Math.min(first, at),
    Number.POSITIVE_INFINITY,
  );
  if (timeToRecovery !== null || start === Number.POSITIVE_INFINITY) {
    return verdict;
  }

  const perStep = Object.values(result.failedPerStep);
  const failedIn = (step: number) =>
    perStep.reduce((sum, steps) => sum + (steps[step] ?? 0), 0) / sampleRatio;
  let used = 0;
  for (let step = 0; step < scenario.duration; step++) {
    used += failedIn(step);
    if (used >= budget) {
      return { ...verdict, budgetGoneAfter: Math.max(0, step + 1 - start) };
    }
  }
  const last = Math.min(STEADY, scenario.duration);
  let recent = 0;
  for (let i = 1; i <= last; i++) recent += failedIn(scenario.duration - i);
  const gone = scenario.duration - start + (budget - used) / (recent / last);
  return gone > MONTH ? verdict : { ...verdict, budgetGoneAfter: gone };
}
