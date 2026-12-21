/**
 * The map's drawing, started apart from its camera and hand: a canvas and
 * the renderer on it, on this thread or in a worker (the canvas handed over
 * as an OffscreenCanvas). It can start before the page has hydrated
 * (`warm`), its tiles fetched and decoded while React works, and be taken
 * up by the map once it's made (gl-map.ts).
 */
import type { Tone } from "../../lib/baked-tiles";
import type { Camera } from "./camera";
import { roadSignImage } from "../road-style";
import type { TransitEdge, TransitKind, TransitLook } from "./transit";
import type { ImagePlacement, MapImage } from "./images";
import { type Geometry, GlRenderer, type Mark, type PlateImage, type ProjectDot, type ProjectStroke, readBase } from "./renderer";
import type { FromWorker, ToWorker } from "./worker";

/**
 * What each frame drew: `covered`, the share of the view the base map's
 * tiles covered, as themselves or stood in for by those above or under them
 * (1 with none to draw); less is ground showing bare.
 */
export type DrawnInfo = { complete: boolean; tiles: number; covered: number; dots: number; animating?: boolean };

export type EngineOptions = {
  /** Where the baked base map is served; null draws none (the specs' builds). */
  base: string | null;
  tone: Tone;
  camera: Camera;
  worker: boolean;
  maxPixelRatio?: number;
};

export class Engine {
  readonly canvas: HTMLCanvasElement;
  /** Device pixels to a CSS pixel, as drawn (`fitRatio`). */
  dpr = 1;
  private maxPixelRatio: number;
  renderer: GlRenderer | null = null;
  private worker: Worker | null = null;
  /** Messages for the worker held until it has its canvas. */
  private waiting: [ToWorker, Transferable[]][] | null = [];
  loaded = false;
  removed = false;
  onLoad: () => void = () => {};
  /** The base map couldn't be read (not served here, say), or drawing failed. */
  onError: (error: unknown) => void = (error) => console.error("The map's renderer", error);
  /** Whether it failed, for a map taking up a warmed engine after. */
  failed = false;
  /** Whether it draws the street map past the baked overview, once loaded. */
  streets = false;
  onDrawn: (info: DrawnInfo, camera: Camera) => void = () => {};
  /** On this thread: something new can be drawn (a tile in). */
  onChange: () => void = () => {};

  constructor(options: EngineOptions) {
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("data-map-canvas", "");
    // Its focus ring is the stylesheet's (project-map.css), for the keyboard only.
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none";
    this.canvas.tabIndex = 0;
    this.maxPixelRatio = options.maxPixelRatio ?? 2;
    this.fitRatio();
    const { camera } = options;
    if (options.worker && "transferControlToOffscreen" in this.canvas) {
      const offscreen = this.canvas.transferControlToOffscreen();
      const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<FromWorker>) => {
        const message = event.data;
        if (message.type === "ready") {
          this.loaded = true;
          this.onLoad();
        } else if (message.type === "drawn") this.onDrawn(message, message.camera);
        else if (message.type === "imagesLost") this.onImagesLost();
        else if (message.type === "plates")
          void drawPlates(message.ids).then((images) =>
            worker.postMessage({ type: "plates", images } satisfies ToWorker, images.map((image) => image.bitmap)),
          );
        else this.fail(message.message);
      };
      // Its code failing to load (a deploy since the page was), or to run.
      worker.onerror = (event) => this.fail(event.message || "the map's worker failed");
      worker.onmessageerror = () => this.fail("a message the map's worker couldn't read");
      // The manifest and atlas read here, where the page asked for them
      // early (server/production.ts), and handed over: a worker's own
      // requests wouldn't find what the page preloaded.
      const base = options.base;
      void (base ? readBase(base) : Promise.resolve(null)).then((read) => {
        if (this.removed) return;
        const [manifest, atlas] = read ?? [null, null];
        this.streets = Boolean(manifest?.streets);
        worker.postMessage(
          { type: "init", canvas: offscreen, base, tone: options.tone, camera, dpr: this.dpr, manifest, atlas } satisfies ToWorker,
          atlas ? [offscreen, atlas] : [offscreen],
        );
        const waiting = this.waiting ?? [];
        this.waiting = null;
        for (const [message, transfer] of waiting) worker.postMessage(message, transfer);
      }, (error) => this.fail(error));
    } else {
      let renderer: GlRenderer;
      try {
        renderer = new GlRenderer(this.canvas, options.base);
      } catch (error) {
        // No WebGL2: said once whoever made it listens.
        queueMicrotask(() => this.fail(error));
        return;
      }
      this.renderer = renderer;
      renderer.setTone(options.tone);
      renderer.setSize(camera.width, camera.height, this.dpr);
      renderer.setCamera(camera);
      renderer.onChange = () => this.onChange();
      renderer.onPlates = (ids) => void drawPlates(ids).then((images) => renderer.addPlates(images));
      renderer.onImagesLost = () => this.onImagesLost();
      renderer.onLost = () => this.fail("WebGL context lost");
      void renderer.init().then(
        () => {
          if (this.removed) return;
          this.loaded = true;
          this.streets = renderer.streetsDrawn;
          // The view's tiles asked for at once, before any frame is drawn.
          renderer.prefetch();
          this.onLoad();
        },
        (error) => this.fail(error),
      );
    }
  }

  private fail(error: unknown) {
    if (this.removed) return;
    this.failed = true;
    this.onError(error);
  }

  private post(message: ToWorker, transfer: Transferable[] = []) {
    if (!this.worker) return;
    if (this.waiting) this.waiting.push([message, transfer]);
    else this.worker.postMessage(message, transfer);
  }

  /** Whether frames are drawn here (else the worker draws them on its own). */
  get local() {
    return Boolean(this.renderer);
  }

  draw(camera: Camera) {
    if (!this.renderer?.ready) return;
    const drawn = this.renderer.draw();
    this.onDrawn(drawn, camera);
    // Labels fading: another frame.
    if (drawn.animating) this.onChange();
  }

  /** The map is moving, or still again: plates are placed once it's still. */
  setMoving(moving: boolean) {
    this.renderer?.setMoving(moving);
    this.post({ type: "moving", moving });
  }

  setReducedMotion(reduced: boolean) {
    this.renderer?.setReducedMotion(reduced);
    this.post({ type: "motion", reduced });
  }

  setCamera(camera: Camera) {
    this.renderer?.setCamera(camera);
    this.post({ type: "camera", camera });
  }

  /** Whether the screen's pixel ratio is another than it's drawn at (the page zoomed, or on another screen). */
  get ratioMoved() {
    return this.screenRatio() !== this.dpr;
  }
  private screenRatio() {
    return Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);
  }
  /** Takes the screen's pixel ratio as it is now. */
  fitRatio() {
    this.dpr = this.screenRatio();
  }

  setSize(camera: Camera) {
    this.renderer?.setSize(camera.width, camera.height, this.dpr);
    this.renderer?.setCamera(camera);
    this.post({ type: "size", camera, dpr: this.dpr });
  }

  /** OpenStreetMap's own raster map at this address (`{z}/{x}/{y}`), or null for the vector map. */
  setRaster(template: string | null) {
    this.renderer?.setRaster(template);
    this.post({ type: "raster", template });
  }

  /** The page's images were let go (their atlas filled): it sends them again. */
  onImagesLost: () => void = () => {};

  /** Images the page drew, handed over. */
  addImages(images: MapImage[]) {
    if (this.renderer) this.renderer.addImages(images);
    else this.post({ type: "images", images }, images.map((image) => image.bitmap));
  }

  placeImages(placement: ImagePlacement) {
    this.renderer?.placeImages(placement);
    this.post({ type: "placeImages", placement });
  }

  /** The transit network's corridors (or the speed view's), or null for none. */
  setTransit(edges: TransitEdge[] | null, kind: TransitKind = "network") {
    this.renderer?.setTransit(edges, kind);
    this.post({ type: "transit", edges, kind });
  }

  setTransitLook(look: TransitLook) {
    this.renderer?.setTransitLook(look);
    this.post({ type: "transitLook", look });
  }

  setTone(tone: Tone) {
    this.renderer?.setTone(tone);
    this.post({ type: "tone", tone });
  }

  setGeometries(geometries: Geometry[]) {
    this.renderer?.setGeometries(geometries);
    this.post({ type: "geometries", geometries });
  }

  setProjectDraws(strokes: ProjectStroke[], dots: ProjectDot[]) {
    this.renderer?.setProjectDraws(strokes, dots);
    this.post({ type: "draws", strokes, dots });
  }

  setHidden(names: Set<string>, marks: Mark[]) {
    this.renderer?.setHidden(names, marks);
    this.post({ type: "hidden", names: [...names], marks });
  }

  redraw() {
    this.post({ type: "redraw" });
  }

  remove() {
    this.removed = true;
    this.renderer?.destroy();
    this.worker?.terminate();
    this.canvas.remove();
  }
}

/**
 * Road plates' images, drawn here on the page, which has the fonts
 * (road-style.ts), a few at a time while the page is idle: a view's dozens
 * at once were a long task. Each comes once all those asked for at once
 * are drawn.
 */
function drawPlates(ids: string[]): Promise<PlateImage[]> {
  return new Promise((resolve) => {
    const queue = [...ids];
    const drawn: { id: string; data: ImageData; ratio: number }[] = [];
    const slice = (deadline?: IdleDeadline) => {
      const until = performance.now() + 8;
      while (queue.length && (deadline ? deadline.timeRemaining() > 1 : performance.now() < until)) {
        const id = queue.shift()!;
        const image = roadSignImage(id);
        if (image) drawn.push({ id, data: image.data, ratio: image.ratio });
      }
      if (queue.length) return later(slice);
      void Promise.all(
        drawn.map(async ({ id, data, ratio }) => ({ id, ratio, bitmap: await createImageBitmap(data, { premultiplyAlpha: "premultiply" }) })),
      ).then(resolve);
    };
    later(slice);
  });
}

/** A task when the page is idle, or within a second. */
function later(task: (deadline?: IdleDeadline) => void) {
  if (typeof requestIdleCallback === "function") requestIdleCallback(task, { timeout: 1000 });
  else setTimeout(task, 50);
}

let warmed: Engine | null = null;

/**
 * Starts the map's drawing before there's a map: as the map's code loads,
 * while the page hydrates, on the view it will most likely open on. The
 * map takes it up (`takeWarmed`) if it opens soon enough.
 */
export function warm(options: EngineOptions) {
  warmed ??= new Engine(options);
  return warmed;
}

export function takeWarmed() {
  const engine = warmed;
  warmed = null;
  return engine;
}
