/**
 * The map's own engine on the page: a canvas drawn by the renderer
 * (engine.ts), its camera and what moves that (flight.ts, and the hand:
 * hand.ts), and the elements kept at places on it. North stays up and the
 * map lies flat. It speaks the app's measures (map-view.ts): world pixels
 * at zoom 0, the world 256 wide, the app's zoom.
 */
import type { Tone } from "../../lib/baked-tiles";
import { laidOut } from "../../lib/laid-out";
import type { MapSurface, SurfaceMarker } from "../map-surface";
import { type Covered, pointOf, sightOf, worldOf } from "../map-view";
import type { PageImage } from "./atlas";
import { type Camera, cornerOf, screenOf, worldAt } from "./camera";
import type { Command } from "./commands";
import { Engine, takeWarmed } from "./engine";
import { easeOut, flightPath, type Place, type Spot } from "./flight";
import { Hand } from "./hand";
import type { ImagePlacement } from "./images";
import type { Mark } from "./label-layer";
import type { Drawn } from "./renderer";
import type { Geometry, ProjectDot, ProjectStroke } from "./shapes";
import type { StreetGroup, StreetLook } from "./streets";
import type { TransitEdge, TransitKind, TransitLook } from "./transit";
import type { StreetMesh } from "../../lib/street-draw";

export type GlMapEvent =
  | "movestart"
  | "move"
  | "moveend"
  | "resize"
  | "zoom"
  | "dragstart"
  | "dragend"
  | "render"
  | "idle"
  | "load"
  | "click"
  | "gesturestart"
  | "usermove"
  | "imageslost"
  | "error";

export type PointEvent = Spot & { original: Event };

/** What's drawn over the base map, by what draws it, bottom first: an open bus's route (transit-route.ts), OpenStreetMap's candidates (map-osm.ts), the projects. */
export type Overlay = "route" | "candidates" | "projects";
const overlayOrder: Overlay[] = ["route", "candidates", "projects"];

/** A place on the world, and the point of the view it's kept at while the zoom changes. */
type Held = { at: Spot; world: Spot };

/** An element at a place on the world, and where it was last put on screen. */
type Marker = { element: HTMLElement; x: number; y: number; at: string };

type Animation = {
  from: Place;
  to: Place;
  around?: Held;
  /** A flight's path: where it is at a share of the way, zooming out and in (`flyTo`). */
  path?: (t: number) => Place;
  /** When it began, by the frames' clock: set by its first frame. */
  start: number | null;
  duration: number;
  easing: (t: number) => number;
};

export type GlMapOptions = {
  container: HTMLElement;
  center: [lat: number, lng: number];
  zoom: number;
  minZoom: number;
  maxZoom: number;
  zoomSnap: number;
  tone: Tone;
  /** Where the baked overview is served; null draws no base map (the specs' builds). */
  base: string | null;
  /** Drawing a phone's 3× screen at 2× looks the same and costs half. */
  maxPixelRatio?: number;
  /** Draw in a worker, on the canvas handed over to it, where the browser can. */
  worker?: boolean;
  /**
   * Follow the container's size on its own, keeping the middle of the view
   * in place; off, whoever made the map calls `resize` (keeping a corner in
   * place, say).
   */
  trackResize?: boolean;
  /** A double click or tap zooms in (out with Shift); off, it's two clicks (a drawing map's points). */
  doubleClickZoom?: boolean;
  /**
   * In a frame on another page, which scrolls under the hand as it passes
   * over the map: the wheel zooms only with Ctrl or ⌘, and a finger moved
   * up or down is the page's.
   */
  cooperative?: boolean;
  /** What lies over it: what's in sight past it is what zooming by a button or a key keeps the middle of, and tooltips keep to. */
  covered?: () => Covered;
};

/** Longer since the last frame than this, in milliseconds, the map was still or the page stalled: a move goes on by an ordinary frame's worth, not in one leap. */
const longestFrame = 34;

export class GlMap {
  readonly canvas: HTMLCanvasElement;
  readonly container: HTMLElement;
  /** What holds the canvas and the markers over it, which stack among themselves only. */
  readonly canvasContainer: HTMLDivElement;
  /** The map as a surface for the overlays over it (map-surface.ts). */
  readonly surface: MapSurface;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly zoomSnap: number;
  /** Whether the reader wants less motion, now. */
  readonly stillness = matchMedia("(prefers-reduced-motion: reduce)");
  /** What draws: the renderer on this thread, or a worker. */
  private engine: Engine;
  private camera: Camera;
  private hand: Hand;
  private listeners = new Map<GlMapEvent, Set<(event?: unknown) => void>>();
  private animation: Animation | null = null;
  private moving = false;
  private idle = false;
  private frame = 0;
  /** The last frame's time. */
  private lastFrame = -Infinity;
  /** The camera set since the engine last had it. */
  private cameraUnsent = false;
  /** Ends what listens for it, as it goes. */
  private gone = new AbortController();
  private get removed() {
    return this.gone.signal.aborted;
  }

  constructor(private options: GlMapOptions) {
    const { signal } = this.gone;
    this.container = options.container;
    this.minZoom = options.minZoom;
    this.maxZoom = options.maxZoom;
    this.zoomSnap = options.zoomSnap;
    const { width, height } = laidOut(this.container);
    const [x, y] = worldOf(options.center);
    this.camera = { x, y, zoom: options.zoom, width: Math.max(1, width), height: Math.max(1, height) };
    Object.assign(this.camera, this.constrained(this.camera));
    // The drawing started as the map's code loaded, if it was (engine.ts).
    const warmed = takeWarmed();
    const worker = Boolean(options.worker);
    if (warmed?.local === !worker) this.engine = warmed;
    else {
      warmed?.remove();
      this.engine = new Engine({ ...options, camera: this.camera, worker });
    }
    const { engine } = this;
    this.canvas = engine.canvas;
    if (options.cooperative) this.canvas.style.touchAction = "pan-y";
    this.canvasContainer = document.createElement("div");
    this.canvasContainer.className = "map-canvas-container";
    this.markerPane.className = "map-marker-pane";
    this.canvasContainer.append(this.canvas, this.markerPane);
    this.container.append(this.canvasContainer);
    this.surface = this.makeSurface();
    engine.tell({ type: "tone", tone: options.tone });
    const toldMotion = () => engine.tell({ type: "motion", reduced: this.stillness.matches });
    toldMotion();
    this.stillness.addEventListener("change", toldMotion, { signal });
    engine.tell({ type: "size", camera: this.camera, dpr: engine.dpr });
    engine.onChange = () => this.request();
    engine.onDrawn = (drawn, camera) => this.drawn(drawn, camera);
    engine.onImagesLost = () => this.emit("imageslost");
    engine.onLoad = () => {
      if (this.removed) return;
      this.emit("load");
      this.request();
    };
    engine.onError = (error) => {
      if (this.removed) return;
      console.error("The map's renderer", error);
      this.emit("error", error);
    };
    if (engine.loaded) queueMicrotask(() => engine.onLoad());
    const { failure } = engine;
    if (failure !== null) queueMicrotask(() => engine.onError(failure));
    if (options.trackResize !== false) {
      const observer = new ResizeObserver(() => this.resize());
      observer.observe(this.container);
      signal.addEventListener("abort", () => observer.disconnect());
    }
    this.hand = new Hand(this, this.canvasContainer, options, signal);
    this.watchRatio();
  }

  /** Drawn anew as the screen's pixel ratio changes: the page zoomed, the window on another screen. */
  private watchRatio() {
    const changed = () => {
      this.resize();
      this.watchRatio();
    };
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener("change", changed, { once: true, signal: this.gone.signal });
  }

  remove() {
    this.gone.abort();
    this.stop();
    cancelAnimationFrame(this.frame);
    this.engine.remove();
    this.listeners.clear();
  }

  // -------------------------------------------------------------------------
  // Events.

  on(type: GlMapEvent, listener: (event?: never) => void) {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener as (event?: unknown) => void);
    return this;
  }
  off(type: GlMapEvent, listener: (event?: never) => void) {
    this.listeners.get(type)?.delete(listener as (event?: unknown) => void);
    return this;
  }
  once(type: GlMapEvent, listener: (event?: never) => void) {
    const wrapped = (event?: never) => {
      this.off(type, wrapped);
      listener(event);
    };
    return this.on(type, wrapped);
  }
  emit(type: GlMapEvent, event?: unknown) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }

  // -------------------------------------------------------------------------
  // The camera.

  getZoom() {
    return this.camera.zoom;
  }
  getCenter(): [lat: number, lng: number] {
    return pointOf([this.camera.x, this.camera.y]);
  }
  getCamera(): Readonly<Camera> {
    return this.camera;
  }
  /** Whether it draws the street map past the baked overview, once loaded (see "load"). */
  get streets() {
    return this.engine.streets;
  }
  /** Whether an animation (a flight, a zoom) is moving it. */
  isAnimating() {
    return Boolean(this.animation);
  }
  isMoving() {
    return this.moving || this.hand.dragging || this.isAnimating();
  }
  /** Where a place lies in the view, in CSS pixels. */
  project(lat: number, lng: number) {
    const [x, y] = worldOf([lat, lng]);
    return screenOf(this.camera, x, y);
  }
  unproject(x: number, y: number) {
    const at = worldAt(this.camera, x, y);
    return pointOf([at.x, at.y]);
  }

  clampZoom(zoom: number) {
    return Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
  }
  /** The zoom step nearest a zoom. */
  snapped(zoom: number) {
    return this.zoomSnap ? Math.round(zoom / this.zoomSnap) * this.zoomSnap : zoom;
  }
  /** The middle of what's in sight. */
  middle(): Spot {
    const [x0, y0, x1, y1] = this.surface.sight();
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  }
  /** A point of the view, and what of the world is under it now. */
  under(at: Spot): Held {
    return { at, world: worldAt(this.camera, at.x, at.y) };
  }
  /** The view at a zoom that has a place on the world at its point of the view. */
  holding({ at, world }: Held, zoom: number): Place {
    const scale = 2 ** zoom;
    return { x: world.x - (at.x - this.camera.width / 2) / scale, y: world.y - (at.y - this.camera.height / 2) / scale, zoom };
  }

  /**
   * The view kept on the world as MapLibre keeps it: never past its top or
   * bottom edge (the Mercator world's), zoomed in so the world is at least
   * as tall as the view; its middle never past the date line, which there's
   * nothing beyond.
   */
  private constrained(next: Place, height = this.camera.height): Place {
    const zoom = this.clampZoom(Math.max(next.zoom, Math.log2(height / 256)));
    const half = height / 2 / 2 ** zoom;
    const y = 256 <= 2 * half ? 128 : Math.max(half, Math.min(256 - half, next.y));
    return { x: Math.max(0, Math.min(256, next.x)), y, zoom };
  }

  /** The view it's on its way to: where an animation ends, or the wheel leaves it, on its step. */
  private heading(): Camera | null {
    const { animation, hand } = this;
    const to = animation
      ? animation.around
        ? this.holding(animation.around, animation.to.zoom)
        : animation.to
      : hand.wheel && this.holding(this.under(hand.wheel.at), this.snapped(hand.wheel.target));
    return to && { ...this.camera, ...this.constrained(to) };
  }

  /** Puts the view there, kept on the world. */
  put(next: Place) {
    const { x, y, zoom } = this.constrained(next);
    const camera = this.camera;
    if (x === camera.x && y === camera.y && zoom === camera.zoom) return;
    this.camera = { ...camera, x, y, zoom };
    this.begin();
    // Sent on the frame (`render`), once however many moves came before it.
    this.cameraUnsent = true;
    this.placeMarkers();
    this.emit("move");
    if (zoom !== camera.zoom) this.emit("zoom");
    this.request();
  }

  /** The map starts moving, if it wasn't. */
  private begin() {
    if (this.moving) return;
    this.moving = true;
    this.emit("movestart");
    this.engine.tell({ type: "moving", moving: true });
  }

  /** The map is at rest, unless something moves it still. */
  settle() {
    if (!this.moving || this.animation || this.hand.holds) return;
    this.moving = false;
    // On whole pixels again.
    this.placeMarkers();
    this.emit("moveend");
    // Where it came to rest first: the plates are placed for that view.
    this.sendCamera();
    this.engine.tell({ type: "moving", moving: false });
    // A worker draws again, so the map hears it's at rest.
    this.engine.tell({ type: "redraw" });
    this.request();
  }

  /** Stops what's moving the map: an animation, a throw or the wheel. */
  stop() {
    this.animation = null;
    this.hand.stopWheel();
  }

  jumpTo({ center, zoom }: { center?: [number, number]; zoom?: number }) {
    this.stop();
    this.put(this.target(center, zoom ?? this.camera.zoom));
    this.settle();
  }

  private target(center: [number, number] | undefined, zoom: number): Place {
    const [x, y] = center ? worldOf(center) : [this.camera.x, this.camera.y];
    return { x, y, zoom };
  }

  /** Eases to a view, or to a zoom about a point of the view kept still (`around`). */
  easeTo({
    center,
    zoom = this.camera.zoom,
    duration = 300,
    easing = easeOut,
    around,
  }: {
    center?: [number, number];
    zoom?: number;
    duration?: number;
    easing?: (t: number) => number;
    around?: Spot;
  }) {
    this.stop();
    const to = this.target(center, this.clampZoom(zoom));
    const held = around && !center ? this.under(around) : undefined;
    if (duration <= 0 || this.stillness.matches) {
      this.put(held ? this.holding(held, to.zoom) : to);
      return this.settle();
    }
    this.animate({ to, around: held, duration, easing });
  }

  /** Flies to a view, zooming out on the way if it's far (flight.ts). `curve` is how far (MapLibre's ρ). */
  flyTo({
    center,
    zoom,
    duration = 500,
    easing = easeOut,
    curve = 1.42,
  }: {
    center: [number, number];
    zoom: number;
    duration?: number;
    easing?: (t: number) => number;
    curve?: number;
  }) {
    const to = this.target(center, this.clampZoom(zoom));
    if (duration <= 0 || this.stillness.matches) return this.jumpTo({ center, zoom: to.zoom });
    const path = flightPath(this.camera, to, Math.max(this.camera.width, this.camera.height), curve);
    if (!path) return this.easeTo({ center, zoom, duration, easing });
    this.stop();
    this.animate({ to, path, duration, easing });
  }

  private animate(animation: Omit<Animation, "from" | "start">) {
    this.animation = { ...animation, from: this.camera, start: null };
    this.begin();
    this.request();
  }

  /** A step in or out, on from the zoom it's on its way to: two quick presses are two steps. */
  zoomIn(duration?: number) {
    this.zoomBy(1, duration);
  }
  zoomOut(duration?: number) {
    this.zoomBy(-1, duration);
  }
  private zoomBy(steps: number, duration = 250) {
    const now = this.hand.wheel?.target ?? this.animation?.to.zoom ?? this.camera.zoom;
    this.easeTo({ zoom: this.snapped(now + steps), around: this.middle(), duration });
  }

  /** Moves the view so many pixels, on from where it's on its way to: a key pressed twice moves it twice as far. */
  panBy(dx: number, dy: number, duration = 250) {
    const { x, y, zoom } = this.heading() ?? this.camera;
    const scale = 2 ** zoom;
    this.easeTo({ center: pointOf([x + dx / scale, y + dy / scale]), zoom, duration });
  }

  /**
   * An animation's next frame. It begins with the first frame after it was
   * asked for, one frame on its way, whatever came in between: by the clock
   * it was asked at, its first frame is before it began (a frame's time is
   * when it was due, before the event that asked was handled), and drew the
   * map a little back the way it came; and work done in between was skipped
   * past in one leap.
   */
  private step(now: number, passed: number) {
    const animation = this.animation;
    if (!animation) return;
    animation.start ??= now - passed;
    const { from, to, around, path } = animation;
    const t = Math.min(1, (now - animation.start) / animation.duration);
    const e = animation.easing(t);
    const zoom = t >= 1 ? to.zoom : from.zoom + (to.zoom - from.zoom) * e;
    // The point under the cursor stays under it as the zoom changes.
    if (around) this.put(this.holding(around, zoom));
    else if (t >= 1) this.put(to);
    else if (path) this.put(path(e));
    else this.put({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, zoom });
    if (t < 1) return;
    this.animation = null;
    this.settle();
  }

  // -------------------------------------------------------------------------
  // Drawing.

  /** Asks for a frame. */
  request() {
    if (this.frame || this.removed) return;
    this.frame = requestAnimationFrame((now) => this.render(now));
  }

  private render(now: number) {
    this.frame = 0;
    if (this.removed) return;
    if (this.engine.ratioMoved) this.resize();
    const passed = now - this.lastFrame;
    this.lastFrame = now;
    const frame = passed > 0 && passed < longestFrame ? passed : 1000 / 60;
    this.hand.follow(frame);
    this.step(now, frame);
    this.sendCamera();
    if (this.animation) this.request();
    // A worker draws on its own frames, as the camera reaches it.
    if (this.engine.local) this.engine.draw(this.camera);
  }

  /**
   * The camera to the engine, once a frame: a worker draws as it comes, in
   * the frame the page moves its markers in (worker.ts).
   */
  private sendCamera() {
    if (!this.cameraUnsent) return;
    this.cameraUnsent = false;
    this.engine.tell({ type: "camera", camera: this.camera, heading: this.heading() });
  }

  /** The view the last frame drew, as the frame shows it (a worker's frame may lag the hand). */
  drawnCamera: Camera | null = null;

  /** A frame drawn, here or in the worker: the map is idle once all it needs is in and it's still. */
  private drawn(drawn: Drawn, camera: Camera) {
    this.drawnCamera = camera;
    this.emit("render", drawn);
    const latest = (["x", "y", "zoom", "width", "height"] as const).every((key) => camera[key] === this.camera[key]);
    const resting = drawn.complete && latest && !this.isMoving();
    const wasIdle = this.idle;
    this.idle = resting;
    if (resting && !wasIdle) this.emit("idle");
  }

  /** Redraws on the next frame (the projects changed, say). */
  triggerRepaint() {
    this.idle = false;
    this.request();
  }

  /** Tells the renderer what's drawn now (commands.ts), and draws it. */
  private show(command: Command) {
    this.engine.tell(command);
    this.triggerRepaint();
  }

  setTone(tone: Tone) {
    this.show({ type: "tone", tone });
  }
  /** OpenStreetMap's own raster map at this address (`{z}/{x}/{y}`), or null for the vector map. */
  setRaster(template: string | null) {
    this.show({ type: "raster", template });
  }
  /** Images the page drew for it to place (images.ts), handed over. */
  addImages(images: PageImage[]) {
    this.engine.tell({ type: "images", images }, images.map((image) => image.bitmap));
  }
  /** Where the page's images go: a ladder of sizes by zoom, and each placed. */
  placeImages(placement: ImagePlacement) {
    this.show({ type: "placeImages", placement });
  }
  /** The transit network's corridors (gl-transit.ts), or the speed view's (`kind`), or null for none. */
  setTransit(edges: TransitEdge[] | null, kind: TransitKind = "network") {
    this.show({ type: "transit", edges, kind });
  }
  /** How the transit network shows: its tone, stepped back, lines brought out. */
  setTransitLook(look: TransitLook) {
    this.show({ type: "transitLook", look });
  }

  /** A group's streets as last given, by key. */
  private streetsGiven = new Map<StreetGroup, Map<string, StreetMesh>>();
  /**
   * Streets drawn to scale, by group (gl-streets.ts): told only the meshes
   * new or changed, and the keys of those it keeps, each uploaded once. The
   * page keeps its own, to give again to a map made afresh.
   */
  setStreets(group: StreetGroup, meshes: StreetMesh[]) {
    const before = this.streetsGiven.get(group) ?? new Map<string, StreetMesh>();
    const given = new Map(meshes.map((mesh) => [mesh.key, mesh]));
    const fresh = meshes.filter((mesh) => before.get(mesh.key) !== mesh);
    this.streetsGiven.set(group, given);
    if (!fresh.length && given.size === before.size) return;
    this.show({ type: "streets", group, keys: [...given.keys()], meshes: fresh });
  }
  setStreetLook(look: StreetLook) {
    this.show({ type: "streetLook", look });
  }

  /** What each overlay draws over the base map, bottom first: its shapes, and the strokes and dots it draws them with. */
  private overlays = new Map(overlayOrder.map((name) => [name, { geometries: [] as Geometry[], strokes: [] as ProjectStroke[], dots: [] as ProjectDot[] }]));

  /** An overlay's shapes, each kept on the GPU by its key: one no longer given goes. */
  setGeometries(name: Overlay, geometries: Geometry[]) {
    this.overlays.get(name)!.geometries = geometries;
    this.show({ type: "geometries", geometries: [...this.overlays.values()].flatMap((overlay) => overlay.geometries) });
  }

  /** How an overlay draws its shapes, in order, and its dots. */
  setDraws(name: Overlay, strokes: ProjectStroke[], dots: ProjectDot[]) {
    Object.assign(this.overlays.get(name)!, { strokes, dots });
    const all = [...this.overlays.values()];
    this.show({ type: "draws", strokes: all.flatMap((overlay) => overlay.strokes), dots: all.flatMap((overlay) => overlay.dots) });
  }

  /** What the base map's labels keep clear of, by what asks: the projects' groups and dots, the transit layer's marks. */
  private hidden = new Map<"projects" | "transit", { names: Set<string>; marks: Mark[] }>();

  /** City labels to leave out, and boxes the base map's labels keep clear of, from the projects or the transit layer. */
  setHidden(names: Set<string>, marks: Mark[], from: "projects" | "transit" = "projects") {
    this.hidden.set(from, { names, marks });
    const all = [...this.hidden.values()];
    this.show({ type: "hidden", names: new Set(all.flatMap((each) => [...each.names])), marks: all.flatMap((each) => each.marks) });
  }

  resize() {
    const { width, height } = laidOut(this.container);
    if (!width || !height) return;
    const { engine } = this;
    if (!engine.ratioMoved && width === this.camera.width && height === this.camera.height) return;
    engine.fitRatio();
    // The middle of the map stays where it was on the world, the view kept on it.
    this.camera = { ...this.camera, width, height, ...this.constrained(this.camera, height) };
    this.cameraUnsent = false;
    engine.tell({ type: "size", camera: this.camera, dpr: engine.dpr });
    this.placeMarkers();
    this.emit("move");
    this.emit("resize");
    // Drawn now, before the page paints: resizing the canvas cleared it.
    if (engine.local) engine.draw(this.camera);
    this.triggerRepaint();
  }

  // -------------------------------------------------------------------------
  // Markers: elements kept at a place on the map, as MapLibre's markers are.

  private markers = new Set<Marker>();
  /**
   * What holds them, and the view they're placed in: as the map pans, it
   * moves and they stay where they are in it, one style written a frame
   * rather than one for each. They're placed afresh as the map zooms and as
   * it comes to rest.
   */
  private markerPane = document.createElement("div");
  private markersIn: Camera | null = null;
  /** Where the pane was last put: read back off its style, it's written out anew each time. */
  private paneAt = "";

  private placeMarkers() {
    const { camera, markersIn: placed } = this;
    const shift = (x: number, y: number) => {
      const transform = x || y ? `translate(${Math.round(x * 100) / 100}px, ${Math.round(y * 100) / 100}px)` : "";
      if (this.paneAt !== transform) this.markerPane.style.transform = this.paneAt = transform;
    };
    if (this.moving && placed?.zoom === camera.zoom) {
      const from = cornerOf(placed);
      const to = cornerOf(camera);
      // Not so far that they're out of the page's reach.
      if (Math.abs(from.left - to.left) < 4096 && Math.abs(from.top - to.top) < 4096) return shift(from.left - to.left, from.top - to.top);
    }
    this.markersIn = camera;
    shift(0, 0);
    for (const marker of this.markers) this.placeMarker(marker);
  }

  private placeMarker(marker: Marker) {
    const at = screenOf((this.markersIn ??= this.camera), marker.x, marker.y);
    // On whole pixels at rest, as MapLibre places its markers; as the map
    // moves, right where it is: stepping a pixel at a time, a group's pill
    // jittered over the map gliding under it.
    const place = (value: number) => (this.moving ? Math.round(value * 100) / 100 : Math.round(value));
    const transform = `translate(-50%, -50%) translate(${place(at.x)}px, ${place(at.y)}px)`;
    if (marker.at !== transform) marker.element.style.transform = marker.at = transform;
  }

  marker(element: HTMLElement): SurfaceMarker {
    element.classList.add("map-marker");
    const marker: Marker = { element, x: 0, y: 0, at: "" };
    let point: [number, number] = [0, 0];
    return {
      element,
      at: () => point,
      setAt: (next) => {
        const placed = this.markers.has(marker);
        if (placed && next[0] === point[0] && next[1] === point[1]) return;
        point = next;
        [marker.x, marker.y] = worldOf(next);
        this.placeMarker(marker);
        if (placed) return;
        this.markers.add(marker);
        this.markerPane.append(element);
      },
      remove: () => {
        this.markers.delete(marker);
        element.remove();
      },
    };
  }

  private makeSurface(): MapSurface {
    return {
      container: this.container,
      canvas: this.canvas,
      view: () => {
        const { width, height, zoom } = this.camera;
        return { ...cornerOf(this.camera), width, height, zoom };
      },
      sight: () => sightOf(this.camera, this.options.covered?.() ?? { left: 0, bottom: 0 }),
      center: () => this.getCenter(),
      zoom: () => this.camera.zoom,
      limits: () => ({ min: this.minZoom, max: this.maxZoom, snap: this.zoomSnap }),
      alive: () => !this.removed,
      moving: () => this.isMoving(),
      animating: () => this.isAnimating(),
      project: ([lat, lng]) => {
        const at = this.project(lat, lng);
        return [at.x, at.y];
      },
      unproject: ([x, y]) => this.unproject(x, y),
      on: (type, listener) => void this.on(type, listener),
      off: (type, listener) => void this.off(type, listener),
      flyTo: (center, zoom, options) => this.flyTo({ center, zoom, ...options }),
      easeTo: (center, zoom, options) => this.easeTo({ center, zoom, ...options }),
      jumpTo: (center, zoom) => this.jumpTo({ center, zoom }),
      zoomBy: (steps) => this.zoomBy(steps),
      panBy: (dx, dy) => this.panBy(dx, dy, 0),
      resize: () => this.resize(),
      // Drawn as it's resized.
      redraw: () => {},
      marker: (element) => this.marker(element),
    };
  }
}
