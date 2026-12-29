import type { Verdict } from "@loadbeam/engine/engine/goal.ts";
import {
  REASONS,
  type Reason,
  type Result,
  type Stack,
  type TimelineEvent,
} from "@loadbeam/engine/engine/types.ts";
import { FAILS_AT } from "@loadbeam/engine/scenarios/failures.ts";
import {
  type Fault,
  hasTarget,
  hasZones,
  labelOf,
  type Own,
  placeName,
  runsIn,
  targetName,
} from "@loadbeam/engine/scenarios/own.ts";
import type { Deed, Hit } from "@loadbeam/engine/scenarios/targets.ts";

export const REASON_NAMES: Record<Reason, string> = {
  timedOut: "timed out",
  refused: "connection refused",
  targetFull: "target full",
  certificate: "certificate rejected",
};

export const percent = (share: number): string => {
  const value = share * 100;
  return `${value > 0 && value < 1 ? "under 1" : Math.round(value)}%`;
};
export const dollars = (amount: number): string =>
  `$${Math.round(amount).toLocaleString("en")}`;
export const clock = (time: number): string =>
  `${time < 0 ? "−" : "+"}${Math.abs(Math.floor(time))}s`;

/** How a failure ended, in a few words. */
export function outcome(result: Result): string {
  if (result.cannotHappen !== null) return "Can’t happen";
  if (result.failed === 0) return "No failed requests";
  const { timeToRecovery } = result;
  if (timeToRecovery === null) return "Did not recover";
  if (timeToRecovery === 0) return "Under 1% failed";
  return `Recovers in ${Math.round(timeToRecovery)} s`;
}

export function duration(seconds: number): string {
  if (seconds < 120) return `${Math.round(seconds)} s`;
  if (seconds < 2 * 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 48 * 3600) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86_400)} days`;
}

/** The result against the goal. Built from the numbers, never from fixed text. */
export function finding(
  name: string,
  result: Result,
  verdict: Verdict,
  goal: number,
): string {
  if (verdict.why !== null) return verdict.why;
  if (result.failed === 0) return `${name} loses no requests.`;
  const { timeToRecovery } = result;
  if (timeToRecovery === null) {
    const gone = verdict.budgetGoneAfter;
    const budget =
      gone === null
        ? ""
        : ` The month’s error budget is gone after ${duration(gone)}.`;
    return `${name} does not recover.${budget}`;
  }
  if (timeToRecovery === 0) {
    return `${name} stays under 1% errors throughout.`;
  }
  const seconds = Math.round(timeToRecovery);
  const gap = Math.abs(goal - seconds);
  const against =
    gap === 0 ? "right on" : `${gap} s ${seconds < goal ? "inside" : "over"}`;
  return `${name} recovers in ${seconds} s, ${against} the goal.`;
}

/** Why requests failed, most common first. */
function causes(result: Result): { name: string; share: string }[] {
  return REASONS.filter((reason) => result.failedByReason[reason] > 0)
    .sort((a, b) => result.failedByReason[b] - result.failedByReason[a])
    .map((reason) => ({
      name: REASON_NAMES[reason],
      share: percent(result.failedByReason[reason] / result.failed),
    }));
}

/** The same in a few words, for a small space. */
export function causesInShort(result: Result): string {
  const found = causes(result);
  if (found.length === 1) return found[0]?.name ?? "";
  return found.map(({ name, share }) => `${share} ${name}`).join(", ");
}

export function reasons(result: Result): string {
  const found = causes(result);
  const [only] = found;
  if (found.length === 1) return `Every failed request: ${only?.name}.`;
  const list = found.map(({ name, share }) => `${share} ${name}`).join(", ");
  return `Failed requests: ${list}.`;
}

export interface Story {
  at: number;
  text: string;
  /** The setting behind it, and its value. */
  because: string;
}

/** Events this close together with the same cause read as one. */
const TOGETHER = 35;

function sentence(event: TimelineEvent, count: number, stack: Stack): string {
  const region = stack.regions[event.region];
  const before = stack.regions
    .slice(0, event.region)
    .reduce((sum, { zones }) => sum + zones.length, 0);
  const zone =
    event.node === null ? "" : (region?.zones[event.node - before]?.name ?? "");
  const place = region?.name ?? "";
  // A drawn target may stand for several.
  const real = Math.round(count * (stack.represents ?? 1));
  const targets =
    real === 1 ? "1 target" : `${real.toLocaleString("en")} targets`;
  const accelerated = stack.global?.type === "GlobalAccelerator";
  const router = accelerated ? "Global Accelerator" : "Route 53";
  switch (event.kind) {
    case "probeFailed":
      return `${targets} failed a health check in ${place}`;
    case "targetRemoved":
      return `${targets} removed in ${place}`;
    case "targetReturned":
      return `${targets} back in ${place}`;
    case "targetDeregistered":
      return `${targets} drained in ${place}`;
    case "targetRegistered":
      return `${targets} registered in ${place}`;
    case "routingFailoverEntered":
      return `${zone || place} sends traffic to unhealthy targets too`;
    case "failOpenEntered":
      return `${zone || place} has no healthy target, so it uses them all`;
    // Behind Global Accelerator the load balancer picks zones without DNS.
    case "recordWithdrawn":
      return zone
        ? accelerated
          ? `The load balancer stops using ${zone}`
          : `${zone} leaves DNS`
        : `${router} stops sending clients to ${place}`;
    case "recordRestored":
      return zone
        ? accelerated
          ? `The load balancer uses ${zone} again`
          : `${zone} is back in DNS`
        : `${router} sends clients to ${place} again`;
    case "endpointUnhealthy":
      return `${router} moves clients out of ${place}`;
    case "endpointHealthy":
      return `${router} sends clients to ${place} again`;
    case "capacityExceeded":
      return `${targets} full in ${place}, turning requests away`;
    case "targetLaunched":
      return `Auto scaling launches ${targets} in ${place}`;
    case "targetTerminated":
      return `Auto scaling replaces ${targets} in ${place}`;
  }
}

/** What happens to a target, after its name. */
const DONE: Record<Deed, string> = {
  restart: "restarts",
  stop: "shuts down",
  terminate: "is terminated",
  drain: "stops getting new requests",
  slow: "slows down",
  ok: "is back to normal",
};

/** How each fault begins and ends, after the name of the place. */
const FAULT: Record<Fault, [string, string]> = {
  out: ["goes down", "comes back"],
  partial: ["has a partial outage", "has all its targets back"],
  network: ["starts losing requests", "has a good network again"],
  capacity: ["has no room for new targets", "has room for new targets again"],
};

type Done = Story & { side?: Hit["side"] };

/** One thing done by hand, or two if it was also ended. */
function span(
  { at, until, ...rest }: Omit<Done, "text"> & { until: number | null },
  starts: string,
  ends: string,
): Done[] {
  const first = { ...rest, at: at - FAILS_AT, text: starts };
  if (until === null) return [first];
  return [first, { ...rest, at: until - FAILS_AT, text: ends }];
}

/** What was done to a stack by hand, and the failure it was added to. */
function handmade(own: Own): Done[] {
  const because = "by hand";
  const breaks = own.breaks.flatMap(({ region, zone, what, at, until }) => {
    const [starts, ends] = FAULT[what];
    const place = placeName(region, zone);
    return span(
      { at, until, because },
      `${place} ${starts}`,
      `${place} ${ends}`,
    );
  });
  const shifts = own.shifts.flatMap(({ side, region, zone, at, until }) => {
    const place = placeName(region, zone);
    return span(
      { at, until, because, side },
      `traffic shifts away from ${place}`,
      `the shift away from ${place} ends`,
    );
  });
  const hits = own.hits.map((hit) => ({
    at: hit.at - FAILS_AT,
    text: `${targetName(hit)} ${DONE[hit.deed]}`,
    because,
    side: hit.side,
  }));
  const base =
    own.base === null
      ? []
      : [{ at: 0, text: labelOf(own.base), because: "from the list" }];
  return [...base, ...breaks, ...hits, ...shifts].sort((a, b) => a.at - b.at);
}

const NAMES = { today: "Current", proposed: "Proposed" };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The same in one line. A target belongs to one stack, so that is named. */
export const sequence = (
  own: Own,
  stacks: Record<Hit["side"], Stack>,
): string =>
  handmade({
    ...own,
    // A stack may have become too small for what was planned.
    hits: own.hits.filter((hit) => hasTarget(stacks[hit.side], hit)),
    shifts: own.shifts.filter((one) => hasZones(stacks[one.side])(one)),
  })
    .map(({ at, text, side }) => {
      const where = side ? `${NAMES[side]}: ` : "";
      return `${clock(at)} ${where}${text}`;
    })
    .join(", ");

const UNTOLD = new Set<TimelineEvent["kind"]>([
  "probeFailed",
  "targetDeregistered",
  "targetRegistered",
]);

/** The cause timeline, without the single checks that led to each decision. */
export function stories(
  result: Result,
  stack: Stack,
  /** Only what this stack feels. */
  own: Own | null = null,
): Story[] {
  const groups: { event: TimelineEvent; targets: Set<number | null> }[] = [];
  for (const event of result.events) {
    // Draining is always by hand, and told as such below.
    if (UNTOLD.has(event.kind)) continue;
    // Load balancer nodes decide alone about targets, seconds apart. Their
    // decisions about a zone stay separate, because zones differ.
    const aboutTarget = event.target !== null;
    const group = groups.findLast(
      ({ event: first }) =>
        first.kind === event.kind &&
        first.region === event.region &&
        (aboutTarget || first.node === event.node) &&
        event.at - first.at <= TOGETHER,
    );
    if (group) group.targets.add(event.target);
    else groups.push({ event, targets: new Set([event.target]) });
  }
  const reactions = groups.map(({ event, targets }) => ({
    at: event.at - FAILS_AT,
    text: sentence(event, targets.size, stack),
    because: `${event.setting} ${event.value}`,
  }));
  // What happened first, then how the stack reacted to it.
  const breaks = own?.breaks.filter((one) => runsIn(stack, one)) ?? [];
  const hits = own?.hits.filter((hit) => hasTarget(stack, hit)) ?? [];
  const shifts = own?.shifts.filter(hasZones(stack)) ?? [];
  const done = (own ? handmade({ ...own, breaks, hits, shifts }) : []).map(
    ({ at, text, because, side }) => ({
      at,
      text: side ? capital(text) : text,
      because,
    }),
  );
  return [...done, ...reactions].sort((a, b) => a.at - b.at);
}
