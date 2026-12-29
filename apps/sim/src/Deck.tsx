import {
  drawTrack,
  FIRST,
  LAST,
  timeAt,
} from "@loadbeam/cockpit/draw-track.ts";
import { logOf, plainLog, reachedBy } from "@loadbeam/cockpit/log.ts";
import type { Action, Attempt } from "@loadbeam/cockpit/state.ts";
import {
  describeTraffic,
  ratesAt,
  TABLE_TIMES,
} from "@loadbeam/cockpit/traffic.ts";
import {
  clock,
  dollars,
  finding,
  outcome,
  percent,
  reasons,
} from "@loadbeam/cockpit/words.ts";
import type { Verdict } from "@loadbeam/engine/engine/goal.ts";
import type { Result, Stack } from "@loadbeam/engine/engine/types.ts";
import { FAILS_AT } from "@loadbeam/engine/scenarios/failures.ts";
import { OWN, type Own, playsAs } from "@loadbeam/engine/scenarios/own.ts";
import type { Load } from "@loadbeam/engine/scenarios/setup.ts";
import { type Palette, readPalette } from "@loadbeam/ui/canvas.ts";
import { onThemeChange } from "@loadbeam/ui/theme.ts";
import {
  type CSSProperties,
  type Dispatch,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Console } from "./Console.tsx";
import { FocusIcon, useWide } from "./Folding.tsx";
import { Lift } from "./Lift.tsx";
import type { Playback } from "./playback.ts";
import { STACK_NAMES } from "./StackPanel.tsx";
import { SIDES, type Side } from "./use-results.ts";

export interface Score {
  met: number;
  of: number;
}

interface Props {
  /** Whether the plan, as it is now, has been run. */
  ran: boolean;
  /** Whether the selected failure has played to its end. */
  finished: boolean;
  /** Whether the settings have changed since the run on screen. */
  stale: boolean;
  failure: string;
  label: string;
  /** Which of several failures this is, such as ", 2 of 4,". */
  progress: string;
  /** Whether no failure is ticked, so that Run has nothing to do. */
  nothing: boolean;
  /** What was broken by hand in the run on screen. */
  own: Own | null;
  load: Load;
  goal: number;
  stacks: Record<Side, Stack>;
  results: Partial<Record<Side, Result>>;
  verdicts: Partial<Record<Side, Verdict>>;
  /** At the end of Test all: in how many of the failures Proposed met the goal. */
  summary: { met: number; of: number } | null;
  /** Whether every built-in simulation is ticked, so results wait for the end. */
  everything: boolean;
  /** Moves on to the next failure while a result is held, else null. */
  onMoveOn: (() => void) | null;
  ghost: Result | null;
  attempts: Attempt[];
  current: number | null;
  scoreOf: (attempt: Attempt) => Score | null;
  costOf: (attempt: Attempt) => number;
  /** Requests a second that one dot stands for. */
  perDot: number;
  error: string | null;
  playback: Playback;
  onRun: () => void;
  dispatch: Dispatch<Action>;
  /** In Focus, the player is one row with a way out. */
  onLeaveFocus: (() => void) | null;
  /** Opens on one stack's events, as a command line report's link asks. */
  startOn?: Side | null;
}

const TABS = ["Status", "Events", "Attempts", "Numbers", "Table"] as const;
const SPEEDS = [1, 2, 4];

export function Deck(props: Props) {
  const { ran, finished, stale, playback, onRun, error } = props;
  const [chosen, setTab] = useState<(typeof TABS)[number]>(
    props.startOn ? "Events" : "Status",
  );
  // Focus keeps one row: the timeline and its result.
  const tab = props.onLeaveFocus ? "Status" : chosen;
  const [only, setOnly] = useState<Side | null>(props.startOn ?? null);
  const [follow, setFollow] = useState(true);
  const [copied, setCopied] = useState("");
  // The button says what happened, then goes back to its name.
  useEffect(() => {
    if (!copied) return;
    const back = setTimeout(() => setCopied(""), 2000);
    return () => clearTimeout(back);
  }, [copied]);
  // Every tab but Status can stand over the diagram, on a wide screen. It comes
  // back to the same height on return within a visit, and starts down on the next.
  const wide = useWide();
  const [raise, setRaise] = useState(0);
  const lifts = wide && !props.onLeaveFocus && tab !== "Status";
  const raised = lifts ? raise : 0;
  // Built only while Events shows, from inputs that keep their identity.
  const { today, proposed } = props.results;
  const events = tab === "Events";
  const lines = useMemo(
    () =>
      events
        ? logOf(
            props.label,
            { today, proposed },
            props.stacks,
            props.failure,
            props.own,
          )
        : [],
    [
      events,
      props.label,
      today,
      proposed,
      props.stacks,
      props.failure,
      props.own,
    ],
  );
  useSyncExternalStore(playback.watch, playback.getVersion);
  const { playing, running, speed } = playback;
  const waiting = ran && !running && error === null;

  return (
    <footer
      className={props.onLeaveFocus ? "deck slim" : "deck"}
      data-raised={raised > 0 ? "" : undefined}
      style={
        raised > 0 ? ({ "--raise": `${raised}px` } as CSSProperties) : undefined
      }
    >
      {lifts && <Lift raise={raise} onRaise={setRaise} />}
      <div className="transport">
        <button type="button" className="run" onClick={onRun}>
          {waiting ? "Running…" : running && playing ? "Pause" : "Run"}
        </button>
        {!ran && !stale && (
          <button
            type="button"
            aria-label={playing ? "Stop the moving dots" : "Move the dots"}
            onClick={() => (playing ? playback.pause() : playback.play())}
          >
            {playing ? "❚❚" : "▶"}
          </button>
        )}
        {ran && (
          <button
            type="button"
            aria-label="Skip to the result"
            onClick={() => playback.skip()}
          >
            ⇥
          </button>
        )}
        <button
          type="button"
          aria-label="Reset: clear what ran, what is selected and what was broken"
          title="Reset"
          onClick={() => {
            playback.reset();
            props.dispatch({ do: "reset" });
          }}
        >
          ↺
        </button>
        <button
          type="button"
          aria-label={`Speed ${speed} times. Change it`}
          onClick={() => {
            const next = (SPEEDS.indexOf(speed) + 1) % SPEEDS.length;
            playback.setSpeed(SPEEDS[next] ?? 1);
          }}
        >
          {speed}×
        </button>
        <Clock playback={playback} />
        <p className="quiet">{props.label}</p>
        <p className="scale quiet">
          One dot is {props.perDot}{" "}
          {props.perDot === 1 ? "request" : "requests"} a second
        </p>
      </div>
      <div className="panel">
        <div className="tabs">
          <div role="tablist" aria-label="Run details">
            {TABS.map((name, i) => (
              <button
                key={name}
                type="button"
                role="tab"
                id={`tab-${name}`}
                aria-selected={name === tab}
                aria-controls="details"
                tabIndex={name === tab ? 0 : -1}
                onClick={() => setTab(name)}
                onKeyDown={(event) => {
                  const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
                  const next = move && TABS.at((i + move) % TABS.length);
                  if (!next) return;
                  setTab(next);
                  document.getElementById(`tab-${next}`)?.focus();
                }}
              >
                {name}
              </button>
            ))}
          </div>
          {tab === "Events" && (
            <div className="tools">
              <fieldset className="only">
                <legend className="hidden">Show the events of</legend>
                {[null, ...SIDES].map((side) => (
                  <button
                    key={side ?? "both"}
                    type="button"
                    aria-pressed={only === side}
                    onClick={() => setOnly(side)}
                  >
                    {side ? STACK_NAMES[side] : "All"}
                  </button>
                ))}
              </fieldset>
              <label>
                <input
                  type="checkbox"
                  checked={follow}
                  onChange={(event) => setFollow(event.target.checked)}
                />
                Follow the clock
              </label>
              <button
                type="button"
                className="copy-log"
                onClick={() => {
                  const played = finished
                    ? lines
                    : lines.slice(0, reachedBy(lines, playback.reached));
                  const shown = played.filter(
                    ({ side }) =>
                      only === null || side === null || side === only,
                  );
                  // Cleared first, so a second copy is announced too.
                  setCopied("");
                  navigator.clipboard.writeText(plainLog(shown)).then(
                    () => setCopied("Log copied."),
                    () => setCopied("The log could not be copied."),
                  );
                }}
              >
                {copied === "Log copied."
                  ? "Copied"
                  : copied
                    ? "Not copied"
                    : "Copy log"}
              </button>
              <span className="hidden" role="status">
                {copied}
              </span>
            </div>
          )}
        </div>
        <div
          id="details"
          role="tabpanel"
          aria-labelledby={`tab-${tab}`}
          className={tab === "Status" ? "timeline" : undefined}
          // The timeline takes the keyboard itself; the other tabs scroll.
          tabIndex={tab === "Status" ? undefined : 0}
        >
          {tab === "Status" ? (
            <>
              <TimelinePlot {...props} />
              <ResultLine {...props} />
            </>
          ) : tab === "Attempts" && props.attempts.length > 0 ? (
            <Attempts {...props} />
          ) : !ran && !stale ? (
            <p className="quiet">Press Run to see what happens.</p>
          ) : tab === "Events" ? (
            props.results.today || props.results.proposed ? (
              <Console
                lines={lines}
                only={only}
                follow={follow}
                finished={finished}
                playback={playback}
              />
            ) : (
              <p className="quiet">Running…</p>
            )
          ) : !finished ? (
            <p className="quiet">This shows when the run ends.</p>
          ) : tab === "Numbers" ? (
            <Numbers {...props} />
          ) : (
            <TrafficTable {...props} />
          )}
        </div>
      </div>
      {props.onLeaveFocus && (
        <div className="leave">
          <button
            type="button"
            aria-label="Leave focus"
            title="Leave focus. Escape does it too."
            onClick={props.onLeaveFocus}
          >
            <FocusIcon leave />
          </button>
        </div>
      )}
    </footer>
  );
}

function Clock({ playback }: { playback: Playback }) {
  const element = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const draw = () => {
      if (element.current) element.current.textContent = clock(playback.time);
    };
    draw();
    return playback.onFrame(draw);
  }, [playback]);
  return <span ref={element} className="clock" />;
}

/** How long a met goal stays green, before the line is plain again. */
const GREEN_MS = 4000;

/**
 * The finding under the timeline. A result turns it green when Proposed met
 * the goal and red when it did not: after each failure when only some are
 * ticked, and once at the end of Test all. Green fades back to a plain line,
 * and either can be closed sooner.
 */
function ResultLine(props: Props) {
  const { error, ran, finished, stale, verdicts, summary, everything } = props;
  const result = props.results.proposed;
  const met = summary ? summary.met === summary.of : verdicts.proposed?.met;
  const shows =
    error === null &&
    ran &&
    finished &&
    !stale &&
    met !== undefined &&
    (summary !== null || !everything);
  // The result itself says which one was closed, so the next one shows.
  const [closed, setClosed] = useState<Result | undefined>();
  const tone = shows && result !== closed ? (met ? "met" : "missed") : null;
  useEffect(() => {
    if (tone !== "met" || summary) return;
    const fade = setTimeout(() => setClosed(result), GREEN_MS);
    return () => clearTimeout(fade);
  }, [tone, summary, result]);
  return (
    <div className={tone ? `result ${tone}` : "result"}>
      <p className="finding" role="status">
        {error ?? <Finding {...props} />}
      </p>
      {tone && (
        <button
          type="button"
          className="close"
          aria-label="Close the result"
          onClick={() => {
            setClosed(result);
            props.onMoveOn?.();
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}

function Finding(props: Props) {
  const { ran, finished, stale, results, verdicts, goal } = props;
  const label = `${props.label}${props.progress}`;
  const { playing, running } = props.playback;
  if (props.nothing) return "Select at least one simulation, then press Run.";
  if (stale) {
    return "This is still the last run. Press Run to see what your changes do.";
  }
  if (!ran)
    return `${props.label} is up first. Change anything, then press Run.`;
  const result = results.proposed;
  const verdict = verdicts.proposed;
  if (!result || !verdict) return "Running…";
  if (!finished) {
    return running && !playing
      ? "Paused. Press Run to carry on."
      : `${label} is running. The result shows at the end.`;
  }
  if (props.summary) {
    const { met, of } = props.summary;
    const count = met === of ? `all ${of}` : `${met} of ${of}`;
    return (
      <strong>
        {STACK_NAMES.proposed} meets the goal in {count} failures tested.
      </strong>
    );
  }
  const why = result.failed > 0 ? ` ${reasons(result)}` : "";
  return (
    <>
      <strong>{finding(STACK_NAMES.proposed, result, verdict, goal)}</strong>
      {why}
    </>
  );
}

function TimelinePlot(props: Props) {
  const { playback } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let palette: Palette = readPalette(element);
    const draw = () => {
      // The old picture stays while what happens after a break is worked out.
      if (playback.held) return;
      const { ran, stale, results, ghost, goal, failure, own } = latest.current;
      const marks =
        failure === OWN
          ? [
              ...[...(own?.breaks ?? []), ...(own?.shifts ?? [])].flatMap(
                ({ at, until }) => [at, until ?? at],
              ),
              ...(own?.hits ?? []).map(({ at }) => at),
            ].map((at) => at - FAILS_AT)
          : [];
      const lanes = SIDES.map((side) => ({
        name: STACK_NAMES[side],
        result: ran || stale ? (results[side] ?? null) : null,
      }));
      const { time, reached } = playback;
      drawTrack(element, palette, {
        lanes,
        ghost,
        goal,
        marks,
        time,
        reached,
      });
      element.setAttribute("aria-valuenow", String(Math.round(time)));
      element.setAttribute("aria-valuetext", clock(time));
    };
    const recolour = () => {
      palette = readPalette(element);
      draw();
    };
    const sizes = new ResizeObserver(draw);
    sizes.observe(element);
    void document.fonts.ready.then(draw);
    const stopFrames = playback.onFrame(draw);
    const stopTheme = onThemeChange(recolour);
    return () => {
      sizes.disconnect();
      stopFrames();
      stopTheme();
    };
  }, [playback]);

  // Reaching the end starts the next failure. Whatever is still held down then
  // belongs to the old one.
  const held = useRef("");
  const seek = (clientX: number) => {
    const box = canvas.current?.getBoundingClientRect();
    if (box) playback.seek(timeAt(clientX - box.left, box.width));
  };
  const moves: Record<string, number> = {
    ArrowLeft: -5,
    ArrowDown: -5,
    ArrowRight: 5,
    ArrowUp: 5,
    PageDown: -30,
    PageUp: 30,
    Home: FIRST - LAST,
    End: LAST - FIRST,
  };
  return (
    <canvas
      ref={canvas}
      role="slider"
      tabIndex={0}
      aria-label="Time since the failure"
      aria-valuemin={FIRST}
      aria-valuemax={LAST}
      aria-valuenow={FIRST}
      onPointerDown={(event) => {
        if (playback.held) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        held.current = props.failure;
        playback.pause();
        seek(event.clientX);
      }}
      onPointerMove={(event) => {
        if (event.buttons > 0 && held.current === props.failure)
          seek(event.clientX);
      }}
      onKeyDown={(event) => {
        const move = moves[event.key];
        if (move === undefined || playback.held) return;
        event.preventDefault();
        if (!event.repeat) held.current = props.failure;
        else if (held.current !== props.failure) return;
        playback.pause();
        playback.seek(playback.time + move);
      }}
    />
  );
}

function Attempts(props: Props) {
  const { attempts, current, scoreOf, costOf, dispatch } = props;
  return (
    <ul className="attempts">
      {attempts.toReversed().map((attempt) => {
        const score = scoreOf(attempt);
        return (
          <li key={attempt.id}>
            <button
              type="button"
              aria-current={attempt.id === current}
              onClick={() => dispatch({ do: "restore", id: attempt.id })}
            >
              <span>{attempt.label}</span>
              <span>{score ? `${score.met} of ${score.of}` : "…"}</span>
              <span>{dollars(costOf(attempt))}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Numbers({ results, verdicts }: Props) {
  const rows: [string, (result: Result, verdict: Verdict) => string][] = [
    ["Outcome", (result) => outcome(result)],
    [
      "Failed requests",
      ({ failed, sampleRatio }) =>
        Math.round(failed / sampleRatio).toLocaleString("en"),
    ],
    ["Worst second", ({ peakErrorRate }) => percent(peakErrorRate)],
    [
      "First routing change",
      ({ timeToDetection }) =>
        timeToDetection === null ? "None" : clock(timeToDetection),
    ],
    [
      "Month’s error budget used",
      (_, { budgetUsed }) =>
        budgetUsed > 1 ? `${budgetUsed.toFixed(1)}×` : percent(budgetUsed),
    ],
    [
      "Latency p50, p95, p99",
      ({ latencyMs }) =>
        latencyMs
          ? `${Math.round(latencyMs.p50)}, ${Math.round(latencyMs.p95)}, ${Math.round(latencyMs.p99)} ms`
          : "None served",
    ],
    [
      "Requests simulated",
      ({ sampleRatio }) => (sampleRatio === 1 ? "All" : percent(sampleRatio)),
    ],
  ];
  return (
    <table className="numbers">
      <thead>
        <tr>
          <td />
          <th scope="col">Current</th>
          <th scope="col">Proposed</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, read]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            {SIDES.map((side) => {
              const result = results[side];
              const verdict = verdicts[side];
              return (
                <td key={side}>
                  {result && verdict ? read(result, verdict) : "…"}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Both charts in numbers, every this many seconds. */
function TrafficTable({ results, stacks, load, failure, own }: Props) {
  const describe = (side: Side, time: number) => {
    const result = results[side];
    if (!result) return "…";
    const at = time + FAILS_AT;
    return describeTraffic(
      result,
      stacks[side],
      at,
      ratesAt(load, playsAs(failure, own), at),
    );
  };
  return (
    <table className="numbers">
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col">Current</th>
          <th scope="col">Proposed</th>
        </tr>
      </thead>
      <tbody>
        {TABLE_TIMES.map((time) => (
          <tr key={time}>
            <th scope="row">{clock(time)}</th>
            {SIDES.map((side) => (
              <td key={side}>{describe(side, time)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
