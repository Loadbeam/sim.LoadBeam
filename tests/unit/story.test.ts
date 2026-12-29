import { expect, test } from "vitest";
import { worstCase } from "../../apps/site/src/landing/story.ts";

// ALB defaults: 30 s interval, 2 failures, 5 s timeout. 2 x 30 + 5 = 65.
test("the worst case follows the documented ALB defaults", () => {
  expect(worstCase(30)).toBe(65);
  expect(worstCase(10)).toBe(25);
});
