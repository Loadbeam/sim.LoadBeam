import type {
  Failure,
  LoadBalancer,
  MinimumHealthy,
  Scenario,
  Stack,
} from "./types.ts";

/** A configuration the engine will not run. The message is shown to users. */
export class InvalidScenario extends Error {
  override name = "InvalidScenario";
}

export const LIMITS = {
  regions: 4,
  zones: 6,
  targets: 60,
  duration: 20 * 60,
  clients: 20,
};

export function range(
  name: string,
  value: number,
  min: number,
  max: number,
  kind: "whole" | "any" = "any",
) {
  const valid =
    kind === "whole" ? Number.isInteger(value) : !Number.isNaN(value);
  if (!valid || value < min || value > max) {
    const number = kind === "whole" ? "a whole number" : "a number";
    throw new InvalidScenario(
      `${name} must be ${number} from ${min} to ${max}, not ${value}.`,
    );
  }
}

function threshold(name: string, { count, percentage }: MinimumHealthy) {
  if (count !== "off")
    range(`${name} count`, count, 1, LIMITS.targets, "whole");
  if (percentage !== "off") {
    range(`${name} percentage`, percentage, 1, 100, "whole");
  }
}

function validateLoadBalancer(loadBalancer: LoadBalancer) {
  const { type, algorithm } = loadBalancer;
  if ((type === "NLB") !== (algorithm === "flow_hash")) {
    throw new InvalidScenario(`An ${type} cannot use ${algorithm}.`);
  }
  // Ranges from the AWS documentation, linked in packages/engine/src/vendors.
  const check = loadBalancer.healthCheck;
  const whole = (name: keyof typeof check, min: number, max: number) =>
    range(name, check[name], min, max, "whole");
  whole("HealthCheckIntervalSeconds", 5, 300);
  whole("HealthCheckTimeoutSeconds", 2, 120);
  whole("UnhealthyThresholdCount", 2, 10);
  whole("HealthyThresholdCount", 2, 10);
  if (check.HealthCheckTimeoutSeconds >= check.HealthCheckIntervalSeconds) {
    throw new InvalidScenario(
      `HealthCheckTimeoutSeconds must be below HealthCheckIntervalSeconds, so that checks do not overlap. They are ${check.HealthCheckTimeoutSeconds} and ${check.HealthCheckIntervalSeconds}.`,
    );
  }
  range("Idle timeout in seconds", loadBalancer.idleTimeout, 1, 4000, "whole");
  range("Connect timeout in seconds", loadBalancer.connectTimeout, 1, 60);
  range("Node failover in seconds", loadBalancer.nodeFailover, 0, 600);
  range("Load balancer DNS TTL", loadBalancer.dnsTtl, 1, 3600, "whole");

  const { dns_failover: dns, unhealthy_state_routing: routing } = loadBalancer;
  threshold("dns_failover", dns);
  threshold("unhealthy_state_routing", routing);
  if (routing.count === "off") {
    throw new InvalidScenario(
      "unhealthy_state_routing.minimum_healthy_targets.count cannot be off. AWS needs a number here.",
    );
  }
  for (const part of ["count", "percentage"] as const) {
    const [first, second] = [dns[part], routing[part]];
    if (first !== "off" && second !== "off" && first < second) {
      throw new InvalidScenario(
        `dns_failover.minimum_healthy_targets.${part} (${first}) must be at least unhealthy_state_routing.minimum_healthy_targets.${part} (${second}).`,
      );
    }
  }
}

function validateGlobal({ global, regions }: Stack) {
  if (global === null) {
    if (regions.length === 1) return;
    throw new InvalidScenario(
      "More than one region needs Route 53 or Global Accelerator in front.",
    );
  }
  if (global.type === "GlobalAccelerator") {
    range("Global Accelerator return delay", global.returnDelay, 0, 600);
    return;
  }
  range("TTL", global.TTL, 1, 86_400, "whole");
  if (global.RequestInterval !== 10 && global.RequestInterval !== 30) {
    throw new InvalidScenario(
      `RequestInterval must be 10 or 30, not ${global.RequestInterval}.`,
    );
  }
  range("FailureThreshold", global.FailureThreshold, 1, 10, "whole");
  range("Route 53 checkers", global.checkers, 1, 100, "whole");
  range("Healthy share of checkers", global.healthyShare, 0, 1);
  range("Route 53 connect timeout", global.connectTimeout, 1, 9);
  range("Route 53 response timeout", global.responseTimeout, 1, 9);
  if (global.policy === "failover" && regions.length > 2) {
    throw new InvalidScenario(
      `Route 53 failover routing has one primary and one secondary region, not ${regions.length}. Use latency routing.`,
    );
  }
}

/** Failures that can happen to a target at the same time as the others. */
const THINGS: Partial<Record<Failure["kind"], string>> = {
  slow: "Slow target",
  drain: "Drained target",
  impairment: "The network of target",
  zonalShift: "The shift away from target",
};

/** The targets a failure is about. */
function affected(
  failure: Failure,
  targetsOf: readonly (readonly number[][])[],
): readonly number[] {
  switch (failure.kind) {
    case "crash":
    case "slow":
    case "drain":
      return failure.targets;
    case "regionLoss":
    case "impairment":
    case "zonalShift":
    case "zoneLoss": {
      range("Lost region", failure.region, 0, targetsOf.length - 1, "whole");
      const zones = targetsOf[failure.region] ?? [];
      if (failure.kind === "regionLoss") return zones.flat();
      range("Lost zone", failure.zone, 0, zones.length - 1, "whole");
      return zones[failure.zone] ?? [];
    }
    case "noCapacity": {
      range("Zone's region", failure.region, 0, targetsOf.length - 1, "whole");
      const zones = targetsOf[failure.region] ?? [];
      range("Zone", failure.zone, 0, zones.length - 1, "whole");
      return [];
    }
    default:
      return [];
  }
}

function validateScaling({ autoScaling, regions }: Stack) {
  if (!autoScaling) return;
  const { maxPerZone, TargetValue, boot, HealthCheckType } = autoScaling;
  const zones = regions.flatMap((region) => region.zones);
  const most = Math.floor(LIMITS.targets / zones.length);
  range("Most targets per zone", maxPerZone, 1, most, "whole");
  for (const zone of zones) {
    if (zone.targets > maxPerZone) {
      throw new InvalidScenario(
        `${zone.name} starts with ${zone.targets} targets, more than the most per zone, ${maxPerZone}.`,
      );
    }
  }
  range("TargetValue", TargetValue, 1, 100);
  range("Boot time in seconds", boot, 0, 1800);
  if (HealthCheckType !== "EC2" && HealthCheckType !== "ELB") {
    throw new InvalidScenario(
      `HealthCheckType must be EC2 or ELB, not ${HealthCheckType}.`,
    );
  }
}

export function validate(scenario: Scenario, stack: Stack): void {
  const { loadBalancer, regions, target } = stack;
  range("Seed", scenario.seed, 0, 0xffffffff, "whole");
  range("Duration in seconds", scenario.duration, 1, LIMITS.duration, "whole");
  range("Share of clients ignoring the TTL", scenario.ignoresTtl, 0, 1);

  range("Number of regions", regions.length, 1, LIMITS.regions, "whole");
  if (new Set(regions.map((region) => region.name)).size < regions.length) {
    throw new InvalidScenario("Each region can be used only once.");
  }
  for (const { name, zones } of regions) {
    range(`Number of zones in ${name}`, zones.length, 1, LIMITS.zones, "whole");
    // Without cross-zone, a node in an empty zone has nowhere to send traffic.
    const fewest = loadBalancer.crossZone ? 0 : 1;
    for (const zone of zones) {
      const label = `Targets in ${zone.name}`;
      range(label, zone.targets, fewest, LIMITS.targets, "whole");
    }
    const inRegion = zones.reduce((sum, zone) => sum + zone.targets, 0);
    range(`Targets in ${name}`, inRegion, 1, LIMITS.targets, "whole");
  }
  const targets = regions
    .flatMap((region) => region.zones)
    .reduce((sum, zone) => sum + zone.targets, 0);
  range("Number of targets", targets, 1, LIMITS.targets, "whole");
  // A simulated target can stand for many, so these go far beyond one server.
  // Sampling keeps the memory they take small.
  range("Slots per target", target.slots, 1, 10_000_000, "whole");
  range("Queue per target", target.queue, 0, 100_000_000, "whole");
  range("Median service time in ms", target.medianMs, 0.1, 60_000);
  range("p99 service time in ms", target.p99Ms, target.medianMs, 600_000);
  validateLoadBalancer(loadBalancer);
  validateGlobal(stack);
  validateScaling(stack);

  range(
    "Number of client groups",
    scenario.clients.length,
    1,
    LIMITS.clients,
    "whole",
  );
  for (const { name, requestsPerSecond, roundTripMs } of scenario.clients) {
    range(`Requests per second from ${name}`, requestsPerSecond, 0.1, 1e6);
    for (const region of regions) {
      const time = roundTripMs[region.name] ?? Number.NaN;
      range(`Round trip from ${name} to ${region.name}`, time, 0, 2000);
    }
  }

  let first = 0;
  const targetsOf = regions.map(({ zones }) =>
    zones.map((zone) => Array.from({ length: zone.targets }, () => first++)),
  );
  // Two failures of the same thing at once would end each other early.
  const busyUntil = new Map<string, number>();
  const occupy = (thing: string, { at, until }: Failure) => {
    if (at <= (busyUntil.get(thing) ?? -1)) {
      throw new InvalidScenario(
        `${thing} fails again at ${at} s, before its last failure is over.`,
      );
    }
    busyUntil.set(thing, until ?? Number.POSITIVE_INFINITY);
  };
  for (const failure of [...scenario.failures].sort((a, b) => a.at - b.at)) {
    const { at, until } = failure;
    range("Failure start", at, 0, scenario.duration);
    if (until !== undefined && !(until > at)) {
      throw new InvalidScenario(
        `A failure must end after it starts, not at ${until} when it starts at ${at}.`,
      );
    }
    if (failure.kind === "surge") {
      range("Surge factor", failure.factor, 1, 100);
    } else if (failure.kind === "certificateExpiry") {
      occupy("The certificate", failure);
    } else if (failure.kind === "noCapacity") {
      occupy(
        `Capacity in zone ${failure.zone} of region ${failure.region}`,
        failure,
      );
    } else if (failure.kind === "slow") {
      range("Slowdown factor", failure.factor, 1, 1000);
    } else if (failure.kind === "impairment") {
      range("Share of lost requests", failure.loss, 0, 1);
      range("Delay in ms", failure.delayMs, 0, 10_000);
    } else if (failure.kind === "zonalShift") {
      occupy(`The zonal shift in region ${failure.region}`, failure);
      const others = (targetsOf[failure.region] ?? []).filter(
        (targets, zone) => zone !== failure.zone && targets.length > 0,
      );
      if (others.length === 0) {
        throw new InvalidScenario("A zonal shift needs another zone.");
      }
    }
    const name = THINGS[failure.kind] ?? "Target";
    for (const index of affected(failure, targetsOf)) {
      range("Failed target", index, 0, targets - 1, "whole");
      occupy(`${name} ${index}`, failure);
    }
  }
}
