import type {
  Crash,
  LoadBalancer,
  Result,
  Scenario,
  Stack,
} from "@loadbeam/engine/engine/types.ts";
import { ALB_DEFAULTS } from "@loadbeam/engine/vendors/aws-alb.ts";

export const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
export const CRASH: Crash = {
  kind: "crash",
  targets: [0],
  mode: "refuse",
  at: 60,
};

export const EAST = { "us-east-1": 10, "us-west-2": 70, "eu-west-1": 80 };
export const WEST = { "us-east-1": 70, "us-west-2": 10, "eu-west-1": 140 };
/** One client group sending `requestsPerSecond`. */
export const all = (requestsPerSecond: number) => [
  { name: "All", requestsPerSecond, roundTripMs: EAST },
];

export const scenario = (change: Partial<Scenario> = {}): Scenario => ({
  seed: 1,
  duration: 300,
  clients: [
    { name: "US East", requestsPerSecond: 200, roundTripMs: EAST },
    { name: "US West", requestsPerSecond: 100, roundTripMs: WEST },
  ],
  ignoresTtl: 0,
  failures: [CRASH],
  ...change,
});

export const region = (name: string, ...targets: number[]) => ({
  name,
  zones: targets.map((count, i) => ({
    name: `${name}${"abcd"[i]}`,
    targets: count,
  })),
});

/** Ten targets in two zones at about 20% load. */
export const stack = (
  loadBalancer: Partial<LoadBalancer> = {},
  change: Partial<Stack> = {},
): Stack => ({
  loadBalancer: { ...ALB_DEFAULTS, ...loadBalancer },
  global: null,
  certificate: "acm",
  regions: [region("us-east-1", 5, 5)],
  target: { slots: 10, queue: 50, medianMs: 50, p99Ms: 200 },
  ...change,
});

export const kinds = (result: Result, kind: string) =>
  result.events.filter((event) => event.kind === kind);
export const sum = (values: ArrayLike<number>) =>
  Array.from(values).reduce((a, b) => a + b, 0);
