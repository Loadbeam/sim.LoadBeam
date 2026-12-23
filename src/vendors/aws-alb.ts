import type { LoadBalancer } from "../engine/types.ts";
import type { Behaviour } from "./behaviour.ts";

const DOCS = "https://docs.aws.amazon.com/elasticloadbalancing/latest";
const TARGET_HEALTH = `${DOCS}/application/load-balancer-target-groups.html`;
const NODE_CHECKS =
  "https://aws.amazon.com/blogs/networking-and-content-delivery/rapidly-recover-from-application-failures-in-a-single-az";
const HEALTH_CHECKS = `${DOCS}/application/target-group-health-checks.html`;
const SUBNETS = `${DOCS}/application/application-load-balancers.html`;

export const ALB_DEFAULTS: LoadBalancer = {
  type: "ALB",
  algorithm: "round_robin",
  crossZone: true,
  healthCheck: {
    HealthCheckIntervalSeconds: 30,
    HealthCheckTimeoutSeconds: 5,
    UnhealthyThresholdCount: 2,
    HealthyThresholdCount: 5,
  },
  unhealthy_state_routing: { count: 1, percentage: "off" },
  dns_failover: { count: 1, percentage: "off" },
  nodeFailover: 30,
  dnsTtl: 60,
  connectTimeout: 10,
  idleTimeout: 60,
};

const checkedOn = "2026-12-19";

export const ALB_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "An ALB needs subnets in at least two Availability Zones, whatever zones its targets are in. With targets in one zone, the export gives the ALB one more subnet in another zone.",
    label: "documented",
    source: SUBNETS,
    checkedOn: "2026-12-22",
  },
  {
    rule: "With targets in one zone, only that zone's load balancer node is simulated. AWS also runs a node in the ALB's second zone, which forwards across zones, so losing that zone briefly affects the clients sent to its node.",
    label: "approximated",
    source: SUBNETS,
    checkedOn: "2026-12-22",
  },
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
    rule: "When healthy targets fall below unhealthy_state_routing, a node sends requests to all its targets. When they fall below dns_failover, its zone leaves DNS. Cross-zone decides whether targets are counted together or per zone.",
    label: "documented",
    source: TARGET_HEALTH,
    checkedOn,
  },
  {
    rule: "Behind Global Accelerator, AWS says to set no DNS failover threshold, so none is offered or exported.",
    label: "documented",
    source: TARGET_HEALTH,
    checkedOn: "2026-12-23",
  },
  {
    rule: "Either threshold can be off on its own. When both are set, dns_failover must be at least unhealthy_state_routing, so a zone leaves DNS before or as its node fails open.",
    label: "documented",
    source: TARGET_HEALTH,
    checkedOn: "2026-12-23",
  },
  {
    rule: "Clients keep a zone's address for up to 60 s after it leaves DNS. When every zone has left, requests go to all of them.",
    label: "documented",
    source: TARGET_HEALTH,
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
  {
    rule: "When a zone is lost, its address leaves DNS after 30 s. AWS says Route 53 checks every node and removes a dead one, but not how fast.",
    label: "approximated",
    source: NODE_CHECKS,
    checkedOn,
  },
  {
    rule: "A target that was just registered serves after one passed check.",
    label: "documented",
    source: HEALTH_CHECKS,
    checkedOn: "2026-12-20",
  },
  {
    rule: "A drained target gets nothing new and finishes what it has, however long that takes. AWS cuts it off after the deregistration delay, 300 s by default.",
    label: "approximated",
    source: HEALTH_CHECKS,
    checkedOn: "2026-12-20",
  },
  {
    rule: "A stopped or terminated target is found by health checks. AWS marks such an instance by itself, but does not say how soon.",
    label: "approximated",
    source: HEALTH_CHECKS,
    checkedOn: "2026-12-20",
  },
  {
    rule: "A target that was put back and fails its first check needs the usual number of passes.",
    label: "approximated",
    source: HEALTH_CHECKS,
    checkedOn: "2026-12-20",
  },
  {
    rule: "During a zonal shift the zone's address leaves DNS. With cross-zone on, its targets also get no new requests. Only one zone at a time, and another zone must have targets.",
    label: "documented",
    source:
      "https://docs.aws.amazon.com/r53recovery/latest/dg/arc-zonal-shift.resource-types.app-load-balancers.html",
    checkedOn: "2026-12-20",
  },
  {
    rule: "With cross-zone off, a shifted zone still serves clients that kept its address. Its targets keep their health checks, so they serve again as soon as the shift ends. If nothing else is healthy, the shift still holds and the region counts as unhealthy. We assume that a shift starts and ends at once, and that zonal shift is enabled, which AWS leaves off by default.",
    label: "approximated",
    source:
      "https://docs.aws.amazon.com/r53recovery/latest/dg/arc-zonal-shift.resource-types.app-load-balancers.html",
    checkedOn: "2026-12-20",
  },
  {
    rule: "An impaired network loses 15% of requests and health checks to, from or through the zone, and adds 200 ms to the rest. AWS's own test drops 15% of packets, but it does not say how many requests that fails.",
    label: "approximated",
    source:
      "https://docs.aws.amazon.com/fis/latest/userguide/cross-az-traffic-slowdown-scenario.html",
    checkedOn: "2026-12-20",
  },
];
