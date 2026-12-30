import {
  change,
  DEFAULT_SETUP,
  inconsistency,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { expect, test } from "vitest";

const three: Setup = change(DEFAULT_SETUP, {
  regions: [
    { id: "ca-central-1", zones: 3 },
    { id: "ca-west-1", zones: 3 },
    { id: "us-east-1", zones: 3 },
  ],
  entry: "latency",
  scaling: true,
});

test("a consistent stack has nothing to explain", () => {
  expect(inconsistency(DEFAULT_SETUP, "stack")).toBeNull();
  expect(inconsistency(three, "stack")).toBeNull();
});

test("each rule names the setting, its value, the limit and the reason", () => {
  expect(inconsistency({ ...three, maxPerZone: 5000 }, "stack")).toBe(
    "stack.maxPerZone is 5000, but a stack has at most 10,000 targets, so with 9 zones it can be at most 1111.",
  );
  expect(
    inconsistency(
      { ...three, targetsPerZone: 2000, maxPerZone: 2000 },
      "stack",
    ),
  ).toMatch(
    /^stack\.targetsPerZone is 2000, but a stack has at most 10,000 targets/,
  );
  expect(
    inconsistency({ ...three, targetsPerZone: 20, maxPerZone: 10 }, "stack"),
  ).toBe(
    "stack.maxPerZone is 10, but it can't be below stack.targetsPerZone, which is 20, because auto scaling starts from the targets each zone has.",
  );
  expect(
    inconsistency({ ...DEFAULT_SETUP, interval: 10, timeout: 10 }, "stack"),
  ).toBe(
    "stack.timeout is 10, but it must be less than stack.interval, which is 10, so a check ends before the next one starts.",
  );
  expect(inconsistency({ ...DEFAULT_SETUP, entry: "failover" }, "stack")).toBe(
    "stack.entry is failover, but with 1 region it can be alias or accelerator.",
  );
  expect(inconsistency({ ...three, entry: "failover" }, "stack")).toBe(
    "stack.entry is failover, but with 3 regions it can be latency or accelerator.",
  );
  expect(
    inconsistency({ ...DEFAULT_SETUP, algorithm: "flow_hash" }, "stack"),
  ).toMatch(
    /^stack\.algorithm is flow_hash, but an ALB uses round_robin or least_outstanding_requests\.$/,
  );
  expect(
    inconsistency(
      { ...DEFAULT_SETUP, routingPercent: 50, dnsPercent: 25 },
      "stack",
    ),
  ).toBe(
    "stack.dnsPercent is 25, but it can't be below stack.routingPercent, which is 50, as AWS requires when both are set.",
  );
  expect(
    inconsistency({ ...three, entry: "accelerator", dnsPercent: 50 }, "stack"),
  ).toBe(
    "stack.dnsPercent is 50, but behind Global Accelerator it must be off.",
  );
});

test("an instance type a region doesn't offer is named, with the region and the closest", () => {
  const types = (id: string) =>
    Object.keys(AWS_PRICES.regions[id as "us-east-1"]?.instances ?? {});
  const lacking = types("us-east-1").find(
    (type) => !types("ca-west-1").includes(type),
  );
  expect(lacking).toBeDefined();
  expect(
    inconsistency({ ...three, instanceType: lacking ?? "" }, "stack"),
  ).toMatch(
    new RegExp(
      `^stack\\.instanceType is ${lacking?.replace(".", "\\.")}, but ca-west-1 doesn't offer it\\. The closest type every region offers is \\S+\\.$`,
    ),
  );
});
