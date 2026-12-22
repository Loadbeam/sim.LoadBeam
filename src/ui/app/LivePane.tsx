import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Result, Stack } from "../../engine/types.ts";
import { FAILS_AT } from "../../scenarios/failures.ts";
import { NOTHING, type Own, targetsOf } from "../../scenarios/own.ts";
import type { Load } from "../../scenarios/setup.ts";
import type { Deed, Place } from "../../scenarios/targets.ts";
import { type Palette, readPalette } from "../canvas.ts";
import { onThemeChange } from "../theme.ts";
import { Breaks, type OnPlace } from "./Breaks.tsx";
import { drawFlow, heightFor, type Spot } from "./draw-flow.ts";
import { notesAt } from "./notes.ts";
import type { Playback } from "./playback.ts";
import { Targets } from "./Targets.tsx";
import { clientsAt, ratesAt, trafficAt } from "./traffic.ts";
import type { Side } from "./use-results.ts";
import { percent } from "./words.ts";

interface Props extends OnPlace {
  name: string;
  summary: string;
  stack: Stack;
  capacity: number;
  load: Load;
  failure: string;
  result: Result | undefined;
  /** Before a run, traffic shows where it goes but not how it fares. */
  ran: boolean;
  /** Whether the settings have changed since this run. */
  stale: boolean;
  /** The most requests a second at any moment, for both stacks. */
  peak: number;
  /** See Breaks. */
  now: Own | null;
  next: Own | null;
  /** What was broken by hand in the run on screen, whether it can change or not. */
  shown: Own | null;
  onAct: (place: Place, deed: Deed, time: number | null) => void;
  side: Side;
  /** Whether clicks can change the run on screen, or the next one. */
  can: { now: boolean; next: boolean };
  perDot: number;
  /** The other stack may have taken most of the room. */
  size: "half" | "large" | "strip";
  onResize: () => void;
  playback: Playback;
  children?: ReactNode;
}

/** Moves buttons onto what the diagram shows there. */
function put(list: HTMLElement | null, spots: readonly Spot[]): void {
  spots.forEach(({ left, top, width, height }, i) => {
    const button = list?.children[i];
    if (!(button instanceof HTMLElement)) return;
    button.style.transform = `translate(${left}px, ${top}px)`;
    button.style.width = `${width}px`;
    button.style.height = `${height}px`;
  });
}

/** Fewer failures than this are noise. */
const NOTICEABLE = 0.005;

export function LivePane(props: Props) {
  const { name, summary, playback, children } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const breaks = useRef<HTMLDivElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  /** Whether targets are tall enough to click, which the diagram decides. */
  const [roomy, setRoomy] = useState(false);
  const status = useRef<HTMLSpanElement>(null);
  const { stack, side, size } = props;
  const subjects = useMemo(
    () => targetsOf(props.shown ?? NOTHING, stack, side),
    [props.shown, stack, side],
  );
  const planned = useMemo(
    () => targetsOf(props.next ?? NOTHING, stack, side),
    [props.next, stack, side],
  );
  const latest = useRef({ ...props, subjects });
  latest.current = { ...props, subjects };
  /** Set by each render, because settings can change the description too. */
  const outdated = useRef(true);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let palette: Palette = readPalette(element);
    const draw = () => {
      const { result, stack, load, capacity, peak, failure, ran, stale } =
        latest.current;
      if (!result) {
        // The old picture stays a moment longer, but not its result.
        if (!ran && status.current) {
          status.current.textContent = "Not run yet";
          status.current.className = "status";
        }
        return;
      }
      const time = playback.time + FAILS_AT;
      const rates = ratesAt(load, failure, time);
      const traffic = trafficAt(result, stack, time, rates);
      if (!ran) {
        for (const flow of [
          ...traffic.toRegion.flat(),
          ...traffic.toTarget.flat(2),
        ]) {
          flow.failed = 0;
        }
        traffic.total.failed = 0;
      }
      const clients = clientsAt(load, failure, time);
      const { perDot } = latest.current;
      const notes = notesAt(latest.current.subjects, result, traffic, time);
      const scene = {
        traffic,
        stack,
        notes,
        clients,
        capacity,
        peak,
        perDot,
      };
      const layout = drawFlow(element, palette, scene, playback.travel);
      if (layout) {
        setRoomy(layout.targets.length > 0);
        put(breaks.current, layout.places);
        put(buttons.current, layout.targets);
      }

      const { sent, failed } = traffic.total;
      const share = sent > 0 ? failed / sent : 0;
      const bad = share >= NOTICEABLE;
      const now = bad ? `${percent(share)} failing` : "Serving everyone";
      const text = !ran ? "Not run yet" : stale ? `Last run: ${now}` : now;
      const changed = status.current?.textContent !== text;
      if (status.current && (changed || outdated.current)) {
        outdated.current = false;
        status.current.textContent = text;
        status.current.className = bad ? "status bad" : "status";
        const places = stack.regions.map(({ name: region }, i) => {
          const rate = traffic.toRegion.reduce(
            (sum, row) => sum + (row[i]?.sent ?? 0),
            0,
          );
          return `${Math.round(rate)} requests a second to ${region}`;
        });
        element.setAttribute(
          "aria-label",
          `${name}: ${places.join(", ")}. ${text}.`,
        );
      }
    };
    const recolour = () => {
      palette = readPalette(element);
      draw();
    };
    const sizes = new ResizeObserver(draw);
    sizes.observe(element);
    // Canvas text does not wait for the web font, so draw again with it.
    void document.fonts.ready.then(draw);
    const stopFrames = playback.onFrame(draw);
    const stopTheme = onThemeChange(recolour);
    return () => {
      sizes.disconnect();
      stopFrames();
      stopTheme();
    };
  }, [playback, name]);

  const pane = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const follow = () =>
      setFull(
        document.fullscreenElement === pane.current && pane.current !== null,
      );
    document.addEventListener("fullscreenchange", follow);
    return () => document.removeEventListener("fullscreenchange", follow);
  }, []);

  // Every render can bring a new result or setting.
  useEffect(() => {
    outdated.current = true;
    playback.draw();
  });

  return (
    <div ref={pane} className={`pane ${size}`}>
      <header>
        <h2>{name}</h2>
        <span className="summary quiet">{summary}</span>
        <span ref={status} className="status" />
        {size !== "strip" && document.fullscreenEnabled && (
          <button
            type="button"
            className="full"
            aria-label={full ? "Leave full screen" : `Full screen, ${name}`}
            title={full ? "Leave full screen" : "Full screen"}
            onClick={() =>
              full
                ? void document.exitFullscreen()
                : void pane.current?.requestFullscreen()
            }
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path
                d={
                  full
                    ? "M6 1v5H1M10 1v5h5M6 15v-5H1M10 15v-5h5"
                    : "M1 6V1h5M15 6V1h-5M1 10v5h5M15 10v5h-5"
                }
              />
            </svg>
          </button>
        )}
        <button type="button" className="resize" onClick={props.onResize}>
          {size === "large" ? "Show both" : "Expand"}
          <span className="hidden">
            {size === "large" ? " stacks" : ` ${name}`}
          </span>
        </button>
        {size !== "strip" && children}
      </header>
      {/* On a computer the diagram always fits its pane. A phone's page
          scrolls anyway, so there an expanded one takes the room it needs. */}
      <div
        className="flow"
        hidden={size === "strip"}
        style={
          size === "large"
            ? ({ "--tall": `${heightFor(stack, true)}px` } as CSSProperties)
            : {}
        }
      >
        <canvas ref={canvas} role="img" aria-label={`${name}, loading`} />
        <Breaks
          list={breaks}
          stack={props.stack}
          now={props.now}
          next={props.next}
          playback={playback}
          onBreak={props.onBreak}
          onShift={props.onShift}
          can={props.can}
          stackName={name}
          side={side}
        />
        {roomy && (
          <Targets
            list={buttons}
            stackName={name}
            now={props.now && subjects}
            next={planned}
            shown={props.shown}
            planned={props.next}
            playback={playback}
            onAct={props.onAct}
            can={props.can}
          />
        )}
      </div>
    </div>
  );
}
