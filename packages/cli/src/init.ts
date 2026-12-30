// loadbeam init: a stack file from a few facts about the service. It asks in
// a terminal, and takes options anywhere else.
import { COUNTRIES } from "@loadbeam/engine/scenarios/countries.ts";
import { DEFAULT_LOAD } from "@loadbeam/engine/scenarios/examples.ts";
import { FAILURES, ONE } from "@loadbeam/engine/scenarios/failures.ts";
import {
  REGION_IDS,
  type RegionId,
  roundTripMs,
  zonesIn,
} from "@loadbeam/engine/scenarios/places.ts";
import {
  change,
  customerGroups,
  DEFAULT_SETUP,
  type Load,
  MOST_TARGETS,
  RANGES,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";
import {
  BadLink,
  readStackFile,
  type StackFile,
} from "@loadbeam/engine/scenarios/share.ts";
import { distance } from "./settings.ts";

/** An answer or option that can't be used. The message says what would be. */
export class BadAnswer extends Error {
  override name = "BadAnswer";
}

type CountryId = keyof typeof COUNTRIES;
type Share = Load["shares"][number];

/** Letters and digits only, in lower case, so names match however written. */
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Countries the engine splits into parts, by the names people use for them. */
const SPLIT: { names: string[]; parts: CountryId[] }[] = [
  {
    names: ["us", "usa", "unitedstates", "unitedstatesofamerica", "america"],
    parts: ["us-east", "us-central", "us-west"],
  },
  { names: ["canada"], parts: ["canada-east", "canada-west"] },
  { names: ["australia"], parts: ["australia-east", "australia-west"] },
  { names: ["india"], parts: ["india-north", "india-south"] },
];

const PLACE_IDS = Object.keys(COUNTRIES) as CountryId[];

/** The places a name means: one, or a split country's parts. */
function placesFor(name: string): CountryId[] {
  const wanted = plain(name);
  const whole = SPLIT.find(({ names }) => names.includes(wanted));
  if (whole) return whole.parts;
  const found = PLACE_IDS.find(
    (id) => plain(id) === wanted || plain(COUNTRIES[id].name) === wanted,
  );
  if (found) return [found];
  const near = PLACE_IDS.map((id) => ({
    id,
    away: Math.min(
      distance(wanted, plain(id)),
      distance(wanted, plain(COUNTRIES[id].name)),
    ),
  }))
    .filter(({ away }) => away <= Math.max(2, Math.floor(wanted.length / 3)))
    .sort((a, b) => a.away - b.away)
    .slice(0, 3)
    .map(({ id }) => id);
  throw new BadAnswer(
    `${name} is not a place customers can be.${near.length > 0 ? ` Did you mean ${near.join(", ")}?` : ""} See loadbeam explain load.shares for every place.`,
  );
}

/** One decimal, as a share in the file. */
const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * "us 60, germany 25" or "us=60,germany=25" as the file's shares. A split
 * country's share is divided between its parts by their internet users.
 */
export function readCustomers(text: string): {
  split: Load["split"];
  shares: Share[];
  notes: string[];
} {
  if (plain(text) === "worldwide") {
    return { split: "worldwide", shares: [], notes: [] };
  }
  const given = text
    .split(",")
    .map((each) => each.trim())
    .filter((each) => each !== "")
    .map((each) => {
      const match = /^(.+?)(?:\s*=\s*|\s+)(\d+(?:\.\d+)?)$/.exec(each);
      return match
        ? { name: match[1] ?? "", share: Number(match[2]) }
        : { name: each, share: null };
    });
  if (given.length === 0) {
    throw new BadAnswer("Name at least one place, or worldwide.");
  }
  const withShare = given.filter(({ share }) => share !== null).length;
  if (withShare > 0 && withShare < given.length) {
    throw new BadAnswer(
      "Give every place a share, or none to split them evenly.",
    );
  }
  const shares = new Map<CountryId, number>();
  const notes: string[] = [];
  for (const { name, share } of given) {
    const parts = placesFor(name);
    const weight = share ?? 1;
    if (weight > 100) {
      throw new BadAnswer(`${name}: a share is from 0 to 100.`);
    }
    const users = parts.reduce((sum, id) => sum + COUNTRIES[id].users, 0);
    for (const id of parts) {
      if (shares.has(id)) throw new BadAnswer(`${id} is named twice.`);
      shares.set(id, tenth((weight * COUNTRIES[id].users) / users));
    }
    if (parts.length > 1) {
      notes.push(
        `${name.trim()} is ${parts.length} places in a stack file. Split by population: ${parts.map((id) => `${id} ${shares.get(id)}`).join(", ")}.`,
      );
    }
  }
  return {
    split: "own",
    shares: [...shares].map(([country, share]) => ({ country, share })),
    notes,
  };
}

/** Regions as listed, main one first. */
export function readRegions(text: string): RegionId[] {
  const names = text
    .split(/[\s,]+/)
    .map((each) => each.trim().toLowerCase())
    .filter((each) => each !== "");
  if (names.length < 1 || names.length > 4) {
    throw new BadAnswer("Give 1 to 4 regions, such as us-east-1, us-west-2.");
  }
  const regions = names.map((name) => {
    const found = REGION_IDS.find((id) => id === name);
    if (!found) {
      throw new BadAnswer(
        `${name} is not an AWS region the simulator has. It has ${REGION_IDS.join(", ")}.`,
      );
    }
    return found;
  });
  if (new Set(regions).size < regions.length) {
    throw new BadAnswer("A region is listed twice.");
  }
  return regions;
}

const whole = (text: string, min: number, max: number, what: string) => {
  const value = /^\d+$/.test(text.trim()) ? Number(text) : Number.NaN;
  if (!(value >= min && value <= max)) {
    throw new BadAnswer(`${what} is a whole number from ${min} to ${max}.`);
  }
  return value;
};

/** The entry points a number of regions can use, the usual one first. */
export const entriesFor = (count: number): Setup["entry"][] =>
  count === 1
    ? ["alias", "accelerator"]
    : count === 2
      ? ["failover", "latency", "accelerator"]
      : ["latency", "accelerator"];

const choice = <T extends string | number>(
  text: string,
  allowed: readonly T[],
  what: string,
): T => {
  const found = allowed.find(
    (each) => String(each).toLowerCase() === text.trim().toLowerCase(),
  );
  if (found === undefined) {
    throw new BadAnswer(`${what} is one of ${allowed.join(", ")}.`);
  }
  return found;
};

const FAILURE_IDS = FAILURES.map(({ id }) => id);

/** What init needs: each answer as text, from an option or the terminal. */
export interface Answers {
  regions?: string;
  zones?: string;
  traffic?: string;
  customers?: string;
  balancer?: string;
  entry?: string;
  recovery?: string;
  availability?: string;
  failures?: string;
}

/** A question, its default, and how to read an answer to it. */
export interface Question {
  key: keyof Answers;
  ask: (sofar: Partial<Built>) => string;
  fallback: (sofar: Partial<Built>) => string;
}

interface Built {
  regions: RegionId[];
  zones: number;
  traffic: number;
  customers: ReturnType<typeof readCustomers>;
  balancer: Setup["balancer"];
  entry: Setup["entry"];
  recovery: number;
  availability: number;
  failures: string[];
}

/** The questions, in order. Later defaults depend on earlier answers. */
export const QUESTIONS: Question[] = [
  {
    key: "regions",
    ask: () => "Regions, the main one first",
    fallback: () => "us-east-1",
  },
  {
    key: "zones",
    ask: () => "Zones in each region",
    fallback: (sofar) =>
      String(Math.min(2, zonesIn(...(sofar.regions ?? ["us-east-1"])))),
  },
  {
    key: "traffic",
    ask: () => "Requests a second on a normal day",
    fallback: () => String(DEFAULT_LOAD.traffic),
  },
  {
    key: "customers",
    ask: () => "Customers: worldwide, or places with shares",
    fallback: () => "worldwide",
  },
  {
    key: "balancer",
    ask: () => "Load balancer: ALB or NLB",
    fallback: () => "ALB",
  },
  {
    key: "entry",
    ask: (sofar) => {
      const options = entriesFor(sofar.regions?.length ?? 1);
      return `Entry point: ${options.slice(0, -1).join(", ")} or ${options.at(-1)}`;
    },
    fallback: (sofar) => entriesFor(sofar.regions?.length ?? 1)[0] ?? "alias",
  },
  {
    key: "recovery",
    ask: () => "Recover within, in seconds",
    fallback: () => "60",
  },
  {
    key: "availability",
    ask: () => "Availability: 0.99, 0.999, 0.9995 or 0.9999",
    fallback: () => "0.999",
  },
];

/** Reads one answer into what has been built so far, or says why it can't. */
export function take(
  key: keyof Answers,
  text: string,
  sofar: Partial<Built>,
): Partial<Built> {
  const regions = sofar.regions ?? ["us-east-1"];
  switch (key) {
    case "regions":
      return { ...sofar, regions: readRegions(text) };
    case "zones":
      return { ...sofar, zones: whole(text, 1, zonesIn(...regions), "Zones") };
    case "traffic":
      return {
        ...sofar,
        traffic: whole(
          text.replace(/,/g, ""),
          1,
          1_000_000,
          "Requests a second",
        ),
      };
    case "customers":
      return { ...sofar, customers: readCustomers(text) };
    case "balancer":
      return {
        ...sofar,
        balancer: choice(
          text.toUpperCase(),
          ["ALB", "NLB"] as const,
          "The load balancer",
        ),
      };
    case "entry":
      return {
        ...sofar,
        entry: choice(
          text,
          entriesFor(regions.length),
          `With ${regions.length} ${regions.length === 1 ? "region" : "regions"}, the entry point`,
        ),
      };
    case "recovery":
      return { ...sofar, recovery: whole(text, 1, 270, "Recover within") };
    case "availability":
      return {
        ...sofar,
        availability: Number(
          choice(text, ["0.99", "0.999", "0.9995", "0.9999"], "Availability"),
        ),
      };
    case "failures": {
      const named = text
        .split(",")
        .map((each) => each.trim())
        .filter((each) => each !== "");
      for (const id of named) {
        if (!FAILURE_IDS.includes(id)) {
          throw new BadAnswer(
            `${id} is not a failure. Failures are ${FAILURE_IDS.join(", ")}.`,
          );
        }
      }
      if (named.length === 0) throw new BadAnswer("Name at least one failure.");
      return {
        ...sofar,
        failures: FAILURE_IDS.filter((id) => named.includes(id)),
      };
    }
  }
}

/** Values init sets that describe the service, which nobody gave if not asked. */
const MEASURED: { path: string; about: string }[] = [
  { path: "load.traffic", about: "requests a second on a normal day" },
  {
    path: "load.peak",
    about: "the busiest hour's traffic against a normal hour's",
  },
  { path: "stack.capacity", about: "requests a second one target handles" },
];

export const aboutAssumed = (path: string): string =>
  MEASURED.find((each) => each.path === path)?.about ?? "";

/** How busy targets are at peak in the stack init writes: room to spare. */
export const BUSY_AT_PEAK = 0.7;

/**
 * Targets per zone for the traffic: each region serves the customers nearest
 * it, or with one region or Route 53 failover the main one serves them all,
 * at peak, with its targets at most 70% busy.
 */
export function sized(
  setup: Setup,
  load: Load,
): { perZone: number; busy: number } {
  const ids = setup.regions.map(({ id }) => id);
  const nearest = setup.entry === "latency" || setup.entry === "accelerator";
  const served = new Map<RegionId, number>();
  for (const { at, rate } of customerGroups(load)) {
    const to = nearest
      ? [...ids].sort((a, b) => roundTripMs(at, a) - roundTripMs(at, b))[0]
      : ids[0];
    if (to) served.set(to, (served.get(to) ?? 0) + rate * load.peak);
  }
  let wanted = 1;
  for (const { id, zones } of setup.regions) {
    const needed = (served.get(id) ?? 0) / (setup.capacity * BUSY_AT_PEAK);
    wanted = Math.max(wanted, Math.ceil(needed / zones));
  }
  // A stack has at most MOST_TARGETS targets, however many it needs.
  const zones = setup.regions.reduce((sum, { zones }) => sum + zones, 0);
  const perZone = Math.min(
    wanted,
    RANGES.targetsPerZone.max,
    Math.floor(MOST_TARGETS / zones),
  );
  let busy = 0;
  for (const { id, zones: inRegion } of setup.regions) {
    busy = Math.max(
      busy,
      (served.get(id) ?? 0) / (setup.capacity * perZone * inRegion),
    );
  }
  return { perZone, busy };
}

/** The stack file, and the values in it nobody gave. */
export function build(
  sofar: Partial<Built>,
  given: ReadonlySet<keyof Answers>,
): StackFile {
  const regions = sofar.regions ?? ["us-east-1"];
  const zones = sofar.zones ?? Math.min(2, zonesIn(...regions));
  const setup = change(DEFAULT_SETUP, {
    regions: regions.map((id) => ({ id, zones })),
    balancer: sofar.balancer ?? "ALB",
    entry: sofar.entry ?? entriesFor(regions.length)[0] ?? "alias",
  });
  const customers = sofar.customers ?? readCustomers("worldwide");
  const load: Load = {
    ...DEFAULT_LOAD,
    traffic: sofar.traffic ?? DEFAULT_LOAD.traffic,
    split: customers.split,
    shares: customers.shares,
  };
  const targetsPerZone = sized(setup, load).perZone;
  const assumed = MEASURED.map(({ path }) => path).filter(
    (path) => path !== "load.traffic" || !given.has("traffic"),
  );
  const file = {
    apiVersion: "loadbeam/v1",
    engine: 1,
    stack: change(setup, {
      targetsPerZone,
      maxPerZone: Math.min(
        RANGES.maxPerZone.max,
        Math.max(setup.maxPerZone, targetsPerZone * 2),
      ),
    }),
    load,
    goal: {
      recovery: sofar.recovery ?? 60,
      availability: sofar.availability ?? 0.999,
    },
    failures: sofar.failures ?? ["target", "zone", "surge"],
    counts: ONE,
    assumed,
  };
  try {
    return readStackFile(JSON.parse(JSON.stringify(file)));
  } catch (error) {
    if (error instanceof BadLink) {
      throw new BadAnswer(
        error.message.replace(/^This link is not valid: /, ""),
      );
    }
    throw error;
  }
}
