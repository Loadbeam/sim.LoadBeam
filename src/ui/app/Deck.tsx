import {
  type Dispatch,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Verdict } from "../../engine/goal.ts";
import type { Result, Stack } from "../../engine/types.ts";
import { FAILS_AT } from "../../scenarios/failures.ts";
import { type Palette, readPalette } from "../canvas.ts";
import { onThemeChange } from "../theme.ts";
import { drawTrack, FIRST, LAST, timeAt } from "./draw-track.ts";
import { LEAD_IN, type Playback } from "./playback.ts";
import { STACK_NAMES } from "./StackPanel.tsx";
import type { Action, Attempt } from "./state.ts";
import { trafficAt } from "./traffic.ts";
import { SIDES, type Side } from "./use-results.ts";
import {
  clock,
  dollars,
  finding,
  outcome,
  percent,
  reasons,
  stories,
} from "./words.ts";

export interface Score {
  met: number;
  of: number;
}

interface Props {
  ran: boolean;
  failure: string;
  goal: number;
  stacks: Record<Side, Stack>;
  results: Partial<Record<Side, Result>>;
  verdicts: Partial<Record<Side, Verdict>>;
  ghost: Result | null;
  attempts: Attempt[];
  current: number | null;
  scoreOf: (attempt: Attempt) => Score | null;
  costOf: (attempt: Attempt) => number;
  error: string | null;
  playback: Playback;
  onRun: () => void;
  dispatch: Dispatch<Action>;
}

const TABS = ["Attempts", "Events", "Numbers", "Table"] as const;
const SPEEDS = [1, 2, 4];

export function Deck(props: Props) {
  const { ran, playback, onRun, error } = props;
  const [tab, setTab] = useState<(typeof TABS)[number]>("Attempts");
  useSyncExternalStore(playback.watch, playback.getVersion);
  const { playing, speed } = playback;

  return (
    <footer className="deck">
      <div className="transport">
        <button type="button" className="run" onClick={onRun}>
          {!ran ? "Run" : playing ? "Pause" : "Play"}
        </button>
        {!ran && (
          <button
            type="button"
            aria-label={playing ? "Stop the moving dots" : "Move the dots"}
            onClick={() => (playing ? playback.pause() : playback.play())}
          >
            {playing ? "❚❚" : "▶"}
          </button>
        )}
        <button
          type="button"
          aria-label="Back to the start"
          onClick={() => playback.seek(LEAD_IN)}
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
        <p className="quiet">{props.failure}</p>
      </div>
      <div className="timeline">
        <TimelinePlot {...props} />
        <p className="finding" role="status">
          {error ?? <Finding {...props} />}
        </p>
      </div>
      <div className="log">
        <div role="tablist" aria-label="Details">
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
        <div
          id="details"
          role="tabpanel"
          aria-labelledby={`tab-${tab}`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: It scrolls, so keyboards must reach it.
          tabIndex={0}
        >
          {!ran ? (
            <p className="quiet">Press Run to see what happens.</p>
          ) : tab === "Attempts" ? (
            <Attempts {...props} />
          ) : tab === "Events" ? (
            <Events {...props} />
          ) : tab === "Numbers" ? (
            <Numbers {...props} />
          ) : (
            <TrafficTable {...props} />
          )}
        </div>
      </div>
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

function Finding({ ran, results, verdicts, goal, failure }: Props) {
  if (!ran) return `${failure} is up first. Change anything, then press Run.`;
  const result = results.proposed;
  const verdict = verdicts.proposed;
  if (!result || !verdict) return "Running…";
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
      const { ran, results, ghost, goal } = latest.current;
      const lanes = SIDES.map((side) => ({
        name: STACK_NAMES[side],
        result: ran ? (results[side] ?? null) : null,
      }));
      const { time } = playback;
      drawTrack(element, palette, { lanes, ghost, goal, time });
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
        event.currentTarget.setPointerCapture(event.pointerId);
        playback.pause();
        seek(event.clientX);
      }}
      onPointerMove={(event) => {
        if (event.buttons > 0) seek(event.clientX);
      }}
      onKeyDown={(event) => {
        const move = moves[event.key];
        if (move === undefined) return;
        event.preventDefault();
        playback.pause();
        playback.seek(playback.time + move);
      }}
    />
  );
}

function Attempts({ attempts, current, scoreOf, costOf, dispatch }: Props) {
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

function Events({ results, stacks, playback }: Props) {
  return SIDES.map((side) => {
    const result = results[side];
    const events = result ? stories(result, stacks[side]) : [];
    return (
      <div key={side} className="events">
        <h3>{STACK_NAMES[side]}</h3>
        {events.length === 0 && (
          <p className="quiet">Nothing changed its routing.</p>
        )}
        <ol>
          {events.map(({ at, text, because }) => (
            <li key={`${at}${text}`}>
              <button
                type="button"
                onClick={() => {
                  playback.pause();
                  playback.seek(at);
                }}
              >
                <span className="when">{clock(at)}</span>
                <span>
                  {text} <span className="quiet">{because}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    );
  });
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
          <th scope="col">Today</th>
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
const TABLE_STEP = 15;

function TrafficTable({ results, stacks }: Props) {
  const times = Array.from(
    { length: Math.floor((LAST - FIRST) / TABLE_STEP) + 1 },
    (_, i) => FIRST + i * TABLE_STEP,
  );
  const describe = (side: Side, time: number) => {
    const result = results[side];
    if (!result) return "…";
    const stack = stacks[side];
    const { total, toZone } = trafficAt(result, stack, time + FAILS_AT);
    const failing = percent(total.sent > 0 ? total.failed / total.sent : 0);
    const zones = toZone.flatMap((flows, region) =>
      flows.map(({ sent }, i) => {
        const name = stack.regions[region]?.zones[i]?.name ?? "";
        return `${name} ${Math.round(sent)}/s`;
      }),
    );
    return `${failing} failing. ${zones.join(", ")}`;
  };
  return (
    <table className="numbers">
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col">Today</th>
          <th scope="col">Proposed</th>
        </tr>
      </thead>
      <tbody>
        {times.map((time) => (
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
