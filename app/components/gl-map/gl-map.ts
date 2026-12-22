/**
 * The map's own engine on the page: a canvas drawn by the renderer
 * (renderer.ts), its camera, and the hand: dragging (with a throw), the
 * wheel (half a zoom step a notch, settling on the steps), pinching,
 * double taps, a finger's tap and drag up or down, and the keyboard. North
 * stays up and the map lies flat. It speaks the app's measures
 * (map-view.ts): world pixels at zoom 0, the world 256 wide, the app's zoom.
 */
import type { Tone } from "../../lib/baked-tiles";
import { laidOut } from "../../lib/laid-out";
import type { MapSurface, SurfaceEvent, SurfaceMarker } from "../map-surface";
import { type Covered, sightOf } from "../map-view";
import { type Camera, cornerOf, pointOfWorld as pointOf, screenOf, worldAt, worldOfPoint } from "./camera";
import { type DrawnInfo, Engine, takeWarmed } from "./engine";
import type { Mark } from "./label-layer";
import type { Geometry, ProjectDot, ProjectStroke } from "./shapes";
import type { TransitEdge, TransitKind, TransitLook } from "./transit";
import type { ImagePlacement, MapImage } from "./images";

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

export type PointEvent = { x: number; y: number; original: Event };

/** What's drawn over the base map, by what draws it, bottom first: an open bus's route (transit-route.ts), OpenStreetMap's candidates (map-osm.ts), the projects. */
export type Overlay = "route" | "candidates" | "projects";
const overlayOrder: Overlay[] = ["route", "candidates", "projects"];

/** A place in world pixels at zoom 0 (the world 256 wide). */
function worldOf(lat: number, lng: number) {
  const [x, y] = worldOfPoint(lat, lng);
  return { x, y };
}

/** An element at a place on the world, and where it was last put on screen. */
type Marker = { element: HTMLElement; x: number; y: number; at: string };

type Animation = {
  from: { x: number; y: number; zoom: number };
  to: { x: number; y: number; zoom: number };
  /** A point of the view kept still through the zoom, if any. */
  around?: { sx: number; sy: number; wx: number; wy: number };
  /** A flight's path: where it is at a share of the way, zooming out and in (`flyTo`). */
  path?: (t: number) => { x: number; y: number; zoom: number };
  /** When it began, by the frames' clock: set by its first frame. */
  start: number | null;
  duration: number;
  easing: (t: number) => number;
};

const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** Takes the click the browser sends right after a press ends, if it sends one. */
function swallowClick() {
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 50);
}

/** MapLibre's inertia's easing, bezier(0, 0, 0.3, 1). */
function inertiaEase(t: number) {
  // The curve's x for a parameter u, solved for t by Newton's method.
  const x = (u: number) => 3 * (1 - u) * u * u * 0.3 + u ** 3;
  const y = (u: number) => 3 * (1 - u) * (1 - u) * u * 0 + 3 * (1 - u) * u * u + u ** 3;
  let u = t;
  for (let i = 0; i < 8; i++) {
    const slope = 3 * (1 - u) * (1 - u) * 0 + 6 * (1 - u) * u * 0.3 + 3 * u * u * (1 - 0.3);
    if (Math.abs(slope) < 1e-6) break;
    u -= (x(u) - t) / slope;
    u = Math.max(0, Math.min(1, u));
  }
  return y(u);
}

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

/** How far a press may wander and still be a press, not a drag: a finger's more than a mouse's. */
const slopOf = (event: PointerEvent) => (event.pointerType === "touch" ? 10 : 3);
/** A wheel's turn this far at once is a mouse's notch, eased into; less, a trackpad's, followed as it comes. */
const notch = 50;
/**
 * How far a trackpad's pinch turns the wheel (with Ctrl) for a zoom step:
 * browsers tell of it as 100 times the logarithm of its spread, so with
 * this the map spreads as far as the fingers do.
 */
const pinchStep = 100 * Math.LN2;
/** How soon a wheel's zoom is most of the way (1 − 1/e) to where a notch sends it, in milliseconds. */
const wheelEase = 45;
/** How long after its last turn the wheel's zoom settles on a step. */
const wheelRest = 200;
/** A drag's throw goes by its moves this long before it was let go, in milliseconds, as MapLibre's does. */
const throwFrom = 160;
/** Two fingers down and up again this soon, in milliseconds, having moved no farther than this, in pixels, are a tap. */
const tapWithin = 300;
const tapSlop = 10;
/** Longer since the last frame than this, in milliseconds, the map was still or the page stalled: a move goes on by an ordinary frame's worth, not in one leap. */
const longestFrame = 34;

export class GlMap {
  readonly canvas: HTMLCanvasElement;
  readonly container: HTMLElement;
  /** What holds the canvas and the markers over it, which stack among themselves only. */
  readonly canvasContainer: HTMLDivElement;
  /** The map as a surface for the overlays over it (map-surface.ts). */
  readonly surface: MapSurface;
  /** What draws: the renderer on this thread, or a worker. */
  private engine: Engine;
  private camera: Camera;
  private listeners = new Map<GlMapEvent, Set<(event?: unknown) => void>>();
  private frame = 0;
  private animation: Animation | null = null;
  private moving = false;
  private dragging = false;
  private idle = false;
  private loaded = false;
  private removed = false;
  private resizeObserver: ResizeObserver | null = null;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly zoomSnap: number;
  /** Whether the reader wants less motion, now. */
  private stillness = matchMedia("(prefers-reduced-motion: reduce)");
  private cleanups: (() => void)[] = [];

  constructor(private options: GlMapOptions) {
    this.container = options.container;
    this.minZoom = options.minZoom;
    this.maxZoom = options.maxZoom;
    this.zoomSnap = options.zoomSnap;
    const { width, height } = laidOut(this.container);
    const at = worldOf(options.center[0], options.center[1]);
    this.camera = {
      x: at.x,
      y: at.y,
      zoom: options.zoom,
      width: Math.max(1, width),
      height: Math.max(1, height),
    };
    Object.assign(this.camera, this.constrained(this.camera));
    // The drawing started as the map's code loaded, if it was (engine.ts).
    const warmed = takeWarmed();
    this.engine =
      warmed && warmed.local === !options.worker
        ? warmed
        : new Engine({
            base: options.base,
            tone: options.tone,
            camera: this.camera,
            worker: Boolean(options.worker),
            maxPixelRatio: options.maxPixelRatio,
          });
    if (warmed && warmed !== this.engine) warmed.remove();
    this.canvas = this.engine.canvas;
    if (options.cooperative) this.canvas.style.touchAction = "pan-y";
    this.canvasContainer = document.createElement("div");
    this.canvasContainer.className = "map-canvas-container";
    this.markerPane.className = "map-marker-pane";
    this.canvasContainer.append(this.canvas, this.markerPane);
    this.container.append(this.canvasContainer);
    this.surface = this.makeSurface();
    this.engine.setTone(options.tone);
    const toldMotion = () => this.engine.setReducedMotion(this.stillness.matches);
    toldMotion();
    this.stillness.addEventListener("change", toldMotion);
    this.cleanups.push(() => this.stillness.removeEventListener("change", toldMotion));
    this.engine.setSize(this.camera);
    this.engine.onChange = () => this.request();
    this.engine.onDrawn = (info, camera) => this.drawn(info, camera);
    this.engine.onImagesLost = () => this.emit("imageslost");
    this.engine.onLoad = () => {
      if (this.removed) return;
      this.emit("load");
      this.request();
    };
    this.engine.onError = (error) => {
      if (this.removed) return;
      console.error("The map's renderer", error);
      this.emit("error", error);
    };
    if (this.engine.loaded) queueMicrotask(() => this.engine.onLoad());
    const { failure } = this.engine;
    if (failure !== null) queueMicrotask(() => this.engine.onError(failure));
    if (options.trackResize !== false) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }
    this.listenToHand();
    this.watchRatio();
  }

  /** Drawn anew as the screen's pixel ratio changes: the page zoomed, the window on another screen. */
  private watchRatio() {
    let query: MediaQueryList | null = null;
    const watch = () => {
      query = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      query.addEventListener("change", changed, { once: true });
    };
    const changed = () => {
      this.resize();
      watch();
    };
    watch();
    this.cleanups.push(() => query?.removeEventListener("change", changed));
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
  private emit(type: GlMapEvent, event?: unknown) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }

  // -------------------------------------------------------------------------
  // The camera.

  getZoom() {
    return this.camera.zoom;
  }
  getCenter(): [lat: number, lng: number] {
    return pointOf(this.camera.x, this.camera.y);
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
    return this.moving || this.dragging || Boolean(this.animation);
  }
  /** Where a place lies in the view, in CSS pixels. */
  project(lat: number, lng: number) {
    const at = worldOf(lat, lng);
    return screenOf(this.camera, at.x, at.y);
  }
  unproject(x: number, y: number) {
    const at = worldAt(this.camera, x, y);
    return pointOf(at.x, at.y);
  }

  private clampZoom(zoom: number) {
    return Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
  }

  /**
   * The view kept on the world as MapLibre keeps it: never past its top or
   * bottom edge (the Mercator world's), zoomed in so the world is at least
   * as tall as the view; its middle never past the date line, which there's
   * nothing beyond.
   */
  private constrained(next: { x: number; y: number; zoom: number }, height = this.camera.height) {
    const zoom = this.clampZoom(Math.max(next.zoom, Math.log2(height / 256)));
    const half = height / 2 / 2 ** zoom;
    const y = 256 <= 2 * half ? 128 : Math.max(half, Math.min(256 - half, next.y));
    return { x: Math.max(0, Math.min(256, next.x)), y, zoom };
  }

  /** The view it's on its way to: where an animation ends, or the wheel leaves it, on its step. */
  private heading(): Camera | null {
    const { animation, wheel } = this;
    if (!animation && !wheel) return null;
    let to: { x: number; y: number; zoom: number };
    if (animation) to = animation.around ? this.holding(animation.around, animation.to.zoom) : animation.to;
    else {
      const { at, target } = wheel!;
      const { x: wx, y: wy } = worldAt(this.camera, at.x, at.y);
      to = this.holding({ sx: at.x, sy: at.y, wx, wy }, this.snapped(target));
    }
    return { ...this.camera, ...this.constrained(to) };
  }

  private set(next: { x: number; y: number; zoom: number }) {
    const { x, y, zoom } = this.constrained(next);
    const camera = this.camera;
    if (x === camera.x && y === camera.y && zoom === camera.zoom) return;
    const zoomed = zoom !== camera.zoom;
    this.camera = { ...camera, x, y, zoom };
    this.begin();
    // Sent on the frame (`render`), once however many moves came before it.
    this.cameraUnsent = true;
    this.placeMarkers();
    this.emit("move");
    if (zoomed) this.emit("zoom");
    this.request();
  }

  /** The map starts moving, if it wasn't. */
  private begin() {
    if (this.moving) return;
    this.moving = true;
    this.emit("movestart");
    this.engine.setMoving(true);
  }

  /** The camera set since the engine last had it. */
  private cameraUnsent = false;

  /**
   * The camera to the engine, once a frame: a worker draws as it comes, in
   * the frame the page moves its markers in (worker.ts).
   */
  private sendCamera() {
    if (!this.cameraUnsent) return;
    this.cameraUnsent = false;
    this.engine.setCamera(this.camera, this.heading());
  }

  private settle() {
    if (!this.moving || this.dragging || this.animation || this.pinch || this.tapDrag || this.wheel) return;
    this.moving = false;
    // On whole pixels again.
    this.placeMarkers();
    this.emit("moveend");
    // Where it came to rest first: the plates are placed for that view.
    this.sendCamera();
    this.engine.setMoving(false);
    // A worker draws again, so the map hears it's at rest.
    this.engine.redraw();
    this.request();
  }

  jumpTo({ center, zoom }: { center?: [number, number]; zoom?: number }) {
    this.stop();
    const at = center ? worldOf(center[0], center[1]) : this.camera;
    this.set({ x: at.x, y: at.y, zoom: zoom ?? this.camera.zoom });
    this.settle();
  }

  easeTo({
    center,
    zoom,
    duration = 300,
    easing = easeOut,
    around,
  }: {
    center?: [number, number];
    zoom?: number;
    duration?: number;
    easing?: (t: number) => number;
    around?: { x: number; y: number };
  }) {
    this.stop();
    const target = center ? worldOf(center[0], center[1]) : { x: this.camera.x, y: this.camera.y };
    const to = {
      x: target.x,
      y: target.y,
      zoom: this.clampZoom(zoom ?? this.camera.zoom),
    };
    if (duration <= 0 || this.stillness.matches) {
      if (around && !center) {
        const keep = worldAt(this.camera, around.x, around.y);
        const after = { ...this.camera, zoom: to.zoom };
        const now = worldAt(after, around.x, around.y);
        to.x = this.camera.x + keep.x - now.x;
        to.y = this.camera.y + keep.y - now.y;
      }
      this.set(to);
      this.settle();
      return;
    }
    const keep = around && !center ? worldAt(this.camera, around.x, around.y) : null;
    this.animation = {
      from: { x: this.camera.x, y: this.camera.y, zoom: this.camera.zoom },
      to,
      around: keep && around ? { sx: around.x, sy: around.y, wx: keep.x, wy: keep.y } : undefined,
      start: null,
      duration,
      easing,
    };
    this.begin();
    this.request();
  }

  /**
   * Flies to a view as MapLibre's flyTo does (van Wijk and Nuij's smooth
   * zooming and panning): far apart, it zooms out on the way and back in.
   * `curve` is how far it zooms out (MapLibre's ρ).
   */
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
    const target = worldOf(center[0], center[1]);
    const to = { x: target.x, y: target.y, zoom: this.clampZoom(zoom) };
    if (duration <= 0 || this.stillness.matches) return this.jumpTo({ center, zoom: to.zoom });
    const from = { x: this.camera.x, y: this.camera.y, zoom: this.camera.zoom };
    // In pixels at the starting zoom.
    const startScale = 2 ** from.zoom;
    const w0 = Math.max(this.camera.width, this.camera.height);
    const w1 = w0 / 2 ** (to.zoom - from.zoom);
    const u1 = Math.hypot(to.x - from.x, to.y - from.y) * startScale;
    const rho = curve;
    const rho2 = rho * rho;
    const r = (i: 0 | 1) => {
      const b = (w1 * w1 - w0 * w0 + (i ? -1 : 1) * rho2 * rho2 * u1 * u1) / (2 * (i ? w1 : w0) * rho2 * u1);
      return Math.log(Math.sqrt(b * b + 1) - b);
    };
    const r0 = r(0);
    let w = (s: number) => Math.cosh(r0) / Math.cosh(r0 + rho * s);
    let u = (s: number) => (w0 * ((Math.cosh(r0) * Math.tanh(r0 + rho * s) - Math.sinh(r0)) / rho2)) / u1;
    let length = (r(1) - r0) / rho;
    if (Math.abs(u1) < 1e-6 || !Number.isFinite(length)) {
      // No way to go: a zoom in place.
      if (Math.abs(w0 - w1) < 1e-6) return this.easeTo({ center, zoom: to.zoom, duration, easing });
      const k = w1 < w0 ? -1 : 1;
      length = Math.abs(Math.log(w1 / w0)) / rho;
      u = () => 0;
      w = (s: number) => Math.exp(k * rho * s);
    }
    this.stop();
    this.animation = {
      from,
      to,
      start: null,
      duration,
      easing,
      path: (t) => {
        const s = t * length;
        const share = u(s);
        return {
          x: from.x + (to.x - from.x) * share,
          y: from.y + (to.y - from.y) * share,
          zoom: this.clampZoom(from.zoom + Math.log2(1 / w(s))),
        };
      },
    };
    this.begin();
    this.request();
  }

  /** A step in or out, on from the zoom it's on its way to: two quick presses are two steps. */
  zoomIn(duration = 250) {
    this.easeTo({ zoom: this.snapped(this.goingTo() + 1), around: this.middle(), duration });
  }
  zoomOut(duration = 250) {
    this.easeTo({ zoom: this.snapped(this.goingTo() - 1), around: this.middle(), duration });
  }
  /** What of the view is in sight, past what lies over it. */
  private sight() {
    return sightOf(this.camera, this.options.covered?.() ?? { left: 0, bottom: 0 });
  }
  /** The middle of what's in sight. */
  private middle() {
    const [x0, y0, x1, y1] = this.sight();
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  }
  private goingTo() {
    return this.wheel?.target ?? this.animation?.to.zoom ?? this.camera.zoom;
  }
  private snapped(zoom: number) {
    return this.zoomSnap ? Math.round(zoom / this.zoomSnap) * this.zoomSnap : zoom;
  }

  /** Stops what's moving the map: an animation, a throw or the wheel. */
  stop() {
    this.animation = null;
    this.wheel = null;
    window.clearTimeout(this.wheelSettle);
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
    if (t >= 1 && !around) this.set(to);
    else if (path) this.set(path(e));
    else {
      const zoom = t >= 1 ? to.zoom : from.zoom + (to.zoom - from.zoom) * e;
      // The point under the cursor stays under it as the zoom changes.
      if (around) this.set(this.holding(around, zoom));
      else this.set({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, zoom });
    }
    if (t >= 1) {
      this.animation = null;
      this.settle();
    }
  }

  /** The view at a zoom that has a point of the world (wx, wy) at a point of the view (sx, sy). */
  private holding({ sx, sy, wx, wy }: { sx: number; sy: number; wx: number; wy: number }, zoom: number) {
    const scale = 2 ** zoom;
    return { x: wx - (sx - this.camera.width / 2) / scale, y: wy - (sy - this.camera.height / 2) / scale, zoom };
  }

  // -------------------------------------------------------------------------
  // Drawing.

  private request() {
    if (this.frame || this.removed) return;
    this.frame = requestAnimationFrame((now) => this.render(now));
  }

  /** The last frame's time. */
  private lastFrame = -Infinity;

  private render(now: number) {
    this.frame = 0;
    if (this.removed) return;
    if (this.engine.ratioMoved) this.resize();
    const passed = now - this.lastFrame;
    this.lastFrame = now;
    const frame = passed > 0 && passed < longestFrame ? passed : 1000 / 60;
    this.applyHand();
    this.followWheel(frame);
    this.step(now, frame);
    this.sendCamera();
    if (this.animation) this.request();
    // A worker draws on its own frames, as the camera reaches it.
    if (this.engine.local) this.engine.draw(this.camera);
  }

  /** The view the last frame drew, as the frame shows it (a worker's frame may lag the hand). */
  drawnCamera: Camera | null = null;

  /** A frame drawn, here or in the worker: the map is idle once all it needs is in and it's still. */
  private drawn(info: DrawnInfo, camera: Camera) {
    this.drawnCamera = camera;
    this.emit("render", info);
    const current = this.camera;
    const latest =
      camera.x === current.x && camera.y === current.y && camera.zoom === current.zoom && camera.width === current.width && camera.height === current.height;
    const resting = info.complete && latest && !this.isMoving();
    if (resting && !this.idle) {
      this.idle = true;
      this.emit("idle");
    } else if (!resting) this.idle = false;
  }

  /** Redraws on the next frame (the projects changed, say). */
  triggerRepaint() {
    this.idle = false;
    this.request();
  }

  /** OpenStreetMap's own raster map at this address (`{z}/{x}/{y}`), or null for the vector map. */
  setRaster(template: string | null) {
    this.engine.setRaster(template);
    this.triggerRepaint();
  }

  /** Images the page drew for it to place (images.ts), handed over. */
  addImages(images: MapImage[]) {
    this.engine.addImages(images);
  }

  /** Where the page's images go: a ladder of sizes by zoom, and each placed. */
  placeImages(placement: ImagePlacement) {
    this.engine.placeImages(placement);
    this.triggerRepaint();
  }

  /** The transit network's corridors (gl-transit.ts), or the speed view's (`kind`), or null for none. */
  setTransit(edges: TransitEdge[] | null, kind: TransitKind = "network") {
    this.engine.setTransit(edges, kind);
    this.triggerRepaint();
  }

  /** How the transit network shows: its tone, stepped back, lines brought out, hidden. */
  setTransitLook(look: TransitLook) {
    this.engine.setTransitLook(look);
    this.triggerRepaint();
  }

  setTone(tone: Tone) {
    this.engine.setTone(tone);
    this.triggerRepaint();
  }

  /** What each overlay draws over the base map: its shapes, and the strokes and dots it draws them with. */
  private overlays = new Map<Overlay, { geometries: Geometry[]; strokes: ProjectStroke[]; dots: ProjectDot[] }>();

  private overlay(name: Overlay) {
    let overlay = this.overlays.get(name);
    if (!overlay) this.overlays.set(name, (overlay = { geometries: [], strokes: [], dots: [] }));
    return overlay;
  }

  /** An overlay's shapes, each kept on the GPU by its key: one no longer given goes. */
  setGeometries(name: Overlay, geometries: Geometry[]) {
    this.overlay(name).geometries = geometries;
    this.engine.setGeometries(overlayOrder.flatMap((each) => this.overlays.get(each)?.geometries ?? []));
    this.triggerRepaint();
  }

  /** How an overlay draws its shapes, in order, and its dots. */
  setDraws(name: Overlay, strokes: ProjectStroke[], dots: ProjectDot[]) {
    Object.assign(this.overlay(name), { strokes, dots });
    const drawn = overlayOrder.map((each) => this.overlays.get(each));
    this.engine.setProjectDraws(
      drawn.flatMap((overlay) => overlay?.strokes ?? []),
      drawn.flatMap((overlay) => overlay?.dots ?? []),
    );
    this.triggerRepaint();
  }

  /** What the base map's labels keep clear of, by what asks: the projects' groups and dots, the transit layer's marks. */
  private hidden = new Map<"projects" | "transit", { names: Set<string>; marks: Mark[] }>();

  /** City labels to leave out, and boxes the base map's labels keep clear of, from the projects or the transit layer. */
  setHidden(names: Set<string>, marks: Mark[], from: "projects" | "transit" = "projects") {
    this.hidden.set(from, { names, marks });
    const all = [...this.hidden.values()];
    this.engine.setHidden(new Set(all.flatMap((each) => [...each.names])), all.flatMap((each) => each.marks));
    this.triggerRepaint();
  }

  resize() {
    const { width, height } = laidOut(this.container);
    if (!width || !height) return;
    if (!this.engine.ratioMoved && width === this.camera.width && height === this.camera.height) return;
    this.engine.fitRatio();
    // The middle of the map stays where it was on the world, the view kept on it.
    this.camera = { ...this.camera, width, height, ...this.constrained(this.camera, height) };
    this.cameraUnsent = false;
    this.engine.setSize(this.camera);
    this.placeMarkers();
    this.emit("move");
    this.emit("resize");
    // Drawn now, before the page paints: resizing the canvas cleared it.
    if (this.engine.local) this.engine.draw(this.camera);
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
        if (next[0] === point[0] && next[1] === point[1] && this.markers.has(marker)) return;
        point = next;
        const at = worldOf(next[0], next[1]);
        marker.x = at.x;
        marker.y = at.y;
        this.placeMarker(marker);
        if (!this.markers.has(marker)) {
          this.markers.add(marker);
          this.markerPane.append(element);
        }
      },
      remove: () => {
        this.markers.delete(marker);
        element.remove();
      },
    };
  }

  /** The map as a surface for the overlays over it (map-surface.ts). */
  private makeSurface(): MapSurface {
    return {
      container: this.container,
      canvas: this.canvas,
      view: () => {
        const { left, top, scale } = cornerOf(this.camera);
        return {
          left,
          top,
          scale,
          width: this.camera.width,
          height: this.camera.height,
          zoom: this.camera.zoom,
        };
      },
      sight: () => this.sight(),
      zoom: () => this.camera.zoom,
      limits: () => ({
        min: this.minZoom,
        max: this.maxZoom,
        snap: this.zoomSnap,
      }),
      alive: () => !this.removed,
      project: ([lat, lng]) => {
        const at = this.project(lat, lng);
        return [at.x, at.y];
      },
      unproject: ([x, y]) => this.unproject(x, y),
      on: (type: SurfaceEvent, listener: () => void) => void this.on(type, listener),
      off: (type: SurfaceEvent, listener: () => void) => void this.off(type, listener),
      flyTo: (center, zoom, { duration, easing }) => this.flyTo({ center, zoom, duration, easing }),
      jumpTo: (center, zoom) => this.jumpTo({ center, zoom }),
      panBy: (dx, dy) => this.panBy(dx, dy, 0),
      marker: (element) => this.marker(element),
    };
  }

  remove() {
    this.removed = true;
    this.stop();
    cancelAnimationFrame(this.frame);
    this.resizeObserver?.disconnect();
    this.engine.remove();
    for (const cleanup of this.cleanups) cleanup();
    this.listeners.clear();
  }

  // -------------------------------------------------------------------------
  // The hand.

  private pointers = new Map<number, { x: number; y: number }>();
  private pinch: {
    distance: number;
    zoom: number;
    world: { x: number; y: number };
  } | null = null;
  /** Two fingers put down that haven't moved: when and where, for lifting them at once to zoom out, as MapLibre has it. */
  private pinchTap: { time: number; x: number; y: number } | null = null;
  /** A mouse held with Shift from here draws a box, which the map zooms to; its element once it's moved. */
  private marquee: { x: number; y: number; element: HTMLElement | null } | null = null;
  /** Where the hand went down, when, and whether on the map itself (not a marker on it). */
  private dragStart: { x: number; y: number; time: number; onMap: boolean } | null = null;
  /** The drag's moves over the last moments, for its throw (MapLibre's inertia). */
  private trail: { dx: number; dy: number; t: number }[] = [];
  /**
   * The wheel zooming: to where, around which point of the view, and
   * whether eased into (a mouse's notches) or followed as it turns (a
   * trackpad's small steps). Followed on the frame, like the hand: with an
   * ease begun at each turn, a trackpad's, one a frame, never got anywhere.
   */
  private wheel: { target: number; at: { x: number; y: number }; eased: boolean } | null = null;
  private wheelSettle = 0;
  /** The last tap's time and place, for a second close after it to make a double tap. */
  private lastTap = 0;
  private lastTapAt = { x: 0, y: 0 };
  /**
   * A finger's second press soon after a tap, held: dragged down it zooms
   * in, up out, a step for every 128 pixels, as MapLibre's tap-drag zoom
   * does. It zooms around the map's middle, as MapLibre's does, so what's
   * in view stays in view whichever way the finger goes. Where and at what
   * zoom it began, and whether it has moved yet; unmoved, it's half a
   * double tap.
   */
  private tapDrag: { x: number; y: number; zoom: number; moved: boolean } | null = null;

  /**
   * Where the canvas lies on the page, read as a hand goes down and kept
   * while it's down: read at each move, after the frame before had moved
   * the markers, it made the browser work out the page's styles again.
   */
  private box: DOMRect | null = null;

  private local(event: { clientX: number; clientY: number }) {
    const box = this.box ?? this.canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  /**
   * The hand moved: the map follows it on the frame, once however many
   * moves came before it (a pinch's two fingers move apart), as MapLibre's
   * hand does. Where a drag was last followed to.
   */
  private handMoved = false;
  private dragAt: { x: number; y: number } | null = null;

  private handLater() {
    this.handMoved = true;
    this.request();
  }

  /** The map brought to where the hand has gone since the last frame. */
  private applyHand() {
    if (!this.handMoved) return;
    this.handMoved = false;
    if (this.pinch) return this.movePinch();
    const [at] = this.pointers.values();
    if (!at) return;
    if (this.tapDrag) return this.moveTapDrag(at);
    if (!this.dragging || !this.dragAt) return;
    const scale = 2 ** this.camera.zoom;
    this.set({
      x: this.camera.x - (at.x - this.dragAt.x) / scale,
      y: this.camera.y - (at.y - this.dragAt.y) / scale,
      zoom: this.camera.zoom,
    });
    this.dragAt = at;
  }

  /** The zoom brought on toward where the wheel has turned it, a frame's worth. */
  private followWheel(passed: number) {
    if (!this.wheel) return;
    const { target, at, eased } = this.wheel;
    const left = target - this.camera.zoom;
    if (!left) return;
    const zoom = eased && Math.abs(left) > 0.004 ? this.camera.zoom + left * (1 - Math.exp(-passed / wheelEase)) : target;
    const { x: wx, y: wy } = worldAt(this.camera, at.x, at.y);
    this.set(this.holding({ sx: at.x, sy: at.y, wx, wy }, zoom));
    this.request();
  }

  /**
   * The hand, on what holds the canvas and the markers over it, as MapLibre
   * listens: a drag or a pinch may start on a group's pill. Moves and ends
   * are followed on the window, wherever the pointer goes.
   */
  private listenToHand() {
    const canvas = this.canvas;
    const surface = this.canvasContainer;
    const listen = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Window,
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, handler as EventListener, options);
      this.cleanups.push(() => target.removeEventListener(type, handler as EventListener, options));
    };
    listen(surface, "pointerdown", (event) => {
      if (event.button !== 0) return;
      // The canvas keeps the pointer; a marker's own press stays its own.
      if (event.target === canvas) canvas.setPointerCapture(event.pointerId);
      // A first finger's move not yet followed, before a second's pinch starts.
      this.applyHand();
      this.box = canvas.getBoundingClientRect();
      const at = this.local(event);
      this.pointers.set(event.pointerId, at);
      if (this.wheel) this.betweenSteps = true;
      this.stop();
      if (this.pointers.size === 1) {
        const now = performance.now();
        this.dragStart = { ...at, time: now, onMap: event.target === canvas };
        this.trail = [];
        // Within MapLibre's half a second and 30 pixels of the tap.
        const afterTap =
          event.pointerType === "touch" &&
          event.target === canvas &&
          now - this.lastTap < 500 &&
          Math.hypot(at.x - this.lastTapAt.x, at.y - this.lastTapAt.y) < 30;
        this.tapDrag = afterTap ? { ...at, zoom: this.camera.zoom, moved: false } : null;
        const boxes = event.shiftKey && event.pointerType === "mouse" && event.target === canvas && this.options.doubleClickZoom !== false;
        this.marquee = boxes ? { ...at, element: null } : null;
      } else {
        this.tapDrag = null;
        this.startPinch();
      }
    });
    // A press elsewhere on the page comes between two taps: a project opened
    // and closed again, then pressed anew, isn't tapped twice.
    listen(
      window,
      "pointerdown",
      (event) => {
        if (!surface.contains(event.target as Node)) this.lastTap = 0;
      },
      { capture: true },
    );
    listen(window, "pointermove", (event) => {
      const before = this.pointers.get(event.pointerId);
      if (!before) return;
      const at = this.local(event);
      this.pointers.set(event.pointerId, at);
      if (this.pinch || this.tapDrag) return this.handLater();
      if (!this.dragStart) return;
      if (this.marquee?.element) return this.drawMarquee(at);
      if (!this.dragging) {
        if (Math.hypot(at.x - this.dragStart.x, at.y - this.dragStart.y) < slopOf(event)) return;
        if (this.marquee) return this.drawMarquee(at);
        this.dragging = true;
        this.dragAt = before;
        this.emit("gesturestart");
        this.emit("usermove");
        this.emit("dragstart");
      }
      const now = performance.now();
      while (this.trail.length && now - this.trail[0].t > throwFrom) this.trail.shift();
      this.trail.push({ dx: at.x - before.x, dy: at.y - before.y, t: now });
      this.handLater();
    });
    const end = (event: PointerEvent) => {
      if (!this.pointers.has(event.pointerId)) return;
      // Where the hand had gone, followed before it lets go.
      this.applyHand();
      const at = this.local(event);
      this.pointers.delete(event.pointerId);
      if (!this.pointers.size) this.box = null;
      if (this.pinch) {
        this.endPinch();
        return;
      }
      const marquee = this.marquee;
      this.marquee = null;
      if (marquee?.element) {
        marquee.element.remove();
        this.dragStart = null;
        if (event.type === "pointerup") this.zoomToBox(marquee, at);
        return;
      }
      const tapDrag = this.tapDrag;
      this.tapDrag = null;
      if (tapDrag?.moved) {
        this.dragStart = null;
        this.lastTap = 0;
        // It settles on a step, as a pinch does.
        this.toStep({ x: this.camera.width / 2, y: this.camera.height / 2 });
        return;
      }
      if (this.dragging) {
        this.dragging = false;
        this.dragAt = null;
        this.emit("dragend");
        // Let go over the marker it began on, which came along under the
        // pointer: the browser counts that a click on it, which it wasn't.
        const from = this.dragStart;
        if (from && !from.onMap) swallowClick();
        this.dragStart = null;
        const tap = this.pinchTap;
        this.pinchTap = null;
        const still = from && Math.hypot(at.x - from.x, at.y - from.y) < tapSlop;
        if (tap && still && performance.now() - tap.time < tapWithin && this.options.doubleClickZoom !== false) {
          this.betweenSteps = false;
          this.easeTo({ zoom: this.snapped(this.camera.zoom) - 1, around: tap, duration: 250 });
          return;
        }
        if (event.type === "pointercancel" || !this.throwOn()) this.rest(at);
        return;
      }
      // A press on a marker (a vehicle's card, a group's pill) is its own:
      // it's no tap of the map's, nor half a double tap.
      if (this.dragStart && !this.dragStart.onMap) this.lastTap = 0;
      else if (this.dragStart && event.type === "pointerup") {
        const now = performance.now();
        // Near the first, as the browser counts a double click (a finger's, as MapLibre counts a double tap).
        const near = Math.hypot(at.x - this.lastTapAt.x, at.y - this.lastTapAt.y) <= (event.pointerType === "mouse" ? 5 : 30);
        if (now - this.lastTap < 300 && near && this.options.doubleClickZoom !== false) {
          // A double tap or click zooms in where it was (out with Shift).
          this.lastTap = 0;
          this.emit("gesturestart");
          this.emit("usermove");
          this.easeTo({
            zoom: this.snapped(this.camera.zoom + (event.shiftKey ? -1 : 1)),
            around: at,
            duration: 250,
          });
        } else {
          this.lastTap = now;
          this.lastTapAt = at;
          this.emit("click", { ...at, original: event } satisfies PointEvent);
        }
      }
      this.dragStart = null;
      // A press that caught a throw or a flight leaves the map where it
      // stopped: still, so it says so.
      this.rest(at);
    };
    listen(window, "pointerup", end);
    listen(window, "pointercancel", end);
    listen(
      surface,
      "wheel",
      (event) => {
        if (this.options.cooperative && !event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        const at = this.local(event);
        this.emit("usermove");
        // A mouse's notch (about 100) is half a zoom step; a trackpad's
        // small steps and pinches (ctrl) zoom freely, settling on a step.
        const pixels = event.deltaY * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? this.camera.height : 1);
        const small = Math.abs(pixels) < notch;
        const delta = -pixels / (!event.ctrlKey ? 200 : small ? pinchStep : 100);
        const target = this.clampZoom((this.wheel?.target ?? this.camera.zoom) + delta);
        this.stop();
        this.wheel = { target, at, eased: !small && !this.stillness.matches };
        this.wheelSettle = window.setTimeout(() => {
          this.wheel = null;
          this.toStep(at, target);
        }, wheelRest);
        this.request();
      },
      { passive: false },
    );
    // Safari tells of a trackpad's pinch in events of its own, and zooms
    // the whole page unless they're taken. A phone's fingers send them too,
    // which the pointers have followed already.
    let pinched: { zoom: number; at: { x: number; y: number } } | null = null;
    const gesture = (type: string, handler: (event: Event & { scale: number; clientX: number; clientY: number }) => void) => {
      const taken = (event: Event) => {
        event.preventDefault();
        if (!this.pointers.size) handler(event as never);
      };
      surface.addEventListener(type, taken);
      this.cleanups.push(() => surface.removeEventListener(type, taken));
    };
    gesture("gesturestart", (event) => {
      this.stop();
      pinched = { zoom: this.camera.zoom, at: this.local(event) };
      this.emit("gesturestart");
      this.emit("usermove");
    });
    gesture("gesturechange", ({ scale }) => {
      if (!pinched || !(scale > 0)) return;
      this.wheel = { target: this.clampZoom(pinched.zoom + Math.log2(scale)), at: pinched.at, eased: false };
      this.request();
    });
    gesture("gestureend", () => {
      if (!pinched) return;
      const { at } = pinched;
      const target = this.wheel?.target;
      pinched = null;
      this.wheel = null;
      this.toStep(at, target);
    });
    // On a marker (a group's pill) as on the map itself.
    listen(surface, "keydown", (event) => {
      const pan = 100;
      const keys: Record<string, () => void> = {
        ArrowLeft: () => this.panBy(-pan, 0),
        ArrowRight: () => this.panBy(pan, 0),
        ArrowUp: () => this.panBy(0, -pan),
        ArrowDown: () => this.panBy(0, pan),
        "+": () => this.zoomIn(),
        "=": () => this.zoomIn(),
        "-": () => this.zoomOut(),
      };
      const action = keys[event.key];
      if (!action || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      this.emit("usermove");
      action();
    });
  }

  /** Moves the view so many pixels, on from where it's on its way to: a key pressed twice moves it twice as far. */
  panBy(dx: number, dy: number, duration = 250) {
    const { x, y, zoom } = this.heading() ?? this.camera;
    const scale = 2 ** zoom;
    this.easeTo({ center: pointOf(x + dx / scale, y + dy / scale), zoom, duration });
  }

  /** The box a mouse draws with Shift held, to where it is now. */
  private drawMarquee(at: { x: number; y: number }) {
    const marquee = this.marquee!;
    if (!marquee.element) {
      marquee.element = document.createElement("div");
      marquee.element.className = "map-marquee";
      this.canvasContainer.append(marquee.element);
      // Escape puts it away, and nothing else that listens for it.
      const escape = (event: KeyboardEvent) => {
        if (!marquee.element?.isConnected) return window.removeEventListener("keydown", escape, true);
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        window.removeEventListener("keydown", escape, true);
        marquee.element.remove();
        this.marquee = null;
        this.dragStart = null;
      };
      window.addEventListener("keydown", escape, true);
    }
    Object.assign(marquee.element.style, {
      transform: `translate(${Math.min(at.x, marquee.x)}px, ${Math.min(at.y, marquee.y)}px)`,
      width: `${Math.abs(at.x - marquee.x)}px`,
      height: `${Math.abs(at.y - marquee.y)}px`,
    });
  }

  /** Zooms in to a box drawn on the view, all of it in the part in sight, on a zoom step. */
  private zoomToBox(from: { x: number; y: number }, to: { x: number; y: number }) {
    const now = this.camera.zoom;
    const middle = this.middle();
    const [x0, y0, x1, y1] = this.sight();
    const [across, down] = [x1 - x0, y1 - y0];
    const fits = now + Math.log2(Math.min(across / Math.max(1, Math.abs(to.x - from.x)), down / Math.max(1, Math.abs(to.y - from.y))));
    const step = this.zoomSnap || 1e-3;
    const zoom = this.clampZoom(Math.floor(fits / step + 1e-6) * step);
    const { x: wx, y: wy } = worldAt(this.camera, (from.x + to.x) / 2, (from.y + to.y) / 2);
    const { x, y } = this.holding({ sx: middle.x, sy: middle.y, wx, wy }, zoom);
    this.emit("gesturestart");
    this.emit("usermove");
    this.flyTo({ center: pointOf(x, y), zoom, duration: 300 });
  }

  /**
   * A drag let go of moves on as MapLibre's inertia moves it: by its last
   * 160 milliseconds' moves, damped (linearity 0.3) and capped at 1400
   * pixels a second, slowing at 2500 a second squared. Not where motion is
   * reduced. Says whether it threw.
   */
  private throwOn() {
    const now = performance.now();
    const trail = this.trail.filter((move) => now - move.t <= throwFrom);
    this.trail = [];
    if (trail.length < 2 || this.stillness.matches) return false;
    const dx = trail.reduce((sum, move) => sum + move.dx, 0);
    const dy = trail.reduce((sum, move) => sum + move.dy, 0);
    const distance = Math.hypot(dx, dy);
    const span = (trail[trail.length - 1].t - trail[0].t) / 1000;
    if (!distance || !span) return false;
    const linearity = 0.3;
    const speed = Math.min(1400, (distance * linearity) / span);
    const duration = speed / (2500 * linearity);
    const amount = (speed * duration) / 2;
    const scale = 2 ** this.camera.zoom;
    this.easeTo({
      center: pointOf(this.camera.x - ((dx / distance) * amount) / scale, this.camera.y - ((dy / distance) * amount) / scale),
      ...(this.betweenSteps && { zoom: this.snapped(this.camera.zoom) }),
      duration: duration * 1000,
      easing: inertiaEase,
    });
    this.betweenSteps = false;
    return true;
  }

  private startPinch() {
    const [a, b] = [...this.pointers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (this.dragging) this.emit("dragend");
    this.dragging = false;
    this.dragAt = null;
    this.dragStart = null;
    const began = !this.pinch;
    this.pinch = {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      zoom: this.camera.zoom,
      world: worldAt(this.camera, mid.x, mid.y),
    };
    this.pinchTap = began ? { time: performance.now(), ...mid } : null;
    if (!began) return;
    this.emit("gesturestart");
    this.emit("usermove");
  }

  private movePinch() {
    const pinch = this.pinch;
    if (!pinch || this.pointers.size < 2) return;
    const [a, b] = [...this.pointers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const tap = this.pinchTap;
    if (tap && (Math.hypot(mid.x - tap.x, mid.y - tap.y) > tapSlop || Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - pinch.distance) > tapSlop)) this.pinchTap = null;
    // Fingers that began on one spot have no distance to measure by.
    const spread = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(1, pinch.distance);
    // The world point first between the fingers stays between them.
    this.set(this.holding({ sx: mid.x, sy: mid.y, wx: pinch.world.x, wy: pinch.world.y }, this.clampZoom(pinch.zoom + Math.log2(spread))));
  }

  private moveTapDrag(at: { x: number; y: number }) {
    const drag = this.tapDrag;
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(at.x - drag.x, at.y - drag.y) < 3) return;
      drag.moved = true;
      this.emit("gesturestart");
      this.emit("usermove");
    }
    // The map's middle stays where it is.
    this.set({ x: this.camera.x, y: this.camera.y, zoom: this.clampZoom(drag.zoom + (at.y - drag.y) / 128) });
  }

  /**
   * A finger of a pinch's lifted. Two left go on pinching from where they
   * are; one goes on as a drag, as MapLibre has it, the zoom settling on a
   * step once it's lifted too.
   */
  private endPinch() {
    if (this.pointers.size > 1) return this.startPinch();
    this.pinch = null;
    const [rest] = this.pointers.values();
    if (!rest) return this.toStep({ x: this.camera.width / 2, y: this.camera.height / 2 });
    this.betweenSteps = true;
    this.dragStart = { ...rest, time: performance.now(), onMap: true };
    this.dragAt = rest;
    this.trail = [];
    this.dragging = true;
    this.emit("dragstart");
  }

  /** The hand has the map between two zoom steps, where a pinch or the wheel left it. */
  private betweenSteps = false;

  /** The hand lets go: the map stays where it is, on a step if a pinch or the wheel left it between two. */
  private rest(around: { x: number; y: number }) {
    if (this.betweenSteps && !this.animation) this.toStep(around);
    else this.settle();
    this.betweenSteps = false;
  }

  /** Comes to rest on a zoom step: the nearest to where it is, or was going (`zoom`), a point of the view kept still. */
  private toStep(around: { x: number; y: number }, zoom = this.camera.zoom) {
    const snapped = this.snapped(zoom);
    if (Math.abs(snapped - this.camera.zoom) > 1e-6) this.easeTo({ zoom: snapped, around, duration: 150 });
    else this.settle();
  }
}
