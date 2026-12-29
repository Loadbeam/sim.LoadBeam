import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import type { Drain, Result } from "@loadbeam/engine/engine/types.ts";
import { GLOBAL_ACCELERATOR_DEFAULTS } from "@loadbeam/engine/vendors/aws-global-accelerator.ts";
import { NLB_DEFAULTS } from "@loadbeam/engine/vendors/aws-nlb.ts";
import { expect, test } from "vitest";
import { all, kinds, region, SEEDS, scenario, stack } from "./fixtures.ts";

const DRAIN: Drain = { kind: "drain", targets: [0], at: 60 };
/** Requests sent to a target in each second. */
const sentTo = (result: Result, target: number) => {
  const link = result.links[1];
  if (!link) throw new Error("The result has no links.");
  const steps = link.sent.length / (link.from * link.to);
  return Array.from({ length: steps }, (_, step) =>
    Array.from({ length: link.from }).reduce(
      (sum: number, _, node) =>
        sum + (link.sent[(step * link.from + node) * link.to + target] ?? 0),
      0,
    ),
  );
};

test.each(SEEDS)(
  "a drained target gets nothing new and loses nothing, seed %i",
  (seed) => {
    const given = scenario({ seed, failures: [DRAIN] });
    const result = simulate(given, stack());
    const sent = sentTo(result, 0);
    expect(sent.slice(0, 60).every((n) => n > 0)).toBe(true);
    expect(sent.slice(60).every((n) => n === 0)).toBe(true);
    expect(result.failed).toBe(0);
    expect(result.timeToRecovery).toBe(0);
  },
);

test("put back, it serves again after one passed check", () => {
  const failures = [{ ...DRAIN, until: 120 }];
  const result = simulate(scenario({ failures }), stack());
  const back = kinds(result, "targetReturned");
  // Each of the two nodes checks for itself, within one 30 s interval.
  expect(back).toHaveLength(2);
  for (const event of back) {
    expect(event.at).toBeGreaterThan(120);
    expect(event.at).toBeLessThan(151);
    expect(event).toMatchObject({ setting: "Initial health check", value: 1 });
  }
  const sent = sentTo(result, 0);
  expect(sent.slice(60, 120).every((n) => n === 0)).toBe(true);
  expect(sent.slice(155).every((n) => n > 0)).toBe(true);
  expect(result.failed).toBe(0);
});

test("drained first, a target can die without failing a request", () => {
  const crash = { kind: "crash", targets: [0], mode: "hang" } as const;
  const alone = simulate(
    scenario({ failures: [{ ...crash, at: 70 }] }),
    stack(),
  );
  expect(alone.failed).toBeGreaterThan(0);
  const failures = [DRAIN, { ...crash, at: 70 }];
  expect(simulate(scenario({ failures }), stack()).failed).toBe(0);
});

test("with every target drained, the load balancer has nowhere to send to", () => {
  const on = stack({}, { regions: [region("us-east-1", 1, 1)] });
  const failures = [{ ...DRAIN, targets: [0, 1], until: 90 }];
  const given = scenario({ clients: all(50), failures });
  const result = simulate(given, on);
  const refused = result.failedPerStep.refused;
  expect(refused.slice(61, 89).every((n) => n > 0)).toBe(true);
  expect(refused[59]).toBe(0);
  expect(refused.slice(95).every((n) => n === 0)).toBe(true);
  expect(result.failedByReason.refused).toBe(result.failed);
  // It has nobody to fall back on, so it must not say that it does.
  for (const { at } of kinds(result, "failOpenEntered")) {
    expect(at).toBeGreaterThanOrEqual(90);
  }
  expect(kinds(result, "targetDeregistered")).toHaveLength(2);
});

test("a drained region names the drain as the cause, both ways", () => {
  const regions = [region("us-east-1", 1, 1), region("us-west-2", 2, 2)];
  const on = stack({}, { global: GLOBAL_ACCELERATOR_DEFAULTS, regions });
  const failures = [{ ...DRAIN, targets: [0, 1], until: 120 }];
  const result = simulate(scenario({ failures, duration: 360 }), on);
  expect(kinds(result, "endpointUnhealthy")).toMatchObject([
    { at: 60, region: 0, setting: "Registered targets", value: 0 },
  ]);
  expect(kinds(result, "endpointHealthy")).toMatchObject([
    { region: 0, setting: "Initial health check", value: 1 },
  ]);
});

test("behind an NLB a target drains and comes back too", () => {
  const on = stack(NLB_DEFAULTS);
  const failures = [{ ...DRAIN, until: 120 }];
  const result = simulate(scenario({ failures, duration: 360 }), on);
  expect(result.failed).toBe(0);
  expect(
    sentTo(result, 0)
      .slice(60, 120)
      .every((n) => n === 0),
  ).toBe(true);
  expect(kinds(result, "targetReturned")).toHaveLength(1);
});

test("put back while it is down, it needs the usual number of checks", () => {
  const failures = [
    { ...DRAIN, until: 80 },
    { kind: "crash", targets: [0], mode: "refuse", at: 60, until: 140 },
  ] as const;
  const result = simulate(scenario({ failures, duration: 360 }), stack());
  for (const event of kinds(result, "targetReturned")) {
    expect(event).toMatchObject({ setting: "HealthyThresholdCount", value: 5 });
  }
});
