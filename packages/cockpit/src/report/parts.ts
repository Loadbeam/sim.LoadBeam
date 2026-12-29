import type { BillLine } from "@loadbeam/engine/cost/bill.ts";
import type { Verdict } from "@loadbeam/engine/engine/goal.ts";
import {
  REASONS,
  type Reason,
  type Result,
} from "@loadbeam/engine/engine/types.ts";
import { FAILS_AT } from "@loadbeam/engine/scenarios/failures.ts";
import type { Setup } from "@loadbeam/engine/scenarios/setup.ts";
import type { Palette } from "@loadbeam/ui/canvas.ts";
import { RING_SVG } from "@loadbeam/ui/logo.ts";
import { FIRST, LAST } from "../draw-track.ts";
import { duration, percent } from "../words.ts";
import barlow400 from "./fonts/barlow-400.woff2?inline";
import barlow600 from "./fonts/barlow-600.woff2?inline";
import condensed700 from "./fonts/barlow-semi-condensed-700.woff2?inline";
import mono600 from "./fonts/red-hat-mono-600.woff2?inline";

/** What both reports are made of: fonts, colours, words and drawings. */
/** Paper colours. The report is always light, so that it prints. */
export const INK: Palette = {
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

export const FONTS = [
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

export const LOGO = RING_SVG;

export const number = (n: number, digits = 1) =>
  n.toLocaleString("en", { maximumFractionDigits: digits });
export const cents = (n: number) =>
  `$${n.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Whole cents at least, and as many more digits as AWS gives. */
export const rate = (price: number) =>
  `$${price.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 5 })}`;
/** Global Accelerator's price table uses codes for where clients are. */
export const AREAS: Record<string, string> = {
  NA: "North America",
  SA: "South America",
  EU: "Europe",
  IN: "India",
  AP: "Asia Pacific",
  AU: "Australia",
};
export const areas = (unit: string) =>
  unit.replace(/^GB to (\w+)$/, (_, code) => `GB to ${AREAS[code] ?? code}`);
export const position = (time: number) =>
  `${(((time - FIRST) / (LAST - FIRST)) * 100).toFixed(2)}%`;
export const sentAt = (result: Result, step: number): number => {
  const [link] = result.links;
  if (!link) return 0;
  const size = link.from * link.to;
  return link.sent
    .subarray(step * size, (step + 1) * size)
    .reduce((sum, n) => sum + n, 0);
};

/** Marks drawn over the red, so a reason does not depend on colour. */
export const MARKS: Record<Reason, string> = {
  timedOut: "",
  refused: "M0 4L4 0",
  targetFull: "M1.5 2h1",
  certificate: "M0 2h4",
};
export const PATTERNS = `<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs>${REASONS.filter(
  (reason) => MARKS[reason] !== "",
)
  .map(
    (reason) =>
      `<pattern id="${reason}" width="4" height="4" patternUnits="userSpaceOnUse"><path d="${MARKS[reason]}" stroke="#fff" fill="none"/></pattern>`,
  )
  .join("")}</defs></svg>`;
/** Gold marks a change; this says the same without colour. */
export const CHANGED = '<span class="sr"> (changed)</span>';
export const marked = (reason: Reason, d: string) =>
  `<path class="ko" d="${d}"/>${MARKS[reason] === "" ? "" : `<path fill="url(#${reason})" d="${d}"/>`}`;

/** Failed and sent requests in a span of steps. */
export function failingShare(result: Result, from: number, to: number): number {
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
export function used(share: number): string {
  const value = share * 100;
  if (value > 0 && value < 0.01) return "under 0.01%";
  const digits = value < 1 ? 2 : value < 10 ? 1 : 0;
  return `${value.toLocaleString("en", { maximumFractionDigits: digits })}%`;
}
export const nines = (share: number, digits = 3) =>
  `${Number((share * 100).toFixed(digits))}%`;
/** Rounded down, so anything short of all of them never reads as 100%. */
export const down = (share: number, digits: number) => {
  const scale = 10 ** digits;
  return `${(Math.floor(share * 100 * scale) / scale).toLocaleString("en", { maximumFractionDigits: digits })}%`;
};
export const many = (n: number) =>
  n >= 1e6 ? `${number(n / 1e6, n >= 1e7 ? 1 : 2)} million` : number(n, 0);

export const listing = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Downtime the way SLO tables give it. */
export function outage(seconds: number): string {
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
export const kept = (verdict: Verdict) =>
  verdict.why !== null ||
  (verdict.budgetGoneAfter === null && verdict.budgetUsed < 1);

export function budgetWords(verdict: Verdict): string {
  if (verdict.why !== null || verdict.budgetUsed === 0) return "";
  const gone = verdict.budgetGoneAfter;
  return gone === null
    ? `${used(verdict.budgetUsed)} of the error budget`
    : `the whole error budget, gone after ${duration(gone)}`;
}

export function recovery(result: Result, goal: number): string {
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

export function plot(result: Result): string {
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

export function headline(result: Result): string {
  if (result.cannotHappen !== null) return "Can’t happen";
  if (result.failed === 0) return "No errors";
  if (result.timeToRecovery === null) return "Did not recover";
  if (result.timeToRecovery === 0) return "Under 1%";
  return `${Math.round(result.timeToRecovery)}\u00a0s`;
}

export const CALCULATOR = "https://calculator.aws/#/createCalculator";

/** How a line adds up, where to check it, and what to enter there. */
export function explain(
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

export const PARTS: [string, BillLine["part"][]][] = [
  ["Targets", ["targets"]],
  ["Load balancing", ["loadBalancer"]],
  ["Entry point", ["accelerator", "dns"]],
  ["Data out", ["dataOut"]],
];
