import { describe, expect, test } from "vitest";
import {
  clampSplit,
  EVEN,
  LEAST_SPLIT,
  MOST_SPLIT,
  parseLayout,
} from "../../apps/sim/src/layout.ts";

describe("the remembered layout", () => {
  test("starts with both panels open and an even split", () => {
    expect(parseLayout(null)).toEqual(EVEN);
  });

  test("reads back what was saved", () => {
    const saved = { stacks: false, failures: true, split: 0.65, flipped: true };
    expect(parseLayout(JSON.stringify(saved))).toEqual(saved);
  });

  test("keeps the split where both diagrams can be read", () => {
    expect(parseLayout('{"split":0.01}').split).toBe(LEAST_SPLIT);
    expect(parseLayout('{"split":5}').split).toBe(MOST_SPLIT);
    expect(clampSplit(0.5)).toBe(0.5);
  });

  test("falls back, field by field, on anything it did not write", () => {
    expect(parseLayout("not json")).toEqual(EVEN);
    expect(parseLayout("[]")).toEqual(EVEN);
    expect(parseLayout("null")).toEqual(EVEN);
    expect(
      parseLayout('{"stacks":"no","failures":false,"split":"half"}'),
    ).toEqual({ ...EVEN, failures: false });
    expect(parseLayout('{"split":null}').split).toBe(EVEN.split);
  });
});
