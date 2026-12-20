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
  private dashed = false;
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
    this.dashed = dash.length > 0;
  }
  fill() {
    this.shapes.push(`<path ${this.paint()} d="${this.path}z"/>`);
  }
  stroke() {
    const offset = short(this.lineDashOffset);
    this.shapes.push(
      `<path class="${this.dashed ? "dot" : "line"}" stroke="${this.strokeStyle}" style="--o:${offset}px" d="${this.path}"/>`,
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
