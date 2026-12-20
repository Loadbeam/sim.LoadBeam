import type { Failure, Stack } from "../engine/types.ts";
import { FAILS_AT, FAILURES, SLOWDOWN } from "./failures.ts";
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

/** Something taken down, in seconds from the start of the run. */
export interface Break {
  /**
   * By name, because an outage is in a real place. It reaches every stack that
   * runs there and no other.
   */
  region: string;
  /** Counted within the region. Null takes the whole region down. */
  zone: number | null;
  at: number;
  /** When it came back, or null if it stays down. */
  until: number | null;
}

export interface Own {
  /** A listed failure that was already playing when the first click came. */
  base: string | null;
  /** Zones and regions, in the order they went down. */
  breaks: Break[];
  /** What was done to single targets, in order. */
  hits: Hit[];
}

const round = (time: number) => Math.round(time * 10) / 10;

/**
 * A listed failure as something to click on. Losing a place is just a break.
 * Each stack loses its own main region, or a zone there.
 */
export function ownFrom(failure: string, mains: readonly string[]): Own {
  if (failure !== "region" && failure !== "zone") {
    return { base: failure, breaks: [], hits: [] };
  }
  const zone = failure === "zone" ? 0 : null;
  const breaks = [...new Set(mains)].map((region) => ({
    region,
    zone,
    at: FAILS_AT,
    until: null,
  }));
  return { base: null, breaks, hits: [] };
}

/** Whether a click has taken this place down, by itself or with its region. */
export function isDown(
  own: Own,
  region: string,
  zone: number | null,
  time: number,
): boolean {
  return own.breaks.some(
    (one) =>
      one.region === region &&
      (one.zone === null || one.zone === zone) &&
      one.at <= time &&
      (one.until === null || one.until > time),
  );
}

/** Never later than the moment on screen, so that a click shows at once. */
const moment = (time: number) =>
  round(Math.max(FAILS_AT, Math.floor(time * 10 + 1e-6) / 10));

/** What had been done by a moment. The rest has not happened yet. */
const rewind = (own: Own, now: number): Own => ({
  ...own,
  breaks: own.breaks
    .filter(({ at }) => at <= now)
    .map((one) =>
      one.until !== null && one.until > now ? { ...one, until: null } : one,
    ),
  hits: own.hits.filter(({ at }) => at <= now),
});

/** Whether nothing more can be broken by hand in this run. */
export const isFull = ({ breaks, hits }: Own) =>
  breaks.length + hits.length >= MOST_BREAKS;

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
});

/** A target, and what it does at each moment of a run. */
export interface Subject {
  place: Place;
  at: (time: number) => Condition;
  /** Whether its zone or region is down, which takes it along. */
  lost: (time: number) => boolean;
}

/** Every target of a stack, in the order the engine numbers them. */
export function targetsOf(
  own: Own,
  stack: Stack,
  side: Hit["side"],
): Subject[] {
  let index = 0;
  return stack.regions.flatMap(({ name: region, zones }) =>
    zones.flatMap(({ targets }, zone) =>
      Array.from({ length: targets }, (_, target) => {
        const place = { region, zone, target };
        const first = firstOf(own.base, stack, index++);
        const hits = own.hits.filter(
          (hit) => hit.side === side && samePlace(hit, place),
        );
        return {
          place,
          at: (time) => conditionAt(first, hits, time),
          lost: (time) => isDown(own, region, zone, time),
        };
      }),
    ),
  );
}

/** What a listed failure does to a target before anything is clicked. */
function firstOf(base: string | null, stack: Stack, index: number): Machine {
  const failure = base === null ? null : build(base, stack);
  if (failure?.kind !== "crash" && failure?.kind !== "slow") return "ok";
  if (!failure.targets.includes(index)) return "ok";
  return failure.kind === "crash" ? "crashed" : "slow";
}

function build(id: string, stack: Stack): Failure {
  const preset = FAILURES.find((one) => one.id === id);
  if (!preset) throw new Error(`Unknown failure "${id}".`);
  return preset.build(stack);
}

/**
 * Takes a place down at a moment, or brings it back if it is down. What happened
 * after that moment has not happened yet, so it is forgotten.
 */
export function toggle(
  own: Own,
  region: string,
  zone: number | null,
  time: number,
): Own {
  const now = moment(time);
  // A zone cannot come back while its region is down.
  if (zone !== null && isDown(own, region, null, now)) return own;
  const { hits, breaks: past } = rewind(own, now);
  own = { ...own, hits };
  // Clicked twice in the same moment, it never came back.
  const undone = past.find(
    (one) => one.region === region && one.zone === zone && one.until === now,
  );
  if (undone) {
    const breaks = past.map((one) =>
      one === undone ? { ...one, until: null } : one,
    );
    return { ...own, breaks };
  }
  const exact = past.find(
    (one) => one.region === region && one.zone === zone && one.until === null,
  );
  // A region takes its zones with it, so it also takes over their breaks.
  const ends = (one: Break) =>
    one.until === null &&
    one.region === region &&
    (one.zone === zone || zone === null);
  // Taken down and back in one moment, a region leaves its zones as they were.
  if (zone === null && exact?.at === now) {
    const breaks = past.flatMap((one) => {
      if (one === exact) return [];
      const took =
        one.region === region && one.until !== null && now - one.until < 0.15;
      return [took ? { ...one, until: null } : one];
    });
    return { ...own, breaks };
  }
  const breaks = past
    .map((one) => (ends(one) ? { ...one, until: now } : one))
    // Down and back in the same moment is nothing at all.
    .filter(({ at, until }) => until === null || until > at);
  if (exact) return { ...own, breaks };
  if (isFull({ ...own, breaks })) return own;
  // Nothing can fail again at the very moment it comes back.
  const free = Math.max(now, ...breaks.map(({ until }) => (until ?? 0) + 0.1));
  return {
    ...own,
    breaks: [...breaks, { region, zone, at: round(free), until: null }],
  };
}

/** Whether each place fails only after it came back from the last time. */
export function isPossible({ breaks }: Own): boolean {
  return breaks.every((one, i) => {
    const before = breaks
      .slice(0, i)
      .filter(
        ({ region, zone }) =>
          region === one.region &&
          (zone === one.zone || zone === null || one.zone === null),
      );
    return (
      (one.until === null || one.until > one.at) &&
      one.at >= (breaks[i - 1]?.at ?? 0) &&
      before.every(({ until }) => until !== null && until < one.at)
    );
  });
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
): Failure[] {
  if (id !== OWN) return [build(id, stack)];
  if (!own) throw new Error("Nothing was broken by hand.");
  const breaks = own.breaks.filter((one) => runsIn(stack, one));
  const lost = breaks.map(({ region: name, zone, at, until }): Failure => {
    const region = stack.regions.findIndex((one) => one.name === name);
    const when = until === null ? { at } : { at, until };
    return zone === null
      ? { kind: "regionLoss", region, ...when }
      : { kind: "zoneLoss", region, zone, ...when };
  });
  const base = own.base === null ? null : build(own.base, stack);
  const single = base?.kind === "crash" || base?.kind === "slow";
  // What happens to single targets, from the list and by hand, is one story.
  const places = own.hits.flatMap((hit) => {
    const [index] = indexesOf(stack, hit).slice(hit.target);
    return index === undefined ? [] : [{ index, hit }];
  });
  const touched = new Set([
    ...(single ? base.targets : []),
    ...places.map(({ index }) => index),
  ]);
  const targets = [...touched].flatMap((index) =>
    failuresOf(
      index,
      firstOf(own.base, stack, index),
      places.filter((one) => one.index === index).map(({ hit }) => hit),
      breaks.filter((one) => indexesOf(stack, one).includes(index)),
      SLOWDOWN,
    ),
  );
  const all = [...(base && !single ? [base] : []), ...targets, ...lost];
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

/** Whether a stack has this target. */
export const hasTarget = (stack: Stack, hit: Place): boolean =>
  indexesOf(stack, hit).length > hit.target;

/** Whether a stack runs anything in this place. */
export const runsIn = (stack: Stack, one: Break): boolean =>
  indexesOf(stack, one).length > 0;

/** The listed failure under way, which can also change how much clients send. */
export const playsAs = (id: string, own: Own | null): string =>
  id === OWN ? (own?.base ?? "") : id;

export const labelOf = (id: string): string =>
  id === OWN
    ? "What you broke"
    : (FAILURES.find((one) => one.id === id)?.label ?? "");

/** Every failure this run could have, in the order they play. */
export const listed = (own: Own | null): string[] => [
  ...FAILURES.map(({ id }) => id),
  ...(own ? [OWN] : []),
];
