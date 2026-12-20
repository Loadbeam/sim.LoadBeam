import { type ReactNode, useEffect, useRef } from "react";
import type { Result, Stack } from "../../engine/types.ts";
import { FAILS_AT } from "../../scenarios/failures.ts";
import { LOCATIONS } from "../../scenarios/places.ts";
import type { Load } from "../../scenarios/setup.ts";
import { type Palette, readPalette } from "../canvas.ts";
import { onThemeChange } from "../theme.ts";
import { drawFlow } from "./draw-flow.ts";
import type { Playback } from "./playback.ts";
import { ratesAt, trafficAt } from "./traffic.ts";
import { percent } from "./words.ts";

interface Props {
  name: string;
  summary: string;
  stack: Stack;
  capacity: number;
  load: Load;
  failure: string;
  result: Result | undefined;
  /** The most requests a second at any moment, for both stacks. */
  peak: number;
  playback: Playback;
  children?: ReactNode;
}

/** Fewer failures than this are noise. */
const NOTICEABLE = 0.005;

export function LivePane(props: Props) {
  const { name, summary, playback, children } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const latest = useRef(props);
  latest.current = props;
  /** Set by each render, because settings can change the description too. */
  const outdated = useRef(true);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let palette: Palette = readPalette(element);
    const draw = () => {
      const { result, stack, load, capacity, peak, failure } = latest.current;
      if (!result) return;
      const time = playback.time + FAILS_AT;
      const traffic = trafficAt(
        result,
        stack,
        time,
        ratesAt(load, failure, time),
      );
      const clients = load.customers.map(
        ({ location }) => LOCATIONS[location].name,
      );
      const scene = { traffic, stack, clients, capacity, peak };
      drawFlow(element, palette, scene, playback.travel);

      const { sent, failed } = traffic.total;
      const share = sent > 0 ? failed / sent : 0;
      const bad = share >= NOTICEABLE;
      const text = bad ? `${percent(share)} failing` : "Serving everyone";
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

  // Every render can bring a new result or setting.
  useEffect(() => {
    outdated.current = true;
    playback.draw();
  });

  return (
    <div className="pane">
      <header>
        <h2>{name}</h2>
        <span className="quiet">{summary}</span>
        <span ref={status} className="status" />
        {children}
      </header>
      <div className="flow">
        <canvas ref={canvas} role="img" aria-label={`${name}, loading`} />
      </div>
    </div>
  );
}
