import { Agenda } from "./agenda.ts";
import { dropUpTo, push } from "./heap.ts";
import { Latencies, timeToRecovery } from "./measure.ts";
import { ln, logNormal, stream } from "./random.ts";
import { FULL, Target, type Window } from "./target.ts";
import type {
  Link,
  Reason,
  Result,
  Scenario,
  Stack,
  TimelineEvent,
} from "./types.ts";
import { validate } from "./validate.ts";
import { ENGINE_VERSION } from "./version.ts";

export const SAMPLE_LIMIT = 300_000;

// One stream each, so a change to routing cannot change the traffic.
const ARRIVALS = 1;
const SERVICE = 2;
const ROUTING = 3;
const PROBES = 4;

type Action =
  | { do: "fail" | "recover"; target: Target }
  | { do: "probe"; node: Node; index: number }
  | { do: "judge"; node: Node; index: number; passed: boolean };

/**
 * One load balancer node. It checks every target itself, so two nodes can
 * disagree about a target for a while.
 */
interface Node {
  id: number;
  healthy: boolean[];
  /** Checks in a row that disagree with the current state. */
  streak: number[];
  /** Where it may send requests. */
  routable: number[];
  turn: number;
  /** Per target, when each of this node's open requests will end. */
  open: number[][];
}

export function simulate(
  scenario: Scenario,
  stack: Stack,
  sampleLimit = SAMPLE_LIMIT,
): Result {
  validate(scenario, stack);
  const { duration, clients } = scenario;
  const { algorithm, healthCheck, connectTimeout, idleTimeout } =
    stack.loadBalancer;

  const rates = clients.map((group) => group.requestsPerSecond);
  const totalRate = rates.reduce((sum, rate) => sum + rate, 0);
  const { slots, queue, medianMs, p99Ms } = stack.target;
  // Only the traffic decides the share to simulate, so both stacks get the same
  // arrivals. Slots are whole and cannot shrink by exactly that share, so each
  // request holds its slot for longer or shorter to make up the difference.
  const ratio = Math.min(1, sampleLimit / (totalRate * duration));
  const keptSlots = Math.max(1, Math.round(slots * ratio));
  const keptQueue = queue === 0 ? 0 : Math.max(1, Math.round(queue * ratio));
  const requestHold = keptSlots / (slots * ratio);
  // Checks are never thinned out, so each takes a smaller part of a slot.
  const probeHold = keptSlots / slots;

  const agenda = new Agenda<Action>();
  const targetCount = stack.zones.reduce((sum, zone) => sum + zone.targets, 0);
  const failures = [...scenario.failures].sort((a, b) => a.at - b.at);
  const targets = Array.from({ length: targetCount }, (_, index) => {
    const own: Window[] = failures.filter((f) => f.targets.includes(index));
    const target = new Target(keptSlots, keptQueue, [...own]);
    for (const { at, until } of own) {
      agenda.add(at, { do: "fail", target });
      if (until !== undefined) agenda.add(until, { do: "recover", target });
    }
    return target;
  });

  const arrivals = stream(scenario.seed, ARRIVALS);
  const routing = stream(scenario.seed, ROUTING);
  const probes = stream(scenario.seed, PROBES);
  const serviceMs = logNormal(stream(scenario.seed, SERVICE), medianMs, p99Ms);
  const probeMs = logNormal(probes, medianMs, p99Ms);

  const everyTarget = targets.map((_, index) => index);
  const nodes = stack.zones.map((_, id): Node => {
    const node: Node = {
      id,
      healthy: targets.map(() => true),
      streak: targets.map(() => 0),
      routable: everyTarget,
      turn: Math.floor(routing() * targetCount),
      open: targets.map(() => []),
    };
    for (const index of everyTarget) {
      // Checks are not synchronised, so each one starts at its own moment.
      const at = probes() * healthCheck.HealthCheckIntervalSeconds;
      agenda.add(at, { do: "probe", node, index });
    }
    return node;
  });

  const nodeCount = nodes.length;
  const groupCount = clients.length;
  const link = (from: number, to: number): Link => ({
    from,
    to,
    sent: new Uint32Array(duration * from * to),
    failed: new Uint32Array(duration * from * to),
  });
  const toNodes = link(groupCount, nodeCount);
  const toTargets = link(nodeCount, targetCount);
  const failedPerStep: Record<Reason, Uint32Array> = {
    timedOut: new Uint32Array(duration),
    refused: new Uint32Array(duration),
    targetFull: new Uint32Array(duration),
  };
  const latencies = new Latencies();
  const events: TimelineEvent[] = [];

  function pickTarget(node: Node, now: number): number {
    const { routable, open } = node;
    const size = routable.length;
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

  function request(now: number, group: number, serviceTime: number): void {
    const node = nodes[Math.floor(routing() * nodeCount)] as Node;
    const index = pickTarget(node, now);
    const target = targets[index] as Target;

    let end = now;
    let failure: Reason | null = null;
    if (target.down) {
      failure = target.down.mode === "refuse" ? "refused" : "timedOut";
      if (failure === "timedOut") end = now + connectTimeout;
    } else {
      const deadline = now + idleTimeout;
      end = target.serve(now, serviceTime, serviceTime * requestHold);
      const crash = target.next;
      const cutOff = crash !== undefined && end > crash.at;
      if (end === FULL) {
        failure = "targetFull";
        end = now;
      } else if (cutOff && crash.mode === "refuse" && crash.at <= deadline) {
        // A dying process closes its connections, so the client hears at once.
        failure = "refused";
        end = crash.at;
      } else if (cutOff || end > deadline) {
        failure = "timedOut";
        end = deadline;
      }
    }

    if (algorithm !== "round_robin") push(node.open[index] as number[], end);
    const step = Math.floor(now);
    const first = (step * groupCount + group) * nodeCount + node.id;
    const second = (step * nodeCount + node.id) * targetCount + index;
    toNodes.sent[first] = (toNodes.sent[first] as number) + 1;
    toTargets.sent[second] = (toTargets.sent[second] as number) + 1;
    if (failure === null) {
      latencies.add((end - now) * 1000);
    } else {
      toNodes.failed[first] = (toNodes.failed[first] as number) + 1;
      toTargets.failed[second] = (toTargets.failed[second] as number) + 1;
      const steps = failedPerStep[failure];
      steps[step] = (steps[step] as number) + 1;
    }
  }

  /** Sends one check through the target's own queue and books its verdict. */
  function probe(now: number, node: Node, index: number): void {
    const target = targets[index] as Target;
    const limit = now + healthCheck.HealthCheckTimeoutSeconds;
    const serviceTime = probeMs() / 1000;
    let end = now;
    let passed = false;
    if (target.down) {
      if (target.down.mode === "hang") end = limit;
    } else {
      const finish = target.serve(now, serviceTime, serviceTime * probeHold);
      const crash = target.next;
      if (finish !== FULL) {
        passed = finish <= limit && !(crash && finish > crash.at);
        const cut = crash && crash.mode === "refuse" ? crash.at : limit;
        end = passed ? finish : Math.min(limit, cut);
      }
    }
    agenda.add(end, { do: "judge", node, index, passed });
    agenda.add(now + healthCheck.HealthCheckIntervalSeconds, {
      do: "probe",
      node,
      index,
    });
  }

  function judge(
    now: number,
    node: Node,
    index: number,
    passed: boolean,
  ): void {
    const report = (
      kind: TimelineEvent["kind"],
      target: number | null,
      setting: TimelineEvent["setting"],
    ) => {
      const value = healthCheck[setting];
      events.push({ at: now, kind, node: node.id, target, setting, value });
    };

    if (passed === node.healthy[index]) {
      node.streak[index] = 0;
      return;
    }
    if (!passed) report("probeFailed", index, "UnhealthyThresholdCount");
    const streak = (node.streak[index] as number) + 1;
    node.streak[index] = streak;
    const setting = passed
      ? "HealthyThresholdCount"
      : "UnhealthyThresholdCount";
    if (streak < healthCheck[setting]) return;

    node.healthy[index] = passed;
    node.streak[index] = 0;
    report(passed ? "targetReturned" : "targetRemoved", index, setting);
    const healthy = everyTarget.filter((i) => node.healthy[i]);
    if (healthy.length === 0) report("failOpenEntered", null, setting);
    node.routable = healthy.length === 0 ? everyTarget : healthy;
    if (node.turn >= node.routable.length) node.turn = 0;
  }

  // Clients of every group arrive as one stream, and each request then belongs
  // to a group in proportion to its rate. That equals one stream per group.
  const rate = totalRate * ratio;
  let arrival = -ln(arrivals()) / rate;
  for (;;) {
    const now = Math.min(arrival, agenda.nextAt);
    if (now >= duration) break;
    if (arrival <= agenda.nextAt) {
      let left = arrivals() * totalRate;
      let group = 0;
      while (group < groupCount - 1 && left >= (rates[group] as number)) {
        left -= rates[group] as number;
        group++;
      }
      request(now, group, serviceMs() / 1000);
      arrival -= ln(arrivals()) / rate;
      continue;
    }
    const action = agenda.take();
    if (action?.do === "probe") probe(now, action.node, action.index);
    else if (action?.do === "judge")
      judge(now, action.node, action.index, action.passed);
    else if (action?.do === "fail") action.target.fail();
    else action?.target.recover(now);
  }

  const { timedOut, refused, targetFull } = failedPerStep;
  const sentPerStep = new Uint32Array(duration);
  const errorsPerStep = new Uint32Array(duration);
  const perTarget = targets.map(() => 0);
  toTargets.sent.forEach((sent, i) => {
    const step = Math.floor(i / (nodeCount * targetCount));
    sentPerStep[step] = (sentPerStep[step] as number) + sent;
    const index = i % targetCount;
    perTarget[index] = (perTarget[index] as number) + sent;
  });
  let peakErrorRate = 0;
  sentPerStep.forEach((sent, step) => {
    const errors =
      (timedOut[step] as number) +
      (refused[step] as number) +
      (targetFull[step] as number);
    errorsPerStep[step] = errors;
    if (sent > 0) peakErrorRate = Math.max(peakErrorRate, errors / sent);
  });
  const total = (steps: Uint32Array) => steps.reduce((sum, n) => sum + n, 0);
  const requests = total(sentPerStep);
  const failed = total(errorsPerStep);

  const failedAt = failures[0]?.at;
  // Overload can remove other targets at the same time, so look for these only.
  const change = events.find(
    (event) =>
      event.kind === "targetRemoved" &&
      failures.some(
        ({ at, targets: hit }) =>
          event.at >= at && event.target !== null && hit.includes(event.target),
      ),
  );
  return {
    engineVersion: ENGINE_VERSION,
    sampleRatio: ratio,
    requests,
    failed,
    failedByReason: {
      timedOut: total(timedOut),
      refused: total(refused),
      targetFull: total(targetFull),
    },
    errorRate: requests === 0 ? 0 : failed / requests,
    peakErrorRate,
    latencyMs: latencies.summary(),
    timeToDetection:
      failedAt === undefined || !change ? null : change.at - failedAt,
    timeToRecovery:
      failedAt === undefined
        ? null
        : timeToRecovery(sentPerStep, errorsPerStep, failedAt),
    perTarget,
    failedPerStep,
    links: [toNodes, toTargets],
    events,
  };
}
