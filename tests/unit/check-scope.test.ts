import { expect, test } from "vitest";
import { scopeProblem } from "../../scripts/check-scope.mjs";

test.each([
  ["fix(site): draw the dots", true],
  ["feat(site): add a page", true],
  ["docs: fix a typo", true],
  ["refactor: tidy the globe", true],
  ["fix: change the engine", false],
  ["feat(cli): add --save", false],
  ["ci: run less", false],
  ["not a conventional title", true],
])("%s passes when only the site changes: %s", (title, onlySite) => {
  expect(scopeProblem(title, onlySite)).toBeNull();
});

test("a releasing change to the site alone needs the site scope", () => {
  expect(scopeProblem("fix: draw the dots", true)).toContain('"fix(site):"');
  expect(scopeProblem("feat(globe): spin", true)).toContain('"feat(site):"');
  expect(scopeProblem("perf: faster land", true)).toContain('"perf(site):"');
  expect(scopeProblem("refactor!: drop a page", true)).toContain("(site)");
});

test("the site scope on a change beyond the site is refused", () => {
  expect(scopeProblem("fix(site): and the engine", false)).toContain(
    "reaches more than loadbeam.io",
  );
  expect(scopeProblem("docs(site): and the CLI docs", false)).not.toBeNull();
});
