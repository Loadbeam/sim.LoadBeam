import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { bill } from "../../cost/bill.ts";
import { assess, type Verdict } from "../../engine/goal.ts";
import type { Result } from "../../engine/types.ts";
import { FAILURES } from "../../scenarios/failures.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
  type Load,
  type Setup,
} from "../../scenarios/setup.ts";
import { AWS_PRICES } from "../../vendors/aws-prices.ts";
import { currentTheme, setTheme, type Theme } from "../theme.ts";
import { Deck } from "./Deck.tsx";
import { FailurePanel } from "./FailurePanel.tsx";
import { LivePane } from "./LivePane.tsx";
import { NumberField } from "./NumberField.tsx";
import { LEAD_IN, Playback } from "./playback.ts";
import { STACK_NAMES, StackPanel } from "./StackPanel.tsx";
import {
  type Attempt,
  INITIAL,
  type Panel,
  type Plan,
  reduce,
} from "./state.ts";
import { Tuning } from "./Tuning.tsx";
import { keysFor, SIDES, type Side, useResults } from "./use-results.ts";
import { dollars } from "./words.ts";

const PANELS: { id: Panel; label: string }[] = [
  { id: "stacks", label: "Stacks" },
  { id: "live", label: "Live" },
  { id: "failures", label: "Failures" },
];
const AVAILABILITY = [0.99, 0.999, 0.9995, 0.9999];

const prefersStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const billFor = ({ load }: Plan, setup: Setup) =>
  bill(buildStack(setup), setup.instanceType, buildUsage(load), AWS_PRICES);

const countTargets = ({ second, zones, targetsPerZone }: Setup) =>
  (second === "" ? 1 : 2) * zones * targetsPerZone;

export function App() {
  const [state, dispatch] = useReducer(reduce, INITIAL);
  const [playback] = useState(() => new Playback());
  const { plan, failure, ran, dragFrom, attempts, current, panel } = state;
  const dragging = dragFrom !== null;
  const { load, goal } = plan;

  const assessed = (result: Result) => judge(result, plan);
  const { results, remembered, fix, error } = useResults(
    plan,
    failure,
    dragging,
    (result) => ran && !assessed(result).met,
  );
  const verdicts = Object.fromEntries(
    SIDES.map((side) => [
      side,
      Object.fromEntries(
        Object.entries(results[side]).map(([id, r]) => [id, assessed(r)]),
      ),
    ]),
  ) as Record<Side, Record<string, Verdict>>;

  const stacks = useMemo(
    () => ({
      today: buildStack(plan.today),
      proposed: buildStack(plan.proposed),
    }),
    [plan.today, plan.proposed],
  );
  const bills = useMemo(
    () => ({
      today: billFor(plan, plan.today),
      proposed: billFor(plan, plan.proposed),
    }),
    [plan],
  );

  // Scores stay known after their results have been forgotten.
  const scores = useRef(new Map<string, { met: number; of: number }>());
  const scoreOf = (attempt: Attempt) => {
    const key = JSON.stringify(attempt.plan);
    const known = scores.current.get(key);
    if (known) return known;
    const keys = Object.values(keysFor(attempt.plan, "proposed"));
    const found = keys.flatMap((one) => remembered.get(one) ?? []);
    if (found.length < keys.length) return null;
    const met = found.filter(
      (result) => judge(result, attempt.plan).met,
    ).length;
    const score = { met, of: keys.length };
    scores.current.set(key, score);
    return score;
  };
  // The dashed outline is the outage before the change.
  const earlier = dragFrom ?? state.before;
  const ghost = earlier
    ? (remembered.get(keysFor(earlier, "proposed")[failure] ?? "") ?? null)
    : null;

  const watch = () => {
    playback.running = true;
    if (prefersStill()) {
      playback.pause();
      playback.seek(goal.recovery);
      return;
    }
    playback.time = LEAD_IN;
    playback.play();
  };
  const onRun = () => {
    if (!ran) {
      dispatch({ do: "run" });
      watch();
    } else if (playback.playing) {
      playback.pause();
    } else {
      playback.play();
    }
  };

  // Before the first run, traffic already flows unless motion is unwelcome.
  useEffect(() => {
    if (!prefersStill()) playback.play();
    return () => playback.pause();
  }, [playback]);
  // Only another failure starts over, not every change to the goal.
  useEffect(() => {
    if (ran) watch();
  }, [failure]);

  const label = FAILURES.find(({ id }) => id === failure)?.label ?? "";
  const peak = normalRate(load) * load.peak * (failure === "surge" ? 2 : 1);

  return (
    <>
      <header className="bar">
        <a className="logo" href="/">
          <img src="/favicon.svg" alt="" width="28" height="28" />
          Loadbeam
        </a>
        <h1 className="hidden">Loadbeam cockpit</h1>
        <label className="goal" htmlFor="goal">
          Recovery goal
          <NumberField
            id="goal"
            label="Recovery goal in seconds"
            value={goal.recovery}
            min={1}
            max={270}
            onCommit={(recovery) =>
              dispatch({
                do: "goal",
                goal: { ...goal, recovery },
                label: `Goal ${recovery} s`,
              })
            }
          />
          s
        </label>
        <label className="goal">
          Availability
          <select
            value={goal.availability}
            onChange={(event) => {
              const availability = Number(event.target.value);
              dispatch({
                do: "goal",
                goal: { ...goal, availability },
                label: `Availability ${nines(availability)}`,
              });
            }}
          >
            {AVAILABILITY.map((share) => (
              <option key={share} value={share}>
                {nines(share)}
              </option>
            ))}
          </select>
        </label>
        <ThemeSwitch />
      </header>
      <nav className="panels" aria-label="Panels">
        {PANELS.map(({ id, label: text }) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === panel}
            onClick={() => dispatch({ do: "panel", panel: id })}
          >
            {text}
          </button>
        ))}
      </nav>
      <main data-panel={panel}>
        <StackPanel plan={plan} dispatch={dispatch} />
        <section className="live" aria-label="Live traffic">
          {SIDES.map((side) => (
            <LivePane
              key={side}
              name={STACK_NAMES[side]}
              summary={`${countTargets(plan[side])} targets, ${dollars(bills[side].total)} a month`}
              stack={stacks[side]}
              capacity={plan[side].capacity}
              load={load}
              result={results[side][failure]}
              peak={peak}
              playback={playback}
            >
              {side === "proposed" && (
                <Tuning
                  failure={failure}
                  setup={plan.proposed}
                  dispatch={dispatch}
                />
              )}
            </LivePane>
          ))}
        </section>
        <FailurePanel
          selected={failure}
          ran={ran}
          results={results}
          verdicts={verdicts}
          fix={fix}
          proposed={plan.proposed}
          bills={bills}
          pricesFrom={AWS_PRICES.checkedOn}
          dispatch={dispatch}
        />
      </main>
      <Deck
        ran={ran}
        failure={label}
        goal={goal.recovery}
        stacks={stacks}
        results={pick(results, failure)}
        verdicts={pick(verdicts, failure)}
        ghost={ghost}
        attempts={attempts}
        current={current}
        scoreOf={scoreOf}
        costOf={(attempt) => billFor(attempt.plan, attempt.plan.proposed).total}
        error={error}
        playback={playback}
        onRun={onRun}
        dispatch={dispatch}
      />
    </>
  );
}

/** Every failure starts at the same moment, so any one of them will do here. */
function judge(result: Result, { load, today, goal }: Plan): Verdict {
  const [first] = FAILURES;
  const failures = first ? [first.build(buildStack(today))] : [];
  const scenario = { ...buildScenario(load), failures };
  return assess(result, scenario, goal, normalRate(load));
}

const normalRate = ({ customers }: Load) =>
  customers.reduce((sum, { rate }) => sum + rate, 0);

function pick<T>(
  both: Record<Side, Record<string, T>>,
  id: string,
): Partial<Record<Side, T>> {
  return Object.fromEntries(
    SIDES.flatMap((side) => {
      const one = both[side][id];
      return one === undefined ? [] : [[side, one]];
    }),
  );
}

const nines = (share: number) => `${Number((share * 100).toFixed(3))}%`;

function ThemeSwitch() {
  const [theme, setLocal] = useState<Theme>(currentTheme);
  const dark = theme === "dark";
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={dark}
      onClick={() => {
        const next = dark ? "light" : "dark";
        setTheme(next);
        setLocal(next);
      }}
    >
      Dark <i aria-hidden="true" />
    </button>
  );
}
