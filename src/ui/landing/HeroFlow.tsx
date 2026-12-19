import { useEffect, useRef, useState } from "react";
import { drawFlow, readPalette } from "./flow.ts";
import { END_AT, RECOVERED_AT, START_AT } from "./story.ts";

/** Simulated seconds per real second. */
const SPEED = 9;

const prefersStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function describe(time: number): string {
  if (time < 0) return "Two regions, everyone served.";
  if (time < RECOVERED_AT)
    return "us-east-1 is gone. Three in four requests fail while health checks catch up.";
  return "Traffic moved to us-west-2. Was 63 seconds good enough?";
}

export function HeroFlow() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const clock = useRef<HTMLElement>(null);
  const time = useRef(START_AT);
  const redraw = useRef<() => void>(() => {});
  const [playing, setPlaying] = useState(() => !prefersStill());
  const [status, setStatus] = useState(() => describe(START_AT));
  const broken = status !== describe(START_AT);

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
        const seconds = Math.max(0, Math.floor(time.current));
        clock.current.textContent = `+${seconds}s`;
      }
      setStatus(describe(time.current));
    };
    const tick = (now: number) => {
      const passed = Math.min(0.05, (now - last) / 1000);
      last = now;
      travel += passed * 90;
      time.current += passed * SPEED;
      if (time.current > END_AT) time.current = START_AT;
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

    const theme = window.matchMedia("(prefers-color-scheme: dark)");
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
    theme.addEventListener("change", recolor);
    void document.fonts.ready.then(paint);
    update();
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      view.disconnect();
      theme.removeEventListener("change", recolor);
    };
  }, [playing]);

  function jump(to: number) {
    time.current = to;
    redraw.current();
  }

  return (
    <div className="flow">
      <div className="stage">
        <canvas
          ref={canvas}
          role="img"
          aria-label="Traffic from customers flowing through Global Accelerator to two AWS regions"
        />
      </div>
      <div className="flow-deck">
        <button
          type="button"
          className="solid"
          onClick={() => jump(broken ? START_AT : prefersStill() ? 20 : 0)}
        >
          {broken ? "Bring us-east-1 back" : "Kill us-east-1"}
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
      </div>
    </div>
  );
}
