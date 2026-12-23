import { EXAMPLES } from "../../scenarios/examples.ts";
import { COUNTED, nameOf } from "../../scenarios/failures.ts";
import { placeName, targetName } from "../../scenarios/own.ts";
import type { Setup } from "../../scenarios/setup.ts";
import { display, field, SECTIONS } from "./fields.ts";
import type { Plan } from "./state.ts";

interface Pair {
  today: Setup;
  proposed: Setup;
}

/** The settings that do something in at least one of the stacks. */
export const shownKeys = ({ today, proposed }: Pair) =>
  SECTIONS.flatMap(({ keys }) => keys).filter((key) => {
    const { applies } = field(key);
    return !applies || applies(today) || applies(proposed);
  });

/** What changes between the stacks, as people read it. */
export function differences(
  pair: Pair,
): { label: string; today: string; proposed: string }[] {
  return shownKeys(pair)
    .map((key) => ({
      label: field(key).label,
      today: value(pair.today, key),
      proposed: value(pair.proposed, key),
    }))
    .filter(({ today, proposed }) => today !== proposed);
}

export function value(setup: Setup, key: keyof Setup): string {
  const one = field(key);
  return one.applies && !one.applies(setup) ? "Not used" : display(one, setup);
}

/** Names a new run after what changed since the last one. */
export function describeChange(before: Plan, after: Plan): string {
  const equal = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  const changed = (side: "today" | "proposed") =>
    differences({ today: before[side], proposed: after[side] }).map(
      ({ label, proposed }) => `${label} ${proposed}`,
    );
  const proposed = changed("proposed");
  // The same change to both stacks is named once.
  const today = changed("today")
    .filter((text) => !proposed.includes(text))
    .map((text) => `Current: ${text}`);
  const stacks = [...proposed, ...today];
  const example = EXAMPLES.find(
    (one) =>
      equal(one.today, after.today) && equal(one.proposed, after.proposed),
  );
  const { recovery, availability } = after.goal;
  const { breaks = [], shifts = [] } = after.own ?? {};
  const places = [...breaks, ...shifts].map(({ region, zone }) =>
    placeName(region, zone),
  );
  const targets = (after.own?.hits ?? []).map(targetName);
  const broken = [...new Set([...places, ...targets])].join(", ");
  const broke = broken === "" ? [] : [`Changed ${broken}`];
  const all = [
    ...(example && stacks.length > 0 ? [example.label] : stacks),
    ...(equal(before.own, after.own) ? [] : broke),
    ...(equal(before.load, after.load) ? [] : ["New traffic"]),
    ...(before.goal.recovery === recovery ? [] : [`Goal ${recovery} s`]),
    ...(before.lost === after.lost
      ? []
      : [`Lose ${after.lost ?? "each main region"}`]),
    ...COUNTED.filter(
      (id) => (before.counts?.[id] ?? 1) !== (after.counts?.[id] ?? 1),
    ).map((id) => nameOf(id, after.counts)),
    ...(before.goal.availability === availability
      ? []
      : [`Availability ${Number((availability * 100).toFixed(3))}%`]),
  ];
  const [first = "Run again", ...rest] = all;
  return rest.length > 0 ? `${first} and ${rest.length} more` : first;
}
