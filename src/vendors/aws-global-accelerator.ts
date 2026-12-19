import type { GlobalAccelerator } from "../engine/types.ts";
import type { Behaviour } from "./behaviour.ts";

const DOCS = "https://docs.aws.amazon.com/global-accelerator/latest/dg";
const CHECKS = `${DOCS}/about-endpoint-groups-health-check-options.html`;
const FAILOVER = `${DOCS}/about-endpoints-endpoint-weights.unhealthy-endpoints.html`;

export const GLOBAL_ACCELERATOR_DEFAULTS: GlobalAccelerator = {
  type: "GlobalAccelerator",
  returnDelay: 30,
};

const checkedOn = "2026-12-19";

export const GLOBAL_ACCELERATOR_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "Its own health check settings do nothing for an ALB or NLB. It uses the load balancer's view of its targets.",
    label: "documented",
    source: CHECKS,
    checkedOn,
  },
  {
    rule: "When a region has no healthy endpoint, it tries the three nearest regions. If none is healthy, traffic goes to the nearest one.",
    label: "documented",
    source: FAILOVER,
    checkedOn,
  },
  {
    rule: "Traffic returns about 30 s after a region is healthy again.",
    label: "documented",
    source: FAILOVER,
    checkedOn,
  },
  {
    rule: "New connections move as soon as the load balancer has no healthy target. AWS says this is instant once it knows, but not how long knowing takes.",
    label: "approximated",
    source: `${DOCS}/introduction-how-it-works.html`,
    checkedOn,
  },
  {
    rule: "Every request opens its own connection. AWS does not move connections that are already open, so clients that reuse them recover later than shown.",
    label: "approximated",
    source: FAILOVER,
    checkedOn,
  },
  {
    rule: "When a region is lost, its load balancer is judged unhealthy on its usual health check schedule.",
    label: "approximated",
    source: CHECKS,
    checkedOn,
  },
  {
    rule: "The nearest region is the one with the lowest round trip in our table.",
    label: "approximated",
    source: `${DOCS}/introduction-how-it-works.html`,
    checkedOn,
  },
];
