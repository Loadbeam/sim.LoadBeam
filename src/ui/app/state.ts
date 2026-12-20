import type { Goal } from "../../engine/goal.ts";
import {
  DEFAULT_LOAD,
  EXAMPLES,
  type Example,
} from "../../scenarios/examples.ts";
import {
  change,
  changeToday,
  type Load,
  type Setup,
} from "../../scenarios/setup.ts";
import type { Shared } from "../../scenarios/share.ts";

/** Everything that decides the results. */
export interface Plan {
  today: Setup;
  proposed: Setup;
  load: Load;
  goal: Goal;
}

export interface Attempt {
  id: number;
  label: string;
  plan: Plan;
}

export type Panel = "stacks" | "live" | "failures";

export interface State {
  plan: Plan;
  failure: string;
  /** Results stay hidden until the first run. */
  ran: boolean;
  /**
   * The plan when a slider started moving, or null. While it moves, answers must
   * be quick rather than complete.
   */
  dragFrom: Plan | null;
  /** The plan before the last change, for the dashed outline. */
  before: Plan | null;
  attempts: Attempt[];
  /** The attempt that matches the plan. */
  current: number | null;
  /** Which panel small screens show. */
  panel: Panel;
}

export type Action =
  | { do: "example"; id: string }
  | { do: "today"; part: Partial<Setup>; label: string }
  | { do: "proposed"; part: Partial<Setup>; label: string }
  | { do: "copyToday" }
  | { do: "drag"; part: Partial<Setup> }
  | { do: "drop"; label: string }
  | { do: "load"; load: Load; label: string }
  | { do: "goal"; goal: Goal; label: string }
  | { do: "pick"; failure: string }
  | { do: "run" }
  | { do: "restore"; id: number }
  | { do: "panel"; panel: Panel };

/** The state a shared link opens in: already run, so its result shows. */
export function openedState({ failure, ...plan }: Shared): State {
  const shared = { ...INITIAL, plan, failure, ran: true };
  return keep(shared, plan, "Shared link");
}

const planOf = (example: Example, load: Load, goal: Goal): Plan => ({
  today: example.today,
  proposed: example.proposed,
  load,
  goal,
});

const [first] = EXAMPLES as [Example];
export const INITIAL: State = {
  plan: planOf(first, DEFAULT_LOAD, { recovery: 60, availability: 0.999 }),
  failure: first.failure,
  ran: false,
  dragFrom: null,
  before: null,
  attempts: [],
  current: null,
  panel: "live",
};

/**
 * Keeps the plan as an attempt once there is something to compare it with. An
 * identical earlier attempt becomes the current one instead.
 */
function keep(state: State, plan: Plan, label: string): State {
  const text = JSON.stringify(plan);
  const last = state.dragFrom ?? state.plan;
  const changed = JSON.stringify(last) !== text;
  const before = changed ? last : state.before;
  const next = { ...state, plan, dragFrom: null, before };
  if (!state.ran) return next;
  const same = state.attempts.find((one) => JSON.stringify(one.plan) === text);
  if (same) return { ...next, current: same.id };
  const id = (state.attempts.at(-1)?.id ?? 0) + 1;
  return {
    ...next,
    attempts: [...state.attempts, { id, label, plan }],
    current: id,
  };
}

export function reduce(state: State, action: Action): State {
  const { plan } = state;
  switch (action.do) {
    case "example": {
      const example = EXAMPLES.find(({ id }) => id === action.id);
      if (!example) return state;
      const next = planOf(example, plan.load, plan.goal);
      return {
        ...keep(state, next, example.label),
        failure: example.failure,
      };
    }
    case "today": {
      const both = changeToday(plan.today, plan.proposed, action.part);
      return keep(state, { ...plan, ...both }, action.label);
    }
    case "proposed": {
      const proposed = change(plan.proposed, action.part);
      return keep(state, { ...plan, proposed }, action.label);
    }
    case "copyToday":
      return keep(state, { ...plan, proposed: plan.today }, "Same as Today");
    case "drag": {
      // Always from where the drag began, so that passing through an extreme
      // value leaves nothing behind.
      const dragFrom = state.dragFrom ?? plan;
      const proposed = change(dragFrom.proposed, action.part);
      return { ...state, plan: { ...plan, proposed }, dragFrom };
    }
    case "drop":
      return state.dragFrom ? keep(state, plan, action.label) : state;
    case "load":
      return keep(state, { ...plan, load: action.load }, action.label);
    case "goal":
      return keep(state, { ...plan, goal: action.goal }, action.label);
    case "pick":
      return { ...state, failure: action.failure };
    case "run":
      if (state.ran) return state;
      return {
        ...keep({ ...state, ran: true }, plan, "First run"),
        panel: "live",
      };
    case "restore": {
      const attempt = state.attempts.find(({ id }) => id === action.id);
      if (!attempt) return state;
      return {
        ...state,
        plan: attempt.plan,
        current: attempt.id,
        dragFrom: null,
        before: plan,
      };
    }
    case "panel":
      return { ...state, panel: action.panel };
  }
}
