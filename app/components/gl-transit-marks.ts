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
import { type Box, BoxGrid } from "./gl-map/boxes";
import { type Camera, cornerOf } from "./gl-map/camera";
import type { GlMap } from "./gl-map/gl-map";
import { factorAt, type ImageInstance, type ImageLadder } from "./gl-map/images";
import type { Mark } from "./gl-map/label-layer";
import type { TransitEdge } from "./gl-map/transit";
import { imageContext, pageFontIn } from "./map-image";
import { worldOf, type XY } from "./map-view";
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
  world: XY;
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
  quiet: boolean;
  lit: Set<number> | null;
  picked: Set<number>;
  hovered: Set<number>;
  /** The speed view's corridors while it's on: stations' pills across their one line, and plates with the limits in place of badges. */
  speeds: SpeedCorridor[] | null;
};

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
const plateSpacing = 420;
/** Where a line's first badge or plate goes: about half of one, and two ems more, in (MapLibre's `getAnchors`). */
const symbolStart = 30 + 48;
/** The base map's labels are kept off a line by a square this often along it. */
const keepClearSpacing = 12;
/** Strands a pill is drawn across, at most. */
const widestPill = 8;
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

/** One placing of the marks: the view it's for, and what's placed so far. */
class Placing {
  readonly zoom: number;
  private corner: { left: number; top: number; scale: number };
  private taken = new BoxGrid();
  /** What the base map's labels keep clear of. */
  readonly marks: Mark[] = [];
  /** The first leaves an image as it is. */
  readonly ladders: ImageLadder[] = [[[0, 1]]];
  private ladderOf = new Map<string, number>();
  readonly rings: ImageInstance[] = [];
  readonly badges: ImageInstance[] = [];
  readonly names: ImageInstance[] = [];
  readonly pills: ImageInstance[] = [];

  constructor(
    readonly camera: Readonly<Camera>,
    readonly state: TransitMarkState,
  ) {
    this.zoom = camera.zoom;
    this.corner = cornerOf(camera);
  }

  screen = ([x, y]: XY): XY => [x * this.corner.scale - this.corner.left, y * this.corner.scale - this.corner.top];
  private world([x, y]: XY): XY {
    return [(x + this.corner.left) / this.corner.scale, (y + this.corner.top) / this.corner.scale];
  }
  inView([x, y]: XY, margin: number) {
    return x > -margin && y > -margin && x < this.camera.width + margin && y < this.camera.height + margin;
  }
  /** The lines with any of them in view, as far out of it as their marks are placed (`along`). */
  near<Line extends { points: number[] }>(lines: Line[]) {
    const { width, height } = this.camera;
    const [x0, y0] = this.world([-outOfView, -outOfView]);
    const [x1, y1] = this.world([width + outOfView, height + outOfView]);
    return lines.filter((line) => mayLieIn(line, x0, y0, x1, y1));
  }

  /** How strongly a station and its name show. */
  opacity(id: number) {
    const { lit, hovered, picked, quiet } = this.state;
    return lit ? (lit.has(id) ? 1 : faded * 2) : hovered.has(id) || picked.has(id) ? 1 : quiet ? quietMarks : 1;
  }
  /** A ladder's place among them, and its factor now. */
  ladder(key: string, make: () => ImageLadder) {
    let index = this.ladderOf.get(key);
    if (index === undefined) {
      this.ladderOf.set(key, (index = this.ladders.length));
      this.ladders.push(make());
    }
    return { index, factor: factorAt(this.ladders[index], this.zoom) };
  }

  /** Takes a box's room on the screen; whether there was any. */
  take(box: Box) {
    const free = this.taken.free(box);
    if (free) this.taken.add(box);
    return free;
  }
  /** Takes a box's room whatever it overlaps. */
  claim(box: Box) {
    this.taken.add(box);
  }

  /** Where a line's badges or plates go, every `spacing` pixels. */
  anchors(points: number[], spacing: number) {
    return along(points, this.screen, spacing, this.camera, symbolStart);
  }
  /** An image at each of those, where there's room for `room` round its middle; the base map's labels keep off `clear`. */
  badge(anchors: XY[], image: { id: string; ladder: number; opacity: number }, room: XY, clear: XY) {
    for (const [x, y] of anchors) {
      if (!this.take([x - room[0], y - room[1], x + room[0], y + room[1]])) continue;
      const world = this.world([x, y]);
      this.marks.push([...world, -clear[0], -clear[1], clear[0], clear[1]]);
      this.badges.push({ image: image.id, x: world[0], y: world[1], rotate: 0, offset: [0, 0], ladder: image.ladder, opacity: image.opacity });
    }
  }
  /** The base map's labels kept off a line, `half` its width either side. */
  keepOff(points: number[], half: number) {
    for (const at of along(points, this.screen, keepClearSpacing, this.camera, 0)) this.marks.push([...this.world(at), -half, -half, half, half]);
  }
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
    const { state, map } = this;
    if (this.removed || !state) return;
    this.undrawn.clear();
    this.placed = [];
    this.named.clear();
    const placing = new Placing(map.getCamera(), state);
    this.placedZoom = placing.zoom;
    this.placePills(placing);
    this.placeNames(placing);
    if (state.speeds) this.placeSpeeds(placing, placing.near(state.speeds));
    else this.placeLines(placing, placing.near(this.edges));
    const { ladders, marks, rings, badges, names, pills } = placing;
    map.placeImages({ ladders, instances: [...rings, ...badges, ...names, ...pills] });
    map.setHidden(new Set(), marks, "transit");
    if (this.undrawn.size) this.drawing ||= window.setTimeout(this.drawSome);
  }

  /** Those showing at the zoom: the speed view has the railways' limits, and a pier has no line there. */
  private showing(points: TransitMarkPoint[], { zoom, state }: Placing) {
    return points.filter((point) => zoom >= point.from && (!state.speeds || speedModes.includes(point.mode)));
  }

  /** The stations' pills, whatever they overlap, each taking its room. */
  private placePills(placing: Placing) {
    const { tone, speeds, hovered, picked } = placing.state;
    for (const station of this.showing(this.points.stations, placing)) {
      const [x, y] = placing.screen(station.world);
      if (!placing.inView([x, y], 64)) continue;
      const strands = speeds ? 1 : Math.min(station.strands, widestPill);
      const id = `transit-pill:${tone}:${strands}`;
      const size = this.image(id, () => transitImage(id));
      if (!size) continue;
      const { index, factor } = placing.ladder(`pill:${station.mode}`, () => transitStrandSpacing(station.mode).map(([z, s]) => [z, s / pillUnit]));
      const shift = speeds ? 0 : Math.max(-widestPill, Math.min(widestPill, station.shift)) * pillUnit;
      const pill: ImageInstance = {
        image: id,
        x: station.world[0],
        y: station.world[1],
        rotate: station.bearing,
        offset: [shift, 0],
        ladder: index,
        opacity: placing.opacity(station.id),
      };
      placing.pills.push(pill);
      // Its box squared to the screen, as far out as its turned corners.
      const turn = (station.bearing * Math.PI) / 180;
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      const [w, h] = [(size[0] / 2) * factor, (size[1] / 2) * factor];
      const [cx, cy] = [shift * factor * cos, shift * factor * sin];
      const reachX = Math.abs(w * cos) + Math.abs(h * sin);
      const reachY = Math.abs(w * sin) + Math.abs(h * cos);
      const box: Box = [x + cx - reachX, y + cy - reachY, x + cx + reachX, y + cy + reachY];
      placing.claim(box);
      placing.marks.push([...station.world, cx - reachX, cy - reachY, cx + reachX, cy + reachY]);
      this.placed.push({ station, box });
      for (const [marked, kind] of [
        [hovered, "transit-ring"],
        [picked, "transit-halo"],
      ] as const) {
        const ring = `${kind}:${tone}:${strands}`;
        if (marked.has(station.id) && this.image(ring, () => transitImage(ring))) placing.rings.push({ ...pill, image: ring, opacity: 1 });
      }
    }
  }

  /** The names, most important first, each beside its station where there's room. */
  private placeNames(placing: Placing) {
    const { tone, speeds } = placing.state;
    for (const name of this.showing(this.points.names, placing).sort((a, b) => b.rank - a.rank)) {
      const [x, y] = placing.screen(name.world);
      if (!placing.inView([x, y], 200)) continue;
      const id = `transit-name:${tone}:${name.rank}:${name.name}`;
      const size = this.image(id, () => nameImage(name.name, name.rank, tone));
      if (!size) continue;
      const sizes = nameSize(name.rank);
      const { index, factor } = placing.ladder(`name:${name.rank}`, () => sizes.map(([z, px]) => [z, px / nameRef(name.rank)]));
      // Clear of the station's pill, however long and however turned.
      const strands = speeds ? 1 : Math.min(name.strands, widestPill);
      const spacing = factorAt(transitStrandSpacing(name.mode), placing.zoom);
      const r = ((Math.sqrt((strands + 0.5) ** 2 + 1.5 ** 2) * spacing) / (2 * 12) + 0.35) * factorAt(sizes, placing.zoom);
      const [w, h] = [(size[0] * factor) / 2, (size[1] * factor) / 2];
      const padding = 3;
      const sides: XY[] = [
        [r + w, 0],
        [-r - w, 0],
        [0, r + h],
        [0, -r - h],
      ];
      for (const [dx, dy] of sides) {
        const box: Box = [x + dx - w - padding, y + dy - h - padding, x + dx + w + padding, y + dy + h + padding];
        if (!placing.take(box)) continue;
        this.named.add(name.stop);
        this.placed.push({ station: name, box });
        placing.marks.push([...name.world, dx - w, dy - h, dx + w, dy + h]);
        placing.names.push({ image: id, x: name.world[0], y: name.world[1], rotate: 0, offset: [dx / factor, dy / factor], ladder: index, opacity: placing.opacity(name.id) });
        break;
      }
    }
  }

  /** The speed view's plates along its longer stretches, the fastest first, well apart; and its lines, which the base map's labels keep off. */
  private placeSpeeds(placing: Placing, corridors: SpeedCorridor[]) {
    const { zoom } = placing;
    const { tone, quiet } = placing.state;
    const shown = corridors.filter(({ mode }) => zoom >= speedMinZoom[mode]);
    const plated = shown.filter(({ plate, mode }) => plate && zoom >= (mode === "rail" ? 8 : 13));
    for (const { points, speed } of plated.sort((a, b) => Number(Boolean(a.building)) - Number(Boolean(b.building)) || b.speed - a.speed)) {
      const anchors = placing.anchors(points, plateSpacing);
      const id = `transit-speed:${tone}:${speed}`;
      const size = anchors.length && this.image(id, () => transitImage(id));
      if (!size) continue;
      const [w, h] = [size[0] / 2, size[1] / 2];
      placing.badge(anchors, { id, ladder: 0, opacity: quiet ? quietMarks : 1 }, [w + 24, h + 24], [w, h]);
    }
    for (const { points, mode } of shown) placing.keepOff(points, (factorAt(speedWidths[mode], zoom) + 2.4) / 2);
  }

  /** The badges along the lines, where there's room; and the lines, which the base map's labels keep off. */
  private placeLines(placing: Placing, edges: TransitEdge[]) {
    const { zoom } = placing;
    const { tone, lit, quiet } = placing.state;
    const { index, factor } = placing.ladder("badge", () => badgeLadder);
    for (const { badges, mode, points } of edges) {
      if (!badges || zoom < badgeFrom(mode)) continue;
      const anchors = placing.anchors(points, badgeSpacing);
      const id = `transit-badge:${tone}:${badges}`;
      const size = anchors.length && this.image(id, () => transitImage(id));
      if (!size) continue;
      const room: XY = [(size[0] * factor) / 2 + 8, (size[1] * factor) / 2 + 8];
      placing.badge(anchors, { id, ladder: index, opacity: lit ? faded : quiet ? quietMarks : 1 }, room, room);
    }
    for (const { points, mode, strands } of edges) {
      if (zoom < transitMinZoom[mode]) continue;
      const width = (strands.length - 1) * factorAt(transitStrandSpacing(mode), zoom) + factorAt(transitStrandWidths[mode], zoom);
      placing.keepOff(points, (width + transitCasingMargin(mode)) / 2);
    }
  }

  /** The station whose pill is under a point of the map, the nearest within `reach` pixels. */
  stationAt([x, y]: XY, reach: number): TransitMarkPoint | null {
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

/** Points along a line on the screen every `spacing` pixels, from `start` on, those in view. */
function along(
  points: number[],
  screen: (world: XY) => XY,
  spacing: number,
  view: { width: number; height: number },
  start: number,
): XY[] {
  const out: XY[] = [];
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
      const at: XY = [previous[0] + (current[0] - previous[0]) * t, previous[1] + (current[1] - previous[1]) * t];
      if (at[0] > -outOfView && at[1] > -outOfView && at[0] < view.width + outOfView && at[1] < view.height + outOfView) out.push(at);
      next += spacing;
    }
    travelled += length;
    previous = current;
  }
  return out;
}
