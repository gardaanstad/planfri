/**
 * The transit layer's stations, names and line badges on the map's own
 * renderer, placed as transit-style.ts has MapLibre place them, on the
 * page, each time the map comes to rest (and as it zooms): every station's
 * pill across its corridor, turned to it, whatever it overlaps; then the
 * names, most important first, each at the first of its four sides of the
 * station that's clear; then the badges along the lines, where there's
 * room. What's placed, and the lines themselves, the base map's labels keep
 * clear of (its marks); the images are drawn here (transit-images.ts, and
 * the names on a canvas) and placed by the renderer (gl-map/images.ts),
 * sized by zoom in between.
 */
import { speedModes, transitFiles, type TransitMode, transitStrandSpacing, transitStrandWidths } from "../lib/transit";
import { faded, quietMarks, speedMinZoom, speedWidths, transitCasingMargin, transitMinZoom, transitPalette, type TransitTone } from "../lib/transit-look";
import { mayLieIn, type SpeedCorridor } from "./gl-transit";
import { readPacked } from "../lib/transit-pack";
import type { GlMap } from "./gl-map/gl-map";
import { factorAt, type ImageInstance, type ImageLadder } from "./gl-map/images";
import type { Mark } from "./gl-map/label-layer";
import type { TransitEdge } from "./gl-map/transit";
import { imageContext, pageFontIn } from "./map-image";
import { worldOf } from "./map-view";
import { pillUnit, transitImage, transitImageRatio } from "./transit-images";

type MarkFeature = { id?: number; properties: Record<string, string | number>; geometry: { coordinates: [number, number] } };

/** A station's pill, or a station's name, as marks.json has them. */
export type TransitMarkPoint = {
  id: number;
  /** The stop place departures are read for. */
  stop: string;
  name: string;
  mode: TransitMode;
  rank: number;
  /** The zoom it shows from. */
  from: number;
  /** Its corridor's strands, and the bundle's shift there (a pill's). */
  strands: number;
  shift: number;
  /** Its corridor's bearing, degrees (a pill's). */
  bearing: number;
  world: [number, number];
};

let marksRead: Promise<{ stations: TransitMarkPoint[]; names: TransitMarkPoint[] }> | null = null;
/** The network's stations and names, read once; again after a failure. */
export function transitMarkPoints() {
  marksRead ??= readPacked<{ features: MarkFeature[] }>(transitFiles.marks)
    .then(({ features }) => {
      const stations: TransitMarkPoint[] = [];
      const names: TransitMarkPoint[] = [];
      for (const { id, properties: p, geometry } of features) {
        if (id === undefined) continue;
        const [lng, lat] = geometry.coordinates;
        const point: TransitMarkPoint = {
          id,
          stop: String(p.p ?? ""),
          name: String(p.name ?? ""),
          mode: p.m as TransitMode,
          rank: Number(p.r) || 1,
          from: Number(p.z) || 0,
          strands: Math.max(1, Number(p.n) || 1),
          shift: Number(p.o ?? 0) || 0,
          bearing: Number(p.a ?? 0) || 0,
          world: worldOf([lat, lng]),
        };
        if (p.k === "s") stations.push(point);
        else if (p.k === "t") names.push(point);
      }
      return { stations, names };
    })
    .catch((error: unknown) => {
      marksRead = null;
      throw error;
    });
  return marksRead;
}

/** What the marks show: the tone, stepped back or not, what's lit while lines are brought out (null while none are), and the picked and hovered stations' marks. */
export type TransitMarkState = {
  tone: TransitTone;
  shown: boolean;
  quiet: boolean;
  lit: Set<number> | null;
  picked: Set<number>;
  hovered: Set<number>;
  /** The speed view's corridors while it's on: stations' pills across their one line, and plates with the limits in place of badges. */
  speeds: SpeedCorridor[] | null;
};

type Box = [number, number, number, number];
class Grid {
  private cells = new Map<number, Box[]>();
  private keys(box: Box) {
    const keys: number[] = [];
    for (let x = Math.floor(box[0] / 64); x <= Math.floor(box[2] / 64); x++)
      for (let y = Math.floor(box[1] / 64); y <= Math.floor(box[3] / 64); y++) keys.push(x * 100_003 + y);
    return keys;
  }
  free(box: Box) {
    for (const key of this.keys(box))
      for (const other of this.cells.get(key) ?? []) if (box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]) return false;
    return true;
  }
  add(box: Box) {
    for (const key of this.keys(box)) {
      const list = this.cells.get(key);
      if (list) list.push(box);
      else this.cells.set(key, [box]);
    }
  }
}

/** A mode's strand spacing, straight between its steps (the pills' size follows it, as MapLibre's `byMode`). */
const spacingLadder = (mode: TransitMode): ImageLadder => transitStrandSpacing(mode).map(([zoom, px]) => [zoom, px]);
/** Names' sizes by rank, from zoom 9 to 15. */
const nameSize = (rank: number): ImageLadder => (rank >= 4 ? [[9, 12.5], [15, 14]] : rank === 3 ? [[9, 11.5], [15, 13]] : [[9, 10.5], [15, 12]]);
const nameRef = (rank: number) => nameSize(rank)[1][1];
const badgeLadder: ImageLadder = [
  [12, 0.9],
  [16, 1],
];
/** Where badges start, by mode. */
const badgeFrom = (mode: TransitMode) => (mode === "rail" || mode === "metro" ? 12 : 14);
const badgeSpacing = 520;
/** Where a line's first symbol goes: about half a badge or plate, and two ems more, in (MapLibre's `getAnchors`). */
const symbolStart = 30 + 48;
const plateSpacing = 420;
const keepClearSpacing = 12;
/** How far out of the view marks along a line are still placed, in pixels. */
const outOfView = 32;

/** The page's own typeface. */
const pageFont = () => getComputedStyle(document.body).fontFamily || "sans-serif";

/** A name drawn as MapLibre writes it: wrapped at 9 ems, in ink, on a crisp halo. */
function nameImage(text: string, rank: number, tone: TransitTone): ImageData | null {
  const size = nameRef(rank);
  const font = `${rank >= 3 ? 700 : 400} ${size}px ${pageFont()}`;
  const measure = imageContext();
  if (!measure) return null;
  measure.font = font;
  // Lines no wider than 9 ems, broken between words.
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last && measure.measureText(`${last} ${word}`).width <= 9 * size) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const halo = 1.6;
  const lineHeight = size * 1.2;
  const width = Math.ceil(Math.max(...lines.map((line) => measure.measureText(line).width)) + halo * 2 + 2);
  const height = Math.ceil(lines.length * lineHeight + halo * 2);
  const context = imageContext();
  if (!context) return null;
  context.canvas.width = width * transitImageRatio;
  context.canvas.height = height * transitImageRatio;
  context.scale(transitImageRatio, transitImageRatio);
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  const palette = transitPalette[tone];
  lines.forEach((line, i) => {
    const y = halo + lineHeight * (i + 0.5);
    context.strokeStyle = palette.halo;
    context.lineWidth = halo * 2;
    context.strokeText(line, width / 2, y);
    context.fillStyle = palette.ink;
    context.fillText(line, width / 2, y);
  });
  return context.getImageData(0, 0, context.canvas.width, context.canvas.height);
}

export class TransitMarks {
  private state: TransitMarkState | null = null;
  private sent = new Set<string>();
  /** Images' sizes at a factor of one, in pixels, by id. */
  private sizes = new Map<string, [number, number]>();
  private placedZoom = -1;
  /** The pills and names placed, for the pointer to find (screen boxes at the zoom placed, and their stations). */
  placed: { station: TransitMarkPoint; box: Box }[] = [];
  /** The stations whose names show, by stop place. */
  named = new Set<string>();
  private removed = false;

  constructor(
    private map: GlMap,
    private edges: TransitEdge[],
    private points: { stations: TransitMarkPoint[]; names: TransitMarkPoint[] },
  ) {
    map.on("moveend", this.rest);
    map.on("move", this.moved);
    map.on("imageslost", this.lost);
  }

  private rest = () => this.place();
  private moved = () => {
    if (Math.abs(this.map.getCamera().zoom - this.placedZoom) >= 0.25) this.place();
  };
  private lost = () => {
    this.sent.clear();
    this.place();
  };

  setState(state: TransitMarkState) {
    this.state = state;
    this.place();
  }

  /** Images the last placing was without, by id, and how each is drawn. */
  private undrawn = new Map<string, () => ImageData | null>();
  private drawing = 0;

  /**
   * An image's size at a factor of one, once it's drawn and handed to the
   * map; until then none, and it's drawn soon: a city's names and badges
   * are a hundred images, which drawn as they're placed held the page up
   * for a quarter of a second on a phone.
   */
  private image(id: string, draw: () => ImageData | null): [number, number] | null {
    if (!this.sent.has(id)) this.undrawn.set(id, draw);
    return this.sizes.get(id) ?? null;
  }

  /** Whether the font they're written in is in. */
  private font = false;
  /** Draws those wanted, a few in each task, then places them. */
  private drawSome = () => {
    if (!this.font)
      return void pageFontIn().then(() => {
        this.font = true;
        this.drawSome();
      });
    this.drawing = 0;
    if (this.removed) return;
    const until = performance.now() + 8;
    for (const [id, draw] of this.undrawn) {
      if (performance.now() > until) break;
      this.undrawn.delete(id);
      this.sent.add(id);
      const data = draw();
      if (!data) continue;
      this.sizes.set(id, [data.width / transitImageRatio, data.height / transitImageRatio]);
      void createImageBitmap(data, { premultiplyAlpha: "premultiply" }).then((bitmap) => {
        if (this.removed) bitmap.close();
        else this.map.addImages([{ id, bitmap, ratio: transitImageRatio }]);
      });
    }
    if (this.undrawn.size) this.drawing = window.setTimeout(this.drawSome);
    else this.place();
  };

  private place() {
    const state = this.state;
    if (this.removed || !state) return;
    this.undrawn.clear();
    const map = this.map;
    const camera = map.getCamera();
    const zoom = camera.zoom;
    this.placedZoom = zoom;
    const scale = 2 ** zoom;
    const left = camera.x * scale - camera.width / 2;
    const top = camera.y * scale - camera.height / 2;
    const screen = ([x, y]: [number, number]): [number, number] => [x * scale - left, y * scale - top];
    const inView = ([x, y]: [number, number], margin: number) => x > -margin && y > -margin && x < camera.width + margin && y < camera.height + margin;
    // The lines with any of them in view, as far out of it as their marks are placed (`along`).
    const near = <Line extends { points: number[] }>(lines: Line[]) =>
      lines.filter((line) => mayLieIn(line, (left - outOfView) / scale, (top - outOfView) / scale, (left + camera.width + outOfView) / scale, (top + camera.height + outOfView) / scale));
    const edges = state.shown ? near(this.edges) : [];
    const speeds = state.shown && state.speeds ? near(state.speeds) : null;
    const ladders: ImageLadder[] = [[[0, 1]]];
    const ladderOf = new Map<string, number>();
    const ladder = (key: string, make: () => ImageLadder) => {
      let index = ladderOf.get(key);
      if (index === undefined) {
        index = ladders.length;
        ladders.push(make());
        ladderOf.set(key, index);
      }
      return index;
    };
    const instances: { rings: ImageInstance[]; badges: ImageInstance[]; names: ImageInstance[]; pills: ImageInstance[] } = { rings: [], badges: [], names: [], pills: [] };
    const marks: Mark[] = [];
    const grid = new Grid();
    const placed: TransitMarks["placed"] = [];
    const named = new Set<string>();
    const { tone, quiet, lit, picked, hovered } = state;
    const opacityOf = (id: number) => (lit ? (lit.has(id) ? 1 : faded * 2) : hovered.has(id) || picked.has(id) ? 1 : quiet ? quietMarks : 1);
    const mark = (world: [number, number], box: Box) => marks.push([world[0], world[1], box[0], box[1], box[2], box[3]]);

    if (state.shown) {
      // The pills, whatever they overlap, each taking its room.
      for (const station of this.points.stations) {
        // The speed view has the railways' limits: a pier has no line there.
        if (zoom < station.from || (state.speeds && !speedModes.includes(station.mode))) continue;
        const at = screen(station.world);
        if (!inView(at, 64)) continue;
        const n = state.speeds ? 1 : Math.min(station.strands, 8);
        const id = `transit-pill:${tone}:${n}`;
        const size = this.image(id, () => transitImage(id));
        if (!size) continue;
        const ladderIndex = ladder(`pill:${station.mode}`, () => spacingLadder(station.mode).map(([z, s]) => [z, s / pillUnit]));
        const factor = factorAt(ladders[ladderIndex], zoom);
        const offset: [number, number] = [state.speeds ? 0 : Math.max(-8, Math.min(8, station.shift)) * pillUnit, 0];
        const instance: ImageInstance = { image: id, x: station.world[0], y: station.world[1], rotate: station.bearing, offset, ladder: ladderIndex, opacity: opacityOf(station.id) };
        // Its box squared to the screen, as far out as its turned corners.
        const turn = (station.bearing * Math.PI) / 180;
        const [w, h] = [(size[0] / 2) * factor, (size[1] / 2) * factor];
        const [cx, cy] = [offset[0] * factor * Math.cos(turn), offset[0] * factor * Math.sin(turn)];
        const reachX = Math.abs(w * Math.cos(turn)) + Math.abs(h * Math.sin(turn));
        const reachY = Math.abs(w * Math.sin(turn)) + Math.abs(h * Math.cos(turn));
        const box: Box = [cx - reachX, cy - reachY, cx + reachX, cy + reachY];
        grid.add([at[0] + box[0], at[1] + box[1], at[0] + box[2], at[1] + box[3]]);
        mark(station.world, box);
        placed.push({ station, box: [at[0] + box[0], at[1] + box[1], at[0] + box[2], at[1] + box[3]] });
        instances.pills.push(instance);
        for (const [set, kind] of [
          [hovered, "transit-ring"],
          [picked, "transit-halo"],
        ] as const) {
          if (!set.has(station.id)) continue;
          const ringId = `${kind}:${tone}:${n}`;
          if (this.image(ringId, () => transitImage(ringId))) instances.rings.push({ ...instance, image: ringId, opacity: 1 });
        }
      }

      // The names, most important first, each beside its station where there's room.
      const names = this.points.names.filter((name) => zoom >= name.from && (!state.speeds || speedModes.includes(name.mode))).sort((a, b) => b.rank - a.rank);
      for (const name of names) {
        const at = screen(name.world);
        if (!inView(at, 200)) continue;
        const id = `transit-name:${tone}:${name.rank}:${name.name}`;
        const size = this.image(id, () => nameImage(name.name, name.rank, tone));
        if (!size) continue;
        const sizeLadder = nameSize(name.rank);
        const ladderIndex = ladder(`name:${name.rank}`, () => sizeLadder.map(([z, px]) => [z, px / nameRef(name.rank)]));
        const factor = factorAt(ladders[ladderIndex], zoom);
        const em = factorAt(sizeLadder, zoom);
        // Clear of the station's pill, however long and however turned.
        const n = state.speeds ? 1 : Math.min(name.strands, 8);
        const spacing = factorAt(spacingLadder(name.mode), zoom);
        const radial = (Math.sqrt((n - 1 + 1.5) ** 2 + 1.5 ** 2) * spacing) / (2 * 12) + 0.35;
        const r = radial * em;
        const [w, h] = [size[0] * factor, size[1] * factor];
        const padding = 3;
        const sides: [number, number][] = [
          [r + w / 2, 0],
          [-r - w / 2, 0],
          [0, r + h / 2],
          [0, -r - h / 2],
        ];
        for (const [dx, dy] of sides) {
          const box: Box = [at[0] + dx - w / 2 - padding, at[1] + dy - h / 2 - padding, at[0] + dx + w / 2 + padding, at[1] + dy + h / 2 + padding];
          if (!grid.free(box)) continue;
          grid.add(box);
          named.add(name.stop);
          placed.push({ station: name, box });
          mark(name.world, [dx - w / 2, dy - h / 2, dx + w / 2, dy + h / 2]);
          instances.names.push({ image: id, x: name.world[0], y: name.world[1], rotate: 0, offset: [dx / factor, dy / factor], ladder: ladderIndex, opacity: opacityOf(name.id) });
          break;
        }
      }

      // The speed view's plates along its longer stretches, the fastest first, well apart.
      for (const corridor of (speeds ?? []).filter((each) => each.plate).sort((a, b) => Number(Boolean(a.building)) - Number(Boolean(b.building)) || b.speed - a.speed)) {
        if (zoom < (corridor.mode === "rail" ? 8 : 13) || zoom < speedMinZoom[corridor.mode]) continue;
        // From about half the plate and a little in, as MapLibre starts a line's symbols, then every spacing.
        const anchors = along(corridor.points, screen, plateSpacing, camera, symbolStart);
        if (!anchors.length) continue;
        const id = `transit-speed:${tone}:${corridor.speed}`;
        const size = this.image(id, () => transitImage(id));
        if (!size) continue;
        for (const at of anchors) {
          const [w, h] = [size[0] / 2 + 24, size[1] / 2 + 24];
          const box: Box = [at[0] - w, at[1] - h, at[0] + w, at[1] + h];
          if (!grid.free(box)) continue;
          grid.add(box);
          const world: [number, number] = [(at[0] + left) / scale, (at[1] + top) / scale];
          mark(world, [-size[0] / 2, -size[1] / 2, size[0] / 2, size[1] / 2]);
          instances.badges.push({ image: id, x: world[0], y: world[1], rotate: 0, offset: [0, 0], ladder: 0, opacity: quiet ? quietMarks : 1 });
        }
      }

      // The badges along the lines, where there's room.
      const badgeIndex = ladder("badge", () => badgeLadder);
      const badgeFactor = factorAt(badgeLadder, zoom);
      for (const edge of speeds ? [] : edges) {
        if (!edge.badges || zoom < badgeFrom(edge.mode)) continue;
        const anchors = along(edge.points, screen, badgeSpacing, camera, symbolStart);
        if (!anchors.length) continue;
        const id = `transit-badge:${tone}:${edge.badges}`;
        const size = this.image(id, () => transitImage(id));
        if (!size) continue;
        for (const at of anchors) {
          const [w, h] = [(size[0] * badgeFactor) / 2 + 8, (size[1] * badgeFactor) / 2 + 8];
          const box: Box = [at[0] - w, at[1] - h, at[0] + w, at[1] + h];
          if (!grid.free(box)) continue;
          grid.add(box);
          const world: [number, number] = [(at[0] + left) / scale, (at[1] + top) / scale];
          mark(world, [-w, -h, w, h]);
          instances.badges.push({ image: id, x: world[0], y: world[1], rotate: 0, offset: [0, 0], ladder: badgeIndex, opacity: lit ? faded : quiet ? quietMarks : 1 });
        }
      }

      // The lines themselves, which the base map's labels keep off.
      for (const edge of speeds ?? edges) {
        const speedView = Boolean(speeds);
        if (zoom < (speedView ? speedMinZoom[edge.mode] : transitMinZoom[edge.mode])) continue;
        const width = factorAt(speedView ? speedWidths[edge.mode] : transitStrandWidths[edge.mode], zoom);
        const spacing = speedView ? 0 : factorAt(spacingLadder(edge.mode), zoom);
        const half = ((edge.strands.length - 1) * spacing + width + (speedView ? 2.4 : transitCasingMargin(edge.mode))) / 2;
        for (const at of along(edge.points, screen, keepClearSpacing, camera, 0)) mark([(at[0] + left) / scale, (at[1] + top) / scale], [-half, -half, half, half]);
      }
    }
    this.placed = placed;
    this.named = named;
    map.placeImages({ ladders, instances: [...instances.rings, ...instances.badges, ...instances.names, ...instances.pills] });
    map.setHidden(new Set(), marks, "transit");
    if (this.undrawn.size) this.drawing ||= window.setTimeout(this.drawSome);
  }

  /** The station whose pill is under a point of the map, the nearest within `reach` pixels. */
  stationAt([x, y]: [number, number], reach: number): TransitMarkPoint | null {
    let best: { station: TransitMarkPoint; distance: number } | null = null;
    for (const { station, box } of this.placed) {
      const dx = Math.max(box[0] - x, 0, x - box[2]);
      const dy = Math.max(box[1] - y, 0, y - box[3]);
      const distance = Math.hypot(dx, dy);
      if (distance <= reach && (!best || distance < best.distance)) best = { station, distance };
    }
    return best?.station ?? null;
  }

  destroy() {
    this.removed = true;
    window.clearTimeout(this.drawing);
    this.map.off("moveend", this.rest);
    this.map.off("move", this.moved);
    this.map.off("imageslost", this.lost);
    this.map.placeImages({ ladders: [], instances: [] });
    this.map.setHidden(new Set(), [], "transit");
  }
}

/** Points along a line on the screen every `spacing` pixels, from half that (or `start`) on, those in view. */
function along(
  points: number[],
  screen: (world: [number, number]) => [number, number],
  spacing: number,
  view: { width: number; height: number },
  start = spacing / 2,
): [number, number][] {
  const out: [number, number][] = [];
  let next = start;
  let travelled = 0;
  let previous = screen([points[0], points[1]]);
  for (let i = 2; i < points.length; i += 2) {
    const current = screen([points[i], points[i + 1]]);
    const length = Math.hypot(current[0] - previous[0], current[1] - previous[1]);
    // A stretch all to one side of the view has none in it.
    if (
      Math.max(current[0], previous[0]) <= -outOfView ||
      Math.max(current[1], previous[1]) <= -outOfView ||
      Math.min(current[0], previous[0]) >= view.width + outOfView ||
      Math.min(current[1], previous[1]) >= view.height + outOfView
    ) {
      if (next <= travelled + length) next += spacing * (Math.floor((travelled + length - next) / spacing) + 1);
    }
    while (length && next <= travelled + length) {
      const t = (next - travelled) / length;
      const at: [number, number] = [previous[0] + (current[0] - previous[0]) * t, previous[1] + (current[1] - previous[1]) * t];
      if (at[0] > -outOfView && at[1] > -outOfView && at[0] < view.width + outOfView && at[1] < view.height + outOfView) out.push(at);
      next += spacing;
    }
    travelled += length;
    previous = current;
  }
  return out;
}
