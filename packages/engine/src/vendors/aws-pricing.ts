import type { Behaviour } from "./behaviour.ts";

const LOAD_BALANCERS = "https://aws.amazon.com/elasticloadbalancing/pricing/";
const ROUTE53 = "https://aws.amazon.com/route53/pricing/";
const checkedOn = "2026-12-19";

/** What one capacity unit covers, for a load balancer that ends TLS. */
export const CAPACITY_UNIT = {
  ALB: { newPerSecond: 25, active: 3000, gbPerHour: 1 },
  NLB: { newPerSecond: 50, active: 3000, gbPerHour: 1 },
} as const;

/** What the bill assumes, to show next to it. */
export const BILLING: readonly Behaviour[] = [
  {
    rule: "Load balancers charge for the largest of new connections, open connections and data. One unit is 25 new connections a second on an ALB and 50 TLS ones on an NLB, 3,000 open ones, or 1 GB an hour.",
    label: "documented",
    source: LOAD_BALANCERS,
    checkedOn,
  },
  {
    rule: "The certificate is on the load balancer, so an NLB is charged for TLS connections. A plain TCP listener covers more connections per unit.",
    label: "approximated",
    source: LOAD_BALANCERS,
    checkedOn,
  },
  {
    rule: "ALB rules are not counted. The first 10 are free.",
    label: "approximated",
    source: LOAD_BALANCERS,
    checkedOn,
  },
  {
    rule: "Route 53 routing uses records with their own TTL, so queries are charged. Alias queries to a load balancer are free, but an alias takes its TTL from AWS.",
    label: "approximated",
    source: ROUTE53,
    checkedOn,
  },
  {
    rule: "The first 50 health checks of AWS endpoints and the first 100 GB of data out are free each month. The bill assumes nothing else in the account uses them.",
    label: "approximated",
    source: ROUTE53,
    checkedOn,
  },
  {
    rule: "Global Accelerator charges its premium on data to clients, because responses are larger than requests.",
    label: "approximated",
    source: "https://aws.amazon.com/global-accelerator/pricing/",
    checkedOn,
  },
];
