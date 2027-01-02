import type { Counts } from "./failures.ts";
import { change, DEFAULT_SETUP, type Load, type Setup } from "./setup.ts";

export interface Example {
  id: string;
  label: string;
  today: Setup;
  proposed: Setup;
  failure: string;
  /** Counts other than one, for the failure it opens on. */
  counts?: Partial<Counts>;
}

/** 1,000 requests a second on a normal day. */
export const DEFAULT_LOAD: Load = {
  traffic: 1000,
  split: "own",
  shares: [
    { country: "us-east", share: 50 },
    { country: "us-west", share: 25 },
    { country: "germany", share: 25 },
  ],
  peak: 1.3,
  responseKb: 5,
};

/**
 * The customers a fresh simulator opens on, and the landing page's numbers
 * use. The split above stays, as the one "Your own split" starts from.
 */
export const FIRST_LOAD: Load = { ...DEFAULT_LOAD, split: "worldwide" };

const one = DEFAULT_SETUP;
const accelerated = change(one, {
  regions: [...one.regions, { id: "us-west-2", zones: 2 }],
  entry: "accelerator",
  targetsPerZone: 5,
});

export const EXAMPLES: readonly Example[] = [
  {
    id: "first",
    label: "One region or two",
    today: one,
    proposed: accelerated,
    failure: "region",
  },
  {
    id: "dns",
    label: "Route 53 or Global Accelerator",
    today: change(accelerated, { entry: "failover" }),
    proposed: accelerated,
    failure: "region",
  },
  {
    id: "most",
    label: "Dead targets: avoid or use them",
    today: change(one, { targetsPerZone: 5, capacity: 500 }),
    proposed: change(one, {
      targetsPerZone: 5,
      capacity: 500,
      routingPercent: 50,
      dnsPercent: 50,
    }),
    // Six of the ten targets: most of them, as the example has always shown.
    failure: "target",
    counts: { target: 6 },
  },
  {
    id: "slow",
    label: "A slow target and the algorithm",
    today: one,
    proposed: change(one, { algorithm: "least_outstanding_requests" }),
    failure: "slow",
  },
];
