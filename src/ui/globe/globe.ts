// The globe behind the landing and CLI heroes: blue dotted land, customers'
// traffic to their nearest region, the main undersea cables, and an outage
// in turn, a region down or a cable cut, with its traffic failing over.
// It turns slowly eastward. A visitor can grab it, which stops the turn, and
// drag it any way; it never zooms. The page's Pause stops it.
//
// Nothing here may hold the main thread for long. The land is drawn into a
// pixel buffer, one pixel a pixel, and only again once the globe has turned
// far enough to show; routes and cables are worked out once and only turned
// each frame.
import { currentTheme, onThemeChange } from "../theme.ts";
import { CABLES, CITIES, nearestRegion, outageAt, REGIONS } from "./places.ts";
import {
  along,
  isLand,
  RAD,
  type Seen,
  type Turn,
  toEarth,
  toView,
  turn,
  unit,
} from "./sphere.ts";

/** Degrees a second: a full turn in ten minutes. */
const TURN = 0.6;
/** Screen pixels between land dots, on any screen. */
const CELL = 4.5;
/** How far north or south a visitor can tilt it, in degrees. */
const TILT = 60;
/** The moment a still globe shows: traffic steady, nothing broken. */
const STILL_AT = 3;
/** Screen pixels the land may lag the view before it is drawn again. */
const LAND_LAG = 1.2;

const LAND = { dark: [0x56, 0x73, 0xd6], light: [0x3d, 0x5f, 0xc9] } as const;

export interface Globe {
  setPaused(paused: boolean): void;
  destroy(): void;
}

/** Points on the unit sphere, x y z in turn. */
type Path = Float32Array;

/** A great circle from a to b, a point every `step` radians or so. */
function arc(
  a: readonly [number, number],
  b: readonly [number, number],
  step: number,
): Path {
  const { angle } = along(a, b, 0);
  // A city in the same place as its region has no route to draw.
  if (angle === 0) return new Float32Array(0);
  const n = Math.max(6, Math.ceil(angle / step));
  const out = new Float32Array((n + 1) * 3);
  for (let k = 0; k <= n; k++) {
    const q = along(a, b, k / n);
    out.set(unit(q.lon, q.lat), k * 3);
  }
  return out;
}

export function startGlobe(
  canvas: HTMLCanvasElement,
  hero: HTMLElement,
  words: HTMLElement,
): Globe {
  const ctx = canvas.getContext("2d");
  const land = document.createElement("canvas");
  const landCtx = land.getContext("2d");
  if (!ctx || !landCtx) return { setPaused: () => {}, destroy: () => {} };
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let still = motion.matches;

  // The view: the point at the centre, and the disc the globe fills.
  let lon0 = -40;
  let lat0 = 30;
  let W = 0;
  let H = 0;
  let top = 0;
  let cx = 0;
  let cy = 0;
  let R = 1;
  // Worked out each frame: where a point of the sphere lands on the screen.
  let view: Turn = turn(lon0, lat0);
  const seenAt: Seen = { x: 0, y: 0, z: 0 };
  const spot = { x: 0, y: 0, z: 0 };
  const place = (x: number, y: number, z: number, lift = 1) => {
    toView(view, x, y, z, seenAt);
    spot.x = cx + seenAt.x * R * lift;
    spot.y = cy - seenAt.y * R * lift;
    spot.z = seenAt.z;
    return spot;
  };

  // Routes and cables, worked out once for this size of globe.
  const routes = new Map<number, Path>();
  const routeOf = (city: number, region: number) => {
    const key = city * 64 + region;
    let path = routes.get(key);
    const from = CITIES[city];
    const to = REGIONS[region];
    if (!path && from && to) {
      path = arc(from, [to.lon, to.lat], 4 / R);
      routes.set(key, path);
    }
    return path;
  };
  let cables: { path: Path; share: Float32Array }[] = [];
  const workOutCables = () => {
    cables = CABLES.map(({ path }) => {
      const legs: Path[] = [];
      for (let k = 0; k + 1 < path.length; k++) {
        const a = path[k];
        const b = path[k + 1];
        if (a && b) legs.push(arc(a, b, 3.5 / R));
      }
      const points = legs.reduce((n, leg) => n + leg.length, 0) / 3;
      const out = new Float32Array(points * 3);
      const share = new Float32Array(points);
      let at = 0;
      for (const leg of legs) {
        out.set(leg, at * 3);
        at += leg.length / 3;
      }
      for (let k = 0; k < points; k++) share[k] = k / Math.max(1, points - 1);
      return { path: out, share };
    });
  };

  // Land: a fixed grid of screen pixels, each the land under it, written
  // straight into a pixel buffer. Drawn again only once the view has moved
  // far enough to show.
  let landAt: { lon: number; lat: number } | null = null;

  const size = () => {
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    const scale = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(H * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    // The land's dots are a few pixels square, so it is drawn one pixel a
    // pixel and scaled up sharp: a quarter of the work on a fine screen.
    land.width = Math.max(1, Math.round(W));
    land.height = Math.max(1, Math.round(H));
    // The header floats over the hero; the globe sits in what is left.
    const header = document.querySelector(".top")?.getBoundingClientRect();
    top = Math.max(0, (header?.bottom ?? 0) - hero.getBoundingClientRect().top);
    cx = W / 2;
    cy = top + (H - top) / 2;
    // Bigger than the screen, so only its flatter middle shows and nothing
    // near the rim is squashed; sized from the screen, so every screen sees
    // the same.
    R = Math.hypot(W / 2, (H - top) / 2) * 1.3;
    routes.clear();
    workOutCables();
    landAt = null;
  };

  const colours = {
    blue: "",
    gold: "",
    teal: "",
    violet: "",
    fail: "",
    quiet: "",
    ink: "",
  };
  const readColours = () => {
    const probe = document.createElement("i");
    hero.append(probe);
    for (const name of Object.keys(colours) as (keyof typeof colours)[]) {
      probe.className = `globe-${name}`;
      colours[name] = getComputedStyle(probe).color;
    }
    probe.remove();
    landAt = null;
  };

  // The words' box. Traffic, cables, markers and region names are bright,
  // so none is drawn under the words, and the land there is fainter: the
  // text keeps its contrast.
  let box = { left: 0, top: 0, right: 0, bottom: 0 };
  const measureWords = () => {
    const w = words.getBoundingClientRect();
    const h = canvas.getBoundingClientRect();
    const k = W / (h.width || W);
    const was = box;
    box = {
      left: (w.left - h.left) * k - 12,
      top: (w.top - h.top) * k - 12,
      right: (w.right - h.left) * k + 12,
      bottom: (w.bottom - h.top) * k + 12,
    };
    if (box.left !== was.left || box.top !== was.top) landAt = null;
  };
  const underWords = (x: number, y: number, width = 0, height = 0) =>
    x + width > box.left &&
    x < box.right &&
    y + height > box.top &&
    y < box.bottom;

  // One buffer, kept between redraws; a new one each time would be
  // megabytes to collect.
  let image: ImageData | null = null;
  let pixels = new Uint32Array(0);
  const drawLand = () => {
    if (!image || image.width !== land.width || image.height !== land.height) {
      image = landCtx.createImageData(land.width, land.height);
      pixels = new Uint32Array(image.data.buffer);
    } else {
      pixels.fill(0);
    }
    const [r, g, b] = LAND[currentTheme()];
    const strength = currentTheme() === "dark" ? 0.55 : 0.62;
    for (let y = top + CELL / 2; y < H; y += CELL) {
      for (let x = CELL / 2; x < W; x += CELL) {
        const point = toEarth(view, (x - cx) / R, (cy - y) / R);
        if (!point || !isLand(point.lon, point.lat)) continue;
        // Fainter under the words, so the headline keeps its contrast.
        const faint = underWords(x, y) ? 0.4 : 1;
        const alpha = Math.round(
          255 * strength * faint * (0.55 + 0.45 * point.z),
        );
        const colour = ((alpha << 24) | (b << 16) | (g << 8) | r) >>> 0;
        const half = (CELL * (0.42 + 0.18 * point.z)) / 2;
        const x0 = Math.max(0, Math.round(x - half));
        const x1 = Math.min(land.width, Math.round(x + half));
        const y0 = Math.max(0, Math.round(y - half));
        const y1 = Math.min(land.height, Math.round(y + half));
        for (let row = y0; row < y1; row++) {
          pixels.fill(colour, row * land.width + x0, row * land.width + x1);
        }
      }
    }
    landCtx.putImageData(image, 0, 0);
    landAt = { lon: lon0, lat: lat0 };
  };
  const landStale = () =>
    !landAt ||
    (Math.abs(lon0 - landAt.lon) + Math.abs(lat0 - landAt.lat)) * RAD * R >
      LAND_LAG;

  const onScreen = (x: number, y: number) =>
    x > -4 && x < W + 4 && y > top - 4 && y < H + 4;
  const dot = (x: number, y: number, size: number, alpha: number) => {
    if (alpha < 0.02 || underWords(x - size / 2, y - size / 2, size, size)) {
      return;
    }
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
  };

  /** Dots along a lifted route; points behind the globe are hidden by it. */
  const drawRoute = (
    path: Path,
    colour: string,
    alphaOf: (u: number) => number,
  ) => {
    const n = path.length / 3 - 1;
    if (n < 1) return;
    ctx.fillStyle = colour;
    const height = Math.min(0.22, ((n * 4) / R) * 0.18);
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const lift = 1 + Math.sin(u * Math.PI) * height;
      const p = place(
        path[k * 3] ?? 0,
        path[k * 3 + 1] ?? 0,
        path[k * 3 + 2] ?? 0,
        lift,
      );
      if (p.z <= 0 && Math.hypot(p.x - cx, p.y - cy) <= R) continue;
      if (onScreen(p.x, p.y)) dot(p.x, p.y, 2.4, alphaOf(u));
    }
  };

  const drawCable = (
    i: number,
    colour: string,
    size: number,
    alphaOf: (share: number) => number,
  ) => {
    const line = cables[i];
    if (!line) return;
    ctx.fillStyle = colour;
    for (let k = 0; k < line.share.length; k++) {
      const p = place(
        line.path[k * 3] ?? 0,
        line.path[k * 3 + 1] ?? 0,
        line.path[k * 3 + 2] ?? 0,
      );
      if (p.z <= 0 || !onScreen(p.x, p.y)) continue;
      const alpha = alphaOf(line.share[k] ?? 0);
      if (alpha > 0) dot(p.x, p.y, size, alpha * (0.4 + 0.6 * p.z));
    }
  };

  const draw = (t: number) => {
    view = turn(lon0, lat0);
    measureWords();
    if (landStale()) drawLand();
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(land, 0, 0, W, H);
    const { dead, cut, back, since, into } = outageAt(t);

    // Cables on the sea floor, with traffic along them. A cut one blinks red
    // with a break in it, and its backup carries more, in gold.
    const backup = cut >= 0 ? (CABLES[cut]?.backup ?? -1) : -1;
    CABLES.forEach((_, i) => {
      if (i === cut) {
        const on = Math.floor(t * 4) % 2 ? 0.9 : 0.4;
        drawCable(i, colours.fail, 1.6, (share) =>
          Math.abs(share - 0.5) < 0.06 ? 0 : on,
        );
        return;
      }
      drawCable(i, colours.violet, 1.6, () => 0.45);
      const busy = i === backup && since > 1;
      const count = busy ? 6 : 2;
      drawCable(i, busy ? colours.gold : colours.violet, 3, (share) => {
        for (let k = 0; k < count; k++) {
          const head = (t * 0.05 + k / count + i * 0.21) % 1;
          if (Math.abs(share - head) < 0.012) return 1;
        }
        return 0;
      });
    });

    // Customers' traffic to their nearest region. When it is down, theirs
    // stalls in red, then fails over to the next nearest, in gold. A new
    // route draws itself in from the city.
    CITIES.forEach(([lon, lat], i) => {
      const home = nearestRegion(lon, lat);
      const moved = home === dead;
      const to = moved ? nearestRegion(lon, lat, dead) : home;
      const age = moved ? since - 1.2 : home === back ? into : 9;
      const grow = Math.min(1, Math.max(0, age / 1.2));
      const path = routeOf(i, to);
      const count = 2 + (i % 2);
      if (path) {
        drawRoute(path, moved ? colours.gold : colours.blue, (u) => {
          if (u > grow) return 0;
          let lit = 0;
          for (let k = 0; k < count; k++) {
            const gap = Math.abs(u - ((t * 0.6 + i * 0.137 + k / count) % 1));
            if (gap < 0.07) lit = Math.max(lit, 1 - gap / 0.07);
          }
          return 0.35 + lit * 0.65;
        });
      }
      const lost = moved && since < 1.6 ? routeOf(i, dead) : undefined;
      if (lost) {
        drawRoute(lost, colours.fail, (u) =>
          Math.floor(u * 40) % 2 ? 0 : (1 - since / 1.6) * 0.85,
        );
      }
      const [x, y, z] = unit(lon, lat);
      const p = place(x, y, z);
      if (p.z > 0 && onScreen(p.x, p.y)) {
        ctx.fillStyle = colours.ink;
        dot(p.x, p.y, 4, 0.85);
      }
    });

    // Regions: a pulsing block of pixels and a name; a region that is down
    // blinks red.
    ctx.font = "600 11px 'Red Hat Mono', ui-monospace, monospace";
    REGIONS.forEach((region, i) => {
      const [x, y, z] = unit(region.lon, region.lat);
      const { x: px, y: py, z: pz } = place(x, y, z);
      if (pz <= 0.05 || !onScreen(px, py)) return;
      const down = i === dead;
      const pulse = 0.55 + 0.2 * (1 + Math.sin(t * 2.4 + i));
      const blink = down ? (Math.floor(t * 4) % 2 ? 0.95 : 0.45) : pulse;
      ctx.fillStyle = down ? colours.fail : colours.teal;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          dot(px + dx * 4, py + dy * 4, 3, blink * pz);
        }
      }
      const label = down ? `${region.id} down` : region.id;
      const width = ctx.measureText(label).width;
      if (underWords(px + 10, py - 6, width, 12)) return;
      ctx.globalAlpha = (down ? 0.95 : 0.65) * pz;
      ctx.fillStyle = down ? colours.fail : colours.quiet;
      ctx.fillText(label, px + 10, py + 4);
    });
    ctx.globalAlpha = 1;
  };

  // Time runs while the globe moves: not paused, on screen, and not under
  // reduced motion. Held, it stays put; let go, it waits, then turns again.
  let clock = still ? STILL_AT : 0;
  let paused = false;
  let visible = true;
  let frame = 0;
  let last = 0;
  let grab: { x: number; y: number; lon: number; lat: number } | null = null;
  let held = false;
  let idle = 0;
  let speed = 1;
  const running = () => !still && !paused && visible;

  const tick = (now: number) => {
    frame = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    if (running()) {
      clock += dt;
      if (!grab && held) {
        idle += dt;
        if (idle > 2.5) speed = Math.min(1, speed + dt * 0.5);
        if (speed >= 1) held = false;
      }
      lon0 -= TURN * speed * dt;
    }
    draw(clock);
    if (running()) frame = requestAnimationFrame(tick);
    else last = 0;
  };
  const redraw = () => {
    if (!frame) frame = requestAnimationFrame(tick);
  };

  // Only the open background takes a grab: the words, links and the cockpit
  // keep their own clicks and selection.
  const open = (target: EventTarget | null) =>
    target === hero || target === words || target === canvas;
  const onMove = (event: PointerEvent) => {
    hero.classList.toggle("globe-grab", !grab && open(event.target));
    if (!grab) return;
    const shown = canvas.getBoundingClientRect().width / W || 1;
    const perPixel = 180 / (Math.PI * R) / shown;
    lon0 = grab.lon - (event.clientX - grab.x) * perPixel;
    lat0 = Math.max(
      -TILT,
      Math.min(TILT, grab.lat + (event.clientY - grab.y) * perPixel),
    );
    redraw();
  };
  const onDown = (event: PointerEvent) => {
    if (!open(event.target) || event.button !== 0) return;
    event.preventDefault();
    hero.setPointerCapture(event.pointerId);
    grab = { x: event.clientX, y: event.clientY, lon: lon0, lat: lat0 };
    held = true;
    speed = 0;
    hero.classList.add("globe-grabbing");
  };
  const onUp = () => {
    grab = null;
    idle = 0;
    hero.classList.remove("globe-grabbing");
  };
  hero.addEventListener("pointermove", onMove);
  hero.addEventListener("pointerdown", onDown);
  hero.addEventListener("pointerup", onUp);
  hero.addEventListener("pointercancel", onUp);
  hero.addEventListener("lostpointercapture", onUp);

  const resize = new ResizeObserver(() => {
    size();
    redraw();
  });
  resize.observe(hero);
  const seen = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
    redraw();
  });
  seen.observe(hero);
  // Reduced motion can be turned on during a visit; the globe rests at once.
  const onMotion = () => {
    still = motion.matches;
    redraw();
  };
  motion.addEventListener("change", onMotion);
  const stopTheme = onThemeChange(() => {
    readColours();
    redraw();
  });

  size();
  readColours();
  redraw();
  // Fonts arrive after the first frame; region names need theirs.
  void document.fonts?.ready.then(redraw);

  return {
    setPaused(value) {
      paused = value;
      redraw();
    },
    destroy() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      seen.disconnect();
      stopTheme();
      motion.removeEventListener("change", onMotion);
      hero.removeEventListener("pointermove", onMove);
      hero.removeEventListener("pointerdown", onDown);
      hero.removeEventListener("pointerup", onUp);
      hero.removeEventListener("pointercancel", onUp);
      hero.removeEventListener("lostpointercapture", onUp);
    },
  };
}
