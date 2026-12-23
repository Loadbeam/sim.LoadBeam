import type { Failure, Stack } from "../engine/types.ts";
import {
  COUNTED,
  type Counted,
  type Counts,
  FAILS_AT,
  FAILURES,
  nameOf,
  ONE,
  SLOWDOWN,
} from "./failures.ts";
import { ZONE_LETTERS } from "./places.ts";
import {
  type Condition,
  conditionAt,
  failuresOf,
  type Hit,
  type Machine,
  type Place,
  samePlace,
} from "./targets.ts";

/** The id of the failure made by clicking in the diagram. */
export const OWN = "own";
/** Clicks, more than anyone makes in one run and few enough for a link. */
export const MOST_BREAKS = 20;

/** What can be wrong with a zone. A region can only be out. */
export const FAULTS = ["out", "partial", "network", "capacity"] as const;
export type Fault = (typeof FAULTS)[number];

/** Something wrong with a place, in seconds from the start of the run. */
export interface Break {
  /**
   * By name, because an outage is in a real place. It reaches every stack that
   * runs there and no other.
   */
  region: string;
  /** Counted within the region. Null takes the whole region down. */
  zone: number | null;
  what: Fault;
  at: number;
  /** When it was over, or null if it never is. */
  until: number | null;
}

/** A zonal shift, in seconds. It is done to the load balancer of one stack. */
export interface Shift {
  side: Hit["side"];
  region: string;
  zone: number;
  at: number;
  until: number | null;
}

export interface Own {
  /** A listed failure that was already playing when the first click came. */
  base: string | null;
  /** How many targets the base breaks, when more than one. */
  count?: number;
  /** Zones and regions, in the order they went down. */
  breaks: Break[];
  /** What was done to single targets, in order. */
  hits: Hit[];
  shifts: Shift[];
}

export const NOTHING: Own = { base: null, breaks: [], hits: [], shifts: [] };

/** The packet loss in AWS's own test of a zone with a bad network. */
const LOSS = 0.15;
/** Our assumption. */
const DELAY_MS = 200;

const round = (time: number) => Math.round(time * 10) / 10;

/**
 * A listed failure as something to click on. Losing a place is just a break.
 * Each stack loses its own main region, or a zone there.
 */
export function ownFrom(failure: string, mains: readonly string[]): Own {
  if (failure !== "region" && failure !== "zone") {
    return { ...NOTHING, base: failure };
  }
  const zone = failure === "zone" ? 0 : null;
  const breaks = [...new Set(mains)].map((region) => ({
    region,
    zone,
    what: "out" as const,
    at: FAILS_AT,
    until: null,
  }));
  return { ...NOTHING, breaks };
}

const during = (
  { at, until }: { at: number; until: number | null },
  time: number,
): boolean => at <= time && (until === null || until > time);

/** What is wrong with a place, by itself or with its region. */
export function faultAt(
  own: Own,
  region: string,
  zone: number | null,
  time: number,
): Fault | null {
  const found = own.breaks.find(
    (one) =>
      one.region === region &&
      (one.zone === null || one.zone === zone) &&
      during(one, time),
  );
  return found?.what ?? null;
}

/** The zone that a stack's traffic was shifted away from. */
export const shiftAt = (
  { shifts }: Own,
  side: Hit["side"],
  region: string,
  time: number,
): number | null =>
  shifts.find(
    (one) => one.side === side && one.region === region && during(one, time),
  )?.zone ?? null;

/** Every other target, so that a zone with a single one loses it. */
const inPartial = (target: number) => target % 2 === 0;

/** Never later than the moment on screen, so that a click shows at once. */
const moment = (time: number) =>
  round(Math.max(FAILS_AT, Math.floor(time * 10 + 1e-6) / 10));

/** What had been done by a moment. The rest has not happened yet. */
function rewind(own: Own, now: number): Own {
  const until = <T extends { at: number; until: number | null }>(all: T[]) =>
    all
      .filter(({ at }) => at <= now)
      .map((one) =>
        one.until !== null && one.until > now ? { ...one, until: null } : one,
      );
  return {
    ...own,
    breaks: until(own.breaks),
    shifts: until(own.shifts),
    hits: own.hits.filter(({ at }) => at <= now),
  };
}

/** Whether nothing more can be done by hand in this run. */
export const isFull = ({ breaks, hits, shifts }: Own) =>
  breaks.length + hits.length + shifts.length >= MOST_BREAKS;

/** Does something to one target of one stack. */
export function act(own: Own, hit: Omit<Hit, "at">, time: number): Own {
  const at = moment(time);
  const past = rewind(own, at);
  const same = (one: Hit) => one.side === hit.side && samePlace(one, hit);
  // Done again at the same moment, only the last one counts. Draining goes
  // together with the rest, and back to normal undoes them all.
  const undone = (one: Hit) =>
    same(one) &&
    one.at === at &&
    (hit.deed === "ok" ||
      (one.deed !== "ok" && (one.deed === "drain") === (hit.deed === "drain")));
  const hits = past.hits.filter((one) => !undone(one));
  // At the start of a run, back to normal means leaving it alone.
  const nothing = hit.deed === "ok" && at === FAILS_AT && own.base === null;
  if (nothing) return { ...past, hits };
  return isFull({ ...past, hits })
    ? own
    : { ...past, hits: [...hits, { ...hit, at }] };
}

/** The part of it that one stack feels. */
export const ownOf = (own: Own, side: Hit["side"]): Own => ({
  ...own,
  hits: own.hits.filter((hit) => hit.side === side),
  shifts: own.shifts.filter((one) => one.side === side),
});

/** A target, and what it does at each moment of a run. */
export interface Subject {
  place: Place;
  at: (time: number) => Condition;
  /** Whether its zone or region is down, which takes it along. */
  lost: (time: number) => boolean;
  /** Whether traffic was shifted away from its zone. */
  shifted: (time: number) => boolean;
  /** Whether AWS has room in its zone to start it again. */
  startable: (time: number) => boolean;
}

/** Every target of a stack, in the order the engine numbers them. */
export function targetsOf(
  own: Own,
  stack: Stack,
  side: Hit["side"],
): Subject[] {
  let index = 0;
  const shifts = own.shifts.filter(hasZones(stack));
  return stack.regions.flatMap(({ name: region, zones }) =>
    zones.flatMap(({ targets }, zone) =>
      Array.from({ length: targets }, (_, target) => {
        const place = { region, zone, target };
        const first = firstOf(own, stack, index++);
        const hits = own.hits.filter(
          (hit) => hit.side === side && samePlace(hit, place),
        );
        return {
          place,
          at: (time) => conditionAt(first, hits, time),
          lost: (time) => {
            const fault = faultAt(own, region, zone, time);
            return (
              fault === "out" || (fault === "partial" && inPartial(target))
            );
          },
          shifted: (time) =>
            shiftAt({ ...own, shifts }, side, region, time) === zone,
          startable: (time) => faultAt(own, region, zone, time) !== "capacity",
        };
      }),
    ),
  );
}

/** What a listed failure does to a target before anything is clicked. */
function firstOf(own: Own, stack: Stack, index: number): Machine {
  const failure = baseOf(own, stack);
  if (failure === null) return "ok";
  if (!failure.targets.includes(index)) return "ok";
  return failure.kind === "crash" ? "crashed" : "slow";
}

function build(
  id: string,
  stack: Stack,
  lost?: string | null,
  count = 1,
): Failure[] {
  const preset = FAILURES.find((one) => one.id === id);
  if (!preset) throw new Error(`Unknown failure "${id}".`);
  return preset.build(stack, lost, count);
}

/** The listed failure Custom starts from, at the count it had then. */
const baseOf = (own: Own, stack: Stack) =>
  own.base === null ? null : single(build(own.base, stack, null, own.count));

/** A crash or a slowdown, the only failures Custom starts from. */
const single = (failures: Failure[]) =>
  failures.length === 1 &&
  (failures[0]?.kind === "crash" || failures[0]?.kind === "slow")
    ? failures[0]
    : null;

/**
 * Makes something wrong with a place at a moment, or makes it right with null.
 * What happened after that moment has not happened yet, so it is forgotten.
 */
export function strike(
  own: Own,
  region: string,
  zone: number | null,
  what: Fault | null,
  time: number,
): Own {
  const now = moment(time);
  // Nothing more can go wrong with a zone while its region is down.
  if (zone !== null && faultAt(own, region, null, now)) return own;
  const before = rewind(own, now);
  const past = before.breaks;
  const isHere = (one: Break) => one.region === region && one.zone === zone;
  const open = past.find((one) => isHere(one) && one.until === null);
  if ((open?.what ?? null) === what) return own;
  // Clicked twice in the same moment, it was never over.
  const undone = past.find(
    (one) => isHere(one) && one.until === now && one.what === what,
  );
  if (undone && !open) {
    const breaks = past.map((one) =>
      one === undone ? { ...one, until: null } : one,
    );
    return { ...before, breaks };
  }
  // Taken down and back in one moment, a region leaves its zones as they were.
  if (zone === null && open?.at === now) {
    const breaks = past.flatMap((one) => {
      if (one === open) return [];
      const took =
        one.region === region && one.until !== null && now - one.until < 0.15;
      return [took ? { ...one, until: null } : one];
    });
    return { ...before, breaks };
  }
  // A region takes its zones with it, so it also takes over their breaks.
  const ends = (one: Break) =>
    one.until === null &&
    one.region === region &&
    (one.zone === zone || zone === null);
  const breaks = past
    .map((one) => (ends(one) ? { ...one, until: now } : one))
    // Over in the moment it began is nothing at all.
    .filter(({ at, until }) => until === null || until > at);
  if (what === null) return { ...before, breaks };
  if (isFull({ ...before, breaks })) return own;
  // Nothing can fail again at the very moment it comes back.
  const free = Math.max(now, ...breaks.map(({ until }) => (until ?? 0) + 0.1));
  return {
    ...before,
    breaks: [...breaks, { region, zone, what, at: round(free), until: null }],
  };
}

/** Moves the traffic of one stack away from a zone, or ends that with null. */
export function shift(
  own: Own,
  side: Hit["side"],
  region: string,
  zone: number | null,
  time: number,
): Own {
  const now = moment(time);
  const before = rewind(own, now);
  const isHere = (one: Shift) => one.side === side && one.region === region;
  const open = before.shifts.find((one) => isHere(one) && one.until === null);
  // AWS shifts away from one zone at a time.
  if (open ? zone !== null : zone === null) return own;
  if (zone === null) {
    const shifts = before.shifts
      .map((one) => (one === open ? { ...one, until: now } : one))
      .filter(({ at, until }) => until === null || until > at);
    return { ...before, shifts };
  }
  if (isFull(before)) return own;
  const last = before.shifts.filter(isHere).map(({ until }) => until ?? 0);
  const at = round(Math.max(now, ...last.map((until) => until + 0.1)));
  return {
    ...before,
    shifts: [...before.shifts, { side, region, zone, at, until: null }],
  };
}

/** Whether each place fails only after it came back from the last time. */
export function isPossible({ breaks, shifts }: Own): boolean {
  const oneByOne = <T extends { at: number; until: number | null }>(
    all: readonly T[],
    meets: (a: T, b: T) => boolean,
  ) =>
    all.every(
      (one, i) =>
        (one.until === null || one.until > one.at) &&
        one.at >= (all[i - 1]?.at ?? 0) &&
        all
          .slice(0, i)
          .filter((before) => meets(before, one))
          .every(({ until }) => until !== null && until < one.at),
    );
  return (
    breaks.every(({ zone, what }) => zone !== null || what === "out") &&
    oneByOne(
      breaks,
      (a, b) =>
        a.region === b.region &&
        (a.zone === b.zone || a.zone === null || b.zone === null),
    ) &&
    oneByOne(shifts, (a, b) => a.side === b.side && a.region === b.region)
  );
}

/** Targets of a stack by region and zone, counted the way the engine does. */
function indexesOf(
  stack: Stack,
  { region, zone }: { region: string; zone: number | null },
): number[] {
  let first = 0;
  return stack.regions.flatMap(({ name, zones }) =>
    zones.flatMap(({ targets }, z) => {
      const own = Array.from({ length: targets }, () => first++);
      return name === region && (zone === null || zone === z) ? own : [];
    }),
  );
}

/** What a failure does to one stack. A stack without the place is not touched. */
export function failuresFor(
  id: string,
  own: Own | null,
  stack: Stack,
  /** The region "Lose a region" takes down, or null for the main one. */
  chosen: string | null = null,
  counts: Counts = ONE,
): Failure[] {
  if (id !== OWN) {
    const count = COUNTED.includes(id as Counted) ? counts[id as Counted] : 1;
    return build(id, stack, chosen, count);
  }
  // Nothing broken yet: traffic as usual, so clicks during the run show alone.
  if (!own) return [{ kind: "surge", factor: 1, at: FAILS_AT }];
  const breaks = own.breaks.filter((one) => runsIn(stack, one));
  const regionOf = (name: string) =>
    stack.regions.findIndex((one) => one.name === name);
  const when = ({ at, until }: { at: number; until: number | null }) =>
    until === null ? { at } : { at, until };
  const reached = (one: Break) =>
    one.what === "partial"
      ? indexesOf(stack, one).filter((_, target) => inPartial(target))
      : one.what === "out"
        ? indexesOf(stack, one)
        : [];
  const lost = breaks.flatMap((one): Failure[] => {
    const { zone, what } = one;
    const region = regionOf(one.region);
    if (zone === null) return [{ kind: "regionLoss", region, ...when(one) }];
    switch (what) {
      case "out":
        return [{ kind: "zoneLoss", region, zone, ...when(one) }];
      case "partial":
        return [
          { kind: "crash", targets: reached(one), mode: "hang", ...when(one) },
        ];
      case "network":
        return [
          {
            kind: "impairment",
            region,
            zone,
            loss: LOSS,
            delayMs: DELAY_MS,
            ...when(one),
          },
        ];
      default:
        // No room: it only matters to targets that start, by hand or by
        // auto scaling.
        return [{ kind: "noCapacity", region, zone, ...when(one) }];
    }
  });
  const shifts = own.shifts.filter(hasZones(stack)).map(
    (one): Failure => ({
      kind: "zonalShift",
      region: regionOf(one.region),
      zone: one.zone,
      ...when(one),
    }),
  );
  const underneath =
    own.base === null ? [] : build(own.base, stack, null, own.count);
  const one = single(underneath);
  // What happens to single targets, from the list and by hand, is one story.
  const places = own.hits.flatMap((hit) => {
    const [index] = indexesOf(stack, hit).slice(hit.target);
    return index === undefined ? [] : [{ index, hit }];
  });
  const touched = new Set([
    ...(one ? one.targets : []),
    ...places.map(({ index }) => index),
  ]);
  const targets = [...touched].flatMap((index) =>
    failuresOf(
      index,
      firstOf(own, stack, index),
      places.filter((one) => one.index === index).map(({ hit }) => hit),
      breaks.filter((one) => reached(one).includes(index)),
      SLOWDOWN,
    ),
  );
  const all = [...(one ? [] : underneath), ...targets, ...lost, ...shifts];
  // Nothing happens to a stack that runs elsewhere. A surge to the same traffic
  // marks the moment, so it is measured like any other run.
  return all.length > 0 ? all : [{ kind: "surge", factor: 1, at: FAILS_AT }];
}

/** As AWS names it, such as us-east-1a. */
export const placeName = (region: string, zone: number | null): string =>
  zone === null ? region : `${region}${ZONE_LETTERS[zone]}`;

/** A target has no name of its own in AWS until it has an ID. */
export const targetName = ({ region, zone, target }: Place): string =>
  `target ${target + 1} in ${placeName(region, zone)}`;

/** Whether a stack can shift away from this zone, which takes another one. */
export const hasZones =
  (stack: Stack) =>
  ({ region, zone }: Shift): boolean => {
    const { zones = [] } =
      stack.regions.find(({ name }) => name === region) ?? {};
    return zones.length > 1 && zone < zones.length;
  };

/** Whether a stack has this target. */
export const hasTarget = (stack: Stack, hit: Place): boolean =>
  indexesOf(stack, hit).length > hit.target;

/** Whether a stack runs anything in this place. */
export const runsIn = (stack: Stack, one: Break): boolean =>
  indexesOf(stack, one).length > 0;

/** The listed failure under way, which can also change how much clients send. */
export const playsAs = (id: string, own: Own | null): string =>
  id === OWN ? (own?.base ?? "") : id;

export const labelOf = (id: string, counts: Counts = ONE): string =>
  id === OWN ? "Custom" : nameOf(id, counts);

/** Every failure there is, in the order they play. Custom is always last. */
export const listed = (_own?: Own | null): string[] => [
  ...FAILURES.map(({ id }) => id),
  OWN,
];
