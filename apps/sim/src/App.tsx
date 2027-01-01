import { LAST } from "@loadbeam/cockpit/draw-track.ts";
import { AVAILABILITY, judge, normalRate } from "@loadbeam/cockpit/judge.ts";
import {
  type Attempt,
  canClick,
  INITIAL,
  nextOf,
  openedState,
  ownOnScreen,
  type Panel,
  type Plan,
  reduce,
  type State,
  testsAll,
} from "@loadbeam/cockpit/state.ts";
import { dotFor } from "@loadbeam/cockpit/traffic.ts";
import { dollars, sequence } from "@loadbeam/cockpit/words.ts";
import { bill } from "@loadbeam/engine/cost/bill.ts";
import type { Verdict } from "@loadbeam/engine/engine/goal.ts";
import type { Result, Stack } from "@loadbeam/engine/engine/types.ts";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import {
  COUNTED,
  type Counts,
  capNote,
  cappedIn,
  SURGE,
} from "@loadbeam/engine/scenarios/failures.ts";
import {
  labelOf,
  listed,
  OWN,
  playsAs,
} from "@loadbeam/engine/scenarios/own.ts";
import {
  buildStack,
  buildUsage,
  type Setup,
  zoneCount,
} from "@loadbeam/engine/scenarios/setup.ts";
import { BadLink, decodeLink } from "@loadbeam/engine/scenarios/share.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { Logo } from "@loadbeam/ui/Logo.tsx";
import { currentTheme, setTheme, type Theme } from "@loadbeam/ui/theme.ts";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Deck } from "./Deck.tsx";
import { FailurePanel } from "./FailurePanel.tsx";
import { Finish } from "./Finish.tsx";
import { Divider, FocusIcon, Rail, SwapIcon, useWide } from "./Folding.tsx";
import { LivePane } from "./LivePane.tsx";
import { readLayout, saveLayout } from "./layout.ts";
import { NumberField } from "./NumberField.tsx";
import { Playback } from "./playback.ts";
import { STACK_NAMES, StackPanel } from "./StackPanel.tsx";
import { Tuning } from "./Tuning.tsx";
import { markToured, toured } from "./tour.ts";
import { keysFor, SIDES, type Side, useResults } from "./use-results.ts";
import { readVersion, releaseOf } from "./version.ts";
import { Welcome } from "./Welcome.tsx";

// Most visits have seen it, so it loads only when it shows.
const Tour = lazy(() =>
  import("./Tour.tsx").then(({ Tour }) => ({ default: Tour })),
);

const PANELS: { id: Panel; label: string }[] = [
  { id: "stacks", label: "Stacks" },
  { id: "live", label: "Live" },
  { id: "failures", label: "Simulations" },
];
/** Read once: the page never changes version while open. */
const BUILD = readVersion();
const VERSION = releaseOf(BUILD).replace(/^(?=\d+\.\d+\.\d+$)/, "v");

/** How long a result stays before the next ticked failure plays. */
const HOLD_MS = 4000;

const prefersStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const billFor = ({ load }: Plan, setup: Setup) =>
  bill(buildStack(setup), setup.instanceType, buildUsage(load), AWS_PRICES);

const countTargets = (setup: Setup) => zoneCount(setup) * setup.targetsPerZone;
/** Says when each drawn target stands for several. */
const grouped = ({ represents }: Stack) => {
  if (!represents) return "";
  const size = Math.round(represents);
  return `, drawn in groups of ${size === represents ? "" : "about "}${size}`;
};

/**
 * A command line report's link holds one stack as both, so it asks to show
 * Proposed alone. The address is untrusted: only this exact value counts.
 */
const proposedView = () =>
  new URLSearchParams(window.location.search).get("view") === "proposed" &&
  window.location.hash.length > 1;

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
  const [onProposed] = useState(proposedView);
  const [state, dispatch] = useReducer(reduce, arrival.state);
  const [notice, setNotice] = useState(arrival.notice);
  const [finishing, setFinishing] = useState(false);
  // A shared link came to show a result, so only a plain first visit is welcomed.
  const [touring, setTouring] = useState<"welcome" | number | null>(() =>
    window.location.hash.length <= 1 && !toured() ? "welcome" : null,
  );
  /** The tab the visitor had, put back when the tour ends. */
  const tabBefore = useRef<Panel | null>(null);
  /** A run would play on unseen behind the tour, so it waits and then carries on. */
  const pausedForTour = useRef(false);
  const startTour = () => {
    pausedForTour.current = playback.running && playback.playing;
    if (pausedForTour.current) playback.pause();
    tabBefore.current = state.panel;
    markToured();
    setTouring(0);
  };
  const endTour = () => {
    markToured();
    setTouring(null);
    if (tabBefore.current) dispatch({ do: "panel", panel: tabBefore.current });
    tabBefore.current = null;
    if (pausedForTour.current) playback.play();
    pausedForTour.current = false;
    setMoveTo({ label: "Take the tour" });
  };
  const showPanel = useCallback(
    (panel: Panel) => dispatch({ do: "panel", panel }),
    [],
  );
  /** A failure whose result stays on screen before the run moves on. */
  const [held, setHeld] = useState<string | null>(null);
  /** The stack that takes most of the room, or null for half each. */
  const [large, setLarge] = useState<Side | null>(
    onProposed ? "proposed" : null,
  );
  const [playback] = useState(() => new Playback());
  const [layout, setLayout] = useState(readLayout);
  useEffect(() => saveLayout(layout), [layout]);
  /** The stacks from top to bottom, and the upper one's share of the height. */
  const order: readonly [Side, Side] = layout.flipped
    ? ["proposed", "today"]
    : ["today", "proposed"];
  const upper = layout.flipped ? 1 - layout.split : layout.split;
  const wide = useWide();
  /**
   * Which panels Focus has open, and what was expanded before it; null outside
   * Focus. Leaving puts the layout and Expand back as they were.
   */
  const [focus, setFocus] = useState<{
    stacks: boolean;
    failures: boolean;
    before: Side | null;
  } | null>(null);
  const open = focus ?? layout;
  /**
   * A control that hides takes keyboard focus with it, so its partner gets it.
   * The request is state, set with the change that hides the control, so it
   * is acted on after that render and not by one that was already pending.
   */
  const [moveTo, setMoveTo] = useState<{ label: string } | null>(null);
  useEffect(() => {
    if (moveTo) {
      document
        .querySelector<HTMLElement>(`[aria-label="${moveTo.label}"]`)
        ?.focus();
    }
  }, [moveTo]);
  const toggle = (panel: "stacks" | "failures") => {
    const name = panel === "stacks" ? "Customers and stacks" : "Simulations";
    setMoveTo({ label: open[panel] ? `Show ${name}` : `Fold ${name}` });
    if (focus) setFocus({ ...focus, [panel]: !focus[panel] });
    else setLayout({ ...layout, [panel]: !layout[panel] });
  };
  const inFocus = useRef(false);
  inFocus.current = focus !== null;
  const enterFocus = () => {
    setFocus({ stacks: false, failures: false, before: large });
    setMoveTo({ label: "Leave focus" });
    // Full screen is a bonus: Focus works in a window where it is refused.
    if (document.fullscreenEnabled && !document.fullscreenElement) {
      document.documentElement
        .requestFullscreen()
        // Focus may have been left while the browser was still deciding.
        .then(() => {
          if (!inFocus.current) document.exitFullscreen().catch(() => {});
        })
        .catch(() => {});
    }
  };
  const leaveFocus = () => {
    if (!focus) return;
    setLarge(focus.before);
    setFocus(null);
    setMoveTo({ label: "Focus on the diagrams" });
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
  const leave = useRef(leaveFocus);
  leave.current = leaveFocus;
  const focusing = focus !== null;
  useEffect(() => {
    if (!focusing) return;
    // The browser takes Escape to leave full screen; Focus goes with it.
    const follow = () => {
      if (!document.fullscreenElement) leave.current();
    };
    // Without full screen, Escape still leaves, unless it closes a menu first.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(":popover-open, dialog[open]")) return;
      leave.current();
    };
    document.addEventListener("fullscreenchange", follow);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("fullscreenchange", follow);
      document.removeEventListener("keydown", onEscape);
    };
  }, [focusing]);
  // Narrow screens show tabs, where Focus has no place.
  useEffect(() => {
    if (focusing && !wide) leave.current();
  }, [focusing, wide]);
  const { plan, failure, ticked, ran, dragFrom } = state;
  const { attempts, current, panel, shown } = state;
  // A run stays on screen while the settings change, until the next one.
  const view = shown?.plan ?? plan;
  const playing = shown?.failure ?? failure;
  const stale = shown !== null && !ran;
  const done = shown?.done ?? [];
  const known = done.includes(playing);
  const next = nextOf(ticked, done);
  const dragging = dragFrom !== null;
  const { goal } = plan;
  const { load } = view;

  const assessed = (result: Result) => judge(result, view);
  const { results, remembered, fix, error } = useResults(
    plan,
    view,
    failure,
    // Earlier results of the same attempt count towards its score.
    [
      ...new Set([
        ...ticked,
        ...(ran
          ? (attempts.find(({ id }) => id === current)?.tested ?? [])
          : []),
      ]),
    ],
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
  // The clock stands at the old end until the next failure resets it.
  const over = finished && known;
  // Scores stay known after their results have been forgotten.
  const scores = useRef(new Map<string, { met: number; of: number }>());
  const scoreOf = (attempt: Attempt) => {
    const { plan: tried, tested } = attempt;
    if (tested.length === 0) return null;
    const key = JSON.stringify([tried, tested]);
    const known = scores.current.get(key);
    if (known) return known;
    const all = keysFor(tried, "proposed");
    const keys = tested.map((id) => all[id] ?? "");
    const found = keys.flatMap((one) => remembered.get(one) ?? []);
    if (found.length < keys.length) return null;
    const met = found.filter((result) => judge(result, tried).met).length;
    const score = { met, of: keys.length };
    scores.current.set(key, score);
    return score;
  };
  // Kept now, because the results it comes from are forgotten in time.
  const onScreen = attempts.find(({ id }) => id === current);
  if (onScreen) scoreOf(onScreen);
  const before = JSON.stringify(state.before);
  const played = attempts
    .find((one) => JSON.stringify(one.plan) === before)
    ?.tested.includes(playing);
  // Breaks made by hand compare only when they are the same ones.
  const comparable =
    playing !== OWN ||
    JSON.stringify(state.before?.own) === JSON.stringify(view.own);
  const ghost =
    state.before && played && comparable
      ? (remembered.get(keysFor(state.before, "proposed")[playing] ?? "") ??
        null)
      : null;

  const onRun = () => {
    if (playback.running && playback.playing) playback.pause();
    // A plan that cannot run says why, and waits for a change.
    else if (error !== null) return;
    else if (!ran) dispatch({ do: "run" });
    else if (!playback.running) return;
    // It carries on where it was paused, then with what has not been tested.
    else if (playback.time >= LAST && next) dispatch({ do: "run" });
    // Played again, it starts afresh, so its timeline and events build up as
    // they did the first time.
    else if (playback.time >= LAST) playback.begin(false);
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
    if (typeof shown?.cut === "number") {
      playback.cut(shown.cut);
      return;
    }
    const moving = playback.playing || playback.running;
    playback.reset();
    if (moving && !prefersStill()) playback.play();
  }, [playback, shown?.run, shown?.replay, playing]);
  const ready =
    (ran || known) &&
    SIDES.every((side) => results[side][playing] !== undefined);
  // A run that is waiting to start waits for the tour to end, unseen otherwise.
  const touringNow = touring !== null;
  useEffect(() => {
    if (touringNow) return;
    if (ready && playback.held) playback.release(prefersStill());
    if (!ready || playback.running) return;
    playback.begin(known || prefersStill());
    // A failure that has already run opens at its end, paused: its result and
    // whole log, without playing it again. Run plays it again from the start.
    if (known) {
      playback.pause();
      playback.seek(LAST);
      return;
    }
    if (!prefersStill()) return;
    playback.pause();
    playback.seek(goal.recovery);
  }, [playback, ready, shown?.run, shown?.replay, playing, touringNow]);
  // A change stops the run where it is.
  useEffect(() => {
    if (stale) playback.pause();
  }, [playback, stale]);
  // Asks the clock itself, because the effects above may have just reset it.
  // With some failures ticked, each result stays a moment before the next one
  // plays. Test all shows one result at the end instead.
  useEffect(() => {
    if (!playback.finished) return;
    const more = nextOf(ticked, [...done, playing]) !== undefined;
    const hold = ran && more && !testsAll(ticked) && !prefersStill();
    if (hold && !known) setHeld(playing);
    dispatch({ do: "end", hold });
  }, [playback, finished, shown?.run, shown?.replay, playing]);
  useEffect(() => {
    if (held === null) return;
    const moveOn = setTimeout(() => {
      setHeld(null);
      dispatch({ do: "next", from: held });
    }, HOLD_MS);
    return () => clearTimeout(moveOn);
  }, [held]);
  const moveOn =
    held === null
      ? null
      : () => {
          setHeld(null);
          dispatch({ do: "next", from: held });
        };
  // Test all ends with how Proposed did across the run.
  const summary =
    ran && over && testsAll(ticked) && ticked.every((id) => done.includes(id))
      ? {
          met: ticked.filter((id) => verdicts.proposed[id]?.met).length,
          of: ticked.length,
        }
      : null;

  const complete =
    !dragging &&
    error === null &&
    SIDES.every((side) =>
      done.every((id) => remembered.has(keysFor(plan, side)[id] ?? "")),
    );
  const named = shown ? playing : ticked.length > 0 ? failure : null;
  const label = named === null ? "" : labelOf(named, plan.counts);
  const under = playsAs(playing, view.own);
  const ahead = ticked.filter((id) => !done.includes(id)).length;
  const progress =
    ticked.length > 1 && !known
      ? `, ${ticked.length - ahead + 1} of ${ticked.length},`
      : "";
  const peak = normalRate(load) * load.peak * (under === "surge" ? SURGE : 1);

  const { own } = plan;
  const built = {
    today: buildStack(plan.today),
    proposed: buildStack(plan.proposed),
  };
  // A count stops at all that the larger stack has, and says what it does to
  // the smaller one.
  const limits = Object.fromEntries(
    COUNTED.map((id) => [
      id,
      Math.max(1, cappedIn(built.today, id), cappedIn(built.proposed, id)),
    ]),
  ) as Counts;
  const capped = Object.fromEntries(
    COUNTED.map((id) => [
      id,
      capNote(id, plan.counts, [
        { name: STACK_NAMES.today, stack: built.today },
        { name: STACK_NAMES.proposed, stack: built.proposed },
      ]),
    ]),
  );
  const can = { now: canClick(state, true), next: canClick(state, false) };
  const perDot = dotFor(peak);
  const onStage = useMemo(
    () =>
      shown && {
        today: ownOnScreen(playing, view, "today"),
        proposed: ownOnScreen(playing, view, "proposed"),
      },
    [shown, playing, view],
  );

  return (
    <>
      <header className="bar" hidden={focusing}>
        <div className="brand">
          <a className="logo" href="https://loadbeam.io/">
            {/* The run's own arcs turn beside it, so it waits for them. */}
            <Logo quiet={() => playback.playing} />
            Loadbeam
          </a>
          <span className="version" title={BUILD}>
            {VERSION}
          </span>
        </div>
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
        <button
          type="button"
          className="help"
          aria-label="Take the tour"
          title="Take the tour"
          onClick={startTour}
        >
          ?
        </button>
        <button
          type="button"
          className="focus"
          aria-label="Focus on the diagrams"
          title="Fold both panels and go full screen. Escape leaves."
          onClick={enterFocus}
        >
          <FocusIcon />
        </button>
        <button
          type="button"
          className="finish-button"
          disabled={!ran || done.length === 0 || !complete}
          title={
            ran && done.length > 0 && complete
              ? "What to change, what it costs, the report and the Terraform"
              : "Run a simulation first"
          }
          onClick={() => {
            if (playback.running) playback.pause();
            setFinishing(true);
          }}
        >
          Finish
        </button>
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
      <main
        data-panel={panel}
        data-stacks={open.stacks ? undefined : "folded"}
        data-failures={open.failures ? undefined : "folded"}
      >
        {!open.stacks && (
          <Rail
            edge="left"
            name="Customers and stacks"
            onOpen={() => toggle("stacks")}
          />
        )}
        <StackPanel
          plan={plan}
          dispatch={dispatch}
          onFold={() => toggle("stacks")}
        />
        <section
          className="live"
          data-large={large ?? undefined}
          data-flipped={layout.flipped || undefined}
          aria-label="Live traffic"
          style={
            wide && large === null
              ? {
                  gridTemplateRows: `minmax(0, ${upper}fr) 1px minmax(0, ${1 - upper}fr)`,
                }
              : undefined
          }
        >
          {large === null && (
            <button
              type="button"
              className="swap"
              aria-label={`Put ${STACK_NAMES[order[1]]} on top`}
              title={`Put ${STACK_NAMES[order[1]]} on top`}
              style={{ top: `${(wide ? upper : 0.5) * 100}%` }}
              onClick={() => setLayout({ ...layout, flipped: !layout.flipped })}
            >
              <SwapIcon />
            </button>
          )}
          {order.flatMap((side, i) => [
            ...(i === 1 && wide && large === null
              ? [
                  <Divider
                    key="divider"
                    split={upper}
                    names={[STACK_NAMES[order[0]], STACK_NAMES[order[1]]]}
                    onSplit={(split) =>
                      setLayout({
                        ...layout,
                        split: layout.flipped ? 1 - split : split,
                      })
                    }
                  />,
                ]
              : []),
            <LivePane
              key={side}
              name={STACK_NAMES[side]}
              summary={`${countTargets(view[side]).toLocaleString("en")} targets${grouped(stacks[side])}, ${dollars(billFor(view, view[side]).total)} a month`}
              stack={stacks[side]}
              capacity={view[side].capacity * (stacks[side].represents ?? 1)}
              load={load}
              failure={under}
              result={results[side][playing]}
              ran={shown !== null}
              stale={stale}
              peak={peak}
              shown={onStage?.[side] ?? null}
              now={ran ? (onStage?.[side] ?? null) : null}
              next={plan.own}
              onBreak={(region, zone, what, time) =>
                dispatch({ do: "break", region, zone, what, time })
              }
              onShift={(region, zone, time) =>
                dispatch({ do: "shift", side, region, zone, time })
              }
              onAct={(place, deed, time) =>
                dispatch({ do: "act", hit: { ...place, side, deed }, time })
              }
              side={side}
              can={can}
              perDot={perDot}
              size={
                large === null ? "half" : large === side ? "large" : "strip"
              }
              onResize={() => setLarge(large === side ? null : side)}
              playback={playback}
            >
              {side === "proposed" && (
                <Tuning
                  failure={failure}
                  setup={plan.proposed}
                  dispatch={dispatch}
                />
              )}
            </LivePane>,
          ])}
        </section>
        <FailurePanel
          selected={playing}
          broken={own ? sequence(own, built) : ""}
          listed={listed(plan.own)}
          ticked={ticked}
          done={done}
          ran={ran}
          stale={stale}
          results={results}
          verdicts={verdicts}
          fix={fix}
          proposed={plan.proposed}
          counts={plan.counts}
          limits={limits}
          capped={capped}
          bills={bills}
          pricesFrom={AWS_PRICES.checkedOn}
          playback={playback}
          dispatch={dispatch}
          onFold={() => toggle("failures")}
        />
        {!open.failures && (
          <Rail
            edge="right"
            name="Simulations"
            onOpen={() => toggle("failures")}
          >
            {shown !== null && (
              <span className="quiet" role="status">
                {done.length} of{" "}
                {
                  listed(plan.own).filter(
                    (id) => ticked.includes(id) || done.includes(id),
                  ).length
                }{" "}
                done
              </span>
            )}
          </Rail>
        )}
      </main>
      <Deck
        ran={ran}
        finished={over}
        stale={stale}
        failure={playing}
        label={label}
        perDot={perDot}
        progress={progress}
        nothing={!ran && ticked.length === 0}
        own={view.own}
        load={load}
        goal={view.goal.recovery}
        stacks={stacks}
        results={pick(results, playing)}
        verdicts={pick(verdicts, playing)}
        summary={summary}
        everything={testsAll(ticked)}
        onMoveOn={moveOn}
        ghost={ghost}
        attempts={attempts}
        current={current}
        scoreOf={scoreOf}
        costOf={(attempt) => billFor(attempt.plan, attempt.plan.proposed).total}
        error={error}
        playback={playback}
        onRun={onRun}
        startOn={onProposed ? "proposed" : null}
        dispatch={dispatch}
        onLeaveFocus={focusing ? leaveFocus : null}
      />
      {touring === "welcome" && (
        <Welcome onStart={startTour} onClose={endTour} />
      )}
      {typeof touring === "number" && (
        <Suspense fallback={null}>
          <Tour
            at={touring}
            onGo={setTouring}
            onClose={endTour}
            onPanel={showPanel}
          />
        </Suspense>
      )}
      {finishing && (
        <Finish
          shared={{
            ...plan,
            failure: known ? playing : (done.at(-1) ?? failure),
            tests: listed(plan.own).filter((id) => done.includes(id)),
          }}
          results={results}
          verdicts={verdicts}
          bills={bills}
          onClose={() => setFinishing(false)}
        />
      )}
    </>
  );
}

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
