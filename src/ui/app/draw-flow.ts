import type { Stack } from "../../engine/types.ts";
import { type Palette, startDrawing } from "../canvas.ts";
import type { Client, Flow, Traffic } from "./traffic.ts";

const FONT = "Barlow, system-ui, sans-serif";
const BAR = 6;
const ZONE_GAP = 3;
const DOOR_GAP = 8;
/** Room for a region's name above its zones. Enough to click on. */
const LABEL = 24;
/** The smallest height a pointer can hit with ease, from WCAG 2.2. */
const TARGET = 24;

/** The parts of a canvas it draws with, so that a report can stand in for one. */
export type Pen = Pick<
  CanvasRenderingContext2D,
  | "fillStyle"
  | "strokeStyle"
  | "globalAlpha"
  | "lineWidth"
  | "lineCap"
  | "lineDashOffset"
  | "font"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "bezierCurveTo"
  | "fill"
  | "stroke"
  | "fillRect"
  | "fillText"
  | "setLineDash"
> & { measureText(text: string): { width: number } };

export interface Scene {
  traffic: Traffic;
  stack: Stack;
  clients: readonly Client[];
  /** Requests a second one target can serve. */
  capacity: number;
  /** The most traffic at any moment, so that both stacks share one scale. */
  peak: number;
}

/** Where a region's name or one of its zones is drawn. */
export interface Spot {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A place ribbons start from or end at, filled from the top down. */
interface Port {
  x: number;
  top: number;
  height: number;
  used: number;
}

/**
 * Ribbon width is requests a second. Colour is the region that serves them, or
 * failure. Only components in the path are drawn, so Route 53 is not. Returns
 * where each region is, followed by its zones.
 */
export function renderFlow(
  pen: Pen,
  { width, height }: { width: number; height: number },
  palette: Palette,
  { traffic, stack, clients, capacity, peak }: Scene,
  travel: number,
): Spot[] {
  const hues = [palette.blue, palette.gold];
  const narrow = width < 480;
  const accelerated = stack.global?.type === "GlobalAccelerator";
  const columns = {
    clients: 8,
    accelerator: width * 0.33,
    balancers: width * (accelerated ? 0.57 : 0.5),
    zones: width * (narrow ? 0.74 : 0.78),
  };
  const gap = 10;
  const groups = traffic.toRegion.length;
  const scale = Math.max(0, height - 20 - gap * (groups + 1)) / peak;
  const sum = (flows: Flow[]) => flows.reduce((all, { sent }) => all + sent, 0);

  const port = (x: number, centre: number, amount: number): Port => {
    const tall = amount * scale;
    const top = Math.min(height - tall, Math.max(0, centre - tall / 2));
    return { x, top, height: tall, used: 0 };
  };

  // Columns, spread evenly down the canvas.
  const sizes = traffic.toRegion.map((flows) => sum(flows) * scale);
  const spare = height - sizes.reduce((all, size) => all + size, 0);
  let y = 0;
  const sources = sizes.map((size, i) => {
    y += spare / (groups + 1);
    const source = port(columns.clients, y + size / 2, size / scale);
    y += size;
    return { source, name: clients[i]?.name ?? "", sum: clients[i]?.sum ?? "" };
  });
  const regionCount = stack.regions.length;
  const zoneCount = Math.max(...stack.regions.map(({ zones }) => zones.length));
  const room = height / regionCount;
  const rack = Math.min(24, (room - LABEL) / zoneCount - ZONE_GAP);
  const block = zoneCount * (rack + ZONE_GAP);
  const into = stack.regions.map((_, region) =>
    traffic.toRegion.reduce((all, row) => all + (row[region]?.sent ?? 0), 0),
  );
  const gate = accelerated
    ? port(columns.accelerator, height / 2, traffic.total.sent)
    : null;
  // Behind an accelerator, each load balancer sits level with its share of the
  // traffic, so ribbons run straight to it. A small gap keeps them apart.
  let level = gate ? gate.top - (DOOR_GAP * (regionCount - 1)) / 2 : 0;
  const doors = into.map((amount, region) => {
    if (!gate)
      return port(columns.balancers, room * (region + 0.5) + 8, amount);
    const tall = amount * scale;
    const door = port(columns.balancers, level + tall / 2, amount);
    level += tall + DOOR_GAP;
    return door;
  });
  const racks = rackTops(
    doors.map((door) => door.top + door.height / 2),
    into,
    block,
    height,
  );
  const racksAt = (region: number) => racks[region] ?? 0;

  const lanes: { path: number[]; failing: boolean }[] = [];
  const ribbon = (
    from: Port,
    to: { x: number; top: number; height: number },
    flow: Flow,
    hue: string,
  ) => {
    if (flow.sent * scale < 0.3) return;
    const part = (amount: number, colour: string, failing: boolean) => {
      if (amount <= 0) return;
      const left = amount * scale;
      const right = (to.height * amount) / flow.sent;
      const x1 = from.x + BAR;
      const x2 = to.x;
      const middle = (x1 + x2) / 2;
      const y1 = from.top + from.used;
      const y2 = to.top;
      pen.fillStyle = colour;
      pen.beginPath();
      pen.moveTo(x1, y1);
      pen.bezierCurveTo(middle, y1, middle, y2, x2, y2);
      pen.lineTo(x2, y2 + right);
      pen.bezierCurveTo(middle, y2 + right, middle, y1 + left, x1, y1 + left);
      pen.fill();
      const count = Math.max(1, Math.round(left / 8));
      for (let i = 0; i < count; i++) {
        const share = (i + 0.5) / count;
        lanes.push({
          path: [x1, y1 + left * share, middle, x2, y2 + right * share],
          failing,
        });
      }
      from.used += left;
      to.top += right;
    };
    part(flow.sent - flow.failed, hue, false);
    part(flow.failed, palette.fail, true);
  };
  const enter = (to: Port, sent: number) => {
    const target = { x: to.x, top: to.top + to.used, height: sent * scale };
    to.used += target.height;
    return target;
  };

  // Clients to the accelerator, or straight to a region.
  traffic.toRegion.forEach((flows, group) => {
    const source = sources[group]?.source;
    if (!source) return;
    flows.forEach((flow, region) => {
      const to = gate ?? doors[region];
      if (to) ribbon(source, enter(to, flow.sent), flow, hues[region] ?? "");
    });
  });
  if (gate) {
    gate.used = 0;
    doors.forEach((door, region) => {
      const flow = traffic.toRegion.reduce(
        (all, row) => ({
          sent: all.sent + (row[region]?.sent ?? 0),
          failed: all.failed + (row[region]?.failed ?? 0),
        }),
        { sent: 0, failed: 0 },
      );
      ribbon(gate, enter(door, flow.sent), flow, hues[region] ?? "");
    });
  }

  // Each region's load balancer to its zones, and how full those are.
  const end = width - (narrow ? 14 : 20);
  const spots: Spot[] = [];
  traffic.toZone.forEach((zones, region) => {
    const door = doors[region];
    const place = stack.regions[region];
    if (!door || !place) return;
    door.used = 0;
    const hue = hues[region] ?? "";
    const left = columns.zones;
    spots.push({
      left,
      top: racksAt(region) - LABEL - ZONE_GAP / 2,
      width: end - left,
      height: LABEL,
    });
    zones.forEach((flow, i) => {
      const top = racksAt(region) + i * (rack + ZONE_GAP);
      spots.push({
        left,
        top: top - ZONE_GAP / 2,
        width: end - left,
        height: rack + ZONE_GAP,
      });
      const thickness = Math.min(rack, flow.sent * scale);
      const to = {
        x: columns.zones,
        top: top + (rack - thickness) / 2,
        height: thickness,
      };
      ribbon(door, to, flow, hue);
      const room = (place.zones[i]?.targets ?? 0) * capacity;
      const load = room > 0 ? Math.min(1, flow.sent / room) : 0;
      const full = (end - columns.zones) * load;
      const bad = flow.sent > 0 ? flow.failed / flow.sent : 0;
      pen.fillStyle = palette.empty;
      pen.fillRect(columns.zones, top, end - columns.zones, rack);
      pen.fillStyle = hue;
      pen.fillRect(columns.zones, top, full * (1 - bad), rack);
      pen.fillStyle = palette.fail;
      pen.fillRect(columns.zones + full * (1 - bad), top, full * bad, rack);
      pen.fillStyle = palette.quiet;
      pen.font = `13px ${FONT}`;
      pen.fillText("abc"[i] ?? "", end + 5, top + rack / 2 + 4);
    });
    pen.fillStyle = palette.ink;
    pen.font = `600 13px ${FONT}`;
    pen.fillText(place.name, columns.zones, racksAt(region) - 6);
  });

  pen.lineWidth = 2;
  pen.lineCap = "round";
  pen.setLineDash([1.5, 17]);
  lanes.forEach(({ path, failing }, i) => {
    const [x1 = 0, y1 = 0, middle = 0, x2 = 0, y2 = 0] = path;
    pen.strokeStyle = failing ? palette.ground : palette.ink;
    pen.lineDashOffset = -(travel + i * 7.3);
    pen.beginPath();
    pen.moveTo(x1, y1);
    pen.bezierCurveTo(middle, y1, middle, y2, x2, y2);
    pen.stroke();
  });
  pen.setLineDash([]);

  const bar = ({ x, top, height: tall }: Port) => {
    pen.fillStyle = palette.ink;
    pen.fillRect(x, top, BAR, Math.max(4, tall));
  };
  const tag = (text: string, x: number, base: number, weight = "600") => {
    pen.font = `${weight} 13px ${FONT}`;
    const wide = pen.measureText(text).width;
    pen.fillStyle = palette.ground;
    pen.globalAlpha = 0.86;
    pen.fillRect(x - 4, base - 13, wide + 8, 18);
    pen.globalAlpha = 1;
    pen.fillStyle = palette.ink;
    pen.fillText(text, x, base);
  };
  // A sum needs a second line. Either every ribbon has room for one or none.
  const roomy = sources.every(
    ({ source }) => source.height + spare / (groups + 1) >= 40,
  );
  for (const { source, name, sum } of sources) {
    bar(source);
    const rate = Math.round(source.height / scale).toLocaleString("en");
    const text = narrow ? name : `${name} ${rate}/s`;
    const x = source.x + 13;
    const middle = source.top + source.height / 2 + 4;
    if (narrow || sum === "" || !roomy) {
      tag(text, x, middle);
    } else {
      tag(text, x, middle - 9);
      tag(sum, x, middle + 9, "400");
    }
  }
  if (gate) {
    bar(gate);
    if (!narrow) tag("Global Accelerator", gate.x + 13, gate.top + 16);
  }
  doors.forEach((door, region) => {
    if ((into[region] ?? 0) === 0) return;
    bar(door);
    // With little traffic the name would cover the next region's.
    if (door.height >= 22) {
      tag(stack.loadBalancer.type, door.x + 13, door.top + 16);
    }
  });
  return spots;
}

/** The least height in which every region and zone can be clicked. */
export const heightFor = ({ regions }: Stack): number =>
  regions.length *
  (LABEL + TARGET * Math.max(...regions.map(({ zones }) => zones.length)));

/**
 * Where each region's zones start. They centre on their load balancer, so that
 * traffic fans out evenly. Where two regions would overlap, the one with less
 * traffic makes way.
 */
export function rackTops(
  centres: readonly number[],
  amounts: readonly number[],
  block: number,
  height: number,
): number[] {
  const pitch = block + LABEL;
  const tops = centres.map((centre) => centre - block / 2);
  const at = (region: number) => tops[region] ?? 0;
  const busiest = amounts.indexOf(Math.max(...amounts));
  const last = tops.length - 1;
  const up = (from: number) => {
    for (let i = from - 1; i >= 0; i--) {
      tops[i] = Math.min(at(i), at(i + 1) - pitch);
    }
  };
  const down = (from: number) => {
    for (let i = from + 1; i <= last; i++) {
      tops[i] = Math.max(at(i), at(i - 1) + pitch);
    }
  };
  up(busiest);
  down(busiest);
  // Then everything back inside the picture.
  tops[last] = Math.min(at(last), height - block);
  up(last);
  tops[0] = Math.max(at(0), LABEL);
  down(0);
  return tops;
}

export function drawFlow(
  canvas: HTMLCanvasElement,
  palette: Palette,
  scene: Scene,
  travel: number,
): Spot[] {
  const start = startDrawing(canvas);
  return start ? renderFlow(start.pen, start, palette, scene, travel) : [];
}
