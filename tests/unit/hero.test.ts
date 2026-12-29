import { readFileSync } from "node:fs";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import { expect, test } from "vitest";
import {
  DESCRIPTION,
  STEPS,
  simulated,
} from "../../apps/site/src/landing/hero.ts";
import { PLAIN, runStacks, toText } from "../../packages/cli/src/run.ts";
import { readStacks } from "../../packages/cli/src/stacks.ts";

// The stack the landing page's recording runs.
const file = readStacks(
  readFileSync("tests/fixtures/hero-stack.yaml", "utf8"),
  "stack.yaml",
);
const lines = toText(file, runStacks(file), PLAIN).split("\n");

test("each caption on the hero is an event the run reports, at its time", () => {
  for (const step of STEPS.filter(({ missed }) => !missed)) {
    const event = new RegExp(
      `^\\s*\\+${step.at.toFixed(1).replace(".", "\\.")}s {2}${step.text}( |$)`,
    );
    expect(
      lines.some((line) => event.test(line)),
      step.text,
    ).toBe(true);
  }
});

test("the hero's last caption is the run's verdict", () => {
  const last = STEPS.at(-1);
  expect(last?.missed).toBe(true);
  const verdict = lines.find((line) => line.includes(last?.text ?? "?"));
  expect(verdict).toContain(`recovers in ${last?.at} s`);
  expect(verdict).toContain("Misses the goal");
});

test("the captions come in the order of the run", () => {
  const times = STEPS.map(({ at }) => at);
  expect(times).toEqual([...times].sort((a, b) => a - b));
});

for (const theme of ["light", "dark"]) {
  test(`the ${theme} recording covers the whole run, in order`, () => {
    const timeline: [number, number][] = JSON.parse(
      readFileSync(`apps/site/src/landing/hero-video/${theme}.json`, "utf8"),
    );
    const video = timeline.map(([t]) => t);
    const run = timeline.map(([, at]) => at);
    expect(video).toEqual([...video].sort((a, b) => a - b));
    expect(run).toEqual([...run].sort((a, b) => a - b));
    // It opens as the failure begins, well before the next caption.
    expect(run[0]).toBeLessThan(STEPS[1]?.at ?? 0);
    expect(run.at(-1)).toBe(600);
  });
}

test("the simulation's time is read between two samples", () => {
  const timeline: [number, number][] = [
    [0, 0],
    [1, 100],
    [2, 300],
  ];
  expect(simulated(timeline, -1)).toBe(0);
  expect(simulated(timeline, 0.5)).toBe(50);
  expect(simulated(timeline, 1.5)).toBe(200);
  expect(simulated(timeline, 9)).toBe(300);
});

// The video is a picture of one engine's run. A new engine may move the
// events, so it fails here until the recording is made again and the file's
// engine raised: node apps/site/scripts/record-hero.mjs.
test("the hero was recorded on the current engine", () => {
  expect(file.engine).toBe(ENGINE_VERSION);
});

test("the hero's description says only what its stack and captions say", () => {
  expect(file.stack.regions).toHaveLength(3);
  expect(file.stack.regions[0]?.id).toBe("us-east-1");
  for (const { text } of STEPS) expect(DESCRIPTION).toContain(text);
});
