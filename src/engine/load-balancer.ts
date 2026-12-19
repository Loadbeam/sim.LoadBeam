import { dropUpTo } from "./heap.ts";
import type { Stream } from "./random.ts";
import type {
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
}

/** The load balancer's presence in one zone. */
export interface Node {
  id: number;
  /** Targets it may use: its region's, or its zone's without cross-zone. */
  scope: number[];
  /** Where it sends requests now. */
  routable: number[];
  state: "normal" | "routingFailover" | "failOpen";
  inDns: boolean;
  down: boolean;
  turn: number;
  /** By target number, when each of this node's open requests will end. */
  open: number[][];
}

export interface RegionState {
  id: number;
  targets: number[];
  nodes: Node[];
  checkers: Checker[];
  /** The nodes DNS gives out. Replaced, never changed, so clients can keep it. */
  answer: readonly Node[];
  /** Whether any checker sees a healthy target. */
  healthy: boolean;
}

export function createRegions(
  regions: readonly Region[],
  loadBalancer: LoadBalancer,
  routing: Stream,
): RegionState[] {
  let nextTarget = 0;
  let nextNode = 0;
  return regions.map(({ zones }, id) => {
    const perZone = zones.map((zone) =>
      Array.from({ length: zone.targets }, () => nextTarget++),
    );
    const targets = perZone.flat();
    const nodes = perZone.map((own): Node => {
      const scope = loadBalancer.crossZone ? targets : own;
      return {
        id: nextNode++,
        scope,
        routable: scope,
        state: "normal",
        inDns: true,
        down: false,
        turn: Math.floor(routing() * scope.length),
        open: [],
      };
    });
    const region: RegionState = {
      id,
      targets,
      nodes,
      checkers: [],
      answer: nodes,
      healthy: true,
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
): { setting: string; value: number } | null {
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

/** Records one health check and changes the routing if it was decisive. */
export function judge(
  checker: Checker,
  target: number,
  passed: boolean,
  loadBalancer: LoadBalancer,
  now: number,
  events: TimelineEvent[],
): void {
  const { region, healthy, streak } = checker;
  if (passed === healthy[target]) {
    streak[target] = 0;
    return;
  }
  // Without cross-zone, an ALB node still checks targets it never uses. What it
  // learns about those changes no routing, so it stays off the timeline.
  const used = checker.nodes.some((node) => node.scope.includes(target));
  const report: Report = (event) => {
    if (!used) return;
    events.push({ at: now, region: region.id, node: checker.node, ...event });
  };
  const setting = passed ? "HealthyThresholdCount" : "UnhealthyThresholdCount";
  const value = loadBalancer.healthCheck[setting];
  if (!passed) report({ kind: "probeFailed", target, setting, value });
  streak[target] = (streak[target] as number) + 1;
  if ((streak[target] as number) < value) return;

  healthy[target] = passed;
  streak[target] = 0;
  const kind = passed ? "targetReturned" : "targetRemoved";
  report({ kind, target, setting, value });

  for (const node of checker.nodes) {
    const up = node.scope.filter((index) => healthy[index]);
    const total = node.scope.length;
    const about = { target: null, node: node.id };

    const routing = missed(
      "unhealthy_state_routing",
      loadBalancer,
      up.length,
      total,
    );
    const state =
      routing === null
        ? "normal"
        : up.length === 0
          ? "failOpen"
          : "routingFailover";
    if (routing && state !== node.state) {
      report({ kind: `${state as "failOpen"}Entered`, ...about, ...routing });
    }
    node.state = state;
    node.routable = routing ? node.scope : up;
    if (node.turn >= node.routable.length) node.turn = 0;

    const dns = missed("dns_failover", loadBalancer, up.length, total);
    if ((dns === null) !== node.inDns) {
      node.inDns = dns === null;
      const cause = dns ?? { setting, value };
      const change = dns ? "recordWithdrawn" : "recordRestored";
      report({ kind: change, ...about, ...cause });
    }
  }
  const listed = region.nodes.filter((node) => node.inDns);
  // With every zone out of DNS, AWS sends traffic to all of them.
  region.answer = listed.length === 0 ? region.nodes : listed;
  region.healthy = region.checkers.some((one) =>
    one.targets.some((index) => one.healthy[index]),
  );
}
