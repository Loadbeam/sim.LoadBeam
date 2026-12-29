import { AWS_REGIONS, type Point } from "../vendors/aws-regions.ts";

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

/** Kilometres along the earth's surface. */
export function distance(a: Point, b: Point): number {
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
export function roundTripMs(from: Point, to: RegionId): number {
  const km = distance(from, AWS_REGIONS[to].at);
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
