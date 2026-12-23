import type { Failure, Stack } from "../engine/types.ts";

/** When every failure starts, so the traffic before it shows as normal. */
export const FAILS_AT = 60;
/** How many times longer a slow target takes. */
export const SLOWDOWN = 20;
/** How many times more traffic a surge brings. */
export const SURGE = 2;

/** The failures that take a count, and how many of them to break. */
export const COUNTED = ["target", "slow", "zone", "region"] as const;
export type Counted = (typeof COUNTED)[number];
export type Counts = Record<Counted, number>;
export const ONE: Counts = { target: 1, slow: 1, zone: 1, region: 1 };
/** The most a count goes to, whatever the stacks hold. */
export const MOST_COUNT = 10_000;

export interface FailurePreset {
  id: string;
  /** Its name for a count, which only the counted failures use. */
  label: (count: number) => string;
  counted: boolean;
  /**
   * Stacks differ in size, so each gets its own version of the failure, as
   * many events as it takes. `lost` is the region chosen to go down when one
   * region is lost, or null for each stack's main one. A stack with fewer
   * targets, zones or regions than `count` loses all it has.
   */
  build: (stack: Stack, lost?: string | null, count?: number) => Failure[];
}

/**
 * Every target, main region first, taking one from each zone in turn, so a
 * few crashing targets spread across zones before they empty one.
 */
function spread(stack: Stack): number[] {
  let first = 0;
  return stack.regions.flatMap((region) => {
    const zones = region.zones.map((zone) =>
      Array.from({ length: zone.targets }, () => first++),
    );
    const longest = Math.max(0, ...zones.map((zone) => zone.length));
    return Array.from({ length: longest }, (_, i) =>
      zones.flatMap((zone) => zone.slice(i, i + 1)),
    ).flat();
  });
}

/** A count is in real targets. A large stack simulates fewer, each for several. */
function first(stack: Stack, count: number): number[] {
  const simulated = Math.max(1, Math.round(count / (stack.represents ?? 1)));
  return spread(stack).slice(0, simulated);
}

/** Real targets, the way the counts and the cockpit count them. */
export const targetsIn = (stack: Stack): number =>
  Math.round(
    stack.regions
      .flatMap(({ zones }) => zones)
      .reduce((sum, zone) => sum + zone.targets, 0) * (stack.represents ?? 1),
  );

const at = FAILS_AT;
const plural = (count: number, one: string, many: string) =>
  count === 1 ? one : many;

export const FAILURES: readonly FailurePreset[] = [
  {
    id: "target",
    counted: true,
    label: (count) =>
      `${count} ${plural(count, "target crashes", "targets crash")}`,
    build: (stack, _lost, count = 1) => [
      { kind: "crash", targets: first(stack, count), mode: "refuse", at },
    ],
  },
  {
    id: "slow",
    counted: true,
    label: (count) =>
      `${count} ${plural(count, "target slows", "targets slow")} down`,
    build: (stack, _lost, count = 1) => [
      { kind: "slow", targets: first(stack, count), factor: SLOWDOWN, at },
    ],
  },
  {
    id: "zone",
    counted: true,
    label: (count) => `Lose ${count} ${plural(count, "zone", "zones")}`,
    build: (stack, _lost, count = 1) =>
      stack.regions
        .flatMap((region, r) => region.zones.map((_, zone) => [r, zone]))
        .slice(0, count)
        .map(([region, zone]) => ({
          kind: "zoneLoss",
          region: region as number,
          zone: zone as number,
          at,
        })),
  },
  {
    id: "region",
    counted: true,
    label: (count) => `Lose ${count} ${plural(count, "region", "regions")}`,
    build: (stack, lost, count = 1) => {
      if (count > 1) {
        return stack.regions
          .slice(0, count)
          .map((_, region) => ({ kind: "regionLoss", region, at }));
      }
      const region = lost
        ? stack.regions.findIndex((one) => one.name === lost)
        : 0;
      // A stack that does not run there carries on as usual.
      return [
        region < 0
          ? { kind: "surge", factor: 1, at }
          : { kind: "regionLoss", region, at },
      ];
    },
  },
  {
    id: "surge",
    counted: false,
    label: () => "Traffic doubles",
    build: () => [{ kind: "surge", factor: SURGE, at }],
  },
  {
    id: "certificate",
    counted: false,
    label: () => "Certificate expires",
    build: () => [{ kind: "certificateExpiry", at }],
  },
];

/** A failure's name for the counts chosen. */
export const nameOf = (id: string, counts: Counts = ONE): string => {
  const preset = FAILURES.find((one) => one.id === id);
  if (!preset) return "";
  return preset.label(preset.counted ? counts[id as Counted] : 1);
};

/** How many a count of this failure breaks in a stack: all it has, at most. */
export function cappedIn(stack: Stack, id: Counted): number {
  switch (id) {
    case "target":
    case "slow":
      return targetsIn(stack);
    case "zone":
      return stack.regions.reduce((sum, { zones }) => sum + zones.length, 0);
    case "region":
      return stack.regions.length;
  }
}

/**
 * What a count does to stacks too small for it, one sentence each, or "" when
 * every stack has enough. The same words go before a run and in the report.
 */
export function capNote(
  id: string,
  counts: Counts,
  stacks: readonly { name: string; stack: Stack }[],
): string {
  if (!COUNTED.includes(id as Counted)) return "";
  const count = counts[id as Counted];
  return stacks
    .flatMap(({ name, stack }) => {
      const has = cappedIn(stack, id as Counted);
      if (has >= count) return [];
      const one = has === 1;
      const lost = one ? "it" : has === 2 ? "both" : `all ${has}`;
      const things =
        id === "zone"
          ? plural(has, "zone", "zones")
          : id === "region"
            ? plural(has, "region", "regions")
            : plural(has, "target", "targets");
      const what =
        id === "target"
          ? one
            ? "it crashes"
            : `${lost} crash`
          : id === "slow"
            ? `${one ? "it slows" : `${lost} slow`} down`
            : `it loses ${lost}, a full outage`;
      return [`${name} has ${has} ${things}: ${what}.`];
    })
    .join(" ");
}
