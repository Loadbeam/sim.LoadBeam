import { readPalette, startDrawing } from "@loadbeam/ui/canvas.ts";
import { onThemeChange } from "@loadbeam/ui/theme.ts";
import { useEffect, useRef, useState } from "react";
import { drawCascade, LOOP, layerAt } from "./cascade.ts";
import { useMotion } from "./motion.ts";

const LAYERS = [
  {
    name: "Network",
    status: "Open to try",
    text: "A region dies and traffic fails over to the healthy one. This layer did its job.",
  },
  {
    name: "Compute",
    status: "Next",
    text: "One region now takes every request. Autoscaling needs minutes to add pods or instances, so requests queue and time out.",
  },
  {
    name: "Storage",
    status: "After that",
    text: "Every new pod opens its own connection pool to the same database. It hits max_connections, and that is your bottleneck.",
  },
] as const;

/** Where the story rests when nothing moves: the database is full. */
const STILL_AT = 11;

export function Layers() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { place, paused, moving, toggle } = useMotion<HTMLDivElement>();
  const time = useRef(STILL_AT);
  const [layer, setLayer] = useState(layerAt(STILL_AT));

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let palette = readPalette(element);
    let frame = 0;
    let last = 0;
    let travel = 0;
    const paint = () => {
      const start = startDrawing(element);
      if (start) {
        drawCascade(start.pen, start.width, palette, time.current, travel);
      }
      setLayer(layerAt(time.current));
    };
    const tick = (now: number) => {
      const passed = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      time.current = (time.current + passed) % LOOP;
      travel += passed * 60;
      paint();
      frame = requestAnimationFrame(tick);
    };
    paint();
    if (moving) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
    const resize = new ResizeObserver(paint);
    resize.observe(element);
    const stop = onThemeChange(() => {
      palette = readPalette(element);
      paint();
    });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      stop();
    };
  }, [moving]);

  return (
    <section className="band" aria-labelledby="layers-title">
      <div className="layers-copy">
        <h2 id="layers-title">Failures cascade down the stack</h2>
        <p>
          Failover is only half the job. The surviving region takes the full
          load, and the next layer may not scale in time. Loadbeam will trace
          the request path and show you which layer saturates first.
        </p>
      </div>
      <div className="cascade">
        <div ref={place}>
          <canvas
            ref={canvas}
            className="cascade-art"
            role="img"
            aria-label="Traffic from three client regions runs through Global Accelerator, each region's load balancer, its targets and its database. us-east-1 fails and Global Accelerator moves everyone to us-west-2. Its targets fill up until auto scaling adds four more, and then its database runs out of connections."
          />
          <button
            type="button"
            className="outline small"
            onClick={toggle}
            aria-label={`${paused ? "Play" : "Pause"} the drawing`}
          >
            {paused ? "Play" : "Pause"}
          </button>
          <p className="layers-note">
            An illustration, not a simulation. Blue and gold are served, red is
            failing.
          </p>
        </div>
        <ol className="layers">
          {LAYERS.map(({ name, status, text }, i) => (
            <li key={name} className={layer === i + 1 ? "layer on" : "layer"}>
              <h3>{name}</h3>
              <p className="layer-status">{status}</p>
              <p className="layer-story">{text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
