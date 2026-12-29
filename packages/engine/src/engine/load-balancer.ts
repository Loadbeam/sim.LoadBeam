import { dropUpTo } from "./heap.ts";
import type { Stream } from "./random.ts";
import type {
  Impairment,
  LoadBalancer,
  MinimumHealthy,
  Region,
  TimelineEvent,
} from "./types.ts";

/**
 * Something that checks targets and decides alone. Each ALB node is one. NLB
 * nodes agree on a verdict, so a region with an NLB has a single one.
 */
export interface Checker {
  region: RegionState;
  /** Null when it speaks for every node. */
  node: number | null;
  nodes: Node[];
  targets: number[];
  /** By target number. */
  healthy: boolean[];
  /** Checks in a row that disagree with the current state. */
  streak: number[];
  /** Targets it gave up on while its nodes were dead, which nobody saw. */
  unseen: Set<number>;
  /** Targets that just registered, so one passed check is enough. */
  fresh: Set<number>;
}

/** Not a setting. See the behaviour in packages/engine/src/vendors. */
const INITIAL_CHECK = "Initial health check";

export interface Cause {
  setting: string;
  value: number;
}

export const SHIFTED: Cause = { setting: "Zonal shift", value: 1 };

/** The load balancer's presence in one zone. */
export interface Node {
  id: number;
  /** Targets in its zone. */
  own: number[];
  /** Targets it may use: its region's, or its zone's without cross-zone. */
  scope: number[];
  /** Where it sends requests now. */
  routable: number[];
  state: "normal" | "routingFailover" | "failOpen";
  inDns: boolean;
  down: boolean;
  /** What is wrong with the network of its zone. */
  impaired: Impairment | null;
  /** Dead for long enough that DNS no longer gives out its address. */
  lost: boolean;
  /** Whether the timeline last said that DNS gives out this address. */
  listed: boolean;
  /** Why it is not in DNS. */
  absence: Cause;
  /** When it will die, soonest first. */
  deaths: number[];
  turn: number;
  /** By target number, when each of this node's open requests will end. */
  open: number[][];
}

export interface RegionState {
  id: number;
  targets: number[];
  /** Each zone's targets that auto scaling has not launched yet, in order. */
  spares: number[][];
  nodes: Node[];
  checkers: Checker[];
  /** The nodes DNS gives out. Replaced, never changed, so clients can keep it. */
  answer: readonly Node[];
  /**
   * The nodes that get traffic behind Global Accelerator. It never looks up
   * the load balancer's name, so DNS failover plays no part.
   */
  reach: readonly Node[];
  /** Behind Global Accelerator, where zones change without DNS. */
  accelerated: boolean;
  /** Whether any checker sees a healthy target. */
  healthy: boolean;
  /** What last changed that. */
  because: Cause;
  /** Targets that left the target group. */
  drained: Set<number>;
  /** Targets auto scaling terminated, which never return. */
  terminated: Set<number>;
  /** The zone that traffic was shifted away from. */
  shifted: Node | null;
  /** A change of that which no dead node could pass on to DNS. */
  late: Cause | null;
}

/**
 * `spares` is how many targets each zone can launch. They are numbered after
 * all the others, so a target keeps its number whether or not a stack scales.
 */
export function createRegions(
  regions: readonly Region[],
  loadBalancer: LoadBalancer,
  routing: Stream,
  spares = 0,
  accelerated = false,
): RegionState[] {
  let nextTarget = 0;
  let nextSpare = regions.reduce(
    (sum, { zones }) => zones.reduce((all, zone) => all + zone.targets, sum),
    0,
  );
  let nextNode = 0;
  return regions.map(({ zones }, id) => {
    const extra = zones.map(() =>
      Array.from({ length: spares }, () => nextSpare++),
    );
    const perZone = zones.map((zone, i) => [
      ...Array.from({ length: zone.targets }, () => nextTarget++),
      ...(extra[i] as number[]),
    ]);
    const targets = perZone.flat();
    const spare = new Set(extra.flat());
    const nodes = perZone.map((own): Node => {
      const scope = loadBalancer.crossZone ? targets : own;
      return {
        id: nextNode++,
        own,
        scope,
        routable: spare.size === 0 ? scope : scope.filter((i) => !spare.has(i)),
        state: "normal",
        inDns: true,
        down: false,
        impaired: null,
        lost: false,
        listed: true,
        absence: { setting: "", value: 0 },
        deaths: [],
        turn: Math.floor(routing() * scope.length),
        open: [],
      };
    });
    const region: RegionState = {
      id,
      targets,
      spares: extra.map((zone) => [...zone]),
      nodes,
      checkers: [],
      answer: nodes,
      reach: nodes,
      accelerated,
      healthy: true,
      because: { setting: INITIAL_CHECK, value: 1 },
      // Until launched, a spare is not in the target group.
      drained: new Set(extra.flat()),
      terminated: new Set(),
      shifted: null,
      late: null,
    };
    const groups =
      loadBalancer.type === "ALB" ? nodes.map((n) => [n]) : [nodes];
    region.checkers = groups.map((group) => ({
      region,
      node: group.length === 1 ? (group[0] as Node).id : null,
      nodes: group,
      targets,
      healthy: [],
      streak: [],
      unseen: new Set(),
      fresh: new Set(),
    }));
    for (const checker of region.checkers) {
      for (const target of targets) {
        checker.healthy[target] = true;
        checker.streak[target] = 0;
      }
    }
    for (const node of nodes) {
      for (const target of targets) node.open[target] = [];
    }
    return region;
  });
}

export function pickTarget(
  node: Node,
  algorithm: LoadBalancer["algorithm"],
  now: number,
  routing: Stream,
): number {
  const { routable, open } = node;
  const size = routable.length;
  if (algorithm === "flow_hash") {
    // Every request is its own connection, so its hash is as good as random.
    return routable[Math.floor(routing() * size)] as number;
  }
  node.turn = node.turn + 1 >= size ? 0 : node.turn + 1;
  if (algorithm === "round_robin") return routable[node.turn] as number;
  let best = 0;
  let fewest = Number.POSITIVE_INFINITY;
  // Starting at this node's turn spreads ties evenly.
  for (let i = 0; i < size; i++) {
    const at = node.turn + i;
    const index = routable[at >= size ? at - size : at] as number;
    const requests = open[index] as number[];
    dropUpTo(requests, now);
    if (requests.length < fewest) {
      fewest = requests.length;
      best = index;
    }
  }
  return best;
}

type Report = (
  event: Omit<TimelineEvent, "at" | "region" | "node"> & {
    node?: number | null;
  },
) => void;

/** The part of the threshold that is not met, or null when all is well. */
function missed(
  name: "unhealthy_state_routing" | "dns_failover",
  loadBalancer: LoadBalancer,
  healthy: number,
  total: number,
): Cause | null {
  const { count, percentage }: MinimumHealthy = loadBalancer[name];
  const setting = `${name}.minimum_healthy_targets`;
  if (count !== "off" && healthy < count) {
    return { setting: `${setting}.count`, value: count };
  }
  if (percentage !== "off" && healthy * 100 < percentage * total) {
    return { setting: `${setting}.percentage`, value: percentage };
  }
  return null;
}

/** Works out which addresses DNS gives out, and reports what changed. */
export function updateDns(
  region: RegionState,
  restoredBy: Cause,
  now: number,
  events: TimelineEvent[],
): void {
  // In a lost region every address is dead, so which ones DNS gives out does
  // not matter.
  if (region.nodes.every((node) => node.down)) return;
  const open = (node: Node) => !node.lost && node !== region.shifted;
  const present = region.nodes.filter((node) => node.inDns && open(node));
  const reached = region.nodes.filter(open);
  // With every zone out, AWS sends traffic to all of them.
  region.answer = present.length > 0 ? present : region.nodes;
  region.reach = reached.length > 0 ? reached : region.nodes;
  const used = region.accelerated ? reached : present;
  if (used.length === 0) return;
  for (const node of region.nodes) {
    const listed = used.includes(node);
    if (listed === node.listed) continue;
    node.listed = listed;
    events.push({
      at: now,
      kind: listed ? "recordRestored" : "recordWithdrawn",
      region: region.id,
      node: node.id,
      target: null,
      ...(listed
        ? restoredBy
        : node === region.shifted
          ? SHIFTED
          : node.absence),
    });
  }
}

/** Records one health check and changes the routing if it was decisive. */
export function judge(
  checker: Checker,
  target: number,
  passed: boolean,
  loadBalancer: LoadBalancer,
  now: number,
  events: TimelineEvent[],
): void {
  const { region, healthy, streak, fresh } = checker;
  if (region.drained.has(target)) return;
  // It is like any other unhealthy target from here on.
  if (!passed) fresh.delete(target);
  if (passed === healthy[target]) {
    streak[target] = 0;
    return;
  }
  // Without cross-zone, an ALB node still checks targets it never uses. What it
  // learns about those changes no routing, so it stays off the timeline.
  const used = checker.nodes.some((node) => node.scope.includes(target));
  // A dead node decides nothing either.
  const silent = !used || checker.nodes.every((node) => node.down);
  const report: Report = (event) => {
    if (silent) return;
    events.push({ at: now, region: region.id, node: checker.node, ...event });
  };
  const threshold = passed
    ? "HealthyThresholdCount"
    : "UnhealthyThresholdCount";
  const first = passed && fresh.has(target);
  const setting = first ? INITIAL_CHECK : threshold;
  const value = first ? 1 : loadBalancer.healthCheck[threshold];
  if (!passed) report({ kind: "probeFailed", target, setting, value });
  streak[target] = (streak[target] as number) + 1;
  if ((streak[target] as number) < value) return;

  healthy[target] = passed;
  streak[target] = 0;
  fresh.delete(target);
  if (!passed && silent) checker.unseen.add(target);
  const known = !checker.unseen.has(target);
  if (passed) checker.unseen.delete(target);
  const kind = passed ? "targetReturned" : "targetRemoved";
  if (known) report({ kind, target, setting, value });

  reroute(checker, loadBalancer, { setting, value }, report);
  updateDns(region, { setting, value }, now, events);
}

/** Works out where a checker's nodes send requests, from what it knows now. */
function reroute(
  checker: Checker,
  loadBalancer: LoadBalancer,
  cause: Cause,
  report: Report,
): void {
  const { region, healthy } = checker;
  // Across zones, a shift also keeps every node away from the zone's targets.
  const avoided = loadBalancer.crossZone ? region.shifted?.own : undefined;
  const isMember = (index: number) =>
    !region.drained.has(index) && !avoided?.includes(index);
  for (const node of checker.nodes) {
    const members = node.scope.filter(isMember);
    const up = members.filter((index) => healthy[index]);
    const total = members.length;
    const about = { target: null, node: node.id };

    const routing = missed(
      "unhealthy_state_routing",
      loadBalancer,
      up.length,
      total,
    );
    const state =
      // With nobody left in the target group, there is nothing to fail open to.
      routing === null || total === 0
        ? "normal"
        : up.length === 0
          ? "failOpen"
          : "routingFailover";
    if (routing && state !== "normal" && state !== node.state && !node.down) {
      report({ kind: `${state as "failOpen"}Entered`, ...about, ...routing });
    }
    node.state = state;
    node.routable = routing ? members : up;
    if (node.turn >= node.routable.length) node.turn = 0;

    const dns = missed("dns_failover", loadBalancer, up.length, total);
    node.inDns = dns === null;
    if (dns && !node.lost) node.absence = dns;
  }
  const before = region.healthy;
  region.healthy = region.checkers.some((one) =>
    one.targets.some((i) => one.healthy[i] && isMember(i)),
  );
  if (region.healthy !== before) region.because = cause;
}

/** Takes a target out of the target group, or registers it again. */
export function drain(
  region: RegionState,
  target: number,
  active: boolean,
  loadBalancer: LoadBalancer,
  now: number,
  events: TimelineEvent[],
): void {
  if (!active && region.terminated.has(target)) return;
  if (active) region.drained.add(target);
  else region.drained.delete(target);
  const cause: Cause = {
    setting: "Registered targets",
    value: region.targets.length - region.drained.size,
  };
  const about = { at: now, region: region.id, ...cause };
  const kind = active ? "targetDeregistered" : "targetRegistered";
  events.push({ ...about, kind, node: null, target });
  for (const checker of region.checkers) {
    checker.healthy[target] = false;
    checker.streak[target] = 0;
    if (!active) checker.fresh.add(target);
    reroute(checker, loadBalancer, cause, (event) => {
      const node = checker.node;
      events.push({ at: now, region: region.id, node, ...event });
    });
  }
  updateDns(region, cause, now, events);
}

/** Moves traffic away from a zone, or ends that. */
export function shift(
  region: RegionState,
  zone: Node | null,
  loadBalancer: LoadBalancer,
  now: number,
  events: TimelineEvent[],
): void {
  region.shifted = zone;
  const cause = zone ? SHIFTED : { ...SHIFTED, value: 0 };
  region.late = region.nodes.every((node) => node.down) ? cause : null;
  for (const checker of region.checkers) {
    reroute(checker, loadBalancer, cause, (event) => {
      const node = checker.node;
      events.push({ at: now, region: region.id, node, ...event });
    });
  }
  updateDns(region, cause, now, events);
}
