import type { Point } from "../vendors/aws-regions.ts";

/**
 * Internet users in millions, from DataReportal's Digital 2025 reports, read
 * on 2026-12-21: https://datareportal.com/reports/digital-2025-czechia and the
 * same report for each country, as listed at
 * https://worldpopulationreview.com/country-rankings/internet-users-by-country
 */
const USERS_SOURCE = "DataReportal, Digital 2025";

/**
 * Four countries are too wide for one point: their customers reach different
 * AWS regions. Each part gets the country's users in proportion to its share
 * of the population, our approximation from national census figures.
 */
const part = (users: number, share: number) =>
  Math.round(users * share * 10) / 10;

/**
 * Where customers can be: a country, or part of one, at its biggest city.
 * `edge` is its group in Global Accelerator's price table. AWS names Mexico,
 * Israel, Türkiye, the Philippines, Thailand, Vietnam, Kenya, Nigeria and New
 * Zealand; the groups of Morocco, Egypt, Pakistan, Bangladesh and Fiji are our
 * guess from geography. China and Russia are left out: latency through China's
 * firewall is nothing like distance, and sanctions keep most services out of
 * Russia.
 */
export const COUNTRIES = {
  argentina: { name: "Argentina", at: [-34.6, -58.4], edge: "SA", users: 41.2 },
  "australia-east": {
    name: "Australia (East)",
    at: [-33.9, 151.2],
    edge: "AU",
    users: part(26.1, 0.89),
  },
  "australia-west": {
    name: "Australia (West)",
    at: [-31.95, 115.86],
    edge: "AU",
    users: part(26.1, 0.11),
  },
  austria: { name: "Austria", at: [48.2, 16.4], edge: "EU", users: 8.7 },
  bangladesh: { name: "Bangladesh", at: [23.8, 90.4], edge: "IN", users: 77.7 },
  belgium: { name: "Belgium", at: [50.85, 4.35], edge: "EU", users: 11.3 },
  brazil: { name: "Brazil", at: [-23.5, -46.6], edge: "SA", users: 183 },
  "canada-east": {
    name: "Canada (East)",
    at: [43.6, -79.4],
    edge: "NA",
    users: part(38, 0.675),
  },
  "canada-west": {
    name: "Canada (West)",
    at: [49.3, -123.1],
    edge: "NA",
    users: part(38, 0.325),
  },
  chile: { name: "Chile", at: [-33.4, -70.6], edge: "SA", users: 18.6 },
  colombia: { name: "Colombia", at: [4.7, -74.1], edge: "SA", users: 41.1 },
  czechia: { name: "Czechia", at: [50.1, 14.4], edge: "EU", users: 10.1 },
  denmark: { name: "Denmark", at: [55.7, 12.6], edge: "EU", users: 5.9 },
  egypt: { name: "Egypt", at: [30, 31.2], edge: "ME", users: 96.3 },
  fiji: { name: "Fiji", at: [-18.1, 178.4], edge: "AU", users: 0.739 },
  finland: { name: "Finland", at: [60.2, 24.9], edge: "EU", users: 5.5 },
  france: { name: "France", at: [48.9, 2.35], edge: "EU", users: 63.4 },
  germany: { name: "Germany", at: [50.1, 8.7], edge: "EU", users: 78.9 },
  greece: { name: "Greece", at: [38, 23.7], edge: "EU", users: 8.7 },
  "hong-kong": { name: "Hong Kong", at: [22.3, 114.2], edge: "AP", users: 7.1 },
  hungary: { name: "Hungary", at: [47.5, 19], edge: "EU", users: 9.1 },
  "india-north": {
    name: "India (North)",
    at: [28.6, 77.2],
    edge: "IN",
    users: part(806, 0.8),
  },
  "india-south": {
    name: "India (South)",
    at: [12.97, 77.6],
    edge: "IN",
    users: part(806, 0.2),
  },
  indonesia: { name: "Indonesia", at: [-6.2, 106.8], edge: "AP", users: 212 },
  ireland: { name: "Ireland", at: [53.3, -6.3], edge: "EU", users: 5.2 },
  israel: { name: "Israel", at: [32.1, 34.8], edge: "EU", users: 8.6 },
  italy: { name: "Italy", at: [45.5, 9.2], edge: "EU", users: 53.3 },
  japan: { name: "Japan", at: [35.7, 139.7], edge: "AP", users: 109 },
  kenya: { name: "Kenya", at: [-1.3, 36.8], edge: "ZA", users: 27.4 },
  malaysia: { name: "Malaysia", at: [3.1, 101.7], edge: "AP", users: 34.9 },
  mexico: { name: "Mexico", at: [19.4, -99.1], edge: "NA", users: 110 },
  morocco: { name: "Morocco", at: [33.6, -7.6], edge: "EU", users: 35.3 },
  netherlands: {
    name: "Netherlands",
    at: [52.4, 4.9],
    edge: "EU",
    users: 18.1,
  },
  "new-zealand": {
    name: "New Zealand",
    at: [-36.85, 174.8],
    edge: "AU",
    users: 5,
  },
  nigeria: { name: "Nigeria", at: [6.5, 3.4], edge: "ZA", users: 107 },
  norway: { name: "Norway", at: [59.9, 10.75], edge: "EU", users: 5.5 },
  pakistan: { name: "Pakistan", at: [24.9, 67], edge: "IN", users: 116 },
  peru: { name: "Peru", at: [-12, -77], edge: "SA", users: 27.3 },
  philippines: {
    name: "Philippines",
    at: [14.6, 121],
    edge: "IN",
    users: 97.5,
  },
  poland: { name: "Poland", at: [52.2, 21], edge: "EU", users: 34.5 },
  portugal: { name: "Portugal", at: [38.7, -9.1], edge: "EU", users: 9.3 },
  romania: { name: "Romania", at: [44.4, 26.1], edge: "EU", users: 17.8 },
  "saudi-arabia": {
    name: "Saudi Arabia",
    at: [24.7, 46.7],
    edge: "ME",
    users: 33.9,
  },
  singapore: { name: "Singapore", at: [1.35, 103.8], edge: "AP", users: 5.6 },
  "south-africa": {
    name: "South Africa",
    at: [-26.2, 28],
    edge: "ZA",
    users: 50.8,
  },
  "south-korea": {
    name: "South Korea",
    at: [37.6, 127],
    edge: "KR",
    users: 50.4,
  },
  spain: { name: "Spain", at: [40.4, -3.7], edge: "EU", users: 46.2 },
  sweden: { name: "Sweden", at: [59.3, 18.1], edge: "EU", users: 10.5 },
  switzerland: { name: "Switzerland", at: [47.4, 8.5], edge: "EU", users: 8.9 },
  taiwan: { name: "Taiwan", at: [25, 121.5], edge: "AP", users: 22.1 },
  thailand: { name: "Thailand", at: [13.75, 100.5], edge: "IN", users: 65.4 },
  turkiye: { name: "Türkiye", at: [41, 29], edge: "EU", users: 77.3 },
  ukraine: { name: "Ukraine", at: [50.45, 30.5], edge: "EU", users: 31.5 },
  "united-arab-emirates": {
    name: "United Arab Emirates",
    at: [25.2, 55.3],
    edge: "ME",
    users: 11.1,
  },
  "united-kingdom": {
    name: "United Kingdom",
    at: [51.5, -0.1],
    edge: "EU",
    users: 67.8,
  },
  "us-central": {
    name: "United States (Central)",
    at: [41.9, -87.6],
    edge: "NA",
    users: part(322, 0.38),
  },
  "us-east": {
    name: "United States (East)",
    at: [40.7, -74],
    edge: "NA",
    users: part(322, 0.38),
  },
  "us-west": {
    name: "United States (West)",
    at: [37.4, -122],
    edge: "NA",
    users: part(322, 0.24),
  },
  vietnam: { name: "Vietnam", at: [10.8, 106.7], edge: "IN", users: 79.8 },
} as const satisfies Record<
  string,
  { name: string; at: Point; edge: string; users: number }
>;
export type CountryId = keyof typeof COUNTRIES;
/** In alphabetical order of name, as the menus list them. */
export const COUNTRY_IDS = (Object.keys(COUNTRIES) as CountryId[]).sort(
  (a, b) => COUNTRIES[a].name.localeCompare(COUNTRIES[b].name, "en"),
);
export const WORLDWIDE_SOURCE = USERS_SOURCE;

/** Each country's percentage of all internet users in the list. */
export function worldwideShares(): { country: CountryId; share: number }[] {
  const total = COUNTRY_IDS.reduce((sum, id) => sum + COUNTRIES[id].users, 0);
  return COUNTRY_IDS.map((country) => ({
    country,
    share: (COUNTRIES[country].users / total) * 100,
  })).sort((a, b) => b.share - a.share);
}

/**
 * Customer locations from before countries, so old links still open. Each
 * maps to the country, or part of one, nearest its old point.
 */
export const OLD_LOCATIONS: Readonly<Record<string, CountryId>> = {
  "us-east": "us-east",
  "us-west": "us-west",
  canada: "canada-east",
  "west-canada": "canada-west",
  mexico: "mexico",
  brazil: "brazil",
  "west-europe": "germany",
  uk: "united-kingdom",
  "north-europe": "sweden",
  "south-europe": "italy",
  israel: "israel",
  "middle-east": "united-arab-emirates",
  "south-africa": "south-africa",
  india: "india-south",
  thailand: "thailand",
  "southeast-asia": "singapore",
  indonesia: "indonesia",
  "hong-kong": "hong-kong",
  taiwan: "taiwan",
  korea: "south-korea",
  japan: "japan",
  australia: "australia-east",
  "new-zealand": "new-zealand",
};
