/**
 * The map's own renderer: the baked overview (app/lib/baked-tiles.ts) and
 * the street map past it, and over them the transit layer, the images the
 * page places and the projects, drawn with WebGL2 by a handful of small
 * programs and no style to read. Works on a page's canvas or in a worker's
 * OffscreenCanvas alike.
 *
 * Each kind of thing has a layer of its own: tiles.ts (which tiles, and
 * their loading), looks.ts (what their batches look like at the zoom),
 * label-layer.ts and plates.ts, raster.ts, transit.ts, images.ts and
 * shapes.ts. This puts them together, frame by frame.
 */
import { colorAt, type Manifest, sampleAt, type Tone } from "../../lib/baked-tiles";
import { type Camera, cornerOf, tileTransform } from "./camera";
import { GroundDashes } from "./dashes";
import { Fades } from "./fades";
import { compile, drawRange, newTexture, premultiply, type Program, type Px } from "./gl";
import { ImageLayer, type ImagePlacement, type MapImage } from "./images";
import { LabelLayer, type Mark } from "./label-layer";
import { BatchLooks } from "./looks";
import { type PlateImage, PlateLayer } from "./plates";
import { RasterLayer } from "./raster";
import * as shaders from "./shaders";
import { type Geometry, type ProjectDot, type ProjectStroke, ShapeLayer } from "./shapes";
import { streetAtlasSize } from "./sources";
import type { BaseFiles } from "./start";
import { type GpuTile, type TileSource, TileStore, type TileView } from "./tiles";
import { type TransitEdge, type TransitKind, TransitLines, type TransitLook } from "./transit";

/** What a frame drew: see engine.ts's `DrawnInfo`. */
export type Drawn = { complete: boolean; tiles: number; covered: number; dots: number; animating: boolean };

/** The ground with no base map (the specs' builds), in each tone: the overview's land. */
const plainGround: Record<Tone, number[]> = { light: [0.949, 0.949, 0.937, 1], dark: [0.067, 0.071, 0.071, 1] };
/** OpenStreetMap's own ground. */
const rasterGround = [0.95, 0.94, 0.91, 1];

/** Whether the renderer runs on the page's thread, rather than in a worker. */
const onPage = typeof document !== "undefined";

const sources = {
  fill: [shaders.fillVertex, shaders.fillFragment],
  line: [shaders.lineVertex, shaders.lineFragment],
  text: [shaders.textVertex, shaders.textFragment],
  dot: [shaders.dotVertex, shaders.dotFragment],
  icon: [shaders.iconVertex, shaders.iconFragment],
  raster: [shaders.rasterVertex, shaders.rasterFragment],
  transit: [shaders.transitVertex, shaders.transitFragment],
  image: [shaders.imageVertex, shaders.imageFragment],
} as const;
type Programs = Record<keyof typeof sources, Program>;

/** The base map drawn from tiles: the overview and the street map past it, each source's batches as looks, and their labels. */
type Base = { manifest: Manifest; tiles: TileStore; looks: Record<TileSource, BatchLooks>; atlas: WebGLTexture; labels: LabelLayer; plates: PlateLayer };
/** What's drawn, once the programs are made. */
type Layers = { programs: Programs; base: Base | null; raster: RasterLayer; images: ImageLayer; shapes: ShapeLayer };

export class GlRenderer {
  private gl: WebGL2RenderingContext;
  private layers: Layers | null = null;
  /** What was given to draw before the programs were made, taken up in turn once they are. */
  private waiting: ((layers: Layers) => void)[] = [];
  private tone: Tone = "light";
  private camera: Camera = { x: 128, y: 128, zoom: 4, width: 1, height: 1 };
  /** The view the map is on its way to, if it knows: a flight's end, or where the wheel or a throw leaves it. */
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
  /** Called when something new can be drawn (a tile in). */
  onChange: () => void = () => {};
  /** Asks the page for plates' images (`addPlates` brings them). */
  onPlates: (ids: string[]) => void = () => {};
  /** The page's images were let go (the atlas filled): it sends them again. */
  onImagesLost: () => void = () => {};
  /** Its context is lost: it draws no more. */
  onLost: () => void = () => {};

  /** `base` is where the baked base map is served; null draws none (the specs' builds). */
  constructor(
    private canvas: HTMLCanvasElement | OffscreenCanvas,
    private base: string | null,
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
      this.onLost();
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
      images: new ImageLayer(gl, programs.image),
      shapes: new ShapeLayer(gl, programs),
    };
    layers.raster.onChange = () => this.onChange();
    layers.images.onLost = () => this.onImagesLost();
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
    const plates = new PlateLayer(gl, programs.icon, this.fades);
    const labels = new LabelLayer(gl, programs.text, plates, this.fades);
    tiles.onChange = () => {
      this.platesStale = true;
      this.onChange();
    };
    tiles.onDrop = (tile) => labels.drop(tile);
    plates.onWanted = (ids) => this.onPlates(ids);
    return { manifest, tiles, looks: { baked: new BatchLooks(gl), streets: new BatchLooks(gl) }, atlas, labels, plates };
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
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  setTone(tone: Tone) {
    this.tone = tone;
  }

  setReducedMotion(reduced: boolean) {
    this.dashes.fade = reduced ? 0 : 300;
    this.fades.setReducedMotion(reduced);
  }

  setSize(width: number, height: number, dpr: number) {
    this.dpr = dpr;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  setCamera(camera: Camera, heading: Camera | null = null) {
    this.camera = camera;
    this.heading = heading;
  }

  /** The hand, a flight or a throw is moving the map: plates are placed again once it's still. */
  setMoving(moving: boolean) {
    this.moving = moving;
    if (!moving) this.platesStale = true;
  }

  /** City labels the map's groups name, and boxes its groups and dots take: labels under them hide. */
  setHidden(names: Set<string>, marks: Mark[]) {
    this.give(({ base }) => base?.labels.setHidden(names, marks));
  }

  /** Plates' images the page drew. */
  addPlates(images: PlateImage[]) {
    this.layers?.base?.plates.add(images);
    this.onChange();
  }

  /** The shapes there are, each kept on the GPU by its key. */
  setGeometries(geometries: Geometry[]) {
    this.give(({ shapes }) => shapes.setGeometries(geometries));
  }

  /** What's drawn of them, lowest first: their strokes and fills, then their dots. */
  setProjectDraws(strokes: ProjectStroke[], dots: ProjectDot[]) {
    this.give(({ shapes }) => shapes.setDraws(strokes, dots));
  }

  /** Images the page places (the transit layer's stations, names and badges): over the base map and its labels, under the projects. */
  addImages(images: MapImage[]) {
    this.give((layers) => layers.images.addImages(images));
  }

  placeImages(placement: ImagePlacement) {
    this.give((layers) => layers.images.place(placement));
  }

  /** The raster tiles' address (`{z}/{x}/{y}`), or null for the vector map. */
  setRaster(template: string | null) {
    this.give(({ raster }) => raster.set(template));
  }

  // -------------------------------------------------------------------------
  // The transit layer's network (transit.ts): its corridors, made into
  // meshes once, and how it shows.

  private transitSets: Partial<Record<TransitKind, TransitLines>> = {};
  private transitLook: TransitLook | null = null;
  /** What's drawn of the transit layer now: the speed view's corridors while it's on, else the network's. */
  private get transit() {
    return (this.transitLook?.speeds ? this.transitSets.speeds : this.transitSets.network) ?? null;
  }

  /** The transit network's corridors (or the speed view's, `kind`), or null to draw none. */
  setTransit(edges: TransitEdge[] | null, kind: TransitKind = "network") {
    this.give(({ programs }) => {
      this.transitSets[kind]?.destroy();
      delete this.transitSets[kind];
      if (!edges) return;
      const made = (this.transitSets[kind] = new TransitLines(this.gl, programs.transit, edges, kind));
      if (this.transitLook) made.setLook(this.transitLook);
    });
  }

  setTransitLook(look: TransitLook) {
    this.transitLook = look;
    for (const set of Object.values(this.transitSets)) set.setLook(look);
  }

  /** The railways being built, under what runs, in either view; then what runs. */
  private drawTransit(px: Px) {
    this.transitSets.building?.draw(this.camera, px, this.dpr, this.dashes);
    this.transit?.draw(this.camera, px, this.dpr, this.dashes);
  }

  // -------------------------------------------------------------------------
  // Drawing.

  /** Asks for the view's tiles now, without drawing. */
  prefetch() {
    this.layers?.base?.tiles.prefetch(this.camera);
  }

  /**
   * Draws the view; says whether all it needs is in (`complete`), so the map
   * can say it's idle, and whether it's still fading labels or dashes (`animating`).
   */
  draw(): Drawn {
    const { gl, layers, camera } = this;
    if (!layers) return { complete: false, tiles: 0, covered: 0, dots: 0, animating: false };
    const { base, raster, images, shapes } = layers;
    const px: Px = [2 / camera.width, -2 / camera.height];
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.dashes.update(camera, performance.now());
    let drawn: Omit<Drawn, "dots" | "animating"> = { complete: true, tiles: 0, covered: 1 };
    let fading = false;
    if (base && !raster.on) ({ fading, ...drawn } = this.drawBase(base, px));
    else {
      // OpenStreetMap's own map where chosen; without any base map (the
      // specs' builds), the ground in its tone.
      this.clear(raster.on ? rasterGround : plainGround[this.tone]);
      const { complete, drawn: tiles } = raster.draw(camera);
      drawn = { complete, tiles, covered: 1 };
      this.drawTransit(px);
    }
    images.draw(camera, px);
    shapes.draw(camera, px, this.dpr, this.dashes);
    return { ...drawn, dots: shapes.size, animating: fading || this.dashes.fading };
  }

  private clear([r, g, b]: readonly number[]) {
    this.gl.clearColor(r, g, b, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  /** The base map: its tiles' shapes (or, while they load, those standing in for them), the transit network, then its labels. */
  private drawBase({ manifest, tiles, looks, atlas, labels, plates }: Base, px: Px) {
    const { camera, tone, dpr } = this;
    const zoom = camera.zoom - 1;
    const ground = manifest.batches.find((batch) => batch.kind === "background")?.paint[tone];
    this.clear(ground ? premultiply(colorAt(ground["background-color"] as number[][], zoom), sampleAt(ground["background-opacity"] as number[], zoom)) : [1, 1, 1]);
    this.clearBeyond(manifest, px);
    const view = tiles.view(camera, this.heading);
    // The base map's own railways step back while the transit layer draws them.
    const railsBack = Boolean(this.transit && this.transitLook?.shown);
    const strength = (layer: string) => (railsBack && layer.includes("rail") ? 0.35 : 1);
    for (const source of ["baked", "streets"] as const) looks[source].update(tiles.batches[source], { tone, zoom, dpr, dashes: this.dashes, strength });
    const covered = this.drawTiles(view, looks, px);
    this.drawTransit(px);
    // The roads' plates once the map is still and all its tiles are in.
    if (!this.moving && view.complete && this.platesStale) {
      this.platesStale = false;
      plates.place(view.drawn, camera);
    }
    labels.update(view, camera, tone, { looks: looks.streets, batches: tiles.batches.streets }, this.moving);
    const labelsFade = labels.draw(
      camera,
      px,
      { baked: { looks: looks.baked, atlas, size: manifest.atlas }, streets: { looks: looks.streets, atlas: tiles.streetAtlas, size: streetAtlasSize } },
      (tile) => tiles.keep(tile),
    );
    const platesFade = plates.draw(camera, px, !this.moving);
    const fading = labelsFade || platesFade;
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

  /**
   * The tiles' fills and lines, each tile's clipped to where it stands. A
   * run of batches of a kind is one draw, each vertex's look read from its
   * batch's row (looks.ts); those the zoom doesn't show break it. Returns
   * the share of the view covered.
   */
  private drawTiles({ visits }: TileView, looks: Record<TileSource, BatchLooks>, px: Px) {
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
    for (const { tile, at } of visits) {
      // In device pixels.
      const place = tileTransform(camera, at, 1);
      const x0 = Math.max(0, Math.floor(place.x * dpr));
      const y0 = Math.max(0, Math.floor((camera.height - place.y - place.size) * dpr));
      const x1 = Math.min(width, Math.ceil((place.x + place.size) * dpr));
      const y1 = Math.min(height, Math.ceil((camera.height - place.y) * dpr));
      if (x1 <= x0 || y1 <= y0) continue;
      covered += (x1 - x0) * (y1 - y0);
      gl.scissor(x0, y0, x1 - x0, y1 - y0);
      const t = tileTransform(camera, tile.key, tile.header.extent);
      const { shows, looks: table } = looks[tile.source];
      // Drawn on the page's thread, a tile's first draws go to the GPU on
      // their own: in one stretch with the rest at the frame's end they
      // held the page's own frames back, for up to half a second as a pan
      // began. Flushing after every tile doubled the GPU's time a frame;
      // from a worker they don't hold it back at all.
      const flush = onPage && tile.fresh;
      tile.fresh = false;
      if (flush) gl.flush();
      const { draws } = tile;
      for (let i = 0; i < draws.length; ) {
        const { kind, first } = draws[i];
        let count = 0;
        let j = i;
        while (j < draws.length && draws[j].kind === kind && draws[j].first === first + count && shows(draws[j].batch)) count += draws[j++].count;
        i = Math.max(j, i + 1);
        const mesh = tile[kind];
        if (!count || !mesh) continue;
        const program = kind === "fill" ? fill : line;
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
        drawRange(gl, mesh, first, count);
      }
      if (flush) gl.flush();
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindVertexArray(null);
    return Math.min(1, covered / (width * height));
  }
}
