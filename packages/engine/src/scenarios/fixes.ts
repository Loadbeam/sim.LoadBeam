import { bill, MissingPrice, type Usage } from "../cost/bill.ts";
import type { Prices } from "../cost/prices.ts";
import { assess, type Goal } from "../engine/goal.ts";
import { simulate } from "../engine/simulate.ts";
import type {
  Failure,
  GlobalAccelerator,
  LoadBalancer,
  Region,
  Route53,
  Scenario,
  Stack,
} from "../engine/types.ts";
import { InvalidScenario, LIMITS } from "../engine/validate.ts";
import { ALB_DEFAULTS } from "../vendors/aws-alb.ts";
import { GLOBAL_ACCELERATOR_DEFAULTS } from "../vendors/aws-global-accelerator.ts";
import { NLB_DEFAULTS } from "../vendors/aws-nlb.ts";
import { AWS_REGIONS } from "../vendors/aws-regions.ts";
import { ZONE_LETTERS } from "./places.ts";

/** One change to a stack. */
export interface Change {
  setting: string;
  /** The region it applies to, or null for the whole stack. */
  region: string | null;
  from: string | number;
  to: string | number;
  stack: Stack;
}

export interface Fix extends Change {
  /** Dollars a month, negative when it saves money. */
  costChange: number;
}

/** A fix that works only by lucky timing fails with another seed. */
const SEEDS_TRIED = 3;

/**
 * Every single change worth trying, the mildest of each kind first. A second
 * region goes to `spareRegion`, and is only offered when there is one.
 */
export function changes(
  stack: Stack,
  spareRegion: string | null,
  uniform = false,
): Change[] {
  const { loadBalancer, global, regions } = stack;
  const { healthCheck } = loadBalancer;
  const found: Change[] = [];
  const balancer = (
    setting: string,
    from: Change["from"],
    to: Change["to"],
    part: Partial<LoadBalancer>,
  ) =>
    found.push({
      setting,
      region: null,
      from,
      to,
      stack: { ...stack, loadBalancer: { ...loadBalancer, ...part } },
    });

  if (stack.certificate === "imported") {
    found.push({
      setting: "certificate",
      region: null,
      from: "imported",
      to: "acm",
      stack: { ...stack, certificate: "acm" },
    });
  }
  const { UnhealthyThresholdCount } = healthCheck;
  if (UnhealthyThresholdCount > 2) {
    balancer("UnhealthyThresholdCount", UnhealthyThresholdCount, 2, {
      healthCheck: { ...healthCheck, UnhealthyThresholdCount: 2 },
    });
  }
  // Routing failover sends traffic to dead targets. Sometimes that is worse.
  const { unhealthy_state_routing } = loadBalancer;
  const { percentage } = unhealthy_state_routing;
  if (percentage !== "off") {
    const setting =
      "unhealthy_state_routing.minimum_healthy_targets.percentage";
    balancer(setting, percentage, "off", {
      unhealthy_state_routing: {
        ...unhealthy_state_routing,
        percentage: "off",
      },
    });
  }
  const interval = healthCheck.HealthCheckIntervalSeconds;
  for (const to of [15, 10, 5]) {
    if (to >= interval || to <= healthCheck.HealthCheckTimeoutSeconds) continue;
    balancer("HealthCheckIntervalSeconds", interval, to, {
      healthCheck: { ...healthCheck, HealthCheckIntervalSeconds: to },
    });
  }
  if (loadBalancer.algorithm === "round_robin") {
    const algorithm = "least_outstanding_requests";
    balancer("algorithm", loadBalancer.algorithm, algorithm, { algorithm });
  }
  // Turning cross-zone off is safe only when every zone has its own targets.
  const everyZone = regions.every(({ zones }) =>
    zones.every((zone) => zone.targets > 0),
  );
  if (!loadBalancer.crossZone || everyZone) {
    const { crossZone } = loadBalancer;
    const name = (on: boolean) => (on ? "on" : "off");
    balancer("crossZone", name(crossZone), name(!crossZone), {
      crossZone: !crossZone,
    });
  }

  // Behind Global Accelerator, AWS says to set no DNS failover threshold.
  const behind = (router: Stack["global"]): Stack["loadBalancer"] =>
    router?.type === "GlobalAccelerator"
      ? {
          ...loadBalancer,
          dns_failover: (loadBalancer.type === "ALB"
            ? ALB_DEFAULTS
            : NLB_DEFAULTS
          ).dns_failover,
        }
      : loadBalancer;
  const replaceGlobal = (
    setting: string,
    from: Change["from"],
    to: Change["to"],
    next: Route53 | GlobalAccelerator,
  ) =>
    found.push({
      setting,
      region: null,
      from,
      to,
      stack: { ...stack, global: next, loadBalancer: behind(next) },
    });
  if (global?.type === "Route53") {
    if (global.RequestInterval === 30) {
      replaceGlobal("RequestInterval", 30, 10, {
        ...global,
        RequestInterval: 10,
      });
    }
    // Never 1: a single failed check would move a whole region.
    if (global.FailureThreshold > 2) {
      replaceGlobal("FailureThreshold", global.FailureThreshold, 2, {
        ...global,
        FailureThreshold: 2,
      });
    }
    for (const to of [30, 10]) {
      if (to >= global.TTL) continue;
      replaceGlobal("TTL", global.TTL, to, { ...global, TTL: to });
    }
    replaceGlobal(
      "global",
      "Route53",
      "GlobalAccelerator",
      GLOBAL_ACCELERATOR_DEFAULTS,
    );
  }

  const count = (on: readonly Region[]) =>
    on
      .flatMap((region) => region.zones)
      .reduce((sum, zone) => sum + zone.targets, 0);
  const resize = (
    change: Omit<Change, "stack">,
    next: readonly Region[],
    router = global,
  ) => {
    // A grouped fleet changes size in groups, which the form cannot express.
    if ((stack.represents ?? 1) > 1) return;
    if (count(next) > LIMITS.targets) return;
    found.push({
      ...change,
      stack: {
        ...stack,
        regions: next,
        global: router,
        loadBalancer: behind(router),
      },
    });
  };
  const room = LIMITS.targets - count(regions);
  // Growing one region is cheaper, and enough when only that one is short.
  const scopes = [
    regions,
    ...(regions.length > 1 && !uniform ? regions.map((r) => [r]) : []),
  ];
  for (const scope of scopes) {
    const region = scope.length === 1 ? (scope[0]?.name ?? null) : null;
    const inScope = (one: Region) => scope.includes(one);
    const zoneCount = scope.flatMap(({ zones }) => zones).length;
    const most = Math.floor(room / zoneCount);
    for (const more of new Set([1, 2, 4, 8, most])) {
      if (more < 1 || more > most) continue;
      resize(
        { setting: "targetsPerZone", region, from: "now", to: `+${more}` },
        regions.map((one) =>
          inScope(one)
            ? {
                ...one,
                zones: one.zones.map((zone) => ({
                  ...zone,
                  targets: zone.targets + more,
                })),
              }
            : one,
        ),
      );
    }
    const full = ({ name, zones }: Region) =>
      zones.length >=
      (AWS_REGIONS[name as keyof typeof AWS_REGIONS]?.zones ?? LIMITS.zones);
    if (scope.some(full)) continue;
    resize(
      { setting: "zones", region, from: "now", to: "+1" },
      regions.map((one) => {
        if (!inScope(one)) return one;
        const name = `${one.name}${ZONE_LETTERS[one.zones.length]}`;
        const targets = Math.max(...one.zones.map((zone) => zone.targets));
        return { ...one, zones: [...one.zones, { name, targets }] };
      }),
    );
  }
  const [main] = regions;
  if (regions.length === 1 && main && spareRegion !== null) {
    // As in the form, the new region copies the main one, up to its zones.
    const spareZones =
      AWS_REGIONS[spareRegion as keyof typeof AWS_REGIONS]?.zones ??
      LIMITS.zones;
    const second = {
      name: spareRegion,
      zones: main.zones.slice(0, spareZones).map((zone, i) => ({
        ...zone,
        name: `${spareRegion}${ZONE_LETTERS[i]}`,
      })),
    };
    // Two regions need something in front, so this comes as one change.
    const to = global ? 2 : "2, behind Global Accelerator";
    resize(
      { setting: "regions", region: spareRegion, from: 1, to },
      [main, second],
      global ?? GLOBAL_ACCELERATOR_DEFAULTS,
    );
  }
  return found;
}

export interface Question {
  stack: Stack;
  instanceType: string;
  /** Its failures are replaced by the one being fixed. */
  scenario: Scenario;
  /** Stacks differ in size, so each gets its own version of the failure. */
  build: (stack: Stack) => Failure[];
  goal: Goal;
  usage: Usage;
  prices: Prices;
  spareRegion: string | null;
  /** Whether every region must stay the same size. */
  uniform: boolean;
}

/**
 * The cheapest single change that makes the failure meet the goal, or null when
 * none does. Each candidate is simulated in full, with several seeds, so the
 * answer does not depend on when the checks happened to run.
 */
export function suggestFix(question: Question): Fix | null {
  const { stack, instanceType, scenario, build, goal, usage, prices } =
    question;
  const normalRate = usage.clients.reduce(
    (sum, { requestsPerSecond }) => sum + requestsPerSecond,
    0,
  );
  const cost = (on: Stack) => bill(on, instanceType, usage, prices).total;
  const now = cost(stack);
  const candidates = changes(stack, question.spareRegion, question.uniform)
    .flatMap((change): Fix[] => {
      try {
        return [{ ...change, costChange: cost(change.stack) - now }];
      } catch (error) {
        // Not every region sells every instance type. Skip only this change.
        if (error instanceof MissingPrice) return [];
        throw error;
      }
    })
    .sort((a, b) => a.costChange - b.costChange);
  return (
    candidates.find(({ stack: changed }) =>
      Array.from({ length: SEEDS_TRIED }, (_, i) => scenario.seed + i).every(
        (seed) => {
          const failures = build(changed);
          // Seeds are 32-bit, and the last one is followed by the first.
          const given = { ...scenario, seed: seed % 2 ** 32, failures };
          try {
            const result = simulate(given, changed);
            return assess(result, given, goal, normalRate).met;
          } catch (error) {
            // A change the engine cannot simulate is no fix to offer.
            if (error instanceof InvalidScenario) return false;
            throw error;
          }
        },
      ),
    ) ?? null
  );
}
