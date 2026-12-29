import { bill } from "@loadbeam/engine/cost/bill.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import { LIMITS } from "@loadbeam/engine/engine/validate.ts";
import {
  COUNTRIES,
  COUNTRY_IDS,
  worldwideShares,
} from "@loadbeam/engine/scenarios/countries.ts";
import { DEFAULT_LOAD, EXAMPLES } from "@loadbeam/engine/scenarios/examples.ts";
import { FAILURES } from "@loadbeam/engine/scenarios/failures.ts";
import { changes } from "@loadbeam/engine/scenarios/fixes.ts";
import {
  REGION_IDS,
  type RegionId,
  roundTripMs,
  spareRegion,
} from "@loadbeam/engine/scenarios/places.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
  change,
  changeFor,
  customerGroups,
  DEFAULT_SETUP,
  type Load,
  offeredTypes,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";
import { VCPUS } from "@loadbeam/engine/vendors/aws-instances.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { expect, test } from "vitest";

const at = (...list: [RegionId, number][]) =>
  list.map(([id, zones]) => ({ id, zones }));
const two = change(DEFAULT_SETUP, {
  regions: at(["us-east-1", 2], ["us-west-2", 2]),
  entry: "failover",
});

test("settings that depend on each other stay consistent", () => {
  expect(two.entry).toBe("failover");
  expect(change(DEFAULT_SETUP, { regions: two.regions }).entry).toBe(
    "failover",
  );
  expect(change(two, { regions: at(["us-east-1", 2]) }).entry).toBe("alias");
  const repeated = at(["us-east-1", 2], ["us-east-1", 3]);
  expect(change(two, { regions: repeated }).regions).toEqual(
    at(["us-east-1", 2]),
  );
  // Failover has one primary and one secondary, so three regions use latency.
  const three = [...two.regions, { id: "eu-west-1" as const, zones: 2 }];
  expect(change(two, { regions: three }).entry).toBe("latency");
  const five = at(
    ["us-east-1", 1],
    ["us-west-2", 1],
    ["eu-west-1", 1],
    ["ap-south-1", 1],
    ["sa-east-1", 1],
  );
  expect(change(two, { regions: five }).regions).toHaveLength(4);
  expect(change(DEFAULT_SETUP, { interval: 5 }).timeout).toBe(4);
  expect(change(two, { targetsPerZone: 5000 }).targetsPerZone).toBe(2500);
  const balanced = change(DEFAULT_SETUP, { balancer: "NLB" });
  expect(balanced).toMatchObject({
    algorithm: "flow_hash",
    crossZone: false,
    timeout: 10,
  });
  expect(
    change(DEFAULT_SETUP, { routingPercent: 60, dnsPercent: 20 }).dnsPercent,
  ).toBe(60);
});

// Slots are whole, so the speed must make up the difference.
test.each([10, 45, 220, 5000])(
  "a target serves %i requests a second",
  (capacity) => {
    const { slots, medianMs, p99Ms } = buildStack({
      ...DEFAULT_SETUP,
      capacity,
    }).target;
    const sigma = Math.log(p99Ms / medianMs) / 2.3263478740408408;
    const meanSeconds = (medianMs * Math.exp(sigma ** 2 / 2)) / 1000;
    expect(slots / meanSeconds / capacity).toBeCloseTo(1, 3);
  },
);

test("another instance type scales what a target serves with its vCPUs", () => {
  const typed = change(DEFAULT_SETUP, { capacity: 300 });
  const to = (instanceType: string) => change(typed, { instanceType }).capacity;
  expect(to("m7g.medium")).toBe(150);
  expect(to("m7g.2xlarge")).toBe(1200);
  expect(to("m7g.large")).toBe(300);
  // There and back is where it started, and a number given with it wins.
  const medium = change(typed, { instanceType: "m7g.medium" });
  expect(change(medium, { instanceType: "m7g.large" })).toEqual(typed);
  const both = { instanceType: "m7g.medium", capacity: 80 };
  expect(change(typed, both).capacity).toBe(80);
  expect(change(typed, { regions: at(["us-east-1", 3]) }).capacity).toBe(300);
});

test("two large serve what four medium do, but lose more with one", () => {
  const large = change(DEFAULT_SETUP, { targetsPerZone: 1 });
  const medium = change(large, {
    instanceType: "m7g.medium",
    targetsPerZone: 2,
  });
  const load: Load = {
    traffic: 300,
    split: "own",
    shares: [{ country: "us-east", share: 100 }],
    peak: 1,
    responseKb: 5,
  };
  const play = (setup: Setup, id: string) => {
    const on = buildStack(setup);
    const preset = FAILURES.find((one) => one.id === id);
    const failures = preset ? preset.build(on) : [];
    // Sampling rounds slots, which would blur the comparison.
    return simulate({ ...buildScenario(load), failures }, on, 1e6);
  };
  const [a, b] = [large, medium].map((one) => play(one, "surge").errorRate);
  expect(Math.abs((a ?? 0) - (b ?? 1))).toBeLessThan(0.02);
  expect(play(large, "target").timeToRecovery).toBeNull();
  expect(play(medium, "target").timeToRecovery).toBeLessThan(60);
});

test("every region has prices, and every priced type has a size", () => {
  expect(Object.keys(AWS_PRICES.regions).sort()).toEqual(
    [...REGION_IDS].sort(),
  );
  for (const { instances } of Object.values(AWS_PRICES.regions)) {
    for (const type of Object.keys(instances))
      expect(VCPUS[type]).toBeGreaterThan(0);
  }
});

test("every region and instance type on offer has a price", () => {
  for (const region of REGION_IDS) {
    const setup = change(DEFAULT_SETUP, {
      regions: at([region, 1], [spareRegion(region), 1]),
      entry: "accelerator",
    });
    const total = (load: Load, instanceType: string) =>
      bill(buildStack(setup), instanceType, buildUsage(load), AWS_PRICES).total;
    // Worldwide has a group for every area Global Accelerator prices.
    const everywhere: Load = { ...DEFAULT_LOAD, split: "worldwide" };
    for (const type of offeredTypes(setup)) {
      expect(total(everywhere, type)).toBeGreaterThan(0);
    }
    for (const country of COUNTRY_IDS) {
      const one: Load = { ...DEFAULT_LOAD, shares: [{ country, share: 100 }] };
      expect(total(one, setup.instanceType)).toBeGreaterThan(0);
    }
  }
});

test("round trips are short nearby and long across oceans", () => {
  expect(roundTripMs(COUNTRIES["us-east"].at, "us-east-1")).toBeLessThanOrEqual(
    10,
  );
  expect(
    roundTripMs(COUNTRIES["australia-east"].at, "us-east-1"),
  ).toBeGreaterThan(200);
  expect(spareRegion("us-east-1")).not.toBe("us-east-2");
});

// A suggestion is applied through the form, so both must mean the same stack.
test("every suggested change can be made in the form", () => {
  const setups: Setup[] = [
    change(DEFAULT_SETUP, { unhealthy: 5, routingPercent: 50, dnsPercent: 50 }),
    change(DEFAULT_SETUP, { balancer: "NLB" }),
    two,
    change(two, { entry: "accelerator" }),
    // More zones than the suggested second region has.
    change(DEFAULT_SETUP, {
      regions: at(["us-east-1", 6]),
      targetsPerZone: 3,
    }),
    // Different zones in each region.
    change(DEFAULT_SETUP, {
      regions: at(["us-east-1", 3], ["us-west-2", 1]),
      entry: "latency",
    }),
  ];
  const seen = new Set<string>();
  for (const setup of setups) {
    const spare = spareRegion(setup.regions[0]?.id ?? "us-east-1");
    for (const found of changes(buildStack(setup), spare, true)) {
      seen.add(found.setting);
      const applied = change(setup, changeFor(setup, found));
      expect(buildStack(applied), found.setting).toEqual(found.stack);
    }
  }
  expect(seen.size).toBe(13);
});

const LESSONS: Record<string, (today: number, proposed: number) => boolean> = {
  first: (today, proposed) => today > 0.8 && proposed < 0.2,
  dns: (today, proposed) => today > 2 * proposed,
  most: (today, proposed) => proposed > 4 * today,
  slow: (today, proposed) => today > 0.01 && proposed === 0,
};
test.each(EXAMPLES)("the example teaches its lesson: $label", (example) => {
  const failure = FAILURES.find(({ id }) => id === example.failure);
  if (!failure) throw new Error("missing failure");
  const lesson = LESSONS[example.id];
  for (const seed of [1, 2, 3, 4, 5]) {
    const [today, proposed] = [example.today, example.proposed].map((setup) => {
      const on = buildStack(setup);
      const given = { ...buildScenario(DEFAULT_LOAD), seed };
      const count = example.counts?.[example.failure as "target"] ?? 1;
      const failures = failure.build(on, count);
      return simulate({ ...given, failures }, on, 120_000).errorRate;
    });
    expect(lesson?.(today ?? 0, proposed ?? 0)).toBe(true);
  }
});

test("each region uses at most the zones AWS has there", () => {
  const big = change(DEFAULT_SETUP, {
    regions: at(["us-east-1", 6], ["ca-central-1", 6]),
  });
  expect(big.regions).toEqual(at(["us-east-1", 6], ["ca-central-1", 3]));
  expect(buildStack(big).regions.map(({ zones }) => zones.length)).toEqual([
    6, 3,
  ]);
});

test("a region without the instance type gets the closest one it offers", () => {
  const setup = DEFAULT_SETUP;
  for (const region of REGION_IDS) {
    const moved = change(setup, { regions: at([region, 1]) });
    if (offeredTypes(moved).length === 0) continue;
    expect(offeredTypes(moved)).toContain(moved.instanceType);
  }
});

test("the suggested second region never needs an opt-in", () => {
  expect(spareRegion("us-east-1")).toBe("us-west-2");
  for (const region of REGION_IDS) {
    expect(spareRegion(region)).not.toMatch(
      /^(?:(?:af|il|me|mx)-|ca-west|eu-south|eu-central-2)/,
    );
  }
});

test("any two regions share an instance type", () => {
  for (const region of REGION_IDS) {
    for (const second of REGION_IDS) {
      if (second === region) continue;
      const setup = { ...DEFAULT_SETUP, regions: at([region, 1], [second, 1]) };
      expect(
        offeredTypes(setup).length,
        `${region} and ${second}`,
      ).toBeGreaterThan(0);
    }
  }
});

test("worldwide shares follow internet users and add up to 100%", () => {
  const shares = worldwideShares();
  expect(shares).toHaveLength(COUNTRY_IDS.length);
  const total = shares.reduce((sum, { share }) => sum + share, 0);
  expect(total).toBeCloseTo(100, 6);
  expect(shares[0]?.country).toBe("india-north");
});

test("many countries are simulated in groups that keep their price area", () => {
  const load: Load = { ...DEFAULT_LOAD, split: "worldwide" };
  const groups = customerGroups(load);
  expect(groups.length).toBeLessThanOrEqual(LIMITS.clients);
  const rate = groups.reduce((sum, group) => sum + group.rate, 0);
  expect(rate).toBeCloseTo(load.traffic, 6);
  const edges = new Set(COUNTRY_IDS.map((id) => COUNTRIES[id].edge));
  expect(new Set(groups.map(({ edge }) => edge))).toEqual(edges);
  for (const group of groups) {
    for (const country of group.countries) {
      expect(COUNTRIES[country].edge).toBe(group.edge);
    }
  }
  expect(groups.flatMap(({ countries }) => countries)).toHaveLength(
    COUNTRY_IDS.length,
  );
});

test("a few countries are simulated one by one, shares in proportion", () => {
  const load: Load = {
    ...DEFAULT_LOAD,
    traffic: 900,
    shares: [
      { country: "japan", share: 20 },
      { country: "brazil", share: 10 },
      { country: "kenya", share: 0 },
    ],
  };
  expect(
    customerGroups(load).map(({ name, rate }) => [name, Math.round(rate)]),
  ).toEqual([
    ["Japan", 600],
    ["Brazil", 300],
  ]);
});

test("worldwide keeps far-apart parts of a country in their own groups", () => {
  const groups = customerGroups({ ...DEFAULT_LOAD, split: "worldwide" });
  const groupOf = (country: string) =>
    groups.findIndex(({ countries }) => countries.includes(country as never));
  expect(groupOf("us-east")).not.toBe(groupOf("us-west"));
  expect(groupOf("india-north")).not.toBe(groupOf("india-south"));
});

test("every group sends enough for the engine, even with little traffic", () => {
  for (const load of [
    { ...DEFAULT_LOAD, traffic: 1, split: "worldwide" as const },
    {
      ...DEFAULT_LOAD,
      traffic: 10,
      shares: [
        { country: "japan" as const, share: 100 },
        { country: "fiji" as const, share: 0.05 },
      ],
    },
  ]) {
    const groups = customerGroups(load);
    for (const { rate } of groups) expect(rate).toBeGreaterThanOrEqual(0.1);
    const rate = groups.reduce((sum, group) => sum + group.rate, 0);
    expect(rate).toBeCloseTo(load.traffic, 6);
  }
});

test("shares that are all 0 are spread evenly", () => {
  const groups = customerGroups({
    ...DEFAULT_LOAD,
    shares: [
      { country: "japan", share: 0 },
      { country: "brazil", share: 0 },
    ],
  });
  expect(groups.map(({ rate }) => rate)).toEqual([500, 500]);
});
