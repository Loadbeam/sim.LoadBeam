import type { RefObject } from "react";
import type { Stack } from "../../engine/types.ts";
import { FAILS_AT } from "../../scenarios/failures.ts";
import { isDown, type Own, placeName } from "../../scenarios/own.ts";
import { ZONE_LETTERS } from "../../scenarios/places.ts";
import type { Playback } from "./playback.ts";
import { moment, useFrame } from "./use-frame.ts";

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
  const state = useFrame(playback, () => {
    const when = moment(playback, now !== null);
    const down = places.map(({ region, zone }) =>
      when !== "next" && now
        ? isDown(now, region, zone, playback.time + FAILS_AT)
        : next !== null && isDown(next, region, zone, FAILS_AT),
    );
    return `${when} ${down.map(Number).join("")}`;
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
            <span>
              {zone !== null && `${ZONE_LETTERS[zone]} `}
              {isOff ? (live ? "Down" : "Next") : "Break"}
            </span>
          </button>
        );
      })}
    </div>
  );
}
