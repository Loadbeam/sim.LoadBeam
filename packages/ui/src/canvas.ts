export type Palette = Record<
  | "blue"
  | "gold"
  | "teal"
  | "violet"
  | "fail"
  | "ink"
  | "ground"
  | "empty"
  | "quiet"
  | "line",
  string
>;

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
    teal: read("teal"),
    violet: read("violet"),
    fail: read("fail"),
    ink: read("ink"),
    ground: read("ground"),
    empty: read("empty"),
    quiet: read("quiet"),
    line: read("line"),
  };
  canvas.style.color = before;
  return palette;
}

/** A pen in CSS pixels on a cleared canvas, or null while it has no size. */
export function startDrawing(
  canvas: HTMLCanvasElement,
): { pen: CanvasRenderingContext2D; width: number; height: number } | null {
  const { clientWidth: width, clientHeight: height } = canvas;
  const pen = canvas.getContext("2d");
  if (!pen || !width || !height) return null;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.clearRect(0, 0, width, height);
  return { pen, width, height };
}
