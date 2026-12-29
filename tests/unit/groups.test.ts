import { bill } from "@loadbeam/engine/cost/bill.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import { InvalidScenario, LIMITS } from "@loadbeam/engine/engine/validate.ts";
import { DEFAULT_LOAD } from "@loadbeam/engine/scenarios/examples.ts";
import { FAILURES } from "@loadbeam/engine/scenarios/failures.ts";
import { changes } from "@loadbeam/engine/scenarios/fixes.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
  change,
  DEFAULT_SETUP,
  grouping,
  MOST_TARGETS,
} from "@loadbeam/engine/scenarios/setup.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { expect, test } from "vitest";

const two = change(DEFAULT_SETUP, {
  regions: [...DEFAULT_SETUP.regions, { id: "us-west-2", zones: 2 }],
});
const count = (on: ReturnType<typeof buildStack>) =>
  on.regions.flatMap((r) => r.zones).reduce((sum, z) => sum + z.targets, 0);

test("a stack that fits is simulated target by target, as before", () => {
  const on = buildStack(DEFAULT_SETUP);
  expect(on.represents).toBeUndefined();
  expect(count(on)).toBe(8);
  const full = change(two, { targetsPerZone: 15 });
  expect(buildStack(full).represents).toBeUndefined();
});

test("a big fleet becomes groups with the same capacity and cost", () => {
  const big = change(two, { targetsPerZone: 2000 });
  const on = buildStack(big);
  expect(count(on)).toBe(LIMITS.targets);
  expect(on.represents).toBeCloseTo(2000 / 15);
  // Same requests a second in all, in fewer, bigger targets.
  const small = buildStack(change(two, { targetsPerZone: 15, capacity: 220 }));
  const ratio = on.target.slots / small.target.slots;
  expect(ratio).toBeGreaterThan(130);
  expect(ratio).toBeLessThan(137);
  const usage = buildUsage(DEFAULT_LOAD);
  const [targets] = bill(on, big.instanceType, usage, AWS_PRICES).lines;
  const hours = targets?.items[0]?.quantity ?? 0;
  expect(hours).toBe((8000 / 2) * usage.hours);
});

test("the group size leaves room for what auto scaling may add", () => {
  const scaling = change(two, {
    targetsPerZone: 2000,
    scaling: true,
    maxPerZone: 2500,
  });
  const { perZone, maxPerZone, represents } = grouping(scaling);
  expect(perZone * 4).toBeLessThanOrEqual(LIMITS.targets);
  expect(maxPerZone * 4).toBeLessThanOrEqual(LIMITS.targets);
  expect(maxPerZone * represents).toBeLessThanOrEqual(2500);
  expect(maxPerZone).toBeGreaterThan(perZone);
});

test("the form stops at the most a stack may have", () => {
  const huge = change(two, { targetsPerZone: 5000, maxPerZone: 5000 });
  expect(huge.targetsPerZone * 4).toBeLessThanOrEqual(MOST_TARGETS);
  expect(huge.maxPerZone * 4).toBeLessThanOrEqual(MOST_TARGETS);
});

test("a big fleet with auto scaling runs, and launches in groups", () => {
  const big = change(DEFAULT_SETUP, {
    targetsPerZone: 500,
    scaling: true,
    maxPerZone: 1000,
    capacity: 10,
  });
  const on = buildStack(big);
  expect(on.represents).toBeGreaterThan(1);
  const surge = FAILURES.find(({ id }) => id === "surge");
  if (!surge) throw new Error("missing failure");
  const load = { ...DEFAULT_LOAD, peak: 3 };
  const result = simulate(
    { ...buildScenario(load), failures: surge.build(on) },
    on,
  );
  expect(result.events.some((e) => e.kind === "targetLaunched")).toBe(true);
});

test("a grouped fleet is not offered changes it can only make in groups", () => {
  const big = buildStack(change(DEFAULT_SETUP, { targetsPerZone: 400 }));
  const offered = changes(big, "us-west-2").map((one) => one.setting);
  expect(offered).not.toContain("targetsPerZone");
  expect(offered).not.toContain("zones");
  expect(offered).not.toContain("regions");
  expect(offered).toContain("HealthCheckIntervalSeconds");
});

test("the engine still refuses more simulated targets than it can run", () => {
  const on = buildStack(DEFAULT_SETUP);
  const tooMany = {
    ...on,
    regions: [
      {
        ...on.regions[0],
        name: "us-east-1",
        zones: [{ name: "a", targets: 61 }],
      },
    ],
  };
  expect(() => simulate(buildScenario(DEFAULT_LOAD), tooMany)).toThrow(
    InvalidScenario,
  );
});
