import { expect, test } from "vitest";
import { timeToRecovery } from "../../src/engine/measure.ts";
import { simulate } from "../../src/engine/simulate.ts";
import type {
  Failure,
  LoadBalancer,
  Result,
  Scenario,
  Stack,
} from "../../src/engine/types.ts";
import { ALB_BEHAVIOUR, ALB_DEFAULTS } from "../../src/vendors/aws-alb.ts";

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const CRASH: Failure = { kind: "crash", targets: [0], mode: "refuse", at: 60 };

const scenario = (change: Partial<Scenario> = {}): Scenario => ({
  seed: 1,
  duration: 300,
  clients: [
    { name: "US East", requestsPerSecond: 200 },
    { name: "US West", requestsPerSecond: 100 },
  ],
  failures: [CRASH],
  ...change,
});

/** Ten targets in two zones at about 20% load. */
const stack = (
  loadBalancer: Partial<LoadBalancer> = {},
  change: Partial<Stack> = {},
): Stack => ({
  loadBalancer: { ...ALB_DEFAULTS, ...loadBalancer },
  zones: [
    { name: "us-east-1a", targets: 5 },
    { name: "us-east-1b", targets: 5 },
  ],
  target: { slots: 10, queue: 50, medianMs: 50, p99Ms: 200 },
  ...change,
});

const kinds = (result: Result, kind: string) =>
  result.events.filter((event) => event.kind === kind);
const sum = (values: ArrayLike<number>) =>
  Array.from(values).reduce((a, b) => a + b, 0);

test("1: the same scenario and seed give identical output", () => {
  expect(simulate(scenario(), stack())).toEqual(simulate(scenario(), stack()));
  expect(simulate(scenario({ seed: 2 }), stack()).requests).not.toBe(
    simulate(scenario(), stack()).requests,
  );
});

// Fixed on purpose. If this changes, old share links give new results, so
// raise ENGINE_VERSION together with these numbers.
test("1: the output is the same on every machine", () => {
  const { requests, failed, events, engineVersion } = simulate(
    scenario(),
    stack(),
  );
  expect({
    engineVersion,
    requests,
    failed,
    removedAt: kinds({ events } as Result, "targetRemoved").map((e) => e.at),
  }).toMatchInlineSnapshot(`
    {
      "engineVersion": 1,
      "failed": 1341,
      "removedAt": [
        98.48670231294818,
        110.73233741917647,
      ],
      "requests": 90187,
    }
  `);
});

test("2: changing only the algorithm leaves the arrivals alone", () => {
  const perSecond = (algorithm: LoadBalancer["algorithm"]) => {
    const [clients] = simulate(scenario(), stack({ algorithm })).links;
    const { sent, from, to } = clients ?? { sent: [], from: 0, to: 0 };
    const groups = Array<number>(sent.length / to).fill(0);
    Array.from(sent).forEach((n, i) => {
      const group = Math.floor(i / to);
      groups[group] = (groups[group] ?? 0) + n;
    });
    expect(from).toBe(2);
    return groups;
  };
  expect(perSecond("least_outstanding_requests")).toEqual(
    perSecond("round_robin"),
  );
});

// The first failing check comes 0 to 30 s after the crash, and the second,
// which removes the target, 30 s after that.
test.each(SEEDS)(
  "3: a crashed target leaves in 30 to 60 s, seed %i",
  (seed) => {
    const result = simulate(scenario({ seed }), stack());
    const removed = kinds(result, "targetRemoved");
    expect(removed.map((event) => event.node).sort()).toEqual([0, 1]);
    for (const event of removed) {
      expect(event).toMatchObject({
        target: 0,
        setting: "UnhealthyThresholdCount",
        value: 2,
      });
      expect(event.at - 60).toBeGreaterThanOrEqual(30);
      expect(event.at - 60).toBeLessThanOrEqual(60);
    }
    expect(result.timeToDetection).toBe((removed[0]?.at ?? 0) - 60);
    // One target in ten fails until the last node removes it.
    const last = removed.at(-1)?.at ?? 0;
    const after = result.failedPerStep.refused.slice(Math.ceil(last));
    expect(sum(after)).toBe(0);
    expect(result.timeToRecovery).toBeLessThanOrEqual(Math.ceil(last) - 60);
  },
);

// A host that never answers fails each check at the 5 s timeout.
test.each(SEEDS)("a silent host takes 35 to 65 s to leave, seed %i", (seed) => {
  const failures: Failure[] = [{ ...CRASH, mode: "hang" }];
  const result = simulate(scenario({ seed, failures }), stack());
  for (const { at } of kinds(result, "targetRemoved")) {
    expect(at - 60).toBeGreaterThanOrEqual(35);
    expect(at - 60).toBeLessThanOrEqual(65);
  }
  expect(result.failedByReason.refused).toBe(0);
  expect(result.failedByReason.timedOut).toBeGreaterThan(0);
});

// The first passing check comes 0 to 30 s after recovery, and the fifth 120 s
// after that. The check's own time adds under a second.
test.each(SEEDS)("10: a target returns after 120 to 150 s, seed %i", (seed) => {
  const failures = [{ ...CRASH, until: 150 }];
  const result = simulate(scenario({ seed, failures, duration: 400 }), stack());
  const returned = kinds(result, "targetReturned");
  expect(returned).toHaveLength(2);
  for (const event of returned) {
    expect(event).toMatchObject({ setting: "HealthyThresholdCount", value: 5 });
    expect(event.at - 150).toBeGreaterThanOrEqual(120);
    expect(event.at - 150).toBeLessThanOrEqual(151);
  }
});

test("11: with every target unhealthy, the ALB fails open", () => {
  const all = Array.from({ length: 10 }, (_, i) => i);
  const result = simulate(
    scenario({ failures: [{ ...CRASH, targets: all }] }),
    stack(),
  );
  const opened = kinds(result, "failOpenEntered");
  expect(opened.map((event) => event.node).sort()).toEqual([0, 1]);
  const [, toTargets] = result.links;
  const afterwards = (opened.at(-1)?.at ?? 0) + 1;
  const late = Array<number>(10).fill(0);
  toTargets?.sent.forEach((n, i) => {
    if (Math.floor(i / 20) > afterwards) late[i % 10] = (late[i % 10] ?? 0) + n;
  });
  const mean = sum(late) / 10;
  for (const n of late) expect(Math.abs(n / mean - 1)).toBeLessThan(0.02);
  expect(result.timeToRecovery).toBeNull();
});

test.each([
  ["a refused crash", scenario(), stack()],
  [
    "a silent host under least outstanding requests",
    scenario({ failures: [{ ...CRASH, mode: "hang", until: 100 }] }),
    stack({ algorithm: "least_outstanding_requests" }),
  ],
  [
    "overload",
    scenario({ clients: [{ name: "All", requestsPerSecond: 900 }] }),
    stack({}, { target: { slots: 2, queue: 5, medianMs: 50, p99Ms: 400 } }),
  ],
])("13: every request is accounted for with %s", (_, given, on) => {
  const result = simulate(given, on);
  expect(result.failed).toBeGreaterThan(0);
  expect(sum(Object.values(result.failedByReason))).toBe(result.failed);
  for (const link of result.links) {
    expect(sum(link.sent)).toBe(result.requests);
    expect(sum(link.failed)).toBe(result.failed);
  }
  // Second by second, what enters each node also leaves it.
  const [clients, targets] = result.links;
  if (!clients || !targets) throw new Error("missing links");
  for (let step = 0; step < given.duration; step++) {
    for (let node = 0; node < clients.to; node++) {
      let into = 0;
      for (let group = 0; group < clients.from; group++) {
        into +=
          clients.sent[(step * clients.from + group) * clients.to + node] ?? 0;
      }
      const start = (step * targets.from + node) * targets.to;
      expect(sum(targets.sent.slice(start, start + targets.to))).toBe(into);
    }
  }
});

// One slot, 100 ms per request and 2.5 requests/s is an M/D/1 queue at 25%
// load. Its wait stays under t with probability 0.75 * e^(2.5t) for t up to
// 100 ms, which reaches 95% at 94.6 ms. So p95 is 194.6 ms and p50 100 ms.
// The test runs it 60 times faster, which gives more samples and the same shape.
test("queueing matches theory", () => {
  const result = simulate(
    scenario({
      duration: 1200,
      clients: [{ name: "All", requestsPerSecond: 150 }],
      failures: [],
    }),
    stack(
      {},
      {
        zones: [{ name: "a", targets: 1 }],
        target: { slots: 1, queue: 100, medianMs: 100 / 60, p99Ms: 100 / 60 },
      },
    ),
  );
  expect((result.latencyMs?.p50 ?? 0) * 60).toBeCloseTo(100, -1);
  const p95 = (result.latencyMs?.p95 ?? 0) * 60;
  expect(Math.abs(p95 / 194.6 - 1)).toBeLessThan(0.02);
  expect(result.failed).toBe(0);
});

test("a health check waits behind real requests, so overload removes targets", () => {
  // About nine times more traffic than one slot can serve, and a queue that holds
  // well over five seconds of work.
  const result = simulate(
    scenario({ failures: [] }),
    stack({}, { target: { slots: 1, queue: 100, medianMs: 300, p99Ms: 400 } }),
  );
  expect(kinds(result, "targetRemoved").length).toBeGreaterThan(0);
  expect(result.failedByReason.targetFull).toBeGreaterThan(0);
});

test("a crashed target attracts traffic under least outstanding requests", () => {
  const failed = (algorithm: LoadBalancer["algorithm"]) =>
    simulate(scenario(), stack({ algorithm })).failed;
  expect(failed("least_outstanding_requests")).toBeGreaterThan(
    2 * failed("round_robin"),
  );
});

test("a sampled run agrees with a full one", () => {
  const busy = scenario({
    clients: [{ name: "All", requestsPerSecond: 3000 }],
  });
  const on = stack(
    {},
    { target: { slots: 100, queue: 200, medianMs: 50, p99Ms: 200 } },
  );
  const full = simulate(busy, on, Number.POSITIVE_INFINITY);
  const sampled = simulate(busy, on, 90_000);
  expect(full.sampleRatio).toBe(1);
  expect(sampled.sampleRatio).toBe(0.1);
  expect(sampled.requests / full.requests).toBeCloseTo(0.1, 2);
  expect(sampled.errorRate).toBeCloseTo(full.errorRate, 2);
  expect(sampled.timeToDetection).toBeCloseTo(full.timeToDetection ?? 0, 0);
});

test("2: sampling gives stacks of different sizes the same arrivals", () => {
  const busy = scenario({
    clients: [{ name: "All", requestsPerSecond: 2000 }],
  });
  const run = (slots: number) =>
    simulate(
      busy,
      stack({}, { target: { slots, queue: 50, medianMs: 10, p99Ms: 20 } }),
    );
  const [small, large] = [run(10), run(15)];
  expect(small.sampleRatio).toBe(0.5);
  expect(small.links[0]?.sent).toEqual(large.links[0]?.sent);
});

// 2,000 requests/s at 100 ms need 200 slots and there are 100, so half fail.
// The checks are too slow to remove a target, which would cost more capacity.
test.each([1, 0.3, 0.02])(
  "sampling %d of the traffic keeps capacity",
  (share) => {
    const result = simulate(
      scenario({
        clients: [{ name: "All", requestsPerSecond: 2000 }],
        failures: [],
      }),
      stack(
        {
          healthCheck: {
            ...ALB_DEFAULTS.healthCheck,
            HealthCheckIntervalSeconds: 300,
            UnhealthyThresholdCount: 10,
          },
        },
        { target: { slots: 10, queue: 50, medianMs: 100, p99Ms: 100 } },
      ),
      600_000 * share,
    );
    expect(Math.abs(result.errorRate - 0.5)).toBeLessThan(0.02);
  },
);

test("extreme but valid service times finish", () => {
  const result = simulate(
    scenario({
      duration: 1200,
      clients: [{ name: "All", requestsPerSecond: 250 }],
      failures: [],
    }),
    stack(
      {},
      { target: { slots: 10_000, queue: 100, medianMs: 0.1, p99Ms: 100_000 } },
    ),
  );
  expect(result.requests).toBeGreaterThan(0);
});

test("a total outage under thin traffic never counts as recovered", () => {
  const targets = Array.from({ length: 10 }, (_, i) => i);
  const result = simulate(
    scenario({
      duration: 1200,
      clients: [{ name: "All", requestsPerSecond: 0.1 }],
      failures: [{ ...CRASH, targets }],
    }),
    stack(),
  );
  expect(result.failed).toBeGreaterThan(0);
  expect(result.timeToRecovery).toBeNull();
});

test("detection ignores targets that overload removed", () => {
  const result = simulate(
    scenario({ failures: [{ ...CRASH, at: 50 }] }),
    stack({}, { target: { slots: 1, queue: 100, medianMs: 300, p99Ms: 400 } }),
  );
  const removed = kinds(result, "targetRemoved").filter(
    (event) => event.at >= 50,
  );
  expect(removed.some((event) => event.target !== 0)).toBe(true);
  expect(result.timeToDetection).toBe(
    (removed.find((event) => event.target === 0)?.at ?? 0) - 50,
  );
});

// Every request takes 5 s and the limit is 1 s. Only those sent in the last
// second before the crash hear the refusal before they time out.
test("a request that already timed out is not blamed on a later crash", () => {
  const result = simulate(
    scenario({ duration: 61 }),
    stack(
      { idleTimeout: 1 },
      { target: { slots: 1000, queue: 100, medianMs: 5000, p99Ms: 5000 } },
    ),
  );
  expect(sum(result.failedPerStep.refused.slice(0, 59))).toBe(0);
  expect(result.failedPerStep.refused[59]).toBeGreaterThan(0);
  expect(result.failedPerStep.timedOut[57]).toBeGreaterThan(0);
});

test("recovery needs 30 clean seconds", () => {
  const sent = Array<number>(100).fill(100);
  const failed = (bad: number[]) =>
    sent.map((_, i) => (bad.includes(i) ? 1 : 0));
  expect(timeToRecovery(sent, failed([10, 11, 12]), 10)).toBe(3);
  expect(timeToRecovery(sent, failed([10, 30]), 10)).toBe(21);
  expect(timeToRecovery(sent, failed([10, 71]), 10)).toBe(1);
  expect(timeToRecovery(sent, failed([10, 35, 60, 75]), 10)).toBeNull();
  // Requests at 10 s fail and nothing arrives again until 50 s.
  const gap = sent.map((n, i) => (i > 10 && i < 50 ? 0 : n));
  expect(timeToRecovery(gap, failed([10]), 10)).toBe(40);
  expect(timeToRecovery(gap, failed([]), 12)).toBe(0);
});

test.each<[string, Partial<Scenario>, Partial<LoadBalancer>, Partial<Stack>]>([
  [
    "Number of zones must be a whole number from 1 to 3, not 4.",
    {},
    {},
    { zones: ["a", "b", "c", "d"].map((name) => ({ name, targets: 1 })) },
  ],
  [
    "Number of targets must be a whole number from 1 to 60, not 61.",
    {},
    {},
    {
      zones: [
        { name: "a", targets: 30 },
        { name: "b", targets: 31 },
      ],
    },
  ],
  [
    "Duration in seconds must be a whole number from 1 to 1200, not 1201.",
    { duration: 1201 },
    {},
    {},
  ],
  [
    "Requests per second from US East must be a number from 0.1 to 1000000, not NaN.",
    { clients: [{ name: "US East", requestsPerSecond: Number.NaN }] },
    {},
    {},
  ],
  [
    "HealthCheckIntervalSeconds must be a whole number from 5 to 300, not 4.",
    {},
    {
      healthCheck: {
        ...ALB_DEFAULTS.healthCheck,
        HealthCheckIntervalSeconds: 4,
      },
    },
    {},
  ],
  [
    "Failed target must be a whole number from 0 to 9, not 10.",
    { failures: [{ ...CRASH, targets: [10] }] },
    {},
    {},
  ],
  [
    "Target 0 fails again at 70 s while it is still down.",
    {
      failures: [
        { ...CRASH, until: 80 },
        { ...CRASH, at: 70 },
      ],
    },
    {},
    {},
  ],
  [
    "HealthCheckTimeoutSeconds must be below HealthCheckIntervalSeconds",
    {},
    {
      healthCheck: {
        ...ALB_DEFAULTS.healthCheck,
        HealthCheckIntervalSeconds: 5,
      },
    },
    {},
  ],
])("rejects: %s", (message, change, balancer, on) => {
  expect(() => simulate(scenario(change), stack(balancer, on))).toThrow(
    message,
  );
});

test("every ALB rule has an AWS source and a date", () => {
  for (const { source, checkedOn } of ALB_BEHAVIOUR) {
    expect(source).toMatch(/^https:\/\/docs\.aws\.amazon\.com\//);
    expect(checkedOn).toMatch(/^\d{4}-\d\d-\d\d$/);
  }
});

// Section 4.3: seven failures on two stacks, each at the full 300,000 requests,
// within 2 s. One thread here; the interface will share the work between several.
test("speed: 14 full runs finish within 2 s", { timeout: 20_000 }, () => {
  const full = scenario({
    clients: [{ name: "All", requestsPerSecond: 1000 }],
  });
  const on = stack(
    {},
    { target: { slots: 20, queue: 100, medianMs: 50, p99Ms: 400 } },
  );
  simulate(full, on);
  const started = performance.now();
  for (let i = 0; i < 14; i++) simulate(full, on);
  expect(performance.now() - started).toBeLessThan(2000);
});
