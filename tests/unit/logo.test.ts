import { expect, test } from "vitest";
import { nextOutage, RING_SVG } from "../../src/ui/logo.ts";

test("the logo's outage is rare: once in the first minute, then minutes apart", () => {
  for (const drawn of [0, 0.5, 0.999]) {
    const first = nextOutage(true, () => drawn);
    expect(first).toBeGreaterThanOrEqual(25);
    expect(first).toBeLessThan(45);
    const later = nextOutage(false, () => drawn);
    expect(later).toBeGreaterThanOrEqual(120);
    expect(later).toBeLessThan(240);
  }
});

test("the static mark has its three parts", () => {
  expect(RING_SVG.match(/<path /g)).toHaveLength(3);
});
