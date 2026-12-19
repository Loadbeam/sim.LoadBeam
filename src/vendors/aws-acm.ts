import type { Behaviour } from "./behaviour.ts";

const checkedOn = "2026-12-19";

export const CERTIFICATE_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "ACM renews a certificate it issued when it is in use and validated through DNS. It never renews an imported one.",
    label: "documented",
    source:
      "https://docs.aws.amazon.com/acm/latest/userguide/managed-renewal.html",
    checkedOn,
  },
  {
    rule: "An expired certificate does not cause a failover, because Route 53 HTTPS checks do not validate certificates.",
    label: "documented",
    source:
      "https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html",
    checkedOn,
  },
  {
    rule: "Every client refuses an expired certificate, and every region uses the same one.",
    label: "approximated",
    source:
      "https://docs.aws.amazon.com/acm/latest/userguide/import-certificate.html",
    checkedOn,
  },
];
