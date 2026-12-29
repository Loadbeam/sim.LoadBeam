import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import type { Scenario, Stack } from "@loadbeam/engine/engine/types.ts";
import { LIMITS } from "@loadbeam/engine/engine/validate.ts";
import { ROUTE53_DEFAULTS } from "@loadbeam/engine/vendors/aws-route53.ts";
import { expect, test } from "vitest";
import { all, CRASH, region, scenario, stack } from "../unit/fixtures.ts";

// Section 4.3: six failures on two stacks, each at the full 600,000 requests,
// within 4 s. One thread here; the interface will share the work between several.
// These run after the other tests, because a busy machine would fail them. The
// best of three tries is the engine's speed without other interruptions.
const target = { slots: 20, queue: 100, medianMs: 50, p99Ms: 400 };
// 2,000 a second for the fixtures' 300 s is the full 600,000.
const clients = all(2000);
// The most groups the engine takes, sharing the same total.
const many = Array.from({ length: LIMITS.clients }, (_, i) => ({
  ...clients[0],
  name: `Group ${i + 1}`,
  requestsPerSecond: 2000 / LIMITS.clients,
})) as Scenario["clients"];

test.each<[string, Scenario, Stack]>([
  [
    "one region",
    scenario({ clients, failures: [CRASH] }),
    stack({}, { target }),
  ],
  [
    "two regions",
    scenario({
      clients,
      failures: [{ kind: "regionLoss", region: 0, at: 60 }],
    }),
    stack(
      {},
      {
        target,
        global: ROUTE53_DEFAULTS,
        regions: [region("us-east-1", 5, 5), region("us-west-2", 5, 5)],
      },
    ),
  ],
  [
    "two regions, worldwide customers",
    scenario({
      clients: many,
      failures: [{ kind: "regionLoss", region: 0, at: 60 }],
    }),
    stack(
      {},
      {
        target,
        global: ROUTE53_DEFAULTS,
        regions: [region("us-east-1", 5, 5), region("us-west-2", 5, 5)],
      },
    ),
  ],
])(
  "12 full runs finish within 4 s, %s",
  { timeout: 30_000 },
  (_, given, on) => {
    simulate(given, on);
    const tries = Array.from({ length: 3 }, () => {
      const started = performance.now();
      for (let i = 0; i < 12; i++) simulate(given, on);
      return performance.now() - started;
    });
    expect(Math.min(...tries)).toBeLessThan(4000);
  },
);
