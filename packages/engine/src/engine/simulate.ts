import { Agenda } from "./agenda.ts";
import { CLIENTS_PER_GROUP, DnsCaches } from "./clients.ts";
import { GlobalRouting, RecordHealth } from "./global.ts";
import { push } from "./heap.ts";
import {
  type Checker,
  createRegions,
  drain,
  judge,
  type Node,
  pickTarget,
  type RegionState,
  SHIFTED,
  shift,
  updateDns,
} from "./load-balancer.ts";
import { Latencies, longestRecovery } from "./measure.ts";
import { ln, logNormal, type Stream, stream } from "./random.ts";
import { startScaling } from "./scaling.ts";
import { Target, type Window } from "./target.ts";
import { Traffic } from "./traffic.ts";
import {
  type Failure,
  type Link,
  REASONS,
  type Reason,
  type RegionLoss,
  type Result,
  type Scenario,
  type Stack,
  type TimelineEvent,
  type ZoneLoss,
} from "./types.ts";
import { validate } from "./validate.ts";
import { ENGINE_VERSION } from "./version.ts";

/** Twice the 300,000 of five-minute runs, so ten keep the same detail. */
export const SAMPLE_LIMIT = 600_000;
/** Round trips take up to this much longer than the table says. */
const JITTER = 0.1;
/** A target that stays full is reported once, not for every request. */
const STILL_FULL_FOR = 30;
const CANNOT_EXPIRE =
  "ACM renews this certificate by itself, as long as it is in use and its DNS validation record is in place.";

// One stream each, so a change to routing cannot change the traffic.
const ARRIVALS = 1;
const SERVICE = 2;
const ROUTING = 3;
const NETWORK = 4;
const CACHES = 5;
const LOSSES = 6;
// Checks get a stream per region, so adding a region or changing the global
// layer does not move the checks in the others.
const TARGET_CHECKS = 100;
const RECORD_CHECKS = 200;
const TARGET_CHECK_LOSSES = 300;
const RECORD_CHECK_LOSSES = 400;

type Action = (now: number) => void;

export function simulate(
  scenario: Scenario,
  stack: Stack,
  sampleLimit = SAMPLE_LIMIT,
): Result {
  validate(scenario, stack);
  const { duration, clients } = scenario;
  const { global, loadBalancer } = stack;
  const { algorithm, healthCheck, connectTimeout, idleTimeout } = loadBalancer;

  const rates = clients.map((group) => group.requestsPerSecond);
  const totalRate = rates.reduce((sum, rate) => sum + rate, 0);
  const { slots, queue, medianMs, p99Ms } = stack.target;
  // Only the traffic decides the share to simulate, so both stacks get the same
  // arrivals. Slots are whole and cannot shrink by exactly that share, so each
  // request holds its slot for longer or shorter to make up the difference.
  const traffic = new Traffic(
    totalRate,
    scenario.failures.filter((failure) => failure.kind === "surge"),
  );
  const ratio = Math.min(1, sampleLimit / traffic.expected(duration));
  const keptSlots = Math.max(1, Math.round(slots * ratio));
  const keptQueue = queue === 0 ? 0 : Math.max(1, Math.round(queue * ratio));
  const requestHold = keptSlots / (slots * ratio);
  // Checks are never thinned out, so each takes a smaller part of a slot.
  const probeHold = keptSlots / slots;

  const arrivals = stream(scenario.seed, ARRIVALS);
  const routing = stream(scenario.seed, ROUTING);
  const network = stream(scenario.seed, NETWORK);
  const losses = stream(scenario.seed, LOSSES);
  const serviceMs = logNormal(stream(scenario.seed, SERVICE), medianMs, p99Ms);

  const agenda = new Agenda<Action>();
  const events: TimelineEvent[] = [];
  const { autoScaling } = stack;
  const regions = createRegions(
    stack.regions,
    loadBalancer,
    routing,
    autoScaling?.maxPerZone ?? 0,
    stack.global?.type === "GlobalAccelerator",
  );
  const nodes = regions.flatMap((region) => region.nodes);
  const regionOfNode = regions.flatMap((r) => r.nodes.map(() => r.id));
  const targetCount = regions.reduce((sum, r) => sum + r.targets.length, 0);
  const groupCount = clients.length;
  const nodeCount = nodes.length;

  const failures = [...scenario.failures].sort((a, b) => a.at - b.at);
  const hits = (failure: Failure, target: number): boolean => {
    switch (failure.kind) {
      case "crash":
      case "slow":
      case "drain":
        return failure.targets.includes(target);
      case "zoneLoss":
      case "impairment":
      case "zonalShift":
        return nodeIn(failure).own.includes(target);
      case "regionLoss":
        return (regions[failure.region] as RegionState).targets.includes(
          target,
        );
      case "surge":
        return true;
      case "certificateExpiry":
      case "noCapacity":
        return false;
    }
  };
  const nodeIn = ({ region, zone }: { region: number; zone: number }) =>
    (regions[region] as RegionState).nodes[zone] as Node;
  /** The load balancer node in each target's zone, by target number. */
  const home = nodes.flatMap((node) => node.own.map(() => node));
  const canLose = failures.some(({ kind }) => kind === "impairment");
  /**
   * Decides how unlucky the next request is. It is drawn for each one, whatever
   * its path, so that the same request has the same luck in both stacks.
   */
  const luck = (random: Stream) => (canLose ? random() : 1);
  /** Whether the network loses a request between a node and a target. */
  const isLost = (node: Node, index: number, drawn: number): boolean =>
    drawn < ((node.impaired ?? (home[index] as Node).impaired)?.loss ?? 0);
  const lostNodes = (failure: RegionLoss | ZoneLoss): Node[] => {
    const own = (regions[failure.region] as RegionState).nodes;
    return failure.kind === "zoneLoss"
      ? own.slice(failure.zone, failure.zone + 1)
      : own;
  };
  const isOutage = (failure: Failure) =>
    failure.kind === "crash" ||
    failure.kind === "zoneLoss" ||
    failure.kind === "regionLoss";
  const targets = Array.from({ length: targetCount }, (_, index) => {
    const own = failures
      .filter((failure) => isOutage(failure) && hits(failure, index))
      .map(
        (failure): Window => ({
          at: failure.at,
          until: failure.until,
          mode: failure.kind === "crash" ? failure.mode : "hang",
          off: failure.kind === "crash" && failure.off === true,
        }),
      );
    const target = new Target(keptSlots, keptQueue, [...own]);
    for (const { at, until } of own) {
      agenda.add(at, () => target.fail());
      if (until !== undefined) agenda.add(until, (now) => target.recover(now));
    }
    return target;
  });
  let certificateValid = true;
  /** When each node last went down or came back. */
  const turned = new Map<Node, number>();
  const during = ({ at, until }: Failure, set: (active: boolean) => void) => {
    agenda.add(at, () => set(true));
    if (until !== undefined) agenda.add(until, () => set(false));
  };
  for (const failure of failures) {
    if (failure.kind === "slow") {
      during(failure, (active) => {
        for (const index of failure.targets) {
          (targets[index] as Target).pace = active ? failure.factor : 1;
        }
      });
    } else if (failure.kind === "impairment") {
      const node = nodeIn(failure);
      during(failure, (active) => {
        node.impaired = active ? failure : null;
      });
    } else if (failure.kind === "zonalShift") {
      const region = regions[failure.region] as RegionState;
      const move = (zone: Node | null) => (now: number) => {
        const before = region.healthy;
        shift(region, zone, loadBalancer, now, events);
        if (region.healthy !== before) updateAccelerator(now, region);
      };
      agenda.add(failure.at, move(nodeIn(failure)));
      if (failure.until !== undefined) agenda.add(failure.until, move(null));
    } else if (failure.kind === "certificateExpiry") {
      during(failure, (active) => {
        certificateValid = !active || stack.certificate === "acm";
      });
    } else if (failure.kind === "regionLoss" || failure.kind === "zoneLoss") {
      const region = regions[failure.region] as RegionState;
      during(failure, (active) => {
        for (const node of lostNodes(failure)) {
          node.down = active;
          turned.set(node, active ? failure.at : (failure.until ?? 0));
          if (active) node.deaths.shift();
        }
        const { late } = region;
        if (active || !late) return;
        region.late = null;
        updateDns(region, late, failure.until ?? 0, events);
      });
      for (const node of lostNodes(failure)) node.deaths.push(failure.at);
    }
    if (failure.kind === "regionLoss" || failure.kind === "zoneLoss") {
      const region = regions[failure.region] as RegionState;
      const cause = {
        setting: "nodeFailover",
        value: loadBalancer.nodeFailover,
      };
      for (const node of lostNodes(failure)) {
        const settle = (down: boolean, since: number) => (now: number) => {
          // It turned again in the meantime, so a later call decides.
          if (turned.get(node) !== since || node.lost === down) return;
          node.lost = down;
          if (down) node.absence = cause;
          updateDns(region, cause, now, events);
        };
        const { at, until } = failure;
        // When a whole region is lost, all its addresses are equally dead, so
        // taking some out of DNS would change nothing.
        if (failure.kind === "zoneLoss") {
          agenda.add(at + loadBalancer.nodeFailover, settle(true, at));
        }
        if (until !== undefined) {
          agenda.add(until + loadBalancer.nodeFailover, settle(false, until));
        }
      }
    }
  }

  if (autoScaling) {
    startScaling(regions, {
      settings: autoScaling,
      targets,
      failures,
      events,
      later: (at, act) => agenda.add(at, act),
      register: (region, index, active, now) => {
        const before = region.healthy;
        drain(region, index, !active, loadBalancer, now, events);
        if (region.healthy !== before) updateAccelerator(now, region);
      },
    });
  }

  for (const failure of failures) {
    if (failure.kind !== "drain") continue;
    const set = (active: boolean) => (now: number) => {
      for (const index of failure.targets) {
        const region = regions.find((one) =>
          one.targets.includes(index),
        ) as RegionState;
        const before = region.healthy;
        drain(region, index, active, loadBalancer, now, events);
        if (region.healthy !== before) updateAccelerator(now, region);
      }
    };
    agenda.add(failure.at, set(true));
    if (failure.until !== undefined) agenda.add(failure.until, set(false));
  }

  /** Runs `check` at a steady interval from a random start. */
  function repeat(interval: number, random: Stream, check: Action): void {
    const run: Action = (now) => {
      check(now);
      agenda.add(now + interval, run);
    };
    // Checks are not synchronised, so each one starts at its own moment.
    agenda.add(random() * interval, run);
  }

  const globalRouting = new GlobalRouting(stack, clients);
  const caches = new DnsCaches(
    stack,
    groupCount,
    scenario.ignoresTtl,
    globalRouting,
    regions,
    stream(scenario.seed, CACHES),
  );

  const healthySince = regions.map(() => 0);
  /** The accelerator follows the load balancer's own view of its targets. */
  function updateAccelerator(now: number, region: RegionState): void {
    if (global?.type !== "GlobalAccelerator") return;
    const { returnDelay } = global;
    const { because } = region;
    const settle = (at: number) => {
      const up = region.healthy;
      // The region failed again in the meantime, so a later call decides.
      if (up && at < (healthySince[region.id] as number) + returnDelay) return;
      if (!globalRouting.set(region.id, up)) return;
      events.push({
        at,
        kind: up ? "endpointHealthy" : "endpointUnhealthy",
        region: region.id,
        node: null,
        target: null,
        ...because,
      });
    };
    if (region.healthy) {
      healthySince[region.id] = now;
      agenda.add(now + returnDelay, settle);
    } else {
      settle(now);
    }
  }

  /** Sends one check through the target's own queue, then books its verdict. */
  function checkTarget(
    now: number,
    checker: Checker,
    index: number,
    serviceTime: number,
    drawn: number,
  ): void {
    // It is not in the target group, so nothing checks it.
    if (checker.region.drained.has(index)) return;
    const target = targets[index] as Target;
    const limit = now + healthCheck.HealthCheckTimeoutSeconds;
    const hold = serviceTime * probeHold;
    // A dead node reaches nothing, so to it every target looks dead.
    const dead = checker.nodes.every((node) => node.down);
    // NLB nodes check together, so only the target's own zone counts then.
    const [from] = checker.nodes.length === 1 ? checker.nodes : [];
    const gone = dead || isLost(from ?? (home[index] as Node), index, drawn);
    const end = gone
      ? limit
      : target.attempt(now, serviceTime, hold, limit, limit);
    const passed = !gone && target.reason === null;
    agenda.add(end, (at) => {
      const before = checker.region.healthy;
      judge(checker, index, passed, loadBalancer, at, events);
      if (checker.region.healthy !== before) {
        updateAccelerator(at, checker.region);
      }
    });
  }

  for (const region of regions) {
    const checks = stream(scenario.seed, TARGET_CHECKS + region.id);
    const checkMs = logNormal(checks, medianMs, p99Ms);
    const checkLosses = stream(scenario.seed, TARGET_CHECK_LOSSES + region.id);
    for (const checker of region.checkers) {
      for (const index of region.targets) {
        repeat(healthCheck.HealthCheckIntervalSeconds, checks, (now) =>
          checkTarget(now, checker, index, checkMs() / 1000, luck(checkLosses)),
        );
      }
    }
    if (global?.type !== "Route53") continue;
    const record = new RecordHealth(region, global);
    const { responseTimeout } = global;
    const probes = stream(scenario.seed, RECORD_CHECKS + region.id);
    const probeMs = logNormal(probes, medianMs, p99Ms);
    const probeLosses = stream(scenario.seed, RECORD_CHECK_LOSSES + region.id);
    for (let checker = 0; checker < global.checkers; checker++) {
      repeat(global.RequestInterval, probes, (now) => {
        const { answer } = region;
        const node = answer[Math.floor(probes() * answer.length)] as Node;
        const time = probeMs() / 1000;
        const drawn = luck(probeLosses);
        let end = now + global.connectTimeout;
        let passed = false;
        if (node.routable.length === 0) {
          end = now;
        } else if (!node.down) {
          const index = pickTarget(node, algorithm, now, probes);
          const target = targets[index] as Target;
          const answerBy = now + responseTimeout;
          // An ALB accepts the connection itself. An NLB passes it through.
          const connectBy = loadBalancer.type === "ALB" ? answerBy : end;
          const lost = isLost(node, index, drawn);
          end = lost
            ? connectBy
            : target.attempt(now, time, time * probeHold, connectBy, answerBy);
          passed = !lost && target.reason === null;
        }
        agenda.add(end, (at) =>
          record.judge(checker, passed, at, globalRouting, events),
        );
      });
    }
  }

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
    certificate: new Uint32Array(duration),
  };
  const stopped = new Uint32Array(duration * nodeCount);
  const lastFull = targets.map(() => Number.NEGATIVE_INFINITY);
  const latencies = new Latencies();

  const roundTrips = clients.map((group) =>
    stack.regions.map((region) => group.roundTripMs[region.name] as number),
  );

  function request(
    now: number,
    group: number,
    client: number,
    serviceTime: number,
  ): void {
    const jitter = 1 + network() * JITTER;
    const drawn = luck(losses);
    // An accelerator has fixed addresses, so nothing about it is cached.
    const reachable =
      global?.type === "GlobalAccelerator"
        ? (regions[globalRouting.choice[group] as number] as RegionState).reach
        : caches.resolve(group, client, now);
    const node = reachable[Math.floor(routing() * reachable.length)] as Node;
    const step = Math.floor(now);
    const first = (step * groupCount + group) * nodeCount + node.id;
    toNodes.sent[first] = (toNodes.sent[first] as number) + 1;

    const empty = node.routable.length === 0;
    if (node.down || !certificateValid || empty) {
      // Nothing behind the node sees this request.
      const at = step * nodeCount + node.id;
      stopped[at] = (stopped[at] as number) + 1;
      toNodes.failed[first] = (toNodes.failed[first] as number) + 1;
      const reason = node.down
        ? "timedOut"
        : certificateValid
          ? "refused"
          : "certificate";
      const steps = failedPerStep[reason];
      steps[step] = (steps[step] as number) + 1;
      return;
    }

    const index = pickTarget(node, algorithm, now, routing);
    const second = (step * nodeCount + node.id) * targetCount + index;
    toTargets.sent[second] = (toTargets.sent[second] as number) + 1;

    const target = targets[index] as Target;
    const lost = isLost(node, index, drawn);
    const end = lost
      ? now + connectTimeout
      : target.attempt(
          now,
          serviceTime,
          serviceTime * requestHold,
          now + connectTimeout,
          now + idleTimeout,
        );
    if (algorithm === "least_outstanding_requests") {
      push(node.open[index] as number[], end);
    }
    // Answers come back through the node, so they are lost when it dies.
    const cutOff = (node.deaths[0] ?? Number.POSITIVE_INFINITY) < end;
    const reason = cutOff || lost ? "timedOut" : target.reason;
    if (reason === null) {
      const region = regionOfNode[node.id] as number;
      const roundTrip = (roundTrips[group] as number[])[region] as number;
      const bad = node.impaired ?? (home[index] as Node).impaired;
      const delay = bad?.delayMs ?? 0;
      latencies.add((end - now) * 1000 + roundTrip * jitter + delay);
    } else {
      toNodes.failed[first] = (toNodes.failed[first] as number) + 1;
      toTargets.failed[second] = (toTargets.failed[second] as number) + 1;
      const steps = failedPerStep[reason];
      steps[step] = (steps[step] as number) + 1;
    }
    if (reason === "targetFull") {
      if (now - (lastFull[index] as number) > STILL_FULL_FOR) {
        events.push({
          at: now,
          kind: "capacityExceeded",
          region: regionOfNode[node.id] as number,
          node: node.id,
          target: index,
          setting: "queue",
          value: queue,
        });
      }
      lastFull[index] = now;
    }
  }

  // Clients of every group arrive as one stream, and each request then belongs
  // to a group in proportion to its rate. That equals one stream per group.
  let arrival = traffic.after(0, -ln(arrivals()) / ratio);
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
      // What is left is spread evenly, so it also picks the client.
      const share = Math.min(left / (rates[group] as number), 1 - 1e-9);
      const client = Math.floor(share * CLIENTS_PER_GROUP);
      request(now, group, client, serviceMs() / 1000);
      arrival = traffic.after(arrival, -ln(arrivals()) / ratio);
      continue;
    }
    agenda.take()?.(now);
  }

  const sentPerStep = new Uint32Array(duration);
  toNodes.sent.forEach((sent, i) => {
    const step = Math.floor(i / (groupCount * nodeCount));
    sentPerStep[step] = (sentPerStep[step] as number) + sent;
  });
  const perTarget = targets.map(() => 0);
  toTargets.sent.forEach((sent, i) => {
    const index = i % targetCount;
    perTarget[index] = (perTarget[index] as number) + sent;
  });
  let peakErrorRate = 0;
  const errorsPerStep = sentPerStep.map((sent, step) => {
    const errors = REASONS.reduce(
      (sum, reason) => sum + (failedPerStep[reason][step] as number),
      0,
    );
    if (sent > 0) peakErrorRate = Math.max(peakErrorRate, errors / sent);
    return errors;
  });
  const total = (steps: Uint32Array) => steps.reduce((sum, n) => sum + n, 0);
  const requests = total(sentPerStep);
  const failed = total(errorsPerStep);

  const startsAt = [...new Set(failures.map(({ at }) => at))];
  // Moving away by hand is a response, so it neither fails nor detects anything.
  const trouble = failures.filter(({ kind }) => kind !== "zonalShift");
  const failedAt = trouble[0]?.at;
  // Overload can change routing at the same time, so look only for changes
  // about what failed.
  const change = events.find(
    (event) =>
      event.kind !== "probeFailed" &&
      event.kind !== "capacityExceeded" &&
      event.kind !== "targetLaunched" &&
      event.kind !== "targetTerminated" &&
      event.setting !== SHIFTED.setting &&
      trouble.some(
        (failure) =>
          event.at >= failure.at &&
          (event.target !== null
            ? hits(failure, event.target)
            : (regions[event.region] as RegionState).targets.some((target) =>
                hits(failure, target),
              )),
      ),
  );
  return {
    engineVersion: ENGINE_VERSION,
    sampleRatio: ratio,
    requests,
    failed,
    failedByReason: {
      timedOut: total(failedPerStep.timedOut),
      refused: total(failedPerStep.refused),
      targetFull: total(failedPerStep.targetFull),
      certificate: total(failedPerStep.certificate),
    },
    errorRate: requests === 0 ? 0 : failed / requests,
    peakErrorRate,
    cannotHappen:
      failures.length > 0 &&
      stack.certificate === "acm" &&
      failures.every((failure) => failure.kind === "certificateExpiry")
        ? CANNOT_EXPIRE
        : null,
    latencyMs: latencies.summary(),
    timeToDetection:
      failedAt === undefined || !change ? null : change.at - failedAt,
    timeToRecovery: longestRecovery(sentPerStep, errorsPerStep, startsAt),
    startsAt,
    endsAt: failures.flatMap(({ until }) => until ?? []),
    perTarget,
    failedPerStep,
    links: [toNodes, toTargets],
    stopped,
    events,
  };
}
