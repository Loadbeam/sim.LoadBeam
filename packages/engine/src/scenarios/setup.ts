import type { Usage } from "../cost/bill.ts";
import type {
  LoadBalancer,
  MinimumHealthy,
  Scenario,
  Stack,
} from "../engine/types.ts";
import { LIMITS } from "../engine/validate.ts";
import { ALB_DEFAULTS } from "../vendors/aws-alb.ts";
import { AUTO_SCALING_DEFAULTS } from "../vendors/aws-autoscaling.ts";
import { GLOBAL_ACCELERATOR_DEFAULTS } from "../vendors/aws-global-accelerator.ts";
import { VCPUS } from "../vendors/aws-instances.ts";
import { NLB_DEFAULTS } from "../vendors/aws-nlb.ts";
import { AWS_PRICES } from "../vendors/aws-prices.ts";
import type { Point } from "../vendors/aws-regions.ts";
import { ROUTE53_DEFAULTS } from "../vendors/aws-route53.ts";
import { COUNTRIES, type CountryId, worldwideShares } from "./countries.ts";
import type { Change } from "./fixes.ts";
import {
  distance,
  REGION_IDS,
  type RegionId,
  roundTripMs,
  ZONE_LETTERS,
  zonesIn,
} from "./places.ts";

/** One region of a stack and how many of its zones it uses. */
export interface RegionSetup {
  id: RegionId;
  zones: number;
}

/** What people fill in for one stack. */
export interface Setup {
  /** The first is the main region: the one the failures hit first. */
  regions: readonly RegionSetup[];
  targetsPerZone: number;
  /** Requests a second one target can serve. */
  capacity: number;
  instanceType: string;
  /** An Auto Scaling group per region, with targets per zone as its minimum. */
  scaling: boolean;
  maxPerZone: number;
  /** Average CPU to keep, in percent. */
  cpuTarget: number;
  /** Seconds from launch until a new target answers. */
  boot: number;
  healthCheckType: "EC2" | "ELB";
  certificate: Stack["certificate"];
  /** "alias" is a plain Route 53 alias, which needs a single region. */
  entry: "alias" | "failover" | "latency" | "accelerator";
  balancer: LoadBalancer["type"];
  algorithm: LoadBalancer["algorithm"];
  crossZone: boolean;
  interval: number;
  timeout: number;
  unhealthy: number;
  routingPercent: number | "off";
  dnsPercent: number | "off";
  recordInterval: 10 | 30;
  recordFailures: number;
  ttl: number;
}

/** Part of the traffic, in percent. */
export interface Share {
  country: CountryId;
  share: number;
}

/** What both stacks have to serve. */
export interface Load {
  /** Requests a second on a normal day, from everywhere. */
  readonly traffic: number;
  /** Shares by internet users per country, or the visitor's own. */
  readonly split: "worldwide" | "own";
  /**
   * The visitor's own split. Kept while Worldwide is chosen, until Edit
   * shares replaces it with Worldwide's.
   */
  readonly shares: readonly Share[];
  /** How many times the normal rate failures are tested at. */
  readonly peak: number;
  readonly responseKb: number;
}

export const DEFAULT_SETUP: Setup = {
  regions: [{ id: "us-east-1", zones: 2 }],
  targetsPerZone: 4,
  capacity: 220,
  instanceType: "m7g.large",
  scaling: false,
  maxPerZone: 8,
  cpuTarget: AUTO_SCALING_DEFAULTS.TargetValue,
  boot: AUTO_SCALING_DEFAULTS.boot,
  healthCheckType: AUTO_SCALING_DEFAULTS.HealthCheckType,
  certificate: "imported",
  entry: "alias",
  balancer: "ALB",
  algorithm: "round_robin",
  crossZone: ALB_DEFAULTS.crossZone,
  interval: ALB_DEFAULTS.healthCheck.HealthCheckIntervalSeconds,
  timeout: ALB_DEFAULTS.healthCheck.HealthCheckTimeoutSeconds,
  unhealthy: ALB_DEFAULTS.healthCheck.UnhealthyThresholdCount,
  routingPercent: "off",
  dnsPercent: "off",
  recordInterval: 30,
  recordFailures: ROUTE53_DEFAULTS.FailureThreshold,
  ttl: ROUTE53_DEFAULTS.TTL,
};

/** Real targets one stack may have, counting what auto scaling may add. */
export const MOST_TARGETS = 10_000;

/** What the form accepts. The step suits a slider. */
export const RANGES = {
  // The most zones any region has. A stack can use as many as its regions have.
  zones: { min: 1, max: 6, step: 1 },
  targetsPerZone: { min: 1, max: MOST_TARGETS / 2, step: 1 },
  // Room for the default on the largest instance type, which has 384 vCPUs.
  capacity: { min: 10, max: 100_000, step: 10 },
  maxPerZone: { min: 1, max: MOST_TARGETS / 2, step: 1 },
  cpuTarget: { min: 10, max: 90, step: 5 },
  boot: { min: 10, max: 600, step: 10 },
  interval: { min: 5, max: 60, step: 5 },
  timeout: { min: 2, max: 30, step: 1 },
  unhealthy: { min: 2, max: 10, step: 1 },
  recordFailures: { min: 1, max: 10, step: 1 },
  ttl: { min: 10, max: 300, step: 10 },
} as const;

const isMultiRegion = (entry: Setup["entry"]) =>
  entry === "failover" || entry === "latency";

const regionsOf = ({ regions }: Setup): RegionId[] =>
  regions.map(({ id }) => id);

/** The zones a stack runs in, across all its regions. */
export const zoneCount = ({ regions }: Setup): number =>
  regions.reduce((sum, { zones }) => sum + zones, 0);

/** Instance types AWS prices in every region of the stack. */
export function offeredTypes(setup: Setup): string[] {
  const [main, ...rest] = regionsOf(setup).map(
    (id) => AWS_PRICES.regions[id]?.instances ?? {},
  );
  return Object.keys(main ?? {}).filter((type) =>
    rest.every((prices) => type in prices),
  );
}

/**
 * The closest type a region offers: the same vCPUs, then the same kind (M, C
 * or R), then the same processor, so the requests per target stay the same.
 */
function closestType(type: string, offered: string[]): string | undefined {
  const kind = type[0];
  const processor = type.split(".")[0]?.at(-1);
  const score = (other: string) =>
    (VCPUS[other] === VCPUS[type] ? 4 : 0) +
    (other[0] === kind ? 2 : 0) +
    (other.split(".")[0]?.at(-1) === processor ? 1 : 0);
  return [...offered].sort((a, b) => score(b) - score(a))[0];
}

/** Keeps settings that depend on each other consistent after a change. */
function settle(setup: Setup): Setup {
  let next = { ...setup };
  // Each region once, at most four, each using only the zones AWS has there.
  const kept = next.regions
    .filter(
      ({ id }, i) => next.regions.findIndex((other) => other.id === id) === i,
    )
    .slice(0, LIMITS.regions)
    .map(({ id, zones }) => ({
      id,
      zones: Math.max(1, Math.min(zones, zonesIn(id))),
    }));
  next.regions = kept.length > 0 ? kept : DEFAULT_SETUP.regions;
  const offered = offeredTypes(next);
  if (!offered.includes(next.instanceType)) {
    const closest = closestType(next.instanceType, offered);
    if (closest) {
      next = {
        ...next,
        instanceType: closest,
        capacity: resized(next, closest),
      };
    }
  }
  const count = next.regions.length;
  if (count > 1 && next.entry === "alias") {
    next.entry = count === 2 ? "failover" : "latency";
  }
  if (count === 1 && isMultiRegion(next.entry)) next.entry = "alias";
  // Failover has one primary and one secondary record.
  if (count > 2 && next.entry === "failover") next.entry = "latency";
  // An NLB has one algorithm, and an ALB cannot use it.
  if ((next.balancer === "NLB") !== (next.algorithm === "flow_hash")) {
    next.algorithm = (
      next.balancer === "NLB" ? NLB_DEFAULTS : ALB_DEFAULTS
    ).algorithm;
  }
  if (next.timeout >= next.interval) next.timeout = next.interval - 1;
  // Behind Global Accelerator, AWS says to set no DNS failover threshold.
  if (next.entry === "accelerator") next.dnsPercent = "off";
  if (
    next.routingPercent !== "off" &&
    next.dnsPercent !== "off" &&
    next.dnsPercent < next.routingPercent
  ) {
    next.dnsPercent = next.routingPercent;
  }
  const most = Math.floor(MOST_TARGETS / zoneCount(next));
  next.targetsPerZone = Math.min(next.targetsPerZone, most);
  next.maxPerZone = Math.min(
    most,
    Math.max(next.maxPerZone, next.targetsPerZone),
  );
  return next;
}

/** What a target serves as another instance type, if the CPU is the limit. */
function resized({ capacity, instanceType }: Setup, to: string): number {
  const before = VCPUS[instanceType] ?? 1;
  const after = VCPUS[to] ?? before;
  const { min, max } = RANGES.capacity;
  return Math.max(min, Math.min(max, Math.round((capacity * after) / before)));
}

/** A target's requests a second as another instance type, from the default. */
export const capacityOn = (instanceType: string): number =>
  resized(DEFAULT_SETUP, instanceType);

/**
 * Why a stack can't be as given, naming the setting, its value, the limit and
 * the reason; or null when nothing would change. `name` is where it sits, such
 * as "stack". The form never makes such a stack, so this explains a file or
 * link that has one.
 */
export function inconsistency(given: Setup, name: string): string | null {
  const fixed = settle(given);
  const path = (key: keyof Setup) => `${name}.${key}`;
  const count = given.regions.length;
  const zones = zoneCount(given);
  const regionWord = count === 1 ? "1 region" : `${count} regions`;
  if (fixed.instanceType !== given.instanceType) {
    const missing = regionsOf(given).filter(
      (id) =>
        !(given.instanceType in (AWS_PRICES.regions[id]?.instances ?? {})),
    );
    return `${path("instanceType")} is ${given.instanceType}, but ${missing.join(" and ")} ${missing.length === 1 ? "doesn't" : "don't"} offer it. The closest type every region offers is ${fixed.instanceType}.`;
  }
  if (fixed.entry !== given.entry) {
    const allowed =
      count === 1
        ? "alias or accelerator"
        : count === 2
          ? "failover, latency or accelerator"
          : "latency or accelerator";
    return `${path("entry")} is ${given.entry}, but with ${regionWord} it can be ${allowed}.`;
  }
  if (fixed.algorithm !== given.algorithm) {
    return given.balancer === "NLB"
      ? `${path("algorithm")} is ${given.algorithm}, but an NLB uses flow_hash.`
      : `${path("algorithm")} is ${given.algorithm}, but an ALB uses round_robin or least_outstanding_requests.`;
  }
  if (fixed.timeout !== given.timeout) {
    return `${path("timeout")} is ${given.timeout}, but it must be less than ${path("interval")}, which is ${given.interval}, so a check ends before the next one starts.`;
  }
  if (fixed.dnsPercent !== given.dnsPercent) {
    return given.entry === "accelerator"
      ? `${path("dnsPercent")} is ${given.dnsPercent}, but behind Global Accelerator it must be off.`
      : `${path("dnsPercent")} is ${given.dnsPercent}, but it can't be below ${path("routingPercent")}, which is ${given.routingPercent}, as AWS requires when both are set.`;
  }
  const most = Math.floor(MOST_TARGETS / zones);
  const across = `a stack has at most ${MOST_TARGETS.toLocaleString("en")} targets, so with ${zones} ${zones === 1 ? "zone" : "zones"} it can be at most ${most}`;
  if (given.targetsPerZone > most) {
    return `${path("targetsPerZone")} is ${given.targetsPerZone}, but ${across}.`;
  }
  if (given.maxPerZone > most) {
    return `${path("maxPerZone")} is ${given.maxPerZone}, but ${across}.`;
  }
  if (given.maxPerZone < given.targetsPerZone) {
    return `${path("maxPerZone")} is ${given.maxPerZone}, but it can't be below ${path("targetsPerZone")}, which is ${given.targetsPerZone}, because auto scaling starts from the targets each zone has.`;
  }
  // Anything else the form would change: say what it would be.
  const before = new Map(Object.entries(given));
  for (const [key, value] of Object.entries(fixed)) {
    if (JSON.stringify(before.get(key)) !== JSON.stringify(value)) {
      return `${name}.${key} is ${JSON.stringify(before.get(key))}, but with the rest of the stack it would be ${JSON.stringify(value)}.`;
    }
  }
  return null;
}

/** Changes settings, and whatever must change with them. */
export function change(setup: Setup, part: Partial<Setup>): Setup {
  const next = { ...setup, ...part };
  if (part.instanceType && part.capacity === undefined) {
    next.capacity = resized(setup, part.instanceType);
  }
  if (part.balancer && part.balancer !== setup.balancer) {
    const usual = part.balancer === "ALB" ? ALB_DEFAULTS : NLB_DEFAULTS;
    next.algorithm = usual.algorithm;
    next.crossZone = usual.crossZone;
    next.timeout = usual.healthCheck.HealthCheckTimeoutSeconds;
  }
  return settle(next);
}

const minimum = (percentage: number | "off"): MinimumHealthy => ({
  count: 1,
  percentage,
});

// The spread of response times we assume: p99 is four times the median.
const MEDIAN_MS = 50;
const P99_TIMES = 4;
/** The mean of a log-normal with that spread, over its median. */
const MEAN_OVER_MEDIAN = 1.1943;
/** Requests that can wait, for each slot. */
const QUEUE_PER_SLOT = 5;

/** Slots and speed that together serve exactly `capacity` requests a second. */
function targetSize(capacity: number): Stack["target"] {
  const usualMean = (MEDIAN_MS * MEAN_OVER_MEDIAN) / 1000;
  const slots = Math.max(1, Math.round(capacity * usualMean));
  const medianMs = ((slots / capacity) * 1000) / MEAN_OVER_MEDIAN;
  return {
    slots,
    queue: slots * QUEUE_PER_SLOT,
    medianMs,
    p99Ms: medianMs * P99_TIMES,
  };
}

/**
 * How a fleet maps onto the targets the engine simulates. Above its limit,
 * each simulated target stands for a group of identical real ones, with their
 * combined capacity, as sampling does for traffic.
 */
export function grouping(setup: Setup): {
  perZone: number;
  maxPerZone: number;
  represents: number;
} {
  const fits = Math.floor(LIMITS.targets / zoneCount(setup));
  const largest = setup.scaling
    ? Math.max(setup.maxPerZone, setup.targetsPerZone)
    : setup.targetsPerZone;
  if (largest <= fits) {
    return {
      perZone: setup.targetsPerZone,
      maxPerZone: setup.maxPerZone,
      represents: 1,
    };
  }
  const size = Math.ceil(largest / fits);
  const perZone = Math.min(fits, Math.ceil(setup.targetsPerZone / size));
  const represents = setup.targetsPerZone / perZone;
  return {
    perZone,
    maxPerZone: Math.min(
      fits,
      Math.max(perZone, Math.floor(setup.maxPerZone / represents)),
    ),
    represents,
  };
}

export function buildStack(setup: Setup): Stack {
  const { perZone, maxPerZone, represents } = grouping(setup);
  const base = setup.balancer === "ALB" ? ALB_DEFAULTS : NLB_DEFAULTS;
  return {
    global:
      setup.entry === "accelerator"
        ? GLOBAL_ACCELERATOR_DEFAULTS
        : setup.entry === "alias"
          ? null
          : {
              ...ROUTE53_DEFAULTS,
              policy: setup.entry,
              TTL: setup.ttl,
              RequestInterval: setup.recordInterval,
              FailureThreshold: setup.recordFailures,
            },
    certificate: setup.certificate,
    loadBalancer: {
      ...base,
      algorithm: setup.algorithm,
      crossZone: setup.crossZone,
      healthCheck: {
        ...base.healthCheck,
        HealthCheckIntervalSeconds: setup.interval,
        HealthCheckTimeoutSeconds: setup.timeout,
        UnhealthyThresholdCount: setup.unhealthy,
      },
      unhealthy_state_routing: minimum(setup.routingPercent),
      // Behind Global Accelerator, AWS says to set no DNS failover threshold.
      dns_failover:
        setup.entry === "accelerator"
          ? base.dns_failover
          : minimum(setup.dnsPercent),
    },
    regions: setup.regions.map(({ id: name, zones }) => ({
      name,
      zones: Array.from({ length: zones }, (_, i) => ({
        name: `${name}${ZONE_LETTERS[i]}`,
        targets: perZone,
      })),
    })),
    target: targetSize(setup.capacity * represents),
    ...(represents > 1 ? { represents } : {}),
    ...(setup.scaling
      ? {
          autoScaling: {
            maxPerZone,
            TargetValue: setup.cpuTarget,
            boot: setup.boot,
            HealthCheckType: setup.healthCheckType,
          },
        }
      : {}),
  };
}

/**
 * Failures are tested at peak, starting a minute in. Ten minutes after that is
 * long enough for auto scaling to add a target that serves.
 */
export const DURATION = 660;

/** A few groups are easy to follow in the diagram. */
export const MOST_GROUPS = 12;
/**
 * Groups this close are served by the same region in almost any stack, so
 * merging them changes neither who serves them nor the bill. Farther apart,
 * they merge only when the engine could not take them all otherwise.
 */
const NEAR_KM = 1500;
/** The engine's least, so a share can never be too small to simulate. */
const LEAST_RATE = 0.1;

/** Customers simulated together: one country, or several near each other. */
export interface CustomerGroup {
  name: string;
  /** Weighted by traffic, so a group sits where most of it comes from. */
  at: Point;
  edge: string;
  /** Requests a second on a normal day. */
  rate: number;
  countries: CountryId[];
}

const sharesOf = (load: Load): readonly Share[] =>
  load.split === "worldwide" ? worldwideShares() : load.shares;

/**
 * Each country is its own group, until there are more than the diagram can
 * show. Then groups merge, two at a time, with a nearby one that Global
 * Accelerator prices the same, the pair that moves the least traffic the least
 * distance first. A group too small for the engine joins its nearest.
 */
export function customerGroups(load: Load): CustomerGroup[] {
  const known = grouped.get(load);
  if (known) return known;
  const made = groupsOf(load);
  grouped.set(load, made);
  return made;
}

// The diagram asks every frame, and a load never changes once made.
const grouped = new WeakMap<Load, CustomerGroup[]>();

function groupsOf(load: Load): CustomerGroup[] {
  const given = sharesOf(load);
  // Every share at 0 spreads in proportion too: evenly.
  const shares = given.some(({ share }) => share > 0)
    ? given.filter(({ share }) => share > 0)
    : given.map(({ country }) => ({ country, share: 1 }));
  const total = shares.reduce((sum, { share }) => sum + share, 0);
  type Group = Omit<CustomerGroup, "name">;
  const groups: Group[] = shares.map(({ country, share }) => {
    const { at, edge } = COUNTRIES[country];
    return {
      at: at as Point,
      edge,
      rate: total > 0 ? (load.traffic * share) / total : 0,
      countries: [country],
    };
  });
  const pick = (fits: (small: Group, into: Group, km: number) => boolean) => {
    let best: { small: Group; into: Group; cost: number } | null = null;
    for (const small of groups) {
      for (const into of groups) {
        if (into === small || small.rate > into.rate) continue;
        const km = distance(small.at, into.at);
        if (!fits(small, into, km)) continue;
        const cost = small.rate * km;
        if (!best || cost < best.cost) best = { small, into, cost };
      }
    }
    return best;
  };
  const same = (small: Group, into: Group) => small.edge === into.edge;
  for (;;) {
    const tiny = groups.some(({ rate }) => rate < LEAST_RATE);
    const best = tiny
      ? (pick((small, into) => small.rate < LEAST_RATE && same(small, into)) ??
        pick((small) => small.rate < LEAST_RATE))
      : groups.length > MOST_GROUPS
        ? (pick((small, into, km) => same(small, into) && km <= NEAR_KM) ??
          (groups.length > LIMITS.clients
            ? pick((small, into) => same(small, into))
            : null))
        : null;
    if (!best) break;
    const { small, into } = best;
    const rate = into.rate + small.rate;
    into.at = [
      (into.at[0] * into.rate + small.at[0] * small.rate) / rate,
      (into.at[1] * into.rate + small.at[1] * small.rate) / rate,
    ];
    into.rate = rate;
    into.countries = [...into.countries, ...small.countries];
    groups.splice(groups.indexOf(small), 1);
  }
  const shareOf = new Map(shares.map(({ country, share }) => [country, share]));
  return groups
    .map((group) => {
      const [first, ...rest] = [...group.countries].sort(
        (a, b) => (shareOf.get(b) ?? 0) - (shareOf.get(a) ?? 0),
      );
      const name = first ? COUNTRIES[first].name : "";
      return {
        ...group,
        name: rest.length === 0 ? name : `${name} and ${rest.length} more`,
      };
    })
    .sort((a, b) => b.rate - a.rate);
}

const clients = (load: Load, times: number) =>
  customerGroups(load).map(({ name, at, edge, rate }) => ({
    name,
    requestsPerSecond: rate * times,
    roundTripMs: Object.fromEntries(
      REGION_IDS.map((region) => [region, roundTripMs(at, region)]),
    ),
    edge,
  }));

/** Without failures, which depend on the stack. */
export function buildScenario(load: Load): Scenario {
  return {
    seed: 1,
    duration: DURATION,
    clients: clients(load, load.peak),
    ignoresTtl: 0,
    failures: [],
  };
}

export function buildUsage(load: Load): Usage {
  return {
    clients: clients(load, 1),
    responseKb: load.responseKb,
    requestsPerConnection: 100,
    connectionSeconds: 60,
    resolvers: 1000,
    hours: 730,
  };
}

/** The same change as a suggested fix makes to the stack. */
export function changeFor(
  setup: Setup,
  { setting, to, region }: Change,
): Partial<Setup> {
  switch (setting) {
    case "certificate":
      return { certificate: "acm" };
    case "UnhealthyThresholdCount":
      return { unhealthy: Number(to) };
    case "unhealthy_state_routing.minimum_healthy_targets.percentage":
      return { routingPercent: "off" };
    case "HealthCheckIntervalSeconds":
      return { interval: Number(to) };
    case "algorithm":
      return { algorithm: "least_outstanding_requests" };
    case "crossZone":
      return { crossZone: to === "on" };
    case "RequestInterval":
      return { recordInterval: 10 };
    case "FailureThreshold":
      return { recordFailures: Number(to) };
    case "TTL":
      return { ttl: Number(to) };
    case "global":
      return { entry: "accelerator" };
    case "targetsPerZone":
      return { targetsPerZone: setup.targetsPerZone + Number(to) };
    case "zones":
      return {
        regions: setup.regions.map((one) =>
          region === null || one.id === region
            ? { ...one, zones: one.zones + 1 }
            : one,
        ),
      };
    case "regions": {
      const [main] = setup.regions;
      const zones = Math.min(main?.zones ?? 1, zonesIn(region as RegionId));
      return {
        regions: [...setup.regions, { id: region as RegionId, zones }],
        entry: "accelerator",
      };
    }
    default:
      throw new Error(`No setting for the change "${setting}".`);
  }
}
