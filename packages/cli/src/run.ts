import { judge } from "@loadbeam/cockpit/judge.ts";
import { type Line, logOf } from "@loadbeam/cockpit/log.ts";
import { buildStackReport } from "@loadbeam/cockpit/report/stack-report.ts";
import {
  causesInShort,
  finding,
  outcome,
  REASON_NAMES,
} from "@loadbeam/cockpit/words.ts";
import { bill } from "@loadbeam/engine/cost/bill.ts";
import type { Verdict } from "@loadbeam/engine/engine/goal.ts";
import { SAMPLE_LIMIT, simulate } from "@loadbeam/engine/engine/simulate.ts";
import { REASONS, type Result } from "@loadbeam/engine/engine/types.ts";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import { failuresFor, labelOf } from "@loadbeam/engine/scenarios/own.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
} from "@loadbeam/engine/scenarios/setup.ts";
import type { StackFile } from "@loadbeam/engine/scenarios/share.ts";
import { ALB_DEFAULTS } from "@loadbeam/engine/vendors/aws-alb.ts";
import { NLB_DEFAULTS } from "@loadbeam/engine/vendors/aws-nlb.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";

/** One failure, run on the file's stack, and what it means against the goal. */
export interface Tested {
  id: string;
  name: string;
  result: Result;
  verdict: Verdict;
  /** The stack's events, as the Events log shows them. */
  log: Line[];
}

/** Every failure the file asks for, with the simulator's own engine and rules. */
export function runStacks(file: StackFile): Tested[] {
  const scenario = buildScenario(file.load);
  const stack = buildStack(file.stack);
  // The simulator judges against Current's stack only to time the failure,
  // which every stack shares, so this stack serves as well.
  const plan = { load: file.load, today: file.stack, goal: file.goal };
  return file.failures.map((id) => {
    const failures = failuresFor(id, null, stack, file.counts);
    const result = simulate({ ...scenario, failures }, stack, SAMPLE_LIMIT);
    const name = labelOf(id, file.counts);
    const log = logOf(
      name,
      { proposed: result },
      { today: stack, proposed: stack },
      id,
      null,
    );
    return { id, name, result, verdict: judge(result, plan), log };
  });
}

/** The stack meets the goal in every failure tested. */
export const passed = (tested: readonly Tested[]): boolean =>
  tested.every(({ verdict }) => verdict.met);

/** Requests that failed, scaled back up from the sample the engine kept. */
const failedRequests = (result: Result) =>
  Math.round(result.failed / result.sampleRatio);

/** For scripts, CI and agents: every number, and every event with its setting. */
export function toJson(
  file: StackFile,
  tested: readonly Tested[],
  version: string,
): object {
  return {
    loadbeam: version,
    engine: ENGINE_VERSION,
    goal: {
      recoverySeconds: file.goal.recovery,
      availability: file.goal.availability,
    },
    passed: passed(tested),
    monthlyCost: Math.round(monthlyCost(file) * 100) / 100,
    failures: tested.map(({ id, name, result, verdict, log }) => ({
      id,
      name,
      met: verdict.met,
      outcome: outcome(result),
      recoverySeconds:
        result.timeToRecovery === null
          ? null
          : Math.round(result.timeToRecovery * 10) / 10,
      failedRequests: failedRequests(result),
      failedByReason: Object.fromEntries(
        REASONS.filter((reason) => result.failedByReason[reason] > 0).map(
          (reason) => [
            REASON_NAMES[reason],
            Math.round(result.failedByReason[reason] / result.sampleRatio),
          ],
        ),
      ),
      errorBudgetUsed: Math.round(verdict.budgetUsed * 1e6) / 1e6,
      errorBudgetGoneAfterSeconds:
        verdict.budgetGoneAfter === null
          ? null
          : Math.round(verdict.budgetGoneAfter),
      cannotHappen: result.cannotHappen,
      events: log.map(({ at, text, because }) => ({
        at: Math.round(at * 10) / 10,
        text,
        setting: because === "" ? null : because,
      })),
    })),
  };
}

/** The colours of the simulator's Events console, for a terminal that has them. */
export interface Paint {
  quiet(text: string): string;
  bad(text: string): string;
  strong(text: string): string;
}

export const PLAIN: Paint = {
  quiet: (text) => text,
  bad: (text) => text,
  strong: (text) => text,
};

const stamp = (at: number) =>
  `${at < 0 ? "−" : "+"}${Math.abs(at).toFixed(1)}s`.padStart(8);

const every = (count: number) =>
  count === 1
    ? "the one failure tested"
    : count === 2
      ? "both failures tested"
      : `all ${count} failures tested`;

/** "$1,234". */
export const money = (dollars: number): string =>
  `$${Math.round(dollars).toLocaleString("en")}`;

/** A line of the results, and for an event, its time in the failure. */
export interface Timed {
  text: string;
  at?: number;
}

/**
 * For people: the goal and cost, each failure's events as the Events log
 * shows them, then a verdict. Events carry their time, so a terminal can
 * play them at the simulator's speed.
 */
export function toLines(
  file: StackFile,
  tested: readonly Tested[],
  paint: Paint = PLAIN,
): Timed[] {
  const goal = file.goal.recovery;
  const out: Timed[] = [
    {
      text: paint.quiet(
        `Goal: recover within ${goal} s, and keep ${file.goal.availability * 100}% availability.`,
      ),
    },
    { text: paint.quiet(`Cost: ${money(monthlyCost(file))} a month.`) },
  ];
  for (const { name, result, verdict, log } of tested) {
    out.push({ text: "" }, { text: paint.strong(name) });
    for (const { at, text, because, begins } of log) {
      const what = begins ? paint.bad(text) : text;
      const why = because ? paint.quiet(`  ${because}`) : "";
      out.push({ text: `${paint.quiet(stamp(at))}  ${what}${why}`, at });
    }
    const lost =
      result.failed > 0
        ? ` ${failedRequests(result).toLocaleString("en")} failed requests: ${causesInShort(result)}.`
        : "";
    const line = `${finding("The stack", result, verdict, goal)}${lost} ${verdict.met ? "Meets the goal." : "Misses the goal."}`;
    out.push({ text: `  ${verdict.met ? line : paint.bad(line)}` });
    const floor = dnsFloor(file);
    if (
      !verdict.met &&
      floor > goal &&
      log.some(({ because }) => because.startsWith("nodeFailover"))
    ) {
      out.push({
        text: paint.quiet(
          `  Through DNS, no setting recovers from a lost zone in under about ${floor} s: see loadbeam explain nodeFailover. Global Accelerator doesn't wait for DNS. Try --set stack.entry=accelerator.`,
        ),
      });
    }
  }
  const missed = tested.filter(({ verdict }) => !verdict.met);
  out.push(
    { text: "" },
    {
      text:
        missed.length === 0
          ? paint.strong(`Meets the goal in ${every(tested.length)}.`)
          : paint.bad(
              `Misses the goal in ${missed.length} of ${tested.length}: ${missed.map(({ name }) => name).join(", ")}.`,
            ),
    },
  );
  return out;
}

/**
 * The least time a lost zone takes when clients find the stack through DNS: its
 * node's address leaves DNS, then clients' copies of it expire.
 */
function dnsFloor(file: StackFile): number {
  if (file.stack.entry === "accelerator") return 0;
  const { nodeFailover, dnsTtl } =
    file.stack.balancer === "NLB" ? NLB_DEFAULTS : ALB_DEFAULTS;
  return nodeFailover + dnsTtl;
}

/** The results all at once, for a file, a pipe or a test. */
export const toText = (
  file: StackFile,
  tested: readonly Tested[],
  paint: Paint = PLAIN,
): string =>
  `${toLines(file, tested, paint)
    .map(({ text }) => text)
    .join("\n")}\n`;

/** A table for a GitHub job summary or a pull request comment. */
export function toMarkdown(file: StackFile, tested: readonly Tested[]): string {
  const rows = tested.map(
    ({ name, result, verdict }) =>
      `| ${name} | ${verdict.met ? "✅ Meets" : "❌ Misses"} | ${outcome(result)} |`,
  );
  return [
    "### Loadbeam",
    "",
    `${passed(tested) ? "**Meets the goal in every failure tested.**" : "**Misses the goal.**"} Recover within ${file.goal.recovery} s, ${file.goal.availability * 100}% availability.`,
    "",
    "| Failure | Goal | Result |",
    "|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}

/** What the stack costs a month, in dollars, as the report's bill totals it. */
export function monthlyCost(file: StackFile): number {
  return bill(
    buildStack(file.stack),
    file.stack.instanceType,
    buildUsage(file.load),
    AWS_PRICES,
  ).total;
}

/** Requests that failed in every failure tested, added up. */
export const failedInAll = (tested: readonly Tested[]): number =>
  tested.reduce((sum, { result }) => sum + failedRequests(result), 0);

/**
 * The slowest recovery across the failures, in seconds: 0 when nothing
 * failed, and Infinity when the stack never recovered from one.
 */
export function slowest(tested: readonly Tested[]): number {
  let worst = 0;
  for (const { result } of tested) {
    if (result.failed === 0) continue;
    worst = Math.max(worst, result.timeToRecovery ?? Number.POSITIVE_INFINITY);
  }
  return worst;
}

/** The report for the file: one page, with the bill the simulator would show. */
export function reportOf(
  file: StackFile,
  tested: readonly Tested[],
  made: { name: string; date: Date; version: string },
): string {
  const { stack, load } = file;
  return buildStackReport({
    file,
    tests: tested,
    bill: bill(
      buildStack(stack),
      stack.instanceType,
      buildUsage(load),
      AWS_PRICES,
    ),
    ...made,
  });
}
