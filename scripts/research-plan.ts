/**
 * The research script's plan drawings (see `scripts/research.ts`): what
 * OpenStreetMap doesn't have yet, drawn from the plans developers and
 * municipalities publish, or traced on Kartverket's map.
 *
 * `plan` fetches a drawing (a PDF of any size, or an image), renders a page,
 * and reads the coordinates a plankart prints along its frame, which put
 * it on the map by themselves. `view` shows it, or part of it, with a grid
 * labelled in its own pixels, and `mapView` Kartverket's map with one in
 * the map's, so the agent can name spots by reading the grid. A `plan`
 * drawing (app/lib/agent-drawing.ts) is then built here: the drawing put on
 * the map by its printed grid or by control points (spots on it paired with
 * places, addresses or spots on a map view), pulled onto OpenStreetMap's
 * railways, roads or shores where an ink on it shows them, and its line or
 * area traced on the drawing itself, following the ink it's drawn in.
 *
 * The geometry is app/lib/georef.ts; this is the fetching and the pictures.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { gridControl } from "../app/lib/agent-drawing";
import type { Drawing, DrawingPart, FoundPlace, LineKind, PlanControl, PlanMatch, PlanPiece } from "../app/lib/agent-drawing";
import type { Point } from "../app/lib/data";
import {
  applyTransform,
  closeMask,
  fillRings,
  fitTransform,
  followInk,
  gridPlacing,
  inkMask,
  inkOutline,
  type Label,
  localPlane,
  nearestOnLines,
  type Pair,
  parseColour,
  type Plane,
  projections,
  refineTransform,
  residuals,
  robustFit,
  smoothPath,
  thin,
  type Transform,
  transformRotation,
  transformScale,
  unproject,
  type XY,
} from "../app/lib/georef";
import { formatLength, pathLength } from "../app/lib/osm-candidates";
import {
  baseMap,
  boxAround,
  cacheDir,
  findPlace,
  type Frame,
  frameFor,
  locateAddress,
  overpass,
  pixelIn,
  regionAt,
  svgPng,
  text,
} from "./research-map";

const userAgent = "Planfri/1.0 (research harness; https://www.planfri.no)";
const hash = (value: string) => createHash("sha1").update(value).digest("hex").slice(0, 12);
const plansDir = join(cacheDir, "plans");

// ------------------------------------------------------------ fetching

/** The Internet Archive's newest copy of a page or file its site has taken down. */
export async function archivedCopy(url: string): Promise<string | undefined> {
  const response = await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url.replace(/#.*$/, ""))}`, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
  const found = response?.ok ? ((await response.json()) as { archived_snapshots?: { closest?: { available?: boolean; timestamp?: string } } }).archived_snapshots?.closest : undefined;
  // `id_`: the file itself, without the archive's frame.
  return found?.available && found.timestamp ? `https://web.archive.org/web/${found.timestamp}id_/${url}` : undefined;
}

/** A source's file: a URL downloaded once (any size), or a file as it is. */
async function sourceFile(source: string): Promise<string> {
  if (!/^https?:\/\//.test(source)) {
    if (!existsSync(source)) throw new Error(`No file ${source}`);
    return resolve(source);
  }
  mkdirSync(join(plansDir, "files"), { recursive: true });
  const ext = (extname(new URL(source).pathname).toLowerCase().match(/^\.(pdf|png|jpe?g|gif|webp|tiff?)$/)?.[0]) ?? "";
  const file = join(plansDir, "files", `${hash(source)}${ext}`);
  if (existsSync(file) && statSync(file).size > 0) return file;
  const response = await fetch(source, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(300_000) });
  // Oslo's case site sends a file to its error or login page: closed to the public, or asked for too many of late.
  if (response.redirected && /\/(feil|logginn)\.asp/i.test(response.url))
    throw new Error(`${new URL(source).host} won't give out this file: it isn't public, or the site has had enough of us for now (after a dozen files or so). Go on with what you have, and try it once more in ten minutes`);
  if (!response.ok) {
    const copy = [404, 410].includes(response.status) ? await archivedCopy(source) : undefined;
    throw new Error(`${new URL(source).host} answered ${response.status} for ${source}${copy ? `; the Internet Archive has a copy, which may be opened and be the source: ${copy}` : ""}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get("content-type") ?? "";
  if (/text\/html/.test(type) || bytes.subarray(0, 64).toString().trimStart().startsWith("<"))
    throw new Error(`${source} is a web page, not a PDF or image: find the file's own link (read it with --links)`);
  // The kind by its bytes when the address doesn't say.
  const kind = bytes.subarray(0, 4).toString("latin1") === "%PDF" ? ".pdf" : ext || ".img";
  const named = ext ? file : `${file}${kind}`;
  writeFileSync(named, bytes);
  if (named !== file) writeFileSync(file, bytes);
  return named;
}

type Mupdf = typeof import("mupdf");
let mupdfModule: Promise<Mupdf> | undefined;
const mupdf = () => {
  // Its warnings about a drawing's fonts, by the hundred, aren't the agent's.
  (globalThis as Record<string, unknown>)["$libmupdf_wasm_Module"] ??= { print: () => {}, printErr: () => {} };
  return (mupdfModule ??= import("mupdf"));
};

const isPdf = (file: string) => readFileSync(file).subarray(0, 4).toString("latin1") === "%PDF";

async function openPdf(file: string) {
  const m = await mupdf();
  return { m, doc: m.Document.openDocument(readFileSync(file), "application/pdf") };
}

// --------------------------------------------------------------- plans

/** Where a plankart's printed grid puts it: its pixels to easting and northing, in each projection it could be. */
type Georef = { transform: Transform; projections: string[]; labels: number; error: number };

/** A plan drawing as rendered: its page, in pixels, and its printed grid if it has one. */
export type Plan = {
  id: string;
  source: string;
  page: number;
  /** Its pages, when a PDF. */
  pages: number;
  png: string;
  width: number;
  height: number;
  /** Rendered at, for a PDF. */
  dpi?: number;
  georef?: Georef;
};

/**
 * A drawing fetched and rendered: a PDF's page (the first unless `page`)
 * at a resolution that keeps the sheet under ~7000 pixels a side, an image
 * as it is. A PDF's printed grid, if it has one, is read from its text.
 * Kept by source and page.
 */
export async function loadPlan(address: string, page?: number): Promise<Plan> {
  // A link to a PDF's page ("…/plan.pdf#page=59") opens that page.
  const fragment = /#page=(\d+)/i.exec(address);
  const source = address.replace(/#.*$/, "");
  page ??= fragment ? Number(fragment[1]) : 1;
  const id = hash(`${source}#${page}`);
  const dir = join(plansDir, id);
  const metaFile = join(dir, "plan.json");
  if (existsSync(metaFile)) {
    const meta = JSON.parse(readFileSync(metaFile, "utf8")) as Plan;
    if (existsSync(meta.png)) return meta;
  }
  const file = await sourceFile(source);
  mkdirSync(dir, { recursive: true });
  const png = join(dir, "page.png");
  if (!isPdf(file)) {
    await sharp(file).rotate().png().toFile(png);
    const meta = await sharp(png).metadata();
    const plan: Plan = { id, source, page: 1, pages: 1, png, width: meta.width!, height: meta.height! };
    writeFileSync(metaFile, JSON.stringify(plan));
    return plan;
  }
  const { m, doc } = await openPdf(file);
  const pages = doc.countPages();
  if (page < 1 || page > pages) throw new Error(`${source} has ${pages} pages; there's no page ${page}`);
  const pdfPage = doc.loadPage(page - 1);
  const [x0, y0, x1, y1] = pdfPage.getBounds();
  const dpi = Math.max(40, Math.min(200, Math.floor((7000 * 72) / Math.max(x1 - x0, y1 - y0))));
  const scale = dpi / 72;
  const pixmap = pdfPage.toPixmap(m.Matrix.scale(scale, scale), m.ColorSpace.DeviceRGB, false, true);
  writeFileSync(png, pixmap.asPNG());
  // Its texts where they stand, in the rendered pixels.
  const structured = JSON.parse(pdfPage.toStructuredText("preserve-whitespace").asJSON()) as {
    blocks: { lines?: { text: string; bbox: { x: number; y: number; w: number; h: number } }[] }[];
  };
  const labels: Label[] = structured.blocks.flatMap((block) =>
    (block.lines ?? []).map((line) => ({
      text: line.text,
      x: (line.bbox.x - x0) * scale,
      y: (line.bbox.y - y0) * scale,
      w: line.bbox.w * scale,
      h: line.bbox.h * scale,
    })),
  );
  const plan: Plan = { id, source, page, pages, png, width: pixmap.getWidth(), height: pixmap.getHeight(), dpi };
  const grid = gridPlacing(labels, plan);
  if (grid) plan.georef = { transform: grid.transform, projections: grid.projections, labels: grid.used, error: grid.error };
  writeFileSync(metaFile, JSON.stringify(plan));
  return plan;
}

/** A PDF's pages: their sizes, and the lines holding any of `words` (all pages' first lines without). */
export async function planPages(source: string, words: string[] = []): Promise<string> {
  const file = await sourceFile(source.replace(/#.*$/, ""));
  if (!isPdf(file)) return `${source} is an image: one page`;
  const { doc } = await openPdf(file);
  const pages = doc.countPages();
  const out = [`${source}: ${pages} pages`];
  const wanted = words.map((word) => word.toLocaleLowerCase("nb"));
  for (let i = 0; i < pages; i++) {
    const page = doc.loadPage(i);
    const [x0, y0, x1, y1] = page.getBounds();
    const size = `${Math.round(((x1 - x0) / 72) * 25.4)}×${Math.round(((y1 - y0) / 72) * 25.4)} mm`;
    const lines = page
      .toStructuredText("preserve-whitespace")
      .asText()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (wanted.length) {
      // An average, a paragraph and a detail aren't a section: gjennomsnitt, avsnitt, utsnitt.
      const said = (line: string) => line.toLocaleLowerCase("nb").replace(/(gjennom|av|ut)snitt\w*/g, "");
      const hits = lines.filter((line) => wanted.some((word) => said(line).includes(word)));
      if (hits.length) out.push(`  page ${i + 1} (${size}): ${hits.slice(0, 4).map((line) => line.slice(0, 100)).join(" | ")}`);
    } else if (i < 60) out.push(`  page ${i + 1} (${size}): ${lines.slice(0, 2).join(" | ").slice(0, 110) || "(no text: a picture or a map)"}`);
  }
  if (wanted.length && out.length === 1) out.push("  No page's text holds those words. A drawing's lettering is often outlines, no text: look through the pages with --pages --out <png>");
  return out.join("\n");
}

/** A PDF page's text, as it reads (pages 1–3 when none is named), for what `read` can't open. */
export async function planText(source: string, page?: number): Promise<string> {
  const fragment = /#page=(\d+)/i.exec(source);
  const file = await sourceFile(source.replace(/#.*$/, ""));
  if (!isPdf(file)) return `${source} is an image: it has no text to read`;
  const { doc } = await openPdf(file);
  const count = doc.countPages();
  const first = page ?? (fragment ? Number(fragment[1]) : 1);
  const last = page || fragment ? first : Math.min(count, 3);
  const out: string[] = [];
  for (let i = first; i <= last && i <= count; i++)
    out.push(`--- page ${i} of ${count}\n${doc.loadPage(i - 1).toStructuredText("preserve-whitespace").asText().trim()}`);
  if (last < count && last !== first) out.push(`[pages ${first}–${last} of ${count}; --page N for another, --find <words> for which]`);
  return out.join("\n\n");
}

/** Small pictures of a PDF's pages, a dozen to a sheet, numbered, to find the maps among them. */
export async function planThumbnails(source: string, first = 1, out: string): Promise<string> {
  const file = await sourceFile(source.replace(/#.*$/, ""));
  const { m, doc } = await openPdf(file);
  const pages = doc.countPages();
  const cell = { w: 300, h: 300 };
  const tiles: OverlayOptions[] = [];
  const last = Math.min(pages, first + 11);
  for (let i = first; i <= last; i++) {
    const page = doc.loadPage(i - 1);
    const [x0, y0, x1, y1] = page.getBounds();
    const scale = Math.min((cell.w - 10) / (x1 - x0), (cell.h - 30) / (y1 - y0));
    const pixmap = page.toPixmap(m.Matrix.scale(scale, scale), m.ColorSpace.DeviceRGB, false, true);
    const k = i - first;
    tiles.push({ input: Buffer.from(pixmap.asPNG()), left: (k % 4) * cell.w + 5, top: Math.floor(k / 4) * cell.h + 25 });
    tiles.push({
      input: svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${cell.w}" height="24">${text(6, 17, `page ${i}`, 14, "#111")}</svg>`),
      left: (k % 4) * cell.w,
      top: Math.floor(k / 4) * cell.h,
    });
  }
  const rows = Math.ceil((last - first + 1) / 4);
  await sharp({ create: { width: cell.w * 4, height: cell.h * rows, channels: 3, background: "#e5e7eb" } })
    .composite(tiles)
    .png()
    .toFile(out);
  return `${out}  (pages ${first}–${last} of ${pages}${last < pages ? `; --from ${last + 1} for the next` : ""})`;
}

// --------------------------------------------------------------- grids

/** A step between grid lines, in source units, that comes out near `target` screen pixels apart. */
function niceStep(sourcePerScreen: number, target = 100) {
  const raw = sourcePerScreen * target;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * power >= raw * 0.75) return m * power;
  return 10 * power;
}

/** A labelled grid over a `width` × `height` picture showing source pixels x0..x1, y0..y1. */
function gridSvg(width: number, height: number, [x0, y0, x1, y1]: [number, number, number, number]) {
  const sx = width / (x1 - x0);
  const sy = height / (y1 - y0);
  const step = niceStep(1 / sx);
  const minor = step / 5;
  const parts: string[] = [];
  const line = (a: number, b: number, c: number, d: number, major: boolean) =>
    `<line x1="${a.toFixed(1)}" y1="${b.toFixed(1)}" x2="${c.toFixed(1)}" y2="${d.toFixed(1)}" stroke="#0b3d91" stroke-opacity="${major ? 0.5 : 0.25}" stroke-width="${major ? 1 : 0.6}"/>`;
  const label = (x: number, y: number, value: number, anchor = "start") =>
    `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="IBM Plex Sans" font-size="11" font-weight="600" fill="#0b3d91" stroke="#fff" stroke-width="3" paint-order="stroke" text-anchor="${anchor}">${Math.round(value)}</text>`;
  for (let v = Math.ceil(x0 / minor) * minor; v <= x1; v += minor) {
    const x = (v - x0) * sx;
    if (Math.abs(v / step - Math.round(v / step)) < 1e-6) parts.push(line(x, 0, x, height, true), label(x + 2, 12, v), label(x + 2, height - 3, v));
    else parts.push(line(x, 0, x, 7, false), line(x, height - 7, x, height, false));
  }
  for (let v = Math.ceil(y0 / minor) * minor; v <= y1; v += minor) {
    const y = (v - y0) * sy;
    if (Math.abs(v / step - Math.round(v / step)) < 1e-6) parts.push(line(0, y, width, y, true), label(2, y - 2, v), label(width - 2, y - 2, v, "end"));
    else parts.push(line(0, y, 7, y, false), line(width - 7, y, width, y, false));
  }
  return { svg: parts.join(""), step };
}

/**
 * A plan drawing to look at: the page, or the part `crop` names (in the
 * drawing's pixels), fitted into about 1400 × 1000 with a grid labelled in
 * the drawing's own pixels, which is what spots on it are named by.
 */
export async function planView(plan: Plan, out: string, crop?: [number, number, number, number]) {
  const [x0, y0, x1, y1] = crop
    ? [Math.max(0, crop[0]), Math.max(0, crop[1]), Math.min(plan.width, crop[2]), Math.min(plan.height, crop[3])]
    : [0, 0, plan.width, plan.height];
  if (x1 - x0 < 10 || y1 - y0 < 10) throw new Error(`--crop ${crop?.join(",")} is outside the drawing (${plan.width}×${plan.height})`);
  const scale = Math.min(1400 / (x1 - x0), 1000 / (y1 - y0), 4);
  const width = Math.round((x1 - x0) * scale);
  const height = Math.round((y1 - y0) * scale);
  const view = await sharp(plan.png, { limitInputPixels: false })
    .extract({ left: Math.round(x0), top: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) })
    .resize(width, height)
    .png()
    .toBuffer();
  const grid = gridSvg(width, height, [x0, y0, x1, y1]);
  mkdirSync(dirname(out), { recursive: true });
  await sharp(view)
    .composite([{ input: svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${grid.svg}</svg>`), left: 0, top: 0 }])
    .png()
    .toFile(out);
  return { out, step: grid.step, shown: [x0, y0, x1, y1].map(Math.round), scale };
}

/** Whether a page came out with nothing on it: an empty one, or one in a form that can't be rendered. */
export async function isBlank(plan: Plan): Promise<boolean> {
  const { channels } = await sharp(plan.png, { limitInputPixels: false }).resize(400, 400, { fit: "fill" }).removeAlpha().stats();
  return channels.every(({ stdev }) => stdev < 0.6);
}

/** The inks near spots on a drawing (its pixels): the colours an `ink` could follow, most first. */
export async function inksAt(plan: Plan, spots: XY[], radius = 6): Promise<string[]> {
  const { data, info } = await sharp(plan.png, { limitInputPixels: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return spots.map(([x, y]) => {
    const counts = new Map<string, number>();
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        const px = Math.round(x + dx);
        const py = Math.round(y + dy);
        if (px < 0 || py < 0 || px >= info.width || py >= info.height) continue;
        const i = (py * info.width + px) * 3;
        const rgb = [data[i], data[i + 1], data[i + 2]];
        if (rgb.every((v) => v > 235)) continue;
        // Binned, so a line's anti-aliased edge counts with it.
        const key = rgb.map((v) => Math.min(255, Math.round(v / 16) * 16).toString(16).padStart(2, "0")).join("");
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4);
    return `${x},${y}: ${top.map(([hex, n]) => `#${hex} (${n})`).join(", ") || "white"}`;
  });
}

// ----------------------------------------------------------------- maps

/** A map view's frame, kept beside its picture, so spots read off its grid become coordinates. */
type MapFrame = { kind: "map"; frame: Frame; width: number; height: number };

/** A map view's pixel to `[lat, lng]`. */
export function mapPoint(frame: Frame, [px, py]: XY): Point {
  const size = 256 * 2 ** frame.zoom * frame.scale;
  const x = (px + frame.left) / size;
  const y = (py + frame.top) / size;
  return [(Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, x * 360 - 180];
}

function metresPerPixel(frame: Frame) {
  return pathLength([mapPoint(frame, [0, 0]), mapPoint(frame, [100, 0])]) / 100;
}

function scaleBar(frame: Frame, width: number, height: number) {
  const mpp = metresPerPixel(frame);
  const target = mpp * 150;
  const power = 10 ** Math.floor(Math.log10(target));
  const metres = [1, 2, 5, 10].map((m) => m * power).filter((m) => m <= target).at(-1) ?? power;
  const px = metres / mpp;
  const x = width - px - 24;
  const y = height - 22;
  return `<rect x="${x - 6}" y="${y - 16}" width="${px + 12}" height="26" fill="#fff" fill-opacity="0.85"/><line x1="${x}" y1="${y}" x2="${x + px}" y2="${y}" stroke="#111" stroke-width="3"/>${text(x, y - 4, formatLength(metres), 11, "#111")}`;
}

/**
 * Kartverket's map around places (their box, padded by `km`) or a spot,
 * 1200 × 900 with a grid labelled in its pixels, its frame kept beside it
 * (`<out>.json`) for points read off it.
 */
export async function mapView(points: Point[], out: string, { km = 1, maxZoom = 18 } = {}) {
  const [s, w, n, e] = boxAround(points, km).split(",").map(Number);
  const width = 1200;
  const height = 900;
  const frame = frameFor([[s, w], [n, e]], width, height, maxZoom, 0.000012, 0);
  const base = await baseMap(frame);
  const grid = gridSvg(width, height, [0, 0, width, height]);
  mkdirSync(dirname(out), { recursive: true });
  await sharp(base)
    .composite([{ input: svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${grid.svg}${scaleBar(frame, width, height)}</svg>`), left: 0, top: 0 }])
    .png()
    .toFile(out);
  const sidecar: MapFrame = { kind: "map", frame, width, height };
  writeFileSync(`${out}.json`, JSON.stringify(sidecar));
  return { out, metresPer100: metresPerPixel(frame) * 100, zoom: frame.zoom + Math.log2(frame.scale) };
}

function readMap(file: string): MapFrame {
  try {
    return JSON.parse(readFileSync(`${file}.json`, "utf8")) as MapFrame;
  } catch {
    throw new Error(`${file} isn't a map view (make one with: map <place>)`);
  }
}

// --------------------------------------------------------- properties

/**
 * Rings (`[lat, lng]`) joined into one outline: filled side by side on a
 * grid of about a metre (finer for small ones), slivers between them
 * closed, the largest patch traced round.
 */
export function joinRings(rings: Point[][]): { ring: Point[] } {
  const all = rings.flat();
  const plane = localPlane([all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length]);
  const flat = rings.map((ring) => ring.map(plane.to));
  const xs = flat.flat().map((p) => p[0]);
  const ys = flat.flat().map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const cell = Math.max(0.25, Math.max(maxX - minX, maxY - minY) / 1500);
  const width = Math.ceil((maxX - minX) / cell) + 4;
  const height = Math.ceil((maxY - minY) / cell) + 4;
  const toPx = ([x, y]: XY): XY => [(x - minX) / cell + 2, (maxY - y) / cell + 2];
  const mask = closeMask(fillRings(flat.map((ring) => ring.map(toPx)), width, height), 1);
  // Seeds on every patch, so the largest is among them.
  const seeds: XY[] = [];
  for (let i = 0; i < mask.data.length; i += 37) if (mask.data[i]) seeds.push([i % width, Math.floor(i / width)]);
  const outline = inkOutline(mask, seeds) ?? flat[0].map(toPx);
  const back = ([px, py]: XY): Point => plane.from([(px - 2) * cell + minX, maxY - (py - 2) * cell]);
  return { ring: thin([...outline, outline[0]], 0.7).slice(0, -1).map(back) };
}

// --------------------------------------------------------- the drawing

/** OpenStreetMap's features of a kind, for an ink to be fitted to. */
const matchFilters: Record<PlanMatch["osm"], string> = {
  rail: `way["railway"~"^(rail|subway|light_rail|tram|narrow_gauge)$"]`,
  road: `way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|motorway_link|trunk_link|primary_link|secondary_link)$"]`,
  "main-road": `way["highway"~"^(motorway|trunk|primary|secondary|motorway_link|trunk_link)$"]`,
  water: `(way["natural"="coastline"];way["natural"="water"];way["waterway"="riverbank"];rel["natural"="water"];)->.w;way(r.w);`,
  building: `way["building"]`,
};

async function osmLines(kind: PlanMatch["osm"], [s, w, n, e]: number[]): Promise<Point[][]> {
  const box = [s, w, n, e].map((v) => v.toFixed(5)).join(",");
  const filter = matchFilters[kind];
  const query =
    kind === "water"
      ? `[out:json][timeout:150];(way["natural"="coastline"](${box});way["natural"="water"](${box});way["waterway"="riverbank"](${box});rel["natural"="water"](${box});)->.w;(.w;way(r.w););out geom;`
      : `[out:json][timeout:150];(${filter}(${box}););out geom;`;
  const elements = (await overpass(query)) as unknown as { type: string; geometry?: { lat: number; lon: number }[] }[];
  return elements.flatMap((element) =>
    element.type === "way" && element.geometry ? [element.geometry.map((p): Point => [p.lat, p.lon])] : [],
  );
}

/** A plan's pixels to the plane, by its printed grid in a projection. */
function gridToPlane(plan: Plan, georef: Georef, projection: string, plane: Plane): Transform {
  const grid: XY[] = [];
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) grid.push([(plan.width * i) / 4, (plan.height * j) / 4]);
  const pairs = grid.map((u) => ({ u, x: plane.to(unproject(projections[projection], applyTransform(georef.transform, u))) }));
  return fitTransform(pairs, "affine")!;
}

export type PlanFit = {
  plan: Plan;
  /** The part of the page shown on the map. */
  crop?: [number, number, number, number];
  transform: Transform;
  /** How it was put on the map, for the agent. */
  report: string[];
  /** For the moderator: how it was placed, in a phrase. */
  how: string;
  /** The worst misfit of its control points (or its grid), in metres. */
  misfit: number;
  places: FoundPlace[];
};

/** The facts a fit uses: the project's place, for names and for which projection a grid is in. */
type Facts = { city: string; kind: LineKind };

/** Where a control point is, on the map. */
async function controlPoint(said: PlanControl, facts: Facts, folder: string): Promise<{ point: Point; said: string; place?: FoundPlace } | { error: string }> {
  const control = said as Exclude<PlanControl, { grid: string }>;
  if ("point" in control) return { point: control.point, said: control.point.join(", ") };
  // As a file has it ("ntm10": [e, n]), or read already.
  const grid = "grid" in said ? said : gridControl(said as unknown as Record<string, unknown>);
  if (grid && "grid" in grid) {
    const projection = projections[grid.grid];
    return projection ? { point: unproject(projection, grid.en), said: `${grid.grid} ${grid.en.join(", ")}` } : { error: `Knows no grid "${grid.grid}": utm32, utm33, utm35 or ntm5–ntm30` };
  }
  if (!["place", "address", "map"].some((key) => key in control)) return { error: `pair "at" with "place", "address", "map" and "px", "point", or the plan's own grid: "ntm10": [east, north]` };
  if ("place" in control) {
    const found = await findPlace(control.place, { kind: facts.kind, city: facts.city });
    if ("error" in found) return found;
    return { point: found.point, said: `${found.found} (${found.detail ?? ""})`, place: found };
  }
  if ("address" in control) {
    const found = await locateAddress(control.address);
    if (typeof found === "string") return { error: found };
    return { point: found.point, said: found.name, place: { asked: control.address, found: found.name, point: found.point } };
  }
  const file = resolvePath(control.map, folder);
  const { frame } = readMap(file);
  return { point: mapPoint(frame, control.px), said: `${basename(file)} at ${control.px.join(", ")}` };
}

const resolvePath = (file: string, folder: string) => (isAbsolute(file) || /^https?:/.test(file) ? file : resolve(folder, file));

/**
 * A plan drawing put on the map: by its printed grid when it has one (and
 * no control points are given), else fitted to its control points; then,
 * for each `match`, its pixels of an ink pulled onto OpenStreetMap's
 * features of that kind.
 */
export async function fitPlan(piece: Extract<PlanPiece, { plan: string }>, facts: Facts, folder: string, plane?: Plane): Promise<(PlanFit & { plane: Plane }) | { error: string }> {
  let plan: Plan;
  try {
    plan = await loadPlan(resolvePath(piece.plan, folder), piece.page);
  } catch (error) {
    return { error: (error as Error).message };
  }
  const report: string[] = [];
  const places: FoundPlace[] = [];
  const controls = piece.control ?? [];
  const resolved = await Promise.all(controls.map((control) => controlPoint(control, facts, folder)));
  for (const [i, found] of resolved.entries()) if ("error" in found) return { error: `Control point ${i + 1}: ${found.error}` };
  const points = resolved as { point: Point; said: string; place?: FoundPlace }[];
  for (const found of points) if (found.place) places.push(found.place);
  let transform: Transform | null = null;
  let misfit = 0;
  let how: string;
  let anchors: Pair[] = [];
  if (!controls.length) {
    if (!plan.georef)
      return { error: `${piece.plan} prints no coordinate grid that could be read; pair spots on it with places, a map view, or the grid numbers you can read on it ("control": [{ "at": [x, y], "ntm10": [east, north] }, …])` };
    // The projection: the one named, else the one that puts it in the project's place.
    const centre: XY = [plan.width / 2, plan.height / 2];
    let chosen = plan.georef.projections[0];
    if (plan.georef.projections.length > 1) {
      for (const name of plan.georef.projections) {
        const at = unproject(projections[name], applyTransform(plan.georef.transform, centre));
        const region = await regionAt(at);
        if (region && [region.municipality, region.county].includes(facts.city)) {
          chosen = name;
          break;
        }
      }
    }
    const at = unproject(projections[chosen], applyTransform(plan.georef.transform, centre));
    plane ??= localPlane(at);
    transform = gridToPlane(plan, plan.georef, chosen, plane);
    misfit = plan.georef.error;
    how = `etter sitt trykte koordinatnett (${chosen})`;
    report.push(
      `Placed by its printed grid: ${plan.georef.labels} coordinates read (${chosen}${plan.georef.projections.length > 1 ? `, of ${plan.georef.projections.slice(0, 3).join("/")}${plan.georef.projections.length > 3 ? "…" : ""}, by where it lands` : ""}), ${transformScale(transform).toFixed(3)} m per pixel, turned ${transformRotation(transform).toFixed(1)}°`,
    );
  } else {
    if (controls.length < 2) return { error: `"control" needs two points at least (four, spread out, to check each other)` };
    plane ??= localPlane([
      points.reduce((sum, c) => sum + c.point[0], 0) / points.length,
      points.reduce((sum, c) => sum + c.point[1], 0) / points.length,
    ]);
    const pairs: Pair[] = controls.map((control, i) => ({ u: control.at, x: plane!.to(points[i].point) }));
    const fit = robustFit(pairs, piece.transform ?? "similarity", 30);
    if (!fit.transform) return { error: "The control points don't fix the drawing: are two of them the same spot?" };
    transform = fit.transform;
    const errors = residuals(transform, pairs);
    misfit = Math.max(...fit.kept.map((i) => errors[i]));
    anchors = fit.kept.map((i) => pairs[i]);
    how = `etter ${fit.kept.length} kontrollpunkter`;
    report.push(
      `Fitted to ${fit.kept.length} of ${pairs.length} control points (${transform.kind}): ${transformScale(transform).toFixed(3)} m per pixel, turned ${transformRotation(transform).toFixed(1)}°`,
      ...controls.map(
        (control, i) =>
          `  ${fit.kept.includes(i) ? " " : "✗"} [${control.at.join(", ")}] → ${points[i].said}: off by ${formatLength(errors[i])}${fit.kept.includes(i) ? "" : " (left out: it disagrees with the rest)"}`,
      ),
    );
    if (fit.kept.length === 2) report.push("  Two points fix it exactly but can't check each other: add two more, spread out");
  }
  // Pulled onto OSM's features where an ink shows them.
  for (const match of piece.match ?? []) {
    const colour = parseColour(match.ink);
    if (!colour) return { error: `"ink" is a colour, "#b49650"` };
    const { data, info } = await sharp(plan.png, { limitInputPixels: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const mask = inkMask(data, info.width, info.height, colour, match.tolerance ?? 45);
    const on: XY[] = [];
    const [cx0, cy0, cx1, cy1] = piece.crop ?? [0, 0, plan.width, plan.height];
    // The ink's edges: a line's own pixels, a filled area's (water's) outline, which is what OSM draws.
    const set = (x: number, y: number) => x >= 0 && y >= 0 && x < mask.width && y < mask.height && mask.data[y * mask.width + x] === 1;
    for (let i = 0; i < mask.data.length; i++) {
      if (!mask.data[i]) continue;
      const x = i % mask.width;
      const y = Math.floor(i / mask.width);
      if (x < cx0 || x >= cx1 || y < cy0 || y >= cy1) continue;
      if (!set(x + 1, y) || !set(x - 1, y) || !set(x, y + 1) || !set(x, y - 1)) on.push([x, y]);
    }
    if (on.length < 50) {
      report.push(`  ${match.ink}: hardly on the drawing (${on.length} pixels); check its colour with inks`);
      continue;
    }
    const stride = Math.max(1, Math.floor(on.length / 5000));
    const samples = on.filter((_, i) => i % stride === 0);
    const corners = ([[cx0, cy0], [cx1, cy0], [cx0, cy1], [cx1, cy1]] as XY[]).map((c) => plane!.from(applyTransform(transform!, c)));
    const pad = 0.01;
    const box = [
      Math.min(...corners.map((c) => c[0])) - pad,
      Math.min(...corners.map((c) => c[1])) - pad * 2,
      Math.max(...corners.map((c) => c[0])) + pad,
      Math.max(...corners.map((c) => c[1])) + pad * 2,
    ];
    let lines: Point[][];
    try {
      lines = await osmLines(match.osm, box);
    } catch (error) {
      report.push(`  ${match.ink} ↔ OSM ${match.osm}: ${(error as Error).message}`);
      continue;
    }
    const refined = refineTransform(transform, samples, nearestOnLines(lines.map((line) => line.map(plane!.to))), anchors, {
      reach: Math.max(300, misfit * 2.5),
    });
    // Close, for the drawing's detail: within 40 m, or two of its pixels on a coarse overview.
    const fits = refined.matched >= 60 && refined.median <= Math.max(40, 2 * transformScale(refined.transform));
    report.push(
      `  ${match.ink} ↔ OSM's ${match.osm}: ${refined.matched} of its ${samples.length} pixels on them, ${Math.round(refined.median)} m apart at the middle; the drawing moved ${formatLength(refined.moved)}${fits ? "" : " — no good match, so kept as it was: is that ink this kind of feature?"}`,
    );
    if (fits) {
      transform = refined.transform;
      how += `, rettet inn etter OpenStreetMaps ${{ rail: "jernbane", road: "veier", "main-road": "hovedveier", water: "strandlinje", building: "bygninger" }[match.osm]}`;
      // Placed by the ink now: its spread is the misfit, the control points only brought it near.
      misfit = Math.max(10, Math.round(refined.median * 2));
      if (anchors.length) {
        const after = residuals(transform, anchors);
        report.push(`  the control points now lie ${after.map((d) => formatLength(d)).join(", ")} from where the drawing puts them (a name's point is rough; the ink placed it)`);
      }
    }
  }
  return { plan, crop: piece.crop, transform, report, how, misfit, places, plane };
}

/**
 * A piece's line or area on its drawing, in its pixels: as given, along an
 * ink, or an ink's patch. What was followed pixel by pixel comes smoothed
 * (`traced`), what was given as spots stays as it was.
 */
export async function tracePixels(
  piece: Extract<PlanPiece, { plan: string }>,
  png: string,
): Promise<{ shape: "line" | "area"; pixels: XY[]; traced?: boolean } | { error: string }> {
  const shape = piece.area || piece.fill ? "area" : "line";
  const given = piece.line ?? piece.area ?? piece.fill ?? [];
  if (!piece.ink) return { shape, pixels: given };
  const colour = parseColour(piece.ink);
  if (!colour) return { error: `"ink" is a colour, "#e3000f"` };
  if (piece.fill) {
    // On at most ~2000 pixels a side, the patch's dividing lines (outlines, text) closed over.
    const meta = await sharp(png, { limitInputPixels: false }).metadata();
    const shrink = Math.min(1, 2000 / Math.max(meta.width!, meta.height!));
    const { data, info } = await sharp(png, { limitInputPixels: false })
      .resize(Math.round(meta.width! * shrink), Math.round(meta.height! * shrink), { kernel: "nearest" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const mask = closeMask(inkMask(data, info.width, info.height, colour, piece.tolerance ?? 60), 2);
    const outline = inkOutline(mask, piece.fill.map(([x, y]): XY => [x * shrink, y * shrink]));
    if (!outline) return { error: `No ${piece.ink} at the "fill" spots; check the colour with inks` };
    // The outline's pixel staircase smoothed, its corners kept roughly.
    const smooth = smoothPath(outline, 1, { passes: 1, closed: true });
    return { shape: "area", pixels: smooth.map(([x, y]): XY => [(x + 0.5) / shrink, (y + 0.5) / shrink]), traced: true };
  }
  const { data, info } = await sharp(png, { limitInputPixels: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const mask = inkMask(data, info.width, info.height, colour, piece.tolerance ?? 60);
  if (piece.area) return { shape, pixels: given };
  const path = followInk(mask, given);
  // Smoothed over about a line's width either side: a thick or blurred line's wobble goes.
  const width = Math.max(2, Math.min(10, inkWidth(mask, path)));
  return { shape, pixels: smoothPath(path, width, { passes: 3 }), traced: true };
}

/** How wide an ink's line is, in pixels: twice its median depth along a path on it. */
function inkWidth(mask: { data: Uint8Array; width: number; height: number }, path: XY[]) {
  const depths: number[] = [];
  for (const [x, y] of path.filter((_, i) => i % 5 === 0)) {
    if (!mask.data[y * mask.width + x]) continue;
    let d = 0;
    while (d < 30) {
      d++;
      const off = [[d, 0], [-d, 0], [0, d], [0, -d]].some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        return nx < 0 || ny < 0 || nx >= mask.width || ny >= mask.height || !mask.data[ny * mask.width + nx];
      });
      if (off) break;
    }
    depths.push(d);
  }
  if (!depths.length) return 2;
  return 2 * depths.sort((a, b) => a - b)[Math.floor(depths.length / 2)];
}

export type PlanDrawing = { drawing: Drawing; report: string[]; overlay: string };

/**
 * The line or area a `plan` drawing names, built: each piece on its
 * drawing (fitted, traced, carried onto the map) or on a map view, joined
 * end to end in order. With the overlay picture: the drawings laid over
 * Kartverket's map, darkening it where they have ink, the result on top.
 */
export async function resolvePlanDrawing(
  pieces: PlanPiece[],
  facts: Facts & { title: string },
  folder: string,
): Promise<PlanDrawing | { error: string }> {
  const report: string[] = [];
  const hows: string[] = [];
  const sources: string[] = [];
  const places: FoundPlace[] = [];
  const fits: (PlanFit & { plane: Plane })[] = [];
  let plane: Plane | undefined;
  let shape: "line" | "area" = "line";
  let points: Point[] = [];
  let worst = 0;
  for (const [index, piece] of pieces.entries()) {
    const label = pieces.length > 1 ? `Piece ${index + 1}: ` : "";
    let piecePoints: Point[];
    if ("map" in piece) {
      const file = resolvePath(piece.map, folder);
      let frame: Frame;
      try {
        frame = readMap(file).frame;
      } catch (error) {
        return { error: `${label}${(error as Error).message}` };
      }
      const given = piece.line ?? piece.area ?? [];
      shape = piece.area ? "area" : "line";
      piecePoints = given.map((p) => mapPoint(frame, p));
      hows.push("tegnet på kartet");
      report.push(`${label}${given.length} points on ${basename(file)} (${metresPerPixel(frame).toFixed(1)} m per pixel)`);
    } else {
      const fit = await fitPlan(piece, facts, folder, plane);
      if ("error" in fit) return { error: `${label}${fit.error}` };
      plane ??= fit.plane;
      fits.push(fit);
      places.push(...fit.places);
      report.push(...fit.report.map((line, i) => (i ? line : `${label}${line}`)));
      const traced = await tracePixels(piece, fit.plan.png);
      if ("error" in traced) return { error: `${label}${traced.error}` };
      shape = traced.shape;
      // Thinned on the drawing: within a pixel's worth or a metre and a half, whichever is more.
      const tolerance = Math.max(traced.traced ? 0.6 : 0.3, 1.5 / Math.max(0.01, transformScale(fit.transform)));
      const pixels = traced.shape === "area" ? thin([...traced.pixels, traced.pixels[0]], tolerance).slice(0, -1) : thin(traced.pixels, tolerance);
      piecePoints = pixels.map((u) => fit.plane.from(applyTransform(fit.transform, u)));
      worst = Math.max(worst, fit.misfit);
      hows.push(fit.how);
      sources.push(`${/^https?:/.test(fit.plan.source) ? new URL(fit.plan.source).host : basename(fit.plan.source)}${fit.plan.pages > 1 ? ` s. ${fit.plan.page}` : ""}`);
      if (piece.ink && traced.shape === "line" && traced.pixels.length < 2) report.push(`${label}The ink was followed nowhere: check "line" lies on it`);
    }
    if (piecePoints.length < 2) return { error: `${label}"line" lists two spots at least, "area" three` };
    if (points.length && shape === "line") {
      // Joined end to end, whichever way round the piece was traced.
      const [a, b] = [piecePoints[0], piecePoints.at(-1)!];
      const end = points.at(-1)!;
      if (pathLength([end, b]) < pathLength([end, a])) piecePoints.reverse();
      // Where the pieces overlap, the new one starts where the last ended.
      let nearest = 0;
      piecePoints.forEach((point, i) => {
        if (pathLength([end, point]) < pathLength([end, piecePoints[nearest]])) nearest = i;
      });
      if (nearest > 0 && nearest < piecePoints.length - 1 && pathLength([end, piecePoints[nearest]]) < 300) piecePoints = piecePoints.slice(nearest);
      const gap = pathLength([end, piecePoints[0]]);
      report.push(`  joined to the piece before ${gap < 5 ? "end to end" : `across ${formatLength(gap)}`}`);
      if (gap > 300) report.push(`  — a gap that large is a misfit: check the pieces' ends`);
    }
    points = shape === "area" && points.length ? points : [...points, ...piecePoints];
  }
  const rounded = points.map(([lat, lng]): Point => [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6]);
  const size = shape === "line" ? pathLength(rounded) : 0;
  const part: DrawingPart = {
    kind: fits.length ? "plan" : "map",
    names: sources.length ? sources : ["Kartverkets kart"],
    refs: [],
    size,
    ids: [],
    named: false,
  };
  const how = [...new Set(hows)].join("; ");
  const drawing: Drawing = {
    shape,
    points: rounded,
    method: "plan",
    parts: [part],
    gap: 0,
    leftOut: 0,
    places,
    notes: [
      fits.length
        ? `Tegnet etter ${sources.join(", ")}, lagt på kartet ${how}${worst ? ` (avvik opptil ${formatLength(worst)})` : ""}`
        : "Tegnet på kartet etter kildene",
    ],
    misfit: fits.length ? worst : undefined,
  };
  const overlay = await renderOverlay(drawing, fits, facts.title, folder);
  return { drawing, report, overlay };
}

/** The drawings laid over Kartverket's map, multiplied in (white goes, ink darkens), and the result in pink. */
async function renderOverlay(drawing: Drawing, fits: (PlanFit & { plane: Plane })[], title: string, folder: string): Promise<string> {
  const width = 1200;
  const height = 900;
  const frame = frameFor(drawing.points, width, height, 18, 0.000012, 38);
  const base = await baseMap(frame);
  const layers: OverlayOptions[] = [];
  for (const fit of fits) {
    const { plan } = fit;
    const [x0, y0, x1, y1] = fit.crop ?? [0, 0, plan.width, plan.height];
    const [cw0, ch0] = [Math.round(x1 - x0), Math.round(y1 - y0)];
    // Shrunk first, so the warp works on about the map's own resolution.
    const toMap = (u: XY) => pixelIn(frame, fit.plane.from(applyTransform(fit.transform, u)));
    const [o, ex, ey] = ([[x0, y0], [x1, y0], [x0, y1]] as XY[]).map(toMap);
    const across = Math.hypot(ex[0] - o[0], ex[1] - o[1]);
    const shrink = Math.min(1, (across * 1.5) / cw0);
    const w = Math.max(1, Math.round(cw0 * shrink));
    const h = Math.max(1, Math.round(ch0 * shrink));
    const small = await sharp(plan.png, { limitInputPixels: false })
      .extract({ left: Math.round(x0), top: Math.round(y0), width: cw0, height: ch0 })
      .resize(w, h, { fit: "fill" })
      .removeAlpha()
      .ensureAlpha(0.8)
      .png()
      .toBuffer();
    const a = (ex[0] - o[0]) / w;
    const c = (ex[1] - o[1]) / w;
    const b = (ey[0] - o[0]) / h;
    const d = (ey[1] - o[1]) / h;
    const warped = await sharp(small)
      .affine([[a, b], [c, d]], { background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .png()
      .toBuffer({ resolveWithObject: true });
    const corners = ([[0, 0], [w, 0], [0, h], [w, h]] as XY[]).map(([u, v]): XY => [o[0] + a * u + b * v, o[1] + c * u + d * v]);
    const left = Math.round(Math.min(...corners.map((p) => p[0])));
    const top = Math.round(Math.min(...corners.map((p) => p[1])));
    const cropLeft = Math.max(0, -left);
    const cropTop = Math.max(0, -top);
    const cw = Math.min(warped.info.width - cropLeft, width - Math.max(0, left));
    const ch = Math.min(warped.info.height - cropTop, height - Math.max(0, top));
    if (cw > 0 && ch > 0) {
      const piece = await sharp(warped.data).extract({ left: cropLeft, top: cropTop, width: cw, height: ch }).png().toBuffer();
      layers.push({ input: piece, left: Math.max(0, left), top: Math.max(0, top), blend: "multiply" });
    }
  }
  const px = (p: Point) => pixelIn(frame, p).map((v) => v.toFixed(1)).join(",");
  const d = drawing.points.map((p, i) => `${i ? "L" : "M"}${px(p)}`).join("") + (drawing.shape === "area" ? "Z" : "");
  const places = drawing.places
    .map((place) => {
      const [x, y] = pixelIn(frame, place.point);
      return `<circle cx="${x}" cy="${y}" r="5" fill="#0b6bcb" stroke="#fff" stroke-width="2"/>${text(x + 8, y + 4, place.asked, 12, "#0b3d91")}`;
    })
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path d="${d}" fill="${drawing.shape === "area" ? "#e8175d" : "none"}" fill-opacity="0.12" stroke="#fff" stroke-width="6" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#e8175d" stroke-width="3" stroke-linejoin="round"/>${places}<rect width="${width}" height="38" fill="#fff" fill-opacity="0.92"/>${text(14, 25, `${title} · the drawing laid on the map`, 16, "#111")}${scaleBar(frame, width, height)}</svg>`;
  layers.push({ input: svgPng(svg), left: 0, top: 0 });
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `overlay-${title.toLocaleLowerCase("nb").replace(/[^a-z0-9æøå]+/g, "-").slice(0, 40) || "drawing"}.png`);
  await sharp(base).composite(layers).png().toFile(file);
  return file;
}
