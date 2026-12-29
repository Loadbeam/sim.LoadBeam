// What the globe shows: regions, the cities that send them traffic, the main
// undersea cables, and the outages it plays in turn. An illustration, not a
// simulation: the timings are chosen to be watched.

export interface Region {
  id: string;
  lon: number;
  lat: number;
}

/** AWS regions, at their cities. */
export const REGIONS: readonly Region[] = [
  { id: "us-west-2", lon: -122.7, lat: 45.5 },
  { id: "us-east-1", lon: -77.5, lat: 39 },
  { id: "ca-central-1", lon: -73.6, lat: 45.5 },
  { id: "sa-east-1", lon: -46.6, lat: -23.5 },
  { id: "eu-west-1", lon: -6.3, lat: 53.3 },
  { id: "eu-central-1", lon: 8.7, lat: 50.1 },
  { id: "me-central-1", lon: 55.3, lat: 25.2 },
  { id: "ap-south-1", lon: 72.9, lat: 19.1 },
  { id: "ap-southeast-1", lon: 103.8, lat: 1.35 },
  { id: "ap-northeast-1", lon: 139.7, lat: 35.7 },
  { id: "ap-southeast-2", lon: 151.2, lat: -33.9 },
];

/** Customers: cities, as longitude and latitude. */
export const CITIES: readonly (readonly [number, number])[] = [
  [-118.2, 34],
  [-122.4, 37.8],
  [-104.9, 39.7],
  [-87.6, 41.9],
  [-74, 40.7],
  [-79.4, 43.7],
  [-99.1, 19.4],
  [-80.2, 25.8],
  [-74.1, 4.7],
  [-77, -12],
  [-58.4, -34.6],
  [-43.2, -22.9],
  [-0.1, 51.5],
  [2.35, 48.9],
  [13.4, 52.5],
  [-3.7, 40.4],
  [12.5, 41.9],
  [18.1, 59.3],
  [3.4, 6.5],
  [31.2, 30],
  [28, -26.2],
  [36.8, -1.3],
  [37.6, 55.8],
  [46.7, 24.7],
  [77.2, 28.6],
  [88.4, 22.6],
  [80.3, 13.1],
  [100.5, 13.8],
  [106.8, -6.2],
  [121, 14.6],
  [114.2, 22.3],
  [121.5, 31.2],
  [116.4, 39.9],
  [127, 37.6],
  [135.5, 34.7],
  [144.9, -37.8],
  [-123.1, 49.3],
  [-114.1, 51],
  [-97.1, 49.9],
  [-93.3, 45],
  [-90.2, 38.6],
  [-84.4, 33.7],
  [-95.4, 29.8],
  [-97.7, 30.3],
  [-112.1, 33.4],
  [-115.1, 36.2],
  [-71.1, 42.4],
  [-75.2, 39.95],
  [-73.6, 45.5],
  [-66.1, 18.5],
  [-90.5, 14.6],
  [-79.5, 9],
  [-66.9, 10.5],
  [-70.7, -33.4],
  [-47.9, -15.8],
  [-34.9, -8],
  [-6.3, 53.3],
  [-9.1, 38.7],
  [4.9, 52.4],
  [8.5, 47.4],
  [16.4, 48.2],
  [21, 52.2],
  [24.9, 60.2],
  [23.7, 38],
  [28.9, 41],
  [30.5, 50.4],
  [-7.6, 33.6],
  [-17.4, 14.7],
  [38.7, 9],
  [32.6, 0.3],
  [18.4, -33.9],
  [44.4, 33.3],
  [51.4, 35.7],
  [55.3, 25.2],
  [67, 24.9],
  [74.3, 31.5],
  [72.9, 19.1],
  [77.6, 13],
  [90.4, 23.8],
  [96.2, 16.8],
  [105.8, 21],
  [101.7, 3.1],
  [103.8, 1.35],
  [113.3, 23.1],
  [104.1, 30.7],
  [126.9, 37.5],
  [139.7, 35.7],
  [141.4, 43.1],
  [153, -27.5],
  [151.2, -33.9],
  [174.8, -36.8],
];

export interface Cable {
  name: string;
  path: readonly (readonly [number, number])[];
  /** The cable that carries its traffic when it is cut. */
  backup: number;
}

/**
 * Main undersea cable routes, drawn by hand along their real paths and
 * simplified. Not copied from any cable map.
 */
export const CABLES: readonly Cable[] = [
  {
    name: "New York to Cornwall",
    path: [
      [-73.9, 40.6],
      [-60, 41],
      [-40, 45],
      [-20, 49],
      [-5.5, 50.1],
    ],
    backup: 1,
  },
  {
    name: "Halifax to Ireland",
    path: [
      [-63.6, 44.6],
      [-45, 48],
      [-25, 52],
      [-9.9, 52.5],
    ],
    backup: 0,
  },
  {
    name: "Fortaleza to Lisbon",
    path: [
      [-38.5, -3.7],
      [-30, 5],
      [-20, 20],
      [-12, 33],
      [-9.1, 38.7],
    ],
    backup: 3,
  },
  {
    name: "Fortaleza to Luanda",
    path: [
      [-38.5, -3.7],
      [-20, -6],
      [0, -8],
      [13.2, -8.8],
    ],
    backup: 2,
  },
  {
    name: "Oregon to Japan",
    path: [
      [-123.9, 45.5],
      [-150, 48],
      [-180, 45],
      [160, 40],
      [140.8, 35.2],
    ],
    backup: 5,
  },
  {
    name: "Los Angeles to Japan",
    path: [
      [-118.4, 33.8],
      [-140, 25],
      [-157.9, 21.3],
      [-180, 25],
      [155, 30],
      [139.8, 35],
    ],
    backup: 4,
  },
  {
    name: "Los Angeles to Sydney",
    path: [
      [-118.4, 33.8],
      [-140, 10],
      [-160, -10],
      [-178, -20],
      [170, -30],
      [151.3, -33.9],
    ],
    backup: 7,
  },
  {
    name: "Singapore to Perth",
    path: [
      [103.9, 1.3],
      [105, -8],
      [112, -20],
      [115.7, -32],
    ],
    backup: 6,
  },
  {
    name: "Marseille to Singapore",
    path: [
      [5.4, 43.3],
      [15, 37],
      [28, 33.5],
      [32.3, 31.3],
      [32.6, 29.9],
      [35, 25],
      [40, 18],
      [43.5, 12.5],
      [52, 13],
      [65, 16],
      [72.8, 19],
      [80, 6],
      [95, 6],
      [103.9, 1.3],
    ],
    backup: 9,
  },
  {
    name: "Lisbon to Mumbai round Africa",
    path: [
      [-9.1, 38.7],
      [-17, 20],
      [-15, 5],
      [5, -5],
      [12, -20],
      [18.4, -34.5],
      [30, -32],
      [40, -15],
      [39.7, -4],
      [55, 5],
      [72.8, 19],
    ],
    backup: 8,
  },
  {
    name: "Florida to Fortaleza",
    path: [
      [-80.1, 26.4],
      [-70, 20],
      [-55, 12],
      [-38.5, -3.7],
    ],
    backup: 2,
  },
  {
    name: "Singapore to Tokyo",
    path: [
      [103.9, 1.3],
      [110, 10],
      [114.2, 22.2],
      [125, 28],
      [139.8, 35],
    ],
    backup: 5,
  },
];

/** Seconds of steady traffic, then seconds down, for each outage in turn. */
export const CALM = 7;
export const CYCLE = 13;

/** A region, then a cable, in turn. */
const ORDER: readonly (readonly ["region" | "cable", number])[] = [
  ["region", 1],
  ["cable", 0],
  ["region", 4],
  ["cable", 8],
  ["region", 3],
  ["cable", 4],
  ["region", 0],
  ["cable", 2],
  ["region", 5],
  ["cable", 6],
  ["region", 7],
  ["cable", 11],
  ["region", 8],
  ["cable", 9],
  ["region", 9],
];

export interface Outage {
  /** The region down now, or -1. */
  dead: number;
  /** The cable cut now, or -1. */
  cut: number;
  /** The region that came back at the start of this turn, or -1. */
  back: number;
  /** Seconds since the outage began; negative while traffic is steady. */
  since: number;
  /** Seconds into this turn. */
  into: number;
}

/** What is broken at a time, in seconds since the globe started. */
export function outageAt(time: number): Outage {
  const turn = Math.floor(time / CYCLE);
  const into = time - turn * CYCLE;
  const [kind, index] = ORDER[turn % ORDER.length] ?? ["region", 0];
  const [lastKind, lastIndex] = ORDER[
    (turn + ORDER.length - 1) % ORDER.length
  ] ?? ["cable", 0];
  const down = into > CALM;
  return {
    dead: down && kind === "region" ? index : -1,
    cut: down && kind === "cable" ? index : -1,
    back: turn > 0 && lastKind === "region" ? lastIndex : -1,
    since: into - CALM,
    into,
  };
}

/** The nearest region to a city, leaving one out. */
export function nearestRegion(lon: number, lat: number, skip = -1): number {
  let best = -1;
  let shortest = Number.POSITIVE_INFINITY;
  REGIONS.forEach((region, i) => {
    if (i === skip) return;
    const d = Math.hypot(
      (region.lon - lon) * Math.cos((lat * Math.PI) / 180),
      region.lat - lat,
    );
    if (d < shortest) {
      shortest = d;
      best = i;
    }
  });
  return best;
}
