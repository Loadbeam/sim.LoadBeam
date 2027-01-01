import { LAST } from "@loadbeam/cockpit/draw-track.ts";
import { clock } from "@loadbeam/cockpit/words.ts";
import { useEffect, useRef } from "react";
import { LEAD_IN, type Playback } from "./playback.ts";
import { useFrame } from "./use-frame.ts";

/** Turns of the arc over a whole run. */
const LAPS = 8;

interface Props {
  state: "waiting" | "playing" | "met" | "missed";
  playback: Playback;
}

/**
 * Where a simulation is, in the marks of a CI run. The running arc follows the
 * clock of the run, so it also pauses with it, and it stays still for people who
 * turn motion off. The text beside this says the same, so colour is never the
 * only sign.
 */
export function Mark({ state, playback }: Props) {
  const arc = useRef<SVGCircleElement>(null);
  useEffect(() => {
    const circle = arc.current;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!circle || state !== "playing" || still) return;
    const turn = () => {
      const part = (playback.time - LEAD_IN) / (LAST - LEAD_IN);
      circle.style.transform = `rotate(${part * LAPS * 360}deg)`;
    };
    turn();
    return playback.onFrame(turn);
  }, [state, playback]);

  return (
    <svg className={`mark ${state}`} viewBox="0 0 20 20" aria-hidden="true">
      {state === "waiting" && (
        <circle className="ring" cx="10" cy="10" r="7.2" />
      )}
      {state === "playing" && (
        <>
          <circle className="track" cx="10" cy="10" r="7.8" />
          <circle
            ref={arc}
            className="arc"
            cx="10"
            cy="10"
            r="7.8"
            pathLength="47"
          />
          <circle className="dot" cx="10" cy="10" r="3.4" />
        </>
      )}
      {(state === "met" || state === "missed") && (
        <>
          <circle className="disc" cx="10" cy="10" r="9" />
          <path
            className="glyph"
            d={state === "met" ? "M6 10.4l2.7 2.6 5.3-6" : "M7 7l6 6M13 7l-6 6"}
          />
        </>
      )}
    </svg>
  );
}

/** How far the failure on screen has played. */
export function Progress({ playback }: { playback: Playback }) {
  const time = useFrame(playback, () => clock(playback.time));
  return <>Running, {time}</>;
}
