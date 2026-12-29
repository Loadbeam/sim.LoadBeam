// The globe's geometry: which cells are land, where a point of the sphere
// is drawn for a view, and the reverse. No DOM here, so it can be tested,
// and the globe uses these, not copies of them.
import { LAND } from "./land.ts";

export const RAD = Math.PI / 180;

const MASK = Uint8Array.from(atob(LAND), (char) => char.charCodeAt(0));
const COLS = 720;
const ROWS = 360;

/** Whether the half-degree cell holding this point is land. */
export function isLand(lon: number, lat: number): boolean {
  // Natural Earth's Antarctica closes along the edge of its flat map, so a
  // point inside test finds no land near the pole. All of it is land there.
  if (lat < -86) return true;
  const c = Math.floor((lon + 180) * 2);
  const r = Math.floor((90 - lat) * 2);
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return false;
  const k = r * COLS + c;
  return ((MASK[k >> 3] ?? 0) >> (k & 7)) % 2 === 1;
}

/** A point of the unit sphere, as x, y and z. */
export function unit(lon: number, lat: number): [number, number, number] {
  return [
    Math.cos(lat * RAD) * Math.cos(lon * RAD),
    Math.cos(lat * RAD) * Math.sin(lon * RAD),
    Math.sin(lat * RAD),
  ];
}

/** A view of the globe: the point at its centre, worked out once a frame. */
export interface Turn {
  c: number;
  s: number;
  c0: number;
  s0: number;
}

export function turn(lon: number, lat: number): Turn {
  return {
    c: Math.cos(lon * RAD),
    s: Math.sin(lon * RAD),
    c0: Math.cos(lat * RAD),
    s0: Math.sin(lat * RAD),
  };
}

/** Where a point of the sphere sits in a view, as a share of the radius. */
export interface Seen {
  /** Rightward from the centre. */
  x: number;
  /** Upward from the centre. */
  y: number;
  /** Toward the viewer: 1 at the centre, 0 at the rim, below 0 behind. */
  z: number;
}

/** The point of the sphere at x, y, z, in a view. `out` is reused. */
export function toView(
  view: Turn,
  x: number,
  y: number,
  z: number,
  out: Seen,
): Seen {
  const toward = x * view.c + y * view.s;
  out.x = -x * view.s + y * view.c;
  out.y = view.c0 * z - view.s0 * toward;
  out.z = view.s0 * z + view.c0 * toward;
  return out;
}

/**
 * The longitude and latitude in front of a point of the view, given as a
 * share of the radius, or null off the globe. The reverse of toView.
 */
export function toEarth(
  view: Turn,
  x: number,
  y: number,
): { lon: number; lat: number; z: number } | null {
  const r2 = x * x + y * y;
  if (r2 >= 1) return null;
  const z = Math.sqrt(1 - r2);
  const vz = view.c0 * y + view.s0 * z;
  const toward = -view.s0 * y + view.c0 * z;
  const vx = toward * view.c - x * view.s;
  const vy = toward * view.s + x * view.c;
  return {
    lon: Math.atan2(vy, vx) / RAD,
    lat: Math.asin(Math.max(-1, Math.min(1, vz))) / RAD,
    z,
  };
}

/** The point a share u of the way along the great circle from a to b. */
export function along(
  a: readonly [number, number],
  b: readonly [number, number],
  u: number,
): { lon: number; lat: number; angle: number } {
  const [ax, ay, az] = unit(a[0], a[1]);
  const [bx, by, bz] = unit(b[0], b[1]);
  const angle = Math.acos(
    Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz)),
  );
  // A route to where it already is: no circle to follow.
  if (angle < 1e-6) return { lon: a[0], lat: a[1], angle: 0 };
  const s = Math.sin(angle);
  const k1 = Math.sin((1 - u) * angle) / s;
  const k2 = Math.sin(u * angle) / s;
  const x = ax * k1 + bx * k2;
  const y = ay * k1 + by * k2;
  const z = az * k1 + bz * k2;
  return {
    lon: Math.atan2(y, x) / RAD,
    lat: Math.asin(Math.max(-1, Math.min(1, z))) / RAD,
    angle,
  };
}
