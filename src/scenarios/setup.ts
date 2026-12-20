import type { Usage } from "../cost/bill.ts";
import type {
  LoadBalancer,
  MinimumHealthy,
  Scenario,
  Stack,
} from "../engine/types.ts";
import { LIMITS } from "../engine/validate.ts";
import { ALB_DEFAULTS } from "../vendors/aws-alb.ts";
import { GLOBAL_ACCELERATOR_DEFAULTS } from "../vendors/aws-global-accelerator.ts";
import { NLB_DEFAULTS } from "../vendors/aws-nlb.ts";
import { ROUTE53_DEFAULTS } from "../vendors/aws-route53.ts";
import type { Change } from "./fixes.ts";
import {
  LOCATIONS,
  type LocationId,
  REGION_IDS,
  type RegionId,
  roundTripMs,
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

/** What the form accepts. The step suits a slider. */
export const RANGES = {
  zones: { min: 1, max: 3, step: 1 },
  targetsPerZone: { min: 1, max: LIMITS.targets, step: 1 },
  capacity: { min: 10, max: 5000, step: 10 },
  interval: { min: 5, max: 60, step: 5 },
  timeout: { min: 2, max: 30, step: 1 },
  unhealthy: { min: 2, max: 10, step: 1 },
  recordFailures: { min: 1, max: 10, step: 1 },
  ttl: { min: 10, max: 300, step: 10 },
} as const;

const isMultiRegion = (entry: Setup["entry"]) =>
  entry === "failover" || entry === "latency";

/** Keeps settings that depend on each other consistent after a change. */
function settle(setup: Setup): Setup {
  const next = { ...setup };
  if (next.second === next.region) next.second = "";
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
  next.targetsPerZone = Math.min(
    next.targetsPerZone,
    Math.floor(LIMITS.targets / zones),
  );
  return next;
}

/** Changes settings, and whatever must change with them. */
export function change(setup: Setup, part: Partial<Setup>): Setup {
  const next = { ...setup, ...part };
  if (part.balancer && part.balancer !== setup.balancer) {
    const usual = part.balancer === "ALB" ? ALB_DEFAULTS : NLB_DEFAULTS;
    next.algorithm = usual.algorithm;
    next.crossZone = usual.crossZone;
    next.timeout = usual.healthCheck.HealthCheckTimeoutSeconds;
  }
  return settle(next);
}

/**
 * Changes Today. Proposed follows wherever it was the same, so it keeps only
 * the differences its owner chose.
 */
export function changeToday(
  today: Setup,
  proposed: Setup,
  part: Partial<Setup>,
): { today: Setup; proposed: Setup } {
  const next = change(today, part);
  const followed: Partial<Setup> = {};
  const own: Partial<Setup> = {};
  for (const key of Object.keys(next) as (keyof Setup)[]) {
    const same = proposed[key] === today[key];
    if (!same) Object.assign(own, { [key]: proposed[key] });
    else if (next[key] !== today[key]) {
      Object.assign(followed, { [key]: next[key] });
    }
  }
  // Following into its own second region would leave Proposed with only one, so
  // the two trade places.
  if (followed.region && followed.region === proposed.second) {
    own.second = today.region;
  }
  // What follows can bring new defaults along. Its own choices win over those.
  const moved = change(proposed, followed);
  return { today: next, proposed: settle({ ...moved, ...own }) };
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

const LETTERS = "abc";

export function buildStack(setup: Setup): Stack {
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
        name: `${name}${LETTERS[i]}`,
        targets: setup.targetsPerZone,
      })),
    })),
    target: targetSize(setup.capacity),
  };
}

/** Failures are tested at peak, starting a minute in. */
export const DURATION = 360;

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
