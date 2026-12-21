import type { Behaviour } from "./behaviour.ts";

const REGION_LIST =
  "https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html";
const ZONE_LIST =
  "https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-availability-zones.html";
const ACCELERATOR_PRICES = "https://aws.amazon.com/global-accelerator/pricing/";
const checkedOn = "2026-12-21";

/** Latitude and longitude. */
export type Point = readonly [number, number];

/**
 * Every commercial region. `at` is near the city AWS names it after, `zones` is
 * how many Availability Zones it has, and `area` is its group in Global
 * Accelerator's price table. An account must turn on an `optIn` region before
 * using it. update-prices.mjs reads this list too.
 */
export const AWS_REGIONS = {
  "us-east-1": { at: [38.9, -77.4], zones: 6, area: "NA" },
  "us-east-2": { at: [40, -83], zones: 3, area: "NA" },
  "us-west-1": { at: [37.4, -121.9], zones: 3, area: "NA" },
  "us-west-2": { at: [45.8, -119.7], zones: 4, area: "NA" },
  "ca-central-1": { at: [45.5, -73.6], zones: 3, area: "NA" },
  "ca-west-1": { at: [51, -114.1], zones: 3, area: "NA", optIn: true },
  "mx-central-1": { at: [20.6, -100.4], zones: 3, area: "NA", optIn: true },
  "sa-east-1": { at: [-23.5, -46.6], zones: 3, area: "SA" },
  "eu-west-1": { at: [53.3, -6.3], zones: 3, area: "EU" },
  "eu-west-2": { at: [51.5, -0.1], zones: 4, area: "EU" },
  "eu-west-3": { at: [48.9, 2.35], zones: 3, area: "EU" },
  "eu-central-1": { at: [50.1, 8.7], zones: 3, area: "EU" },
  "eu-central-2": { at: [47.4, 8.5], zones: 3, area: "EU", optIn: true },
  "eu-north-1": { at: [59.3, 18.1], zones: 3, area: "EU" },
  "eu-south-1": { at: [45.5, 9.2], zones: 3, area: "EU", optIn: true },
  "eu-south-2": { at: [41.6, -0.9], zones: 3, area: "EU", optIn: true },
  "il-central-1": { at: [32.1, 34.8], zones: 3, area: "EU", optIn: true },
  "me-south-1": { at: [26.1, 50.6], zones: 3, area: "ME", optIn: true },
  "me-central-1": { at: [24.5, 54.4], zones: 3, area: "ME", optIn: true },
  "af-south-1": { at: [-33.9, 18.4], zones: 3, area: "ZA", optIn: true },
  "ap-south-1": { at: [19, 72.8], zones: 3, area: "IN" },
  "ap-south-2": { at: [17.4, 78.5], zones: 3, area: "IN", optIn: true },
  "ap-southeast-7": { at: [13.75, 100.5], zones: 3, area: "IN", optIn: true },
  "ap-southeast-1": { at: [1.35, 103.8], zones: 3, area: "AP" },
  "ap-southeast-3": { at: [-6.2, 106.8], zones: 3, area: "AP", optIn: true },
  "ap-southeast-5": { at: [3.1, 101.7], zones: 3, area: "AP", optIn: true },
  "ap-east-1": { at: [22.3, 114.2], zones: 3, area: "AP", optIn: true },
  "ap-east-2": { at: [25, 121.5], zones: 3, area: "AP", optIn: true },
  "ap-northeast-1": { at: [35.7, 139.7], zones: 4, area: "AP" },
  "ap-northeast-3": { at: [34.7, 135.5], zones: 3, area: "AP" },
  "ap-northeast-2": { at: [37.6, 127], zones: 4, area: "KR" },
  "ap-southeast-2": { at: [-33.9, 151.2], zones: 3, area: "AU" },
  "ap-southeast-4": { at: [-37.8, 145], zones: 3, area: "AU", optIn: true },
  "ap-southeast-6": { at: [-36.85, 174.8], zones: 3, area: "AU", optIn: true },
} as const satisfies Record<
  string,
  { at: Point; zones: number; area: string; optIn?: true }
>;

export const REGION_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "The 34 commercial regions an AWS account can use, 17 of them only after the account opts in. GovCloud and China need separate accounts, so they are left out.",
    label: "documented",
    source: REGION_LIST,
    checkedOn,
  },
  {
    rule: "Each region has the number of Availability Zones AWS lists, from 3 to 6. Some accounts can use fewer: AWS says newer accounts get two in us-west-1. Zone letters are ours: AWS maps letters to zones differently in each account.",
    label: "documented",
    source: ZONE_LIST,
    checkedOn,
  },
  {
    rule: "Which group of Global Accelerator's price table a region belongs to. AWS names the groups but not the regions in them, so Mexico counts as North America, Israel as Europe, Thailand as India and New Zealand as Australia.",
    label: "approximated",
    source: ACCELERATOR_PRICES,
    checkedOn,
  },
];
