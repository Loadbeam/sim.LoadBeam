import type { Bill, BillLine } from "@loadbeam/engine/cost/bill.ts";
import { MONTH, type Verdict } from "@loadbeam/engine/engine/goal.ts";
import type { Result } from "@loadbeam/engine/engine/types.ts";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import {
  capNote,
  FAILS_AT,
  FAILURES,
} from "@loadbeam/engine/scenarios/failures.ts";
import { playsAs, targetsOf } from "@loadbeam/engine/scenarios/own.ts";
import {
  buildStack,
  buildUsage,
  customerGroups,
} from "@loadbeam/engine/scenarios/setup.ts";
import {
  encodeLink,
  type Shared,
  type StackFile,
} from "@loadbeam/engine/scenarios/share.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { shownKeys, value } from "../differences.ts";
import { renderFlow } from "../draw-flow.ts";
import { FIRST, LAST, NEAR, TICKS } from "../draw-track.ts";
import { field } from "../fields.ts";
import { AVAILABILITY, judge, normalRate } from "../judge.ts";
import { notesAt } from "../notes.ts";
import { ownOnScreen } from "../state.ts";
import { clientsAt, dotFor, ratesAt, trafficAt } from "../traffic.ts";
import { causesInShort, clock, duration, finding, stories } from "../words.ts";
import {
  budgetWords,
  cents,
  FONTS,
  headline,
  INK,
  kept,
  LOGO,
  listing,
  many,
  nines,
  number,
  outage,
  PARTS,
  PATTERNS,
  plot,
  position,
  rate,
  recovery,
  used,
} from "./parts.ts";
import styles from "./report.css?raw";
import { escapeHtml, SvgPen } from "./svg-pen.ts";

/** One failure the file tested, as the command line ran it. */
export interface StackTest {
  id: string;
  name: string;
  result: Result;
  verdict: Verdict;
}

export interface StackReportInput {
  file: StackFile;
  tests: readonly StackTest[];
  bill: Bill;
  /** The stack file's name, without its folders. */
  name: string;
  date: Date;
  version: string;
}

/** Opens on Proposed: its diagram large, and only its events. */
const SIMULATOR = "https://sim.loadbeam.io/app/?view=proposed";

/**
 * The report for one stack file: every failure it tests, judged against the
 * goal, with no second stack to compare. One page that works offline, with no
 * scripts and nothing from outside.
 */
export function buildStackReport(input: StackReportInput): string {
  const { file, tests, bill, name, date, version } = input;
  const { load, goal, counts } = file;
  const setup = file.stack;
  const stack = buildStack(setup);
  const usage = buildUsage(load);
  const day = date.toLocaleDateString("en", { dateStyle: "long" });
  const goalLine = `<i class="goal" style="left:${position(goal.recovery)}"></i>`;
  const missed = tests.filter(({ verdict }) => !verdict.met);
  // The simulator shows two stacks, so the file's stack opens as both.
  const shared: Shared = {
    today: setup,
    proposed: setup,
    load,
    goal,
    own: null,
    failure: (missed[0] ?? tests[0])?.id ?? file.failures[0] ?? "target",
    // A file may list failures in any order; a link lists them as the
    // simulator plays them.
    tests: FAILURES.map(({ id }) => id).filter((id) =>
      tests.some((each) => each.id === id),
    ),
    counts,
  };
  const link = SIMULATOR + encodeLink(shared);
  const normal = normalRate(load);
  const allowed = (availability: number) => normal * MONTH * (1 - availability);

  // The goal decides the verdict, as the exit code does. The SLO comes second.
  const card = ({ name, result, verdict }: StackTest) => {
    const top = `<div class="top"><b>${escapeHtml(name)}</b><span>Goal ${goal.recovery} s</span></div>`;
    if (verdict.why !== null) {
      return `<div class="slo">${top}<div class="big">Can’t happen</div><p>${escapeHtml(verdict.why)}</p></div>`;
    }
    const gone = verdict.budgetGoneAfter;
    const slo = kept(verdict)
      ? `<strong>Within the ${nines(goal.availability)} SLO:</strong> ${used(verdict.budgetUsed)} of the month’s error budget.`
      : `<strong>Breaks the ${nines(goal.availability)} SLO:</strong> ${
          gone === null
            ? `${used(verdict.budgetUsed)} of the month’s error budget.`
            : `the month’s error budget is gone ${duration(gone)} after the failure.`
        }`;
    const width = Math.min(100, verdict.budgetUsed * 100).toFixed(1);
    return `<div class="slo${verdict.met ? "" : " broke"}${kept(verdict) ? " kept" : ""}">${top}<div class="big">${verdict.met ? "Meets the goal" : "Misses the goal"}</div><p>${recovery(result, goal.recovery)}</p><p class="small">Error budget used</p><div class="meter" aria-hidden="true"><i style="width:${width}%"></i></div><p>${slo}</p></div>`;
  };

  const ladder = [...new Set([...AVAILABILITY, goal.availability])]
    .sort((a, b) => a - b)
    .map((availability) => {
      const mine = availability === goal.availability;
      const cells = tests
        .map(({ result, verdict: own }) => {
          const verdict = mine
            ? own
            : judge(result, {
                load,
                today: setup,
                goal: { ...goal, availability },
              });
          if (verdict.why !== null) return "<td>Can’t happen</td>";
          const gone = verdict.budgetGoneAfter;
          if (gone !== null) {
            return `<td class="bad">Gone after ${duration(gone)}</td>`;
          }
          return kept(verdict)
            ? `<td>${used(verdict.budgetUsed)} used, holds</td>`
            : `<td class="bad">${used(verdict.budgetUsed)} used, broken</td>`;
        })
        .join("");
      return `<tr${mine ? ' class="mine"' : ""}><th scope="row">${nines(availability)}${mine ? ", your goal" : ""}</th><td class="num">${many(allowed(availability))}</td><td class="num">${outage(MONTH * (1 - availability))}</td>${cells}</tr>`;
    })
    .join("");

  const byHand = new Set(["by hand", "from the list"]);
  const eventText = ({ text, because }: { text: string; because: string }) =>
    `${escapeHtml(text)} <span class="note">${escapeHtml(because)}</span>`;
  const ticks = TICKS.filter((time) => Math.abs(time - goal.recovery) > NEAR)
    .map((time) => `<span style="left:${position(time)}">+${time} s</span>`)
    .join("");
  const axis = `<div class="axis">${goal.recovery > NEAR ? `<span style="left:${position(0)}">Failure</span>` : ""}<span class="g" style="left:${position(goal.recovery)}">Goal ${goal.recovery} s</span>${ticks}</div>`;

  const traffic = (id: string, result: Result, label: string) => {
    const under = playsAs(id, null);
    const moment = Math.min(
      LAST - 5,
      Math.round((result.timeToRecovery || 0) + 15),
    );
    const time = moment + FAILS_AT;
    const rates = ratesAt(load, under, time);
    const peak = Math.max(
      ...[0, FAILS_AT].map((at) =>
        ratesAt(load, under, at).reduce((sum, one) => sum + one, 0),
      ),
    );
    const flows = trafficAt(result, stack, time, rates);
    const pen = new SvgPen();
    renderFlow(
      pen,
      { width: 1000, height: 260 },
      INK,
      {
        traffic: flows,
        stack,
        notes: notesAt(
          targetsOf(ownOnScreen(id, shared, "proposed"), stack, "proposed"),
          result,
          flows,
          time,
        ),
        clients: clientsAt(load, under, time),
        // A drawn target may stand for several, with their combined capacity.
        capacity: setup.capacity * (stack.represents ?? 1),
        peak,
        perDot: dotFor(peak),
      },
      0,
    );
    return `<h4>Traffic ${moment} s after the failure</h4><p class="note">Width is requests per second, red is failing, and each other colour is the region serving it. One dot is ${dotFor(peak)} requests per second.</p><div class="scroll" tabindex="0" role="region" aria-label="${escapeHtml(label)}, traffic"><svg class="flow" viewBox="0 0 1000 260" role="img" aria-label="Traffic ${moment} seconds after the failure">${pen}</svg></div>`;
  };

  const detail = ({ id, name, result, verdict }: StackTest) => {
    const told = stories(result, stack, null);
    const detected = result.timeToDetection;
    // The engine times the first routing change; the story only words it.
    const said =
      detected === null
        ? undefined
        : told.find(
            ({ at, because }) =>
              Math.round(at) === Math.round(detected) && !byHand.has(because),
          );
    const lost =
      result.failed > 0
        ? `${number(result.failed / result.sampleRatio, 0)}: ${causesInShort(result)}`
        : "None";
    const budget = budgetWords(verdict);
    const pins = told
      .filter(
        ({ at, because }) => at >= FIRST && at <= LAST && !byHand.has(because),
      )
      .map(({ at }) => `<i class="pin" style="left:${position(at)}"></i>`)
      .join("");
    const stages = [
      [
        "First routing change",
        detected === null
          ? "None"
          : `${clock(Math.round(detected))}${said ? ` ${eventText(said)}` : ""}`,
      ],
      ["Under 1% failing", headline(result)],
      ["Failed requests", lost],
      [
        "Error budget",
        budget ? budget.charAt(0).toUpperCase() + budget.slice(1) : "None used",
      ],
    ]
      .map(
        ([stage, what]) =>
          `<tr><th scope="row">${stage}</th><td>${what}</td></tr>`,
      )
      .join("");
    const events = told
      .map(
        ({ at, text, because }) =>
          `<tr><td class="num">${clock(Math.round(at))}</td><td>${escapeHtml(text)}</td><td class="note">${escapeHtml(because)}</td></tr>`,
      )
      .join("");
    const capped = capNote(id, counts, [{ name: "This stack", stack }]);
    return `<article class="one${verdict.met ? "" : " bad"}"><h3>${escapeHtml(name)} <span class="verdict">${verdict.met ? "Meets the goal" : "Misses the goal"}</span></h3>${capped ? `<p>${escapeHtml(capped)}</p>` : ""}<p>${escapeHtml(finding("The stack", result, verdict, goal.recovery))}</p>
<div class="race"><b>Requests</b><div class="lane">${plot(result)}${goalLine}${pins}</div>${axis}</div>
<table class="stages"><tbody>${stages}</tbody></table>
${events ? `<table class="events"><thead><tr><th scope="col" class="num">Time</th><th scope="col">What happened</th><th scope="col">Setting behind it</th></tr></thead><tbody>${events}</tbody></table>` : "<p>The stack did not change its routing.</p>"}
${traffic(id, result, name)}</article>`;
  };

  const settings = shownKeys(shared)
    .map(
      (key) =>
        `<tr><th scope="row">${escapeHtml(field(key).label)}</th><td>${escapeHtml(value(setup, key) ?? "")}</td></tr>`,
    )
    .join("");
  const part = (parts: BillLine["part"][]) =>
    bill.lines
      .filter((line) => parts.includes(line.part))
      .reduce((sum, { total }) => sum + total, 0);
  const millions = (normal * usage.hours * 3600) / 1e6;
  const perMillion = (n: number) => (n < 0.01 ? rate(n) : cents(n));
  const costRows = PARTS.map(
    ([heading, parts]) =>
      `<tr><th scope="row">${heading}</th><td class="num">${cents(part(parts))}</td></tr>`,
  ).join("");
  const costFoot = `<tr class="total"><th scope="row">A month</th><td class="num">${cents(bill.total)}</td></tr><tr><th scope="row">A year</th><td class="num">${cents(bill.total * 12)}</td></tr><tr><th scope="row">Per million requests</th><td class="num">${perMillion(bill.total / millions)}</td></tr>`;
  const customers = customerGroups(load)
    .map(({ name, rate }) => `${name} ${number(rate * load.peak, 0)}/s`)
    .join(", ");
  const verdict =
    missed.length === 0
      ? `Meets the goal in ${tests.length === 1 ? "the one failure" : tests.length === 2 ? "both failures" : `all ${tests.length} failures`} tested`
      : `Misses the goal in ${missed.length} of ${tests.length} ${tests.length === 1 ? "failure" : "failures"}`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:"><title>Loadbeam report, ${escapeHtml(name)}, ${day}</title><style>${FONTS}${styles}</style></head><body>${PATTERNS}
<header class="hero"><div class="in"><div class="bar"><a class="logo" href="https://loadbeam.io/">${LOGO}Loadbeam</a><span>Outage and cost report</span><span class="file">${escapeHtml(name)}</span><span>${day}</span></div>
<h1>${verdict}</h1><p>The goal: recover within ${goal.recovery} s, and keep ${nines(goal.availability)} availability a month.${missed.length > 0 ? ` Missed in ${escapeHtml(listing(missed.map(({ name }) => name)))}.` : ""}</p>
<div class="slos many">${tests.map(card).join("")}</div></div></header>
<main class="in"><section><h2>Which SLO this stack can promise</h2><p>Each failure against common availability targets. A month is ${usage.hours} hours at normal traffic, ${number(normal, 0)} requests a second. Your goal is marked.</p><div class="scroll" tabindex="0" role="region" aria-label="Which SLO this stack can promise"><table class="ladder"><thead><tr><th scope="col">Availability target</th><th scope="col" class="num">Failed requests allowed a month</th><th scope="col" class="num">As much as a full outage of</th>${tests.map(({ name }) => `<th scope="col">${escapeHtml(name)}</th>`).join("")}</tr></thead><tbody>${ladder}</tbody></table></div><p class="note">Gone after: time from the failure until the month’s budget is spent, projected from the end of the run when the stack does not recover.</p></section>
<section><label class="still"><input type="checkbox" id="still"> Pause traffic</label><h2>Each failure</h2><p>Simulated at ${load.peak}× normal traffic: ${customers}. Red is failing requests, the dotted line is the goal, and each mark is something the stack did, listed with the setting behind it. Each bar ends ${LAST} s after the failure.</p>${tests.map(detail).join("")}</section>
<section><h2>Configuration</h2><p>From ${escapeHtml(name)}.</p><table><thead><tr><th scope="col">Setting</th><th scope="col">Value</th></tr></thead><tbody>${settings}</tbody></table></section>
<section><h2>What it costs</h2><p>On-demand list prices, a month of ${usage.hours} hours at normal traffic.</p><table class="costs one-stack"><thead><tr><th scope="col">Part</th><th scope="col" class="num">A month</th></tr></thead><tbody>${costRows}</tbody><tfoot>${costFoot}</tfoot></table></section>
<section class="caveats"><h3>Read this before you rely on it</h3><p>Loadbeam models how AWS behaves, not your exact system. Use this to compare designs, not to predict a real outage or a real bill. Every request opens its own connection here, so clients that reuse connections recover later than shown.</p><p>Prices are AWS on-demand list prices from ${AWS_PRICES.checkedOn}. A month is ${usage.hours} hours at normal traffic, with an average response of ${load.responseKb} KB. Not counted: storage, NAT, cross-zone traffic, public IPv4 addresses, taxes and your discounts. With auto scaling, the targets per zone are counted, not what it adds at peak.</p><p>To watch it run, or compare it with another design, <a href="${escapeHtml(link)}">open this stack in Loadbeam</a>. Made by loadbeam ${escapeHtml(version)} on the command line, with engine version ${ENGINE_VERSION}.</p></section></main>
<footer><div class="in"><p>Version ${escapeHtml(version)}</p><p>Product names belong to their owners. Loadbeam is not affiliated with any vendor it simulates.</p></div></footer></body></html>`;
}
