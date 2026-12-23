import { expect, test } from "vitest";
import { SCRIPT } from "../../src/ui/notfound/plan.ts";

const text = SCRIPT.map((line) => line.text);

test("the run plans, applies, fails with a 404 and ends on the warning", () => {
  expect(text).toContain("Plan: 1 to add, 1 to change, 1 to destroy.");
  expect(text).toContain(
    "│ Error: creating aws_page.the_one_you_wanted: 404 Not Found",
  );
  expect(text.at(-1)).toBe("╵");
  // Every box drawn closes.
  expect(text.filter((t) => t === "╷")).toHaveLength(
    text.filter((t) => t === "╵").length,
  );
});

test("it fits an 80-column terminal, and waits less than half a minute", () => {
  for (const line of text) expect(line.length, line).toBeLessThanOrEqual(80);
  const ms = SCRIPT.reduce((sum, { wait }) => sum + wait, 0);
  expect(ms).toBeLessThan(30_000);
});
