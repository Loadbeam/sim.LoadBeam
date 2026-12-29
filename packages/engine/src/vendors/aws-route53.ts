import type { Route53 } from "../engine/types.ts";
import type { Behaviour } from "./behaviour.ts";

const DOCS = "https://docs.aws.amazon.com/Route53/latest/DeveloperGuide";
const CHECKS = `${DOCS}/dns-failover-determining-health-of-endpoints.html`;
const CACHING =
  "https://docs.aws.amazon.com/prescriptive-guidance/latest/dynamodb-global-tables/route-53-request-routing.html";
const CHOICE = `${DOCS}/health-checks-how-route-53-chooses-records.html`;

export const ROUTE53_DEFAULTS: Route53 = {
  type: "Route53",
  policy: "failover",
  // AWS has no default for this one. It calls 60 s typical for failover.
  TTL: 60,
  RequestInterval: 30,
  FailureThreshold: 3,
  checkers: 16,
  healthyShare: 0.18,
  connectTimeout: 4,
  responseTimeout: 2,
};

const checkedOn = "2026-12-19";

export const ROUTE53_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "Each checker runs every 10 or 30 s, and checkers do not coordinate. An endpoint is healthy while more than 18% of them say so.",
    label: "documented",
    source: CHECKS,
    checkedOn,
  },
  {
    rule: "An HTTP or HTTPS check needs a connection within 4 s and a response within 2 s.",
    label: "documented",
    source: CHECKS,
    checkedOn,
  },
  {
    rule: "A checker changes its verdict after three results in a row by default.",
    label: "documented",
    source:
      "https://docs.aws.amazon.com/Route53/latest/APIReference/API_HealthCheckConfig.html",
    checkedOn,
  },
  {
    rule: "Clients keep an answer until its TTL ends. There is no default TTL. AWS calls 60 s typical for failover.",
    label: "documented",
    source: CACHING,
    checkedOn,
  },
  {
    rule: "When no region is healthy, Route 53 answers as if all were. Failover routing returns the primary.",
    label: "documented",
    source: CHOICE,
    checkedOn,
  },
  {
    rule: "Sixteen checkers watch each region, two from each of eight locations. AWS lists the locations but not how many checkers each has.",
    label: "approximated",
    source: CHECKS,
    checkedOn,
  },
  {
    rule: "The lowest round trip in our table decides the region for latency routing. AWS uses its own measurements.",
    label: "approximated",
    source: CHOICE,
    checkedOn,
  },
  {
    rule: "A chosen share of clients ignores the TTL and keeps its first answer.",
    label: "approximated",
    source: CACHING,
    checkedOn,
  },
];
