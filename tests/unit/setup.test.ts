import { expect, test } from "vitest";
import { bill } from "../../src/cost/bill.ts";
import { simulate } from "../../src/engine/simulate.ts";
import { DEFAULT_LOAD, EXAMPLES } from "../../src/scenarios/examples.ts";
import { FAILURES } from "../../src/scenarios/failures.ts";
import { changes } from "../../src/scenarios/fixes.ts";
import {
  LOCATION_IDS,
  REGION_IDS,
  roundTripMs,
  spareRegion,
} from "../../src/scenarios/places.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
  change,
  changeFor,
  changeToday,
  DEFAULT_SETUP,
  type Setup,
} from "../../src/scenarios/setup.ts";
import { AWS_PRICES } from "../../src/vendors/aws-prices.ts";

const two = change(DEFAULT_SETUP, { second: "us-west-2", entry: "failover" });

test("settings that depend on each other stay consistent", () => {
  expect(two.entry).toBe("failover");
  expect(change(DEFAULT_SETUP, { second: "us-west-2" }).entry).toBe("failover");
  expect(change(two, { second: "" }).entry).toBe("alias");
  expect(change(two, { second: "us-east-1" }).second).toBe("");
  expect(change(DEFAULT_SETUP, { interval: 5 }).timeout).toBe(4);
  expect(change(two, { targetsPerZone: 50 }).targetsPerZone).toBe(15);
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

test("Proposed follows Today except where it differs", () => {
  const proposed = change(DEFAULT_SETUP, { targetsPerZone: 6 });
  const next = changeToday(DEFAULT_SETUP, proposed, {
    targetsPerZone: 5,
    interval: 20,
  });
  expect(next.today).toMatchObject({ targetsPerZone: 5, interval: 20 });
  expect(next.proposed).toMatchObject({ targetsPerZone: 6, interval: 20 });
});

test("what Proposed follows never leaves it broken", () => {
  const least = change(DEFAULT_SETUP, {
    algorithm: "least_outstanding_requests",
    crossZone: false,
  });
  const network = changeToday(DEFAULT_SETUP, least, { balancer: "NLB" });
  expect(network.proposed).toMatchObject({
    balancer: "NLB",
    algorithm: "flow_hash",
    crossZone: false,
    timeout: 10,
  });
  const moved = changeToday(DEFAULT_SETUP, two, { region: "us-west-2" });
  expect(moved.proposed).toMatchObject({
    region: "us-west-2",
    second: "us-east-1",
    entry: "failover",
  });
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

test("every region and instance type on offer has a price", () => {
  for (const region of REGION_IDS) {
    const setup = change(DEFAULT_SETUP, {
      region,
      second: spareRegion(region),
      entry: "accelerator",
    });
    for (const location of LOCATION_IDS) {
      const load = { ...DEFAULT_LOAD, customers: [{ location, rate: 100 }] };
      const total = (instanceType: string) =>
        bill(buildStack(setup), instanceType, buildUsage(load), AWS_PRICES)
          .total;
      for (const type of Object.keys(
        AWS_PRICES.regions[region]?.instances ?? {},
      )) {
        expect(total(type)).toBeGreaterThan(0);
      }
    }
  }
});

test("round trips are short nearby and long across oceans", () => {
  expect(roundTripMs("us-east", "us-east-1")).toBeLessThanOrEqual(10);
  expect(roundTripMs("australia", "us-east-1")).toBeGreaterThan(200);
  expect(spareRegion("us-east-1")).not.toBe("us-east-2");
});

// A suggestion is applied through the form, so both must mean the same stack.
test("every suggested change can be made in the form", () => {
  const setups: Setup[] = [
    change(DEFAULT_SETUP, { unhealthy: 5, routingPercent: 50, dnsPercent: 50 }),
    change(DEFAULT_SETUP, { balancer: "NLB" }),
    two,
    change(two, { entry: "accelerator" }),
  ];
  const seen = new Set<string>();
  for (const setup of setups) {
    const spare = spareRegion(setup.region);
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
      return simulate({ ...given, failures: [failure.build(on)] }, on, 60_000)
        .errorRate;
    });
    expect(lesson?.(today ?? 0, proposed ?? 0)).toBe(true);
  }
});
