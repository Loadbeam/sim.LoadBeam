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
import { describeChange } from "./differences.ts";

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
  /** Whether the plan, as it is now, has been run. Any change needs a new run. */
  ran: boolean;
  /** Whether the run on screen has played to its end, so all of it may show. */
  ended: boolean;
  /** Whether the selected failure's result shows in full from the start. */
  known: boolean;
  /** The plan when a slider started moving, or null. */
  dragFrom: Plan | null;
  /**
   * The run on screen. It stays there while the plan changes, until the next
   * run. Null before the first.
   */
  shown: { plan: Plan; failure: string; run: number } | null;
  /** The plan that ran before the one on screen, for the dashed outline. */
  before: Plan | null;
  attempts: Attempt[];
  /** The attempt on screen. */
  current: number | null;
  /** Which panel small screens show. */
  panel: Panel;
}

export type Action =
  | { do: "example"; id: string }
  | { do: "today"; part: Partial<Setup> }
  | { do: "proposed"; part: Partial<Setup> }
  | { do: "copyToday" }
  | { do: "drag"; part: Partial<Setup> }
  | { do: "drop" }
  | { do: "load"; load: Load }
  | { do: "goal"; goal: Goal }
  | { do: "pick"; failure: string }
  | { do: "run" }
  | { do: "end" }
  | { do: "restore"; id: number }
  | { do: "panel"; panel: Panel };

/** The state a shared link opens in: already run, so its result shows. */
export function openedState({ failure, ...plan }: Shared): State {
  const ran = run({ ...INITIAL, plan, failure }, "Shared link");
  return { ...ran, ended: true, known: true };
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
  ended: false,
  known: false,
  dragFrom: null,
  shown: null,
  before: null,
  attempts: [],
  current: null,
  panel: "live",
};

const same = (a: Plan, b: Plan) => JSON.stringify(a) === JSON.stringify(b);

/** A changed plan has no result until it runs. The last run stays on screen. */
function edit(state: State, plan: Plan): State {
  if (same(state.plan, plan)) return { ...state, dragFrom: null };
  // Changed back to what is on screen, there is nothing new to run.
  const { shown, failure } = state;
  const ran =
    shown !== null && shown.failure === failure && same(shown.plan, plan);
  return { ...state, plan, ran, dragFrom: null };
}

/** Runs the plan and keeps it as an attempt, unless an earlier one is equal. */
function run(state: State, label: string): State {
  const { plan, failure, shown } = state;
  const before = shown && !same(shown.plan, plan) ? shown.plan : state.before;
  const next = {
    ...state,
    ran: true,
    ended: false,
    known: false,
    dragFrom: null,
    shown: { plan, failure, run: (shown?.run ?? 0) + 1 },
    before,
  };
  const equal = state.attempts.find((one) => same(one.plan, plan));
  if (equal) return { ...next, current: equal.id };
  const id = (state.attempts.at(-1)?.id ?? 0) + 1;
  const attempts = [...state.attempts, { id, label, plan }];
  return { ...next, attempts, current: id };
}

export function reduce(state: State, action: Action): State {
  const { plan } = state;
  switch (action.do) {
    case "example": {
      const example = EXAMPLES.find(({ id }) => id === action.id);
      if (!example) return state;
      const next = planOf(example, plan.load, plan.goal);
      const changed = edit(state, next);
      return reduce(changed, { do: "pick", failure: example.failure });
    }
    case "today": {
      const both = changeToday(plan.today, plan.proposed, action.part);
      return edit(state, { ...plan, ...both });
    }
    case "proposed": {
      const proposed = change(plan.proposed, action.part);
      return edit(state, { ...plan, proposed });
    }
    case "copyToday":
      return edit(state, { ...plan, proposed: plan.today });
    case "drag": {
      // Always from where the drag began, so that passing through an extreme
      // value leaves nothing behind.
      const dragFrom = state.dragFrom ?? plan;
      const proposed = change(dragFrom.proposed, action.part);
      return { ...edit(state, { ...plan, proposed }), dragFrom };
    }
    case "drop":
      return state.dragFrom ? { ...state, dragFrom: null } : state;
    case "load":
      return edit(state, { ...plan, load: action.load });
    case "goal":
      return edit(state, { ...plan, goal: action.goal });
    case "pick": {
      const { failure } = action;
      if (failure === state.failure) return state;
      // A changed plan has nothing to play yet, so this only picks what is next.
      if (!state.ran || !state.shown) return { ...state, failure };
      const shown = { ...state.shown, failure };
      return { ...state, failure, shown, known: false };
    }
    case "run": {
      if (state.ran) return state;
      const { shown } = state;
      const label = shown ? describeChange(shown.plan, plan) : "First run";
      return { ...run(state, label), panel: "live" };
    }
    case "end":
      return state.shown && !state.ended ? { ...state, ended: true } : state;
    case "restore": {
      const attempt = state.attempts.find(({ id }) => id === action.id);
      if (!attempt) return state;
      const back = run({ ...state, plan: attempt.plan }, attempt.label);
      return { ...back, ended: true, known: true };
    }
    case "panel":
      return { ...state, panel: action.panel };
  }
}
