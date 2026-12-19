import type { LoadBalancer } from "../engine/types.ts";

const DOCS = "https://docs.aws.amazon.com/elasticloadbalancing/latest";
const HEALTH_CHECKS = `${DOCS}/application/target-group-health-checks.html`;

export const ALB_DEFAULTS: LoadBalancer = {
  algorithm: "round_robin",
  healthCheck: {
    HealthCheckIntervalSeconds: 30,
    HealthCheckTimeoutSeconds: 5,
    UnhealthyThresholdCount: 2,
    HealthyThresholdCount: 5,
  },
  connectTimeout: 10,
  idleTimeout: 60,
};

export interface Behaviour {
  /** What the engine does. */
  rule: string;
  label: "documented" | "approximated";
  /** For an approximated rule, the closest page the vendor has. */
  source: string;
  checkedOn: string;
}

const checkedOn = "2026-12-19";

export const ALB_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "Health checks run every 30 s with a 5 s timeout. Two failures in a row remove a target and five passes return it.",
    label: "documented",
    source: HEALTH_CHECKS,
    checkedOn,
  },
  {
    rule: "Each load balancer node checks every target itself.",
    label: "documented",
    source: HEALTH_CHECKS,
    checkedOn,
  },
  {
    rule: "When every target is unhealthy, requests go to all of them.",
    label: "documented",
    source: HEALTH_CHECKS,
    checkedOn,
  },
  {
    rule: "Round robin is the default algorithm. Least outstanding requests picks the target with the fewest requests in progress.",
    label: "documented",
    source: `${DOCS}/application/edit-target-group-attributes.html`,
    checkedOn,
  },
  {
    rule: "Any node can send requests to targets in every zone.",
    label: "documented",
    source: `${DOCS}/userguide/how-elastic-load-balancing-works.html`,
    checkedOn,
  },
  {
    rule: "A target that does not accept a connection within 10 s fails the request, and so does one that refuses it.",
    label: "documented",
    source: `${DOCS}/application/load-balancer-troubleshooting.html`,
    checkedOn,
  },
  {
    rule: "A request with no response for 60 s fails.",
    label: "documented",
    source: `${DOCS}/application/edit-load-balancer-attributes.html`,
    checkedOn,
  },
  {
    rule: "Each zone has one node, and clients spread evenly across nodes. AWS adds nodes as traffic grows and does not publish how many.",
    label: "approximated",
    source: `${DOCS}/userguide/how-elastic-load-balancing-works.html`,
    checkedOn,
  },
  {
    rule: "Each node counts only its own outstanding requests. AWS does not say whether nodes share the count.",
    label: "approximated",
    source: `${DOCS}/application/edit-target-group-attributes.html`,
    checkedOn,
  },
  {
    rule: "A failed request is not tried on another target. AWS documents the error codes but not whether it retries.",
    label: "approximated",
    source: `${DOCS}/application/load-balancer-troubleshooting.html`,
    checkedOn,
  },
  {
    rule: "A health check takes as long as a normal request and waits in the same queue.",
    label: "approximated",
    source: HEALTH_CHECKS,
    checkedOn,
  },
];
