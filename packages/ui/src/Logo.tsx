import { useEffect, useRef } from "react";
import { COLOURS, nextOutage, OUTAGE_MS, RING } from "./logo.ts";

/** Pointing at it again within this many milliseconds does nothing. */
const REST_MS = 4000;

/**
 * Now and then, the red part fails: it flickers and drops out, the ring turns
 * as the others take the load, then red returns and the ring settles. It waits
 * while `quiet` says so, while the page is hidden, and under reduced motion.
 */
export function Logo({ quiet = () => false }: { quiet?: () => boolean }) {
  const spin = useRef<SVGGElement>(null);
  const red = useRef<SVGPathElement>(null);
  const hush = useRef(quiet);
  hush.current = quiet;
  const last = useRef(Number.NEGATIVE_INFINITY);

  const outage = () => {
    const ring = spin.current;
    const part = red.current;
    if (!ring || !part || hush.current() || document.hidden) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (performance.now() - last.current < REST_MS) return;
    last.current = performance.now();
    part.animate(
      [
        { opacity: 1, transform: "none", offset: 0 },
        { opacity: 0.25, offset: 0.05 },
        { opacity: 0.9, offset: 0.1 },
        { opacity: 0.2, offset: 0.15 },
        { opacity: 0.25, transform: "translate(3px, -3px)", offset: 0.18 },
        { opacity: 0.25, transform: "translate(3px, -3px)", offset: 0.5 },
        { opacity: 1, transform: "none", offset: 0.72 },
        { opacity: 1, transform: "none", offset: 1 },
      ],
      { duration: OUTAGE_MS, easing: "ease-out" },
    );
    ring.animate(
      [
        { transform: "rotate(0deg)", offset: 0 },
        { transform: "rotate(0deg)", offset: 0.18 },
        { transform: "rotate(30deg)", offset: 0.5, easing: "ease-in-out" },
        {
          transform: "rotate(30deg)",
          offset: 0.72,
          easing: "cubic-bezier(.3, 1.4, .5, 1)",
        },
        { transform: "rotate(0deg)", offset: 1 },
      ],
      { duration: OUTAGE_MS },
    );
  };
  const play = useRef(outage);
  play.current = outage;

  useEffect(() => {
    let timer = 0;
    const later = (first: boolean) => {
      timer = window.setTimeout(() => {
        play.current();
        later(false);
      }, nextOutage(first, Math.random) * 1000);
    };
    later(true);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <svg
      className="ring"
      viewBox="0 0 64 64"
      aria-hidden="true"
      onPointerEnter={() => play.current()}
    >
      <g ref={spin}>
        <path fill={COLOURS.blue} d={RING.blue} />
        <path fill={COLOURS.gold} d={RING.gold} />
        <path ref={red} fill={COLOURS.red} d={RING.red} />
      </g>
    </svg>
  );
}
