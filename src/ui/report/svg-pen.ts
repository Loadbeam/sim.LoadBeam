import type { Pen } from "../app/draw-flow.ts";

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const short = (n: number) => Number(n.toFixed(1));

/**
 * Records canvas calls as SVG, so that a report keeps sharp, moving ribbons
 * without a script. Dashed lines are the dots, which its stylesheet animates.
 */
export class SvgPen implements Pen {
  fillStyle: Pen["fillStyle"] = "#000000";
  strokeStyle: Pen["strokeStyle"] = "#000000";
  globalAlpha = 1;
  lineWidth = 1;
  lineCap: CanvasLineCap = "butt";
  lineDashOffset = 0;
  font = "";
  private path = "";
  private dash: readonly number[] = [];
  private readonly shapes: string[] = [];

  beginPath() {
    this.path = "";
  }
  moveTo(x: number, y: number) {
    this.path += `M${short(x)} ${short(y)}`;
  }
  lineTo(x: number, y: number) {
    this.path += `L${short(x)} ${short(y)}`;
  }
  bezierCurveTo(...points: number[]) {
    this.path += `C${points.map(short).join(" ")}`;
  }
  setLineDash(dash: readonly number[]) {
    this.dash = dash;
  }
  fill() {
    this.shapes.push(`<path ${this.paint()} d="${this.path}z"/>`);
  }
  stroke() {
    const [on = 0, off = 0] = this.dash;
    if (on === 0) {
      this.shapes.push(
        `<path class="line" stroke="${this.strokeStyle}" d="${this.path}"/>`,
      );
      return;
    }
    // It moves by a whole number of dots, so that it repeats without a jump.
    const start = short(this.lineDashOffset);
    const end = short(this.lineDashOffset - 12 * (on + off));
    this.shapes.push(
      `<path class="dot" stroke="${this.strokeStyle}" stroke-width="${short(this.lineWidth)}" stroke-dasharray="${on.toFixed(2)} ${off.toFixed(2)}" style="--o:${start}px;--e:${end}px;--t:${short((on + off) * 0.27)}s" d="${this.path}"/>`,
    );
  }
  fillRect(x: number, y: number, width: number, height: number) {
    this.shapes.push(
      `<rect ${this.paint()} x="${short(x)}" y="${short(y)}" width="${short(Math.max(0, width))}" height="${short(Math.max(0, height))}"/>`,
    );
  }
  fillText(text: string, x: number, y: number) {
    const weight = this.font.startsWith("600") ? 600 : 400;
    this.shapes.push(
      `<text ${this.paint()} x="${short(x)}" y="${short(y)}" font-size="13" font-weight="${weight}">${escapeHtml(text)}</text>`,
    );
  }
  /** Close enough for the box behind a label. */
  measureText(text: string) {
    return { width: text.length * 6.9 };
  }

  toString(): string {
    return this.shapes.join("");
  }
  private paint(): string {
    const alpha =
      this.globalAlpha < 1 ? ` fill-opacity="${this.globalAlpha}"` : "";
    return `fill="${this.fillStyle}"${alpha}`;
  }
}
