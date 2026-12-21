/**
 * The map's own engine on the page: a canvas drawn by the renderer
 * (renderer.ts), its camera, and the hand: dragging (with a throw), the
 * wheel (half a zoom step a notch, settling on the steps), pinching,
 * double taps, a finger's tap and drag up or down, and the keyboard. North stays up and the map lies flat. It
 * speaks the app's measures (map-view.ts): world pixels at zoom 0, the
 * world 256 wide, the app's zoom.
 */
import type { Tone } from "../../lib/baked-tiles";
import type { MapSurface, SurfaceEvent, SurfaceMarker } from "../map-surface";
import { type Camera, cornerOf, pointOfWorld as pointOf, screenOf, worldAt, worldOfPoint } from "./camera";
import { type DrawnInfo, Engine, takeWarmed } from "./engine";
import type { Geometry, Mark, ProjectDot, ProjectStroke } from "./renderer";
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

type Animation = {
  from: { x: number; y: number; zoom: number };
  to: { x: number; y: number; zoom: number };
  /** A point of the view kept still through the zoom, if any. */
  around?: { sx: number; sy: number; wx: number; wy: number };
  /** A flight's path: where it is at a share of the way, zooming out and in (`flyTo`). */
  path?: (t: number) => { x: number; y: number; zoom: number };
  start: number;
  duration: number;
  easing: (t: number) => number;
  done?: () => void;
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
};

/** How far a press may wander and still be a press, not a drag: a finger's more than a mouse's. */
const slopOf = (event: PointerEvent) => (event.pointerType === "touch" ? 10 : 3);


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
  private cleanups: (() => void)[] = [];

  constructor(private options: GlMapOptions) {
    this.container = options.container;
    this.minZoom = options.minZoom;
    this.maxZoom = options.maxZoom;
    this.zoomSnap = options.zoomSnap;
    const { width, height } = this.container.getBoundingClientRect();
    const at = worldOf(options.center[0], options.center[1]);
    this.camera = {
      x: at.x,
      y: at.y,
      zoom: options.zoom,
      width: Math.max(1, width),
      height: Math.max(1, height),
    };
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
    this.canvasContainer.append(this.canvas);
    this.container.append(this.canvasContainer);
    this.surface = this.makeSurface();
    this.engine.setTone(options.tone);
    this.engine.setReducedMotion(matchMedia("(prefers-reduced-motion: reduce)").matches);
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
    if (this.engine.failed) queueMicrotask(() => this.engine.onError("failed before the map was made"));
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
   * as tall as the view.
   */
  private constrained(next: { x: number; y: number; zoom: number }, height = this.camera.height) {
    const zoom = this.clampZoom(Math.max(next.zoom, Math.log2(height / 256)));
    const half = height / 2 / 2 ** zoom;
    const y = 256 <= 2 * half ? 128 : Math.max(half, Math.min(256 - half, next.y));
    return { x: next.x, y, zoom };
  }

  private set(next: { x: number; y: number; zoom: number }) {
    const { x, y, zoom } = this.constrained(next);
    const camera = this.camera;
    if (x === camera.x && y === camera.y && zoom === camera.zoom) return;
    const zoomed = zoom !== camera.zoom;
    this.camera = { ...camera, x, y, zoom };
    if (!this.moving) {
      this.moving = true;
      this.emit("movestart");
      this.engine.setMoving(true);
    }
    // Sent on the frame (`render`), once however many moves came before it.
    this.cameraUnsent = true;
    this.placeMarkers();
    this.emit("move");
    if (zoomed) this.emit("zoom");
    this.request();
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
    this.engine.setCamera(this.camera);
  }

  private settle() {
    if (!this.moving || this.dragging || this.animation || this.pinch || this.tapDrag || this.wheelSettle) return;
    this.moving = false;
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
    if (duration <= 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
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
      start: performance.now(),
      duration,
      easing,
    };
    if (!this.moving) {
      this.moving = true;
      this.emit("movestart");
      this.engine.setMoving(true);
    }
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
    if (duration <= 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return this.jumpTo({ center, zoom: to.zoom });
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
      start: performance.now(),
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
    if (!this.moving) {
      this.moving = true;
      this.emit("movestart");
      this.engine.setMoving(true);
    }
    this.request();
  }

  zoomIn(duration = 250) {
    this.easeTo({ zoom: this.snapped(this.camera.zoom + 1), duration });
  }
  zoomOut(duration = 250) {
    this.easeTo({ zoom: this.snapped(this.camera.zoom - 1), duration });
  }
  private snapped(zoom: number) {
    return this.zoomSnap ? Math.round(zoom / this.zoomSnap) * this.zoomSnap : zoom;
  }

  /** Stops what's moving the map: an animation or a throw. */
  stop() {
    this.animation = null;
    // A wheel's turn not yet settled on a step gives way too.
    window.clearTimeout(this.wheelSettle);
    this.wheelSettle = 0;
    this.wheelTarget = null;
  }

  /** A press stopped it as the wheel left it, between two zoom steps. */
  private betweenSteps = false;

  /** Comes to rest where it stands, on a zoom step if the wheel left it between two. */
  private rest(around: { x: number; y: number }) {
    const snapped = this.snapped(this.camera.zoom);
    if (this.betweenSteps && !this.animation && Math.abs(snapped - this.camera.zoom) > 1e-6)
      this.easeTo({ zoom: snapped, around, duration: 150 });
    else this.settle();
    this.betweenSteps = false;
  }

  private step(now: number) {
    const animation = this.animation;
    if (!animation) return;
    const t = Math.min(1, (now - animation.start) / animation.duration);
    const e = animation.easing(t);
    const zoom = animation.from.zoom + (animation.to.zoom - animation.from.zoom) * e;
    let x: number;
    let y: number;
    if (animation.path) {
      const at = animation.path(e);
      this.set(t >= 1 ? animation.to : at);
      if (t >= 1) {
        this.animation = null;
        animation.done?.();
        this.settle();
      }
      return;
    }
    if (animation.around) {
      // The point under the cursor stays under it as the zoom changes.
      const scale = 2 ** zoom;
      x = animation.around.wx - (animation.around.sx - this.camera.width / 2) / scale;
      y = animation.around.wy - (animation.around.sy - this.camera.height / 2) / scale;
    } else {
      x = animation.from.x + (animation.to.x - animation.from.x) * e;
      y = animation.from.y + (animation.to.y - animation.from.y) * e;
    }
    this.set({ x, y, zoom });
    if (t >= 1) {
      this.animation = null;
      animation.done?.();
      this.settle();
    }
  }

  // -------------------------------------------------------------------------
  // Drawing.

  private request() {
    if (this.frame || this.removed) return;
    this.frame = requestAnimationFrame((now) => this.render(now));
  }

  private render(now: number) {
    this.frame = 0;
    if (this.removed) return;
    if (this.engine.ratioMoved) this.resize();
    this.applyHand();
    this.step(now);
    this.sendCamera();
    if (this.animation) this.request();
    // A worker draws on its own frames, as the camera reaches it.
    if (this.engine.local) this.engine.draw(this.camera);
  }

  /** A frame drawn, here or in the worker: the map is idle once all it needs is in and it's still. */
  /** The view the last frame drew, as the frame shows it (a worker's frame may lag the hand). */
  drawnCamera: Camera | null = null;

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
    const { width, height } = this.container.getBoundingClientRect();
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

  private markers = new Set<{ element: HTMLElement; x: number; y: number }>();

  private placeMarkers() {
    for (const marker of this.markers) this.placeMarker(marker);
  }

  private placeMarker(marker: { element: HTMLElement; x: number; y: number }) {
    const at = screenOf(this.camera, marker.x, marker.y);
    // On whole pixels, as MapLibre places its markers.
    const transform = `translate(-50%, -50%) translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
    if (marker.element.style.transform !== transform) marker.element.style.transform = transform;
  }

  marker(element: HTMLElement): SurfaceMarker {
    element.classList.add("map-marker");
    const marker = { element, x: 0, y: 0 };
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
          this.canvasContainer.append(element);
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
  /** Where the hand went down, when, and whether on the map itself (not a marker on it). */
  private dragStart: { x: number; y: number; time: number; onMap: boolean } | null = null;
  /** The drag's moves over the last moments, for its throw (MapLibre's inertia). */
  private trail: { dx: number; dy: number; t: number }[] = [];
  private wheelTarget: number | null = null;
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
      if (this.wheelSettle) this.betweenSteps = true;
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
      } else if (this.pointers.size === 2) {
        this.tapDrag = null;
        this.startPinch();
      }
    });
    listen(window, "pointermove", (event) => {
      const before = this.pointers.get(event.pointerId);
      if (!before) return;
      const at = this.local(event);
      this.pointers.set(event.pointerId, at);
      if (this.pinch || this.tapDrag) return this.handLater();
      if (!this.dragStart) return;
      if (!this.dragging) {
        if (Math.hypot(at.x - this.dragStart.x, at.y - this.dragStart.y) < slopOf(event)) return;
        this.dragging = true;
        this.dragAt = before;
        this.emit("gesturestart");
        this.emit("usermove");
        this.emit("dragstart");
      }
      this.trail.push({ dx: at.x - before.x, dy: at.y - before.y, t: performance.now() });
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
        if (this.pointers.size < 2) this.endPinch();
        return;
      }
      const tapDrag = this.tapDrag;
      this.tapDrag = null;
      if (tapDrag?.moved) {
        this.dragStart = null;
        this.lastTap = 0;
        // It settles on a step, as a pinch does.
        const snapped = this.snapped(this.camera.zoom);
        if (Math.abs(snapped - this.camera.zoom) > 1e-6) this.easeTo({ zoom: snapped, duration: 150 });
        else this.settle();
        return;
      }
      if (this.dragging) {
        this.dragging = false;
        this.dragAt = null;
        this.emit("dragend");
        // Let go over the marker it began on, which came along under the
        // pointer: the browser counts that a click on it, which it wasn't.
        if (this.dragStart && !this.dragStart.onMap) swallowClick();
        this.dragStart = null;
        if (!this.throwOn()) this.rest(at);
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
        const pixels = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
        const delta = event.ctrlKey ? -pixels / 100 : -pixels / 200;
        const from = this.wheelTarget ?? this.camera.zoom;
        const target = this.clampZoom(from + delta);
        this.easeTo({
          zoom: target,
          around: at,
          duration: 120,
          easing: (t) => t,
        });
        // After the ease, which stops what the last turn began.
        this.wheelTarget = target;
        this.wheelSettle = window.setTimeout(() => {
          this.wheelSettle = 0;
          const snapped = this.snapped(this.wheelTarget ?? this.camera.zoom);
          this.wheelTarget = null;
          if (Math.abs(snapped - this.camera.zoom) > 1e-6) this.easeTo({ zoom: snapped, around: at, duration: 150 });
          else this.settle();
        }, 200);
      },
      { passive: false },
    );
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

  panBy(dx: number, dy: number, duration = 250) {
    const scale = 2 ** this.camera.zoom;
    const [lat, lng] = pointOf(this.camera.x + dx / scale, this.camera.y + dy / scale);
    this.easeTo({ center: [lat, lng], duration });
  }

  /**
   * A drag let go of moves on as MapLibre's inertia moves it: by its last
   * 160 milliseconds' moves, damped (linearity 0.3) and capped at 1400
   * pixels a second, slowing at 2500 a second squared. Not where motion is
   * reduced. Says whether it threw.
   */
  private throwOn() {
    const now = performance.now();
    const trail = this.trail.filter((move) => now - move.t <= 160);
    this.trail = [];
    if (trail.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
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
      duration: duration * 1000,
      easing: inertiaEase,
    });
    return true;
  }

  private startPinch() {
    const [a, b] = [...this.pointers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.dragging = false;
    this.dragAt = null;
    this.dragStart = null;
    this.pinch = {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      zoom: this.camera.zoom,
      world: worldAt(this.camera, mid.x, mid.y),
    };
    this.emit("gesturestart");
    this.emit("usermove");
  }

  private movePinch() {
    const pinch = this.pinch;
    if (!pinch || this.pointers.size < 2) return;
    const [a, b] = [...this.pointers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const zoom = this.clampZoom(pinch.zoom + Math.log2(Math.hypot(a.x - b.x, a.y - b.y) / pinch.distance));
    const scale = 2 ** zoom;
    // The world point first between the fingers stays between them.
    this.set({
      x: pinch.world.x - (mid.x - this.camera.width / 2) / scale,
      y: pinch.world.y - (mid.y - this.camera.height / 2) / scale,
      zoom,
    });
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

  private endPinch() {
    this.pinch = null;
    const [rest] = [...this.pointers.values()];
    const around = rest ?? {
      x: this.camera.width / 2,
      y: this.camera.height / 2,
    };
    const snapped = this.snapped(this.camera.zoom);
    if (Math.abs(snapped - this.camera.zoom) > 1e-6) this.easeTo({ zoom: snapped, around, duration: 150 });
    else this.settle();
  }
}
