/**
 * The transit layer's images: stations' pills, the hovered one's ring and
 * the picked one's halo, lines' badges and speed plates, drawn on a canvas
 * at twice the pixels as a map first asks for them, for whichever draws
 * the layer (MapLibre, transit-style.ts; the map's own renderer,
 * gl-transit.ts).
 */
import { speedColor, textOn } from "../lib/transit";
import { transitPalette as palette, type TransitTone } from "../lib/transit-look";
import { imageContext } from "./map-image";

// ---------------------------------------------------------------------------
// Images, drawn as a map first asks for them.

/** The pill's slot spacing, in image pixels; icon-size scales it to the map's. */
export const pillUnit = 10;
/** The images' pixels to a CSS pixel. */
export const transitImageRatio = 2;
const ratio = transitImageRatio;

function canvas(width: number, height: number) {
  const context = imageContext();
  if (!context) return null;
  context.canvas.width = Math.ceil(width * ratio);
  context.canvas.height = Math.ceil(height * ratio);
  context.scale(ratio, ratio);
  return context;
}

/** The page's own typeface, as loaded by Next.js. */
function pageFont() {
  return getComputedStyle(document.body).fontFamily || "sans-serif";
}

function pill(tone: TransitTone, n: number) {
  // Thicker than a strand, as long as the strands are wide.
  const thick = pillUnit * 1.5;
  const length = (n - 1) * pillUnit + thick;
  const border = 2.2;
  const pad = 1;
  const context = canvas(length + pad * 2, thick + pad * 2);
  if (!context) return null;
  context.beginPath();
  context.roundRect(pad + border / 2, pad + border / 2, length - border, thick - border, 0);
  context.fillStyle = tone === "light" ? "#ffffff" : "#161816";
  context.fill();
  context.lineWidth = border;
  context.strokeStyle = tone === "light" ? "#2a302c" : "#e2e6e3";
  context.stroke();
  return context.getImageData(0, 0, context.canvas.width, context.canvas.height);
}

function badge(tone: TransitTone, spec: string) {
  const chips = spec.split(",").map((part) => {
    const [code, color] = part.split("~");
    return { code, color: `#${color}` };
  });
  const font = `600 10.5px ${pageFont()}`;
  const measure = canvas(1, 1);
  if (!measure) return null;
  measure.font = font;
  const height = 15;
  const gap = 2;
  const pad = 1.5;
  const widths = chips.map(({ code }) => Math.max(height, Math.ceil(measure.measureText(code).width) + 9));
  const width = widths.reduce((sum, w) => sum + w, 0) + gap * (chips.length - 1) + pad * 2;
  const context = canvas(width, height + pad * 2);
  if (!context) return null;
  // A backing so the chips read over the strands.
  context.beginPath();
  context.roundRect(0, 0, width, height + pad * 2, 0);
  context.fillStyle = tone === "light" ? "#ffffff" : "#050505";
  context.fill();
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "middle";
  let x = pad;
  chips.forEach(({ code, color }, i) => {
    context.beginPath();
    context.roundRect(x, pad, widths[i], height, 0);
    context.fillStyle = color;
    context.fill();
    context.fillStyle = textOn(color);
    context.fillText(code, x + widths[i] / 2, pad + height / 2 + 0.5);
    x += widths[i] + gap;
  });
  return context.getImageData(0, 0, context.canvas.width, context.canvas.height);
}

/**
 * A speed limit's plate: the limit on its colour, a border just inside
 * the edge, as the roads' numbers are signed (road-style.ts).
 */
function speedPlate(tone: TransitTone, kmh: number) {
  const fill = speedColor(kmh, tone);
  const ink = textOn(fill);
  // The limit, then its unit a little smaller and lighter.
  const font = `600 10px ${pageFont()}`;
  const unitFont = `500 8.5px ${pageFont()}`;
  const measure = canvas(1, 1);
  if (!measure) return null;
  const number = String(kmh);
  const unit = "km/t";
  const space = 2.5;
  measure.font = font;
  const numberWidth = measure.measureText(number).width;
  measure.font = unitFont;
  const unitWidth = measure.measureText(unit).width;
  const height = 16;
  const width = Math.ceil(numberWidth + space + unitWidth) + 11;
  const context = canvas(width, height);
  if (!context) return null;
  context.beginPath();
  context.roundRect(0, 0, width, height, 3);
  context.fillStyle = fill;
  context.fill();
  context.beginPath();
  context.roundRect(1.5, 1.5, width - 3, height - 3, 2.25);
  context.lineWidth = 1;
  context.strokeStyle = ink;
  context.globalAlpha = 0.85;
  context.stroke();
  context.globalAlpha = 1;
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  context.fillStyle = ink;
  // On one baseline, centred by the figures' own height.
  context.font = font;
  const { actualBoundingBoxAscent } = context.measureText("0");
  const baseline = (height + actualBoundingBoxAscent) / 2;
  const left = (width - (numberWidth + space + unitWidth)) / 2;
  context.fillText(number, left, baseline);
  context.font = unitFont;
  context.globalAlpha = 0.8;
  context.fillText(unit, left + numberWidth + space, baseline);
  context.globalAlpha = 1;
  return context.getImageData(0, 0, context.canvas.width, context.canvas.height);
}

/**
 * Nothing to see: what the lines' keep-clear marks show (`keepClear`),
 * a square `pillUnit` across that icon-size scales to the lines' width.
 */
function blank() {
  const context = canvas(pillUnit, pillUnit);
  if (!context) return null;
  return context.getImageData(0, 0, context.canvas.width, context.canvas.height);
}

/** The hovered station's ring: its pill grown a little, in ink, behind it. */
function ring(tone: TransitTone, n: number) {
  const grow = 5;
  const thick = pillUnit * 1.5 + grow * 2;
  const length = (n - 1) * pillUnit + thick;
  const border = 2.5;
  const pad = 1;
  const context = canvas(length + pad * 2, thick + pad * 2);
  if (!context) return null;
  const ink = palette[tone].ink;
  context.beginPath();
  context.roundRect(pad + border / 2, pad + border / 2, length - border, thick - border, 0);
  context.globalAlpha = 0.1;
  context.fillStyle = ink;
  context.fill();
  context.globalAlpha = 0.7;
  context.lineWidth = border;
  context.strokeStyle = ink;
  context.stroke();
  return context.getImageData(0, 0, context.canvas.width, context.canvas.height);
}

/** The picked station's halo: its pill grown, in the accent, behind it. */
function halo(tone: TransitTone, n: number) {
  const grow = 9;
  const thick = pillUnit * 1.5 + grow * 2;
  const length = (n - 1) * pillUnit + thick;
  const border = 3;
  const pad = 1;
  const context = canvas(length + pad * 2, thick + pad * 2);
  if (!context) return null;
  const accent = palette[tone].accent;
  context.beginPath();
  context.roundRect(pad + border / 2, pad + border / 2, length - border, thick - border, 0);
  context.globalAlpha = 0.2;
  context.fillStyle = accent;
  context.fill();
  context.globalAlpha = 1;
  context.lineWidth = border;
  context.strokeStyle = accent;
  context.stroke();
  return context.getImageData(0, 0, context.canvas.width, context.canvas.height);
}

/** A transit image by its id (`kind:tone:…`), drawn at twice the pixels; null if it isn't one (or can't be drawn). */
export function transitImage(id: string): ImageData | null {
  const [kind, tone, ...more] = id.split(":");
  const rest = more.join(":");
  if (tone !== "light" && tone !== "dark") return null;
  if (kind === "transit-pill" || kind === "transit-halo" || kind === "transit-ring") {
    const draw = kind === "transit-pill" ? pill : kind === "transit-halo" ? halo : ring;
    return draw(tone, Math.max(1, Math.min(8, Number(rest) || 1)));
  }
  if (kind === "transit-badge" && rest) return badge(tone, rest);
  if (kind === "transit-clear") return blank();
  if (kind === "transit-speed" && Number(rest) > 0) return speedPlate(tone, Number(rest));
  return null;
}
