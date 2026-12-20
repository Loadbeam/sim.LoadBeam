import { type RefObject, useCallback, useSyncExternalStore } from "react";
import { STAYS_RECOVERED_FOR } from "../../engine/measure.ts";
import type { Stack } from "../../engine/types.ts";
import { FAILS_AT } from "../../scenarios/failures.ts";
import { isDown, type Own, placeName } from "../../scenarios/own.ts";
import { LAST } from "./draw-track.ts";
import type { Playback } from "./playback.ts";

export type OnBreak = (
  region: string,
  zone: number | null,
  time: number | null,
) => void;

interface Props {
  /** Their order is the order of the spots in the diagram, which places them. */
  list: RefObject<HTMLDivElement | null>;
  stack: Stack;
  /** The failure on screen. Null when no run can be changed. */
  now: Own | null;
  /** What will be down when the next run starts. */
  next: Own | null;
  playback: Playback;
  onBreak: OnBreak;
}

/**
 * A button over each region and zone in the diagram, to take it down in every
 * stack that runs there.
 */
export function Breaks({ list, stack, now, next, playback, onBreak }: Props) {
  const places = stack.regions.flatMap(({ name: region, zones }) => [
    { region, zone: null },
    ...zones.map((_, zone) => ({ region, zone })),
  ]);
  const watch = useCallback(
    (changed: () => void) => {
      const stopFrames = playback.onFrame(changed);
      const stopChanges = playback.watch(changed);
      return () => {
        stopFrames();
        stopChanges();
      };
    },
    [playback],
  );
  // As text, so that a frame in which nothing changed renders nothing.
  const state = useSyncExternalStore(watch, () => {
    const { running, time } = playback;
    const live = now !== null && running && time < LAST;
    const down = places.map(({ region, zone }) =>
      live
        ? isDown(now, region, zone, time + FAILS_AT)
        : next !== null && isDown(next, region, zone, FAILS_AT),
    );
    // Nothing can break before the failure does, or so late that the run is over
    // before it can show a recovery.
    const shut = time < 0 || time > LAST - STAYS_RECOVERED_FOR;
    return `${live ? (shut ? "shut" : "live") : "next"} ${down.map(Number).join("")}`;
  });
  const [when, down = ""] = state.split(" ");
  const live = when !== "next";

  return (
    <div ref={list} className="breaks">
      {places.map(({ region, zone }, i) => {
        const name = placeName(region, zone);
        const isOff = down[i] === "1";
        const under = zone !== null && down[i - zone - 1] === "1";
        return (
          <button
            key={`${region} ${zone}`}
            type="button"
            className={zone === null ? "region" : undefined}
            disabled={under || when === "shut"}
            aria-pressed={isOff}
            aria-label={
              live ? `Break ${name}` : `Break ${name} in the next run`
            }
            onClick={() => onBreak(region, zone, live ? playback.time : null)}
          >
            <span>{isOff ? (live ? "Down" : "Next run") : "Break"}</span>
          </button>
        );
      })}
    </div>
  );
}
