/**
 * What of a canvas's 2D context the map's pictures are drawn with
 * (street-picture.ts, components/street-picture-ground.ts), written as SVG:
 * for where there's no canvas, on the server and in scripts.
 */
type Style = { alpha: number; dash: readonly number[]; groups: number };

export class SvgContext {
  fillStyle: unknown = "";
  strokeStyle: unknown = "";
  globalAlpha = 1;
  lineWidth = 1;
  lineJoin = "miter";
  private path = "";
  private dash: readonly number[] = [];
  private kept: Style[] = [];
  /** Groups open since the last `save`. */
  private groups = 0;
  private clips = 0;
  private out: string[] = [];

  beginPath() {
    this.path = "";
  }
  moveTo(x: number, y: number) {
    this.path += `M${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  lineTo(x: number, y: number) {
    this.path += `L${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  closePath() {
    this.path += "Z";
  }
  rect(x: number, y: number, width: number, height: number) {
    this.path += `M${x} ${y}h${width}v${height}h${-width}Z`;
  }
  private get alpha() {
    return this.globalAlpha < 1 ? ` opacity="${this.globalAlpha}"` : "";
  }
  fill() {
    if (this.path) this.out.push(`<path d="${this.path}" fill="${String(this.fillStyle)}"${this.alpha}/>`);
  }
  fillRect(x: number, y: number, width: number, height: number) {
    this.out.push(`<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${String(this.fillStyle)}"${this.alpha}/>`);
  }
  stroke() {
    if (!this.path) return;
    const dash = this.dash.length ? ` stroke-dasharray="${this.dash.map((one) => one.toFixed(1)).join(" ")}"` : "";
    this.out.push(`<path d="${this.path}" fill="none" stroke="${String(this.strokeStyle)}" stroke-width="${this.lineWidth.toFixed(2)}" stroke-linejoin="${this.lineJoin}"${dash}${this.alpha}/>`);
  }
  setLineDash(dash: readonly number[]) {
    this.dash = dash;
  }
  clip() {
    const id = `c${++this.clips}`;
    this.out.push(`<clipPath id="${id}"><path d="${this.path}"/></clipPath><g clip-path="url(#${id})">`);
    this.groups++;
  }
  save() {
    this.kept.push({ alpha: this.globalAlpha, dash: this.dash, groups: this.groups });
    this.groups = 0;
  }
  restore() {
    const was = this.kept.pop();
    if (!was) return;
    this.out.push("</g>".repeat(this.groups));
    [this.globalAlpha, this.dash, this.groups] = [was.alpha, was.dash, was.groups];
  }
  /** All that's drawn, to go in an `<svg>`: its shapes side by side leave no seam as they're drawn crisp. */
  get content() {
    return `<g shape-rendering="crispEdges">${this.out.join("")}</g>`;
  }
}
