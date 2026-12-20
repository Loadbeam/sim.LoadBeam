import type { Setup } from "../../scenarios/setup.ts";
import { display, field, SECTIONS } from "./fields.ts";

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
