import type { Goal } from "../engine/goal.ts";
import { STAYS_RECOVERED_FOR } from "../engine/measure.ts";
import { LIMITS } from "../engine/validate.ts";
import { ENGINE_VERSION } from "../engine/version.ts";
import { AWS_PRICES } from "../vendors/aws-prices.ts";
import { COUNTRY_IDS, type CountryId, OLD_LOCATIONS } from "./countries.ts";
import {
  type Counts,
  FAILS_AT,
  FAILURES,
  MOST_COUNT,
  ONE,
} from "./failures.ts";
import {
  type Break,
  FAULTS,
  isPossible,
  MOST_BREAKS,
  OWN,
  type Own,
  type Shift,
} from "./own.ts";
import { REGION_IDS, type RegionId, zonesIn } from "./places.ts";
import {
  change,
  DEFAULT_SETUP,
  DURATION,
  inconsistency,
  type Load,
  RANGES,
  type RegionSetup,
  type Setup,
  type Share,
} from "./setup.ts";
import { DEEDS, type Hit, samePlace } from "./targets.ts";

/** Everything a link has to carry to give the same result. */
export interface Shared {
  today: Setup;
  proposed: Setup;
  load: Load;
  goal: Goal;
  /** What was broken by hand, or null. */
  own: Own | null;
  failure: string;
  /** The failures that were tested. */
  tests: string[];
  /** How many targets, zones or regions each counted failure breaks. */
  counts: Counts;
}

export interface Opened extends Shared {
  /** The engine that made the link. Another one may give other results. */
  engine: number;
}

/** A link that will not be opened. The message is shown to the user. */
export class BadLink extends Error {
  override name = "BadLink";
}

// Part of every browser and of Node, but not of the language itself.
declare function btoa(text: string): string;
declare function atob(text: string): string;

const PREFIX = "#v1.";
// Room for a split across every country.
const LONGEST = 8192;
/** Links from before countries had at most this many locations. */
const MOST_OLD_CUSTOMERS = 5;

/** Without names, or a run with many of them would not fit in a link. */
const packed = ({ side, region, zone, target, deed, at }: Hit) => [
  side,
  region,
  zone,
  target,
  deed,
  at,
];

/** What a link holds, before it is encoded. A stacks.yaml holds the same. */
export function sharedValue(shared: Shared): object {
  return {
    engine: ENGINE_VERSION,
    ...shared,
    own: shared.own
      ? {
          ...shared.own,
          hits: shared.own.hits.map(packed),
          shifts: shared.own.shifts.map(({ side, region, zone, at, until }) => [
            side,
            region,
            zone,
            at,
            until,
          ]),
        }
      : undefined,
  };
}

export function encodeLink(shared: Shared): string {
  const text = JSON.stringify(sharedValue(shared));
  const base64 = btoa(text);
  return (
    PREFIX +
    base64.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
  );
}

type Reader<T> = (value: unknown, name: string) => T;

function fail(name: string, wants: string): never {
  throw new BadLink(`This link is not valid: ${name} must be ${wants}.`);
}

const number =
  (min: number, max: number, whole = true): Reader<number> =>
  (value, name) => {
    const fits =
      typeof value === "number" &&
      value >= min &&
      value <= max &&
      (!whole || Number.isInteger(value));
    return fits ? value : fail(name, `a number from ${min} to ${max}`);
  };

const one =
  <T>(...allowed: readonly T[]): Reader<T> =>
  (value, name) =>
    allowed.find((each) => each === value) ??
    fail(name, `one of ${allowed.map((each) => String(each)).join(", ")}`);

/** An object with exactly these fields. Anything else in it is refused. */
const object =
  <T extends object>(fields: { [K in keyof T]: Reader<T[K]> }): Reader<T> =>
  (value, name) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return fail(name, "a group of settings");
    }
    const given = new Map(Object.entries(value));
    const read: Partial<T> = {};
    for (const key of Object.keys(fields) as (keyof T & string)[]) {
      read[key] = fields[key](given.get(key), name ? `${name}.${key}` : key);
      given.delete(key);
    }
    const [extra] = given.keys();
    if (extra !== undefined) {
      throw new BadLink(
        name
          ? `This link is not valid: it has an unknown field in ${name}.`
          : `This link is not valid: it has an unknown field, ${extra}.`,
      );
    }
    return read as T;
  };

const percentage = one<number | "off">("off", 25, 50, 75);
/** For a setting that links made before it existed do not have. */
const since =
  <T>(read: Reader<T>, before: T): Reader<T> =>
  (value, name) =>
    value === undefined ? before : read(value, name);
const ranged = (key: keyof typeof RANGES) => {
  const { min, max } = RANGES[key];
  return number(min, max);
};

const regionList: Reader<readonly RegionSetup[]> = (value, name) => {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > LIMITS.regions
  ) {
    return fail(name, `a list of 1 to ${LIMITS.regions} regions`);
  }
  const each = object<RegionSetup>({
    id: one(...REGION_IDS),
    zones: ranged("zones"),
  });
  const read = value.map((one) => each(one, name));
  if (new Set(read.map(({ id }) => id)).size < read.length) {
    return fail(name, "different regions");
  }
  for (const { id, zones } of read) {
    if (zones > zonesIn(id)) {
      throw new BadLink(
        `This link is not valid: ${name} has ${zones} zones in ${id}, which has ${zonesIn(id)}.`,
      );
    }
  }
  return read;
};

interface OldWhere {
  region: RegionId;
  second: RegionId | "";
  zones: number;
}

/** Links from before region lists had a main region, a second, and zones. */
const oldWhere = object<OldWhere>({
  region: one(...REGION_IDS),
  second: one("", ...REGION_IDS),
  zones: ranged("zones"),
});

/** A link from before region lists, read as one. */
function upgrade(value: unknown, name: string): unknown {
  if (typeof value !== "object" || value === null || !("region" in value)) {
    return value;
  }
  if ("regions" in value) {
    throw new BadLink(
      `This link is not valid: ${name} has both kinds of region.`,
    );
  }
  const { region, second, zones, ...rest } = value as Record<string, unknown>;
  const where = oldWhere({ region, second, zones }, name);
  const ids =
    where.second === "" ? [where.region] : [where.region, where.second];
  // Both regions had the same zones, as many as the smaller one has.
  const most = zonesIn(...ids);
  if (where.zones > most) {
    throw new BadLink(
      `This link is not valid: ${name}.zones is ${where.zones}, but its regions have ${most}.`,
    );
  }
  return { ...rest, regions: ids.map((id) => ({ id, zones: where.zones })) };
}

const setup: Reader<Setup> = (raw, name) => {
  const value = upgrade(raw, name);
  const given = object<Setup>({
    regions: (list, field) => regionList(list, field),
    targetsPerZone: ranged("targetsPerZone"),
    capacity: ranged("capacity"),
    instanceType: one(
      ...Object.keys(AWS_PRICES.regions["us-east-1"]?.instances ?? {}),
    ),
    scaling: since(one(true, false), DEFAULT_SETUP.scaling),
    maxPerZone: since(ranged("maxPerZone"), DEFAULT_SETUP.maxPerZone),
    cpuTarget: since(ranged("cpuTarget"), DEFAULT_SETUP.cpuTarget),
    boot: since(ranged("boot"), DEFAULT_SETUP.boot),
    healthCheckType: since(one("EC2", "ELB"), DEFAULT_SETUP.healthCheckType),
    certificate: one("acm", "imported"),
    entry: one("alias", "failover", "latency", "accelerator"),
    balancer: one("ALB", "NLB"),
    algorithm: one("round_robin", "least_outstanding_requests", "flow_hash"),
    crossZone: one(true, false),
    interval: ranged("interval"),
    timeout: ranged("timeout"),
    unhealthy: ranged("unhealthy"),
    routingPercent: percentage,
    dnsPercent: percentage,
    recordInterval: one(10, 30),
    recordFailures: ranged("recordFailures"),
    ttl: ranged("ttl"),
  })(value, name);
  // A link from before auto scaling gets a maximum that fits its targets.
  const old = !Object.hasOwn(value as object, "maxPerZone");
  const read = old ? change(given, {}) : given;
  // The form never makes a stack whose settings contradict each other.
  const why = inconsistency(read, name);
  if (why !== null) {
    throw new BadLink(`This link is not valid: ${why}`);
  }
  return read;
};

const shares: Reader<readonly Share[]> = (value, name) => {
  if (!Array.isArray(value) || value.length > COUNTRY_IDS.length) {
    return fail(name, `a list of up to ${COUNTRY_IDS.length} countries`);
  }
  const each = object<Share>({
    country: one(...COUNTRY_IDS),
    share: number(0, 100, false),
  });
  const read = value.map((one) => each(one, name));
  if (new Set(read.map(({ country }) => country)).size < read.length) {
    return fail(name, "different countries");
  }
  return read;
};

const peak = number(1, 20, false);
const responseKb = number(1, 10_000);

const newLoad = object<Load>({
  traffic: number(1, 1_000_000),
  split: one("worldwide", "own"),
  shares,
  peak,
  responseKb,
});

interface OldLoad {
  customers: { location: string; rate: number }[];
  peak: number;
  responseKb: number;
}

/** Links from before countries named up to five places, each with a rate. */
const oldLoad = object<OldLoad>({
  customers: (value, name) => {
    if (
      !Array.isArray(value) ||
      value.length < 1 ||
      value.length > MOST_OLD_CUSTOMERS
    ) {
      return fail(name, `a list of 1 to ${MOST_OLD_CUSTOMERS} locations`);
    }
    const customer = object<{ location: string; rate: number }>({
      location: one(...Object.keys(OLD_LOCATIONS)),
      rate: number(1, 100_000),
    });
    const read = value.map((each) => customer(each, name));
    if (new Set(read.map(({ location }) => location)).size < read.length) {
      return fail(name, "different locations");
    }
    return read;
  },
  peak,
  responseKb,
});

const load: Reader<Load> = (value, name) => {
  if (typeof value === "object" && value !== null && "customers" in value) {
    const old = oldLoad(value, name);
    const traffic = old.customers.reduce((sum, { rate }) => sum + rate, 0);
    return {
      traffic,
      split: "own",
      shares: old.customers.map(({ location, rate }) => ({
        country: OLD_LOCATIONS[location] as CountryId,
        share: (rate / traffic) * 100,
      })),
      peak: old.peak,
      responseKb: old.responseKb,
    };
  }
  const read = newLoad(value, name);
  if (read.split === "own" && read.shares.length === 0) {
    return fail(`${name}.shares`, "at least one country");
  }
  return read;
};

const IDS = FAILURES.map(({ id }) => id);

const moment = number(FAILS_AT, DURATION, false);
/** After this a run is over before it can show a recovery. */
const latest = DURATION - STAYS_RECOVERED_FOR;
/** One that follows another at that very moment starts just after it. */
const start = number(FAILS_AT, latest + 0.1, false);
const broken = object<Break>({
  region: one(...REGION_IDS),
  zone: (value, name) =>
    value === null ? null : number(0, RANGES.zones.max - 1)(value, name),
  // Links made before there was a choice do not have it.
  what: (value, name) =>
    value === undefined ? "out" : one(...FAULTS)(value, name),
  at: start,
  until: (value, name) => (value === null ? null : moment(value, name)),
});
const hitFields = object<Hit>({
  side: one("today", "proposed"),
  region: one(...REGION_IDS),
  zone: number(0, RANGES.zones.max - 1),
  // A drawn target, which may stand for many.
  target: number(0, LIMITS.targets - 1),
  deed: one(...DEEDS),
  at: number(FAILS_AT, latest, false),
});
const hit: Reader<Hit> = (value, name) => {
  if (!Array.isArray(value) || value.length !== 6) {
    return fail(name, "a list of actions");
  }
  const [side, region, zone, target, deed, at] = value;
  return hitFields({ side, region, zone, target, deed, at }, name);
};
const shiftFields = object<Shift>({
  side: one("today", "proposed"),
  region: one(...REGION_IDS),
  zone: number(0, RANGES.zones.max - 1),
  at: start,
  until: (value, name) => (value === null ? null : moment(value, name)),
});
const shifted: Reader<Shift> = (value, name) => {
  if (!Array.isArray(value) || value.length !== 5) {
    return fail(name, "a list of zonal shifts");
  }
  const [side, region, zone, at, until] = value;
  return shiftFields({ side, region, zone, at, until }, name);
};
const upTo =
  <T>(most: number, each: Reader<T>): Reader<T[]> =>
  (value, name) =>
    Array.isArray(value) && value.length <= most
      ? value.map((item) => each(item, name))
      : fail(name, `a list of up to ${most}`);
const own: Reader<Own | null> = (value, name) => {
  // Links made before anything could be broken by hand do not have it.
  if (value === undefined) return null;
  const read = object<Own>({
    // Losing a place is a break, so it is never the failure underneath.
    base: (id, label) =>
      id === null
        ? null
        : one(...IDS.filter((id) => id !== "zone" && id !== "region"))(
            id,
            label,
          ),
    // Only more than one is written, and only with a base to count.
    count: (count, label) =>
      count === undefined ? undefined : number(2, MOST_COUNT)(count, label),
    breaks: (list, label) => upTo(MOST_BREAKS, broken)(list, label),
    // Links made before single targets could be clicked do not have it.
    hits: (list, label) =>
      list === undefined ? [] : upTo(MOST_BREAKS, hit)(list, label),
    shifts: (list, label) =>
      list === undefined ? [] : upTo(MOST_BREAKS, shifted)(list, label),
  })(value, name);
  const clicks = read.breaks.length + read.hits.length + read.shifts.length;
  const inOrder = read.hits.every(
    (one, i) =>
      one.at >= (read.hits[i - 1]?.at ?? 0) &&
      // A terminated target stays gone.
      !read.hits
        .slice(0, i)
        .some(
          (before) =>
            before.deed === "terminate" &&
            before.side === one.side &&
            samePlace(before, one),
        ),
  );
  if (read.count === undefined) delete read.count;
  return isPossible(read) &&
    (read.count === undefined || read.base !== null) &&
    inOrder &&
    clicks <= MOST_BREAKS &&
    (read.base !== null || clicks > 0)
    ? read
    : fail(name, "things that happen one after another");
};

const tests: Reader<string[]> = (value, name) => {
  // Links made before failures could be chosen had tested them all.
  if (value === undefined) return IDS;
  const given = Array.isArray(value) ? value : [];
  const read = [...IDS, OWN].filter((id) => given.includes(id));
  // Every one known, none twice, and in the order they play.
  return read.length > 0 && JSON.stringify(read) === JSON.stringify(value)
    ? read
    : fail(name, "a list of failures");
};

const goal = object<Goal>({
  recovery: number(1, 270),
  availability: one(0.99, 0.999, 0.9995, 0.9999),
});
const counts = object<Counts>({
  target: number(1, MOST_COUNT),
  slow: number(1, MOST_COUNT),
  zone: number(1, MOST_COUNT),
  region: number(1, MOST_COUNT),
});

const opened = object<Opened>({
  engine: number(1, 1_000_000),
  today: setup,
  proposed: setup,
  load,
  goal,
  own,
  failure: one(...IDS, OWN),
  tests,
  // Links from before the counts broke one of each.
  counts: since(counts, ONE),
});

/**
 * The shape of a stack file. A changed shape gets a new version, and an older
 * one keeps being read, so people update their files rather than export again.
 */
export const API_VERSION = "loadbeam/v1";

const apiVersion: Reader<typeof API_VERSION> = (value, name) => {
  if (value === API_VERSION) return API_VERSION;
  const newer = typeof value === "string" && /^loadbeam\/v\d+$/.test(value);
  return fail(
    name,
    newer ? `${API_VERSION}. ${value} needs a newer loadbeam` : API_VERSION,
  );
};

/** One stack to test against the goal, as a stack file holds it. */
export interface StackFile {
  apiVersion: typeof API_VERSION;
  /** The engine that wrote the file. Another one may give other results. */
  engine: number;
  stack: Setup;
  load: Load;
  goal: Goal;
  /** The failures to test, in the order they play. Never Custom. */
  failures: string[];
  counts: Counts;
  /** Settings nobody has measured yet, by path, such as stack.capacity. */
  assumed?: string[];
}

/** Paths such as stack.capacity: a section, a dot and a key. */
const assumedList: Reader<string[] | undefined> = (value, name) => {
  if (value === undefined) return undefined;
  const wants = "a list of different settings, such as stack.capacity";
  if (!Array.isArray(value) || value.length > 40) return fail(name, wants);
  const read = value.map((each) =>
    typeof each === "string" &&
    /^(?:stack|load|goal|counts)\.[A-Za-z]{1,40}$/.test(each)
      ? each
      : fail(name, wants),
  );
  return new Set(read).size === read.length ? read : fail(name, wants);
};

const failureList: Reader<string[]> = (value, name) => {
  const wants = `a list of different failures from ${IDS.join(", ")}`;
  if (!Array.isArray(value) || value.length === 0) return fail(name, wants);
  // Every one known and none twice. They run in the order the file gives.
  const read = value.map(
    (each) => IDS.find((id) => id === each) ?? fail(name, wants),
  );
  return new Set(read).size === read.length ? read : fail(name, wants);
};

/** A stack file's contents, checked as strictly as a link's. */
export const readStackFile = (value: unknown): StackFile =>
  object<StackFile>({
    apiVersion,
    engine: number(1, 1_000_000),
    stack: setup,
    load,
    goal,
    failures: failureList,
    counts,
    assumed: assumedList,
  })(value, "");

/**
 * Links once chose the region "Lose a region" took down. The choice went, as
 * Custom can lose any region. Takes it out of an old link, before it is
 * checked, and says whether one was chosen.
 */
function fromLost(value: unknown): boolean {
  if (typeof value !== "object" || value === null || !("lost" in value)) {
    return false;
  }
  const { lost } = value as { lost: unknown };
  if (lost !== null) one(...REGION_IDS)(lost, "the link.lost");
  delete (value as { lost?: unknown }).lost;
  return lost !== null;
}

/**
 * Most targets fail became a count of crashing targets. Changes an old link's
 * mentions of it in place, before it is checked, and says whether it had any,
 * and whether Custom started from it.
 */
function fromMost(value: unknown): { found: boolean; base: boolean } {
  const none = { found: false, base: false };
  if (typeof value !== "object" || value === null) return none;
  const old = value as {
    failure?: unknown;
    tests?: unknown;
    own?: unknown;
    counts?: unknown;
  };
  // Counts came with the end of Most targets fail. A link with both is not ours.
  if (old.counts !== undefined) return none;
  let found = false;
  if (old.failure === "most") {
    old.failure = "target";
    found = true;
  }
  // A test listed twice is left for the check to refuse.
  if (
    Array.isArray(old.tests) &&
    old.tests.includes("most") &&
    new Set(old.tests).size === old.tests.length
  ) {
    old.tests = [
      ...new Set(old.tests.map((id) => (id === "most" ? "target" : id))),
    ];
    found = true;
  }
  const own = old.own as { base?: unknown } | null | undefined;
  const base = typeof own === "object" && own !== null && own.base === "most";
  if (base) own.base = "target";
  return { found: found || base, base };
}

/**
 * Reads the part of an address after the #. Returns null when there is none, and
 * throws BadLink when it is not one of ours. Links come from strangers, so
 * nothing in one is trusted until it has been checked.
 */
export function decodeLink(hash: string): Opened | null {
  if (hash === "" || hash === "#") return null;
  if (hash.length > LONGEST) {
    throw new BadLink("This link is too long to be one of ours.");
  }
  if (!hash.startsWith(PREFIX)) {
    throw new BadLink("This link was not made by Loadbeam, or is incomplete.");
  }
  let value: unknown;
  try {
    const base64 = hash
      .slice(PREFIX.length)
      .replaceAll("-", "+")
      .replaceAll("_", "/");
    value = JSON.parse(atob(base64));
  } catch {
    throw new BadLink("This link is damaged. Part of it may be missing.");
  }
  return readShared(value);
}

/**
 * A link's contents, or a stacks.yaml's, checked as strictly as each other.
 * Names in messages start from root: "the link" for a link, none for a file.
 */
export function readShared(value: unknown, root = "the link"): Opened {
  const chosen = fromLost(value);
  const most = fromMost(value);
  const read = opened(value, root);
  if (most.found) {
    // Most targets fail took 60% of each stack's main region. One count for
    // both can only match Current's, so the link counts as older.
    const [main] = read.today.regions;
    const target = Math.ceil(
      (main?.zones ?? 1) * read.today.targetsPerZone * 0.6,
    );
    read.counts = { ...read.counts, target };
    if (most.base && read.own && target > 1) {
      read.own = { ...read.own, count: target };
    }
    read.engine = Math.min(read.engine, ENGINE_VERSION - 1);
  }
  // Each stack now loses its own main region, so a region chosen to lose
  // gives another result.
  if (chosen) read.engine = Math.min(read.engine, ENGINE_VERSION - 1);
  // Before countries, places had other points, so the same engine can give a
  // different result. Saying the link is older shows the note that says so.
  const load = (value as { load?: object }).load;
  if (typeof load === "object" && load !== null && "customers" in load) {
    read.engine = Math.min(read.engine, ENGINE_VERSION - 1);
  }
  if (!read.tests.includes(read.failure)) {
    throw new BadLink(
      "This link is not valid: the failure on screen was not tested.",
    );
  }
  return read;
}
