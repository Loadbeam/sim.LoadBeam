import { describe, expect, it } from "vitest";
import {
  CABLES,
  CALM,
  CITIES,
  CYCLE,
  nearestRegion,
  outageAt,
  REGIONS,
} from "../../apps/site/src/globe/places.ts";
import {
  along,
  isLand,
  type Seen,
  toEarth,
  toView,
  turn,
  unit,
} from "../../apps/site/src/globe/sphere.ts";

describe("the land mask", () => {
  it.each([
    ["London", -0.1, 51.5],
    ["Chicago", -87.6, 41.9],
    ["Nairobi", 36.8, -1.3],
    ["Delhi", 77.2, 28.6],
    ["Alice Springs", 133.9, -23.7],
    ["inland Antarctica", 100, -80],
    ["the South Pole", 0, -89.9],
    ["Greenland's north coast", -40, 82.5],
  ])("has %s on land", (_, lon, lat) => {
    expect(isLand(lon, lat)).toBe(true);
  });

  it.each([
    ["the mid Atlantic", -40, 30],
    ["the mid Pacific", -150, 0],
    ["the Indian Ocean", 80, -20],
    ["the North Pole", 0, 89.9],
  ])("has %s at sea", (_, lon, lat) => {
    expect(isLand(lon, lat)).toBe(false);
  });

  it("puts every city and region on land", () => {
    // A city on the coast may sit in a cell that is mostly sea, so a city
    // counts if any cell beside it is land.
    const near = (lon: number, lat: number) =>
      [-0.5, 0, 0.5].some((dx) =>
        [-0.5, 0, 0.5].some((dy) => isLand(lon + dx, lat + dy)),
      );
    for (const [lon, lat] of CITIES)
      expect(near(lon, lat), `${lon},${lat}`).toBe(true);
    for (const { id, lon, lat } of REGIONS)
      expect(near(lon, lat), id).toBe(true);
  });
});

describe("the projection", () => {
  const view = turn(-40, 30);
  const seen = (lon: number, lat: number): Seen =>
    toView(view, ...unit(lon, lat), { x: 0, y: 0, z: 0 });

  it("puts the centre of the view at the centre, facing the viewer", () => {
    const p = seen(-40, 30);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(0);
    expect(p.z).toBeCloseTo(1);
  });

  it("puts east to the right and north up", () => {
    expect(seen(-30, 30).x).toBeGreaterThan(0);
    expect(seen(-40, 40).y).toBeGreaterThan(0);
  });

  it("finds the point it drew, under the same pixel", () => {
    for (const [lon, lat] of [
      [-74, 40.7],
      [-0.1, 51.5],
      [-58.4, -34.6],
    ] as const) {
      const p = seen(lon, lat);
      const back = toEarth(view, p.x, p.y);
      expect(back?.lon).toBeCloseTo(lon, 6);
      expect(back?.lat).toBeCloseTo(lat, 6);
      expect(back?.z).toBeCloseTo(p.z, 6);
    }
  });

  it("finds nothing off the globe", () => {
    expect(toEarth(view, 1.001, 0)).toBeNull();
  });

  it("goes the short way round, across the date line", () => {
    const half = along([170, 0], [-170, 0], 0.5);
    expect(Math.abs(half.lon)).toBeCloseTo(180, 6);
    expect(half.angle).toBeCloseTo((20 * Math.PI) / 180, 6);
  });

  it("stays put on a route to the same place", () => {
    for (const u of [0, 0.5, 1]) {
      const p = along([-6.3, 53.3], [-6.3, 53.3], u);
      expect(p.lon).toBeCloseTo(-6.3, 6);
      expect(p.lat).toBeCloseTo(53.3, 6);
      expect(p.angle).toBe(0);
    }
  });
});

describe("the outages", () => {
  it("keeps traffic steady before each outage", () => {
    for (let turn = 0; turn < 15; turn++) {
      const calm = outageAt(turn * CYCLE + CALM - 0.1);
      expect([calm.dead, calm.cut]).toEqual([-1, -1]);
      const down = outageAt(turn * CYCLE + CALM + 0.1);
      expect(down.dead >= 0 || down.cut >= 0).toBe(true);
      expect(down.dead >= 0 && down.cut >= 0).toBe(false);
    }
  });

  it("takes a region down, then cuts a cable, in turn", () => {
    expect(outageAt(CALM + 1).dead).toBe(1);
    expect(outageAt(CYCLE + CALM + 1).cut).toBe(0);
  });

  it("names the region that came back", () => {
    expect(outageAt(1).back).toBe(-1);
    expect(outageAt(CYCLE + 1).back).toBe(1);
  });

  it("fails each city over to another region", () => {
    for (const [lon, lat] of CITIES) {
      const home = nearestRegion(lon, lat);
      const next = nearestRegion(lon, lat, home);
      expect(home).toBeGreaterThanOrEqual(0);
      expect(next).not.toBe(home);
    }
  });

  it("gives every cable another cable as its backup", () => {
    CABLES.forEach((cable, i) => {
      expect(cable.backup).not.toBe(i);
      expect(CABLES[cable.backup]).toBeDefined();
    });
  });
});
