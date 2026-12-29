import type { Stack } from "@loadbeam/engine/engine/types.ts";
import { ZONE_LETTERS } from "@loadbeam/engine/scenarios/places.ts";
import { type Palette, startDrawing } from "@loadbeam/ui/canvas.ts";
import type { Client, Flow, Traffic } from "./traffic.ts";

const FONT = "Barlow, system-ui, sans-serif";
const BAR = 6;
const ZONE_GAP = 6;
const DOOR_GAP = 8;
/** Type size for target counts beside a squeezed zone. */
const SMALL = 11;

/** The least pitch, zone and gap together, for one line of small type. */
const ONE_LINE = 12;

/** Room for a region's name above its zones. Enough to click on. */
const LABEL = 24;
/** The smallest height a pointer can hit with ease, from WCAG 2.2. */
const TARGET = 24;
/** Targets need not be taller than this, however few there are. */
const TALLEST = 46;
/** On a phone, an expanded diagram grows to at most this, and the page scrolls. */
const MOST_HEIGHT = 640;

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
  /** Why a target is not serving, or null. In the shape of `toTarget`. */
  notes: readonly (readonly (readonly (Note | null)[])[])[];
  clients: readonly Client[];
  /** Requests a second one target can serve. */
  capacity: number;
  /** The most traffic at any moment, so that both stacks share one scale. */
  peak: number;
  /** Requests a second that one dot stands for. */
  perDot: number;
}

export interface Note {
  text: string;
  /** On its way back or out of the way on purpose, so not a loss. */
  coming: boolean;
}

/** Where something that can be clicked is drawn. */
export interface Spot {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Layout {
  /** Each region's name, followed by its zones. */
  places: Spot[];
  /** Every target, or none when they are too thin to click. */
  targets: Spot[];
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
 * failure. Only components in the path are drawn, so Route 53 is not.
 */
export function renderFlow(
  pen: Pen,
  { width, height }: { width: number; height: number },
  palette: Palette,
  { traffic, stack, notes, clients, capacity, peak, perDot }: Scene,
  travel: number,
): Layout {
  const hues = [palette.blue, palette.gold, palette.teal, palette.violet];
  const narrow = width < 480;
  const accelerated = stack.global?.type === "GlobalAccelerator";
  const columns = {
    clients: 8,
    accelerator: width * 0.33,
    balancers: width * (accelerated ? 0.53 : 0.45),
    targets: width * (narrow ? 0.7 : 0.74),
  };
  const groups = traffic.toRegion.length;
  // Gaps take at most half the height, so many groups in a short pane still
  // leave the ribbons room.
  const gap = Math.min(10, (height - 20) / 2 / (groups + 1));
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
  const room = height / regionCount;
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
  // Dots are spread evenly, and the first column holds exactly the right number.
  // The same number then arrives at each target, so a busier one looks busier.
  const reach = (gate?.x ?? columns.balancers) - columns.clients - BAR;
  const apart = Math.max(4.5, Math.sqrt(reach * perDot * scale));
  const lanes: {
    path: number[];
    failing: boolean;
    step: number;
    size: number;
  }[] = [];
  const ribbon = (
    from: Port,
    to: { x: number; top: number; height: number },
    flow: Flow,
    hue: string,
    /** One line of dots if it can, for a ribbon to a target. */
    single = false,
  ) => {
    const all = flow.sent * scale;
    if (all < 0.1) return;
    const x1 = from.x + BAR;
    const x2 = to.x;
    const middle = (x1 + x2) / 2;
    const bottom = from.top + from.used;
    // Thin ribbons keep a gap between them, or they would look like one.
    const thick = single && all < 14 ? all * 0.84 : all;
    const good = 1 - Math.min(1, flow.failed / flow.sent);
    const part = (start: number, end: number, colour: string) => {
      if (end <= start) return;
      const [y1, y2] = [bottom + thick * start, bottom + thick * end];
      const [y3, y4] = [to.top + to.height * start, to.top + to.height * end];
      pen.fillStyle = colour;
      pen.beginPath();
      pen.moveTo(x1, y1);
      pen.bezierCurveTo(middle, y1, middle, y3, x2, y3);
      pen.lineTo(x2, y4);
      pen.bezierCurveTo(middle, y4, middle, y2, x1, y2);
      pen.fill();
    };
    part(0, good, hue);
    part(good, 1, palette.fail);
    // More lines only where one could not hold all the dots.
    const most = Math.max(1, Math.floor(Math.min(thick, to.height) / 4));
    const needed = Math.ceil((6 * flow.sent) / (reach * perDot));
    const count = single
      ? Math.min(most, Math.max(1, needed))
      : Math.max(1, Math.round(all / apart));
    const step = (reach * perDot * count) / flow.sent;
    const thin = Math.min(thick, to.height) / count;
    for (let i = 0; i < count; i++) {
      const share = (i + 0.5) / count;
      const y1 = bottom + thick * share;
      lanes.push({
        path: [x1, y1, middle, x2, to.top + to.height * share],
        failing: share > good,
        step: Math.max(3.2, step),
        size: Math.max(0.8, Math.min(2, thin * 0.5, step * 0.42)),
      });
    }
    from.used += all;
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

  // Each region's load balancer to its targets, and how full those are.
  const strip = narrow ? 44 : 52;
  const end = width - strip - 4;
  const places: Spot[] = [];
  const spots: Spot[] = [];
  const words: {
    text: string;
    x: number;
    y: number;
    colour: string;
    small?: boolean;
  }[] = [];
  const roomy = traffic.toTarget.every((zones) => {
    const tall = zoneHeight(room, zones.length);
    return zones.every((flows) => tall / Math.max(1, flows.length) >= TARGET);
  });
  /** Targets auto scaling launched are numbered after these, and not clicked. */
  const started = stack.regions.reduce(
    (sum, { zones }) => zones.reduce((all, zone) => all + zone.targets, sum),
    0,
  );
  traffic.toTarget.forEach((zones, region) => {
    const door = doors[region];
    const place = stack.regions[region];
    if (!door || !place) return;
    door.used = 0;
    const hue = hues[region] ?? "";
    const left = columns.targets;
    const most = Math.max(...zones.map((flows) => flows.length));
    const tall = Math.min(zoneHeight(room, zones.length), most * TALLEST);
    const block = LABEL + zones.length * (tall + ZONE_GAP) - ZONE_GAP;
    const start = room * region + (room - block) / 2;
    const busiest = Math.max(...zones.flat().map(({ sent }) => sent));
    places.push({ left, top: start, width: end - left, height: LABEL });
    let upAll = 0;
    let allTargets = 0;
    let tooThin = false;
    zones.forEach((flows, zone) => {
      const top = start + LABEL + zone * (tall + ZONE_GAP);
      const pitch = tall / Math.max(1, flows.length);
      const space = pitch >= TARGET ? 3 : pitch >= 9 ? 2 : pitch >= 2.6 ? 1 : 0;
      // Where targets are too thin to click, the whole zone is one button.
      const from = roomy ? end + 4 : left;
      places.push({ left: from, top, width: width - from, height: tall });
      flows.forEach((flow, i) => {
        const y = top + i * pitch;
        const row = pitch - space;
        const note = notes[region]?.[zone]?.[i] ?? null;
        const id = traffic.ids[region]?.[zone]?.[i] ?? 0;
        if (id < started) {
          spots.push({ left, top: y, width: end - left, height: pitch });
        }
        // A target that gets less than the others has a narrower ribbon.
        const height = busiest > 0 ? (row * flow.sent) / busiest : 0;
        const to = { x: left, top: y + (row - height) / 2, height };
        ribbon(door, to, flow, hue, true);
        const load = Math.min(1, flow.sent / capacity);
        // The rate is written beside the bar, so that no colour is behind it.
        const long = end - left - (roomy && !narrow && !note ? 48 : 0);
        // One that is down has no load, whatever is still sent to it.
        const full = note ? 0 : long * load;
        const bad = flow.sent > 0 ? flow.failed / flow.sent : 0;
        pen.fillStyle = palette.empty;
        pen.fillRect(left, y, long, row);
        if (note) {
          pen.globalAlpha = 0.35;
          pen.fillStyle = note.coming ? hue : palette.fail;
          pen.fillRect(left, y, end - left, row);
          pen.globalAlpha = 1;
        }
        pen.fillStyle = hue;
        pen.fillRect(left, y, full * (1 - bad), row);
        pen.fillStyle = palette.fail;
        pen.fillRect(left + full * (1 - bad), y, full * bad, row);
        if (!roomy) return;
        const base = y + row / 2 + 4.5;
        const onRed = full * (1 - bad) < 12 && full > 12;
        const name = `${ZONE_LETTERS[zone]}${i + 1}`;
        words.push({
          // A phone has room for one of the two.
          text: narrow && note ? note.text : name,
          x: left + 8,
          y: base,
          colour: onRed ? palette.ground : palette.ink,
        });
        if (narrow) return;
        const text = note?.text ?? `${Math.round(flow.sent)}/s`;
        pen.font = `13px ${FONT}`;
        const x = end - 8 - pen.measureText(text).width;
        words.push({ text, x, y: base, colour: palette.ink });
      });
      const letter = ZONE_LETTERS[zone] ?? "";
      const up = flows.filter((_, i) => !notes[region]?.[zone]?.[i]).length;
      const real = (count: number) =>
        Math.round(count * (stack.represents ?? 1)).toLocaleString("en");
      const size = `${real(up)}/${real(flows.length)}`;
      upAll += up;
      allTargets += flows.length;
      const lines = zoneLabel(tall, letter, size, strip - 4, (text, small) => {
        pen.font = `${small ? SMALL : 13}px ${FONT}`;
        return pen.measureText(text).width;
      });
      if (lines === null) tooThin = true;
      for (const line of lines ?? []) {
        words.push({
          text: line.text,
          x: width - strip / 2 + line.x,
          y: top + line.y,
          colour: line.tone === "ink" ? palette.ink : palette.quiet,
          small: line.small,
        });
      }
    });
    // Zones too thin for any line still show what is up, for the whole region.
    if (tooThin) {
      const total = (count: number) =>
        Math.round(count * (stack.represents ?? 1)).toLocaleString("en");
      pen.font = `${SMALL}px ${FONT}`;
      const text = `${total(upAll)}/${total(allTargets)}`;
      words.push({
        text,
        x: width - strip / 2 - pen.measureText(text).width / 2,
        y: start + LABEL - 7,
        colour: palette.quiet,
        small: true,
      });
    }
    pen.fillStyle = palette.ink;
    pen.font = `600 13px ${FONT}`;
    pen.fillText(place.name, left + 8, start + LABEL - 7);
  });

  pen.lineCap = "round";
  lanes.forEach(({ path, failing, step, size }, i) => {
    const [x1 = 0, y1 = 0, middle = 0, x2 = 0, y2 = 0] = path;
    const dash = Math.min(1.5, step * 0.18);
    pen.setLineDash([dash, step - dash]);
    pen.lineWidth = size;
    pen.strokeStyle = failing ? palette.ground : palette.ink;
    pen.lineDashOffset = -(travel + i * step * 0.39);
    pen.beginPath();
    pen.moveTo(x1, y1);
    pen.bezierCurveTo(middle, y1, middle, y2, x2, y2);
    pen.stroke();
  });
  pen.setLineDash([]);
  for (const { text, x, y, colour, small } of words) {
    pen.font = `${small ? SMALL : 13}px ${FONT}`;
    pen.fillStyle = colour;
    pen.fillText(text, x, y);
  }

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
  const tallEnough = sources.every(
    ({ source }) => source.height + spare / (groups + 1) >= 40,
  );
  // Labels go top to bottom; one that would cover the last is left out.
  let free = Number.NEGATIVE_INFINITY;
  for (const { source, name, sum } of sources) {
    bar(source);
    const rate = Math.round(source.height / scale).toLocaleString("en");
    const text = narrow ? name : `${name} ${rate}/s`;
    const x = source.x + 13;
    const middle = source.top + source.height / 2 + 4;
    if (narrow || sum === "" || !tallEnough) {
      if (middle - 13 < free) continue;
      free = middle + 6;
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
  return { places, targets: roomy ? spots : [] };
}

const zoneHeight = (room: number, zones: number) =>
  (room - LABEL - 4 - ZONE_GAP * (zones - 1)) / zones;

/**
 * The least height in which every region and zone can be clicked. An expanded
 * stack also gets room to click its targets, unless that takes long scrolling.
 */
export const heightFor = (
  { regions, autoScaling }: Stack,
  large: boolean,
): number => {
  const zones = Math.max(...regions.map((region) => region.zones.length));
  const most = Math.max(
    ...regions.flatMap((region) => region.zones.map(({ targets }) => targets)),
    // Room for what auto scaling may launch, so the diagram need not grow.
    autoScaling?.maxPerZone ?? 0,
  );
  const tall = (zone: number) =>
    regions.length * (LABEL + 4 + zones * zone + (zones - 1) * ZONE_GAP);
  const roomy = tall(Math.max(1, most) * TARGET);
  return large && roomy <= MOST_HEIGHT ? roomy : tall(TARGET);
};

export function drawFlow(
  canvas: HTMLCanvasElement,
  palette: Palette,
  scene: Scene,
  travel: number,
): Layout | null {
  const start = startDrawing(canvas);
  return start ? renderFlow(start.pen, start, palette, scene, travel) : null;
}

export interface ZoneLine {
  text: string;
  /** From the middle of the strip beside the zones. */
  x: number;
  /** The baseline, from the top of the zone. */
  y: number;
  tone: "ink" | "quiet";
  small: boolean;
}

/**
 * The letter and target count beside a zone, in the room its height leaves.
 * Squeezed to fit its pane, a zone keeps its count in smaller type: under its
 * letter where there is height, beside it where not. Null when the zone is too
 * thin for any line, and its region shows a total instead.
 */
export function zoneLabel(
  tall: number,
  letter: string,
  size: string,
  room: number,
  measure: (text: string, small: boolean) => number,
): ZoneLine[] | null {
  const line = (
    text: string,
    y: number,
    tone: ZoneLine["tone"],
    small: boolean,
  ): ZoneLine => ({ text, x: -measure(text, small) / 2, y, tone, small });
  if (tall >= 40) {
    const centre = tall / 2 - 3;
    return [
      line(letter, centre, "ink", false),
      line(size, centre + 16, "quiet", false),
    ];
  }
  if (tall >= 26) {
    const centre = tall / 2 - 1;
    return [
      line(letter, centre, "ink", false),
      line(size, centre + 12, "quiet", true),
    ];
  }
  if (tall + ZONE_GAP < ONE_LINE) return null;
  // One line may run into the gap between zones, which is blank.
  const y = tall / 2 + 4;
  const both = line(`${letter} ${size}`, y, "quiet", true);
  if (measure(both.text, true) > room) return [line(size, y, "quiet", true)];
  // The letter goes over the start of the line in the brighter ink.
  return [both, { ...both, text: letter, tone: "ink" }];
}
