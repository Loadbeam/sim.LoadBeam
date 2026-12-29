import { LAST } from "@loadbeam/cockpit/draw-track.ts";
import { clock } from "@loadbeam/cockpit/words.ts";
import { useEffect, useRef } from "react";
import { LEAD_IN, type Playback } from "./playback.ts";
import { useFrame } from "./use-frame.ts";

/** A whole number, so that the arcs end a run where they began. */
const LAPS = 8;

interface Props {
  state: "waiting" | "playing" | "done";
  playback: Playback;
}

/**
 * The arcs of the logo, which run around while a failure plays and close when it
 * is over. They follow the clock of the run, so they also pause with it. The text
 * beside this says the same.
 */
export function Mark({ state, playback }: Props) {
  const arcs = useRef<SVGGElement>(null);
  useEffect(() => {
    const group = arcs.current;
    if (!group || state !== "playing") return;
    const turn = () => {
      const part = (playback.time - LEAD_IN) / (LAST - LEAD_IN);
      group.style.transform = `rotate(${part * LAPS * 360}deg)`;
    };
    turn();
    const stop = playback.onFrame(turn);
    return () => {
      stop();
      group.style.transform = "";
    };
  }, [state, playback]);

  return (
    <svg className={`mark ${state}`} viewBox="0 0 40 40" aria-hidden="true">
      {state === "waiting" ? (
        <circle cx="20" cy="20" r="15" pathLength="84" />
      ) : (
        <>
          <g ref={arcs}>
            <path d="M5.5 20a14.5 14.5 0 0 1 29 0" pathLength="100" />
            <path d="M34.5 20a14.5 14.5 0 0 1-29 0" pathLength="100" />
          </g>
          <path
            className="tick"
            d="M14.4 20.5l4.5 4.2 7.2-9.2"
            pathLength="1"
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
