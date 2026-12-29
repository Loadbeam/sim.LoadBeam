import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { SCRIPT } from "../../apps/site/src/cli-page/terminal.ts";
import { PLAIN, runStacks, toText } from "../../packages/cli/src/run.ts";
import { readStacks } from "../../packages/cli/src/stacks.ts";

// The stack the CLI page's terminal runs, and the one line it changes.
const missing = readFileSync("tests/fixtures/cli-page.yaml", "utf8");
const BEFORE = "  targetsPerZone: 5 # Targets per zone: 1 to 5000";
const AFTER = "  targetsPerZone: 6 # Targets per zone: 1 to 5000";
const meeting = missing.replace(BEFORE, AFTER);

const outputOf = (text: string) => {
  const file = readStacks(text, "stack.yaml");
  return toText(file, runStacks(file), PLAIN).split("\n");
};

/** What the terminal prints after each `npx loadbeam stack.yaml`, line by line. */
function runsOnPage(): string[][] {
  const runs: string[][] = [];
  let current: string[] | null = null;
  for (const step of SCRIPT) {
    if (step.kind === "type") {
      current = step.text === "npx loadbeam stack.yaml" ? [] : null;
      if (current) runs.push(current);
    } else if (step.kind === "print" && current) {
      const text = step.parts.map(([, words]) => words).join("");
      current.push(...text.split("\n").filter((line) => line.trim()));
    }
  }
  return runs;
}

test("the CLI page's terminal shows the command's own output, abridged", () => {
  const [first, second] = runsOnPage();
  expect(first?.length).toBeGreaterThan(5);
  expect(second?.length).toBeGreaterThan(5);
  const missed = outputOf(missing);
  const met = outputOf(meeting);
  // Every line it shows, the command prints, in the same order.
  for (const [shown, printed] of [
    [first, missed],
    [second, met],
  ] as const) {
    let from = 0;
    for (const line of shown ?? []) {
      const at = printed.indexOf(line, from);
      expect(at, line).toBeGreaterThanOrEqual(from);
      from = at + 1;
    }
  }
  expect(missed).toContain(
    "Misses the goal in 2 of 2: 6 targets crash, Lose 1 zone.",
  );
  expect(met).toContain("Meets the goal in both failures tested.");
}, 120_000);

test("the CLI page's git diff is the one line it changes, where it is", () => {
  const lines = missing.split("\n");
  const at = lines.indexOf(BEFORE) + 1;
  const diff = SCRIPT.flatMap((step) =>
    step.kind === "print" ? step.parts.map(([, words]) => words) : [],
  ).join("");
  expect(diff).toContain(`@@ -${at} +${at} @@ stack:\n-${BEFORE}\n+${AFTER}\n`);
  expect(meeting.split("\n")[at - 1]).toBe(AFTER);
});
