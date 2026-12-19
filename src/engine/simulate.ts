import { Agenda } from "./agenda.ts";
import { CLIENTS_PER_GROUP, DnsCaches } from "./clients.ts";
import { GlobalRouting, RecordHealth } from "./global.ts";
import { push } from "./heap.ts";
import {
  type Checker,
  createRegions,
  judge,
  type Node,
  pickTarget,
  type RegionState,
} from "./load-balancer.ts";
import { Latencies, timeToRecovery } from "./measure.ts";
import { ln, logNormal, type Stream, stream } from "./random.ts";
import { Target, type Window } from "./target.ts";
import type {
  Failure,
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
/** Round trips take up to this much longer than the table says. */
const JITTER = 0.1;

// One stream each, so a change to routing cannot change the traffic.
const ARRIVALS = 1;
const SERVICE = 2;
const ROUTING = 3;
const NETWORK = 4;
const CACHES = 5;
// Checks get a stream per region, so adding a region or changing the global
// layer does not move the checks in the others.
const TARGET_CHECKS = 100;
const RECORD_CHECKS = 200;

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
  const ratio = Math.min(1, sampleLimit / (totalRate * duration));
  const keptSlots = Math.max(1, Math.round(slots * ratio));
  const keptQueue = queue === 0 ? 0 : Math.max(1, Math.round(queue * ratio));
  const requestHold = keptSlots / (slots * ratio);
  // Checks are never thinned out, so each takes a smaller part of a slot.
  const probeHold = keptSlots / slots;

  const arrivals = stream(scenario.seed, ARRIVALS);
  const routing = stream(scenario.seed, ROUTING);
  const network = stream(scenario.seed, NETWORK);
  const serviceMs = logNormal(stream(scenario.seed, SERVICE), medianMs, p99Ms);

  const agenda = new Agenda<Action>();
  const events: TimelineEvent[] = [];
  const regions = createRegions(stack.regions, loadBalancer, routing);
  const nodes = regions.flatMap((region) => region.nodes);
  const regionOfNode = regions.flatMap((r) => r.nodes.map(() => r.id));
  const targetCount = regions.reduce((sum, r) => sum + r.targets.length, 0);
  const groupCount = clients.length;
  const nodeCount = nodes.length;

  const failures = [...scenario.failures].sort((a, b) => a.at - b.at);
  const hits = (failure: Failure, target: number) =>
    failure.kind === "crash"
      ? failure.targets.includes(target)
      : (regions[failure.region] as RegionState).targets.includes(target);
  const targets = Array.from({ length: targetCount }, (_, index) => {
    const own = failures
      .filter((failure) => hits(failure, index))
      .map(
        (failure): Window => ({
          at: failure.at,
          until: failure.until,
          mode: failure.kind === "crash" ? failure.mode : "hang",
        }),
      );
    const target = new Target(keptSlots, keptQueue, [...own]);
    for (const { at, until } of own) {
      agenda.add(at, () => target.fail());
      if (until !== undefined) agenda.add(until, (now) => target.recover(now));
    }
    return target;
  });
  for (const failure of failures) {
    if (failure.kind !== "regionLoss") continue;
    const lost = (regions[failure.region] as RegionState).nodes;
    const set = (down: boolean) => () => {
      for (const node of lost) node.down = down;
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
    const settle = (at: number) => {
      const up = region.healthy;
      // The region failed again in the meantime, so a later call decides.
      if (up && at < (healthySince[region.id] as number) + returnDelay) return;
      if (!globalRouting.set(region.id, up)) return;
      const setting = up ? "HealthyThresholdCount" : "UnhealthyThresholdCount";
      events.push({
        at,
        kind: up ? "endpointHealthy" : "endpointUnhealthy",
        region: region.id,
        node: null,
        target: null,
        setting,
        value: healthCheck[setting],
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
  ): void {
    const target = targets[index] as Target;
    const limit = now + healthCheck.HealthCheckTimeoutSeconds;
    const hold = serviceTime * probeHold;
    const end = target.attempt(now, serviceTime, hold, limit, limit);
    const passed = target.reason === null;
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
    for (const checker of region.checkers) {
      for (const index of region.targets) {
        repeat(healthCheck.HealthCheckIntervalSeconds, checks, (now) =>
          checkTarget(now, checker, index, checkMs() / 1000),
        );
      }
    }
    if (global?.type !== "Route53") continue;
    const record = new RecordHealth(region, global);
    const { responseTimeout } = global;
    const probes = stream(scenario.seed, RECORD_CHECKS + region.id);
    const probeMs = logNormal(probes, medianMs, p99Ms);
    for (let checker = 0; checker < global.checkers; checker++) {
      repeat(global.RequestInterval, probes, (now) => {
        const { answer } = region;
        const node = answer[Math.floor(probes() * answer.length)] as Node;
        const time = probeMs() / 1000;
        let end = now + global.connectTimeout;
        let passed = false;
        if (!node.down) {
          const index = pickTarget(node, algorithm, now, probes);
          const target = targets[index] as Target;
          const answerBy = now + responseTimeout;
          // An ALB accepts the connection itself. An NLB passes it through.
          const connectBy = loadBalancer.type === "ALB" ? answerBy : end;
          end = target.attempt(
            now,
            time,
            time * probeHold,
            connectBy,
            answerBy,
          );
          passed = target.reason === null;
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
  };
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
    // An accelerator has fixed addresses, so nothing about it is cached.
    const reachable =
      global?.type === "GlobalAccelerator"
        ? (regions[globalRouting.choice[group] as number] as RegionState).answer
        : caches.resolve(group, client, now);
    const node = reachable[Math.floor(routing() * reachable.length)] as Node;
    const step = Math.floor(now);
    const first = (step * groupCount + group) * nodeCount + node.id;
    toNodes.sent[first] = (toNodes.sent[first] as number) + 1;

    const index = pickTarget(node, algorithm, now, routing);
    const second = (step * nodeCount + node.id) * targetCount + index;
    toTargets.sent[second] = (toTargets.sent[second] as number) + 1;

    const target = targets[index] as Target;
    const end = target.attempt(
      now,
      serviceTime,
      serviceTime * requestHold,
      now + connectTimeout,
      now + idleTimeout,
    );
    if (algorithm === "least_outstanding_requests") {
      push(node.open[index] as number[], end);
    }
    const { reason } = target;
    if (reason === null) {
      const region = regionOfNode[node.id] as number;
      const roundTrip = (roundTrips[group] as number[])[region] as number;
      latencies.add((end - now) * 1000 + roundTrip * jitter);
    } else {
      toNodes.failed[first] = (toNodes.failed[first] as number) + 1;
      toTargets.failed[second] = (toTargets.failed[second] as number) + 1;
      const steps = failedPerStep[reason];
      steps[step] = (steps[step] as number) + 1;
    }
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
      // What is left is spread evenly, so it also picks the client.
      const share = Math.min(left / (rates[group] as number), 1 - 1e-9);
      const client = Math.floor(share * CLIENTS_PER_GROUP);
      request(now, group, client, serviceMs() / 1000);
      arrival -= ln(arrivals()) / rate;
      continue;
    }
    agenda.take()?.(now);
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
  // Overload can change routing at the same time, so look only for changes
  // about what failed.
  const change = events.find(
    (event) =>
      event.kind !== "probeFailed" &&
      failures.some(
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
