import type { Result, Stack, TimelineEvent } from "../../engine/types.ts";
import { FAILS_AT, SURGE } from "../../scenarios/failures.ts";
import { LOCATIONS } from "../../scenarios/places.ts";
import { DURATION, type Load } from "../../scenarios/setup.ts";
import { FIRST } from "./draw-track.ts";
import { percent } from "./words.ts";

export interface Flow {
  /** Requests a second. */
  sent: number;
  failed: number;
}

/** What one stack is doing at one moment, in requests a second. */
export interface Traffic {
  /** From each client group to each region. */
  toRegion: Flow[][];
  /** From each region's load balancer to each of its zones. */
  toZone: Flow[][];
  total: Flow;
}

/**
 * Requests arrive at random, so each second differs a little from the last.
 * Drawn as they are, the ribbons wobble while nothing is happening. This blends
 * the seconds around a moment, most weight on the nearest.
 */
const REACH = 8;

/** Routing changes big enough to see. Blending stops at these. */
const VISIBLE = new Set<TimelineEvent["kind"]>([
  "recordWithdrawn",
  "recordRestored",
  "endpointUnhealthy",
  "endpointHealthy",
  "routingFailoverEntered",
  "failOpenEntered",
  "targetRemoved",
  "targetReturned",
]);
const breaks = new WeakMap<Result, number[]>();

/** Seconds at which the picture really changes, so it must not blur. */
function breaksOf(result: Result, steps: number): number[] {
  const known = breaks.get(result);
  if (known) return known;
  const times = result.events
    .filter(({ kind }) => VISIBLE.has(kind))
    .map(({ at }) => at);
  const sorted = [
    ...new Set([0, ...result.startsAt, ...result.endsAt, ...times, steps]),
  ].sort((a, b) => a - b);
  breaks.set(result, sorted);
  return sorted;
}

/**
 * The traffic at a moment, in seconds from the start of the run. `rates` is what
 * each client group sends then. The simulation decides where it goes and how
 * much of it fails.
 */
export function trafficAt(
  result: Result,
  stack: Stack,
  time: number,
  rates: readonly number[],
): Traffic {
  const [clients, targets] = result.links;
  if (!clients || !targets) throw new Error("The result has no links.");
  const steps = clients.sent.length / (clients.from * clients.to);
  const now = Math.max(0, Math.min(steps - 0.001, time));
  const changes = breaksOf(result, steps);
  const next = changes.findIndex((at) => at > now);
  // The second in which a change happens is part before and part after, so
  // neither side uses it, unless there is nothing else.
  const from = Math.ceil(changes[next - 1] ?? 0);
  const end = changes[next] ?? steps;
  // Requests still open when the failure starts can fail, and they count in the
  // second they were sent. Shown there, they would look like a warning.
  const until = Math.floor(end) - (result.startsAt.includes(end) ? 1 : 0);
  const second = Math.floor(now);
  const whole = until > from;
  const first = whole ? Math.max(from, Math.ceil(now - REACH) - 1) : second;
  const last = whole
    ? Math.min(until, Math.floor(now + REACH) + 1)
    : second + 1;

  const regionOfNode = stack.regions.flatMap(({ zones }, region) =>
    zones.map(() => region),
  );
  const placeOfTarget = stack.regions.flatMap(({ zones }, region) =>
    zones.flatMap((zone, i) =>
      Array.from({ length: zone.targets }, () => [region, i] as const),
    ),
  );
  const empty = (): Flow => ({ sent: 0, failed: 0 });
  const toRegion = Array.from({ length: clients.from }, () =>
    stack.regions.map(empty),
  );
  const toZone = stack.regions.map(({ zones }) => zones.map(empty));
  const add = (
    flow: Flow | undefined,
    link: typeof clients,
    i: number,
    weight: number,
  ) => {
    if (!flow) return;
    flow.sent += (link.sent[i] ?? 0) * weight;
    flow.failed += (link.failed[i] ?? 0) * weight;
  };
  for (let at = first; at < last; at++) {
    // Never quite zero, for a stretch that is too short to reach its middle.
    const distance = Math.abs(at + 0.5 - now);
    const weight = Math.max(1e-6, 1 - distance / REACH);
    const a = at * clients.from * clients.to;
    for (let i = 0; i < clients.from * clients.to; i++) {
      const region = regionOfNode[i % clients.to] ?? 0;
      const group = Math.floor(i / clients.to);
      add(toRegion[group]?.[region], clients, a + i, weight);
    }
    const b = at * targets.from * targets.to;
    for (let i = 0; i < targets.from * targets.to; i++) {
      const [region, zone] = placeOfTarget[i % targets.to] ?? [0, 0];
      add(toZone[region]?.[zone], targets, b + i, weight);
    }
  }

  // Up to here these are weighted counts of a sample. Now they become shares of
  // what each group really sends.
  const scale = (flow: Flow, by: number) => {
    flow.sent *= by;
    flow.failed *= by;
  };
  const sum = (flows: Flow[]) => flows.reduce((all, { sent }) => all + sent, 0);
  const seen = stack.regions.map((_, region) =>
    sum(toRegion.flatMap((row) => row[region] ?? [])),
  );
  toRegion.forEach((row, group) => {
    const all = sum(row);
    for (const flow of row)
      scale(flow, all > 0 ? (rates[group] ?? 0) / all : 0);
  });
  toZone.forEach((zones, region) => {
    const into = sum(toRegion.flatMap((row) => row[region] ?? []));
    const before = seen[region] ?? 0;
    for (const flow of zones) scale(flow, before > 0 ? into / before : 0);
  });
  const total = toRegion.flat().reduce(
    (all, flow) => ({
      sent: all.sent + flow.sent,
      failed: all.failed + flow.failed,
    }),
    empty(),
  );
  return { toRegion, toZone, total };
}

const TABLE_STEP = 15;
/** The moments the table lists, in seconds since the failure. */
export const TABLE_TIMES = Array.from(
  { length: Math.floor((DURATION - FAILS_AT - FIRST) / TABLE_STEP) + 1 },
  (_, i) => FIRST + i * TABLE_STEP,
);

/** One moment in words, for readers who cannot see the ribbons. */
export function describeTraffic(
  result: Result,
  stack: Stack,
  time: number,
  rates: readonly number[],
): string {
  const { total, toZone } = trafficAt(result, stack, time, rates);
  const failing = percent(total.sent > 0 ? total.failed / total.sent : 0);
  const zones = toZone.flatMap((flows, region) =>
    flows.map(({ sent }, i) => {
      const name = stack.regions[region]?.zones[i]?.name ?? "";
      return `${name} ${Math.round(sent)}/s`;
    }),
  );
  return `${failing} failing. ${zones.join(", ")}`;
}

/** What each client group sends at a moment, at peak. */
export function ratesAt(load: Load, failure: string, time: number): number[] {
  const times = failure === "surge" && time >= FAILS_AT ? SURGE : 1;
  return load.customers.map(({ rate }) => rate * load.peak * times);
}

export interface Client {
  name: string;
  /** How its traffic comes about, or nothing when it is as entered. */
  sum: string;
}

/** Who sends traffic, and how the amount at a moment comes about. */
export function clientsAt(load: Load, failure: string, time: number): Client[] {
  const surging = failure === "surge" && time >= FAILS_AT;
  const times = [
    ...(load.peak === 1 ? [] : [`× ${load.peak} peak`]),
    ...(surging ? [`× ${SURGE} surge`] : []),
  ];
  return load.customers.map(({ location, rate }) => ({
    name: LOCATIONS[location].name,
    sum:
      times.length > 0 ? [rate.toLocaleString("en"), ...times].join(" ") : "",
  }));
}
