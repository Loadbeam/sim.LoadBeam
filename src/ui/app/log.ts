import type { Result, Stack } from "@loadbeam/engine/engine/types.ts";
import { OWN, type Own, ownOf } from "@loadbeam/engine/scenarios/own.ts";
import { SIDES, type Side } from "./sides.ts";
import { stories } from "./words.ts";

/** One line of the run's log. */
export interface Line {
  /** Seconds after the failure. */
  at: number;
  /** The stack it happened in, or null for both. */
  side: Side | null;
  text: string;
  /** The setting behind it, and its value. */
  because: string;
  /** The failure itself, which starts the run. */
  begins?: true;
}

export const TAGS: Record<Side, string> = { today: "CUR", proposed: "PRO" };
const NAMES: Record<Side, string> = { today: "Current", proposed: "Proposed" };

/** Tenths, so that lines a moment apart stay in order. */
export const stamp = (at: number): string =>
  `${at < 0 ? "−" : "+"}${Math.abs(at).toFixed(1)}s`;

/**
 * Both stacks' events and the failure itself in one list, in the order they
 * happened. At the same moment the failure comes first, then Current.
 */
export function logOf(
  label: string,
  results: { [side in Side]?: Result | undefined },
  stacks: Record<Side, Stack>,
  failure: string,
  own: Own | null,
): Line[] {
  const lines = SIDES.flatMap((side) => {
    const result = results[side];
    if (!result) return [];
    const mine = failure === OWN && own ? ownOf(own, side) : null;
    return stories(result, stacks[side], mine).map((story) => ({
      ...story,
      side,
    }));
  });
  // Custom tells its own breaks, so only a failure from the list needs a start.
  const start: Line[] =
    failure === OWN
      ? []
      : [
          {
            at: 0,
            side: null,
            text: `${label} begins`,
            because: "",
            begins: true,
          },
        ];
  // A stable sort keeps this order among lines at the same moment.
  const sorted: Line[] = [...start, ...lines].sort((a, b) => a.at - b.at);
  // What both stacks were told alike, such as a break to both, is one line.
  const same = (one: Line, other: Line) =>
    one.at === other.at &&
    one.text === other.text &&
    one.because === other.because;
  const twins = new Set<Line>();
  const shared = new Set<Line>();
  for (const line of sorted) {
    if (line.side !== "proposed") continue;
    const twin = sorted.find(
      (other) =>
        other.side === "today" && !shared.has(other) && same(other, line),
    );
    if (!twin) continue;
    shared.add(twin);
    twins.add(line);
  }
  return sorted
    .filter((line) => !twins.has(line))
    .map((line) => (shared.has(line) ? { ...line, side: null } : line));
}

/** How many lines have happened by `time`: the lines are in time order. */
export function reachedBy(lines: readonly Line[], time: number): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((lines[middle] as Line).at <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The lines as plain text, for a ticket or a postmortem. */
export const plainLog = (lines: readonly Line[]): string =>
  lines
    .map(({ at, side, text, because }) =>
      [
        stamp(at).padStart(8),
        (side ? NAMES[side] : "Both").padEnd(8),
        because ? `${text} (${because})` : text,
      ].join("  "),
    )
    .join("\n");
