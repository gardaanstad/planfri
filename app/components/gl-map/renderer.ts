/**
 * The map's own renderer: the baked overview (app/lib/baked-tiles.ts) and
 * the street map past it, and over them streets drawn to scale (streets.ts),
 * the transit layer and the projects, drawn with WebGL2 by a handful of small
 * programs and no style to read. Works on a page's canvas or in a worker's
 * OffscreenCanvas alike.
 *
 * Each kind of thing has a layer of its own: tiles.ts (which tiles, and
 * their loading), looks.ts (what their batches look like at the zoom),
 * label-layer.ts and plates.ts, raster.ts, transit/layer.ts (its code read
 * once it's asked for) and shapes.ts. This puts them together, frame by frame.
 */
import { colorAt, inColumns, type Manifest, sampleAt, tileColumns, type Tone } from "../../lib/baked-tiles";
import { streetStrength } from "../../lib/street-look";
import { streetTileZoom } from "../../lib/street-tiles";
import { goesAway, stepsBack } from "../../lib/transit-look";
import { type Camera, cornerOf, type TileKey, tilesFor, tileTransform } from "./camera";
import { GroundDashes } from "./dashes";
import { Fades } from "./fades";
import { compile, drawRange, newTexture, premultiply, type Program, type Px } from "./gl";
import { underNames } from "./sizes";
import type { Command } from "./commands";
import { LabelLayer, type Mark } from "./label-layer";
import { BatchLooks } from "./looks";
import { PlateLayer } from "./plates";
import { RasterLayer } from "./raster";
import * as shaders from "./shaders";
import { ShapeLayer } from "./shapes";
import { streetAtlasSize } from "./sources";
import type { BaseFiles, Heard } from "./start";
import type { StreetFrame, StreetLook, StreetPainter, StreetSet, StreetSheet } from "./streets";
import { type GpuTile, type TileSource, TileStore, type TileView } from "./tiles";
import { Still } from "./still";
import type { TransitLayer, TransitShow } from "./transit/layer";
import type { VehiclesShow } from "./transit/vehicles";
import { repeatedFrom } from "./vector/labels";

/**
 * What a frame drew: whether all the view needs is in (`complete`); the
 * share of the view the base map's tiles covered, as themselves or stood in
 * for by those above or under them (`covered`: 1 with none to draw, less is
 * ground showing bare); whether labels or dashes are still fading
 * (`animating`), for another frame to follow; and how long until the live
 * vehicles alone are to be drawn again (`glide`, in milliseconds; Infinity
 * with none on their way, null with none at all), and how many it drew.
 */
export type Drawn = { complete: boolean; tiles: number; covered: number; dots: number; animating: boolean; glide: number | null; vehicles: number };

/** The ground with no base map (the specs' builds), in each tone: near the overview's land. */
const plainGround: Record<Tone, number[]> = { light: [0.949, 0.949, 0.937, 1], dark: [0.067, 0.071, 0.071, 1] };
/** Until the first frame: the page's own ground under the map (`surface-muted` in globals.css), so that nothing shows but that. */
const waitingGround: Record<Tone, number[]> = { light: [0.945, 0.953, 0.941], dark: [0.086, 0.102, 0.094] };
/** OpenStreetMap's own ground. */
const rasterGround = [0.95, 0.94, 0.91, 1];

/** The base map's roads and paths, though not their names: gone where streets are drawn to scale. */
const isRoad = (layer: string) => /^(road|bridge|tunnel)_(lines|core)|^highway_path/.test(layer);

/** A streets' tile's place, by its key ("15/x/y"). */
function keyFrom(key: string): TileKey {
  const [z, x, y] = key.split("/").map(Number);
  return { z, x, y };
}

/** A box on the canvas, in device pixels from its bottom left. */
type CanvasBox = [x0: number, y0: number, x1: number, y1: number];

const boxRound = (parts: readonly { box: CanvasBox }[]) =>
  parts.map(({ box }) => box).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);

/** How far past its edge a line may be drawn, in CSS pixels: half the broadest there is. */
const lineReach = 80;

/** Whether the renderer runs on the page's thread, rather than in a worker. */
const onPage = typeof document !== "undefined";

const sources = {
  fill: [shaders.fillVertex, shaders.fillFragment],
  line: [shaders.lineVertex, shaders.lineFragment],
  text: [shaders.textVertex, shaders.textFragment],
  dot: [shaders.dotVertex, shaders.dotFragment],
  icon: [shaders.iconVertex, shaders.imageFragment],
  raster: [shaders.rasterVertex, shaders.rasterFragment],
  still: [shaders.stillVertex, shaders.stillFragment],
} as const;
type Programs = Record<keyof typeof sources, Program>;

/** The base map drawn from tiles: the overview and the street map past it, each source's batches as looks, and their labels. */
type Base = { manifest: Manifest; tiles: TileStore; looks: Record<TileSource, BatchLooks>; /** The same without its roads, under streets drawn to scale. */ bare: Record<TileSource, BatchLooks>; atlas: WebGLTexture; labels: LabelLayer; plates: PlateLayer };
/** What's drawn, once the programs are made. */
type Layers = { programs: Programs; base: Base | null; raster: RasterLayer; shapes: ShapeLayer; still: Still };

/** How much shows of the base map's roads, and its neighbourhoods' names, under the transit layer. */
const quietRoads = 0.6;

export class GlRenderer {
  private gl: WebGL2RenderingContext;
  private layers: Layers | null = null;
  /** What was given to draw before the programs were made, taken up in turn once they are. */
  private waiting: ((layers: Layers) => void)[] = [];
  private tone: Tone = "light";
  private camera: Camera = { x: 128, y: 128, zoom: 4, width: 1, height: 1 };
  /** The view the map is on its way to, if it knows. */
  private heading: Camera | null = null;
  private dpr = 1;
  /** Dashed lines' patterns, held to the ground as the map zooms. */
  private dashes = new GroundDashes();
  /** The base map's names and plates coming and going. */
  private fades = new Fades();
  /** The hand, a flight or a throw is moving the map. */
  private moving = false;
  /** The roads' plates are to be placed again, once the map is still and its tiles are in. */
  private platesStale = true;

  /** `base` is where the baked base map is served; null draws none (the specs' builds). */
  constructor(
    private canvas: HTMLCanvasElement | OffscreenCanvas,
    private base: string | null,
    private heard: Pick<Heard, "onChange" | "onPlates" | "onTransit">,
    /** Its context is lost: it draws no more. */
    onLost: () => void,
  ) {
    const gl = canvas.getContext("webgl2", {
      antialias: true,
      alpha: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      // On the GPU the browser draws the page with: a frame is a few hundred
      // draws, and asking a laptop for its faster one ("high-performance")
      // keeps that awake for as long as the map is open.
      powerPreference: "default",
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error("No WebGL2");
    this.gl = gl;
    // The browser took the context (a driver reset, a phone short of
    // memory), and all that was drawn with: whoever made this puts another
    // map in its place.
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      onLost();
    });
  }

  /** The programs compiled, in parallel, while the base map's letters come; null files with no base map. */
  async init(files: BaseFiles | null) {
    const { gl } = this;
    const making = Object.entries(sources).map(([name, [vertex, fragment]]) => [name, compile(gl, vertex, fragment)] as const);
    const atlas = await files?.atlas;
    const programs = Object.fromEntries(making.map(([name, make]) => [name, make()])) as Programs;
    const layers: Layers = {
      programs,
      base: files && atlas && this.base ? this.makeBase(programs, this.base, files, atlas) : null,
      raster: new RasterLayer(gl, programs.raster),
      shapes: new ShapeLayer(gl, programs),
      still: new Still(gl, programs.still),
    };
    layers.raster.onChange = this.heard.onChange;
    this.layers = layers;
    for (const give of this.waiting.splice(0)) give(layers);
  }

  private makeBase(programs: Programs, base: string, { manifest, tiles: opening }: BaseFiles, bitmap: ImageBitmap): Base {
    const { gl } = this;
    const atlas = newTexture(gl, true);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, bitmap);
    bitmap.close();
    const tiles = new TileStore(gl, programs, base, manifest, opening);
    const plates = new PlateLayer(gl, programs.icon, this.fades, this.dpr);
    const labels = new LabelLayer(gl, programs.text, plates, this.fades);
    tiles.onChange = () => {
      this.platesStale = true;
      this.heard.onChange();
    };
    tiles.onDrop = (tile) => labels.drop(tile);
    tiles.onRelabel = (before) => labels.retire(before);
    plates.onWanted = this.heard.onPlates;
    return { manifest, tiles, looks: { baked: new BatchLooks(gl), streets: new BatchLooks(gl) }, bare: { baked: new BatchLooks(gl), streets: new BatchLooks(gl) }, atlas, labels, plates };
  }

  /** Gives the layers something to draw: now, or once they're made. */
  private give(give: (layers: Layers) => void) {
    if (this.layers) give(this.layers);
    else this.waiting.push(give);
  }

  get ready() {
    return this.layers !== null;
  }

  /** Whether it draws the street map past the baked overview (the bake wrote its style). */
  get streetsDrawn() {
    return Boolean(this.layers?.base?.manifest.streets);
  }

  /**
   * Stops the workers and lets go of the context at once: a page may only
   * have so many, and the browser takes the oldest map's as one too many is
   * made.
   */
  destroy() {
    this.layers?.base?.tiles.destroy();
    this.layers = null;
    this.transit?.destroy();
    this.transit = null;
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  /** Takes in what the page tells it. */
  tell(command: Command) {
    switch (command.type) {
      case "camera":
        this.camera = command.camera;
        this.heading = command.heading;
        return;
      case "size": {
        const { camera, dpr } = command;
        this.dpr = dpr;
        this.layers?.base?.plates.setRatio(dpr);
        const width = Math.max(1, Math.round(camera.width * dpr));
        const height = Math.max(1, Math.round(camera.height * dpr));
        if (this.canvas.width !== width) this.canvas.width = width;
        if (this.canvas.height !== height) this.canvas.height = height;
        // An opaque canvas is black until it's drawn on.
        if (!this.layers) this.clear(waitingGround[this.tone]);
        this.camera = camera;
        this.heading = null;
        return;
      }
      case "tone":
        this.tone = command.tone;
        return;
      case "motion":
        this.dashes.fade = command.reduced ? 0 : 300;
        this.fades.setReducedMotion(command.reduced);
        this.reducedMotion = command.reduced;
        if (this.streets) this.streets.reducedMotion = command.reduced;
        return;
      case "moving":
        this.moving = command.moving;
        if (!command.moving) this.platesStale = true;
        return;
      case "hidden":
        this.hidden = { names: command.names, marks: command.marks };
        this.transit?.setAround(command.marks);
        return this.give(() => this.hideLabels());
      case "plates":
        this.layers?.base?.plates.add(command.images);
        return this.heard.onChange();
      case "geometries":
        return this.give(({ shapes, base }) => {
          shapes.setGeometries(command.keys, command.geometries);
          base?.labels.setLines(shapes.linesUp());
        });
      case "draws":
        return this.give(({ shapes, base }) => {
          shapes.setDraws(command.strokes, command.dots, command.stepBack);
          base?.labels.setLines(shapes.linesUp());
        });
      case "raster":
        return this.give(({ raster }) => raster.set(command.template));
      case "streets":
        return this.giveStreets(command);
      case "streetLook":
        if (command.look.gone || this.streetLook.gone) this.platesStale = true;
        this.streetLook = command.look;
        // The page follows the streets: some are on their way.
        void this.paintStreets();
        return;
      case "serveTiles":
        return this.give(({ base }) => base?.tiles.serve(command.port));
      case "transit":
        return this.showTransit(command.show);
      case "vehicles":
        this.vehicles = command.show;
        if (!command.show) this.layers?.still.drop();
        return this.transit?.showVehicles(command.show);
    }
  }

  // -------------------------------------------------------------------------
  // The transit layer (transit/layer.ts), while it's on.

  private transit: TransitLayer | null = null;
  private transitShow: TransitShow | null = null;
  /** Its live vehicles, kept for it while its code comes. */
  private vehicles: VehiclesShow | null = null;
  /** The last of its versions the base map's labels were told of. */
  private transitVersion = -1;
  /** What the page has the base map's labels leave out and keep clear of: its projects' groups and dots. */
  private hidden: { names: Set<string>; marks: Mark[] } = { names: new Set(), marks: [] };

  /** Turned off, it's let go of; its code is read as it's first turned on. */
  private showTransit(changed: TransitShow | Partial<TransitShow> | null) {
    const show = (this.transitShow = changed && ({ ...this.transitShow, ...changed } as TransitShow));
    if (this.transit) {
      if (show) return this.transit.show(show);
      this.transit.destroy();
      this.transit = null;
      this.hideLabels();
      return;
    }
    if (!show) return;
    this.give(() => {
      import("./transit/layer").then(
        ({ TransitLayer }) => {
          if (this.transit || !this.transitShow || !this.layers) return;
          this.transit = new TransitLayer(
            this.gl,
            this.fades,
            this.heard.onTransit,
            this.heard.onChange,
          );
          this.transit.setAround(this.hidden.marks);
          this.transit.show(this.transitShow);
          if (this.vehicles) this.transit.showVehicles(this.vehicles);
          this.heard.onChange();
        },
        // Its code didn't come (a deploy since the page was read): the map goes on without.
        (error) => console.error("The transit layer", error),
      );
    });
  }

  /** The base map's labels keep off the page's groups and dots, and the transit layer, whose names they leave to it. */
  private hideLabels() {
    const { transit, hidden } = this;
    this.transitVersion = transit?.version ?? -1;
    this.layers?.base?.labels.setHidden(
      transit?.named.size ? new Set([...hidden.names, ...transit.named]) : hidden.names,
      transit?.keepClear.length ? [...hidden.marks, ...transit.keepClear] : hidden.marks,
      transit?.titles,
      transit?.brought,
    );
  }

  /** Its stations and names placed for the view, before the labels under them are. */
  private readyTransit() {
    if (!this.transit) return;
    this.transit.update(this.camera);
    if (this.transit.version !== this.transitVersion) this.hideLabels();
  }

  // -------------------------------------------------------------------------
  // Streets drawn to scale (streets.ts): today's are the base map close in,
  // planned layouts and the picked way lie over them, under the transit
  // layer and the labels. Nothing at all until some are given, nor their
  // code before then: a fifth of the renderer's, which the map would wait
  // for as it comes up.

  private streets: StreetPainter | null = null;
  private streetsCode: typeof import("./streets") | null = null;
  /** Its code on its way, or failed: then no streets are drawn. */
  private streetsRead: Promise<void> | null = null;
  /** What was given before it came. */
  private streetsDue: Extract<Command, { type: "streets" }>[] = [];

  private paintStreets() {
    return (this.streetsRead ??= import("./streets").then(
      (code) => {
        this.streetsCode = code;
        const due = this.streetsDue.splice(0);
        for (const command of due) this.giveStreets(command);
        if (due.length) this.heard.onChange();
      },
      (error: unknown) => console.error(error),
    ));
  }
  private giveStreets(command: Extract<Command, { type: "streets" }>) {
    const { group, keys, meshes } = command;
    if (!this.streetsCode) {
      // Taking away what never came isn't worth it.
      if (keys.length || this.streetsDue.length) {
        this.streetsDue.push(command);
        void this.paintStreets();
      }
      return;
    }
    if (!keys.length && !this.streets) return;
    if (!this.streets) {
      this.streets = new this.streetsCode.StreetPainter(this.gl);
      this.streets.reducedMotion = this.reducedMotion;
    }
    this.streets.update(group, keys, meshes);
  }
  private streetLook: StreetLook = {};
  private reducedMotion = false;

  /** What a frame's streets are drawn by. */
  private get streetFrame(): StreetFrame {
    return { zoom: this.camera.zoom, ...this.streetsCode!.ownPlace(this.camera) };
  }

  /**
   * Today's streets in some tiles, where they're in, as one picture with the
   * base map's: its land, what of the streets lies on that, its houses over
   * it, then the carriageways. The base map's own roads, which stand in for
   * them till then, aren't in it, so it fades in over the map with them.
   * Returns the share of the view they cover.
   */
  private drawToday(streets: StreetPainter, frame: StreetFrame, { keys }: StreetSet, view: TileView, { bare }: Base, ground: readonly number[], px: Px, aside = false) {
    const inThem = (x: number, y: number) => keys.has(`${streetTileZoom}/${x}/${y}`);
    const planned = streets.hasLand(frame);
    const verges = planned || streets.hasLand(frame, keys);
    const land = this.drawTiles(view, bare, px, { where: inThem, levels: [0, verges ? 0 : 1], ground: aside ? ground : undefined });
    if (verges) {
      streets.drawToday(frame, keys, "land");
      if (planned) streets.drawPlannedLand(frame, [...keys].map((key) => this.boxOf(keyFrom(key))));
      this.drawTiles(view, bare, px, { where: inThem, levels: [1, 1] });
    }
    streets.drawToday(frame, keys, "under");
    streets.leaveOut(frame, keys, () => void this.drawTiles(view, bare, px, { where: inThem, levels: [2, 2] }));
    streets.drawToday(frame, keys, "over");
    return land;
  }

  // -------------------------------------------------------------------------
  // Drawing.

  /** Asks for the view's tiles now, without drawing. */
  prefetch() {
    this.layers?.base?.tiles.prefetch(this.camera);
  }

  /** Draws the view. */
  draw(): Drawn {
    const { gl, layers, camera } = this;
    if (!layers) return { complete: false, tiles: 0, covered: 0, dots: 0, animating: false, glide: null, vehicles: 0 };
    const { base, raster, shapes, still } = layers;
    const px: Px = [2 / camera.width, -2 / camera.height];
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.dashes.update(camera, performance.now());
    this.readyTransit();
    let drawn: Omit<Drawn, "dots" | "animating" | "glide" | "vehicles"> = { complete: true, tiles: 0, covered: 1 };
    let fading = false;
    if (base && !raster.on) ({ fading, ...drawn } = this.drawBase(base, px));
    else {
      // OpenStreetMap's own map where chosen; without any base map (the
      // specs' builds), the ground in its tone.
      const { streets } = this;
      const frame = streets && this.streetFrame;
      streets?.setTone(this.tone);
      const today = streets?.sets(frame!) ?? { sets: [], fading: false };
      const drawSet = ({ keys }: StreetSet) => {
        for (const part of ["land", "under", "over"] as const) streets!.drawToday(frame!, keys, part);
      };
      const sheets = today.sets.map((set) => (set.strength < 1 ? streets!.aside(set.strength, () => drawSet(set)) : null));
      const over = streets?.asideOver(frame!) ?? [];
      this.clear(raster.on ? rasterGround : plainGround[this.tone]);
      const { complete, drawn: tiles } = raster.draw(camera);
      drawn = { complete, tiles, covered: 1 };
      for (const [i, sheet] of sheets.entries()) {
        if (sheet) streets!.lay(sheet);
        else drawSet(today.sets[i]);
      }
      fading = today.fading;
      if (streets) streets.drawOver(frame!, over);
      this.transit?.drawLines(camera, px, this.dpr, this.dashes);
      shapes.drawStrokes(camera, px, this.dpr, this.dashes);
      if (underNames(camera.zoom)) shapes.drawDots(camera, px, this.dpr);
    }
    const turning = this.transit?.drawMarks(camera, px, this.dpr) ?? false;
    if (!underNames(camera.zoom)) shapes.drawDots(camera, px, this.dpr);
    const animating = fading || turning || this.dashes.fading;
    // Standing still, it's kept as it is for the vehicles to glide over.
    if (this.transit?.vehiclesGlide && !this.moving && !animating) still.take(this.canvas);
    else still.stale();
    return { ...drawn, dots: shapes.size, animating, glide: this.vehicles && (this.transit?.drawVehicles(camera, px, this.dpr) ?? Infinity), vehicles: this.transit?.vehiclesDrawn ?? 0 };
  }

  /**
   * Draws the vehicles alone, over the map as it was last drawn: a frame of
   * theirs costs next to nothing while they glide and the map stands still.
   * How long until the next (`Drawn.glide`), or null where the map is to be
   * drawn with them.
   */
  glide(): number | null {
    const { gl, layers, camera, transit } = this;
    if (!layers || !transit || !layers.still.taken) return null;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    layers.still.draw();
    return transit.drawVehicles(camera, [2 / camera.width, -2 / camera.height], this.dpr);
  }

  private clear([r, g, b]: readonly number[]) {
    this.gl.clearColor(r, g, b, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  /** The base map: its tiles' shapes (or, while they load, those standing in for them), the transit network, then its labels. */
  private drawBase(base: Base, px: Px) {
    const { manifest, tiles, looks, bare, atlas, labels, plates } = base;
    const { camera, tone, dpr, streets, streetLook } = this;
    const zoom = camera.zoom - 1;
    const land = manifest.batches.find((batch) => batch.kind === "background")?.paint[tone];
    const ground: readonly number[] = land ? premultiply(colorAt(land["background-color"] as number[][], zoom), sampleAt(land["background-opacity"] as number[], zoom)) : [1, 1, 1, 1];
    const view = tiles.view(camera, this.heading);
    // The base map's own railways and ferries step back while the transit
    // layer draws them, and its stations go. Its roads too, a little, and
    // the names of neighbourhoods: it's the lines and stations that are read.
    // The network at rest is part of the map: only its own lines and stations
    // give way to it, and in another year than this the railways there are today.
    const { transit } = this;
    const rest = transit?.atRest;
    const { away = null } = transit ?? {};
    const railways = away !== null ? 0 : 1 - 0.65 * (transit?.covers(camera.zoom) ?? 0);
    // Before there were motorways, today's roads are a trace of what's to come.
    const roads = away !== null && away < 1960 ? 0.45 : 1;
    const strength = (layer: string) => {
      if (!transit) return 1;
      // At rest it names today's stations, whose signs are then the network's own.
      if (goesAway(layer)) return rest && away === null && !layer.endsWith("_sign") ? 1 : 0;
      if (rest) return layer === "ferry" ? 1 : stepsBack(layer) ? railways : isRoad(layer) ? roads : 1;
      return stepsBack(layer) ? 0.35 : isRoad(layer) || /^place_(suburb|village|other)/.test(layer) ? quietRoads : 1;
    };
    const look = { tone, zoom, dpr, dashes: this.dashes, strengths: transit ? `${rest} ${away} ${railways} ${roads}` : "" };
    streets?.setTone(tone);
    const frame = streets && this.streetFrame;
    const { sets, fading: arriving } = streets?.sets(frame!) ?? { sets: [], fading: false };
    for (const source of ["baked", "streets"] as const) {
      looks[source].update(tiles.batches[source], { ...look, strength });
      if (sets.length) bare[source].update(tiles.batches[source], { ...look, strength: (layer) => (isRoad(layer) ? 0 : strength(layer)) });
    }
    if (sets.length) this.inSight = tilesFor(camera, streetTileZoom).flatMap(({ x, y, z }) => {
      const box = this.boxOf({ x, y, z });
      return box[2] > box[0] && box[3] > box[1] ? [{ x, y, box }] : [];
    });
    // What shows at part of its strength is drawn first of all, aside: once
    // begun on the canvas, a phone's GPU does best to stay there.
    const sheets = new Map<StreetSet, StreetSheet | null>();
    // So is one some houses are left out of, which the canvas can't.
    const covers = new Map<StreetSet, number>();
    for (const set of sets) {
      const razes = streets!.razes(frame!, set.keys);
      if (set.strength < 1 || razes) sheets.set(set, streets!.aside(set.strength, () => void covers.set(set, this.drawToday(streets!, frame!, set, view, base, ground, px, true)), razes));
    }
    const over = streets?.asideOver(frame!, true) ?? [];
    this.clear(ground);
    this.clearBeyond(manifest, px);
    // Where streets are in whole, the map is theirs; everywhere else, the base map's own.
    const whole = sets.find(({ strength }) => strength === 1);
    const where = whole && ((x: number, y: number) => !whole.keys.has(`${streetTileZoom}/${x}/${y}`));
    // A plan's verges lie on the land there too, under the water and the rest.
    const verges = Boolean(streets && streetStrength(camera.zoom) > 0 && streets.hasLand(frame!));
    let covered = this.drawTiles(view, looks, px, { where, ...(verges && { levels: [0, 0] }) });
    if (verges) {
      streets!.drawPlannedLand(frame!);
      this.drawTiles(view, looks, px, { where, levels: [1, 2] });
    }
    if (streets) {
      if (whole) covered += (sheets.get(whole) && covers.get(whole)) ?? this.drawToday(streets, frame!, whole, view, base, ground, px);
      for (const sheet of sheets.values()) if (sheet) streets.lay(sheet);
      streets.drawOver(frame!, over, true);
    }
    transit?.drawLines(camera, px, dpr, this.dashes);
    // The projects are in the map: over what they're of, under its names, signs and stations.
    this.layers!.shapes.drawStrokes(camera, px, dpr, this.dashes);
    if (underNames(camera.zoom)) this.layers!.shapes.drawDots(camera, px, dpr);
    if (zoom >= repeatedFrom) tiles.relabel(view.drawn);
    // The roads' plates once the map is still and all its tiles are in.
    plates.off = (Boolean(transit) && !rest) || roads < 1;
    if (!this.moving && view.complete && this.platesStale) {
      this.platesStale = false;
      plates.place(view.drawn, camera, streetStrength(camera.zoom) > 0 ? streetLook.gone : undefined);
    }
    labels.update(view, camera, tone, { looks: looks.streets, batches: tiles.batches.streets, name: transit ? (rest ? `rest ${away}` : "transit") : "", drawn: streets }, this.moving);
    const labelsFade = labels.draw(
      camera,
      px,
      { baked: { looks: looks.baked, atlas, size: manifest.atlas }, streets: { looks: looks.streets, atlas: tiles.streetAtlas, size: streetAtlasSize } },
      (tile) => tiles.keep(tile),
    );
    const platesFade = plates.draw(camera, px, !this.moving);
    const fading = labelsFade || platesFade || arriving;
    tiles.evict();
    return { complete: view.complete && !fading, tiles: view.drawn.length, covered, fading };
  }

  /** Sea beyond the date line, on either side: the tiles end there, in the Pacific, and a wide window zoomed right out shows past it. */
  private clearBeyond(manifest: Manifest, px: Px) {
    const { gl, camera } = this;
    const { left, scale } = cornerOf(camera);
    const { width, height } = this.canvas;
    const device = (x: number) => Math.round((x * px[0] * width) / 2);
    const west = device(-left);
    const east = device(256 * scale - left);
    if (west <= 0 && east >= width) return;
    const water = manifest.batches.find((batch) => batch.layer === "water")?.paint[this.tone];
    if (!water) return;
    gl.enable(gl.SCISSOR_TEST);
    for (const [x0, x1] of [[0, west], [east, width]]) {
      if (x1 <= x0) continue;
      gl.scissor(x0, 0, x1 - x0, height);
      this.clear(colorAt(water["fill-color"] as number[][], camera.zoom - 1));
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  /** Where a tile's place lies on the canvas. */
  private boxOf(at: TileKey): CanvasBox {
    const { camera, dpr } = this;
    const { x, y, size } = tileTransform(camera, at, 1);
    return [
      Math.max(0, Math.floor(x * dpr)),
      Math.max(0, Math.floor((camera.height - y - size) * dpr)),
      Math.min(this.canvas.width, Math.ceil((x + size) * dpr)),
      Math.min(this.canvas.height, Math.ceil((camera.height - y) * dpr)),
    ];
  }

  /** The streets' tiles in sight this frame, and where each lies. */
  private inSight: { x: number; y: number; box: CanvasBox }[] = [];
  /**
   * The part of a tile's place in sight that a condition holds for, by the
   * streets' tiles there: in as few boxes as hold it, for the tile is drawn
   * anew for each.
   */
  private boxesWhere(at: TileKey, holds?: (x: number, y: number) => boolean): CanvasBox[] {
    if (!holds) return [this.boxOf(at)];
    const deeper = streetTileZoom - at.z;
    if (deeper <= 0) return holds(at.x >> -deeper, at.y >> -deeper) ? [this.boxOf(at)] : [];
    const parts = this.inSight.filter(({ x, y }) => x >> deeper === at.x && y >> deeper === at.y);
    const held = parts.filter(({ x, y }) => holds(x, y));
    if (held.length === parts.length) return held.length ? [boxRound(held)] : [];
    // Row by row, those side by side as one.
    const boxes: CanvasBox[] = [];
    let run: typeof held = [];
    for (const part of held.sort((a, b) => a.y - b.y || a.x - b.x)) {
      const last = run[run.length - 1];
      if (last && (last.y !== part.y || last.x !== part.x - 1)) {
        boxes.push(boxRound(run));
        run = [];
      }
      run.push(part);
    }
    return run.length ? [...boxes, boxRound(run)] : boxes;
  }

  /**
   * The tiles' fills and lines, each tile's clipped to where it stands. A
   * run of batches of a kind is one draw, each vertex's look read from its
   * batch's row (looks.ts); those the zoom doesn't show break it. `where`:
   * only over the streets' tiles it holds for; `levels`: only what lies
   * from one of the streets' levels to another (looks.ts); `ground`: that
   * cleared to first. Returns the share of the view covered.
   */
  private drawTiles({ visits }: TileView, looks: Record<TileSource, BatchLooks>, px: Px, { where, levels, ground }: { where?: (x: number, y: number) => boolean; levels?: readonly [from: number, to: number]; ground?: readonly number[] } = {}) {
    const { gl, camera, dpr } = this;
    const { fill, line } = this.layers!.programs;
    const { width, height } = this.canvas;
    let covered = 0;
    /** What's set of each program: the source whose looks it reads, and the tile's place. */
    let current: Program | null = null;
    const set = new Map<Program, { source: TileSource | null; tile: GpuTile | null }>([
      [fill, { source: null, tile: null }],
      [line, { source: null, tile: null }],
    ]);
    gl.enable(gl.SCISSOR_TEST);
    for (const { tile, at } of visits)
      for (const [x0, y0, x1, y1] of this.boxesWhere(at, where)) {
      if (x1 <= x0 || y1 <= y0) continue;
      covered += (x1 - x0) * (y1 - y0);
      gl.scissor(x0, y0, x1 - x0, y1 - y0);
      if (ground) this.clear(ground);
      const t = tileTransform(camera, tile.key, tile.header.extent);
      const { showsIn, looks: table } = looks[tile.source];
      const shows = showsIn(levels);
      // Drawn on the page's thread, a tile's first draws go to the GPU on
      // their own: in one stretch with the rest at the frame's end they
      // held the page's own frames back, for up to half a second as a pan
      // began. Flushing after every tile doubled the GPU's time a frame;
      // from a worker they don't hold it back at all.
      const flush = onPage && tile.fresh;
      tile.fresh = false;
      if (flush) gl.flush();
      // The tile's columns in the box, for what lies in them.
      const columnAt = (x: number) => Math.max(0, Math.min(tileColumns - 1, Math.floor((((x - t.x) / t.perUnit) * tileColumns) / tile.header.extent)));
      const [west, east] = [columnAt(x0 / dpr - lineReach), columnAt(x1 / dpr + lineReach)];
      /** What's drawn next: the draws that follow on each other, as one. */
      const run = { kind: "fill" as GpuTile["draws"][number]["kind"], first: 0, count: 0 };
      const put = () => {
        const mesh = tile[run.kind];
        if (!run.count || !mesh) return;
        const program = run.kind === "fill" ? fill : line;
        const { uniforms } = program;
        if (current !== program) gl.useProgram((current = program).program);
        const state = set.get(program)!;
        if (state.source !== tile.source) {
          state.source = tile.source;
          // A texture unit each: a program last drawn with one still reads it once the other has drawn with the other.
          table.use(uniforms, tile.source === "baked" ? 2 : 4);
          gl.uniform1i(uniforms.u_look, 0);
          gl.uniform2fv(uniforms.u_px, px);
        }
        if (state.tile !== tile) {
          state.tile = tile;
          gl.uniform2f(uniforms.u_scale, t.perUnit * px[0], t.perUnit * px[1]);
          gl.uniform2f(uniforms.u_offset, t.x * px[0] - 1, 1 + t.y * px[1]);
          gl.uniform1f(uniforms.u_per_unit, t.perUnit);
        }
        gl.bindVertexArray(mesh.vao);
        drawRange(gl, mesh, run.first, run.count);
      };
      for (const draw of tile.draws) {
        if (!shows(draw.batch)) continue;
        const [first, count] = inColumns(draw, west, east);
        if (!count) continue;
        if (run.kind !== draw.kind || first !== run.first + run.count) {
          put();
          Object.assign(run, { kind: draw.kind, first, count: 0 });
        }
        run.count += count;
      }
      put();
      if (flush) gl.flush();
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindVertexArray(null);
    return Math.min(1, covered / (width * height));
  }
}
