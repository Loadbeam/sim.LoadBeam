/** Latitude and longitude. */
type Point = readonly [number, number];

/** Where customers can be. `edge` is the area in Global Accelerator's prices. */
export const LOCATIONS = {
  "us-east": { name: "US East", at: [40.7, -74], edge: "NA" },
  "us-west": { name: "US West", at: [37.4, -122], edge: "NA" },
  canada: { name: "Canada", at: [43.6, -79.4], edge: "NA" },
  brazil: { name: "Brazil", at: [-23.5, -46.6], edge: "SA" },
  "west-europe": { name: "Western Europe", at: [50.1, 8.7], edge: "EU" },
  uk: { name: "UK and Ireland", at: [51.5, -0.1], edge: "EU" },
  india: { name: "India", at: [19, 72.8], edge: "IN" },
  "southeast-asia": { name: "Southeast Asia", at: [1.35, 103.8], edge: "AP" },
  japan: { name: "Japan", at: [35.7, 139.7], edge: "AP" },
  australia: { name: "Australia", at: [-33.9, 151.2], edge: "AU" },
} as const satisfies Record<string, { name: string; at: Point; edge: string }>;
export type LocationId = keyof typeof LOCATIONS;
export const LOCATION_IDS = Object.keys(LOCATIONS) as LocationId[];

export const REGIONS = {
  "us-east-1": [38.9, -77.4],
  "us-east-2": [40, -83],
  "us-west-2": [45.8, -119.7],
  "ca-central-1": [45.5, -73.6],
  "sa-east-1": [-23.5, -46.6],
  "eu-west-1": [53.3, -6.3],
  "eu-central-1": [50.1, 8.7],
  "ap-south-1": [19, 72.8],
  "ap-southeast-1": [1.35, 103.8],
  "ap-northeast-1": [35.7, 139.7],
  "ap-southeast-2": [-33.9, 151.2],
} as const satisfies Record<string, Point>;
export type RegionId = keyof typeof REGIONS;
/** Added to a region's name for each of its zones. */
export const ZONE_LETTERS = "abc";
export const REGION_IDS = Object.keys(REGIONS) as RegionId[];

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
  const km = distance(LOCATIONS[from].at, REGIONS[to]);
  return Math.max(5, Math.round(((km / 100) * 1.5 + 4) / 5) * 5);
}

/** The nearest region that is a safe distance away. */
export function spareRegion(main: RegionId): RegionId {
  const far = REGION_IDS.map((id) => ({
    id,
    km: distance(REGIONS[main], REGIONS[id]),
  }))
    .filter(({ km }) => km > SAFE_DISTANCE_KM)
    .sort((a, b) => a.km - b.km);
  return far[0]?.id ?? "us-west-2";
}
