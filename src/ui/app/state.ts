import type { Goal } from "../../engine/goal.ts";
import { STAYS_RECOVERED_FOR } from "../../engine/measure.ts";
import {
  DEFAULT_LOAD,
  EXAMPLES,
  type Example,
} from "../../scenarios/examples.ts";
import {
  COUNTED,
  type Counted,
  type Counts,
  cappedIn,
  FAILS_AT,
  MOST_COUNT,
  ONE,
} from "../../scenarios/failures.ts";
import {
  act,
  type Fault,
  failuresFor,
  listed,
  NOTHING,
  OWN,
  type Own,
  shift,
  strike,
} from "../../scenarios/own.ts";
import type { RegionId } from "../../scenarios/places.ts";
import {
  buildStack,
  change,
  DURATION,
  type Load,
  type Setup,
} from "../../scenarios/setup.ts";
import type { Shared } from "../../scenarios/share.ts";
import type { Hit } from "../../scenarios/targets.ts";
import { describeChange } from "./differences.ts";

/** Everything that decides the results. */
export interface Plan {
  today: Setup;
  proposed: Setup;
  load: Load;
  goal: Goal;
  /** What was broken by clicking on it, or null. */
  own: Own | null;
  /** The region "Lose a region" takes down, or null for each main region. */
  lost: RegionId | null;
  /** How many targets, zones or regions each counted failure breaks. */
  counts: Counts;
}

export interface Attempt {
  id: number;
  label: string;
  plan: Plan;
  /** The failures that have played to their end with this plan. */
  tested: string[];
}

export type Panel = "stacks" | "live" | "failures";

export interface State {
  plan: Plan;
  /** The failures to run, in the order they play. */
  ticked: string[];
  /** The one being tuned for: on screen, or first in the next run. */
  failure: string;
  /** Whether the plan, as it is now, has been run. Any change needs a new run. */
  ran: boolean;
  /** The plan when a slider started moving, or null. */
  dragFrom: Plan | null;
  /**
   * The run on screen. It stays there while the plan changes, until the next
   * run. Null before the first.
   */
  shown: {
    plan: Plan;
    failure: string;
    run: number;
    /** Goes up each time a finished failure is played again. */
    replay: number;
    /** The failures that have played to their end. */
    done: string[];
    /** Where something broke while it played, so it carries on from there. */
    cut: number | null;
  } | null;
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
  | { do: "copyCurrent" }
  | { do: "drag"; part: Partial<Setup> }
  | { do: "drop" }
  | { do: "load"; load: Load }
  | { do: "goal"; goal: Goal }
  | { do: "lost"; lost: RegionId | null }
  | { do: "count"; failure: Counted; count: number }
  | { do: "tick"; failure: string }
  | { do: "tickAll" }
  | { do: "watch"; failure: string }
  /** `time` is the moment on screen, or null to have it ready for the next run. */
  | {
      do: "break";
      region: string;
      zone: number | null;
      /** Null makes it right again. */
      what: Fault | null;
      time: number | null;
    }
  | {
      do: "shift";
      side: Hit["side"];
      region: string;
      /** Null ends the shift. */
      zone: number | null;
      time: number | null;
    }
  /** The same for one target of one stack. */
  | { do: "act"; hit: Omit<Hit, "at">; time: number | null }
  | { do: "run" }
  /** Back to the stacks as they are, with nothing ticked, broken or run. */
  | { do: "reset" }
  | { do: "end" }
  | { do: "restore"; id: number }
  | { do: "panel"; panel: Panel };

/** The state a shared link opens in: already run, so its result shows. */
export function openedState({ failure, tests, ...given }: Shared): State {
  const plan = settle(given);
  const opened = { ...INITIAL, plan, failure, ticked: tests };
  return run(opened, "Shared link", tests);
}

const planOf = (example: Example, load: Load, goal: Goal): Plan => ({
  today: example.today,
  proposed: example.proposed,
  load,
  goal,
  own: null,
  lost: null,
  counts: { ...ONE, ...example.counts },
});

const [first] = EXAMPLES as [Example];
/** Every built-in simulation, which is what a fresh page tests. */
const BUILT_IN = listed().filter((id) => id !== OWN);
export const INITIAL: State = {
  plan: planOf(first, DEFAULT_LOAD, { recovery: 60, availability: 0.999 }),
  ticked: BUILT_IN,
  failure: BUILT_IN[0] as string,
  ran: false,
  dragFrom: null,
  shown: null,
  before: null,
  attempts: [],
  current: null,
  panel: "live",
};

const same = (a: Plan, b: Plan) => JSON.stringify(a) === JSON.stringify(b);

/** A changed plan has no result until it runs. The last run stays on screen. */
/** A region neither stack runs in cannot be lost, so the choice is forgotten. */
/**
 * Forgets a chosen region no stack runs in, and brings each count down to all
 * that the larger stack has, so a stack that shrinks does not leave a count
 * that only presses of − can reach.
 */
function settle(given: Plan): Plan {
  const runs = [...given.today.regions, ...given.proposed.regions];
  const lost =
    given.lost && !runs.some(({ id }) => id === given.lost) ? null : given.lost;
  const stacks = [buildStack(given.today), buildStack(given.proposed)];
  const fits = COUNTED.every(
    (id) =>
      given.counts[id] <= Math.max(1, ...stacks.map((s) => cappedIn(s, id))),
  );
  if (lost === given.lost && fits) return given;
  const counts = Object.fromEntries(
    COUNTED.map((id) => [
      id,
      Math.min(
        given.counts[id],
        Math.max(1, ...stacks.map((s) => cappedIn(s, id))),
      ),
    ]),
  ) as Counts;
  return { ...given, lost, counts };
}

function edit(state: State, given: Plan): State {
  const plan = settle(given);
  if (same(state.plan, plan)) return { ...state, dragFrom: null };
  // Changed back to what is on screen, there is nothing new to run.
  const { shown } = state;
  const ran = shown !== null && same(shown.plan, plan);
  const failure = ran ? shown.failure : state.failure;
  // What is no longer broken by hand cannot be tested either.
  const ids = listed(plan.own);
  const ticked = state.ticked.filter((id) => ids.includes(id));
  return { ...state, plan, ran, ticked, failure, dragFrom: null };
}

/**
 * Runs the plan and keeps it as an attempt, unless an earlier one is equal. The
 * failures in `done` show their results at once.
 */
function run(state: State, label: string, done: string[] = []): State {
  const { plan, failure, shown } = state;
  const before = shown && !same(shown.plan, plan) ? shown.plan : state.before;
  const next = {
    ...state,
    ran: true,
    dragFrom: null,
    shown: {
      plan,
      failure,
      run: (shown?.run ?? 0) + 1,
      replay: 0,
      done,
      cut: null,
    },
    before,
  };
  const equal = state.attempts.find((one) => same(one.plan, plan));
  if (equal) return { ...next, current: equal.id };
  const id = (state.attempts.at(-1)?.id ?? 0) + 1;
  const attempts = [...state.attempts, { id, label, plan, tested: done }];
  return { ...next, attempts, current: id };
}

/** A run starts with the failure being tuned for, then goes down the list. */
/**
 * Simulations run from the top of the list. What was just broken by hand runs
 * first, because that is what the click was for.
 */
const firstOf = (failure: string, ticked: string[]): string =>
  failure === OWN && ticked.includes(OWN) ? OWN : (ticked[0] ?? failure);

/** The next failure that has been ticked but not played. */
export const nextOf = (ticked: string[], done: string[]): string | undefined =>
  ticked.find((id) => !done.includes(id));

function play(state: State, failure: string | undefined): State {
  if (!failure || !state.shown) return state;
  return { ...state, failure, shown: { ...state.shown, failure, cut: null } };
}

const isEmpty = ({ base, breaks, hits, shifts }: Own) =>
  base === null && breaks.length + hits.length + shifts.length === 0;

/** The failure on screen, as something to click on. */
export const ownOnScreen = (
  failure: string,
  { own, today, proposed, lost, counts }: Plan,
  /** Only as one stack feels it. Each loses its own main region. */
  side?: "today" | "proposed",
): Own => {
  if (failure === OWN) return own ?? NOTHING;
  if (failure !== "zone" && failure !== "region") {
    const count = COUNTED.includes(failure as Counted)
      ? counts[failure as Counted]
      : 1;
    return { ...NOTHING, base: failure, ...(count > 1 && { count }) };
  }
  // The places the engine takes down, in the order it takes them.
  const setups = side ? [{ today, proposed }[side]] : [today, proposed];
  const chosen = failure === "region" && counts.region === 1 ? lost : null;
  const seen = new Set<string>();
  const breaks = setups.flatMap((setup) => {
    const stack = buildStack(setup);
    return failuresFor(failure, null, stack, chosen, counts).flatMap((one) => {
      if (one.kind !== "zoneLoss" && one.kind !== "regionLoss") return [];
      const region = stack.regions[one.region]?.name ?? "";
      const zone = one.kind === "zoneLoss" ? one.zone : null;
      const key = `${region} ${zone}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [
        { region, zone, what: "out" as const, at: FAILS_AT, until: null },
      ];
    });
  });
  return { ...NOTHING, breaks };
};

/** What a click changes, at a moment of the run. */
type Click = (own: Own, time: number) => Own;

/** The run on screen carries on from here with something broken or back. */
function breakNow(state: State, click: Click, time: number): State {
  const { shown } = state;
  if (!shown) return state;
  const { failure, done } = shown;
  const from = ownOnScreen(failure, shown.plan);
  const own = click(from, time + FAILS_AT);
  if (own === from || isEmpty(own)) return state;
  const plan = { ...state.plan, own };
  // What was playing is now part of this, so it does not wait to play again.
  const ticked = listed(own).filter((id) =>
    id === OWN || (id === failure && !done.includes(id))
      ? id === OWN
      : state.ticked.includes(id),
  );
  const now = state.attempts.find(({ id }) => id === state.current);
  if (!now) return state;
  const changed = {
    ...now,
    plan,
    tested: now.tested.filter((id) => id !== OWN),
  };
  // What was broken before has its result, so this is another attempt.
  const another = now.tested.includes(OWN);
  if (another) {
    changed.id = (state.attempts.at(-1)?.id ?? 0) + 1;
    changed.label = describeChange(now.plan, plan);
  }
  const attempts = another
    ? [...state.attempts, changed]
    : state.attempts.map((one) => (one === now ? changed : one));
  return {
    ...state,
    plan,
    ticked,
    failure: OWN,
    attempts,
    current: changed.id,
    shown: {
      ...shown,
      plan,
      failure: OWN,
      replay: shown.replay + 1,
      done: done.filter((id) => id !== OWN),
      // What was just clicked shows at once, even a moment after something else.
      cut: Math.max(
        time,
        ...[own.breaks.at(-1), own.shifts.at(-1)].map(
          (last) => (last?.at ?? 0) - FAILS_AT,
        ),
      ),
    },
  };
}

/**
 * Breaks something, or not, when the next run starts. What a click did later in
 * an earlier run does not happen again.
 */
function breakNext(state: State, click: Click): State {
  const next = click(state.plan.own ?? NOTHING, FAILS_AT);
  const own = isEmpty({ ...next, base: null }) ? null : next;
  const changed = edit(state, { ...state.plan, own });
  if (changed.ran) return changed;
  return { ...changed, failure: OWN };
}

/** Only Custom can be changed by clicking in the diagram. */
export const canClick = (state: State, live: boolean): boolean =>
  live && state.ran ? state.shown?.failure === OWN : state.ticked.includes(OWN);

function clicked(state: State, time: number | null, click: Click): State {
  if (!canClick(state, time !== null)) return state;
  if (time === null || !state.ran) return breakNext(state, click);
  // Before the failure, or too late to show a recovery from it.
  const closed = time < 0 || time + FAILS_AT > DURATION - STAYS_RECOVERED_FOR;
  return closed ? state : breakNow(state, click, time);
}

export function reduce(state: State, action: Action): State {
  const { plan } = state;
  switch (action.do) {
    case "example": {
      const example = EXAMPLES.find(({ id }) => id === action.id);
      if (!example) return state;
      const next = planOf(example, plan.load, plan.goal);
      const changed = edit(state, next);
      if (changed.ran) return changed;
      const { failure } = example;
      return { ...changed, failure, ticked: [failure] };
    }
    case "today": {
      return edit(state, { ...plan, today: change(plan.today, action.part) });
    }
    case "proposed": {
      const proposed = change(plan.proposed, action.part);
      return edit(state, { ...plan, proposed });
    }
    case "copyCurrent":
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
    case "lost":
      return edit(state, { ...plan, lost: action.lost });
    case "count": {
      const count = Math.min(MOST_COUNT, Math.max(1, Math.round(action.count)));
      const counts = { ...plan.counts, [action.failure]: count };
      return edit(state, { ...plan, counts });
    }
    case "tick": {
      const { failure } = action;
      const on = !state.ticked.includes(failure);
      // Custom runs alone: ticking it unticks the rest, and the other way round.
      const alone = (id: string) => (failure === OWN) !== (id === OWN);
      const ticked = listed(plan.own).filter((id) =>
        id === failure
          ? on
          : on && alone(id)
            ? false
            : state.ticked.includes(id),
      );
      if (state.ran) return { ...state, ticked };
      return { ...state, ticked, failure: firstOf(state.failure, ticked) };
    }
    case "tickAll": {
      const all = state.ticked.length === BUILT_IN.length;
      const ticked = all ? [] : BUILT_IN;
      if (state.ran) return { ...state, ticked };
      return { ...state, ticked, failure: firstOf(state.failure, ticked) };
    }
    case "watch": {
      const { failure } = action;
      if (!state.shown?.done.includes(failure)) return state;
      const replay = state.shown.replay + 1;
      const shown = { ...state.shown, failure, replay, cut: null };
      return state.ran ? { ...state, failure, shown } : { ...state, shown };
    }
    case "break": {
      const { region, zone, what } = action;
      return clicked(state, action.time, (own, time) =>
        strike(own, region, zone, what, time),
      );
    }
    case "shift": {
      const { side, region, zone } = action;
      return clicked(state, action.time, (own, time) =>
        shift(own, side, region, zone, time),
      );
    }
    case "act": {
      const { hit } = action;
      return clicked(state, action.time, (own, time) => act(own, hit, time));
    }
    case "run": {
      const { shown, ticked } = state;
      if (state.ran && shown) return play(state, nextOf(ticked, shown.done));
      if (ticked.length === 0) return state;
      const failure = firstOf(state.failure, ticked);
      const label = shown ? describeChange(shown.plan, plan) : "First run";
      return { ...run({ ...state, failure }, label), panel: "live" };
    }
    case "end": {
      const { shown } = state;
      if (!shown || shown.done.includes(shown.failure)) return state;
      const done = [...shown.done, shown.failure];
      const attempts = state.attempts.map((one) =>
        one.id === state.current && !one.tested.includes(shown.failure)
          ? { ...one, tested: [...one.tested, shown.failure] }
          : one,
      );
      const next = { ...state, attempts, shown: { ...shown, done } };
      return state.ran ? play(next, nextOf(state.ticked, done)) : next;
    }
    case "restore": {
      const attempt = state.attempts.find(({ id }) => id === action.id);
      if (!attempt) return state;
      const { plan: old, label, tested } = attempt;
      // It may have nothing broken by hand, or something else.
      const ids = listed(old.own);
      const ticked = state.ticked.filter((id) => ids.includes(id));
      const failure = tested.includes(state.failure)
        ? state.failure
        : (tested[0] ?? firstOf(INITIAL.failure, ticked));
      return run({ ...state, ticked, plan: old, failure }, label, tested);
    }
    case "reset":
      return {
        ...INITIAL,
        plan: { ...plan, own: null },
        panel: state.panel,
      };
    case "panel":
      return { ...state, panel: action.panel };
  }
}
