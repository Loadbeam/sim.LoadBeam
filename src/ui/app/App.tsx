import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { bill } from "../../cost/bill.ts";
import { assess, type Verdict } from "../../engine/goal.ts";
import type { Result } from "../../engine/types.ts";
import { ENGINE_VERSION } from "../../engine/version.ts";
import { FAILURES, SURGE } from "../../scenarios/failures.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
  type Load,
  type Setup,
} from "../../scenarios/setup.ts";
import { BadLink, decodeLink } from "../../scenarios/share.ts";
import { AWS_PRICES } from "../../vendors/aws-prices.ts";
import { currentTheme, setTheme, type Theme } from "../theme.ts";
import { Deck } from "./Deck.tsx";
import { FailurePanel } from "./FailurePanel.tsx";
import { Finish } from "./Finish.tsx";
import { LivePane } from "./LivePane.tsx";
import { NumberField } from "./NumberField.tsx";
import { Playback } from "./playback.ts";
import { STACK_NAMES, StackPanel } from "./StackPanel.tsx";
import {
  type Attempt,
  INITIAL,
  openedState,
  type Panel,
  type Plan,
  reduce,
  type State,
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

/** A shared link in the address, or the first example. */
function openLink(): { state: State; notice: string | null } {
  try {
    const opened = decodeLink(window.location.hash);
    if (!opened) return { state: INITIAL, notice: null };
    const { engine, ...shared } = opened;
    const notice =
      engine === ENGINE_VERSION
        ? null
        : "This link was made with another version of the simulator, so its results may differ.";
    return { state: openedState(shared), notice };
  } catch (error) {
    if (!(error instanceof BadLink)) throw error;
    return { state: INITIAL, notice: `${error.message} Showing the example.` };
  }
}

export function App() {
  const [arrival] = useState(openLink);
  const [state, dispatch] = useReducer(reduce, arrival.state);
  const [notice, setNotice] = useState(arrival.notice);
  const [finishing, setFinishing] = useState(false);
  const [playback] = useState(() => new Playback());
  const { plan, failure, ran, ended, known, dragFrom } = state;
  const { attempts, current, panel, shown } = state;
  // A run stays on screen while the settings change, until the next one.
  const view = shown?.plan ?? plan;
  const playing = shown?.failure ?? failure;
  const stale = shown !== null && !ran;
  const dragging = dragFrom !== null;
  const { goal } = plan;
  const { load } = view;

  const assessed = (result: Result) => judge(result, view);
  const { results, remembered, fix, error } = useResults(
    plan,
    view,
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
      today: buildStack(view.today),
      proposed: buildStack(view.proposed),
    }),
    [view.today, view.proposed],
  );
  const bills = useMemo(
    () => ({
      today: billFor(plan, plan.today),
      proposed: billFor(plan, plan.proposed),
    }),
    [plan],
  );

  const finished = useSyncExternalStore(
    playback.watch,
    () => playback.finished,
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
  const ghost = state.before
    ? (remembered.get(keysFor(state.before, "proposed")[playing] ?? "") ?? null)
    : null;

  const onRun = () => {
    // A plan that cannot run says why, and waits for a change.
    if (error !== null) return;
    if (!ran) dispatch({ do: "run" });
    else if (!playback.running) return;
    // It carries on where it was paused, or starts over from the end.
    else if (playback.playing) playback.pause();
    else playback.play();
  };

  // A link pasted into an open page changes only what follows the #.
  useEffect(() => {
    const reload = () => window.location.reload();
    window.addEventListener("hashchange", reload);
    return () => window.removeEventListener("hashchange", reload);
  }, []);

  // Before the first run, traffic already flows unless motion is unwelcome.
  useEffect(() => {
    if (!prefersStill()) playback.play();
    return () => playback.pause();
  }, [playback]);
  // Another run or failure has not been seen yet, so the clock goes back.
  useEffect(() => {
    const moving = playback.playing || playback.running;
    playback.reset();
    if (moving && !prefersStill()) playback.play();
  }, [playback, shown?.run, playing]);
  const ready =
    ran && SIDES.every((side) => results[side][playing] !== undefined);
  useEffect(() => {
    if (!ready || playback.running) return;
    playback.begin(known || prefersStill());
    if (!prefersStill()) return;
    playback.pause();
    playback.seek(goal.recovery);
  }, [playback, ready, shown?.run, playing]);
  // A change stops the run where it is.
  useEffect(() => {
    if (stale) playback.pause();
  }, [playback, stale]);
  useEffect(() => {
    if (finished) dispatch({ do: "end" });
  }, [finished]);

  const complete =
    !dragging &&
    error === null &&
    SIDES.every((side) =>
      Object.values(keysFor(plan, side)).every((key) => remembered.has(key)),
    );
  const label = FAILURES.find(({ id }) => id === playing)?.label ?? "";
  const peak = normalRate(load) * load.peak * (playing === "surge" ? SURGE : 1);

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
        {attempts.length > 0 && (
          <button
            type="button"
            className="link"
            disabled={!ran || !ended || !complete}
            onClick={() => setFinishing(true)}
          >
            Finish
          </button>
        )}
        <ThemeSwitch />
      </header>
      {notice && (
        <p className="notice" role="alert">
          {notice}
          <button
            type="button"
            className="link"
            onClick={() => setNotice(null)}
          >
            Close
          </button>
        </p>
      )}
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
              summary={`${countTargets(view[side])} targets, ${dollars(billFor(view, view[side]).total)} a month`}
              stack={stacks[side]}
              capacity={view[side].capacity}
              load={load}
              failure={playing}
              result={results[side][playing]}
              ran={shown !== null}
              stale={stale}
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
          ran={ended}
          stale={stale}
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
        ended={ended}
        finished={finished}
        stale={stale}
        failure={playing}
        label={label}
        load={load}
        goal={view.goal.recovery}
        stacks={stacks}
        results={pick(results, playing)}
        verdicts={pick(verdicts, playing)}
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
      {finishing && (
        <Finish
          shared={{ ...plan, failure }}
          results={results}
          verdicts={verdicts}
          bills={bills}
          onClose={() => setFinishing(false)}
        />
      )}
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
