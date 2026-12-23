import type { LoadBalancer } from "../engine/types.ts";
import type { Behaviour } from "./behaviour.ts";

const DOCS = "https://docs.aws.amazon.com/elasticloadbalancing/latest/network";
const NODE_CHECKS =
  "https://aws.amazon.com/blogs/networking-and-content-delivery/rapidly-recover-from-application-failures-in-a-single-az";
const HEALTH_CHECKS = `${DOCS}/target-group-health-checks.html`;
const ATTRIBUTES = `${DOCS}/edit-target-group-attributes.html`;
const TARGET_HEALTH = `${DOCS}/load-balancer-target-groups.html`;
const INTRODUCTION = `${DOCS}/introduction.html`;

/** For a TLS listener, which holds the certificate, with TCP health checks. */
export const NLB_DEFAULTS: LoadBalancer = {
  type: "NLB",
  algorithm: "flow_hash",
  crossZone: false,
  healthCheck: {
    HealthCheckIntervalSeconds: 30,
    HealthCheckTimeoutSeconds: 10,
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

export const NLB_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "TCP health checks run every 30 s with a 10 s timeout. Two failures in a row remove a target and five passes return it.",
    label: "documented",
    source: HEALTH_CHECKS,
    checkedOn,
  },
  {
    rule: "Nodes agree on each target's health, so a target leaves every node at once.",
    label: "documented",
    source: HEALTH_CHECKS,
    checkedOn,
  },
  {
    rule: "A zone with no healthy target leaves DNS. When every target in every zone is unhealthy, traffic goes to all of them.",
    label: "documented",
    source: HEALTH_CHECKS,
    checkedOn,
  },
  {
    rule: "When healthy targets fall below unhealthy_state_routing, a node uses all its targets. When they fall below dns_failover, its zone leaves DNS. Both default to one target. Cross-zone decides whether targets are counted together or per zone.",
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
    rule: "Clients keep a zone's address for up to 60 s after it leaves DNS.",
    label: "documented",
    source: TARGET_HEALTH,
    checkedOn,
  },
  {
    rule: "Cross-zone is off by default, so a node only uses targets in its own zone.",
    label: "documented",
    source: ATTRIBUTES,
    checkedOn,
  },
  {
    rule: "A hash of the protocol, addresses, ports and TCP sequence number picks the target, and a connection stays on it.",
    label: "documented",
    source: INTRODUCTION,
    checkedOn,
  },
  {
    rule: "Every request opens its own connection, so the hash spreads requests at random. Real clients reuse connections.",
    label: "approximated",
    source: INTRODUCTION,
    checkedOn,
  },
  {
    rule: "Nodes reach agreement as if one checker ran at the configured interval. AWS says only that targets receive more checks than that.",
    label: "approximated",
    source: HEALTH_CHECKS,
    checkedOn,
  },
  {
    rule: "The client gives up after 10 s without a connection, or 60 s without an answer. An NLB passes the connection through, so this is up to the client.",
    label: "approximated",
    source: INTRODUCTION,
    checkedOn,
  },
  {
    rule: "Requests in progress on a target are not cut off when it turns unhealthy. AWS closes those connections by default.",
    label: "approximated",
    source: ATTRIBUTES,
    checkedOn,
  },
  {
    rule: "A TCP health check waits for a free slot like a request does. A real one can pass while the application is stuck.",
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
    rule: "A target that was just registered serves after one passed check, as behind an ALB. AWS asks for the initial checks to pass, but not how many.",
    label: "approximated",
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
      "https://docs.aws.amazon.com/elasticloadbalancing/latest/network/zonal-shift.html",
    checkedOn: "2026-12-20",
  },
  {
    rule: "With cross-zone off, a shifted zone still serves clients that kept its address. Its targets keep their health checks, so they serve again as soon as the shift ends. If nothing else is healthy, the shift still holds and the region counts as unhealthy. We assume that a shift starts and ends at once, and that zonal shift is enabled, which AWS leaves off by default.",
    label: "approximated",
    source:
      "https://docs.aws.amazon.com/elasticloadbalancing/latest/network/zonal-shift.html",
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
