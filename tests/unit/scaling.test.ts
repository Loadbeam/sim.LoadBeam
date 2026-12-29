import { BREACHES, PERIOD } from "@loadbeam/engine/engine/scaling.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import type {
  AutoScaling,
  Failure,
  Stack,
} from "@loadbeam/engine/engine/types.ts";
import { InvalidScenario } from "@loadbeam/engine/engine/validate.ts";
import { expect, test } from "vitest";
import { all, kinds, region, scenario, stack, sum } from "./fixtures.ts";

const SCALING: AutoScaling = {
  maxPerZone: 10,
  TargetValue: 50,
  boot: 60,
  HealthCheckType: "ELB",
};
const scaled = (change: Partial<AutoScaling> = {}, more: Partial<Stack> = {}) =>
  stack({}, { autoScaling: { ...SCALING, ...change }, ...more });
/** Four times the fixtures' traffic: about 70% CPU on ten targets. */
const SURGE: Failure = { kind: "surge", factor: 4, at: 60 };
const run = (on: Stack, failures: Failure[], duration = 660) =>
  simulate(scenario({ duration, failures }), on);
/** Targets 10 and up are the ones auto scaling can launch. */
const launched = (result: ReturnType<typeof run>) =>
  kinds(result, "targetLaunched").map((event) => event.target);

test("a group at ease launches nothing, and a fixed stack has no spares", () => {
  const calm = run(scaled(), []);
  expect(launched(calm)).toEqual([]);
  expect(calm.perTarget.slice(10).every((sent) => sent === 0)).toBe(true);
  expect(run(stack(), []).perTarget).toHaveLength(10);
});

test("three minutes above the target launch enough to get under it", () => {
  const result = run(scaled(), [SURGE]);
  const first = kinds(result, "targetLaunched")[0];
  // The surge starts in the second minute, which is the first one above.
  expect(first?.at).toBe(PERIOD * (1 + BREACHES));
  expect(first?.setting).toBe("DesiredCapacity");
  const count = launched(result).length;
  expect(count).toBeGreaterThanOrEqual(3);
  expect(count).toBeLessThanOrEqual(6);
  // Launches alternate between zones, and each is checked before it serves.
  const zones = kinds(result, "targetLaunched").map((event) => event.node);
  expect(new Set(zones.slice(0, 2))).toEqual(new Set([0, 1]));
  const joined = kinds(result, "targetRegistered");
  expect(joined[0]?.at).toBe((first?.at ?? 0) + SCALING.boot);
  const back = kinds(result, "targetReturned").find(
    (event) => (event.target ?? 0) >= 10,
  );
  expect(back?.setting).toBe("Initial health check");
  for (const index of launched(result)) {
    expect(result.perTarget[index ?? -1]).toBeGreaterThan(0);
  }
});

test("a longer boot keeps new targets away for longer", () => {
  const quick = kinds(run(scaled({ boot: 30 }), [SURGE]), "targetRegistered");
  const slow = kinds(run(scaled({ boot: 200 }), [SURGE]), "targetRegistered");
  expect((slow[0]?.at ?? 0) - (quick[0]?.at ?? 0)).toBe(170);
});

test("it never runs more than the most per zone", () => {
  const result = run(scaled({ maxPerZone: 6 }), [
    { kind: "surge", factor: 2, at: 60 },
    {
      kind: "crash",
      targets: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      mode: "hang",
      at: 61,
    },
  ]);
  const zoneOf = (events: ReturnType<typeof kinds>) =>
    [0, 1].map((node) => events.filter((e) => e.node === node).length);
  const [ins, outs] = [
    zoneOf(kinds(result, "targetLaunched")),
    zoneOf(kinds(result, "targetTerminated")),
  ];
  // Five start in each zone.
  for (const zone of [0, 1]) {
    expect(5 + (ins[zone] ?? 0) - (outs[zone] ?? 0)).toBeLessThanOrEqual(6);
  }
  expect(launched(result).length).toBeGreaterThan(0);
});

test("EC2 checks replace an instance that is off, not a process that died", () => {
  const off: Failure = {
    kind: "crash",
    targets: [0],
    mode: "hang",
    off: true,
    at: 60,
  };
  const died: Failure = { kind: "crash", targets: [0], mode: "refuse", at: 60 };
  const ec2 = scaled({ HealthCheckType: "EC2" });
  const replaced = run(ec2, [off]);
  expect(kinds(replaced, "targetTerminated").map((e) => e.target)).toEqual([0]);
  // In the same zone, which has the fewest now.
  expect(kinds(replaced, "targetLaunched")[0]?.node).toBe(0);
  expect(kinds(run(ec2, [died]), "targetTerminated")).toEqual([]);
  // The load balancer finds the dead process, so ELB checks replace it too.
  const elb = run(scaled(), [died]);
  expect(kinds(elb, "targetTerminated").map((e) => e.target)).toEqual([0]);
});

test("a replacement stops the errors that a fixed stack keeps", () => {
  const most: Failure = {
    kind: "crash",
    targets: [0, 1, 2, 3, 5, 6, 7, 8],
    mode: "refuse",
    at: 60,
  };
  const on = { target: { slots: 4, queue: 20, medianMs: 50, p99Ms: 200 } };
  const fixed = run(stack({}, on), [most]);
  const scaling = run(scaled({}, on), [most]);
  expect(fixed.timeToRecovery).toBeNull();
  expect(scaling.timeToRecovery).not.toBeNull();
  expect(scaling.failed).toBeLessThan(fixed.failed / 2);
});

test("a lost zone gets nothing new, and the others take its share", () => {
  const lost = run(scaled(), [
    { kind: "zoneLoss", region: 0, zone: 0, at: 60 },
  ]);
  const zones = kinds(lost, "targetLaunched").map((event) => event.node);
  expect(zones.length).toBeGreaterThan(0);
  expect(zones.every((node) => node === 1)).toBe(true);
  // With no capacity there, a surge also launches only in the other zone.
  const full = run(scaled(), [
    SURGE,
    { kind: "noCapacity", region: 0, zone: 1, at: 0 },
  ]);
  const placed = kinds(full, "targetLaunched").map((event) => event.node);
  expect(placed.length).toBeGreaterThan(0);
  expect(placed.every((node) => node === 0)).toBe(true);
});

test("each region scales on its own", () => {
  const on = scaled(
    {},
    {
      global: { type: "GlobalAccelerator", returnDelay: 0 },
      regions: [region("us-east-1", 2, 2), region("us-west-2", 2, 2)],
    },
  );
  const lost = run(on, [
    { kind: "regionLoss", region: 0, at: 60 },
    { kind: "surge", factor: 2, at: 60 },
  ]);
  const where = kinds(lost, "targetLaunched").map((event) => event.region);
  expect(where.length).toBeGreaterThan(0);
  expect(where.every((one) => one === 1)).toBe(true);
});

test("the same scaling run gives the same bytes", () => {
  const [a, b] = [1, 2].map(() => run(scaled(), [SURGE]));
  expect(a?.events).toEqual(b?.events);
  expect(sum(a?.perTarget ?? [])).toBe(sum(b?.perTarget ?? []));
});

test("settings outside what AWS allows are refused", () => {
  const bad = (change: Partial<AutoScaling>) => () =>
    simulate(scenario({ clients: all(10) }), scaled(change));
  expect(bad({ maxPerZone: 4 })).toThrow(InvalidScenario);
  expect(bad({ maxPerZone: 31 })).toThrow(InvalidScenario);
  expect(bad({ TargetValue: 0 })).toThrow(InvalidScenario);
  expect(bad({ boot: -1 })).toThrow(InvalidScenario);
});

test("a launched target gets 300 s before ELB checks count against it", () => {
  const result = run(scaled(), [
    SURGE,
    { kind: "zoneLoss", region: 0, zone: 0, at: 330 },
  ]);
  const launches = new Map(
    kinds(result, "targetLaunched").map((e) => [e.target, e.at]),
  );
  const ends = kinds(result, "targetTerminated");
  expect(ends.some((e) => (e.target ?? 0) < 10)).toBe(true);
  for (const { target, at } of ends) {
    const launched = launches.get(target);
    if (launched !== undefined)
      expect(at).toBeGreaterThanOrEqual(launched + 300);
  }
});

test("EC2 sees a stopped instance in a zone without room, and replaces it elsewhere", () => {
  const result = run(scaled({ HealthCheckType: "EC2" }), [
    { kind: "noCapacity", region: 0, zone: 0, at: 60 },
    { kind: "crash", targets: [0], mode: "hang", off: true, at: 70 },
  ]);
  expect(kinds(result, "targetTerminated").map((e) => e.target)).toEqual([0]);
  expect(kinds(result, "targetLaunched").map((e) => e.node)).toEqual([1]);
});

test("a reboot is not a stopped instance", () => {
  const reboot: Failure = {
    kind: "crash",
    targets: [0],
    mode: "hang",
    at: 70,
    until: 130,
  };
  const result = run(scaled({ HealthCheckType: "EC2" }), [reboot]);
  expect(kinds(result, "targetTerminated")).toEqual([]);
});

test("a terminated target never joins again", () => {
  const result = run(scaled({ HealthCheckType: "EC2" }), [
    { kind: "drain", targets: [0], at: 70, until: 300 },
    {
      kind: "crash",
      targets: [0],
      mode: "hang",
      off: true,
      at: 80,
      until: 200,
    },
  ]);
  expect(kinds(result, "targetTerminated").map((e) => e.target)).toEqual([0]);
  const back = kinds(result, "targetRegistered").filter((e) => e.target === 0);
  expect(back).toEqual([]);
});
