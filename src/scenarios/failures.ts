import type { Failure, Stack } from "../engine/types.ts";

/** When every failure starts, so the traffic before it shows as normal. */
export const FAILS_AT = 60;
const MOST = 0.6;
/** How many times longer a slow target takes. */
export const SLOWDOWN = 20;
/** How many times more traffic a surge brings. */
export const SURGE = 2;

export interface FailurePreset {
  id: string;
  label: string;
  /**
   * Stacks differ in size, so each gets its own version of the failure.
   * `lost` is the region chosen to go down, or null for each stack's main one.
   */
  build: (stack: Stack, lost?: string | null) => Failure;
}

/** Targets in the main region, taking one from each zone in turn. */
function mainTargets(stack: Stack): number[] {
  let first = 0;
  const zones = (stack.regions[0]?.zones ?? []).map((zone) =>
    Array.from({ length: zone.targets }, () => first++),
  );
  const longest = Math.max(0, ...zones.map((zone) => zone.length));
  return Array.from({ length: longest }, (_, i) =>
    zones.flatMap((zone) => zone.slice(i, i + 1)),
  ).flat();
}

const at = FAILS_AT;

export const FAILURES: readonly FailurePreset[] = [
  {
    id: "target",
    label: "One target crashes",
    build: (stack) => ({
      kind: "crash",
      targets: mainTargets(stack).slice(0, 1),
      mode: "refuse",
      at,
    }),
  },
  {
    id: "slow",
    label: "One target slows down",
    build: (stack) => ({
      kind: "slow",
      targets: mainTargets(stack).slice(0, 1),
      factor: SLOWDOWN,
      at,
    }),
  },
  {
    id: "most",
    label: "Most targets fail",
    build: (stack) => {
      const targets = mainTargets(stack);
      const count = Math.ceil(targets.length * MOST);
      return {
        kind: "crash",
        targets: targets.slice(0, count),
        mode: "refuse",
        at,
      };
    },
  },
  {
    id: "zone",
    label: "Lose an availability zone",
    build: () => ({ kind: "zoneLoss", region: 0, zone: 0, at }),
  },
  {
    id: "region",
    label: "Lose a region",
    build: (stack, lost) => {
      const region = lost
        ? stack.regions.findIndex((one) => one.name === lost)
        : 0;
      // A stack that does not run there carries on as usual.
      return region < 0
        ? { kind: "surge", factor: 1, at }
        : { kind: "regionLoss", region, at };
    },
  },
  {
    id: "surge",
    label: "Traffic doubles",
    build: () => ({ kind: "surge", factor: SURGE, at }),
  },
  {
    id: "certificate",
    label: "Certificate expires",
    build: () => ({ kind: "certificateExpiry", at }),
  },
];
