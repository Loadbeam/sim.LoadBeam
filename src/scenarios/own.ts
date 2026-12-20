import type { Failure, Stack } from "../engine/types.ts";
import { FAILS_AT, FAILURES } from "./failures.ts";
import { ZONE_LETTERS } from "./places.ts";

/** The id of the failure made by clicking in the diagram. */
export const OWN = "own";
/** More than anyone clicks in one run, and few enough for a link. */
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
  /** In the order they happened. */
  breaks: Break[];
}

const round = (time: number) => Math.round(time * 10) / 10;

/**
 * A listed failure as something to click on. Losing a place is just a break.
 * Each stack loses its own main region, or a zone there.
 */
export function ownFrom(failure: string, mains: readonly string[]): Own {
  if (failure !== "region" && failure !== "zone") {
    return { base: failure, breaks: [] };
  }
  const zone = failure === "zone" ? 0 : null;
  const breaks = [...new Set(mains)].map((region) => ({
    region,
    zone,
    at: FAILS_AT,
    until: null,
  }));
  return { base: null, breaks };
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
  // Never later than the moment on screen, so that a click shows at once.
  const now = round(Math.max(FAILS_AT, Math.floor(time * 10 + 1e-6) / 10));
  // A zone cannot come back while its region is down.
  if (zone !== null && isDown(own, region, null, now)) return own;
  const past = own.breaks
    .filter(({ at }) => at <= now)
    .map((one) =>
      one.until !== null && one.until > now ? { ...one, until: null } : one,
    );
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
  if (breaks.length >= MOST_BREAKS) return own;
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
function targetsIn(stack: Stack, { region, zone }: Break): number[] {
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
  const listed = (name: string) => {
    const preset = FAILURES.find((one) => one.id === name);
    if (!preset) throw new Error(`Unknown failure "${name}".`);
    return preset.build(stack);
  };
  if (id !== OWN) return [listed(id)];
  if (!own) throw new Error("Nothing was broken by hand.");
  const breaks = own.breaks.filter((one) => runsIn(stack, one));
  const lost = breaks.map(({ region: name, zone, at, until }): Failure => {
    const region = stack.regions.findIndex((one) => one.name === name);
    const when = until === null ? { at } : { at, until };
    return zone === null
      ? { kind: "regionLoss", region, ...when }
      : { kind: "zoneLoss", region, zone, ...when };
  });
  // Nothing happens to a stack that runs elsewhere. A surge to the same traffic
  // marks the moment, so it is measured like any other run.
  if (own.base === null && lost.length === 0) {
    return [{ kind: "surge", factor: 1, at: FAILS_AT }];
  }
  if (own.base === null) return lost;
  const base = listed(own.base);
  if (base.kind !== "crash") return [base, ...lost];
  // A crashed target is gone once its zone is. It comes back with the zone.
  const crashed = base.targets.flatMap((target): Failure[] => {
    const over = breaks.find((one) => targetsIn(stack, one).includes(target));
    if (!over) return [{ ...base, targets: [target] }];
    const until = round(over.at - 0.1);
    return until > base.at ? [{ ...base, targets: [target], until }] : [];
  });
  return [...crashed, ...lost];
}

/** As AWS names it, such as us-east-1a. */
export const placeName = (region: string, zone: number | null): string =>
  zone === null ? region : `${region}${ZONE_LETTERS[zone]}`;

/** Whether a stack runs anything in this place. */
export const runsIn = (stack: Stack, one: Break): boolean =>
  targetsIn(stack, one).length > 0;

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
