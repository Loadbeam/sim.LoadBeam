// Times are in seconds unless the name says otherwise. Targets are numbered
// across zones in order: zone 0's targets first, then zone 1's.

/** What happens to both stacks: the same clients and the same failures. */
export interface Scenario {
  seed: number;
  duration: number;
  clients: readonly ClientGroup[];
  failures: readonly Failure[];
}

export interface ClientGroup {
  name: string;
  requestsPerSecond: number;
}

export interface Failure {
  kind: "crash";
  targets: readonly number[];
  /** A dead process refuses connections. A dead host never answers. */
  mode: "refuse" | "hang";
  at: number;
  /** When the targets come back. Left out, they stay down. */
  until?: number;
}

/** One load balancer in front of targets in one region. */
export interface Stack {
  loadBalancer: LoadBalancer;
  zones: readonly Zone[];
  target: TargetSize;
}

export interface Zone {
  name: string;
  targets: number;
}

export interface TargetSize {
  /** Requests it works on at the same time. */
  slots: number;
  /** Requests that can wait for a slot. More than this are turned away. */
  queue: number;
  medianMs: number;
  p99Ms: number;
}

export interface LoadBalancer {
  algorithm: "round_robin" | "least_outstanding_requests";
  healthCheck: HealthCheck;
  connectTimeout: number;
  idleTimeout: number;
}

/** Field names are the ones AWS uses. */
export interface HealthCheck {
  HealthCheckIntervalSeconds: number;
  HealthCheckTimeoutSeconds: number;
  UnhealthyThresholdCount: number;
  HealthyThresholdCount: number;
}

export const REASONS = ["timedOut", "refused", "targetFull"] as const;
export type Reason = (typeof REASONS)[number];

/** A decision, with the setting that caused it and that setting's value. */
export interface TimelineEvent {
  at: number;
  kind: "probeFailed" | "targetRemoved" | "targetReturned" | "failOpenEntered";
  /** Each zone has one load balancer node, which decides alone. */
  node: number;
  /** Null when the event is about every target. */
  target: number | null;
  setting: keyof HealthCheck;
  value: number;
}

/** Requests between two columns of the topology, in one-second steps. */
export interface Link {
  from: number;
  to: number;
  /** Index with `step * from * to + source * to + destination`. */
  sent: Uint32Array;
  failed: Uint32Array;
}

/**
 * Requests are counted in the second they arrive, whatever their outcome, so a
 * failure shows up when the client sent the request.
 */
export interface Result {
  engineVersion: number;
  /** Share of real traffic simulated. Counts below are of simulated requests. */
  sampleRatio: number;
  requests: number;
  failed: number;
  failedByReason: Record<Reason, number>;
  errorRate: number;
  /** The worst single second. */
  peakErrorRate: number;
  /** Successful requests only. Null when there were none. */
  latencyMs: { p50: number; p95: number; p99: number } | null;
  /** From the first failure to the first removal of a target that failed. */
  timeToDetection: number | null;
  /** Null when it did not recover, or nothing failed. */
  timeToRecovery: number | null;
  perTarget: number[];
  /** One array per reason, in one-second steps. */
  failedPerStep: Record<Reason, Uint32Array>;
  /** In the order traffic crosses them. */
  links: Link[];
  events: TimelineEvent[];
}
