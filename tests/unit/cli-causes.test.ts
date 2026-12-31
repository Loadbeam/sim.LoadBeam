// Every event a run prints names the cause behind it, and loadbeam explain must
// be able to say what that cause is, setting or not.
import { DEFAULT_LOAD } from "@loadbeam/engine/scenarios/examples.ts";
import { ONE } from "@loadbeam/engine/scenarios/failures.ts";
import { DEFAULT_SETUP, type Setup } from "@loadbeam/engine/scenarios/setup.ts";
import { expect, test, vi } from "vitest";
import { explain } from "../../packages/cli/src/explain.ts";
import { runStacks, toText } from "../../packages/cli/src/run.ts";
import type { StackFile } from "../../packages/engine/src/scenarios/share.ts";

vi.setConfig({ testTimeout: 60_000 });

function file(stack: Partial<Setup>, recovery = 60): StackFile {
  return {
    apiVersion: "loadbeam/v1",
    engine: 5,
    stack: { ...DEFAULT_SETUP, ...stack },
    load: DEFAULT_LOAD,
    goal: { recovery, availability: 0.999 },
    failures: ["target", "slow", "zone", "region", "surge"],
    counts: ONE,
  };
}

const two = [
  { id: "us-east-1" as const, zones: 3 },
  { id: "us-west-2" as const, zones: 3 },
];

test("explain knows every cause a run names", () => {
  const causes = new Set<string>();
  for (const stack of [
    { entry: "alias", regions: [{ id: "us-east-1" as const, zones: 3 }] },
    { entry: "failover", regions: two, scaling: true },
    { entry: "accelerator", regions: two, routingPercent: 50 },
    { entry: "latency", regions: two, balancer: "NLB", algorithm: "flow_hash" },
  ] as Partial<Setup>[]) {
    for (const { log } of runStacks(file(stack))) {
      // An event names its cause and the value behind it: "nodeFailover 30".
      for (const { because } of log) {
        if (because) causes.add(because.replace(/ [^ ]+$/, ""));
      }
    }
  }
  expect(causes).toContain("nodeFailover");
  for (const cause of causes) {
    expect(explain(cause, false), cause).toHaveProperty("text");
  }
});

test("a lost zone behind DNS says no setting gets under the floor", () => {
  const dns = file({
    entry: "alias",
    regions: [{ id: "us-east-1", zones: 3 }],
    targetsPerZone: 10,
  });
  dns.failures = ["zone"];
  const text = toText(dns, runStacks(dns));
  expect(text).toContain(
    "Through DNS, no setting recovers from a lost zone in under about 90 s: see loadbeam explain nodeFailover.",
  );
  // A goal the floor allows, or an accelerator, has nothing to say.
  const slower = { ...dns, goal: { ...dns.goal, recovery: 120 } };
  expect(toText(slower, runStacks(slower))).not.toContain("Through DNS");
  const accelerated = {
    ...dns,
    stack: { ...dns.stack, entry: "accelerator" as const },
  };
  expect(toText(accelerated, runStacks(accelerated))).not.toContain(
    "Through DNS",
  );
});

test("explain says who sets a cause that is not a setting", () => {
  const result = explain("nodeFailover", true);
  expect("text" in result && JSON.parse(result.text)).toMatchObject({
    name: "nodeFailover",
    setting: false,
    setBy: "AWS",
    related: ["stack.entry", "stack.dnsPercent"],
  });
});
