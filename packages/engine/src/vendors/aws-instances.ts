import type { Behaviour } from "./behaviour.ts";

const AWS = "https://docs.aws.amazon.com/ec2/latest/instancetypes";
const GENERAL = `${AWS}/gp.html`;
const checkedOn = "2026-12-21";

/** vCPUs by size, the same in every family below. */
const SIZE_VCPUS: Readonly<Record<string, number>> = {
  medium: 1,
  large: 2,
  xlarge: 4,
  "2xlarge": 8,
  "4xlarge": 16,
  "8xlarge": 32,
  "12xlarge": 48,
  "16xlarge": 64,
  "24xlarge": 96,
  "32xlarge": 128,
  "48xlarge": 192,
  "96xlarge": 384,
};

const UP_TO_16 = [
  "medium",
  "large",
  "xlarge",
  "2xlarge",
  "4xlarge",
  "8xlarge",
  "12xlarge",
  "16xlarge",
];
const AMD_7 = [...UP_TO_16, "24xlarge", "32xlarge", "48xlarge"];
const UP_TO_48 = [...UP_TO_16, "24xlarge", "48xlarge"];
const INTEL_7 = UP_TO_48.slice(1);
const INTEL_8 = [
  ...UP_TO_16.slice(1),
  "24xlarge",
  "32xlarge",
  "48xlarge",
  "96xlarge",
];

/**
 * The two latest generations of Graviton (g), Intel (i) and AMD (a), as AWS
 * lists their sizes, without metal and flex types. Each M family has a C and an
 * R family with the same sizes.
 */
const SIZES: Readonly<Record<string, readonly string[]>> = {
  "7g": UP_TO_16,
  "8g": UP_TO_48,
  "7i": INTEL_7,
  "8i": INTEL_8,
  "7a": AMD_7,
  "8a": UP_TO_48,
};

/** Every type update-prices.mjs asks AWS for, with its vCPUs. */
export const VCPUS: Readonly<Record<string, number>> = Object.fromEntries(
  ["m", "c", "r"].flatMap((kind) =>
    Object.entries(SIZES).flatMap(([generation, sizes]) =>
      sizes.map((size) => [
        `${kind}${generation}.${size}`,
        SIZE_VCPUS[size] as number,
      ]),
    ),
  ),
);

export const INSTANCE_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "M, C and R types of the two latest Graviton, Intel and AMD generations. A medium has 1 vCPU, a large 2, an xlarge 4, and an Nxlarge 4 × N. A type is offered only where AWS prices it in the stack's regions.",
    label: "documented",
    source: GENERAL,
    checkedOn,
  },
  {
    rule: "Another instance type serves requests in proportion to its vCPUs, each as fast as before, whatever its family or processor. We assume that the CPU is the limit and that the app uses every core. A Graviton or AMD vCPU is a whole core and an Intel one is half of one, so set the requests yourself if you have measured them.",
    label: "approximated",
    source: GENERAL,
    checkedOn,
  },
];
