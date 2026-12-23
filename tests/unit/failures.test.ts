import { expect, test } from "vitest";
import { assess } from "../../src/engine/goal.ts";
import { simulate } from "../../src/engine/simulate.ts";
import { Traffic } from "../../src/engine/traffic.ts";
import type {
  CertificateExpiry,
  Failure,
  Result,
  Stack,
  ZoneLoss,
} from "../../src/engine/types.ts";
import {
  capNote,
  cappedIn,
  FAILURES,
  nameOf,
  ONE,
} from "../../src/scenarios/failures.ts";
import { failuresFor } from "../../src/scenarios/own.ts";
import { GLOBAL_ACCELERATOR_DEFAULTS } from "../../src/vendors/aws-global-accelerator.ts";
import { NLB_DEFAULTS } from "../../src/vendors/aws-nlb.ts";
import { ROUTE53_DEFAULTS } from "../../src/vendors/aws-route53.ts";
import { all, kinds, region, SEEDS, scenario, stack, sum } from "./fixtures.ts";

/** The fixtures send 300 requests a second, peak or not. */
const NORMAL = 300;

const GOAL = { recovery: 60, availability: 0.999 };
const EXPIRY: CertificateExpiry = { kind: "certificateExpiry", at: 60 };
const ZONE: ZoneLoss = { kind: "zoneLoss", region: 0, zone: 0, at: 60 };
const TWO_REGIONS = [region("us-east-1", 5, 5), region("us-west-2", 5, 5)];

const sentTo = (result: Result, nodes: number[], from: number) => {
  const [link] = result.links;
  if (!link) throw new Error("missing link");
  const size = link.from * link.to;
  return link.sent.reduce(
    (total, n, i) =>
      i >= from * size && nodes.includes(i % link.to) ? total + n : total,
    0,
  );
};
const errorsFrom = (result: Result, step: number) =>
  Object.values(result.failedPerStep).reduce(
    (total, steps) => total + sum(steps.slice(step)),
    0,
  );

test.each([ROUTE53_DEFAULTS, GLOBAL_ACCELERATOR_DEFAULTS])(
  "15: an expired imported certificate fails both regions, $type",
  (global) => {
    const given = scenario({ failures: [EXPIRY] });
    const result = simulate(
      given,
      stack({}, { global, regions: TWO_REGIONS, certificate: "imported" }),
    );
    expect(result.failedByReason.certificate).toBe(result.failed);
    const [link] = result.links;
    const perStep = (link?.sent.length ?? 0) / given.duration;
    expect(errorsFrom(result, 60)).toBe(
      sum(link?.sent.slice(60 * perStep) ?? []),
    );
    expect(errorsFrom(result, 0)).toBe(errorsFrom(result, 60));
    expect(result.events).toEqual([]);
    expect(assess(result, given, GOAL, NORMAL).met).toBe(false);
  },
);

test("16: a certificate from ACM cannot expire, so the goal is met", () => {
  const given = scenario({ failures: [EXPIRY] });
  const result = simulate(given, stack({}, { certificate: "acm" }));
  expect(result.failed).toBe(0);
  expect(assess(result, given, GOAL, NORMAL)).toEqual({
    met: true,
    why: expect.stringContaining("ACM renews this certificate"),
    budgetUsed: 0,
    budgetGoneAfter: null,
  });
});

test("renewing the certificate ends the outage", () => {
  const result = simulate(
    scenario({ failures: [{ ...EXPIRY, until: 100 }] }),
    stack({}, { certificate: "imported" }),
  );
  expect(result.timeToRecovery).toBe(40);
});

// The dead node leaves DNS after 30 s, and clients forget it within 60 s more.
// Cross-zone also sends the living node to dead targets for up to 65 s.
test.each([
  ["ALB", {}],
  ["NLB", NLB_DEFAULTS],
  ["NLB with cross-zone", { ...NLB_DEFAULTS, crossZone: true }],
])("losing a zone moves clients to the other, %s", (_, loadBalancer) => {
  const result = simulate(scenario({ failures: [ZONE] }), stack(loadBalancer));
  const withdrawn = kinds(result, "recordWithdrawn").find(
    (event) => event.setting === "nodeFailover",
  );
  expect(withdrawn).toMatchObject({ at: 90, node: 0, value: 30 });
  expect(sentTo(result, [0], 151)).toBe(0);
  expect(errorsFrom(result, 151)).toBe(0);
  expect(result.timeToRecovery).toBeGreaterThan(30);
  expect(result.timeToRecovery).toBeLessThanOrEqual(91);
  // The dead node reports nothing while it is dead.
  for (const { node, kind } of result.events) {
    if (kind === "targetRemoved") expect(node).not.toBe(0);
  }
});

test("a zone that comes back gets traffic again", () => {
  const result = simulate(
    scenario({ duration: 500, failures: [{ ...ZONE, until: 120 }] }),
    stack(),
  );
  expect(sentTo(result, [0], 400)).toBeGreaterThan(0);
  expect(errorsFrom(result, 350)).toBe(0);
});

// The timeline may say only what DNS really did. The zone's address goes after
// 30 s. It returns only after five passing checks.
test.each([
  ["ALB", {}],
  ["NLB", NLB_DEFAULTS],
])("the timeline tells a lost zone's story once, %s", (_, loadBalancer) => {
  const result = simulate(
    scenario({ duration: 500, failures: [{ ...ZONE, until: 160 }] }),
    stack(loadBalancer),
  );
  const ofNode = (kind: string) =>
    kinds(result, kind).filter((event) => event.node === 0);
  expect(ofNode("recordWithdrawn")).toHaveLength(1);
  const [restored, ...more] = ofNode("recordRestored");
  expect(more).toEqual([]);
  const at = Math.floor(restored?.at ?? 0);
  expect(at - 160).toBeGreaterThanOrEqual(120);
  expect(sentTo(result, [0], 151)).toBe(sentTo(result, [0], at));
  expect(sentTo(result, [0], at)).toBeGreaterThan(0);
  expect(ofNode("failOpenEntered")).toEqual([]);
  expect(ofNode("targetReturned")).toEqual([]);
});

test("a zone that is back within 30 s never leaves DNS", () => {
  const blip = simulate(
    scenario({ failures: [{ ...ZONE, until: 80 }] }),
    stack(),
  );
  expect(kinds(blip, "recordWithdrawn")).toEqual([]);
});

test("losing the only region changes no routing", () => {
  const result = simulate(
    scenario({ failures: [{ kind: "regionLoss", region: 0, at: 60 }] }),
    stack(),
  );
  expect(result.events).toEqual([]);
  expect(result.timeToDetection).toBeNull();
});

test("losing the only zone changes no routing", () => {
  const result = simulate(
    scenario({ failures: [ZONE] }),
    stack({}, { regions: [region("us-east-1", 5)] }),
  );
  expect(result.events).toEqual([]);
  expect(result.timeToDetection).toBeNull();
  expect(result.timeToRecovery).toBeNull();
});

test("losing a region's only zone sends everyone to the other region", () => {
  const result = simulate(
    scenario({ failures: [ZONE] }),
    stack(
      {},
      {
        global: GLOBAL_ACCELERATOR_DEFAULTS,
        regions: [region("us-east-1", 5), region("us-west-2", 10)],
      },
    ),
  );
  expect(kinds(result, "endpointUnhealthy")).toHaveLength(1);
  expect(result.timeToRecovery).toBeLessThanOrEqual(66);
});

// Requests take 5 s, so those sent at 56 to 60 s are still open at 60 s.
test("requests in progress are lost with their node", () => {
  const result = simulate(
    scenario({ failures: [ZONE] }),
    stack(
      {},
      { target: { slots: 1000, queue: 0, medianMs: 5000, p99Ms: 5000 } },
    ),
  );
  expect(sum(result.failedPerStep.timedOut.slice(0, 55))).toBe(0);
  const open = sum(result.failedPerStep.timedOut.slice(56, 60));
  // Half go through the dead node, and half of the rest to a dead target.
  expect(Math.abs(open / 1200 - 0.75)).toBeLessThan(0.06);
});

test("a slow target recovers when the failure ends", () => {
  const failures: Failure[] = [
    { kind: "slow", targets: [0], factor: 20, at: 60, until: 80 },
  ];
  const result = simulate(scenario({ failures }), stack());
  expect(result.timeToRecovery).not.toBeNull();
  expect(errorsFrom(result, 200)).toBe(0);
  const pace = simulate(
    scenario({ duration: 1200, failures }),
    stack({}, { target: { slots: 100, queue: 50, medianMs: 50, p99Ms: 50 } }),
  );
  // Slow for 20 s of 1,200 on one target in ten: far under 1% of requests.
  expect(pace.latencyMs?.p99).toBeLessThan(150);
});

// 10 a second until 5 s, then 30 until 7 s, then 10 again.
test("traffic converts requests to time across a surge", () => {
  const traffic = new Traffic(10, [
    { kind: "surge", factor: 3, at: 5, until: 7 },
  ]);
  expect(traffic.expected(10)).toBe(140);
  expect(traffic.after(0, 20)).toBe(2);
  expect(traffic.after(2, 60)).toBe(6);
  expect(traffic.after(6, 50)).toBe(9);
});

// One target in ten takes 1 s instead of 50 ms. Round robin keeps feeding it
// 30 requests/s while 10 slots finish 10. Least outstanding requests backs off.
test.each(SEEDS)("a slow target hurts round robin more, seed %i", (seed) => {
  const slow: Failure = { kind: "slow", targets: [0], factor: 20, at: 60 };
  const run = (algorithm: "round_robin" | "least_outstanding_requests") =>
    simulate(scenario({ seed, failures: [slow] }), stack({ algorithm }));
  const [even, fewest] = [
    run("round_robin"),
    run("least_outstanding_requests"),
  ];
  expect(even.failed).toBeGreaterThan(0);
  expect(fewest.failed).toBe(0);
});

// 300 requests/s before and 600 during the surge.
test("a surge doubles arrivals for as long as it lasts", () => {
  const surge: Failure = { kind: "surge", factor: 2, at: 60, until: 160 };
  const result = simulate(
    scenario({ failures: [surge] }),
    stack({}, { target: { slots: 100, queue: 50, medianMs: 50, p99Ms: 50 } }),
  );
  const all = [0, 1];
  const during = (sentTo(result, all, 60) - sentTo(result, all, 160)) / 100;
  const after = sentTo(result, all, 160) / 140;
  expect(Math.abs(during / 600 - 1)).toBeLessThan(0.03);
  expect(Math.abs(after / 300 - 1)).toBeLessThan(0.03);
  expect(result.failed).toBe(0);
});

test("a surge counts towards the sample", () => {
  const surge: Failure = { kind: "surge", factor: 3, at: 0 };
  const result = simulate(scenario({ failures: [surge] }), stack(), 27_000);
  // 900 requests/s for 300 s is 270,000.
  expect(result.sampleRatio).toBeCloseTo(0.1, 10);
  expect(Math.abs(result.requests / 27_000 - 1)).toBeLessThan(0.03);
});

test("a full target is reported once per spell", () => {
  const result = simulate(
    scenario({ clients: all(900), failures: [] }),
    stack({}, { target: { slots: 2, queue: 5, medianMs: 50, p99Ms: 50 } }),
  );
  const full = kinds(result, "capacityExceeded");
  expect(full[0]).toMatchObject({ setting: "queue", value: 5 });
  const perTarget = full.filter((event) => event.target === full[0]?.target);
  expect(perTarget.length).toBeLessThanOrEqual(300 / 30);
});

// Nothing works after 60 s. At 300 requests/s and 99.9%, a month allows
// 0.001 * 730 * 3600 = 2,628 s of total outage.
test("without recovery, the result is when the budget runs out", () => {
  const given = scenario({ failures: [EXPIRY] });
  const broken = stack({}, { certificate: "imported" });
  const verdict = assess(simulate(given, broken), given, GOAL, NORMAL);
  expect(Math.abs((verdict.budgetGoneAfter ?? 0) / 2628 - 1)).toBeLessThan(
    0.02,
  );
  expect(verdict.budgetUsed).toBeCloseTo(240 / 2628, 2);
  // 99.999% allows 26 s, which is over before the run is.
  const strict = { ...GOAL, availability: 0.99999 };
  const early = assess(simulate(given, broken), given, strict, NORMAL);
  expect(early.budgetGoneAfter).toBeGreaterThanOrEqual(25);
  expect(early.budgetGoneAfter).toBeLessThanOrEqual(28);
});

test("a sampled run uses the same share of the budget", () => {
  const given = scenario({ failures: [EXPIRY] });
  const broken = stack({}, { certificate: "imported" });
  const sampled = assess(simulate(given, broken, 30_000), given, GOAL, NORMAL);
  expect(sampled.budgetUsed).toBeCloseTo(240 / 2628, 2);
});

// 2% of clients keep the dead region, and a 95% target allows 5%.
test("a small permanent loss can fit in the budget", () => {
  const given = scenario({
    failures: [{ kind: "regionLoss", region: 0, at: 60 }],
    ignoresTtl: 0.02,
  });
  const result = simulate(
    given,
    stack({}, { global: ROUTE53_DEFAULTS, regions: TWO_REGIONS }),
  );
  expect(result.timeToRecovery).toBeNull();
  const verdict = assess(
    result,
    given,
    { recovery: 60, availability: 0.95 },
    NORMAL,
  );
  expect(verdict).toMatchObject({ met: false, budgetGoneAfter: null });
});

test("an availability target of 100% is rejected", () => {
  const given = scenario({ failures: [] });
  expect(() =>
    assess(
      simulate(given, stack()),
      given,
      { ...GOAL, availability: 1 },
      NORMAL,
    ),
  ).toThrow(
    "Availability target must be a number from 0.5 to 0.999999, not 1.",
  );
});

const SLOW: Failure = { kind: "slow", targets: [0], factor: 5, at: 60 };
test.each<[string, Failure[]]>([
  ["Slow target 0", [SLOW, { ...SLOW, at: 100, until: 120 }]],
  ["The certificate", [EXPIRY, { ...EXPIRY, at: 70, until: 80 }]],
  ["Target 0", [ZONE, { kind: "regionLoss", region: 0, at: 90 }]],
])("rejects a second failure while the first lasts: %s", (thing, failures) => {
  expect(() => simulate(scenario({ failures }), stack())).toThrow(
    `${thing} fails again at`,
  );
});

// Failures are tested at peak, so a month at half that rate has half the budget.
test("the budget comes from normal traffic, not from the peak", () => {
  const given = scenario({ failures: [EXPIRY] });
  const result = simulate(given, stack({}, { certificate: "imported" }));
  const { budgetUsed } = assess(result, given, GOAL, NORMAL);
  expect(assess(result, given, GOAL, NORMAL / 2).budgetUsed).toBeCloseTo(
    2 * budgetUsed,
    9,
  );
});

test("the goal is met only within the recovery limit", () => {
  const given = scenario({ failures: [{ ...EXPIRY, until: 100 }] });
  const result = simulate(given, stack({}, { certificate: "imported" }));
  expect(assess(result, given, { ...GOAL, recovery: 40 }, NORMAL).met).toBe(
    true,
  );
  expect(assess(result, given, { ...GOAL, recovery: 39 }, NORMAL).met).toBe(
    false,
  );
  expect(assess(result, given, GOAL, NORMAL).budgetGoneAfter).toBeNull();
});

const SHAPES: [string, Stack][] = [
  ["one region", stack({}, { certificate: "imported" })],
  [
    "two regions and NLBs",
    stack(NLB_DEFAULTS, {
      global: ROUTE53_DEFAULTS,
      regions: [region("us-east-1", 2, 8), region("us-west-2", 1)],
    }),
  ],
];
test.each(
  SHAPES.flatMap(([name, on]) =>
    FAILURES.map((preset) => [preset.label, name, preset, on] as const),
  ),
)("%s runs on %s", (_label, _name, preset, on) => {
  const result = simulate(scenario({ failures: preset.build(on) }), on);
  expect(result.requests).toBeGreaterThan(0);
  expect(sum(Object.values(result.failedByReason))).toBe(result.failed);
});

// Six of ten, three in each zone, rather than one zone and a bit.
test("crashing targets spread across zones before emptying one", () => {
  const preset = FAILURES.find(({ id }) => id === "target");
  expect(preset?.build(stack(), null, 6)).toMatchObject([
    { targets: [0, 5, 1, 6, 2, 7] },
  ]);
});

test("Lose a region takes down the chosen region, where a stack runs", () => {
  const preset = FAILURES.find(({ id }) => id === "region");
  const two = stack(
    {},
    {
      regions: [region("us-east-1", 1), region("us-west-2", 1)],
    },
  );
  expect(preset?.build(two)).toMatchObject([{ kind: "regionLoss", region: 0 }]);
  expect(preset?.build(two, "us-west-2")).toMatchObject([
    { kind: "regionLoss", region: 1 },
  ]);
  // A stack that does not run there carries on.
  expect(preset?.build(two, "eu-west-1")).toMatchObject([
    { kind: "surge", factor: 1 },
  ]);
});

test("a count names the failure, one or many", () => {
  expect(nameOf("target", ONE)).toBe("1 target crashes");
  expect(nameOf("slow", { ...ONE, slow: 3 })).toBe("3 targets slow down");
  expect(nameOf("zone", { ...ONE, zone: 2 })).toBe("Lose 2 zones");
  expect(nameOf("region", { ...ONE, region: 2 })).toBe("Lose 2 regions");
  expect(nameOf("surge", { ...ONE, target: 5 })).toBe("Traffic doubles");
});

test("zones go in order: the main region's first, then the next region's", () => {
  const two = stack({}, { regions: TWO_REGIONS });
  const preset = FAILURES.find(({ id }) => id === "zone");
  expect(preset?.build(two, null, 3)).toMatchObject([
    { kind: "zoneLoss", region: 0, zone: 0 },
    { kind: "zoneLoss", region: 0, zone: 1 },
    { kind: "zoneLoss", region: 1, zone: 0 },
  ]);
});

test("losing every region is a full outage, and more than that changes nothing", () => {
  const two = stack({}, { global: ROUTE53_DEFAULTS, regions: TWO_REGIONS });
  const preset = FAILURES.find(({ id }) => id === "region");
  const all = preset?.build(two, null, 2) ?? [];
  expect(all).toMatchObject([
    { kind: "regionLoss", region: 0 },
    { kind: "regionLoss", region: 1 },
  ]);
  expect(preset?.build(two, null, 5)).toEqual(all);
  const result = simulate(scenario({ failures: all }), two);
  expect(result.timeToRecovery).toBeNull();
});

test("a count larger than a stack breaks all it has, and says so", () => {
  const small = stack({}, { regions: [region("us-east-1", 2, 2)] });
  const big = stack({}, { regions: TWO_REGIONS });
  expect(cappedIn(small, "target")).toBe(4);
  expect(cappedIn(big, "zone")).toBe(4);
  const preset = FAILURES.find(({ id }) => id === "target");
  expect(preset?.build(small, null, 9)).toMatchObject([
    { targets: [0, 2, 1, 3] },
  ]);
  const stacks = [
    { name: "Current", stack: small },
    { name: "Proposed", stack: big },
  ];
  expect(capNote("target", { ...ONE, target: 9 }, stacks)).toBe(
    "Current has 4 targets: all 4 crash.",
  );
  expect(capNote("zone", { ...ONE, zone: 3 }, stacks)).toBe(
    "Current has 2 zones: it loses both, a full outage.",
  );
  expect(capNote("region", { ...ONE, region: 2 }, stacks)).toBe(
    "Current has 1 region: it loses it, a full outage.",
  );
  expect(capNote("region", ONE, stacks)).toBe("");
  expect(capNote("surge", { ...ONE, region: 9 }, stacks)).toBe("");
});

test("only the chosen failure takes its count", () => {
  const counts = { target: 3, slow: 2, zone: 2, region: 2 };
  const on = stack();
  expect(failuresFor("slow", null, on, null, counts)).toMatchObject([
    { kind: "slow", targets: [0, 5] },
  ]);
  expect(failuresFor("certificate", null, on, null, counts)).toHaveLength(1);
  expect(failuresFor("zone", null, on, null, counts)).toHaveLength(2);
});
