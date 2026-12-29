import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import type { Failure, Result } from "@loadbeam/engine/engine/types.ts";
import { GLOBAL_ACCELERATOR_DEFAULTS } from "@loadbeam/engine/vendors/aws-global-accelerator.ts";
import { NLB_DEFAULTS } from "@loadbeam/engine/vendors/aws-nlb.ts";
import { expect, test } from "vitest";
import { kinds, region, SEEDS, scenario, stack } from "./fixtures.ts";

const IMPAIRED = {
  kind: "impairment",
  region: 0,
  zone: 0,
  loss: 0.15,
  delayMs: 200,
  at: 60,
} as const;
const SHIFT = { kind: "zonalShift", region: 0, zone: 0 } as const;
const ON = { regions: [region("us-east-1", 4, 4)] };
const run = (failures: readonly Failure[], seed = 1, on = stack({}, ON)) =>
  simulate(scenario({ seed, duration: 360, failures }), on);
/** The share of requests that failed from one second to another. */
const share = ({ links: [link] }: Result, from: number, to: number) => {
  if (!link) throw new Error("The result has no links.");
  const size = link.from * link.to;
  const sum = (counts: Uint32Array) =>
    counts.slice(from * size, to * size).reduce((all, n) => all + n, 0);
  return sum(link.failed) / sum(link.sent);
};
/** Requests to each target from one second to another. */
const perTarget = ({ links: [, link] }: Result, from: number, to: number) => {
  if (!link) throw new Error("The result has no links.");
  const counts = Array.from({ length: link.to }, () => 0);
  const size = link.from * link.to;
  link.sent.slice(from * size, to * size).forEach((n, i) => {
    counts[i % link.to] = (counts[i % link.to] ?? 0) + n;
  });
  return counts;
};

test.each(SEEDS)("an impaired zone keeps losing requests, seed %i", (seed) => {
  const result = run([IMPAIRED], seed);
  expect(share(result, 0, 60)).toBe(0);
  // Three in four requests touch the zone: its node, its targets or both.
  expect(share(result, 70, 130)).toBeGreaterThan(0.06);
  expect(share(result, 70, 130)).toBeLessThan(0.14);
  expect(result.timeToRecovery).toBeNull();
  expect(result.failedByReason.timedOut).toBe(result.failed);
});

test("a zonal shift away from an impaired zone ends the losses", () => {
  const result = run([IMPAIRED, { ...SHIFT, at: 120 }]);
  expect(kinds(result, "recordWithdrawn")).toMatchObject([
    { at: 120, node: 0, setting: "Zonal shift", value: 1 },
  ]);
  // Clients keep the old address for up to 60 s.
  expect(share(result, 185, 360)).toBe(0);
  expect(result.timeToRecovery).toBeLessThan(125);
  expect(perTarget(result, 121, 360).slice(0, 4)).toEqual([0, 0, 0, 0]);
});

test("a shift from a healthy zone loses nothing, and ends without checks", () => {
  const result = run([{ ...SHIFT, at: 80, until: 200 }]);
  expect(result.failed).toBe(0);
  expect(perTarget(result, 81, 199).slice(0, 4)).toEqual([0, 0, 0, 0]);
  expect(perTarget(result, 201, 220).every((n) => n > 0)).toBe(true);
  expect(kinds(result, "recordRestored")).toMatchObject([
    { at: 200, setting: "Zonal shift", value: 0 },
  ]);
});

test("without cross-zone, clients with the old address are still served", () => {
  const on = stack({ ...NLB_DEFAULTS, crossZone: false }, ON);
  const result = run([{ ...SHIFT, at: 80 }], 1, on);
  expect(result.failed).toBe(0);
  expect(perTarget(result, 82, 100)[0]).toBeGreaterThan(0);
  expect(perTarget(result, 145, 360).slice(0, 4)).toEqual([0, 0, 0, 0]);
});

test("a shift out of a dead zone is faster than waiting", () => {
  const loss = { kind: "zoneLoss", region: 0, zone: 0, at: 60 } as const;
  const alone = run([loss]);
  const shifted = run([loss, { ...SHIFT, at: 70 }]);
  expect(shifted.failed).toBeLessThan(alone.failed);
});

test("a shift needs another zone, and only one zone can be shifted", () => {
  const single = stack({}, { regions: [region("us-east-1", 4)] });
  expect(() => run([{ ...SHIFT, at: 80 }], 1, single)).toThrow("another zone");
  expect(() =>
    run([
      { ...SHIFT, at: 80 },
      { ...SHIFT, zone: 1, at: 90 },
    ]),
  ).toThrow("The zonal shift in region 0 fails again");
});

test("a shift made while the region is down holds when it comes back", () => {
  const down = { kind: "regionLoss", region: 0, at: 60, until: 80 } as const;
  const result = run([down, { ...SHIFT, at: 60 }]);
  expect(kinds(result, "recordWithdrawn")).toMatchObject([
    { at: 80, node: 0, setting: "Zonal shift", value: 1 },
  ]);
  expect(perTarget(result, 145, 360).slice(0, 4)).toEqual([0, 0, 0, 0]);
});

test("with the other zone lost, a shift leaves the region to the accelerator", () => {
  const on = stack(
    {},
    {
      global: GLOBAL_ACCELERATOR_DEFAULTS,
      regions: [region("us-east-1", 4, 4), region("us-west-2", 8, 8)],
    },
  );
  const loss = { kind: "zoneLoss", region: 0, zone: 1, at: 100 } as const;
  const result = run([{ ...SHIFT, at: 60 }, loss], 1, on);
  expect(kinds(result, "endpointUnhealthy")).toMatchObject([{ region: 0 }]);
  expect(share(result, 200, 360)).toBe(0);
});

test("moving away by hand is not a detection", () => {
  const result = run([
    { ...IMPAIRED, loss: 0.01 },
    { ...SHIFT, at: 90 },
  ]);
  expect(kinds(result, "recordWithdrawn")).toHaveLength(1);
  expect(result.timeToDetection).toBeNull();
});

test("the same checks and requests are unlucky in both stacks", () => {
  const removed = (on = stack({}, ON)) =>
    run([{ ...IMPAIRED, loss: 0.4 }], 1, on)
      .events.filter(({ kind }) => kind === "probeFailed")
      .map(({ at, node, target }) => [at, node, target]);
  const other = { algorithm: "least_outstanding_requests" } as const;
  expect(removed().length).toBeGreaterThan(10);
  expect(removed(stack(other, ON)).slice(0, 10)).toEqual(
    removed().slice(0, 10),
  );
});

test("behind an NLB, only the checks of the impaired zone get lost", () => {
  const on = stack({ ...NLB_DEFAULTS, crossZone: false }, ON);
  const result = run([{ ...IMPAIRED, loss: 0.5 }], 1, on);
  const failed = kinds(result, "probeFailed").map(({ target }) => target ?? 9);
  expect(failed.length).toBeGreaterThan(0);
  expect(Math.max(...failed)).toBeLessThan(4);
});
