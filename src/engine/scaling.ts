import type { RegionState } from "./load-balancer.ts";
import type { Target } from "./target.ts";
import type { AutoScaling, Failure, TimelineEvent } from "./types.ts";

/** CloudWatch publishes the metric once a minute. */
export const PERIOD = 60;
/** Minutes in a row above the target before the policy adds capacity. */
export const BREACHES = 3;
/**
 * How long a launched instance has before ELB health checks count against it.
 * The default the EC2 console sets.
 */
export const GRACE = 300;

export interface Group {
  region: RegionState;
  /** Targets it runs or is starting, by zone. Terminated ones leave. */
  live: number[][];
  /** Targets still booting. */
  booting: Set<number>;
  /** When each launched target started. */
  launchedAt: Map<number, number>;
  /** Launched targets the load balancer has not used yet. */
  warming: Set<number>;
  desired: number;
  /** Minutes in a row with the metric above the target. */
  above: number;
}

interface Deps {
  settings: AutoScaling;
  targets: readonly Target[];
  failures: readonly Failure[];
  events: TimelineEvent[];
  /** Runs `act` at `at`. */
  later: (at: number, act: (now: number) => void) => void;
  /** Puts a target in its region's target group, or takes it out. */
  register: (
    region: RegionState,
    target: number,
    active: boolean,
    now: number,
  ) => void;
}

/**
 * One Auto Scaling group per region, with a target tracking policy on average
 * CPU and the health checks its HealthCheckType names. It never scales in: that
 * takes 15 minutes below the target, longer than a run.
 */
export function startScaling(regions: RegionState[], deps: Deps): Group[] {
  const groups = regions.map((region): Group => {
    const live = region.nodes.map((node) =>
      node.own.filter((index) => !region.drained.has(index)),
    );
    return {
      region,
      live,
      booting: new Set(),
      launchedAt: new Map(),
      warming: new Set(),
      desired: live.flat().length,
      above: 0,
    };
  });
  const tick = (now: number) => {
    for (const group of groups) review(group, now, deps);
    for (const target of deps.targets) target.busy = 0;
    deps.later(now + PERIOD, tick);
  };
  deps.later(PERIOD, tick);
  return groups;
}

/** Whether a failure of one of these kinds holds the zone now. */
function holds(
  kinds: readonly Failure["kind"][],
  failures: readonly Failure[],
  region: number,
  zone: number,
  now: number,
): boolean {
  return failures.some(
    (failure) =>
      kinds.includes(failure.kind) &&
      failure.at <= now &&
      (failure.until === undefined || now < failure.until) &&
      "region" in failure &&
      failure.region === region &&
      (failure.kind === "regionLoss" ||
        ("zone" in failure && failure.zone === zone)),
  );
}
const LOST: Failure["kind"][] = ["regionLoss", "zoneLoss"];
const FULL: Failure["kind"][] = [...LOST, "noCapacity"];
/** Whether EC2 can start an instance in the zone now. */
const canStart = (...args: [readonly Failure[], number, number, number]) =>
  !holds(FULL, ...args);
/** Whether EC2 can see the zone's instances now. */
const canSee = (...args: [readonly Failure[], number, number, number]) =>
  !holds(LOST, ...args);

/** The group's minute: replace what is unhealthy, then scale, then launch. */
function review(group: Group, now: number, deps: Deps): void {
  const { region, live, booting, launchedAt, warming } = group;
  const { settings, targets, failures, events } = deps;
  const about = (zone: number, target: number) => ({
    at: now,
    region: region.id,
    node: (region.nodes[zone] as { id: number }).id,
    target,
  });

  live.forEach((zone, z) => {
    for (const index of [...zone]) {
      if (booting.has(index)) continue;
      const target = targets[index] as Target;
      // EC2 sees an instance that is off. Behind a dead zone it sees nothing.
      const off =
        target.down?.off === true && canSee(failures, region.id, z, now);
      const failing =
        settings.HealthCheckType === "ELB" &&
        now >= (launchedAt.get(index) ?? Number.NEGATIVE_INFINITY) + GRACE &&
        !region.drained.has(index) &&
        region.checkers.every((checker) => !checker.healthy[index]);
      if (!off && !failing) continue;
      zone.splice(zone.indexOf(index), 1);
      region.terminated.add(index);
      events.push({
        ...about(z, index),
        kind: "targetTerminated",
        // It keeps the desired capacity by launching a replacement.
        setting: "DesiredCapacity",
        value: group.desired,
      });
      if (!region.drained.has(index)) deps.register(region, index, false, now);
    }
  });

  // A launched instance warms up until the load balancer first uses it, and
  // sends no metric until then. Nor does one that is off or out of reach. One
  // whose process died still runs, and reports how little it does.
  for (const index of warming) {
    if (region.checkers.some((checker) => checker.healthy[index])) {
      warming.delete(index);
    }
  }
  const reporting = live.flatMap((zone, z) =>
    canSee(failures, region.id, z, now)
      ? zone.filter(
          (index) =>
            !warming.has(index) &&
            (targets[index] as Target).down?.mode !== "hang",
        )
      : [],
  );
  if (reporting.length === 0) {
    group.above = 0;
  } else {
    const cpu =
      reporting.reduce((sum, index) => {
        const target = targets[index] as Target;
        return (
          sum + Math.min(100, (100 * target.busy) / (target.slots * PERIOD))
        );
      }, 0) / reporting.length;
    group.above = cpu > settings.TargetValue ? group.above + 1 : 0;
    if (group.above >= BREACHES) {
      const wanted = Math.ceil((reporting.length * cpu) / settings.TargetValue);
      const most = settings.maxPerZone * live.length;
      group.desired = Math.min(most, Math.max(group.desired, wanted));
    }
  }

  // Missing instances are launched in the zone with fewest, as AWS balances.
  let missing = group.desired - live.flat().length;
  while (missing > 0) {
    const open = live
      .map((zone, z) => ({ zone, z }))
      .filter(
        ({ zone, z }) =>
          zone.length < settings.maxPerZone &&
          (region.spares[z]?.length ?? 0) > 0 &&
          canStart(failures, region.id, z, now),
      )
      .sort((a, b) => a.zone.length - b.zone.length || a.z - b.z);
    const choice = open[0];
    if (!choice) break;
    const index = (region.spares[choice.z] as number[]).shift() as number;
    choice.zone.push(index);
    booting.add(index);
    launchedAt.set(index, now);
    warming.add(index);
    events.push({
      ...about(choice.z, index),
      kind: "targetLaunched",
      setting: "DesiredCapacity",
      value: group.desired,
    });
    deps.later(now + settings.boot, (at) => {
      booting.delete(index);
      // Terminated while it booted, so it never joins.
      if (!choice.zone.includes(index)) return;
      deps.register(region, index, true, at);
    });
    missing--;
  }
}
