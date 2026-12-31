/**
 * The base map's labels: which show, clear of each other and of what lies
 * on the map (its groups and dots, the projects' lines, the transit layer's
 * marks), and their coming and going.
 *
 * A tile carries its labels laid out at each half zoom step (a `LabelSet`
 * each here), and every label comes and goes in its own time (fades.ts), so
 * whatever changes which show fades just those that change. A name that a
 * tile or a step hands on to the next (the same name at the same place)
 * stays as it was, and while a tile loads the names of the one it replaces
 * stay up, so the map isn't emptied of names at each zoom step it passes.
 */
import { type BatchDef, type DrawRange, textStride, type TileHeader, type Tone } from "../../lib/baked-tiles";
import { type Box, BoxGrid } from "./boxes";
import { type Camera, cornerOf, tileTransform } from "./camera";
import type { Fades } from "./fades";
import { drawRange, dropMesh, type Layout, makeMesh, type Mesh, newTexture, type Program, type Px, bindTexture } from "./gl";
import { underNames } from "./sizes";
import type { MeshData } from "../../lib/line-strip";
import type { BatchLooks } from "./looks";
import { type Plate, type PlateLayer, platePadding } from "./plates";
import type { StreetPainter } from "./streets";
import { type LineUp, shapeUnits } from "./shapes";
import type { GpuTile, TileSource, TileView } from "./tiles";
import { repeatedFrom, sameNameGap } from "./vector/labels";
import { pointOf } from "../map-view";
import { metresPerWorld } from "../../lib/street-line";
import { isTunnelName, tunnels } from "../../lib/street-look";

/**
 * Something the base map's labels keep clear of, the map's groups and dots:
 * where it stands on the world (zoom 0's pixels), and its box round that
 * point on screen, in CSS pixels.
 */
export type Mark = [x: number, y: number, x1: number, y1: number, x2: number, y2: number];

const layout: Layout = {
  stride: textStride,
  attributes: {
    a_anchor: [2, "SHORT", 0],
    a_offset: [2, "SHORT", 4],
    a_tex: [2, "UNSIGNED_SHORT", 8],
    a_label: [1, "UNSIGNED_SHORT", 12],
    a_batch: [1, "UNSIGNED_SHORT", 14],
  },
};

/** A set's texture, its width and height in labels: 1024 across at most (shaders.ts's `textVertex`). */
const rows = (labels: number) => (labels <= 1024 ? [Math.max(1, labels), 1] : [1024, Math.ceil(labels / 1024)]);

/** A tile's labels at one of its steps. */
type LabelSet = {
  tile: GpuTile;
  step: number;
  mesh: Mesh | null;
  /** Its letters, label by label as they lie: whose, in which of the step's draws, the first and how many. */
  runs: { label: number; draw: number; first: number; count: number }[];
  /** Those drawn, of the labels to be seen in and round the view (`area`, in the tile's units): a hundredth of a city's, close in. */
  drawn: DrawRange[];
  area: Box;
  /**
   * Four numbers a label, as the shader reads them: whether it shows (1) or
   * goes (0), its shift to another of its anchors (x and y, 24px units),
   * and when it began to show, or will be gone (fades.ts).
   */
  values: Float32Array;
  texture: WebGLTexture;
  changed: boolean;
  /** Labels showing, and when the last of its fades ends. */
  showing: number;
  until: number;
};
/** A step's letters, a quad each, by the labels they're of. */
function runsOf({ vertices }: MeshData, draws: readonly DrawRange[]): LabelSet["runs"] {
  const numbers = new Uint16Array(vertices);
  const quad = (4 * textStride) / 2;
  const runs: LabelSet["runs"] = [];
  for (const [draw, { first, count }] of draws.entries())
    for (let i = first / 6, end = (first + count) / 6; i < end; i++) {
      const label = numbers[i * quad + 6];
      const last = runs[runs.length - 1];
      if (last?.label === label && last.draw === draw) last.count++;
      else runs.push({ label, draw, first: i, count: 1 });
    }
  return runs;
}

/** Labels kept up in the places of tiles still loading: those places, by tile, and each label's on the world (zoom 0's pixels) with its box round it on screen. */
type Held = { places: Set<string>; labels: { x: number; y: number; box: Box }[] };
/** What a placing makes of a set's labels: shown or not, and shifted, three numbers a label. */
type Placing = Map<LabelSet, Float32Array>;

/** The labels the plates are placed after, as the style orders them: over the names of suburbs and villages, under those of towns and cities (road-style.ts's `withRoadSignsOrdered`). */
const platesUnder = "place_town";
/** The layers whose names the map's groups may carry themselves. */
const cityLayers = new Set(["place_city", "place_city_large", "place_town"]);
/** How far from its anchor a label reaches, at most, in CSS pixels; and how far round the view, in views, letters are gathered for it to move in. */
const labelReach = 240;
const gatherRound = 0.75;
const nowhere: Box = [Infinity, Infinity, -Infinity, -Infinity];
/** Labels of one layer with one name this near each other, in pixels, are the same place's: one takes over from the other, or is left out beside it. */
const sameName = 40;
/** A street is named again this far on. */
const sameStreet = 300;
/** A part of town and the station in it often share a name: it's written once, by the one placed first. */
const samePlace = 160;
/** Stations' and the parts of towns' layers. */
const placeLayers = /^(poi_(station|subway)|place_(suburb|other|village))$/;
/** A station's name without what tells it from another mode's there: the metro's "Sinsen T" is the map's "Sinsen". */
const placeOf = (name: string) => name.replace(/ (T|stasjon)$/, "");
const reachOf = (layer: string): [kind: string, reach: number] =>
  layer.startsWith("highway_name") ? [layer, sameStreet] : placeLayers.test(layer) ? ["place", samePlace] : [layer, sameName];
/** How long a name's side is remembered once it's no longer up, in milliseconds: from one tile's to the next's as the map zooms. */
const sideKept = 1500;
/** Which side of its place a box lies on: over it (0), to its right or left, under or over it. */
const sideOf = (x0: number, y0: number, x1: number, y1: number) => {
  const [x, y] = [(x0 + x1) / (x1 - x0), (y0 + y1) / (y1 - y0)];
  return Math.abs(x) > 0.5 ? Math.sign(x) : Math.abs(y) > 0.5 ? Math.sign(y) * 2 : 0;
};
/** Where the box of a label's anchor is among a step's numbers: its first's, or another's, after its shift. */
const boxAt = (at: number, k: number) => (k ? at + 2 + k * 6 : at + 1);
/** Between placings while the map zooms and nothing else changes, in milliseconds: the names' places among the marks shift with the zoom. */
const placedEvery = 100;

/** What the street map's labels are placed by: its layers as they look, and the streets drawn to scale over it. */
type Streets = { looks: BatchLooks; batches: readonly BatchDef[]; name?: string; drawn: StreetPainter | null };

/** The deepest of a tile's label steps at or above a zoom (MapLibre's): its own, its half step, and the deepest tiles' on past them. */
function stepAt({ steps }: TileHeader, zoom: number) {
  let at = 0;
  for (const [index, step] of steps.entries()) if (step.zoom <= zoom + 1e-6) at = index;
  return at;
}

/** Between the boxes along a line. */
const lineStep = 8;
/** Boxes along the lines within `frame`, for names to keep clear of: the world's pixels times `scale`, from `left` and `top`. */
function boxLines(grid: BoxGrid, lines: readonly LineUp[], scale: number, left: number, top: number, frame: Box) {
  for (const { origin, box, points, half } of lines) {
    if (box[0] * scale - left > frame[2] || box[2] * scale - left < frame[0] || box[1] * scale - top > frame[3] || box[3] * scale - top < frame[1]) continue;
    const at = (i: number) => (origin[i & 1] + points[i] / shapeUnits) * scale - (i & 1 ? top : left);
    let [x0, y0] = [at(0), at(1)];
    // How far along to the next box.
    let next = 0;
    for (let i = 2; i < points.length; i += 2) {
      const [x1, y1] = [at(i), at(i + 1)];
      const length = Math.hypot(x1 - x0, y1 - y0);
      // The part of it in the frame.
      let [from, to] = [0, 1];
      for (const [start, by, low, high] of [[x0, x1 - x0, frame[0], frame[2]], [y0, y1 - y0, frame[1], frame[3]]]) {
        if (!by) {
          if (start < low || start > high) to = -1;
          continue;
        }
        const [a, b] = [(low - start) / by, (high - start) / by];
        from = Math.max(from, Math.min(a, b));
        to = Math.min(to, Math.max(a, b));
      }
      let along = Math.max(next, Math.ceil((from * length - next) / lineStep) * lineStep + next);
      for (; along <= to * length; along += lineStep) {
        const x = x0 + ((x1 - x0) * along) / length;
        const y = y0 + ((y1 - y0) * along) / length;
        grid.add([x - half, y - half, x + half, y + half]);
      }
      next = (((next - length) % lineStep) + lineStep) % lineStep;
      [x0, y0] = [x1, y1];
    }
  }
}

/** How far a street's name steps to either side of a project's line down the street, from the line's middle to its own, in pixels at 12 pixels' letters. */
const besideStep = 1.15;
/** Where a street's name, along its chain (half its letters' height, then points), may stand from where it was placed: there, then under it and over it as it reads. */
function besideLine(chain: readonly number[]): [dx: number, dy: number][] {
  const [half, x0, y0] = chain;
  const [x1, y1] = [chain[chain.length - 2], chain[chain.length - 1]];
  const length = Math.hypot(x1 - x0, y1 - y0) || 1;
  const step = half * besideStep + 6;
  const [dx, dy] = [(-(y1 - y0) / length) * step, ((x1 - x0) / length) * step];
  return [[0, 0], [dx, dy], [-dx, -dy]];
}

/** What some tiles take up together, as the boxes placed among their names are measured. */
const frameOf = (tiles: readonly GpuTile[], scale: number, left: number, top: number): Box =>
  tiles.reduce<Box>(
    ([x0, y0, x1, y1], { key: { z, x, y } }) => {
      const size = (256 / 2 ** z) * scale;
      return [Math.min(x0, x * size - left), Math.min(y0, y * size - top), Math.max(x1, (x + 1) * size - left), Math.max(y1, (y + 1) * size - top)];
    },
    [Infinity, Infinity, -Infinity, -Infinity],
  );

/** A step's labels laid out: each one's index, and where its entry in `placed` starts (`TileHeader`). */
function* laidOut(placed: readonly number[]) {
  for (let at = 0; at < placed.length; at += 6 + placed[at + 5] * 6) yield [placed[at], at] as const;
}

export class LabelLayer {
  private sets = new Map<GpuTile, (LabelSet | undefined)[]>();
  /** Tiles another with their labels laid out anew has taken the place of: those they show stay till they've gone over to its. */
  private retired = new WeakSet<GpuTile>();
  /** Those with a label to be seen. */
  private live = new Set<LabelSet>();
  private names = new Set<string>();
  private titles = new Set<string>();
  private stations = new Set<string>();
  private marks: Mark[] = [];
  private marksVersion = 0;
  private lines: LineUp[] = [];
  private linesName = "";
  /** What labels were last placed for, at what zoom and when. */
  private placedFor = "";
  private placedZoom = NaN;
  private placedAt = -Infinity;
  /** Which side of their places names were last up on, and when: by name, each place of it on the world. */
  private sides = new Map<string, { x: number; y: number; side: number; at: number }[]>();
  /** Whether the view has been drawn whole once: its first labels come at once, with it. */
  private shownOnce = false;
  /** Whether what they keep clear of has been told: those under the map's first groups go at once too, as those come. */
  private marked = false;

  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
    private plates: PlateLayer,
    private fades: Fades,
  ) {}

  /** City labels the map's groups name, any a project is named the same as (`titles`), stations the transit layer names itself, and boxes its groups and dots take: labels under them hide. */
  setHidden(names: Set<string>, marks: Mark[], titles: Set<string> = new Set(), stations: Set<string> = new Set()) {
    this.names = names;
    this.titles = titles;
    this.stations = new Set([...stations].map(placeOf));
    this.marks = marks;
    this.marksVersion++;
    if (this.marked) return;
    this.marked = true;
    this.shownOnce = false;
  }

  /** Whether a label's name is on the map already, over it. */
  private isNamed(name: string, layer: string) {
    return this.titles.has(name) || (cityLayers.has(layer) && this.names.has(name)) || (this.stations.size > 0 && placeLayers.test(layer) && this.stations.has(placeOf(name)));
  }

  /** A name's side now, if it's up or was a moment ago: at a place on the world, give or take 40 pixels. */
  private sideNear(name: string, x: number, y: number, scale: number) {
    return this.sides.get(name)?.find((other) => this.placedAt - other.at < sideKept && Math.hypot(other.x - x, other.y - y) * scale < sameName);
  }

  /** The anchor a name is to try first: the one on the side it's up on, for it not to hop about its place as what's round it shifts with the zoom. */
  private anchorKept(name: string, x: number, y: number, scale: number, placed: readonly number[], at: number) {
    const tries = placed[at + 5];
    const up = tries ? this.sideNear(name, x, y, scale) : undefined;
    if (!up) return 0;
    for (let k = 0; k <= tries; k++) {
      const o = boxAt(at, k);
      if (sideOf(placed[o], placed[o + 1], placed[o + 2], placed[o + 3]) === up.side) return k;
    }
    return 0;
  }

  /** A name is up by its `k`th anchor. */
  private keepSide(name: string, x: number, y: number, scale: number, placed: readonly number[], at: number, k: number) {
    if (!placed[at + 5]) return;
    const o = boxAt(at, k);
    const side = sideOf(placed[o], placed[o + 1], placed[o + 2], placed[o + 3]);
    const up = this.sideNear(name, x, y, scale);
    if (up) Object.assign(up, { side, at: this.placedAt });
    else this.sides.set(name, [...(this.sides.get(name) ?? []).filter((other) => this.placedAt - other.at < sideKept), { x, y, side, at: this.placedAt }]);
  }

  /** The projects' lines, which names and plates lie clear of rather than under: placed anew as others are drawn, not as one grows under the pointer. */
  setLines({ lines, name }: { lines: LineUp[]; name: string }) {
    this.lines = lines;
    if (name === this.linesName) return;
    this.linesName = name;
    this.marksVersion++;
  }

  /** A tile's labels let go of, as it goes. */
  drop(tile: GpuTile) {
    for (const set of this.sets.get(tile) ?? []) if (set) this.free(set);
    this.sets.delete(tile);
  }
  private free(set: LabelSet) {
    dropMesh(this.gl, set.mesh);
    this.gl.deleteTexture(set.texture);
    this.live.delete(set);
  }

  /** A tile's labels let go of as those of the one in its place come: at once but for the ones to be seen. */
  retire(tile: GpuTile) {
    for (const set of this.sets.get(tile) ?? []) if (set && !this.live.has(set)) this.free(set);
    this.sets.delete(tile);
    this.retired.add(tile);
  }

  /** A tile's labels at a step, their letters put on the GPU as they're first shown. */
  private setOf(tile: GpuTile, step: number) {
    let own = this.sets.get(tile);
    if (!own) this.sets.set(tile, (own = []));
    let set = own[step];
    if (!set) {
      const part = tile.steps[step];
      set = {
        tile,
        step,
        // Its indices are written as its labels come and go (`gather`).
        mesh: part.letters && makeMesh(this.gl, this.program, layout, { ...part.letters, indices: part.letters.indices.subarray(0, 6) }),
        runs: part.letters ? runsOf(part.letters, part.draws) : [],
        drawn: [],
        area: nowhere,
        values: new Float32Array(4 * rows(tile.header.labels.length).reduce((width, height) => width * height)),
        texture: newTexture(this.gl, false),
        changed: true,
        showing: 0,
        until: 0,
      };
      // Gone long ago.
      for (let i = 3; i < set.values.length; i += 4) set.values[i] = -1e9;
      part.letters = null;
      own[step] = set;
    }
    return set;
  }

  /** How much of a label shows at a time, 0 to 1. */
  private opacity({ values }: LabelSet, label: number, now: number) {
    return this.fades.opacity(values[label * 4] === 1, values[label * 4 + 3], now);
  }

  // -------------------------------------------------------------------------
  // Placing them.

  /**
   * Places the labels anew where something they depend on has changed: the
   * tiles or their step, what's still loading, the marks and the plates; and
   * as the map zooms, the overview's, whose places among the marks shift
   * (the street map's are placed for the step's size, whatever the zoom
   * within it).
   */
  update(view: TileView, camera: Camera, tone: Tone, streets: Streets, moving: boolean) {
    const zoom = camera.zoom - 1;
    // Streets' names keep off the zebras drawn over the streets, close in.
    const zebras = zoom >= repeatedFrom ? (streets.drawn?.zebras(camera.zoom) ?? []) : [];
    const unnamed = streets.drawn?.unnamed(camera.zoom) ?? [];
    const key = [
      ...view.drawn.map((tile) => `${tile.name}${tile.names === "in" ? "+" : ""}@${stepAt(tile.header, zoom)}`).sort(),
      zebras.length || unnamed.length ? `streets${streets.drawn!.version}` : "",
      ...[...view.pending].map(([name, above]) => `${name}<${above?.name ?? ""}`).sort(),
      tone,
      // What decides which layers show, besides the zoom.
      streets.name,
      this.marksVersion,
      this.plates.version,
    ].join(" ");
    const now = this.fades.now();
    if (key === this.placedFor) {
      const still = camera.zoom === this.placedZoom || !view.drawn.some((tile) => !tile.header.placeInView);
      if (still || (moving && now - this.placedAt < placedEvery)) return;
    }
    this.placedFor = key;
    this.placedZoom = camera.zoom;
    this.placedAt = now;

    const placing: Placing = new Map();
    const held = this.hold(view, zoom, placing);
    const plates = this.plates.ready(tone);
    const deep = view.drawn.filter((tile) => tile.header.placeInView);
    this.placeBaked(view, camera, placing, held, deep.length ? null : plates);
    if (deep.length) this.placeStreets(deep, zoom, placing, held, plates, streets, zebras, unnamed);
    this.commit(placing, now, 2 ** camera.zoom);
    if (view.complete) this.shownOnce = true;
  }

  private want(placing: Placing, tile: GpuTile, step: number) {
    const set = this.setOf(tile, step);
    let wanted = placing.get(set);
    if (!wanted) placing.set(set, (wanted = new Float32Array(tile.header.labels.length * 3)));
    return wanted;
  }

  /**
   * The labels up in the places of tiles still loading, kept up: those of
   * the tiles zoomed in or out from. Not once the view is more than a zoom
   * out from where they were laid out, where they'd crowd.
   */
  private hold({ z, pending }: TileView, zoom: number, placing: Placing): Held {
    const held: Held = { places: new Set(), labels: [] };
    if (!pending.size) return held;
    for (const { tile, step, values, showing } of this.live) {
      const { header, key } = tile;
      const { zoom: laidAt, placed } = header.steps[step];
      if (!showing || laidAt > zoom + 1.25) continue;
      for (const [label, at] of laidOut(placed)) {
        if (!values[label * 4]) continue;
        const { x, y, name, layer } = header.labels[label];
        // In tiles of its own zoom, then of the view's.
        const tx = key.x + x / header.extent;
        const ty = key.y + y / header.extent;
        const place = `${z}/${Math.floor(tx * 2 ** (z - key.z))}/${Math.floor(ty * 2 ** (z - key.z))}`;
        if (!pending.has(place) || this.isNamed(name, layer)) continue;
        const dx = values[label * 4 + 1];
        const dy = values[label * 4 + 2];
        this.want(placing, tile, step).set([1, dx, dy], label * 3);
        held.places.add(place);
        // Its box at the anchor it's at: its first, or the one it was shifted to.
        let o = at + 1;
        for (let k = 1; (dx || dy) && k <= placed[at + 5]; k++) if (Math.fround(placed[at + k * 6]) === dx && Math.fround(placed[at + k * 6 + 1]) === dy) o = at + 2 + k * 6;
        const world = 256 / 2 ** key.z;
        held.labels.push({ x: tx * world, y: ty * world, box: [placed[o], placed[o + 1], placed[o + 2], placed[o + 3]] });
      }
    }
    return held;
  }

  /**
   * The overview's labels, placed among each other as it was baked: all but
   * those the map's groups name, and those under its marks unless another of
   * their anchors is clear of them and of the labels shown, as MapLibre
   * would move them. Also those of its tiles standing in for one loading
   * whose place has no names up. Then the plates, if they're the overview's.
   */
  private placeBaked({ drawn, pending }: TileView, camera: Camera, placing: Placing, held: Held, plates: Plate[] | null) {
    const standIns = new Map<GpuTile, Box[]>();
    for (const [name, above] of pending) {
      if (!above || above.header.placeInView || held.places.has(name)) continue;
      const [z, x, y] = name.split("/").map(Number);
      const size = 2 ** (above.key.z - z) * above.header.extent;
      const left = x * size - above.key.x * above.header.extent;
      const top = y * size - above.key.y * above.header.extent;
      standIns.set(above, [...(standIns.get(above) ?? []), [left, top, left + size, top + size]]);
    }
    const baked = drawn.filter((tile) => !tile.header.placeInView);
    if (!baked.length && !standIns.size && !plates) return;
    const { left, top, scale } = cornerOf(camera);
    const marks = new BoxGrid();
    for (const [x, y, x1, y1, x2, y2] of this.marks) marks.add([x * scale - left + x1, y * scale - top + y1, x * scale - left + x2, y * scale - top + y2]);
    const lines = new BoxGrid();
    // Far out they lie over them, on their places.
    if (!underNames(camera.zoom)) boxLines(lines, this.lines, scale, left, top, frameOf([...baked, ...standIns.keys()], scale, left, top));
    const shown = new BoxGrid();
    /** Those under a mark, or up by another of their anchors, with theirs to try once the rest are placed. */
    const crowded: { wanted: Float32Array; label: number; name: string; at: number; x: number; y: number; placed: readonly number[]; city: boolean; kept: number }[] = [];
    for (const [tile, parts] of [...baked.map((tile) => [tile, null] as const), ...standIns]) {
      const { header } = tile;
      const step = stepAt(header, camera.zoom - 1);
      const { placed } = header.steps[step];
      const wanted = this.want(placing, tile, step);
      const t = tileTransform(camera, tile.key, header.extent);
      for (const [label, at] of laidOut(placed)) {
        const { name, layer, x: lx, y: ly } = header.labels[label];
        if (this.isNamed(name, layer)) continue;
        if (parts && !parts.some((part) => lx >= part[0] && ly >= part[1] && lx < part[2] && ly < part[3])) continue;
        const x = t.x + lx * t.perUnit;
        const y = t.y + ly * t.perUnit;
        const box: Box = [x + placed[at + 1], y + placed[at + 2], x + placed[at + 3], y + placed[at + 4]];
        const [wx, wy] = [(x + left) / scale, (y + top) / scale];
        const kept = this.anchorKept(name, wx, wy, scale, placed, at);
        if (!kept && marks.free(box) && lines.free(box)) {
          wanted[label * 3] = 1;
          shown.add(box);
          this.keepSide(name, wx, wy, scale, placed, at, 0);
        } else if (placed[at + 5]) crowded.push({ wanted, label, name, at, x, y, placed, city: cityLayers.has(layer), kept });
      }
    }
    for (const { wanted, label, name, at, x, y, placed, city, kept } of crowded) {
      // The one it's up by, then each in turn. A city's or a town's goes under a line rather than away.
      const anchors = placed[at + 5] + 1;
      for (let turn = -1; turn < anchors * (city ? 2 : 1); turn++) {
        const k = turn < 0 ? kept : turn % anchors;
        const o = boxAt(at, k);
        const box: Box = [x + placed[o], y + placed[o + 1], x + placed[o + 2], y + placed[o + 3]];
        if (!marks.free(box) || !shown.free(box) || (turn < anchors && !lines.free(box))) continue;
        wanted.set([1, k ? placed[o - 2] : 0, k ? placed[o - 1] : 0], label * 3);
        shown.add(box);
        this.keepSide(name, (x + left) / scale, (y + top) / scale, scale, placed, at, k);
        break;
      }
    }
    if (!plates) return;
    // After the labels, clear of them and of the marks.
    this.plates.show(
      plates.filter((plate) => {
        const box = plateBox(plate, plate.x * scale - left, plate.y * scale - top);
        if (!marks.free(box) || !lines.free(box) || !shown.free(box)) return false;
        shown.add(box);
        return true;
      }),
    );
  }

  /**
   * The street map's labels, placed in the view: those of every tile drawn,
   * at their step, most important first (labels shown before ahead of the
   * rest), each kept clear of those placed and of the map's groups and
   * dots; a point label tries its other anchors where its first is taken.
   * Placed on the world at the step's size, so placing again is only needed
   * as the step, the tiles or the marks change, not as the map zooms within
   * a step or pans. A street's name repeated along it takes the boxes its
   * letters do, some way from the last of the same, and lies on none of the
   * `zebras` unless its street would have none for twice as far. Where a
   * street has gone for a plan (`unnamed`), its name goes too.
   */
  private placeStreets(
    tiles: GpuTile[],
    zoom: number,
    placing: Placing,
    held: Held,
    plates: Plate[],
    { looks, batches }: Streets,
    zebras: ReturnType<StreetPainter["zebras"]>,
    unnamed: ReturnType<StreetPainter["unnamed"]>,
  ) {
    // Every tile of a zoom has the same steps, but those with their streets' names repeated.
    const stepZoom = Math.max(...tiles.map(({ header }) => header.steps[stepAt(header, zoom)].zoom));
    const scale = 2 ** (stepZoom + 1);
    const grid = new BoxGrid();
    for (const [x, y, x1, y1, x2, y2] of this.marks) grid.add([x * scale + x1, y * scale + y1, x * scale + x2, y * scale + y2]);
    const lines = new BoxGrid();
    boxLines(lines, this.lines, scale, 0, 0, frameOf(tiles, scale, 0, 0));
    for (const { x, y, box } of held.labels) grid.add([x * scale + box[0], y * scale + box[1], x * scale + box[2], y * scale + box[3]]);
    /** Boxes as far as `metres` to each side of a line on the ground, about as often along it. */
    const boxAlong = (grid: BoxGrid, line: readonly (readonly [number, number])[], metres: number) => {
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]].map(([x, y]) => [x * scale, y * scale]);
        const half = (metres / metresPerWorld(pointOf([line[i][0], line[i][1]])[0])) * scale;
        const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / half));
        for (let k = 0; k <= steps; k++) {
          const [x, y] = [a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps];
          grid.add([x - half, y - half, x + half, y + half]);
        }
      }
    };
    const crossings = new BoxGrid();
    // Half a zebra's breadth.
    for (const line of zebras) boxAlong(crossings, line, 2);
    /** By name, where a street of it is gone. */
    const without = new Map<string, BoxGrid>();
    for (const { name, line } of unnamed) {
      let grid = without.get(name);
      if (!grid) without.set(name, (grid = new BoxGrid()));
      // As far off as a dual carriageway's one name is from each of its ways.
      boxAlong(grid, line, 12);
    }
    const open = without.get(tunnels);
    /** Names lying on a zebra, for the streets that would have none otherwise: placed last. */
    const last: (() => void)[] = [];
    /** `layer`: the style's layer it's placed in, from the top (the plates between two); `kept`: up already. */
    type Entry = { layer: number; kept: boolean; order: number; id: string; x: number; y: number } & (
      | { plate: Plate }
      | { plate?: undefined; name: string; reach: number; city: boolean; wanted: Float32Array; label: number; at: number; placed: readonly number[]; chain?: readonly number[] }
    );
    const entries: Entry[] = [];
    // The plates, after the towns' and cities' names, before every other's.
    const under = batches.find((batch) => batch.layer === platesUnder);
    const plateLayer = under ? 1000 - Math.floor(under.order / 1000) + 0.5 : -1;
    for (const plate of plates)
      entries.push({ layer: plateLayer, kept: false, order: plate.rank, id: `${plate.id}|${plate.x}|${plate.y}`, x: plate.x * scale, y: plate.y * scale, plate });
    // Labels of layers not shown at this zoom take no room.
    const unseen = new Set(batches.flatMap((batch, row) => (batch.kind === "text" && !looks.shows(row) ? batch.layer : [])));
    for (const tile of tiles) {
      const { header, key, name: tileName } = tile;
      const step = stepAt(header, zoom);
      const { placed, chains } = header.steps[step];
      const wanted = this.want(placing, tile, step);
      const unit = (512 * 2 ** (stepZoom - key.z)) / header.extent;
      const up = (this.sets.get(tile) ?? []).filter((set) => set?.showing);
      for (const [label, at] of laidOut(placed)) {
        const { name, layer, x, y, order = 0 } = header.labels[label];
        if (unseen.has(layer) || this.isNamed(name, layer)) continue;
        const gone = layer.startsWith("highway_name") ? [without.get(name), isTunnelName(name) ? open : undefined] : [];
        const [atX, atY] = [(key.x * header.extent + x) * unit, (key.y * header.extent + y) * unit];
        if (gone.some((grid) => grid && !grid.free([atX, atY, atX, atY]))) continue;
        const [kind, reach] = reachOf(layer);
        entries.push({
          layer: Math.floor(order / 1e7),
          kept: up.some((set) => set!.values[label * 4]),
          order,
          id: `${tileName}|${label}`,
          x: (key.x * header.extent + x) * unit,
          y: (key.y * header.extent + y) * unit,
          name: `${kind}|${name}`,
          reach,
          city: cityLayers.has(layer),
          wanted,
          label,
          at,
          placed,
          chain: chains?.[label],
        });
      }
    }
    // Layer by layer; within one, those shown before first, so labels stay
    // put as tiles come and go.
    entries.sort((a, b) => a.layer - b.layer || Number(b.kept) - Number(a.kept) || a.order - b.order || (a.id < b.id ? -1 : 1));
    const shown: Plate[] = [];
    // Where each name is up already: some places are on OpenStreetMap twice.
    const named = new Map<string, [x: number, y: number][]>();
    for (const entry of entries) {
      const { x, y, plate } = entry;
      if (plate) {
        const box = plateBox(plate, x, y);
        if (!grid.free(box) || !lines.free(box)) continue;
        grid.add(box);
        shown.push(plate);
        continue;
      }
      // Its first anchor, then its others, each one's box after its shift.
      const { name, reach, city, placed, at, wanted, label, chain } = entry;
      if (chain) {
        const [half] = chain;
        const boxes: Box[] = [];
        for (let i = 1; i < chain.length; i += 2) boxes.push([x + chain[i] - half, y + chain[i + 1] - half, x + chain[i] + half, y + chain[i + 1] + half]);
        /** Placed, if nothing's in its way and its street's next is as far off as given. */
        const place = (apart: number) => {
          const same = named.get(name) ?? [];
          if (same.some((other) => Math.hypot(other[0] - x, other[1] - y) < apart)) return;
          // Down the street's middle; where a project's line lies there, beside that.
          for (const [dx, dy] of besideLine(chain)) {
            const moved = boxes.map(([x0, y0, x1, y1]): Box => [x0 + dx, y0 + dy, x1 + dx, y1 + dy]);
            if (!moved.every((box) => grid.free(box) && lines.free(box))) continue;
            for (const box of moved) grid.add(box);
            named.set(name, [...same, [x, y]]);
            wanted.set([1, dx, dy], label * 3);
            return;
          }
        };
        if (boxes.every((box) => crossings.free(box))) place(sameNameGap);
        else last.push(() => place(2 * sameNameGap));
        continue;
      }
      const alike = named.get(name) ?? [];
      if (alike.some((other) => Math.hypot(other[0] - x, other[1] - y) < reach)) continue;
      // A city's or a town's goes under a line rather than away.
      const tries = placed[at + 5] + 1;
      const said = name.slice(name.indexOf("|") + 1);
      const kept = this.anchorKept(said, x / scale, y / scale, scale, placed, at);
      for (let turn = -1; turn < tries * (city ? 2 : 1); turn++) {
        const k = turn < 0 ? kept : turn % tries;
        const o = boxAt(at, k);
        const box: Box = [x + placed[o], y + placed[o + 1], x + placed[o + 2], y + placed[o + 3]];
        if (!grid.free(box) || (turn < tries && !lines.free(box))) continue;
        grid.add(box);
        wanted.set([1, k ? placed[o - 2] : 0, k ? placed[o - 1] : 0], label * 3);
        named.set(name, [...alike, [x, y]]);
        this.keepSide(said, x / scale, y / scale, scale, placed, at, k);
        break;
      }
    }
    for (const place of last) place();
    this.plates.show(shown);
  }

  // -------------------------------------------------------------------------
  // Their coming and going.

  /** Turns the labels to what a placing wants of them: those going first, then those coming, each taking over from the same name going near it. */
  private commit(placing: Placing, now: number, scale: number) {
    /** Names going but still seen, by layer and name: where on the world, and of which set. */
    const going = new Map<string, { set: LabelSet; label: number; x: number; y: number }[]>();
    const idOf = ({ tile: { header } }: LabelSet, label: number) => `${header.labels[label].layer}|${header.labels[label].name}`;
    const worldOf = ({ tile: { key, header } }: LabelSet, label: number) => {
      const size = 256 / 2 ** key.z;
      return { x: (key.x + header.labels[label].x / header.extent) * size, y: (key.y + header.labels[label].y / header.extent) * size };
    };
    for (const set of this.live) {
      const wanted = placing.get(set);
      const { values } = set;
      for (let label = 0; label < set.tile.header.labels.length; label++) {
        if (values[label * 4] && !wanted?.[label * 3]) {
          values[label * 4 + 3] = this.shownOnce ? this.fades.turned(false, this.opacity(set, label, now), now) : now;
          values[label * 4] = 0;
          set.showing--;
          set.changed = true;
          set.until = Math.max(set.until, values[label * 4 + 3]);
        }
        if (values[label * 4] || values[label * 4 + 3] <= now) continue;
        const id = idOf(set, label);
        const list = going.get(id);
        const one = { set, label, ...worldOf(set, label) };
        if (list) list.push(one);
        else going.set(id, [one]);
      }
    }
    for (const [set, wanted] of placing) {
      const { values } = set;
      for (let label = 0; label * 3 < wanted.length; label++) {
        if (!wanted[label * 3]) continue;
        const at = label * 4;
        const dx = Math.fround(wanted[label * 3 + 1]);
        const dy = Math.fround(wanted[label * 3 + 2]);
        if (!values[at]) {
          let from = this.shownOnce ? this.opacity(set, label, now) : 1;
          const alike = going.get(idOf(set, label));
          if (alike) {
            const { x, y } = worldOf(set, label);
            for (const other of alike) {
              if (other.set === set || Math.hypot(other.x - x, other.y - y) * scale > sameName) continue;
              from = Math.max(from, this.opacity(other.set, other.label, now));
              other.set.values[other.label * 4 + 3] = now;
              other.set.changed = true;
            }
          }
          values[at] = 1;
          values[at + 3] = this.fades.turned(true, from, now);
          set.showing++;
          set.until = Math.max(set.until, values[at + 3] + this.fades.length);
        } else if (values[at + 1] === dx && values[at + 2] === dy) continue;
        values[at + 1] = dx;
        values[at + 2] = dy;
        set.changed = true;
      }
      if (set.showing) this.live.add(set);
    }
  }

  // -------------------------------------------------------------------------
  // Drawing them.

  /** The letters of a set's labels that show, or still fade, in and round the view (`left`, `top`: its corner, both in the tile's units, `perUnit` CSS pixels each) put on the GPU to be drawn alone, in their order. */
  private gather(set: LabelSet, mesh: Mesh, now: number, { width, height }: Camera, left: number, top: number, perUnit: number) {
    const { runs, values, tile, step } = set;
    const { labels } = tile.header;
    const [roundX, roundY] = [labelReach + width * gatherRound, labelReach + height * gatherRound];
    const [x0, y0, x1, y1] = (set.area = [left - roundX / perUnit, top - roundY / perUnit, left + (width + roundX) / perUnit, top + (height + roundY) / perUnit]);
    const seen = runs.filter(({ label }) => {
      if (!values[label * 4] && values[label * 4 + 3] <= now) return false;
      const { x, y } = labels[label];
      return x >= x0 && x <= x1 && y >= y0 && y <= y1;
    });
    const letters = seen.reduce((sum, { count }) => sum + count, 0);
    const indices = mesh.indexSize === 4 ? new Uint32Array(letters * 6) : new Uint16Array(letters * 6);
    set.drawn = [];
    let at = 0;
    for (const { draw, first, count } of seen) {
      const { batch } = tile.steps[step].draws[draw];
      const last = set.drawn[set.drawn.length - 1];
      if (last?.batch === batch) last.count += count * 6;
      else set.drawn.push({ batch, first: at, count: count * 6 });
      for (let corner = first * 4; corner < (first + count) * 4; corner += 4) {
        indices[at++] = corner;
        indices[at++] = corner + 1;
        indices[at++] = corner + 2;
        indices[at++] = corner + 1;
        indices[at++] = corner + 3;
        indices[at++] = corner + 2;
      }
    }
    const { gl } = this;
    gl.bindVertexArray(mesh.vao);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.DYNAMIC_DRAW);
  }

  /** Draws every label to be seen, halos under letters; says whether any is still fading. `keep` is told each tile with some. */
  draw(camera: Camera, px: Px, sources: Record<TileSource, { looks: BatchLooks; atlas: WebGLTexture | null; size: { width: number; height: number } }>, keep: (tile: GpuTile) => void) {
    const { gl } = this;
    const { program, uniforms } = this.program;
    const now = this.fades.now();
    let fading = false;
    let bound: TileSource | null = null;
    gl.useProgram(program);
    gl.uniform2fv(uniforms.u_px, px);
    this.fades.set(gl, uniforms.u_clock, now);
    gl.uniform1i(uniforms.u_labels, 1);
    for (const set of this.live) {
      if (!set.showing && now >= set.until) {
        this.live.delete(set);
        if (this.retired.has(set.tile)) this.free(set);
        continue;
      }
      const { tile, mesh } = set;
      keep(tile);
      if (now < set.until) fading = true;
      const { looks, atlas, size } = sources[tile.source];
      if (!mesh || !atlas) continue;
      if (bound !== tile.source) {
        bound = tile.source;
        bindTexture(gl, 0, atlas, uniforms.u_atlas);
        gl.uniform2f(uniforms.u_atlas_size, size.width, size.height);
        looks.looks.use(uniforms);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, set.texture);
      if (set.changed) {
        set.changed = false;
        const [width, height] = rows(tile.header.labels.length);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, set.values);
        set.area = nowhere;
      }
      const t = tileTransform(camera, tile.key, tile.header.extent);
      const [left, top, reach] = [-t.x / t.perUnit, -t.y / t.perUnit, labelReach / t.perUnit];
      const { area } = set;
      if (left - reach < area[0] || top - reach < area[1] || left + camera.width / t.perUnit + reach > area[2] || top + camera.height / t.perUnit + reach > area[3]) this.gather(set, mesh, now, camera, left, top, t.perUnit);
      if (!set.drawn.length) continue;
      gl.uniform2f(uniforms.u_scale, t.perUnit * px[0], t.perUnit * px[1]);
      gl.uniform2f(uniforms.u_offset, t.x * px[0] - 1, 1 + t.y * px[1]);
      gl.bindVertexArray(mesh.vao);
      // Its layers' letters lie one after another: drawn as one, those the zoom shows.
      const draws = set.drawn;
      for (const halo of [1, 0]) {
        gl.uniform1i(uniforms.u_halo, halo);
        for (let i = 0; i < draws.length; ) {
          let count = 0;
          let j = i;
          for (; j < draws.length && looks.shows(draws[j].batch); j++) count += draws[j].count;
          if (count) drawRange(gl, mesh, draws[i].first, count);
          i = j + 1;
        }
      }
    }
    gl.bindVertexArray(null);
    return fading;
  }
}

const plateBox = ({ w, h }: Plate, x: number, y: number): Box => [x - w / 2 - platePadding, y - h / 2 - platePadding, x + w / 2 + platePadding, y + h / 2 + platePadding];
