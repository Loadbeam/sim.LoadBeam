import type { Goal } from "../engine/goal.ts";
import { STAYS_RECOVERED_FOR } from "../engine/measure.ts";
import { ENGINE_VERSION } from "../engine/version.ts";
import { AWS_PRICES } from "../vendors/aws-prices.ts";
import { FAILS_AT, FAILURES } from "./failures.ts";
import {
  type Break,
  isPossible,
  listed,
  MOST_BREAKS,
  OWN,
  type Own,
} from "./own.ts";
import { LOCATION_IDS, type LocationId, REGION_IDS } from "./places.ts";
import { change, DURATION, type Load, RANGES, type Setup } from "./setup.ts";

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
const LONGEST = 4096;
const MOST_CUSTOMERS = 5;

export function encodeLink(shared: Shared): string {
  const text = JSON.stringify({
    engine: ENGINE_VERSION,
    ...shared,
    own: shared.own ?? undefined,
  });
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
      read[key] = fields[key](given.get(key), `${name}.${key}`);
      given.delete(key);
    }
    const [extra] = given.keys();
    if (extra !== undefined) {
      throw new BadLink(
        `This link is not valid: it has an unknown field in ${name}.`,
      );
    }
    return read as T;
  };

const percentage = one<number | "off">("off", 25, 50, 75);
const ranged = (key: keyof typeof RANGES) => {
  const { min, max } = RANGES[key];
  return number(min, max);
};

const setup: Reader<Setup> = (value, name) => {
  const read = object<Setup>({
    region: one(...REGION_IDS),
    second: one("", ...REGION_IDS),
    zones: ranged("zones"),
    targetsPerZone: ranged("targetsPerZone"),
    capacity: ranged("capacity"),
    instanceType: one(
      ...Object.keys(AWS_PRICES.regions["us-east-1"]?.instances ?? {}),
    ),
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
  // The form never makes a stack whose settings contradict each other.
  if (JSON.stringify(change(read, {})) !== JSON.stringify(read)) {
    throw new BadLink(
      `This link is not valid: settings in ${name} contradict each other.`,
    );
  }
  return read;
};

const customers: Reader<Load["customers"]> = (value, name) => {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > MOST_CUSTOMERS
  ) {
    return fail(name, `a list of 1 to ${MOST_CUSTOMERS} locations`);
  }
  const customer = object<{ location: LocationId; rate: number }>({
    location: one(...LOCATION_IDS),
    rate: number(1, 100_000),
  });
  const read = value.map((each) => customer(each, name));
  if (new Set(read.map(({ location }) => location)).size < read.length) {
    return fail(name, "different locations");
  }
  return read;
};

const IDS = FAILURES.map(({ id }) => id);

const moment = number(FAILS_AT, DURATION, false);
/** After this a run is over before it can show a recovery. */
const latest = DURATION - STAYS_RECOVERED_FOR;
const broken = object<Break>({
  region: one(...REGION_IDS),
  zone: (value, name) =>
    value === null ? null : number(0, RANGES.zones.max - 1)(value, name),
  at: number(FAILS_AT, latest, false),
  until: (value, name) => (value === null ? null : moment(value, name)),
});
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
    breaks: (list, label) =>
      Array.isArray(list) && list.length <= MOST_BREAKS
        ? list.map((each) => broken(each, label))
        : fail(label, `a list of up to ${MOST_BREAKS} places`),
  })(value, name);
  return isPossible(read) && (read.base !== null || read.breaks.length > 0)
    ? read
    : fail(`${name}.breaks`, "places that fail one after another");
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

const opened = object<Opened>({
  engine: number(1, 1_000_000),
  today: setup,
  proposed: setup,
  load: object<Load>({
    customers: (value) => customers(value, "customers"),
    peak: number(1, 20, false),
    responseKb: number(1, 10_000),
  }),
  goal: object<Goal>({
    recovery: number(1, 270),
    availability: one(0.99, 0.999, 0.9995, 0.9999),
  }),
  own,
  failure: one(...IDS, OWN),
  tests,
});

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
  const read = opened(value, "the link");
  if (!read.tests.includes(read.failure)) {
    throw new BadLink(
      "This link is not valid: the failure on screen was not tested.",
    );
  }
  if (!read.tests.every((id) => listed(read.own).includes(id))) {
    throw new BadLink("This link is not valid: it does not say what broke.");
  }
  return read;
}
