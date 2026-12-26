import type { Bill, BillLine } from "../../cost/bill.ts";
import { MONTH, type Verdict } from "../../engine/goal.ts";
import { REASONS, type Reason, type Result } from "../../engine/types.ts";
import { ENGINE_VERSION } from "../../engine/version.ts";
import { WORLDWIDE_SOURCE } from "../../scenarios/countries.ts";
import { capNote, FAILS_AT } from "../../scenarios/failures.ts";
import {
  labelOf,
  listed,
  OWN,
  ownOf,
  playsAs,
  targetsOf,
} from "../../scenarios/own.ts";
import {
  buildStack,
  buildUsage,
  customerGroups,
  type Setup,
} from "../../scenarios/setup.ts";
import type { Shared } from "../../scenarios/share.ts";
import { AWS_PRICES } from "../../vendors/aws-prices.ts";
import { differences, shownKeys, value } from "../app/differences.ts";
import { renderFlow } from "../app/draw-flow.ts";
import { FIRST, LAST, NEAR, TICKS } from "../app/draw-track.ts";
import { field } from "../app/fields.ts";
import { AVAILABILITY, judge, normalRate } from "../app/judge.ts";
import { notesAt } from "../app/notes.ts";
import { ownOnScreen } from "../app/state.ts";
import { clientsAt, dotFor, ratesAt, trafficAt } from "../app/traffic.ts";
import {
  causesInShort,
  clock,
  dollars,
  duration,
  finding,
  percent,
  REASON_NAMES,
  reasons,
  sequence,
  stories,
} from "../app/words.ts";
import type { Palette } from "../canvas.ts";
import { RING_SVG } from "../logo.ts";
import barlow400 from "./fonts/barlow-400.woff2?inline";
import barlow600 from "./fonts/barlow-600.woff2?inline";
import condensed700 from "./fonts/barlow-semi-condensed-700.woff2?inline";
import mono600 from "./fonts/red-hat-mono-600.woff2?inline";
import styles from "./report.css?raw";
import { escapeHtml, SvgPen } from "./svg-pen.ts";

type Side = "today" | "proposed";
const SIDES = ["today", "proposed"] as const;
const NAMES = { today: "Current", proposed: "Proposed" } as const;

export interface ReportInput {
  shared: Shared;
  results: Record<Side, Record<string, Result>>;
  verdicts: Record<Side, Record<string, Verdict>>;
  bills: Record<Side, Bill>;
  link: string;
  date: Date;
  /** The release, as the landing page shows it. */
  version: string;
}

/** Paper colours. The report is always light, so that it prints. */
const INK: Palette = {
  blue: "#86a1ef",
  gold: "#f2b91d",
  teal: "#5fbfb2",
  violet: "#b293e6",
  fail: "#d3123f",
  ink: "#111214",
  ground: "#ffffff",
  empty: "#f0f0f2",
  quiet: "#55585f",
  line: "#d9dade",
};

const FONTS = [
  ["Barlow", 400, barlow400],
  ["Barlow", 600, barlow600],
  ["Barlow Semi Condensed", 700, condensed700],
  ["Red Hat Mono", 600, mono600],
]
  .map(
    ([family, weight, url]) =>
      `@font-face{font-family:"${family}";font-weight:${weight};src:url(${url}) format("woff2")}`,
  )
  .join("");

const LOGO = RING_SVG;

const number = (n: number, digits = 1) =>
  n.toLocaleString("en", { maximumFractionDigits: digits });
const cents = (n: number) =>
  `$${n.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Whole cents at least, and as many more digits as AWS gives. */
const rate = (price: number) =>
  `$${price.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 5 })}`;
/** Global Accelerator's price table uses codes for where clients are. */
const AREAS: Record<string, string> = {
  NA: "North America",
  SA: "South America",
  EU: "Europe",
  IN: "India",
  AP: "Asia Pacific",
  AU: "Australia",
};
const areas = (unit: string) =>
  unit.replace(/^GB to (\w+)$/, (_, code) => `GB to ${AREAS[code] ?? code}`);
const position = (time: number) =>
  `${(((time - FIRST) / (LAST - FIRST)) * 100).toFixed(2)}%`;
const sentAt = (result: Result, step: number): number => {
  const [link] = result.links;
  if (!link) return 0;
  const size = link.from * link.to;
  return link.sent
    .subarray(step * size, (step + 1) * size)
    .reduce((sum, n) => sum + n, 0);
};

/** Marks drawn over the red, so a reason does not depend on colour. */
const MARKS: Record<Reason, string> = {
  timedOut: "",
  refused: "M0 4L4 0",
  targetFull: "M1.5 2h1",
  certificate: "M0 2h4",
};
const PATTERNS = `<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs>${REASONS.filter(
  (reason) => MARKS[reason] !== "",
)
  .map(
    (reason) =>
      `<pattern id="${reason}" width="4" height="4" patternUnits="userSpaceOnUse"><path d="${MARKS[reason]}" stroke="#fff" fill="none"/></pattern>`,
  )
  .join("")}</defs></svg>`;
/** Gold marks a change; this says the same without colour. */
const CHANGED = '<span class="sr"> (changed)</span>';
const marked = (reason: Reason, d: string) =>
  `<path class="ko" d="${d}"/>${MARKS[reason] === "" ? "" : `<path fill="url(#${reason})" d="${d}"/>`}`;

/** Failed and sent requests in a span of steps. */
function failingShare(result: Result, from: number, to: number): number {
  let sent = 0;
  let failed = 0;
  for (let step = from; step < to; step++) {
    sent += sentAt(result, step);
    for (const reason of REASONS)
      failed += result.failedPerStep[reason][step] ?? 0;
  }
  return sent > 0 ? failed / sent : 0;
}

/** A share of the error budget, with more digits when it is small. */
function used(share: number): string {
  const value = share * 100;
  if (value > 0 && value < 0.01) return "under 0.01%";
  const digits = value < 1 ? 2 : value < 10 ? 1 : 0;
  return `${value.toLocaleString("en", { maximumFractionDigits: digits })}%`;
}
const nines = (share: number, digits = 3) =>
  `${Number((share * 100).toFixed(digits))}%`;
/** Rounded down, so anything short of all of them never reads as 100%. */
const down = (share: number, digits: number) => {
  const scale = 10 ** digits;
  return `${(Math.floor(share * 100 * scale) / scale).toLocaleString("en", { maximumFractionDigits: digits })}%`;
};
const many = (n: number) =>
  n >= 1e6 ? `${number(n / 1e6, n >= 1e7 ? 1 : 2)} million` : number(n, 0);

const listing = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/** Current then Proposed, or once when they are the same. */
const then = (before: string, after: string) =>
  before === after ? `${before}, both` : `${before} → ${after}`;

/** Downtime the way SLO tables give it. */
function outage(seconds: number): string {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = whole % 60;
  const parts = [
    hours > 0 ? `${hours} h` : "",
    minutes > 0 ? `${minutes} min` : "",
    rest > 0 && hours === 0 ? `${rest} s` : "",
  ].filter(Boolean);
  return parts.join(" ") || "0 s";
}

/** Within the month's budget: the SLO holds. Recovery time is a separate goal. */
const kept = (verdict: Verdict) =>
  verdict.why !== null ||
  (verdict.budgetGoneAfter === null && verdict.budgetUsed < 1);

function budgetWords(verdict: Verdict): string {
  if (verdict.why !== null || verdict.budgetUsed === 0) return "";
  const gone = verdict.budgetGoneAfter;
  return gone === null
    ? `${used(verdict.budgetUsed)} of the error budget`
    : `the whole error budget, gone after ${duration(gone)}`;
}

function recovery(result: Result, goal: number): string {
  if (result.failed === 0) return "No failed requests.";
  const time = result.timeToRecovery;
  if (time === null) {
    const end = FAILS_AT + LAST;
    const still = percent(failingShare(result, end - 30, end));
    return `Did not recover. ${still} of requests still failing when the run ends, ${LAST} s after the failure.`;
  }
  if (time === 0) return "Stayed under 1% of requests failing throughout.";
  const seconds = Math.round(time);
  const gap = Math.abs(goal - seconds);
  const against =
    gap === 0 ? "right on" : `${gap} s ${seconds < goal ? "inside" : "over"}`;
  return `Recovered in ${seconds} s, ${against} the ${goal} s recovery goal.`;
}

function plot(result: Result): string {
  const seconds = LAST - FIRST;
  const off = result.cannotHappen !== null;
  const base = new Float64Array(seconds).fill(20);
  const bad = REASONS.map((reason) => {
    let d = "";
    for (let i = 0; i < seconds; i++) {
      const step = i + FIRST + FAILS_AT;
      const failed = result.failedPerStep[reason][step] ?? 0;
      const high = failed > 0 ? (20 * failed) / sentAt(result, step) : 0;
      if (high < 0.1) continue;
      const from = base[i] ?? 20;
      base[i] = from - high;
      d += `M${i} ${from.toFixed(1)}V${(from - high).toFixed(1)}h1.02V${from.toFixed(1)}z`;
    }
    return d && marked(reason, d);
  }).join("");
  return `<svg class="plot" viewBox="0 0 ${seconds} 20" preserveAspectRatio="none" aria-hidden="true"><path class="${off ? "off" : "ok"}" d="M0 0h${seconds}v20H0z"/>${off ? "" : bad}</svg>`;
}

function headline(result: Result): string {
  if (result.cannotHappen !== null) return "Can’t happen";
  if (result.failed === 0) return "No errors";
  if (result.timeToRecovery === null) return "Did not recover";
  if (result.timeToRecovery === 0) return "Under 1%";
  return `${Math.round(result.timeToRecovery)}\u00a0s`;
}

const CALCULATOR = "https://calculator.aws/#/createCalculator";

/** How a line adds up, where to check it, and what to enter there. */
function explain(
  { part, region, items, traffic }: BillLine,
  setup: Setup,
): { name: string; sum: string; place: string; url: string; enter: string } {
  const sum = items
    .filter(({ quantity }) => quantity > 0)
    .map(({ quantity, unit, price }) =>
      unit === "queries"
        ? `${number(quantity / 1e6)} million queries × ${rate(price * 1e6)}`
        : `${number(quantity)} ${areas(unit)} × ${rate(price)}`,
    )
    .join(", plus ");
  const where = `Region ${region}.`;
  const zones = setup.regions.find(({ id }) => id === region)?.zones ?? 0;
  const targets = zones * setup.targetsPerZone;
  switch (part) {
    case "targets":
      return {
        name: `${targets} × ${setup.instanceType} in ${region}`,
        sum,
        place: "EC2",
        url: `${CALCULATOR}/ec2-enhancement`,
        enter: `${where} Linux, constant usage, ${targets} instances of ${setup.instanceType}, On-Demand, 100% utilisation. Set storage to 0 GB.`,
      };
    case "loadBalancer": {
      const kind = setup.balancer === "ALB" ? "Application" : "Network";
      return {
        name: `${setup.balancer} in ${region}`,
        sum,
        place: "Elastic Load Balancing",
        url: `${CALCULATOR}/ElasticLoadBalancing`,
        enter: `${where} 1 ${kind} Load Balancer, ${number(traffic?.gbPerHour ?? 0, 2)} GB an hour processed for EC2 targets, ${number(traffic?.newPerSecond ?? 0)} new connections a second, lasting 60 s.`,
      };
    }
    case "accelerator":
      return {
        name: "Global Accelerator",
        sum,
        place: "Global Accelerator pricing",
        url: "https://aws.amazon.com/global-accelerator/pricing/",
        enter:
          "AWS’s calculator does not include this service, so check it against the pricing page.",
      };
    case "dns": {
      const counted = items
        .filter(({ quantity }) => quantity > 0)
        .map(({ quantity, unit }) =>
          unit === "queries"
            ? `${number(quantity / 1e6)} million queries`
            : `${number(quantity)} ${unit}`,
        );
      return {
        name: "Route 53",
        sum,
        place: "Route 53",
        url: `${CALCULATOR}/Route53`,
        enter: `${counted.join(", ")}.${items.some(({ unit }) => unit === "health checks") ? " The first 50 health checks of AWS endpoints are free." : ""}`,
      };
    }
    case "dataOut":
      return {
        name: `Data out from ${region}`,
        sum,
        place: "EC2, data transfer",
        url: `${CALCULATOR}/ec2-enhancement`,
        enter: `${where} ${number(items[0]?.quantity ?? 0)} GB outbound to the internet, after the free 100 GB.`,
      };
  }
}

const PARTS: [string, BillLine["part"][]][] = [
  ["Targets", ["targets"]],
  ["Load balancing", ["loadBalancer"]],
  ["Entry point", ["accelerator", "dns"]],
  ["Data out", ["dataOut"]],
];

/** One page that works offline, with no scripts and nothing from outside. */
export function buildReport(input: ReportInput): string {
  const { shared, results, verdicts, bills, link, date, version } = input;
  const nameFor = (id: string) => labelOf(id, shared.counts);
  const { load, goal, failure, own } = shared;
  const under = playsAs(failure, own);
  const tested = listed(own).filter((id) => shared.tests.includes(id));
  // Custom with nothing broken was never something to test.
  const untested = listed(own).filter(
    (id) => !tested.includes(id) && (id !== OWN || own !== null),
  );
  const of = (side: Side, id: string) => {
    const result = results[side][id];
    const verdict = verdicts[side][id];
    if (!result || !verdict) throw new Error(`No result for ${side}, ${id}.`);
    return { result, verdict };
  };
  const both = (render: (side: Side) => string) => SIDES.map(render).join("");
  const stacks = {
    today: buildStack(shared.today),
    proposed: buildStack(shared.proposed),
  };
  const usage = buildUsage(load);
  const day = date.toLocaleDateString("en", { dateStyle: "long" });
  const goalLine = `<i class="goal" style="left:${position(goal.recovery)}"></i>`;
  const chosen = of("proposed", failure);
  const recovered = chosen.result.timeToRecovery;
  const moment = Math.min(LAST - 5, Math.round((recovered || 0) + 15));
  const rates = ratesAt(load, under, moment + FAILS_AT);
  const peak = Math.max(
    ...[0, FAILS_AT].map((time) =>
      ratesAt(load, under, time).reduce((sum, rate) => sum + rate, 0),
    ),
  );

  const ribbons = (side: Side) => {
    const pen = new SvgPen();
    const { result } = of(side, failure);
    const stack = stacks[side];
    const time = moment + FAILS_AT;
    const traffic = trafficAt(result, stack, time, rates);
    const clients = clientsAt(load, under, time);
    // A drawn target may stand for several, with their combined capacity.
    const capacity = shared[side].capacity * (stack.represents ?? 1);
    const scene = {
      traffic,
      stack,
      notes: notesAt(
        targetsOf(ownOnScreen(failure, shared, side), stack, side),
        result,
        traffic,
        time,
      ),
      clients,
      capacity,
      peak,
      perDot: dotFor(peak),
    };
    renderFlow(pen, { width: 1000, height: 260 }, INK, scene, 0);
    return `<svg class="flow" viewBox="0 0 1000 260" role="img" aria-label="Traffic through ${NAMES[side]}, ${moment} seconds after the failure">${pen}</svg>`;
  };
  const test = (id: string) => {
    const cells = both((side) => {
      const { result, verdict } = of(side, id);
      const { failed, sampleRatio } = result;
      const lost =
        failed > 0
          ? `, ${number(failed / sampleRatio, 0)} failed requests: ${causesInShort(result)}`
          : "";
      const budget = budgetWords(verdict);
      return `<div class="${verdict.met ? "" : "bad"}"><span class="who">${NAMES[side]}</span><div class="lane">${plot(result)}${goalLine}</div><div class="big">${headline(result)}</div>${verdict.met ? "Meets the goal" : "Misses the goal"}${lost}${budget && `. Uses ${budget}`}</div>`;
    });
    const capped = capNote(id, shared.counts, [
      { name: NAMES.today, stack: stacks.today },
      { name: NAMES.proposed, stack: stacks.proposed },
    ]);
    const how =
      id === OWN && own
        ? `<p>${escapeHtml(sequence(own, stacks))}.</p>`
        : capped && `<p>${escapeHtml(capped)}</p>`;
    // The name and its note share a cell, so every failure fills exactly one
    // row of three: the failure, Current and Proposed.
    return `<div class="what"><h3>${nameFor(id)}</h3>${how}</div>${cells}`;
  };

  const seen = REASONS.filter((reason) =>
    SIDES.some((side) =>
      tested.some((id) => of(side, id).result.failedByReason[reason] > 0),
    ),
  );
  const key = seen
    .map(
      (reason) =>
        `<span><svg viewBox="0 0 16 8" aria-hidden="true">${marked(reason, "M0 0h16v8H0z")}</svg>${REASON_NAMES[reason]}</span>`,
    )
    .join("");

  const changes = differences(shared);
  const wide = Math.max(0, ...changes.map(({ label }) => label.length));
  const diff = changes
    .map(
      ({ label, today, proposed }) =>
        `<del>- ${escapeHtml(label.padEnd(wide))}  ${escapeHtml(today)}</del><ins>+ ${escapeHtml(label.padEnd(wide))}  ${escapeHtml(proposed)}</ins>`,
    )
    .join("");
  const settings = shownKeys(shared)
    .map((key) => {
      const [before, after] = SIDES.map((side) => value(shared[side], key));
      return `<tr><th scope="row">${escapeHtml(field(key).label)}</th><td>${escapeHtml(before ?? "")}</td><td${before === after ? "" : ' class="new"'}>${escapeHtml(after ?? "")}${before === after ? "" : CHANGED}</td></tr>`;
    })
    .join("");

  const part = (side: Side, parts: BillLine["part"][]) =>
    bills[side].lines
      .filter((line) => parts.includes(line.part))
      .reduce((sum, { total }) => sum + total, 0);
  const targets = (side: Side) => {
    const stack = stacks[side];
    const simulated = stack.regions
      .flatMap(({ zones }) => zones)
      .reduce((sum, zone) => sum + zone.targets, 0);
    return Math.round(simulated * (stack.represents ?? 1));
  };
  const invoice = (side: Side) => {
    const rows = bills[side].lines
      .map((line) => {
        const { name, sum, place, url, enter } = explain(line, shared[side]);
        return `<tr><th scope="row">${escapeHtml(name)}</th><td>${escapeHtml(sum)}</td><td class="num">${cents(line.total)}</td><td><a class="aws" href="${url}" target="_blank" rel="noreferrer">${place}</a><br>${escapeHtml(enter)}</td></tr>`;
      })
      .join("");
    return `<h3>${NAMES[side]} <span>${dollars(bills[side].total)} a month</span></h3><table class="bill"><thead><tr><th scope="col">Part</th><th scope="col">How it adds up</th><th scope="col" class="num">A month</th><th scope="col">Check it</th></tr></thead><tbody>${rows}</tbody></table>`;
  };
  const ticks = TICKS.filter((time) => Math.abs(time - goal.recovery) > NEAR)
    .map((time) => `<span style="left:${position(time)}">+${time} s</span>`)
    .join("");
  const customers = customerGroups(load)
    .map(({ name, rate }) => `${name} ${number(rate * load.peak, 0)}/s`)
    .join(", ");

  // The SLO: each stack's month against the availability goal.
  const normal = normalRate(load);
  const allowed = (availability: number) => normal * MONTH * (1 - availability);
  const card = (side: Side) => {
    const { result, verdict } = of(side, failure);
    const top = `<div class="top"><b>${NAMES[side]}</b><span>SLO ${nines(goal.availability)} a month</span></div>`;
    if (verdict.why !== null) {
      return `<div class="slo">${top}<div class="big">Can’t happen</div><p>${escapeHtml(verdict.why)}</p></div>`;
    }
    const gone = verdict.budgetGoneAfter;
    const budget =
      gone === null
        ? `<strong>${used(verdict.budgetUsed)}</strong> of ${many(allowed(goal.availability))} failed requests allowed a month, as many as ${outage(MONTH * (1 - goal.availability))} of full outage.`
        : `<strong>All of it, ${duration(gone)} after the failure.</strong> ${used(verdict.budgetUsed)} was gone by the end of the run.`;
    const ends = result.failed === 0 || result.timeToRecovery !== null;
    const [month, share] = ends
      ? [
          "Month availability, if this is the only failure",
          down(1 - result.failed / result.sampleRatio / (normal * MONTH), 4),
        ]
      : [
          "Month availability, if no one steps in",
          `${gone === null ? "Above" : "Below"} ${nines(goal.availability)}`,
        ];
    const served = 1 - failingShare(result, FAILS_AT, FAILS_AT + LAST);
    const width = Math.min(100, verdict.budgetUsed * 100).toFixed(1);
    return `<div class="slo${kept(verdict) ? "" : " broke"}">${top}<div class="big">${kept(verdict) ? "Meets the SLO" : "Breaks the SLO"}</div><p>${recovery(result, goal.recovery)}</p><p class="small">Error budget this failure used</p><div class="meter" aria-hidden="true"><i style="width:${width}%"></i></div><p>${budget}</p><dl><div><dt>${month}</dt><dd>${share}</dd></div><div><dt>Requests served during the failure</dt><dd>${down(served, 1)}</dd></div></dl></div>`;
  };
  const ladder = [...new Set([...AVAILABILITY, goal.availability])]
    .sort((a, b) => a - b)
    .map((availability) => {
      const mine = availability === goal.availability;
      const cells = both((side) => {
        const { result } = of(side, failure);
        const verdict = mine
          ? of(side, failure).verdict
          : judge(result, {
              load,
              today: shared.today,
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
      });
      return `<tr${mine ? ' class="mine"' : ""}><th scope="row">${nines(availability)}${mine ? ", your goal" : ""}</th><td class="num">${many(allowed(availability))}</td><td class="num">${outage(MONTH * (1 - availability))}</td>${cells}</tr>`;
    })
    .join("");

  // One clock for both stacks.
  const told = {
    today: stories(
      of("today", failure).result,
      stacks.today,
      failure === OWN && own ? ownOf(own, "today") : null,
    ),
    proposed: stories(
      of("proposed", failure).result,
      stacks.proposed,
      failure === OWN && own ? ownOf(own, "proposed") : null,
    ),
  };
  const eventText = ({ text, because }: { text: string; because: string }) =>
    `${escapeHtml(text)} <span class="note">${escapeHtml(because)}</span>`;
  const byHand = new Set(["by hand", "from the list"]);
  const second = (time: number) => clock(Math.round(time));
  const stage = (side: Side) => {
    const { result } = of(side, failure);
    const detected = result.timeToDetection;
    // The engine times the first routing change; the story only words it.
    const said =
      detected === null
        ? undefined
        : told[side].find(
            ({ at, because }) =>
              Math.round(at) === Math.round(detected) && !byHand.has(because),
          );
    const lost =
      result.failed > 0
        ? `${number(result.failed / result.sampleRatio, 0)}: ${causesInShort(result)}`
        : "None";
    return [
      detected === null
        ? "None"
        : `${second(detected)}${said ? ` ${eventText(said)}` : ""}`,
      headline(result),
      lost,
    ];
  };
  const stages = [stage("today"), stage("proposed")];
  const stageRows = [
    "First routing change",
    "Under 1% failing",
    "Failed requests",
  ]
    .map((name, row) => {
      const before = stages[0]?.[row] ?? "";
      const after = stages[1]?.[row] ?? "";
      return `<tr><th scope="row">${name}</th><td>${before}</td><td${before === after ? "" : ' class="new"'}>${after}${before === after ? "" : CHANGED}</td></tr>`;
    })
    .join("");
  const pins = (side: Side) =>
    told[side]
      .filter(
        ({ at, because }) => at >= FIRST && at <= LAST && !byHand.has(because),
      )
      .map(({ at }) => `<i class="pin" style="left:${position(at)}"></i>`)
      .join("");
  const times = [
    ...new Set(
      SIDES.flatMap((side) => told[side].map(({ at }) => Math.round(at))),
    ),
  ].sort((a, b) => a - b);
  const at = (side: Side, time: number) =>
    told[side]
      .filter((one) => Math.round(one.at) === time)
      .map(eventText)
      .join("<br>");
  let split = false;
  const eventRows = times
    .map((time) => {
      const before = at("today", time);
      const after = at("proposed", time);
      const same = before === after;
      const first = !same && !split;
      if (!same) split = true;
      return `<tr><td class="num">${clock(time)}</td><td>${before || "Nothing"}</td><td${first ? ' class="new"' : ""}>${same ? "Same" : after || "Nothing"}${first ? '<span class="sr"> (first difference)</span>' : ""}</td></tr>`;
    })
    .join("");

  // The failure that costs the most, so nobody has to scan for it.
  const weight = (verdict: Verdict) =>
    verdict.why !== null
      ? 0
      : verdict.budgetGoneAfter !== null
        ? MONTH * 10 - verdict.budgetGoneAfter
        : verdict.budgetUsed >= 1
          ? // Spent within the run, so sooner than any projection.
            MONTH * 10 - LAST
          : verdict.budgetUsed;
  const heaviest = (id: string) =>
    Math.max(...SIDES.map((side) => weight(of(side, id).verdict)));
  const worst = tested.reduce<string | null>(
    (most, id) =>
      heaviest(id) > (most === null ? 0 : heaviest(most)) ? id : most,
    null,
  );
  const spend = (side: Side, id: string, what: string) => {
    const { verdict } = of(side, id);
    if (verdict.why !== null || verdict.budgetUsed === 0) {
      return `none of ${what}`;
    }
    const gone = verdict.budgetGoneAfter;
    return gone === null
      ? `${used(verdict.budgetUsed)} of ${what}`
      : `all of ${what} (gone after ${duration(gone)})`;
  };
  const misses = (side: Side) =>
    tested.filter((id) => !of(side, id).verdict.met).length;
  const callout =
    worst !== null && tested.length > 1
      ? `<div class="worst"><p><strong>Worst of ${tested.length}: ${nameFor(worst)}.</strong> It uses ${spend("today", worst, "Current’s monthly error budget")}, and ${spend("proposed", worst, "Proposed’s")}.</p><p class="note">Current misses the ${goal.recovery} s recovery goal in ${misses("today")} of ${tested.length} failures, Proposed in ${misses("proposed")}.</p></div>`
      : "";

  // Costs side by side, with what changed marked as the configuration marks it.
  const perMillion = (n: number) => (n < 0.01 ? rate(n) : cents(n));
  // Equal as shown, so a gap too small to print is not called a change.
  const same = (a: number, b: number, money = cents) => money(a) === money(b);
  const change = (a: number, b: number, money = cents) => {
    if (same(a, b, money)) return '<td class="num same">Same</td>';
    const gap = Math.abs(b - a);
    // Past ten times, a multiple reads better than thousands of percent.
    const share =
      a === 0
        ? "new"
        : b > a * 10
          ? `${number(b / a, 0)}×`
          : `${b > a ? "+" : "−"}${number((gap / a) * 100, gap / a < 0.1 ? 1 : 0)}%`;
    return `<td class="num">${b > a ? "▲" : "▼"}\u00a0${cents(gap)} <span class="pct">(${share})</span></td>`;
  };
  const costRow = (
    name: string,
    a: number,
    b: number,
    money: (n: number) => string = cents,
    under = "",
  ) =>
    `<tr><th scope="row">${name}${under && `<span class="sub">${under}</span>`}</th><td class="num">${money(a)}</td><td class="num${same(a, b, money) ? "" : " new"}">${money(b)}${same(a, b, money) ? "" : CHANGED}</td>${change(a, b, money)}</tr>`;
  const counts = [targets("today"), targets("proposed")];
  const counted =
    counts[0] === counts[1]
      ? `${counts[0]} targets in each`
      : `${counts[0]} targets now, ${counts[1]} proposed`;
  const costRows = PARTS.map(([name, parts]) =>
    costRow(
      name,
      part("today", parts),
      part("proposed", parts),
      cents,
      name === "Targets" ? counted : "",
    ),
  ).join("");
  const [before, after] = SIDES.map((side) => bills[side].total) as [
    number,
    number,
  ];
  const millions = (normal * usage.hours * 3600) / 1e6;
  const costFoot = `<tr class="total"><th scope="row">A month</th><td class="num">${cents(before)}</td><td class="num${same(before, after) ? "" : " new"}">${cents(after)}${same(before, after) ? "" : CHANGED}</td>${change(before, after)}</tr>${costRow("A year", before * 12, after * 12)}${costRow("Per million requests", before / millions, after / millions, perMillion)}`;
  const moved = PARTS.filter(
    ([, parts]) => !same(part("today", parts), part("proposed", parts)),
  ).map(([name]) => name.toLowerCase());
  const gap = after - before;
  const summary = same(before, after)
    ? "<strong>Both stacks cost the same.</strong>"
    : `<strong>Proposed costs ${cents(Math.abs(gap))} ${gap > 0 ? "more" : "less"} a month, ${cents(Math.abs(gap) * 12)} a year.</strong>${moved.length > 0 ? ` The difference is in ${listing(moved)}.` : ""}`;
  const chosenToday = of("today", failure);
  const trade = same(before, after)
    ? ""
    : `<div class="trade"><div><span>Proposed ${gap > 0 ? "costs" : "saves"}</span><b>${cents(Math.abs(gap) * 12)} a year</b></div><div><span>SLO in ${nameFor(failure)}</span><b>${then(kept(chosenToday.verdict) ? "Kept" : "Broken", kept(chosen.verdict) ? "Kept" : "Broken")}</b></div><div><span>Recovery in ${nameFor(failure)}</span><b>${then(headline(chosenToday.result), headline(chosen.result))}</b></div></div>`;

  let home = "https://sim.loadbeam.io/";
  try {
    home = new URL("/", link).href;
  } catch {
    // A link that does not parse still leaves the landing page to point at.
  }

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:"><title>Loadbeam report, ${day}</title><style>${FONTS}${styles}</style></head><body>${PATTERNS}
<header class="hero"><div class="in"><div class="bar"><a class="logo" href="${escapeHtml(home)}">${LOGO}Loadbeam</a><span>Outage and cost report</span><span>${day}</span></div>
<h1>${nameFor(failure)}</h1><p>${escapeHtml(finding(NAMES.proposed, chosen.result, chosen.verdict, goal.recovery))} ${chosen.result.failed > 0 ? escapeHtml(reasons(chosen.result)) : ""}</p>
<div class="slos">${both(card)}</div></div></header>
<main class="in"><section><h2>Which SLO each stack can promise</h2><p>This failure against common availability targets. A month is ${usage.hours} hours at normal traffic, ${number(normal, 0)} requests a second. Your goal is marked.</p><div class="scroll" tabindex="0" role="region" aria-label="Which SLO each stack can promise"><table class="ladder"><thead><tr><th scope="col">Availability target</th><th scope="col" class="num">Failed requests allowed a month</th><th scope="col" class="num">As much as a full outage of</th><th scope="col">Current: error budget</th><th scope="col">Proposed: error budget</th></tr></thead><tbody>${ladder}</tbody></table></div><p class="note">Gone after: time from the failure until the month’s budget is spent, projected from the end of the run when the stack does not recover.</p></section>
<section><label class="still"><input type="checkbox" id="still"> Pause traffic</label><h2>Where the traffic goes</h2><p>${moment} s after the failure. Width is requests per second, red is failing, and each other colour is the region serving it. One dot is ${dotFor(peak)} requests per second.</p>${both((side) => `<h3>${NAMES[side]}</h3><div class="scroll" tabindex="0" role="region" aria-label="${NAMES[side]}, traffic">${ribbons(side)}</div>`)}</section>
<section><h2>What each stack did</h2><p>One clock for both stacks, from the failure. Red is failing requests, and each mark is something the stack did, listed below with the setting behind it.</p><table class="stages"><thead><tr><th scope="col">Stage</th><th scope="col">Current</th><th scope="col">Proposed</th></tr></thead><tbody>${stageRows}</tbody></table>
<div class="race">${both((side) => `<b>${NAMES[side]}</b><div class="lane">${plot(of(side, failure).result)}${goalLine}${pins(side)}</div>`)}<div class="axis">${goal.recovery > NEAR ? `<span style="left:${position(0)}">Failure</span>` : ""}<span class="g" style="left:${position(goal.recovery)}">Goal ${goal.recovery} s</span>${ticks}</div></div>
${eventRows ? `<table class="events"><thead><tr><th scope="col" class="num">Time</th><th scope="col">Current</th><th scope="col">Proposed</th></tr></thead><tbody>${eventRows}</tbody></table>` : "<p>Neither stack changed its routing.</p>"}</section>
<section><h2>${untested.length === 0 ? "Every failure" : "Failures tested"}, both stacks</h2>${callout}<p>Each stack, as configured below, simulated through ${untested.length === 0 ? "all " : ""}${tested.length} ${tested.length === 1 ? "failure" : "failures"} at ${load.peak}× normal traffic: ${customers}. The dotted line is the goal, under 1% of requests failing within ${goal.recovery} s. Each bar ends ${LAST} s after the failure.${untested.length > 0 ? ` Not tested: ${untested.map(nameFor).join(", ")}.` : ""}</p>${key && `<p class="key">${key}</p>`}<div class="tests">${tested.map(test).join("")}</div></section>
<section><h2>What to change</h2>${changes.length > 0 ? `<div class="diff" tabindex="0" role="region" aria-label="What to change"><div>Current to Proposed</div>${diff}</div>` : "<p>Nothing. Both stacks are the same.</p>"}</section>
<section><h2>Full configuration</h2><table><thead><tr><th scope="col">Setting</th><th scope="col">Current</th><th scope="col">Proposed</th></tr></thead><tbody>${settings}</tbody></table></section>
<section><h2>What it costs</h2><p>On-demand list prices, a month of ${usage.hours} hours at normal traffic.</p><div class="scroll" tabindex="0" role="region" aria-label="What it costs"><table class="costs"><thead><tr><th scope="col">Part</th><th scope="col" class="num">Current</th><th scope="col" class="num">Proposed</th><th scope="col" class="num">Difference</th></tr></thead><tbody>${costRows}</tbody><tfoot>${costFoot}</tfoot></table></div><p class="sum">${summary}</p><p class="note">▲ costs more, ▼ costs less. Gold marks what Proposed changes.<span class="pct"> Percentages compare with Current.</span></p>${trade}</section>
<section><h2>Check the bill with AWS</h2><p>Open a line’s form and enter the values beside it. Save the estimate in the AWS Pricing Calculator to get a link you can share.</p>${both(invoice)}</section>
<section class="caveats"><h3>Read this before you rely on it</h3><p>Loadbeam models how AWS behaves, not your exact system. Use this to compare designs, not to predict a real outage or a real bill. Every request opens its own connection here, so clients that reuse connections recover later than shown.</p><p>Prices are AWS on-demand list prices from ${AWS_PRICES.checkedOn}. A month is ${usage.hours} hours at normal traffic, with an average response of ${load.responseKb} KB. Not counted: storage, NAT, cross-zone traffic, public IPv4 addresses, taxes and your discounts. With auto scaling, the targets per zone are counted, not what it adds at peak.</p><p>Price sources: <a href="https://aws.amazon.com/ec2/pricing/on-demand/">EC2</a>, <a href="https://aws.amazon.com/elasticloadbalancing/pricing/">Elastic Load Balancing</a>, <a href="https://aws.amazon.com/global-accelerator/pricing/">Global Accelerator</a>, <a href="https://aws.amazon.com/route53/pricing/">Route 53</a>.${load.split === "worldwide" ? ` Worldwide customers follow internet users by country from <a href="https://datareportal.com/">${WORLDWIDE_SOURCE}</a>.` : ""}</p><p>To run this again or keep tuning, <a href="${escapeHtml(link)}">open both stacks in Loadbeam</a>. Made with engine version ${ENGINE_VERSION}.</p></section></main>
<footer><div class="in"><p>Version ${escapeHtml(version)}</p><p>Product names belong to their owners. Loadbeam is not affiliated with any vendor it simulates.</p></div></footer></body></html>`;
}
