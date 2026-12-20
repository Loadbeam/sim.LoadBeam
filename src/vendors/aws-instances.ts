import type { Behaviour } from "./behaviour.ts";

const SIZES = "https://docs.aws.amazon.com/ec2/latest/instancetypes/gp.html";
const checkedOn = "2026-12-20";

/** vCPUs of the instance types that update-prices.mjs fetches a price for. */
export const VCPUS: Readonly<Record<string, number>> = {
  "m7g.medium": 1,
  "m7g.large": 2,
  "m7g.xlarge": 4,
  "m7g.2xlarge": 8,
};

export const INSTANCE_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "An m7g.medium has 1 vCPU. Each size up has twice as many.",
    label: "documented",
    source: SIZES,
    checkedOn,
  },
  {
    rule: "Another instance size serves requests in proportion to its vCPUs, each as fast as before. We assume that the CPU is the limit, and that the app uses every core.",
    label: "approximated",
    source: SIZES,
    checkedOn,
  },
];
