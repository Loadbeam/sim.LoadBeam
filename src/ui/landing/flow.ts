import { type HeroState, heroState } from "./story.ts";

type Palette = Record<
  "blue" | "gold" | "fail" | "ink" | "ground" | "empty",
  string
>;

type Band = { x: number; y: number; h: number };

const CLIENTS = [
  { name: "US East", share: 0.5, home: 0 },
  { name: "US West", share: 0.25, home: 1 },
  { name: "Western Europe", share: 0.25, home: 0 },
];

/** Reads theme colours through the canvas, which resolves light-dark(). */
export function readPalette(canvas: HTMLCanvasElement): Palette {
  const before = canvas.style.color;
  const read = (name: string) => {
    canvas.style.color = `var(--${name})`;
    return getComputedStyle(canvas).color;
  };
  const palette = {
    blue: read("blue"),
    gold: read("gold"),
    fail: read("fail"),
    ink: read("ink"),
    ground: read("ground"),
    empty: read("empty"),
  };
  canvas.style.color = before;
  return palette;
}

/**
 * One app, live in two regions. Global Accelerator sends each client to the
 * nearest healthy region, and a ribbon's colour is the region that serves it.
 */
export function drawFlow(
  canvas: HTMLCanvasElement,
  palette: Palette,
  time: number,
  travel: number,
): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const pen = canvas.getContext("2d");
  if (!pen || !width || !height) return;
  if (canvas.width !== Math.round(width * ratio)) {
    canvas.width = Math.round(width * ratio);
  }
  if (canvas.height !== Math.round(height * ratio)) {
    canvas.height = Math.round(height * ratio);
  }
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.clearRect(0, 0, width, height);

  const small = width < 700;
  const state: HeroState = heroState(time);
  const scale = height * (small ? 0.62 : 0.7);
  // Traffic enters from the edge of the screen. The rest lines up with the page's
  // column, which is --gutter and --column in base.css.
  const edge = small ? 0 : Math.max(width * 0.05, (width - 1344) / 2);
  const end = width - edge;
  const across = (share: number) => edge + (end - edge) * share;
  const gate = { x: across(0.34), y: height * 0.5 };
  const east = { x: across(0.6), y: height * 0.3 };
  const west = { x: across(0.6), y: height * 0.76 };
  const doors = [east, west] as const;
  const racks = across(small ? 0.78 : 0.82);

  // Share of all traffic reaching each region from each group of customers.
  const loads = CLIENTS.flatMap((client) => {
    const stays = client.home === 1 ? 0 : client.share * (1 - state.moved);
    return [
      { client, region: 0, share: stays },
      { client, region: 1, share: client.share - stays },
    ];
  }).filter((load) => load.share > 0.0005);

  const regionShare = (region: number) =>
    loads
      .filter((load) => load.region === region)
      .reduce((total, load) => total + load.share, 0);

  for (const [region, door] of doors.entries()) {
    const half = (regionShare(region) * scale) / 2;
    door.y = Math.min(height - half - 6, Math.max(half + 6, door.y));
  }

  const dots: Array<{ path: Path2D; color: string }> = [];
  // Failure spreads from the dead region back towards the customers.
  const front = east.x - state.broken * (east.x + 60);

  function ribbon(from: Band, to: Band, color: string, dead: boolean): void {
    if (!pen) return;
    const middle = (from.x + to.x) / 2;
    const shape = new Path2D();
    shape.moveTo(from.x, from.y);
    shape.bezierCurveTo(middle, from.y, middle, to.y, to.x, to.y);
    shape.lineTo(to.x, to.y + to.h);
    shape.bezierCurveTo(
      middle,
      to.y + to.h,
      middle,
      from.y + from.h,
      from.x,
      from.y + from.h,
    );
    pen.fillStyle = color;
    pen.fill(shape);
    if (dead && state.broken > 0) {
      pen.save();
      pen.beginPath();
      pen.rect(front, 0, width, height);
      pen.clip();
      pen.fillStyle = palette.fail;
      pen.fill(shape);
      pen.restore();
    }
    const lanes = Math.max(1, Math.round(from.h / (small ? 10 : 13)));
    for (let lane = 0; lane < lanes; lane += 1) {
      const at = (lane + 0.5) / lanes;
      const path = new Path2D();
      path.moveTo(from.x, from.y + from.h * at);
      path.bezierCurveTo(
        middle,
        from.y + from.h * at,
        middle,
        to.y + to.h * at,
        to.x,
        to.y + to.h * at,
      );
      dots.push({
        path,
        color: dead && state.broken > 0.6 ? palette.ground : palette.ink,
      });
    }
  }

  const colors = [palette.blue, palette.gold] as const;
  const gap = height * (small ? 0.05 : 0.06);
  let clientY =
    (height - scale - gap * (CLIENTS.length - 1)) / 2 + height * 0.02;
  const gateTop = gate.y - scale / 2;
  let gateY = gateTop;
  const clientTop = clientY;
  const labels: Array<{ name: string; y: number }> = [];

  for (const client of CLIENTS) {
    const size = client.share * scale;
    const percent = `${client.share * 100}%`;
    labels.push({
      name: small ? client.name : `${client.name} clients, ${percent}`,
      y: clientY + size / 2,
    });
    for (const load of loads.filter((item) => item.client === client)) {
      const h = load.share * scale;
      ribbon(
        { x: -20, y: clientY, h },
        { x: gate.x, y: gateY, h },
        colors[load.region === 0 ? 0 : 1],
        load.region === 0,
      );
      clientY += h;
      gateY += h;
    }
    clientY += gap;
  }

  let leave = gateTop;
  for (const region of [0, 1] as const) {
    const h = regionShare(region) * scale;
    if (h < 0.5) continue;
    const door = doors[region];
    ribbon(
      { x: gate.x + 8, y: leave, h },
      { x: door.x, y: door.y - h / 2, h },
      colors[region],
      region === 0,
    );
    leave += h;
  }

  const rackHeight = small ? 10 : Math.max(12, height * 0.04);
  for (const region of [0, 1] as const) {
    const door = doors[region];
    const home = height * (region === 0 ? 0.3 : 0.76);
    const share = regionShare(region);
    const dead = region === 0 && state.broken > 0.05;
    const step = rackHeight + (small ? 4 : 6);
    const top = home - step * 2 + 8;
    pen.fillStyle = palette.ink;
    pen.font = `600 ${small ? 13 : 16}px Barlow, system-ui, sans-serif`;
    const name = region === 0 ? "us-east-1" : "us-west-2";
    const role = dead ? "down" : `${Math.round(share * 100)}%`;
    pen.fillText(
      small ? name : `${name}, ${role}`,
      racks,
      top - (small ? 6 : 10),
    );
    for (let rack = 0; rack < 4; rack += 1) {
      const y = top + rack * step;
      const h = (share * scale) / 4;
      if (!dead && share > 0.0005) {
        const inset = Math.min(h, rackHeight);
        ribbon(
          { x: door.x + 8, y: door.y - (share * scale) / 2 + rack * h, h },
          { x: racks, y: y + (rackHeight - inset) / 2, h: inset },
          colors[region],
          false,
        );
      }
      pen.fillStyle = palette.empty;
      pen.fillRect(racks, y, end - racks, rackHeight);
      pen.fillStyle = dead ? palette.fail : colors[region];
      const full = (end - racks) * share * 0.88;
      pen.fillRect(racks, y, dead ? 6 : full, rackHeight);
    }
  }

  pen.lineWidth = small ? 2 : 2.5;
  pen.lineCap = "round";
  pen.setLineDash([1.5, small ? 18 : 24]);
  for (const [index, dot] of dots.entries()) {
    pen.strokeStyle = dot.color;
    pen.lineDashOffset = -(travel + index * 8.3);
    pen.stroke(dot.path);
  }
  pen.setLineDash([]);

  pen.fillStyle = palette.ink;
  pen.fillRect(gate.x, gateTop, 8, scale);
  for (const region of [0, 1] as const) {
    const door = doors[region];
    const h = regionShare(region) * scale;
    // A drained region has no traffic left to show.
    if (h < 1) continue;
    pen.fillRect(door.x, door.y - h / 2, 8, h);
  }

  pen.font = `600 ${small ? 13 : 16}px Barlow, system-ui, sans-serif`;
  pen.textAlign = "right";
  pen.fillText(
    "Global Accelerator",
    gate.x + 8,
    Math.min(clientTop, gateTop) - 9,
  );
  pen.textAlign = "left";
  for (const region of [0, 1] as const) {
    const door = doors[region];
    const half = (regionShare(region) * scale) / 2;
    if (half < 0.5) continue;
    const below = door.y + half + 20;
    pen.fillText("ALB", door.x, below < height ? below : door.y - half - 9);
  }
  for (const label of labels) {
    const x = small ? 12 : edge + 6;
    const size = pen.measureText(label.name).width;
    pen.fillStyle = palette.ground;
    pen.fillRect(x - 6, label.y - 12, size + 12, 23);
    pen.fillStyle = palette.ink;
    pen.fillText(label.name, x, label.y + 5);
  }
}
