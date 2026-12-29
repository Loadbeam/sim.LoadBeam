import type { Stack } from "@loadbeam/engine/engine/types.ts";
import { FAILS_AT } from "@loadbeam/engine/scenarios/failures.ts";
import {
  type Fault,
  faultAt,
  hasZones,
  isFull,
  MOST_BREAKS,
  NOTHING,
  type Own,
  placeName,
  shiftAt,
} from "@loadbeam/engine/scenarios/own.ts";
import { ZONE_LETTERS } from "@loadbeam/engine/scenarios/places.ts";
import { type RefObject, useState } from "react";
import { fullNote, type Item, Menu, type Opened } from "./Menu.tsx";
import type { Playback } from "./playback.ts";
import { moment, useFrame } from "./use-frame.ts";
import type { Side } from "./use-results.ts";

export interface OnPlace {
  /** Null makes it right again. */
  onBreak: (
    region: string,
    zone: number | null,
    what: Fault | null,
    time: number | null,
  ) => void;
  /** Null ends the shift. */
  onShift: (region: string, zone: number | null, time: number | null) => void;
}

interface Props extends OnPlace {
  /** Their order is the order of the spots in the diagram, which places them. */
  list: RefObject<HTMLDivElement | null>;
  stack: Stack;
  stackName: string;
  side: Side;
  /** The failure on screen. Null when no run can be changed. */
  now: Own | null;
  /** What will be wrong when the next run starts. */
  next: Own | null;
  playback: Playback;
  /** Whether a click can change the run on screen, or the next one. */
  can: { now: boolean; next: boolean };
}

const FAULTS: Record<
  Fault,
  { name: string; does: string; state: string; short: string }
> = {
  out: {
    name: "Zone outage",
    does: "Everything in the zone goes down",
    state: "down",
    short: "Down",
  },
  partial: {
    name: "Partial outage",
    does: "Every other target goes down",
    state: "partial outage",
    short: "Partial",
  },
  network: {
    name: "Network impairment",
    does: "Loses about 1 in 7 requests and delays the rest, while most health checks pass",
    state: "losing requests",
    short: "Lossy",
  },
  capacity: {
    name: "No capacity",
    does: "AWS cannot start a target here that was shut down",
    state: "without capacity for new targets",
    short: "No cap",
  },
};

/**
 * A button over each region and zone in the diagram. A region goes down or comes
 * back at once, and a zone has a menu. Either happens to every stack that runs
 * there, except for a zonal shift, which is done to one load balancer.
 */
export function Breaks(props: Props) {
  const { list, stack, stackName, side, now, next, playback, can } = props;
  const [open, setOpen] = useState<Opened | null>(null);
  const places = stack.regions.flatMap(({ name: region, zones }) => [
    { region, zone: null },
    ...zones.map((_, zone) => ({ region, zone })),
  ]);
  const state = useFrame(playback, () => {
    const when = moment(playback, now !== null);
    const all = (when === "next" ? next : now) ?? NOTHING;
    const own = { ...all, shifts: all.shifts.filter(hasZones(stack)) };
    const time = when === "next" ? FAILS_AT : playback.time + FAILS_AT;
    const states = places.map(({ region, zone }) => {
      const fault = faultAt(own, region, zone, time) ?? "ok";
      const away = zone !== null && shiftAt(own, side, region, time) === zone;
      return away ? `${fault}+` : fault;
    });
    return [when, ...states].join(" ");
  });
  const [when, ...all] = state.split(" ");
  const live = when !== "next";
  /** Read when it is chosen, because a run goes on behind the menu. */
  const time = () => (live ? playback.time : null);
  const states = all.map((text) => {
    const fault = text.replace("+", "");
    return {
      fault: fault === "ok" ? null : (fault as Fault),
      shifted: text.endsWith("+"),
    };
  });
  const later = live ? "" : " in the next run";
  const locked = !(live ? can.now : can.next);
  const why = locked ? ". Select Custom to change it" : "";

  const buttons = places.map(({ region, zone }, i) => {
    const name = placeName(region, zone);
    const { fault = null, shifted = false } = states[i] ?? {};
    if (zone === null) {
      return (
        <button
          key={name}
          type="button"
          className="region"
          aria-disabled={when === "shut" || locked}
          aria-pressed={fault !== null}
          aria-label={`Break ${name}${later}${why}`}
          onClick={() => {
            if (when === "shut" || locked) return;
            const what = fault === null ? "out" : null;
            props.onBreak(region, null, what, time());
          }}
        >
          <span>{fault ? (live ? "Down" : "Next") : "Break"}</span>
        </button>
      );
    }
    const under = states[i - zone - 1]?.fault === "out";
    const isOff = under || when === "shut" || locked;
    const how = [
      under ? "down with its region" : fault && FAULTS[fault].state,
      shifted && "traffic shifted away",
    ].filter(Boolean);
    const said = how.length > 0 ? how.join(", ") + later : "running";
    const short = shifted ? "Shifted" : fault ? FAULTS[fault].short : "Break";
    return (
      <button
        key={name}
        type="button"
        className={fault ? "wrong" : shifted ? "shifted" : undefined}
        // Not `disabled`, which would lose the focus when it changes.
        aria-disabled={isOff}
        aria-haspopup="true"
        aria-expanded={i === open?.button}
        // Includes the words on the button, for people who speak to click it.
        aria-label={`Zone ${name}${how.length > 0 ? ` ${short}` : ""}, ${said}${why || ". Actions"}`}
        onClick={() => !isOff && setOpen({ button: i })}
      >
        <span>
          <i>{ZONE_LETTERS[zone]}</i> {short}
        </span>
      </button>
    );
  });

  const place = open ? places[open.button] : undefined;
  return (
    <>
      <div ref={list} className="breaks">
        {buttons}
      </div>
      <Menu
        list={list}
        open={place ? open : null}
        onClose={() => setOpen(null)}
        shut={when === "shut"}
        {...(place && place.zone !== null
          ? zoneMenu(place.region, place.zone)
          : { title: "", items: [] })}
      />
    </>
  );

  function zoneMenu(region: string, zone: number) {
    const { fault = null, shifted = false } = states[open?.button ?? -1] ?? {};
    const own = (live ? now : next) ?? NOTHING;
    const full = isFull(own);
    const faults = full ? [] : (Object.keys(FAULTS) as Fault[]);
    const items: Item[] = faults
      .filter((what) => what !== fault)
      .map((what) => ({
        ...FAULTS[what],
        act: () => props.onBreak(region, zone, what, time()),
      }));
    if (fault) {
      items.push({
        name: "Back to normal",
        does: "The zone recovers",
        act: () => props.onBreak(region, zone, null, time()),
      });
    }
    const count = stack.regions.find(({ name }) => name === region)?.zones
      .length;
    const away = places.findIndex(
      (one, i) => one.region === region && states[i]?.shifted,
    );
    const other = places[away];
    const shift: Item = shifted
      ? {
          name: "End the zonal shift",
          does: "Traffic comes back to this zone",
          act: () => props.onShift(region, null, time()),
        }
      : {
          name: "Zonal shift",
          does: "Sends traffic to the other zones",
          act: () => props.onShift(region, zone, time()),
        };
    const possible = shifted || (!other && !full && (count ?? 0) > 1);
    const why =
      other && !shifted
        ? `Already shifted away from ${placeName(region, other.zone)}. AWS shifts away from one zone at a time.`
        : null;
    // On a phone there is no room for this in the diagram.
    const state = fault ? `, ${FAULTS[fault].state}` : "";
    return {
      title: `${placeName(region, zone)}${state}. In every stack that runs there:`,
      note: full ? fullNote(MOST_BREAKS) : null,
      items,
      more: {
        title: `Your response, ${stackName} only`,
        note: why,
        items: possible ? [shift] : [],
      },
    };
  }
}
