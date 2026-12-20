import type { Bill, BillLine } from "../../cost/bill.ts";
import type { Verdict } from "../../engine/goal.ts";
import { REASONS, type Reason, type Result } from "../../engine/types.ts";
import { ENGINE_VERSION } from "../../engine/version.ts";
import { FAILS_AT, FAILURES } from "../../scenarios/failures.ts";
import { LOCATIONS } from "../../scenarios/places.ts";
import { buildStack, buildUsage, type Setup } from "../../scenarios/setup.ts";
import type { Shared } from "../../scenarios/share.ts";
import { AWS_PRICES } from "../../vendors/aws-prices.ts";
import { differences, shownKeys, value } from "../app/differences.ts";
import { renderFlow } from "../app/draw-flow.ts";
import { FIRST, LAST } from "../app/draw-track.ts";
import { field } from "../app/fields.ts";
import {
  describeTraffic,
  ratesAt,
  TABLE_TIMES,
  trafficAt,
} from "../app/traffic.ts";
import {
  causesInShort,
  clock,
  dollars,
  finding,
  percent,
  REASON_NAMES,
  reasons,
  stories,
} from "../app/words.ts";
import type { Palette } from "../canvas.ts";
import barlow400 from "./fonts/barlow-400.woff2?inline";
import barlow600 from "./fonts/barlow-600.woff2?inline";
import condensed700 from "./fonts/barlow-semi-condensed-700.woff2?inline";
import mono600 from "./fonts/red-hat-mono-600.woff2?inline";
import styles from "./report.css?raw";
import { escapeHtml, SvgPen } from "./svg-pen.ts";

type Side = "today" | "proposed";
const SIDES = ["today", "proposed"] as const;
const NAMES = { today: "Today", proposed: "Proposed" } as const;

export interface ReportInput {
  shared: Shared;
  results: Record<Side, Record<string, Result>>;
  verdicts: Record<Side, Record<string, Verdict>>;
  bills: Record<Side, Bill>;
  link: string;
  date: Date;
}

/** Paper colours. The report is always light, so that it prints. */
const INK: Palette = {
  blue: "#86a1ef",
  gold: "#f2b91d",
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

const LOGO =
  '<svg viewBox="0 0 64 64" aria-hidden="true"><path fill="#4c66c9" d="M0 32A32 32 0 0 1 32 0v20a12 12 0 0 0-12 12v32H0z"/><path fill="#f2b91d" d="M64 32a32 32 0 0 1-32 32h-7V44h7a12 12 0 0 0 12-12z"/><path fill="#e0284f" d="M37 0h27v27H37z"/></svg>';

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
const marked = (reason: Reason, d: string) =>
  `<path class="ko" d="${d}"/>${MARKS[reason] === "" ? "" : `<path fill="url(#${reason})" d="${d}"/>`}`;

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
  return `${Math.round(result.timeToRecovery)} s`;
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
  const targets = setup.zones * setup.targetsPerZone;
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
  const { shared, results, verdicts, bills, link, date } = input;
  const { load, goal, failure } = shared;
  const named = (id: string) =>
    FAILURES.find((preset) => preset.id === id)?.label ?? "";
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
  const rates = ratesAt(load, failure, moment + FAILS_AT);
  const peak = Math.max(
    ...[0, FAILS_AT].map((time) =>
      ratesAt(load, failure, time).reduce((sum, rate) => sum + rate, 0),
    ),
  );

  const ribbons = (side: Side) => {
    const pen = new SvgPen();
    const { result } = of(side, failure);
    const stack = stacks[side];
    const time = moment + FAILS_AT;
    const traffic = trafficAt(result, stack, time, rates);
    const clients = load.customers.map(
      ({ location }) => LOCATIONS[location].name,
    );
    const { capacity } = shared[side];
    const scene = { traffic, stack, clients, capacity, peak };
    renderFlow(pen, { width: 1000, height: 260 }, INK, scene, 0);
    return `<svg class="flow" viewBox="0 0 1000 260" role="img" aria-label="Traffic through ${NAMES[side]}, ${moment} seconds after the failure">${pen}</svg>`;
  };
  const story = (side: Side) => {
    const events = stories(of(side, failure).result, stacks[side]);
    const items = events
      .map(
        ({ at, text, because }) =>
          `<li><time>${clock(at)}</time><span>${escapeHtml(text)} <span class="note">${escapeHtml(because)}</span></span></li>`,
      )
      .join("");
    return `<div><b>What ${NAMES[side]} did</b>${items ? `<ol>${items}</ol>` : '<p class="note">Nothing changed its routing.</p>'}</div>`;
  };
  const test = (id: string) => {
    const cells = both((side) => {
      const { result, verdict } = of(side, id);
      const { failed, sampleRatio } = result;
      const lost =
        failed > 0
          ? `, ${number(failed / sampleRatio, 0)} failed requests: ${causesInShort(result)}`
          : "";
      return `<div class="${verdict.met ? "" : "bad"}"><span class="who">${NAMES[side]}</span><div class="lane">${plot(result)}${goalLine}</div><div class="big">${headline(result)}</div>${verdict.met ? "Meets the goal" : "Misses the goal"}${lost}</div>`;
    });
    return `<h3>${named(id)}</h3>${cells}`;
  };

  const seen = REASONS.filter((reason) =>
    SIDES.some((side) =>
      Object.values(results[side]).some((r) => r.failedByReason[reason] > 0),
    ),
  );
  const key = seen
    .map(
      (reason) =>
        `<span><svg viewBox="0 0 16 8" aria-hidden="true">${marked(reason, "M0 0h16v8H0z")}</svg>${REASON_NAMES[reason]}</span>`,
    )
    .join("");
  const head = (cells: readonly string[]) =>
    `<thead><tr>${cells.map((cell) => `<th scope="col">${cell}</th>`).join("")}</tr></thead>`;
  const moments = TABLE_TIMES.map((time) => {
    const at = time + FAILS_AT;
    const cells = both(
      (side) =>
        `<td>${escapeHtml(describeTraffic(of(side, failure).result, stacks[side], at, ratesAt(load, failure, at)))}</td>`,
    );
    return `<tr><th scope="row">${clock(time)}</th>${cells}</tr>`;
  }).join("");
  // Every other moment, so that the table fits a page.
  const some = TABLE_TIMES.filter((_, i) => i % 2 === 0);
  const shares = FAILURES.flatMap(({ id }) =>
    SIDES.map((side) => {
      const cells = some.map((time) => {
        const at = time + FAILS_AT;
        const { total } = trafficAt(
          of(side, id).result,
          stacks[side],
          at,
          ratesAt(load, id, at),
        );
        return `<td>${percent(total.sent > 0 ? total.failed / total.sent : 0)}</td>`;
      });
      return `<tr><th scope="row">${named(id)}, ${NAMES[side]}</th>${cells.join("")}</tr>`;
    }),
  ).join("");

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
      return `<tr><th scope="row">${escapeHtml(field(key).label)}</th><td>${escapeHtml(before ?? "")}</td><td${before === after ? "" : ' class="new"'}>${escapeHtml(after ?? "")}</td></tr>`;
    })
    .join("");

  const part = (side: Side, parts: BillLine["part"][]) =>
    bills[side].lines
      .filter((line) => parts.includes(line.part))
      .reduce((sum, { total }) => sum + total, 0);
  const most = Math.max(
    ...SIDES.flatMap((side) => PARTS.map(([, parts]) => part(side, parts))),
  );
  const more = Math.round(bills.proposed.total - bills.today.total);
  const targets = (side: Side) =>
    stacks[side].regions
      .flatMap(({ zones }) => zones)
      .reduce((sum, zone) => sum + zone.targets, 0);
  const invoice = (side: Side) => {
    const rows = bills[side].lines
      .map((line) => {
        const { name, sum, place, url, enter } = explain(line, shared[side]);
        return `<tr><th scope="row">${escapeHtml(name)}</th><td>${escapeHtml(sum)}</td><td class="num">${cents(line.total)}</td><td><a class="aws" href="${url}" target="_blank" rel="noreferrer">${place}</a><br>${escapeHtml(enter)}</td></tr>`;
      })
      .join("");
    return `<h3>${NAMES[side]} <span>${dollars(bills[side].total)} a month</span></h3><table class="bill"><thead><tr><th scope="col">Part</th><th scope="col">How it adds up</th><th scope="col" class="num">A month</th><th scope="col">Check it</th></tr></thead><tbody>${rows}</tbody></table>`;
  };
  const ticks = [120, 180, 240]
    .filter((time) => Math.abs(time - goal.recovery) > 34)
    .map((time) => `<span style="left:${position(time)}">+${time} s</span>`)
    .join("");
  const customers = load.customers
    .map(
      ({ location, rate }) =>
        `${LOCATIONS[location].name} ${number(rate * load.peak, 0)}/s`,
    )
    .join(", ");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:"><title>Loadbeam report, ${day}</title><style>${FONTS}${styles}</style></head><body>${PATTERNS}
<header class="hero"><div class="in"><div class="bar"><div class="logo">${LOGO}Loadbeam</div><span>Outage and cost report</span><span>${day}</span></div>
<h1>${named(failure)}</h1><p>${escapeHtml(finding(NAMES.proposed, chosen.result, chosen.verdict, goal.recovery))} ${chosen.result.failed > 0 ? escapeHtml(reasons(chosen.result)) : ""}</p>
<div class="race">${both((side) => `<div><b>${NAMES[side]}</b><div class="big">${headline(of(side, failure).result)}</div></div><div class="lane">${plot(of(side, failure).result)}${goalLine}</div>`)}<div class="axis">${goal.recovery > 34 ? `<span style="left:${position(0)}">Failure</span>` : ""}<span class="g" style="left:${position(goal.recovery)}">Goal ${goal.recovery} s</span>${ticks}</div></div></div></header>
<main class="in"><section><label class="still"><input type="checkbox" id="still"> Pause traffic</label><h2>Where the traffic goes</h2><p>${moment} s after the failure. Width is requests per second, red is failing, and each other colour is the region serving it.</p>${both((side) => `<h3>${NAMES[side]}</h3><div class="scroll" tabindex="0" role="region" aria-label="${NAMES[side]}, traffic">${ribbons(side)}</div>`)}<div class="story">${both(story)}</div></section>
<section><h2>Every failure, both stacks</h2><p>Tested at ${load.peak}× normal traffic: ${customers}. The dotted line is the goal, under 1% of requests failing within ${goal.recovery} s. Each bar ends ${LAST} s after the failure.</p>${key && `<p class="key">${key}</p>`}<div class="tests">${FAILURES.map(({ id }) => test(id)).join("")}</div></section>
<section><h2>What to change</h2>${changes.length > 0 ? `<div class="diff" tabindex="0" role="region" aria-label="What to change"><div>Today to Proposed</div>${diff}</div>` : "<p>Nothing. Both stacks are the same.</p>"}<h3>Full configuration</h3><table><thead><tr><th scope="col">Setting</th><th scope="col">Today</th><th scope="col">Proposed</th></tr></thead><tbody>${settings}</tbody></table></section>
<section><h2>What it costs</h2><div class="money">${both((side) => `<div><b>${NAMES[side]}, a month</b><div class="big">${dollars(bills[side].total)}</div>${dollars(bills[side].total * 12)} a year, ${targets(side)} targets</div>`)}<div><b>Difference, a month</b><div class="big">${more === 0 ? "None" : `${more > 0 ? "+" : "−"}${dollars(Math.abs(more))}`}</div></div></div>
${PARTS.map(([name, parts]) => `<div class="part"><b>${name}</b>${both((side) => `<div><i style="width:${((part(side, parts) / most) * 80).toFixed(1)}%"></i>${dollars(part(side, parts))}</div>`)}</div>`).join("")}<p class="note">Black is Today, gold is Proposed.</p></section>
<section><h2>The charts in numbers</h2><h3>${named(failure)}, every 15 s</h3><p>The share failing, and the requests each zone receives.</p><table class="moments">${head(["Time", "Today", "Proposed"])}<tbody>${moments}</tbody></table><h3>Share failing, every failure</h3><div class="scroll" tabindex="0" role="region" aria-label="Share failing, every failure"><table class="shares">${head(["Failure", ...some.map(clock)])}<tbody>${shares}</tbody></table></div></section>
<section><h2>Check the bill with AWS</h2><p>Open a line’s form and enter the values beside it. Save the estimate in the AWS Pricing Calculator to get a link you can share.</p>${both(invoice)}</section></main>
<footer><div class="in"><h3 style="margin-top:0">Read this before you rely on it</h3><p>Loadbeam models how AWS behaves, not your exact system. Use this to compare designs, not to predict a real outage or a real bill. Every request opens its own connection here, so clients that reuse connections recover later than shown.</p><p>Prices are AWS on-demand list prices from ${AWS_PRICES.checkedOn}. A month is ${usage.hours} hours at normal traffic, with an average response of ${load.responseKb} KB. Not counted: storage, NAT, cross-zone traffic, public IPv4 addresses, taxes and your discounts.</p><p>Price sources: <a href="https://aws.amazon.com/ec2/pricing/on-demand/">EC2</a>, <a href="https://aws.amazon.com/elasticloadbalancing/pricing/">Elastic Load Balancing</a>, <a href="https://aws.amazon.com/global-accelerator/pricing/">Global Accelerator</a>, <a href="https://aws.amazon.com/route53/pricing/">Route 53</a>.</p><p>To run this again or keep tuning, <a href="${escapeHtml(link)}">open both stacks in Loadbeam</a>. Made with engine version ${ENGINE_VERSION}.</p></div></footer></body></html>`;
}
