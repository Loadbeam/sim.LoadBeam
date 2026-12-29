import { bill, capacityUnits, type Usage } from "@loadbeam/engine/cost/bill.ts";
import { type Prices, tiered } from "@loadbeam/engine/cost/prices.ts";
import { assess } from "@loadbeam/engine/engine/goal.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import type { Stack } from "@loadbeam/engine/engine/types.ts";
import { FAILURES } from "@loadbeam/engine/scenarios/failures.ts";
import { changes, suggestFix } from "@loadbeam/engine/scenarios/fixes.ts";
import { GLOBAL_ACCELERATOR_DEFAULTS } from "@loadbeam/engine/vendors/aws-global-accelerator.ts";
import { NLB_DEFAULTS } from "@loadbeam/engine/vendors/aws-nlb.ts";
import { ROUTE53_DEFAULTS } from "@loadbeam/engine/vendors/aws-route53.ts";
import { expect, test } from "vitest";
import { EAST, region, scenario, stack } from "./fixtures.ts";

/** The fixtures send 300 requests a second, peak or not. */
const NORMAL = 300;

// Test values. Real prices come from AWS's price list.
const here = {
  instances: { "m7g.large": 0.08 },
  ALB: { hour: 0.0225, unit: 0.008 },
  NLB: { hour: 0.0225, unit: 0.006 },
  dataOut: [
    { upTo: 10_240, price: 0.09 },
    { upTo: null, price: 0.085 },
  ],
  acceleratorPremium: { "North America": 0.015, Australia: 0.105 },
};
const PRICES: Prices = {
  checkedOn: "2026-12-19",
  regions: { "us-east-1": here, "us-west-2": here },
  freeDataOut: 100,
  acceleratorHour: 0.025,
  route53: {
    hostedZone: 0.5,
    healthChecks: [
      { upTo: 50, price: 0 },
      { upTo: null, price: 0.5 },
    ],
    healthCheckOption: 1,
    queries: [{ upTo: null, price: 0.4e-6 }],
    latencyQueries: [{ upTo: null, price: 0.6e-6 }],
  },
};
const usage = (change: Partial<Usage> = {}): Usage => ({
  clients: [
    {
      name: "All",
      requestsPerSecond: 230,
      roundTripMs: EAST,
      edge: "North America",
    },
  ],
  responseKb: 5,
  requestsPerConnection: 100,
  connectionSeconds: 60,
  resolvers: 1000,
  hours: 730,
  ...change,
});
const total = (on: Stack, change: Partial<Usage> = {}) =>
  bill(on, "m7g.large", usage(change), PRICES).total;
const part = (on: Stack, name: string, change: Partial<Usage> = {}) =>
  bill(on, "m7g.large", usage(change), PRICES)
    .lines.filter((line) => line.part === name)
    .reduce((sum, line) => sum + line.total, 0);
const TWO = [region("us-east-1", 5, 5), region("us-west-2", 5, 5)];

// AWS's ALB example 1: one new connection a second, each open for two minutes,
// and 1.08 GB an hour. 720 h * ($0.0225 + 1.08 * $0.008) = $22.42.
test("20: one ALB costs what AWS says in its own example", () => {
  const clients = [
    {
      name: "Example",
      requestsPerSecond: 5,
      roundTripMs: EAST,
      edge: "North America",
    },
  ];
  const cost = part(stack(), "loadBalancer", {
    clients,
    responseKb: (1.08 * 1024 * 1024) / 3600 / 5,
    requestsPerConnection: 5,
    connectionSeconds: 120,
    hours: 720,
  });
  expect(cost).toBeCloseTo(22.42, 2);
});

test("capacity units follow the largest dimension", () => {
  expect(capacityUnits("ALB", 50, 3000, 1)).toBe(2);
  expect(capacityUnits("ALB", 25, 9000, 1)).toBe(3);
  expect(capacityUnits("ALB", 25, 3000, 4)).toBe(4);
  expect(capacityUnits("NLB", 100, 3000, 1)).toBe(2);
});

test("21: the health check interval does not change the bill", () => {
  const { healthCheck } = stack().loadBalancer;
  const faster = { ...healthCheck, HealthCheckIntervalSeconds: 10 };
  expect(total(stack({ healthCheck: faster }))).toBe(total(stack()));
});

test("tiers fill one after another", () => {
  const { dataOut } = here;
  expect(tiered(dataOut, 0)).toBe(0);
  expect(tiered(dataOut, 10_240)).toBeCloseTo(921.6, 6);
  expect(tiered(dataOut, 11_240)).toBeCloseTo(921.6 + 85, 6);
});

// 230 requests/s * 5 KB * 730 h is 2,882.1 GB, of which 100 are free.
test("data out is paid after the free allowance, once for all regions", () => {
  const gb = (230 * 5 * 3600 * 730) / 1024 / 1024;
  expect(part(stack(), "dataOut")).toBeCloseTo((gb - 100) * 0.09, 6);
  const split = across(GLOBAL_ACCELERATOR_DEFAULTS);
  const west = { "us-east-1": 70, "us-west-2": 10 };
  const clients = [EAST, west].map((roundTripMs, i) => ({
    name: `Group ${i}`,
    requestsPerSecond: 115,
    roundTripMs,
    edge: "North America",
  }));
  expect(part(split, "dataOut", { clients })).toBeCloseTo((gb - 100) * 0.09, 6);
  expect(part(stack(), "dataOut", { responseKb: 0.1 })).toBe(0);
});

function across(global: Stack["global"]) {
  return stack({}, { global, regions: TWO });
}

test("Global Accelerator costs its fee and a premium by client location", () => {
  const gb = (230 * 5 * 3600 * 730) / 1024 / 1024;
  const on = across(GLOBAL_ACCELERATOR_DEFAULTS);
  expect(part(on, "accelerator")).toBeCloseTo(18.25 + gb * 0.015, 6);
  const [client] = usage().clients;
  if (!client) throw new Error("missing client");
  const clients = [{ ...client, edge: "Australia" }];
  expect(part(on, "accelerator", { clients })).toBeCloseTo(
    18.25 + gb * 0.105,
    6,
  );
});

// Two checks are within the free 50, and HTTPS on each costs $1. 1,000 resolvers asking every 60 s
// make 43.8 million queries at $0.40 a million.
test("Route 53 costs its zone, checks, options and queries", () => {
  expect(part(stack(), "dns")).toBe(0.5);
  expect(part(across(ROUTE53_DEFAULTS), "dns")).toBeCloseTo(2.5 + 17.52, 6);
  const fast = { ...ROUTE53_DEFAULTS, RequestInterval: 10 };
  expect(part(across(fast), "dns")).toBeCloseTo(4.5 + 17.52, 6);
  const latency = { ...ROUTE53_DEFAULTS, policy: "latency" as const };
  expect(part(across(latency), "dns")).toBeCloseTo(2.5 + 26.28, 6);
});

test("a missing price is an error, not a zero", () => {
  const elsewhere = stack({}, { regions: [region("eu-west-1", 5)] });
  expect(() => total(elsewhere)).toThrow("No prices for eu-west-1.");
  expect(() => bill(stack(), "m7g.huge", usage(), PRICES)).toThrow(
    "No price for m7g.huge in us-east-1.",
  );
});

// With 30 s checks, Global Accelerator needs up to 65 s to leave a region.
const GOAL = { recovery: 90, availability: 0.999 };
const question = (id: string, on: Stack, count = 1) => {
  const failure = FAILURES.find((preset) => preset.id === id);
  if (!failure) throw new Error(`missing failure ${id}`);
  return {
    stack: on,
    instanceType: "m7g.large",
    scenario: scenario({ duration: 420 }),
    build: (tested: Stack) => failure.build(tested, count),
    goal: GOAL,
    usage: usage(),
    prices: PRICES,
    spareRegion: "us-west-2",
    uniform: false,
  };
};
const small = { slots: 10, queue: 50, medianMs: 50, p99Ms: 200 };
const BROKEN: [string, string, Stack][] = [
  ["certificate", "certificate", stack({}, { certificate: "imported" })],
  ["region", "regions", stack()],
  ["region", "global", across(ROUTE53_DEFAULTS)],
  ["slow", "algorithm", stack()],
  [
    "surge",
    "targetsPerZone",
    stack({}, { regions: [region("us-east-1", 1, 1)], target: small }),
  ],
];

test.each(BROKEN)("17 and 22: %s is fixed by %s", (id, setting, on) => {
  const asked = question(id, on);
  const verdict = (tested: Stack, seed = 0) => {
    const given = {
      ...asked.scenario,
      seed: asked.scenario.seed + seed,
      failures: asked.build(tested),
    };
    return assess(simulate(given, tested), given, GOAL, NORMAL).met;
  };
  expect(verdict(on)).toBe(false);
  const fix = suggestFix(asked);
  expect(fix?.setting).toBe(setting);
  if (!fix) throw new Error("missing fix");
  expect(verdict(fix.stack)).toBe(true);
  expect(verdict(fix.stack, 1)).toBe(true);
  expect(verdict(fix.stack, 2)).toBe(true);
  expect(total(fix.stack) - total(on)).toBeCloseTo(fix.costChange, 9);
});

test("the suggestion is the cheapest change that works", () => {
  const asked = question("surge", BROKEN[4]?.[2] ?? stack());
  const fix = suggestFix(asked);
  const working = changes(asked.stack, "us-west-2").filter(({ stack: on }) => {
    const given = { ...asked.scenario, failures: asked.build(on) };
    return assess(simulate(given, on), given, GOAL, NORMAL).met;
  });
  expect(working.length).toBeGreaterThan(1);
  const cheapest = Math.min(...working.map((change) => total(change.stack)));
  expect(total(fix?.stack ?? asked.stack)).toBeCloseTo(cheapest, 9);
});

test("one change cannot lose a region and recover within 60 s", () => {
  const goal = { ...GOAL, recovery: 60 };
  expect(suggestFix({ ...question("region", stack()), goal })).toBeNull();
});

test("a failure that no single change fixes gets no suggestion", () => {
  const asked = question("region", stack());
  expect(suggestFix({ ...asked, spareRegion: null })).toBeNull();
});

const HALF = { count: 1, percentage: 50 };
test.each<[string, string, Stack, number, number?]>([
  // Six dead targets of ten get traffic for good while routing failover is on.
  [
    "target",
    "unhealthy_state_routing.minimum_healthy_targets.percentage",
    stack({ unhealthy_state_routing: HALF, dns_failover: HALF }),
    90,
    6,
  ],
  // Ten failed checks take up to 300 s.
  [
    "target",
    "UnhealthyThresholdCount",
    stack({
      healthCheck: {
        ...stack().loadBalancer.healthCheck,
        UnhealthyThresholdCount: 10,
      },
    }),
    75,
  ],
])("%s is fixed by %s", (id, setting, on, recovery, count) => {
  const asked = question(id, on, count);
  const fix = suggestFix({
    ...asked,
    goal: { ...GOAL, recovery },
    spareRegion: null,
  });
  expect(fix).toMatchObject({ setting, costChange: 0 });
});

test("a change without a price does not hide the others", () => {
  const imported = stack({}, { certificate: "imported" });
  const asked = question("certificate", imported);
  const prices = { ...PRICES, regions: { "us-east-1": here } };
  expect(suggestFix({ ...asked, prices })?.setting).toBe("certificate");
});

test("a short region can grow alone, and up to the limit", () => {
  const uneven = stack(
    {},
    {
      global: ROUTE53_DEFAULTS,
      regions: [region("us-east-1", 2), region("us-west-2", 2, 2, 2)],
    },
  );
  const grown = changes(uneven, null).find(
    (change) => change.setting === "zones" && change.region === "us-east-1",
  );
  expect(grown?.stack.regions.map(({ zones }) => zones.length)).toEqual([2, 3]);
  const full = stack({}, { regions: [region("us-east-1", 10, 10, 10)] });
  const sizes = changes(full, null)
    .filter((change) => change.setting === "targetsPerZone")
    .map((change) => change.to);
  expect(sizes).toEqual(["+1", "+2", "+4", "+8", "+10"]);
});

test("a second region keeps Route 53 if it is there already", () => {
  const second = (global: Stack["global"]) =>
    changes(stack({}, { global }), "us-west-2").find(
      (change) => change.setting === "regions",
    );
  expect(second(ROUTE53_DEFAULTS)?.stack.global?.type).toBe("Route53");
  expect(second(null)).toMatchObject({
    to: "2, behind Global Accelerator",
    region: "us-west-2",
  });
});

test("there are never more DNS queries than requests", () => {
  const [client] = usage().clients;
  if (!client) throw new Error("missing client");
  const clients = [{ ...client, requestsPerSecond: 1 }];
  const queries = 730 * 3600;
  expect(part(across(ROUTE53_DEFAULTS), "dns", { clients })).toBeCloseTo(
    2.5 + queries * 0.4e-6,
    6,
  );
});

test("every change it tries is one the engine accepts", () => {
  const stacks = [
    stack(),
    stack(NLB_DEFAULTS),
    across(ROUTE53_DEFAULTS),
    across(GLOBAL_ACCELERATOR_DEFAULTS),
    stack({}, { regions: [region("us-east-1", 30, 28)] }),
  ];
  for (const on of stacks) {
    const found = changes(on, "us-west-2");
    expect(found.length).toBeGreaterThan(0);
    for (const change of found) {
      expect(change.stack).not.toEqual(on);
      simulate(scenario({ duration: 5, failures: [] }), change.stack);
    }
  }
});
