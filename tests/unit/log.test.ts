import { logOf, plainLog, reachedBy, stamp } from "@loadbeam/cockpit/log.ts";
import { INITIAL } from "@loadbeam/cockpit/state.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import { failuresFor } from "@loadbeam/engine/scenarios/own.ts";
import { buildScenario, buildStack } from "@loadbeam/engine/scenarios/setup.ts";
import { expect, test } from "vitest";

const plan = INITIAL.plan;
const stacks = {
  today: buildStack(plan.today),
  proposed: buildStack(plan.proposed),
};
const runOf = (side: "today" | "proposed") =>
  simulate(
    {
      ...buildScenario(plan.load),
      failures: failuresFor("zone", null, stacks[side], plan.counts),
    },
    stacks[side],
    50_000,
  );
const results = { today: runOf("today"), proposed: runOf("proposed") };

test("the failure and both stacks' events are in one list, in time order", () => {
  const lines = logOf("Lose 1 zone", results, stacks, "zone", null);
  const start = lines.findIndex(({ begins }) => begins);
  expect(lines[start]).toEqual({
    at: 0,
    side: null,
    text: "Lose 1 zone begins",
    because: "",
    begins: true,
  });
  // Nothing at the same moment comes before the failure.
  expect(lines[start - 1]?.at ?? -1).toBeLessThan(0);
  const times = lines.map(({ at }) => at);
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(new Set(lines.map(({ side }) => side))).toEqual(
    new Set([null, "today", "proposed"]),
  );
  // Every stack line names the setting behind it.
  expect(
    lines.every(({ begins, because }) => begins || because.length > 0),
  ).toBe(true);
});

test("at the same moment, Current comes before Proposed", () => {
  const lines = logOf("Lose 1 zone", results, stacks, "zone", null);
  for (const [i, line] of lines.entries()) {
    const next = lines[i + 1];
    if (next && next.at === line.at && line.side && next.side) {
      expect([line.side, next.side]).not.toEqual(["proposed", "today"]);
    }
  }
});

test("a stack with no result yet adds no lines", () => {
  const lines = logOf(
    "Lose 1 zone",
    { today: results.today },
    stacks,
    "zone",
    null,
  );
  expect(lines.some(({ side }) => side === "proposed")).toBe(false);
});

test("the copied log is plain text, one aligned line per event", () => {
  expect(stamp(43.098)).toBe("+43.1s");
  expect(stamp(-5)).toBe("−5.0s");
  const text = plainLog([
    { at: 0, side: null, text: "Lose 1 zone begins", because: "" },
    {
      at: 30,
      side: "today",
      text: "us-east-1a leaves DNS",
      because: "nodeFailover 30",
    },
  ]);
  expect(text).toBe(
    [
      "   +0.0s  Both      Lose 1 zone begins",
      "  +30.0s  Current   us-east-1a leaves DNS (nodeFailover 30)",
    ].join("\n"),
  );
});

test("what both stacks did alike is one line", () => {
  const same = { today: results.today, proposed: results.today };
  const both = { today: stacks.today, proposed: stacks.today };
  const lines = logOf("Lose 1 zone", same, both, "zone", null);
  expect(lines.every(({ side }) => side === null)).toBe(true);
  expect(lines.filter(({ begins }) => begins)).toHaveLength(1);
  expect(lines.length).toBe(
    logOf("Lose 1 zone", { today: results.today }, stacks, "zone", null).length,
  );
});

test("Custom has no start line of its own", () => {
  const lines = logOf("Custom", results, stacks, "own", null);
  expect(lines.some(({ text }) => text.endsWith("begins"))).toBe(false);
});

test("the lines reached by a time are found without scanning them all", () => {
  const lines = logOf("Lose 1 zone", results, stacks, "zone", null);
  for (const time of [-100, 0, 30, 43.2, 1e6]) {
    expect(reachedBy(lines, time)).toBe(
      lines.filter(({ at }) => at <= time).length,
    );
  }
});
