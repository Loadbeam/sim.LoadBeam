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
import { ROUTE53_DEFAULTS } from "../vendors/aws-route53.ts";
import type { Change } from "./fixes.ts";
import {
  LOCATIONS,
  type LocationId,
  REGION_IDS,
  type RegionId,
  roundTripMs,
  ZONE_LETTERS,
  zonesIn,
} from "./places.ts";

/** What people fill in for one stack. */
export interface Setup {
  region: RegionId;
  /** Empty for a single region. */
  second: RegionId | "";
  zones: number;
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

export interface Customer {
  location: LocationId;
  /** Requests a second on a normal day. */
  rate: number;
}

/** What both stacks have to serve. */
export interface Load {
  customers: readonly Customer[];
  /** How many times the normal rate failures are tested at. */
  peak: number;
  responseKb: number;
}

export const DEFAULT_SETUP: Setup = {
  region: "us-east-1",
  second: "",
  zones: 2,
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

const regionsOf = ({ region, second }: Setup): RegionId[] =>
  second === "" ? [region] : [region, second];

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
  if (next.second === next.region) next.second = "";
  next.zones = Math.min(next.zones, zonesIn(...regionsOf(next)));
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
  if (next.second !== "" && next.entry === "alias") next.entry = "failover";
  if (next.second === "" && isMultiRegion(next.entry)) next.entry = "alias";
  // An NLB has one algorithm, and an ALB cannot use it.
  if ((next.balancer === "NLB") !== (next.algorithm === "flow_hash")) {
    next.algorithm = (
      next.balancer === "NLB" ? NLB_DEFAULTS : ALB_DEFAULTS
    ).algorithm;
  }
  if (next.timeout >= next.interval) next.timeout = next.interval - 1;
  if (
    next.routingPercent !== "off" &&
    next.dnsPercent !== "off" &&
    next.dnsPercent < next.routingPercent
  ) {
    next.dnsPercent = next.routingPercent;
  }
  const zones = next.zones * (next.second === "" ? 1 : 2);
  const most = Math.floor(MOST_TARGETS / zones);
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
  const zones = setup.zones * (setup.second === "" ? 1 : 2);
  const fits = Math.floor(LIMITS.targets / zones);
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
  const regions = setup.second ? [setup.region, setup.second] : [setup.region];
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
      dns_failover: minimum(setup.dnsPercent),
    },
    regions: regions.map((name) => ({
      name,
      zones: Array.from({ length: setup.zones }, (_, i) => ({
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

const clients = (load: Load, times: number) =>
  load.customers.map(({ location, rate }) => ({
    name: LOCATIONS[location].name,
    requestsPerSecond: rate * times,
    roundTripMs: Object.fromEntries(
      REGION_IDS.map((region) => [region, roundTripMs(location, region)]),
    ),
    edge: LOCATIONS[location].edge,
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
      return { zones: setup.zones + 1 };
    case "regions":
      return { second: region as RegionId, entry: "accelerator" };
    default:
      throw new Error(`No setting for the change "${setting}".`);
  }
}
