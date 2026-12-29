import type { Failure } from "../engine/types.ts";
import { FAILS_AT } from "./failures.ts";
import { DURATION } from "./setup.ts";

/** How long a target is away when it restarts or starts. Our assumption. */
export const BOOT = 60;

/** What can be done to one target. */
export const DEEDS = [
  "restart",
  "stop",
  "terminate",
  "drain",
  "slow",
  "ok",
] as const;
export type Deed = (typeof DEEDS)[number];

export interface Place {
  region: string;
  /** Counted within the region. */
  zone: number;
  /** Counted within the zone. */
  target: number;
}

/** One of those, done to a target of one stack. The other is not touched. */
export interface Hit extends Place {
  side: "today" | "proposed";
  deed: Deed;
  at: number;
}

/** What a target's machine is doing, whether or not traffic reaches it. */
export type Machine =
  "ok" | "crashed" | "booting" | "stopped" | "terminated" | "slow";

export interface Condition {
  machine: Machine;
  /** Out of the target group. */
  drained: boolean;
}

/** A stretch of time with one condition, in seconds. */
interface Span extends Condition {
  at: number;
  until: number;
}

export const samePlace = (a: Place, b: Place): boolean =>
  a.region === b.region && a.zone === b.zone && a.target === b.target;

const AFTER: Record<Exclude<Deed, "drain">, Machine> = {
  restart: "booting",
  stop: "stopped",
  terminate: "terminated",
  slow: "slow",
  ok: "ok",
};

/** Everything that happens to one target, given what was done to it in order. */
function spansOf(first: Machine, hits: readonly Hit[]): Span[] {
  const spans: Span[] = [];
  let now: Condition & { at: number } = {
    machine: first,
    drained: false,
    at: FAILS_AT,
  };
  const turn = (at: number, next: Condition) => {
    if (at > now.at) spans.push({ ...now, until: at });
    now = { ...next, at };
  };
  hits.forEach(({ deed, at }, i) => {
    const { machine, drained } = now;
    if (deed === "drain") turn(at, { machine, drained: true });
    // Only being put back ends a drain. A restart does not register anything.
    else turn(at, { machine: AFTER[deed], drained: drained && deed !== "ok" });
    const up = at + BOOT;
    if (now.machine === "booting" && up <= (hits[i + 1]?.at ?? Infinity)) {
      turn(up, { machine: "ok", drained: now.drained });
    }
  });
  return [...spans, { ...now, until: Infinity }];
}

export function conditionAt(
  first: Machine,
  hits: readonly Hit[],
  time: number,
): Condition {
  if (time < FAILS_AT) return { machine: "ok", drained: false };
  const spans = spansOf(first, hits);
  const { machine = "ok", drained = false } =
    spans.find(({ until }) => until > time) ?? {};
  return { machine, drained };
}

/** What makes sense to do next. The first run decides what is already down. */
export function deedsFor({ machine, drained }: Condition): Deed[] {
  const route: Deed = drained ? "ok" : "drain";
  switch (machine) {
    case "ok":
      return ["restart", "stop", "terminate", route, ...slowable(drained)];
    case "slow":
      return drained
        ? ["ok", "restart", "stop", "terminate"]
        : ["ok", "restart", "stop", "terminate", "drain"];
    case "booting":
      return ["stop", "terminate"];
    case "crashed":
    case "stopped":
      return ["restart", "terminate"];
    case "terminated":
      return [];
  }
}
const slowable = (drained: boolean): Deed[] => (drained ? [] : ["slow"]);

const round = (time: number) => Math.round(time * 10) / 10;
/** Something that ended cannot start again at that very moment. */
const GAP = 0.1;

/** A time with the stretches taken out in which its zone is down anyway. */
function outside(
  span: { at: number; until: number },
  losses: readonly { at: number; until: number | null }[],
): { at: number; until: number }[] {
  return (
    losses
      .reduce(
        (parts, loss) =>
          parts.flatMap((part) => {
            const end = loss.until ?? Infinity;
            if (end < part.at || loss.at > part.until) return [part];
            return [
              { at: part.at, until: round(loss.at - GAP) },
              { at: round(end + GAP), until: part.until },
            ].filter(({ at, until }) => until > at);
          }),
        [span],
      )
      // What starts after the run is over never happens.
      .filter(({ at }) => at < DURATION)
  );
}

/**
 * The failures of one target. `losses` are the times its zone or region is down,
 * which take it along.
 */
export function failuresOf(
  index: number,
  first: Machine,
  hits: readonly Hit[],
  losses: readonly { at: number; until: number | null }[],
  slowdown: number,
): Failure[] {
  const spans = spansOf(first, hits);
  const ended = (until: number) => (until === Infinity ? {} : { until });
  /** Neighbouring stretches that share something, as one. */
  const merge = <T>(read: (span: Span) => T | null) => {
    const found: { at: number; until: number; what: T }[] = [];
    for (const span of spans) {
      const what = read(span);
      const last = found.at(-1);
      if (what === null) continue;
      if (last && last.until === span.at) last.until = span.until;
      else found.push({ at: span.at, until: span.until, what });
    }
    return found;
  };
  const targets = [index];
  // A process that died refuses connections. A machine that is off or
  // rebooting is silent, and EC2 sees one that is off.
  const down = merge(({ machine }) =>
    machine === "ok" || machine === "slow"
      ? null
      : machine === "crashed"
        ? "refuse"
        : machine === "booting"
          ? "hang"
          : "off",
  ).flatMap(({ what, ...span }) =>
    outside(span, losses).map(
      ({ at, until }): Failure => ({
        kind: "crash",
        targets,
        mode: what === "refuse" ? "refuse" : "hang",
        ...(what === "off" ? { off: true } : {}),
        at,
        ...ended(until),
      }),
    ),
  );
  const slow = merge(({ machine }) => (machine === "slow" ? true : null)).map(
    ({ at, until }): Failure => ({
      kind: "slow",
      targets,
      factor: slowdown,
      at,
      ...ended(until),
    }),
  );
  const drained = merge((span) => (span.drained ? true : null)).map(
    ({ at, until }): Failure => ({
      kind: "drain",
      targets,
      at,
      ...ended(until),
    }),
  );
  return [...down, ...slow, ...drained];
}
