import { change, DEFAULT_SETUP, type Load, type Setup } from "./setup.ts";

export interface Example {
  id: string;
  label: string;
  today: Setup;
  proposed: Setup;
  failure: string;
}

/** 1,000 requests a second on a normal day. */
export const DEFAULT_LOAD: Load = {
  customers: [
    { location: "us-east", rate: 500 },
    { location: "us-west", rate: 250 },
    { location: "west-europe", rate: 250 },
  ],
  peak: 1.3,
  responseKb: 5,
};

const one = DEFAULT_SETUP;
const accelerated = change(one, {
  second: "us-west-2",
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
    failure: "most",
  },
  {
    id: "slow",
    label: "A slow target and the algorithm",
    today: one,
    proposed: change(one, { algorithm: "least_outstanding_requests" }),
    failure: "slow",
  },
];
