import type { Palette } from "@loadbeam/ui/canvas.ts";

// An illustration of one outage moving down the stack, drawn like the
// cockpit's traffic flow. The numbers are picked to tell the story, not
// simulated.

/** Width and height the drawing is laid out in, before scaling. */
const WIDE = 1000;
export const TALL = 470;
/** Seconds the story takes before it starts again. */
export const LOOP = 15;

const X = {
  clients: 8,
  entry: 290,
  alb: 500,
  rows: 580,
  rowsEnd: 750,
  db: 830,
};
const HEADS: [string, number][] = [
  ["Clients", X.clients],
  ["Entry", X.entry],
  ["Network", 476],
  ["Compute", X.rows],
  ["Storage", X.db],
];
const GROUPS = [
  { name: "US East", rate: 650, sum: "500 × 1.3 peak", home: 0 },
  { name: "US West", rate: 325, sum: "250 × 1.3 peak", home: 1 },
  { name: "Western Europe", rate: 325, sum: "250 × 1.3 peak", home: 0 },
];
const TOTAL = 1300;
const SCALE = 250 / TOTAL;
/** Requests a second one target serves. */
const CAPACITY = 130;
/** Each target opens this many database connections. */
const POOL = 10;
const MAX_CONNECTIONS = 100;
const TARGETS = 8;
/** When auto scaling's targets join, in seconds into the story. */
const LAUNCHES = [7.4, 8.2, 9, 9.8];
const REGIONS = [
  { name: "us-east-1", mid: 130 },
  { name: "us-west-2", mid: 345 },
];

const ease = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v));

/** Which layer the story is about at a moment: 0 before anything fails. */
export function layerAt(time: number): 0 | 1 | 2 | 3 {
  const s = time % LOOP;
  if (s < 2 || s > 13.8) return 0;
  return s < 5 ? 1 : s < 9.8 ? 2 : 3;
}

interface Port {
  x: number;
  top: number;
  used: number;
}

export function drawCascade(
  pen: CanvasRenderingContext2D,
  width: number,
  palette: Palette,
  time: number,
  travel: number,
): void {
  const zoom = width / WIDE;
  pen.save();
  pen.scale(zoom, zoom);
  // Labels stay readable on a phone, where the drawing is small.
  const size = Math.max(13, 11.5 / zoom);
  // On a phone, the words that explain the database and the notes would not fit.
  const roomy = zoom >= 0.6;
  const font = (weight: number) => `${weight} ${size}px Barlow, sans-serif`;
  const hue = [palette.blue, palette.gold];

  const s = time % LOOP;
  const back = 1 - ease((s - 13.8) / 1);
  const down = ease((s - 2) / 0.7) * back;
  const shift = ease((s - 3.2) / 1.8) * back;
  const launched = LAUNCHES.map((at) => ease((s - at) / 0.6) * back);
  const westTargets = TARGETS + launched.reduce((a, b) => a + b, 0);
  const lost = down > 0.5;

  const flows = GROUPS.map(({ rate, home }) =>
    home === 0 ? [rate * (1 - shift), rate * shift] : [0, rate],
  );
  const into = [0, 1].map((r) =>
    flows.reduce((sum, flow) => sum + (flow[r] ?? 0), 0),
  ) as [number, number];
  const computeFail = Math.max(0, 1 - CAPACITY / (into[1] / westTargets));
  const connections = POOL * westTargets;
  const databaseFail =
    Math.max(0, 1 - MAX_CONNECTIONS / connections) * (1 - computeFail);
  const westFail = computeFail + databaseFail;

  const words: (() => void)[] = [];
  const tag = (
    x: number,
    y: number,
    text: string,
    bold = true,
    ink = palette.ink,
  ) =>
    words.push(() => {
      pen.font = font(bold ? 600 : 400);
      const wide = pen.measureText(text).width;
      pen.globalAlpha = 0.88;
      pen.fillStyle = palette.ground;
      pen.fillRect(x - 4, y - size, wide + 8, size + 5);
      pen.globalAlpha = 1;
      pen.fillStyle = ink;
      pen.fillText(text, x, y);
    });
  const lanes: {
    path: number[];
    failing: boolean;
    width: number;
    i: number;
  }[] = [];

  /** A ribbon of `amount` requests a second, red for its failing share. */
  const ribbon = (
    from: Port,
    to: Port,
    amount: number,
    colour: string,
    fail: number,
    tall?: number,
    single = false,
  ) => {
    const h = amount * SCALE;
    if (h < 0.4) return;
    const h2 = tall ?? h;
    const x1 = from.x + 6;
    const x2 = to.x;
    const m = (x1 + x2) / 2;
    const y1 = from.top + from.used;
    const y2 = to.top + to.used;
    const good = 1 - Math.min(1, fail);
    const part = (a: number, b: number, fill: string) => {
      if (b - a < 0.002) return;
      const [a1, b1, a2, b2] = [
        y1 + h * a,
        y1 + h * b,
        y2 + h2 * a,
        y2 + h2 * b,
      ];
      pen.fillStyle = fill;
      pen.beginPath();
      pen.moveTo(x1, a1);
      pen.bezierCurveTo(m, a1, m, a2, x2, a2);
      pen.lineTo(x2, b2);
      pen.bezierCurveTo(m, b2, m, b1, x1, b1);
      pen.fill();
    };
    part(0, good, colour);
    part(good, 1, palette.fail);
    const count = single ? 1 : Math.max(1, Math.round(h / 11));
    for (let i = 0; i < count; i++) {
      const share = (i + 0.5) / count;
      lanes.push({
        path: [x1, y1 + h * share, m, x2, y2 + h2 * share],
        failing: share > good,
        width: Math.min(1.8, Math.max(0.9, (h / count) * 0.35)),
        i: lanes.length,
      });
    }
    from.used += h;
    to.used += h2;
  };

  pen.font = font(700);
  pen.fillStyle = palette.quiet;
  for (const [text, x] of HEADS) pen.fillText(text, x, size);

  // Clients, then Global Accelerator, then each region's load balancer.
  let y = 40;
  const sources = GROUPS.map(({ rate }) => {
    const port = { x: X.clients, top: y, used: 0 };
    y += rate * SCALE + 26;
    return port;
  });
  const entry = { x: X.entry, top: 225 - (TOTAL * SCALE) / 2, used: 0 };
  const failOf = (region: number) => (region === 0 ? down : westFail);
  GROUPS.forEach((_, i) => {
    flows[i]?.forEach((amount, r) => {
      ribbon(sources[i] as Port, entry, amount, hue[r] as string, failOf(r));
    });
  });
  entry.used = 0;
  const balancers = into.map((amount, r): Port => {
    const h = amount * SCALE;
    const mid = (REGIONS[r] as { mid: number }).mid;
    const top =
      r === 0 ? mid - Math.min(h, 160) / 2 : Math.min(mid - h / 2, 462 - h);
    return { x: X.alb, top, used: 0 };
  });
  into.forEach((amount, r) => {
    ribbon(entry, balancers[r] as Port, amount, hue[r] as string, failOf(r));
  });

  // One stream to each target, and from each target to its region's database.
  const pitch = 172 / 12;
  const rowTall = pitch - 3;
  const boxes: (() => void)[] = [];
  REGIONS.forEach(({ name, mid }, r) => {
    const colour = hue[r] as string;
    const count = r === 0 ? TARGETS : Math.ceil(westTargets);
    const top = mid - 86;
    const dead = r === 0 && lost;
    tag(
      X.rowsEnd - 64,
      top - 8,
      dead ? `${name}, down` : name,
      true,
      dead ? palette.fail : palette.ink,
    );
    const balancer = balancers[r] as Port;
    balancer.used = 0;
    const database = { x: X.db, top: mid - 36, used: 0 };
    const reaching = r === 0 ? into[0] : into[1] * (1 - computeFail);
    const databaseTall = Math.max(6, Math.min(72, reaching * SCALE * 0.5));
    for (let i = 0; i < count; i++) {
      const grow = r === 1 && i >= TARGETS ? (launched[i - TARGETS] ?? 0) : 1;
      if (grow <= 0.01) continue;
      const rowTop = top + i * pitch;
      const each = (r === 0 ? into[0] / TARGETS : into[1] / westTargets) * grow;
      const fail = r === 0 ? down : computeFail;
      const inTall = Math.min(rowTall, each * SCALE);
      ribbon(
        balancer,
        { x: X.rows, top: rowTop + rowTall / 2 - inTall / 2, used: 0 },
        each,
        colour,
        fail,
        inTall,
        true,
      );
      const load = dead ? 0 : Math.min(1, each / CAPACITY);
      const fresh = r === 1 && i >= TARGETS;
      boxes.push(() => {
        const long = (X.rowsEnd - X.rows) * grow;
        pen.globalAlpha = grow;
        pen.fillStyle = palette.empty;
        pen.fillRect(X.rows, rowTop, long, rowTall);
        pen.globalAlpha = dead ? 0.35 : grow;
        pen.fillStyle = dead || load >= 0.99 ? palette.fail : colour;
        pen.fillRect(X.rows, rowTop, (dead ? 1 : 0.75 * load) * long, rowTall);
        pen.globalAlpha = 1;
        if (fresh) {
          pen.font = `600 ${Math.max(10, size * 0.8)}px Barlow, sans-serif`;
          pen.fillStyle = palette.ground;
          pen.fillText("new", X.rows + 4, rowTop + rowTall - 2);
        }
      });
      if (dead) continue;
      const out = each * (1 - fail);
      ribbon(
        {
          x: X.rowsEnd - 6,
          top: rowTop + rowTall / 2 - out * SCALE * 0.25,
          used: 0,
        },
        { x: X.db, top: database.top + database.used, used: 0 },
        out * 0.5,
        colour,
        r === 1 ? databaseFail / (1 - computeFail || 1) : 0,
        databaseTall / count,
        true,
      );
      database.used += databaseTall / count;
    }
    const used = r === 0 ? POOL * TARGETS * (1 - down) : connections;
    const full = used >= MAX_CONNECTIONS;
    const meter = X.db + 18;
    boxes.push(() => {
      pen.globalAlpha = dead ? 0.5 : 1;
      pen.fillStyle = dead ? palette.fail : palette.ink;
      pen.fillRect(X.db, database.top - 4, 8, 80);
      pen.globalAlpha = 1;
      pen.fillStyle = palette.empty;
      pen.fillRect(meter, database.top, 70, 10);
      pen.fillStyle = full ? palette.fail : colour;
      pen.fillRect(
        meter,
        database.top,
        70 * Math.min(1, used / MAX_CONNECTIONS),
        10,
      );
      pen.fillStyle = palette.fail;
      pen.fillRect(meter + 70, database.top - 3, 2, 16);
      if (!roomy) return;
      pen.font = font(400);
      pen.fillStyle = palette.quiet;
      pen.fillText("connections", meter, database.top - 8);
      pen.font = font(full ? 600 : 400);
      pen.fillStyle = full ? palette.fail : palette.quiet;
      pen.fillText(
        dead ? "down" : `${Math.round(used)} of ${MAX_CONNECTIONS}`,
        meter,
        database.top + 26,
      );
      if (r === 1 && full)
        pen.fillText("max_connections", meter, database.top + 44);
    });
  });

  // Dots run along every stream.
  pen.lineCap = "round";
  for (const { path, failing, width: thick, i } of lanes) {
    const [x1 = 0, y1 = 0, m = 0, x2 = 0, y2 = 0] = path;
    pen.setLineDash([1.4, 6.6]);
    pen.lineDashOffset = -(travel + i * 3.1);
    pen.lineWidth = thick;
    pen.strokeStyle = failing ? palette.ground : palette.ink;
    pen.beginPath();
    pen.moveTo(x1, y1);
    pen.bezierCurveTo(m, y1, m, y2, x2, y2);
    pen.stroke();
  }
  pen.setLineDash([]);
  for (const box of boxes) box();

  const bar = ({ x, top }: Port, amount: number) => {
    pen.fillStyle = palette.ink;
    pen.fillRect(x, top, 6, Math.max(3, amount * SCALE));
  };
  sources.forEach((port, i) => {
    const { name, rate, sum } = GROUPS[i] as (typeof GROUPS)[number];
    bar(port, rate);
    const middle = port.top + (rate * SCALE) / 2;
    tag(port.x + 12, middle - 2, `${name} ${rate}/s`);
    tag(port.x + 12, middle + size + 3, sum, false);
  });
  bar(entry, TOTAL);
  tag(X.entry + 14, entry.top + size + 5, "Global Accelerator");
  balancers.forEach((port, r) => {
    if ((into[r] ?? 0) < 1) return;
    bar(port, into[r] ?? 0);
    tag(X.alb + 13, port.top + size + 3, "ALB");
  });
  const west = (REGIONS[1] as { mid: number }).mid;
  if (roomy && computeFail > 0.02 && (launched[0] ?? 0) < 0.5) {
    tag(
      X.rows,
      west + 108,
      "Targets full: requests queue and time out",
      true,
      palette.fail,
    );
  } else if (
    roomy &&
    westTargets > TARGETS + 0.5 &&
    (launched[3] ?? 0) < 0.99
  ) {
    tag(X.rows, west + 108, "Auto scaling launches targets");
  }
  for (const word of words) word();
  pen.restore();
}
