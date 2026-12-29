// Times are in seconds unless the name says otherwise. Targets and
// load balancer nodes are numbered in order across zones, then across regions.

/** What happens to both stacks: the same clients and the same failures. */
export interface Scenario {
  seed: number;
  duration: number;
  clients: readonly ClientGroup[];
  /** Share of clients that keep a DNS answer for good, from 0 to 1. */
  ignoresTtl: number;
  failures: readonly Failure[];
}

export interface ClientGroup {
  name: string;
  requestsPerSecond: number;
  /** To each region, by name. It also decides which region is nearest. */
  roundTripMs: Readonly<Record<string, number>>;
}

export type Failure =
  | Crash
  | SlowTargets
  | Drain
  | ZoneLoss
  | Impairment
  | ZonalShift
  | RegionLoss
  | Surge
  | CertificateExpiry
  | NoCapacity;

interface Outage {
  at: number;
  /** When it ends. Left out, it never does. */
  until?: number;
}

export interface Crash extends Outage {
  kind: "crash";
  targets: readonly number[];
  /** A dead process refuses connections. A dead host never answers. */
  mode: "refuse" | "hang";
  /** The instance is stopped or terminated, not just rebooting or stuck. */
  off?: boolean;
}

/** The targets still answer, but each request takes `factor` times longer. */
export interface SlowTargets extends Outage {
  kind: "slow";
  targets: readonly number[];
  factor: number;
}

/**
 * The targets leave the target group: no new requests, while open ones finish.
 * When it ends they register again, which takes one passed health check.
 */
export interface Drain extends Outage {
  kind: "drain";
  targets: readonly number[];
}

/** Every target in the zone and its load balancer node stop answering. */
export interface ZoneLoss extends Outage {
  kind: "zoneLoss";
  region: number;
  /** Counted within the region. */
  zone: number;
}

/**
 * The zone's network loses some requests and delays the rest, while everything
 * in it stays up. Health checks cross the same network, so they mostly pass.
 */
export interface Impairment extends Outage {
  kind: "impairment";
  region: number;
  zone: number;
  /** The share of requests that get no answer. */
  loss: number;
  delayMs: number;
}

/**
 * A response rather than a failure. The load balancer moves away from a zone,
 * whatever its health checks say.
 */
export interface ZonalShift extends Outage {
  kind: "zonalShift";
  region: number;
  zone: number;
}

/** Every target and load balancer node in the region stops answering. */
export interface RegionLoss extends Outage {
  kind: "regionLoss";
  region: number;
}

/** Every client group sends `factor` times as much. */
export interface Surge extends Outage {
  kind: "surge";
  factor: number;
}

/** Clients refuse to connect. ACM renews its own, so those never expire. */
export interface CertificateExpiry extends Outage {
  kind: "certificateExpiry";
}

/** EC2 cannot start instances in the zone. What runs there carries on. */
export interface NoCapacity extends Outage {
  kind: "noCapacity";
  region: number;
  zone: number;
}

/** Every region has the same load balancer settings and target size. */
export interface Stack {
  /** Needed when there is more than one region. */
  global: Route53 | GlobalAccelerator | null;
  loadBalancer: LoadBalancer;
  /** The first one is the main region. */
  regions: readonly Region[];
  target: TargetSize;
  certificate: "acm" | "imported";
  /** One group per region. Left out, the targets are fixed. */
  autoScaling?: AutoScaling;
  /**
   * Real targets each simulated one stands for, when a fleet is too big to
   * simulate one by one. The engine ignores it. Counts and costs use it.
   */
  represents?: number;
}

/**
 * An EC2 Auto Scaling group with a target tracking policy on average CPU. Each
 * zone's targets are its minimum, and what it runs at the start.
 */
export interface AutoScaling {
  /** The most targets it runs in one zone. */
  maxPerZone: number;
  /** Average CPU utilisation to keep, in percent. */
  TargetValue: number;
  /** From launch until the app answers, in seconds. */
  boot: number;
  /** ELB also replaces what the load balancer finds unhealthy. */
  HealthCheckType: "EC2" | "ELB";
}

export interface Region {
  name: string;
  zones: readonly Zone[];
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

// Below, names in AWS's own spelling are settings a user can change.

export interface Route53 {
  type: "Route53";
  policy: "failover" | "latency";
  /** How long clients keep the answer, in seconds. */
  TTL: number;
  RequestInterval: number;
  FailureThreshold: number;
  /** Health checkers around the world. */
  checkers: number;
  /** The record stays while more than this share of checkers sees it healthy. */
  healthyShare: number;
  connectTimeout: number;
  responseTimeout: number;
}

export interface GlobalAccelerator {
  type: "GlobalAccelerator";
  /** From a region being healthy again to traffic returning. */
  returnDelay: number;
}

export interface LoadBalancer {
  type: "ALB" | "NLB";
  algorithm: "round_robin" | "least_outstanding_requests" | "flow_hash";
  crossZone: boolean;
  healthCheck: HealthCheck;
  /** With fewer healthy targets than this, unhealthy ones get traffic too. */
  unhealthy_state_routing: MinimumHealthy;
  /** With fewer healthy targets than this, the zone leaves DNS. */
  dns_failover: MinimumHealthy;
  /** From a node dying to its address leaving DNS, in seconds. */
  nodeFailover: number;
  /** How long clients keep the load balancer's addresses, in seconds. */
  dnsTtl: number;
  connectTimeout: number;
  idleTimeout: number;
}

/** If both are set, falling below either one counts. */
export interface MinimumHealthy {
  count: number | "off";
  percentage: number | "off";
}

export interface HealthCheck {
  HealthCheckIntervalSeconds: number;
  HealthCheckTimeoutSeconds: number;
  UnhealthyThresholdCount: number;
  HealthyThresholdCount: number;
}

export const REASONS = [
  "timedOut",
  "refused",
  "targetFull",
  "certificate",
] as const;
export type Reason = (typeof REASONS)[number];

/** A decision, with the setting that caused it and that setting's value. */
export interface TimelineEvent {
  at: number;
  kind:
    | "probeFailed"
    | "targetRemoved"
    | "targetReturned"
    | "targetDeregistered"
    | "targetRegistered"
    | "routingFailoverEntered"
    | "failOpenEntered"
    | "recordWithdrawn"
    | "recordRestored"
    | "endpointUnhealthy"
    | "endpointHealthy"
    | "capacityExceeded"
    | "targetLaunched"
    | "targetTerminated";
  region: number;
  /**
   * The load balancer node it is about, numbered across regions. Null when it
   * is about the whole region, or when all nodes decided together.
   */
  node: number | null;
  target: number | null;
  setting: string;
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
  /** Why none of the failures can happen to this stack, or null if one can. */
  cannotHappen: string | null;
  /** Successful requests only. Null when there were none. */
  latencyMs: { p50: number; p95: number; p99: number } | null;
  /** From the first failure to the first routing change about what failed. */
  timeToDetection: number | null;
  /** Null when it did not recover, or nothing failed. */
  timeToRecovery: number | null;
  /** When each failure started, in order, in seconds from the start. */
  startsAt: readonly number[];
  /** When something that failed came back. */
  endsAt: readonly number[];
  perTarget: number[];
  /** One array per reason, in one-second steps. */
  failedPerStep: Record<Reason, Uint32Array>;
  /** In the order traffic crosses them. */
  links: Link[];
  /**
   * Requests that failed at a load balancer node and never reached a target.
   * Index with `step * nodes + node`.
   */
  stopped: Uint32Array;
  events: TimelineEvent[];
}
