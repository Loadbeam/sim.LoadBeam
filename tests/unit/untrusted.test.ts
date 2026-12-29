import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import type { Failure } from "@loadbeam/engine/engine/types.ts";
import { InvalidScenario } from "@loadbeam/engine/engine/validate.ts";
import { expect, test } from "vitest";
import { scenario, stack } from "./fixtures.ts";

// A share link reaches the engine as plain data. CodeQL cannot see that
// validation runs first, so this pins down that a property name never gets
// used as a region, zone or target.
const odd = ["__proto__", "constructor", "1", 0.5, -1, 99];

test.each(
  odd.flatMap((value): [string, unknown][] => [
    ["a lost zone's region", { kind: "zoneLoss", region: value, zone: 0 }],
    ["a lost zone", { kind: "zoneLoss", region: 0, zone: value }],
    ["a shifted zone", { kind: "zonalShift", region: 0, zone: value }],
    [
      "an impaired zone",
      { kind: "impairment", region: value, zone: 0, loss: 0.1, delayMs: 0 },
    ],
    ["a slow target", { kind: "slow", targets: [value], factor: 2 }],
    ["a drained target", { kind: "drain", targets: [value] }],
  ]),
)("the engine refuses %s of %j", (_, failure) => {
  const bad = { ...(failure as object), at: 10, until: 20 } as Failure;
  expect(() => simulate(scenario({ failures: [bad] }), stack())).toThrow(
    InvalidScenario,
  );
  expect(Object.keys(Object.prototype)).toEqual([]);
  expect(Object.keys(Array.prototype)).toEqual([]);
});
