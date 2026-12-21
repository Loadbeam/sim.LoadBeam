import { AWS_REGIONS, type Point } from "../vendors/aws-regions.ts";

/** Where customers can be. `edge` is the area in Global Accelerator's prices. */
export const LOCATIONS = {
  "us-east": { name: "US East", at: [40.7, -74], edge: "NA" },
  "us-west": { name: "US West", at: [37.4, -122], edge: "NA" },
  canada: { name: "Canada", at: [43.6, -79.4], edge: "NA" },
  "west-canada": { name: "Western Canada", at: [49.3, -123.1], edge: "NA" },
  mexico: { name: "Mexico", at: [19.4, -99.1], edge: "NA" },
  brazil: { name: "Brazil", at: [-23.5, -46.6], edge: "SA" },
  "west-europe": { name: "Western Europe", at: [50.1, 8.7], edge: "EU" },
  uk: { name: "UK and Ireland", at: [51.5, -0.1], edge: "EU" },
  "north-europe": { name: "Northern Europe", at: [59.3, 18.1], edge: "EU" },
  "south-europe": { name: "Southern Europe", at: [41.9, 12.5], edge: "EU" },
  israel: { name: "Israel", at: [32.1, 34.8], edge: "EU" },
  "middle-east": { name: "Middle East", at: [25.2, 55.3], edge: "ME" },
  "south-africa": { name: "South Africa", at: [-26.2, 28], edge: "ZA" },
  india: { name: "India", at: [19, 72.8], edge: "IN" },
  thailand: { name: "Thailand", at: [13.75, 100.5], edge: "IN" },
  "southeast-asia": { name: "Southeast Asia", at: [1.35, 103.8], edge: "AP" },
  indonesia: { name: "Indonesia", at: [-6.2, 106.8], edge: "AP" },
  "hong-kong": { name: "Hong Kong", at: [22.3, 114.2], edge: "AP" },
  taiwan: { name: "Taiwan", at: [25, 121.5], edge: "AP" },
  korea: { name: "South Korea", at: [37.6, 127], edge: "KR" },
  japan: { name: "Japan", at: [35.7, 139.7], edge: "AP" },
  australia: { name: "Australia", at: [-33.9, 151.2], edge: "AU" },
  "new-zealand": { name: "New Zealand", at: [-36.85, 174.8], edge: "AU" },
} as const satisfies Record<string, { name: string; at: Point; edge: string }>;
export type LocationId = keyof typeof LOCATIONS;
export const LOCATION_IDS = Object.keys(LOCATIONS) as LocationId[];

export type RegionId = keyof typeof AWS_REGIONS;
export const REGION_IDS = Object.keys(AWS_REGIONS) as RegionId[];
/** Added to a region's name for each of its zones, up to the most any has. */
export const ZONE_LETTERS = "abcdef";
/** How many zones a stack can have in each of its regions. */
export const zonesIn = (...regions: RegionId[]): number =>
  Math.min(...regions.map((id) => AWS_REGIONS[id].zones));

const EARTH_KM = 6371;
/** Far enough that one disaster is unlikely to reach both regions. */
const SAFE_DISTANCE_KM = 1500;

function distance(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 +
    Math.cos(a[0] * rad) *
      Math.cos(b[0] * rad) *
      Math.sin(((b[1] - a[1]) * rad) / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}

/**
 * Round trip in ms, rounded to 5. Light in fibre covers 100 km and back in 1 ms,
 * and real routes are about half as long again. Our approximation, not AWS data.
 * The rounding also hides that browsers may compute a sine slightly differently.
 */
export function roundTripMs(from: LocationId, to: RegionId): number {
  const km = distance(LOCATIONS[from].at, AWS_REGIONS[to].at);
  return Math.max(5, Math.round(((km / 100) * 1.5 + 4) / 5) * 5);
}

/**
 * The nearest region that is a safe distance away. Regions an account must opt
 * into are never suggested, since most accounts cannot use them yet.
 */
export function spareRegion(main: RegionId): RegionId {
  const far = REGION_IDS.filter((id) => !("optIn" in AWS_REGIONS[id]))
    .map((id) => ({
      id,
      km: distance(AWS_REGIONS[main].at, AWS_REGIONS[id].at),
    }))
    .filter(({ km }) => km > SAFE_DISTANCE_KM)
    .sort((a, b) => a.km - b.km);
  return far[0]?.id ?? "us-west-2";
}
