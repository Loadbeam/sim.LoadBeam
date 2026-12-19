import { expect, test } from "vitest";
import {
  heroState,
  RECOVERED_AT,
  START_AT,
  worstCase,
} from "../../src/ui/landing/story.ts";

test("the hero starts healthy, breaks, then moves everyone", () => {
  expect(heroState(START_AT)).toEqual({ broken: 0, moved: 0 });
  expect(heroState(30)).toEqual({ broken: 1, moved: 0 });
  expect(heroState(RECOVERED_AT + 20)).toEqual({ broken: 1, moved: 1 });
});

// ALB defaults: 30 s interval, 2 failures, 5 s timeout. 2 x 30 + 5 = 65.
test("the worst case follows the documented ALB defaults", () => {
  expect(worstCase(30)).toBe(65);
  expect(worstCase(10)).toBe(25);
});
