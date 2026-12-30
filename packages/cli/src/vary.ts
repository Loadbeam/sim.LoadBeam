// --vary: the stack run once for each combination of values, a table to
// compare them, and the best one: the cheapest that meets the goal.
import type { StackFile } from "@loadbeam/engine/scenarios/share.ts";
import { type Assignment, apply } from "./change.ts";
import {
  failedInAll,
  monthlyCost,
  type Paint,
  passed,
  runStacks,
  slowest,
  type Tested,
  toJson,
} from "./run.ts";

export interface Run {
  /** Its number in the table, from 1. */
  number: number;
  values: Assignment[];
  /** Settings changed with them, to keep the stack consistent. */
  alongside: { path: string; value: unknown }[];
  file: StackFile;
  tested: Tested[];
  met: boolean;
  missed: number;
  cost: number;
  recovers: number;
  failed: number;
}

/** Every combination, run in turn. `progress` is told after each one. */
export function runAll(
  base: StackFile,
  combinations: readonly Assignment[][],
  progress: (done: number) => void,
): Run[] {
  return combinations.map((values, index) => {
    const { file, alongside } = apply(base, values);
    const tested = runStacks(file);
    progress(index + 1);
    return {
      number: index + 1,
      values,
      alongside,
      file,
      tested,
      met: passed(tested),
      missed: tested.filter(({ verdict }) => !verdict.met).length,
      cost: monthlyCost(file),
      recovers: slowest(tested),
      failed: failedInAll(tested),
    };
  });
}

/**
 * The cheapest run that meets the goal in every failure, then the fastest.
 * When none does, the closest: fewest failures missed, then fastest.
 */
export function bestOf(
  runs: readonly Run[],
): { run: Run; met: boolean } | null {
  const met = runs.filter((run) => run.met);
  const pool = met.length > 0 ? met : runs;
  const [first] = [...pool].sort((a, b) =>
    met.length > 0
      ? a.cost - b.cost || a.recovers - b.recovers || a.number - b.number
      : a.missed - b.missed || a.recovers - b.recovers || a.number - b.number,
  );
  return first ? { run: first, met: met.length > 0 } : null;
}

const money = (dollars: number) =>
  `$${Math.round(dollars).toLocaleString("en")}`;

const recovery = (seconds: number) =>
  seconds === Number.POSITIVE_INFINITY
    ? "never"
    : seconds === 0
      ? "—"
      : `${Math.round(seconds)} s`;

/** The table, with the best run named above it. */
export function toTable(runs: readonly Run[], paint: Paint): string {
  const first = runs[0];
  if (!first) return "";
  const failures = first.tested.length;
  const best = bestOf(runs);
  const names = first.values.map(
    ({ setting }) => setting.path.split(".").at(-1) ?? "",
  );
  const head = ["#", ...names, "Goal", "Recovers", "Failed", "Per month"];
  const rows = runs.map((run) => [
    String(run.number),
    ...run.values.map(({ value }) => String(value)),
    run.met ? "meets" : `misses ${run.missed}/${failures}`,
    recovery(run.recovers),
    run.failed.toLocaleString("en"),
    money(run.cost),
  ]);
  const widths = head.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => (row[column] ?? "").length)),
  );
  // Numbers line up on the right, words on the left.
  const right = new Set([head.length - 3, head.length - 2, head.length - 1]);
  const line = (cells: string[]) =>
    ` ${cells
      .map((cell, column) =>
        right.has(column)
          ? cell.padStart(widths[column] ?? 0)
          : cell.padEnd(widths[column] ?? 0),
      )
      .join("  ")
      .trimEnd()}`;
  const out = [
    `${runs.length} runs, each testing ${failures} ${failures === 1 ? "failure" : "failures"}.`,
    best === null
      ? ""
      : best.met
        ? paint.strong(
            `Best: #${best.run.number}, the cheapest that meets the goal in every failure.`,
          )
        : paint.bad(
            `No run meets the goal in every failure. Closest: #${best.run.number}, which misses ${best.run.missed}.`,
          ),
    "",
    paint.quiet(line(head)),
    ...runs.map((run, index) => {
      const text = line(rows[index] ?? []);
      return run.met ? text : paint.bad(text);
    }),
  ];
  const also = runs.filter(({ alongside }) => alongside.length > 0);
  if (also.length > 0) {
    out.push(
      "",
      paint.quiet(
        "To keep each stack consistent, as the simulator does, these runs also change:",
      ),
      ...also.map(({ number, alongside }) =>
        paint.quiet(
          `  #${number}: ${alongside.map(({ path, value }) => `${path} ${String(value)}`).join(", ")}`,
        ),
      ),
    );
  }
  return `${out.join("\n")}\n`;
}

/** For scripts and agents: every run, with its values and full results. */
export function varyJson(runs: readonly Run[], version: string): object {
  const best = bestOf(runs);
  return {
    loadbeam: version,
    best: best?.met ? best.run.number : null,
    closest: best && !best.met ? best.run.number : null,
    runs: runs.map((run) => ({
      number: run.number,
      values: Object.fromEntries(
        run.values.map(({ setting, value }) => [setting.path, value]),
      ),
      alsoChanged: Object.fromEntries(
        run.alongside.map(({ path, value }) => [path, value]),
      ),
      monthlyCost: Math.round(run.cost * 100) / 100,
      slowestRecoverySeconds:
        run.recovers === Number.POSITIVE_INFINITY
          ? null
          : Math.round(run.recovers * 10) / 10,
      failedRequests: run.failed,
      ...toJson(run.file, run.tested, version),
    })),
  };
}
