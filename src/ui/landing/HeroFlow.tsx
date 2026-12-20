import { useEffect, useRef, useState } from "react";
import { readPalette } from "../canvas.ts";
import { onThemeChange } from "../theme.ts";
import { drawFlow } from "./flow.ts";
import { END_AT, HEALTHY, RECOVERED_AT } from "./story.ts";

/** Simulated seconds per real second. */
const SPEED = 9;

/** Where a kill lands when nothing is moving: the failure has fully spread. */
const STILL_OUTAGE = 20;

const prefersStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function describe(time: number): string {
  if (time < 0)
    return "One app, live in two regions. Global Accelerator sends each client to the nearest healthy one.";
  if (time < RECOVERED_AT)
    return "us-east-1 is down. 75% of requests fail until health checks mark it unhealthy.";
  return "Failed over in 63 s. us-west-2 now takes 100% of traffic, four times its normal load.";
}

export function HeroFlow() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const clock = useRef<HTMLElement>(null);
  const time = useRef(HEALTHY);
  const redraw = useRef<() => void>(() => {});
  const [playing, setPlaying] = useState(() => !prefersStill());
  const [status, setStatus] = useState(() => describe(HEALTHY));
  const [killed, setKilled] = useState(false);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let palette = readPalette(element);
    let frame = 0;
    let last = 0;
    let travel = 0;
    let visible = true;

    const paint = () => {
      drawFlow(element, palette, time.current, travel);
      if (clock.current) {
        // The clock measures the outage, so it stops when the outage does.
        const outage = Math.min(time.current, RECOVERED_AT);
        const seconds = Math.max(0, Math.floor(outage));
        clock.current.textContent = `+${seconds}s`;
      }
      setStatus(describe(time.current));
    };
    const tick = (now: number) => {
      // A frame's timestamp can be earlier than the moment we asked for it.
      const passed = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      travel += passed * 90;
      // Only the visitor kills the region or brings it back.
      if (time.current >= 0) {
        time.current = Math.min(END_AT, time.current + passed * SPEED);
      }
      paint();
      frame = requestAnimationFrame(tick);
    };
    const update = () => {
      cancelAnimationFrame(frame);
      if (playing && visible) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      } else {
        paint();
      }
    };
    redraw.current = paint;

    const recolor = () => {
      palette = readPalette(element);
      paint();
    };
    const size = new ResizeObserver(paint);
    const view = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
      update();
    });
    size.observe(element);
    view.observe(element);
    const stopTheme = onThemeChange(recolor);
    void document.fonts.ready.then(paint);
    update();
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      view.disconnect();
      stopTheme();
    };
  }, [playing]);

  function toggleRegion() {
    const outage = playing ? 0 : STILL_OUTAGE;
    time.current = killed ? HEALTHY : outage;
    setKilled(!killed);
    redraw.current();
  }

  return (
    <div className="flow">
      <div className="stage">
        <canvas
          ref={canvas}
          role="img"
          aria-label="One app in two AWS regions. Global Accelerator sends US East and Western Europe clients to us-east-1, and US West clients to us-west-2."
        />
      </div>
      <div className="flow-deck">
        <button type="button" className="solid" onClick={toggleRegion}>
          {killed ? "Bring us-east-1 back" : "Kill us-east-1"}
        </button>
        <button
          type="button"
          className="outline"
          onClick={() => setPlaying(!playing)}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <strong ref={clock} className="clock" aria-hidden="true">
          +0s
        </strong>
        <p aria-live={playing ? "off" : "polite"}>{status}</p>
        <ul className="key">
          <li className="key-east">Served by us-east-1</li>
          <li className="key-west">Served by us-west-2</li>
          <li className="key-fail">Failing</li>
        </ul>
      </div>
    </div>
  );
}
