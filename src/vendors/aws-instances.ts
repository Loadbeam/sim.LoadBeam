import type { Behaviour } from "./behaviour.ts";

const SIZES = "https://docs.aws.amazon.com/ec2/latest/instancetypes/gp.html";
const checkedOn = "2026-12-20";

interface Size {
  vcpus: number;
  memoryGib: number;
}

/** The instance types that update-prices.mjs fetches a price for. */
export const INSTANCE_SIZES: Readonly<Record<string, Size>> = {
  "m7g.medium": { vcpus: 1, memoryGib: 4 },
  "m7g.large": { vcpus: 2, memoryGib: 8 },
  "m7g.xlarge": { vcpus: 4, memoryGib: 16 },
  "m7g.2xlarge": { vcpus: 8, memoryGib: 32 },
};

export const INSTANCE_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "An m7g.medium has 1 vCPU and 4 GiB. Each size up has twice as much of both.",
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
