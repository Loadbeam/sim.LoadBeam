import { expect, test } from "vitest";
import { GlobalRouting, RecordHealth } from "../../src/engine/global.ts";
import { createRegions } from "../../src/engine/load-balancer.ts";
import { stream } from "../../src/engine/random.ts";
import { simulate } from "../../src/engine/simulate.ts";
import type {
  RegionLoss,
  Result,
  Stack,
  TimelineEvent,
} from "../../src/engine/types.ts";
import { CERTIFICATE_BEHAVIOUR } from "../../src/vendors/aws-acm.ts";
import { ALB_BEHAVIOUR } from "../../src/vendors/aws-alb.ts";
import {
  GLOBAL_ACCELERATOR_DEFAULTS as ACCELERATOR,
  GLOBAL_ACCELERATOR_BEHAVIOUR,
} from "../../src/vendors/aws-global-accelerator.ts";
import { NLB_BEHAVIOUR, NLB_DEFAULTS } from "../../src/vendors/aws-nlb.ts";
import { BILLING } from "../../src/vendors/aws-pricing.ts";
import {
  ROUTE53_DEFAULTS as ROUTE53,
  ROUTE53_BEHAVIOUR,
} from "../../src/vendors/aws-route53.ts";
import {
  all,
  CRASH,
  EAST,
  kinds,
  region,
  SEEDS,
  scenario,
  stack,
  sum,
  WEST,
} from "./fixtures.ts";

const LOSS: RegionLoss = { kind: "regionLoss", region: 0, at: 60 };
const HALF = { count: 1, percentage: 50 };
const TWO_REGIONS = [region("us-east-1", 5, 5), region("us-west-2", 5, 5)];
const across = (global: Stack["global"], change: Partial<Stack> = {}) =>
  stack({}, { global, regions: TWO_REGIONS, ...change });

/** Requests or failures into some nodes, for each second of the run. */
function perSecond(
  { links: [link] }: Result,
  nodes: number[],
  what: "sent" | "failed" = "sent",
): number[] {
  if (!link) throw new Error("missing link");
  const seconds = Array<number>(link.sent.length / link.from / link.to).fill(0);
  link[what].forEach((n, i) => {
    const second = Math.floor(i / (link.from * link.to));
    if (nodes.includes(i % link.to))
      seconds[second] = (seconds[second] ?? 0) + n;
  });
  return seconds;
}

test("4: without cross-zone, an NLB overloads the small zone", () => {
  const { perTarget } = simulate(
    scenario({ failures: [] }),
    stack(NLB_DEFAULTS, { regions: [region("us-east-1", 2, 8)] }),
  );
  const small = sum(perTarget.slice(0, 2)) / 2;
  const large = sum(perTarget.slice(2)) / 8;
  expect(Math.abs(small / large / 4 - 1)).toBeLessThan(0.05);
});

test("5: with cross-zone, every target gets the same", () => {
  const { perTarget } = simulate(
    scenario({ failures: [] }),
    stack(
      { ...NLB_DEFAULTS, crossZone: true },
      { regions: [region("us-east-1", 2, 8)] },
    ),
  );
  const mean = sum(perTarget) / 10;
  for (const n of perTarget) expect(Math.abs(n / mean - 1)).toBeLessThan(0.05);
});

// A checker's third failure comes 60 to 90 s after the loss, plus the 4 s
// connect timeout. Clients may keep the old answer for another 60 s.
test.each(SEEDS)("6: Route 53 moves clients in time, seed %i", (seed) => {
  const result = simulate(
    scenario({ seed, failures: [LOSS] }),
    across(ROUTE53),
  );
  const withdrawn = kinds(result, "recordWithdrawn").find(
    (event) => event.node === null,
  );
  expect(withdrawn).toMatchObject({
    region: 0,
    setting: "FailureThreshold",
    value: 3,
  });
  const after = (withdrawn?.at ?? 0) - 60;
  expect(after).toBeGreaterThanOrEqual(60);
  expect(after).toBeLessThanOrEqual(95);
  const east = perSecond(result, [0, 1]);
  expect(sum(east.slice(60, 120))).toBeGreaterThan(0);
  expect(sum(east.slice(60 + 155))).toBe(0);
  expect(sum(perSecond(result, [2, 3], "failed"))).toBe(0);
  expect(result.timeToDetection).toBeLessThanOrEqual(after);
});

// Each region runs at 70%. Half of the lost region's clients are nearer to one
// survivor and half to the other, so each takes 35% more: 105%.
test("7: losing one of three regions puts the others over capacity", () => {
  const names = ["us-east-1", "us-west-2", "eu-west-1"];
  const clients = names.flatMap((home) =>
    names
      .filter((name) => name !== home)
      .map((second) => ({
        name: `${home}, then ${second}`,
        // 10 targets with 10 slots at 100 ms serve 1,000 requests/s a region.
        requestsPerSecond: 350,
        roundTripMs: Object.fromEntries(
          names.map((name) => [
            name,
            name === home ? 10 : name === second ? 50 : 90,
          ]),
        ),
      })),
  );
  const result = simulate(
    scenario({ clients, failures: [LOSS] }),
    across(ACCELERATOR, {
      regions: names.map((name) => region(name, 5, 5)),
      target: { slots: 10, queue: 500, medianMs: 100, p99Ms: 100 },
    }),
  );
  const moved = kinds(result, "endpointUnhealthy")[0]?.at ?? 0;
  const from = Math.ceil(moved);
  for (const nodes of [
    [2, 3],
    [4, 5],
  ]) {
    const load = (start: number, end: number) =>
      sum(perSecond(result, nodes).slice(start, end)) /
      (end - start) /
      result.sampleRatio /
      1000;
    expect(load(0, 60)).toBeCloseTo(0.7, 1);
    expect(Math.abs(load(from, from + 20) - 1.05)).toBeLessThan(0.03);
  }
});

const thresholds = { unhealthy_state_routing: HALF, dns_failover: HALF };
const crashed = (count: number) =>
  simulate(
    scenario({
      failures: [
        { ...CRASH, targets: Array.from({ length: count }, (_, i) => i) },
      ],
    }),
    stack(thresholds),
  );
const lateErrorRate = (result: Result) =>
  sum(perSecond(result, [0, 1], "failed").slice(130)) /
  sum(perSecond(result, [0, 1]).slice(130));

test("8: with 6 of 10 targets down, routing failover uses dead targets", () => {
  const result = crashed(6);
  const entered = kinds(result, "routingFailoverEntered");
  expect(entered.map((event) => event.node).sort()).toEqual([0, 1]);
  expect(entered[0]).toMatchObject({
    setting: "unhealthy_state_routing.minimum_healthy_targets.percentage",
    value: 50,
  });
  expect(Math.abs(lateErrorRate(result) - 0.6)).toBeLessThan(0.02);
});

test("9: with 4 of 10 targets down, there is no routing failover", () => {
  const result = crashed(4);
  expect(kinds(result, "routingFailoverEntered")).toHaveLength(0);
  expect(lateErrorRate(result)).toBe(0);
});

test("exactly 50% healthy still meets a 50% threshold", () => {
  expect(kinds(crashed(5), "routingFailoverEntered")).toHaveLength(0);
});

// Three checkers of 16 are 18.75%, which is above 18%. Two are 12.5%.
test("Route 53 withdraws a record at 18% of checkers, not at half", () => {
  const on = across(ROUTE53);
  const [main] = createRegions(on.regions, on.loadBalancer, stream(1, 1));
  if (!main) throw new Error("missing region");
  const { clients } = scenario();
  const routing = new GlobalRouting(on, clients);
  const record = new RecordHealth(main, ROUTE53);
  const events: TimelineEvent[] = [];
  const fail = (checker: number) => {
    for (let i = 0; i < 3; i++)
      record.judge(checker, false, 0, routing, events);
  };
  for (let checker = 0; checker < 13; checker++) fail(checker);
  expect(routing.choice).toEqual([0, 0]);
  fail(13);
  expect(routing.choice).toEqual([1, 1]);
  expect(events).toHaveLength(1);
});

test("14: the DNS threshold cannot be below the routing threshold", () => {
  const dns_failover = { count: 1, percentage: 40 };
  expect(() =>
    simulate(scenario(), stack({ ...thresholds, dns_failover })),
  ).toThrow(
    "dns_failover.minimum_healthy_targets.percentage (40) must be at least unhealthy_state_routing.minimum_healthy_targets.percentage (50).",
  );
});

// Both checks of the zone's last target fail within 60 s, then clients keep
// the zone's address for up to 60 s more.
test("an NLB zone with no healthy target leaves DNS", () => {
  const result = simulate(
    scenario({ failures: [{ ...CRASH, targets: [0, 1] }] }),
    stack(NLB_DEFAULTS, { regions: [region("us-east-1", 2, 8)] }),
  );
  const [withdrawn] = kinds(result, "recordWithdrawn");
  expect(withdrawn).toMatchObject({
    node: 0,
    setting: "dns_failover.minimum_healthy_targets.count",
  });
  expect((withdrawn?.at ?? 0) - 60).toBeLessThanOrEqual(60);
  const zoneA = perSecond(result, [0]);
  expect(sum(zoneA.slice(60, 100))).toBeGreaterThan(0);
  expect(sum(zoneA.slice(Math.ceil(withdrawn?.at ?? 0) + 60))).toBe(0);
  expect(kinds(result, "failOpenEntered")).toHaveLength(1);
});

test("NLB nodes remove a target together, ALB nodes do not", () => {
  const crossZone = simulate(
    scenario(),
    stack({ ...NLB_DEFAULTS, crossZone: true }),
  );
  expect(kinds(crossZone, "targetRemoved").map((e) => e.node)).toEqual([null]);
  expect(kinds(simulate(scenario(), stack()), "targetRemoved")).toHaveLength(2);
});

// A silent target takes 35 to 65 s to fail both checks. Nothing is cached, so
// every client moves at that moment, and returns 30 s after the region does.
test.each(SEEDS)(
  "Global Accelerator moves everyone at once, seed %i",
  (seed) => {
    const result = simulate(
      scenario({ seed, duration: 500, failures: [{ ...LOSS, until: 200 }] }),
      across(ACCELERATOR),
    );
    const left = kinds(result, "endpointUnhealthy")[0]?.at ?? 0;
    expect(left - 60).toBeGreaterThanOrEqual(35);
    expect(left - 60).toBeLessThanOrEqual(65);
    expect(result.timeToRecovery).toBeLessThanOrEqual(Math.ceil(left) - 60);
    const back = kinds(result, "endpointHealthy")[0]?.at ?? 0;
    // Five passing checks take 120 to 150 s, then the 30 s return delay.
    expect(back - 200).toBeGreaterThanOrEqual(150);
    expect(back - 200).toBeLessThanOrEqual(181);
    const east = perSecond(result, [0, 1]);
    expect(sum(east.slice(Math.ceil(left), Math.floor(back)))).toBe(0);
    expect(sum(east.slice(Math.ceil(back)))).toBeGreaterThan(0);
  },
);

test("clients that ignore the TTL never leave the lost region", () => {
  const result = simulate(
    scenario({ failures: [LOSS], ignoresTtl: 0.2 }),
    across(ROUTE53),
  );
  const late = sum(perSecond(result, [0, 1]).slice(220));
  const total = sum(perSecond(result, [0, 1, 2, 3]).slice(220));
  expect(Math.abs(late / total - 0.2)).toBeLessThan(0.02);
  expect(result.timeToRecovery).toBeNull();
});

test("failover routing uses one region, and latency routing the nearest", () => {
  const share = (global: Stack["global"]) => {
    const result = simulate(scenario({ failures: [] }), across(global));
    return sum(perSecond(result, [0, 1])) / result.requests;
  };
  expect(share(ROUTE53)).toBe(1);
  // Two thirds of requests come from US East.
  expect(share({ ...ROUTE53, policy: "latency" })).toBeCloseTo(2 / 3, 2);
  expect(share(ACCELERATOR)).toBeCloseTo(2 / 3, 2);
});

test("with both regions lost, Route 53 returns the primary", () => {
  const result = simulate(
    scenario({ failures: [LOSS, { ...LOSS, region: 1 }] }),
    across(ROUTE53),
  );
  expect(sum(perSecond(result, [2, 3]).slice(280))).toBe(0);
});

test("2: every stack gets the same arrivals", () => {
  const arrivals = (on: Stack) => {
    const { links, requests } = simulate(scenario(), on);
    const nodes = Array.from({ length: links[0]?.to ?? 0 }, (_, i) => i);
    return [requests, perSecond({ links } as Result, nodes)];
  };
  const one = arrivals(stack());
  expect(arrivals(across(ROUTE53))).toEqual(one);
  expect(arrivals(across(ACCELERATOR))).toEqual(one);
  expect(arrivals(stack(NLB_DEFAULTS))).toEqual(one);
});

test("latency includes the trip to the region", () => {
  const p50 = (roundTripMs: Record<string, number>) =>
    simulate(
      scenario({
        clients: [{ name: "All", requestsPerSecond: 300, roundTripMs }],
        failures: [],
      }),
      stack({}, { target: { slots: 10, queue: 50, medianMs: 50, p99Ms: 50 } }),
    ).latencyMs?.p50 ?? 0;
  // Jitter adds up to 10%, so the median trip is 5% over the table.
  expect(p50(EAST) / (50 + 10.5)).toBeCloseTo(1, 1);
  expect(p50(WEST) / (50 + 73.5)).toBeCloseTo(1, 1);
});

test.each<[string, Stack]>([
  [
    "More than one region needs Route 53 or Global Accelerator in front.",
    across(null),
  ],
  [
    "Route 53 failover routing has one primary and one secondary region, not 3.",
    across(ROUTE53, { regions: [...TWO_REGIONS, region("eu-west-1", 5)] }),
  ],
  [
    "Targets in us-east-1b must be a whole number from 1 to 60, not 0.",
    stack(NLB_DEFAULTS, { regions: [region("us-east-1", 2, 0)] }),
  ],
  [
    "Round trip from US East to ap-south-1 must be a number from 0 to 2000",
    stack({}, { regions: [region("ap-south-1", 5)] }),
  ],
  [
    "RequestInterval must be 10 or 30, not 20.",
    across({ ...ROUTE53, RequestInterval: 20 }),
  ],
  [
    "An NLB cannot use round_robin.",
    stack({ ...NLB_DEFAULTS, algorithm: "round_robin" }),
  ],
  ["An ALB cannot use flow_hash.", stack({ algorithm: "flow_hash" })],
])("rejects: %s", (message, on) => {
  expect(() => simulate(scenario(), on)).toThrow(message);
});

test("every rule has an AWS source and a date", () => {
  const rules = [
    ...BILLING,
    ...CERTIFICATE_BEHAVIOUR,
    ...ALB_BEHAVIOUR,
    ...NLB_BEHAVIOUR,
    ...ROUTE53_BEHAVIOUR,
    ...GLOBAL_ACCELERATOR_BEHAVIOUR,
  ];
  for (const { source, checkedOn } of rules) {
    expect(source).toMatch(/^https:\/\/(docs\.)?aws\.amazon\.com\//);
    expect(checkedOn).toMatch(/^\d{4}-\d\d-\d\d$/);
  }
});

test("speed: 14 full runs across two regions finish within 2 s", () => {
  const busy = scenario({ clients: all(1000), failures: [LOSS] });
  const on = across(ROUTE53, {
    target: { slots: 20, queue: 100, medianMs: 50, p99Ms: 400 },
  });
  simulate(busy, on);
  const started = performance.now();
  for (let i = 0; i < 14; i++) simulate(busy, on);
  expect(performance.now() - started).toBeLessThan(2000);
}, 20_000);

test("thresholds: breaching the count alone is enough", () => {
  const both = { count: 5, percentage: 10 };
  const result = simulate(
    scenario({ failures: [{ ...CRASH, targets: [0, 1, 2, 3, 4, 5] }] }),
    stack({ unhealthy_state_routing: both, dns_failover: both }),
  );
  expect(kinds(result, "routingFailoverEntered")[0]).toMatchObject({
    setting: "unhealthy_state_routing.minimum_healthy_targets.count",
    value: 5,
  });
});

test("an ALB without cross-zone reports only targets its node uses", () => {
  const result = simulate(scenario(), stack({ crossZone: false }));
  expect(kinds(result, "targetRemoved").map((event) => event.node)).toEqual([
    0,
  ]);
});

// Route 53 needs three failures at 10 s, so 20 to 30 s. The ALB needs 30 to 60.
test("detection counts Route 53 when every target crashes", () => {
  const targets = Array.from({ length: 10 }, (_, i) => i);
  const result = simulate(
    scenario({ failures: [{ ...CRASH, targets }] }),
    across({ ...ROUTE53, RequestInterval: 10 }),
  );
  expect(result.timeToDetection).toBeLessThan(30);
  expect(kinds(result, "recordWithdrawn")[0]?.at).toBe(
    (result.timeToDetection ?? 0) + 60,
  );
});

test("a relapse restarts Global Accelerator's return delay", () => {
  const quick = { ...NLB_DEFAULTS, crossZone: true };
  quick.healthCheck = {
    HealthCheckIntervalSeconds: 5,
    HealthCheckTimeoutSeconds: 2,
    UnhealthyThresholdCount: 2,
    HealthyThresholdCount: 2,
  };
  const result = simulate(
    scenario({
      clients: all(50),
      failures: [
        { ...CRASH, until: 100 },
        { ...CRASH, at: 112, until: 125 },
      ],
    }),
    stack(quick, {
      global: ACCELERATOR,
      regions: [region("us-east-1", 1), region("us-west-2", 1)],
    }),
  );
  const returns = kinds(result, "targetReturned");
  expect(returns).toHaveLength(2);
  const healthy = kinds(result, "endpointHealthy");
  expect(healthy).toHaveLength(1);
  expect(healthy[0]?.at).toBeCloseTo((returns[1]?.at ?? 0) + 30, 6);
});

// The fourth region is healthy, but only the three nearest are tried.
test.each([3, 4])("with %i regions, the accelerator fails open", (count) => {
  const names = ["us-east-1", "us-west-2", "eu-west-1", "ap-south-1"];
  const result = simulate(
    scenario({
      clients: [
        {
          name: "All",
          requestsPerSecond: 300,
          roundTripMs: Object.fromEntries(names.map((name, i) => [name, i])),
        },
      ],
      failures: [0, 1, 2].map((lost) => ({ ...LOSS, region: lost })),
    }),
    across(ACCELERATOR, {
      regions: names.slice(0, count).map((name) => region(name, 2)),
    }),
  );
  expect(sum(perSecond(result, [0]).slice(200))).toBe(
    sum(perSecond(result, [0, 1, 2, 3]).slice(200)),
  );
});

test("the global layer does not change when a region's targets are checked", () => {
  const removals = (global: Stack["global"]) =>
    kinds(
      simulate(
        scenario({ failures: [{ ...LOSS, region: 1 }] }),
        across(global),
      ),
      "targetRemoved",
    ).map((event) => event.at);
  expect(removals(ROUTE53)).toEqual(removals(ACCELERATOR));
});
