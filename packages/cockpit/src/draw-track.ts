import {
  REASONS,
  type Reason,
  type Result,
} from "@loadbeam/engine/engine/types.ts";
import { FAILS_AT } from "@loadbeam/engine/scenarios/failures.ts";
import { DURATION } from "@loadbeam/engine/scenarios/setup.ts";
import { type Palette, startDrawing } from "@loadbeam/ui/canvas.ts";

export const FIRST = -30;
export const LAST = DURATION - FAILS_AT;
/** Simulated seconds per real second, at the simulator's normal speed. The
 * command line plays its results at the same speed. */
export const PACE = 16;
/** Seconds after the failure that the timeline names. */
export const TICKS = [180, 300, 420, 540];
/** Labels closer than this many seconds would overlap. */
export const NEAR = 70;
const FONT = "Barlow, system-ui, sans-serif";
const AXIS = 22;
const LANE_GAP = 8;

export interface Track {
  /** Current, then Proposed. Null hides a lane's result. */
  lanes: { name: string; result: Result | null }[];
  /** Proposed before the last change. */
  ghost: Result | null;
  goal: number;
  /** When something was broken or brought back by hand. */
  marks: readonly number[];
  time: number;
  /** Nothing after this moment is drawn, because it has not played yet. */
  reached: number;
}

/** Where the plot starts. Small screens have no room for names. */
const indent = (width: number) => (width < 500 ? 0 : 78);

export function timeAt(x: number, width: number): number {
  const left = indent(width);
  const share = (x - left) / (width - left);
  return FIRST + Math.max(0, Math.min(1, share)) * (LAST - FIRST);
}

/** A canvas per tile is slow to make, and the track redraws every frame. */
const tiles = new Map<string, HTMLCanvasElement | null>();

/** Failure reasons differ by pattern as well as by name. */
function pattern(
  pen: CanvasRenderingContext2D,
  reason: Reason,
  palette: Palette,
): CanvasPattern | string {
  if (reason === "timedOut") return palette.fail;
  const key = `${reason} ${palette.fail} ${palette.ground}`;
  if (!tiles.has(key)) tiles.set(key, tile(reason, palette));
  const made = tiles.get(key);
  return (made && pen.createPattern(made, "repeat")) ?? palette.fail;
}

function tile(reason: Reason, palette: Palette): HTMLCanvasElement | null {
  const tile = document.createElement("canvas");
  tile.width = 6;
  tile.height = 6;
  const brush = tile.getContext("2d");
  if (!brush) return null;
  brush.fillStyle = palette.fail;
  brush.fillRect(0, 0, 6, 6);
  brush.fillStyle = palette.ground;
  if (reason === "refused") {
    for (let i = 0; i < 6; i++) brush.fillRect(i, 5 - i, 1.5, 1.5);
  } else if (reason === "targetFull") {
    brush.fillRect(2, 2, 2, 2);
  } else {
    brush.fillRect(0, 2, 6, 1.5);
  }
  return tile;
}

const errorsAt = (result: Result, second: number): number => {
  const step = second + FAILS_AT;
  return REASONS.reduce(
    (sum, reason) => sum + (result.failedPerStep[reason][step] ?? 0),
    0,
  );
};

/** Results do not change once made, so each is added up once. */
const sentCache = new WeakMap<Result, number[]>();

function sentPerStep(result: Result): number[] {
  const known = sentCache.get(result);
  if (known) return known;
  const [link] = result.links;
  if (!link) return [];
  const size = link.from * link.to;
  const sums = Array.from({ length: link.sent.length / size }, (_, step) =>
    link.sent
      .subarray(step * size, (step + 1) * size)
      .reduce((sum, n) => sum + n, 0),
  );
  sentCache.set(result, sums);
  return sums;
}

export function drawTrack(
  canvas: HTMLCanvasElement,
  palette: Palette,
  { lanes, ghost, goal, marks, time, reached }: Track,
): void {
  const start = startDrawing(canvas);
  if (!start) return;
  const { pen, width, height } = start;
  const left = indent(width);
  const at = (second: number) =>
    left + ((second - FIRST) / (LAST - FIRST)) * (width - left);
  const tall = (height - AXIS - LANE_GAP) / 2;

  lanes.forEach(({ name, result }, i) => {
    const top = i * (tall + LANE_GAP);
    if (left > 0) {
      pen.fillStyle = palette.ink;
      pen.font = `600 13px ${FONT}`;
      pen.fillText(name, 0, top + tall / 2 + 4);
    }
    const shown = result !== null && result.cannotHappen === null;
    pen.fillStyle = palette.line;
    pen.fillRect(left, top, width - left, tall);
    if (!shown) return;
    const end = Math.floor(reached);
    pen.fillStyle = palette.blue;
    pen.fillRect(left, top, Math.round(at(end)) - left, tall);
    const sent = sentPerStep(result);
    const patterns = REASONS.map((reason) => pattern(pen, reason, palette));
    for (let second = FIRST; second < end; second++) {
      const total = sent[second + FAILS_AT] ?? 0;
      if (total === 0) continue;
      const x = Math.round(at(second));
      const wide = Math.round(at(second + 1)) - x;
      let base = top + tall;
      REASONS.forEach((reason, r) => {
        const n = result.failedPerStep[reason][second + FAILS_AT] ?? 0;
        if (n === 0) return;
        const high = Math.max(1, (tall * n) / total);
        base -= high;
        pen.fillStyle = patterns[r] ?? palette.fail;
        pen.fillRect(x, base, wide, high);
      });
    }
    if (i === 1 && ghost && ghost.cannotHappen === null) {
      const before = sentPerStep(ghost);
      pen.strokeStyle = palette.ink;
      pen.lineWidth = 1.5;
      pen.setLineDash([4, 3]);
      pen.beginPath();
      let down = false;
      for (let second = FIRST; second < LAST; second++) {
        const rate =
          errorsAt(ghost, second) / Math.max(1, before[second + FAILS_AT] ?? 0);
        const y = Math.max(top + 1, top + tall - tall * rate);
        if (rate < 0.01) {
          down = false;
          continue;
        }
        if (down) pen.lineTo(at(second), y);
        else pen.moveTo(at(second), y);
        pen.lineTo(at(second + 1), y);
        down = true;
      }
      pen.stroke();
      pen.setLineDash([]);
    }
  });

  const bottom = 2 * tall + LANE_GAP;
  const label = (second: number, text: string, strong: boolean) => {
    pen.font = `${strong ? "600 " : ""}13px ${FONT}`;
    pen.fillStyle = strong ? palette.ink : palette.quiet;
    const wide = pen.measureText(text).width;
    const x = Math.max(0, Math.min(width - wide, at(second) - wide / 2));
    pen.fillText(text, x, height - 5);
  };
  pen.fillStyle = palette.ink;
  pen.fillRect(at(0) - 1, 0, 2, bottom);
  for (const second of marks) {
    if (second <= reached) pen.fillRect(at(second) - 1, 0, 2, bottom);
  }
  // A goal close to the failure leaves no room for both names.
  if (goal > NEAR) label(0, "Failure", false);
  for (const second of TICKS) {
    if (Math.abs(second - goal) > NEAR) label(second, `+${second}s`, false);
  }
  if (goal < LAST) {
    pen.strokeStyle = palette.ink;
    pen.lineWidth = 2;
    pen.setLineDash([2, 4]);
    pen.beginPath();
    pen.moveTo(at(goal), 0);
    pen.lineTo(at(goal), bottom + 5);
    pen.stroke();
    pen.setLineDash([]);
    label(goal, `Goal +${goal}s`, true);
  }
  pen.fillStyle = palette.ground;
  pen.fillRect(at(time) - 3, 0, 6, bottom);
  pen.fillStyle = palette.ink;
  pen.fillRect(at(time) - 1.5, 0, 3, bottom);
}
