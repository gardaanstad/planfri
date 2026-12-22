/**
 * The map's drawing, started apart from its camera and hand: a canvas and
 * the renderer on it, on this thread or in a worker (the canvas handed over
 * as an OffscreenCanvas). It can start before the page has hydrated
 * (`warm`), its tiles fetched and decoded while React works, and be taken
 * up by the map once it's made (gl-map.ts).
 */
import type { Tone } from "../../lib/baked-tiles";
import { pageFontIn } from "../map-image";
import { roadSignImage } from "../road-style";
import { askFiles, takeWorker } from "./ahead";
import type { Camera } from "./camera";
import type { Command } from "./commands";
import type { ImagePlacement, MapImage } from "./images";
import type { Mark } from "./label-layer";
import type { PlateImage } from "./plates";
import type { Geometry, ProjectDot, ProjectStroke } from "./shapes";
import type { Heard, Started } from "./start";
import type { TransitEdge, TransitKind, TransitLook } from "./transit";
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
  private worker: Worker | null = null;
  /** The renderer, where it draws on this thread: its code comes only then. */
  private here: Started | null = null;
  /** How the renderer is told things; until its code is in, they're held. */
  private tell: (command: Command, transfer: Transferable[]) => void;
  loaded = false;
  removed = false;
  onLoad: () => void = () => {};
  /** The base map couldn't be read (not served here, say), or drawing failed. */
  onError: (error: unknown) => void = (error) => console.error("The map's renderer", error);
  /** Why it failed, if it has, for a map taking up a warmed engine after. */
  failure: unknown = null;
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
    this.tell = options.worker && "transferControlToOffscreen" in this.canvas ? this.drawInWorker(options) : this.drawHere(options);
  }

  private drawInWorker({ base, tone, camera }: EngineOptions) {
    // Its files, asked for before its code is in: the worker finds them in
    // the browser's cache, or on their way. It reads them for itself, as
    // this thread, hydrating the page, would hold them up.
    if (base) void askFiles(base);
    const worker = takeWorker();
    this.worker = worker;
    const post = (message: ToWorker, transfer: Transferable[] = []) => worker.postMessage(message, transfer);
    worker.onmessage = (event: MessageEvent<FromWorker>) => {
      const message = event.data;
      if (message.type === "ready") this.heard.onReady(message.streets);
      else if (message.type === "drawn") this.onDrawn(message, message.camera);
      else if (message.type === "imagesLost") this.heard.onImagesLost();
      else if (message.type === "plates") this.heard.onPlates(message.ids);
      else this.heard.onError(message.message);
    };
    // Its code failing to load (a deploy since the page was), or to run.
    worker.onerror = (event) => this.fail(event.message || "the map's worker failed");
    worker.onmessageerror = () => this.fail("a message the map's worker couldn't read");
    const canvas = this.canvas.transferControlToOffscreen();
    post({ type: "init", canvas, base: base && new URL(base, location.href).href, tone, camera, dpr: this.dpr }, [canvas]);
    return post;
  }

  private drawHere({ base, tone, camera }: EngineOptions) {
    const { canvas, dpr } = this;
    let held: Command[] | null = [];
    import("./start").then(
      ({ Started }) => {
        if (this.removed) return;
        this.here = new Started({ canvas, base, tone, camera, dpr }, this.heard);
        for (const command of held ?? []) this.here.tell(command);
        held = null;
      },
      (error) => this.fail(error),
    );
    return (command: Command) => {
      if (held) held.push(command);
      else this.here?.tell(command);
    };
  }

  /** What the renderer says, wherever it draws. */
  private heard: Heard = {
    onReady: (streets) => {
      if (this.removed) return;
      this.loaded = true;
      this.streets = streets;
      this.onLoad();
    },
    onError: (error) => this.fail(error),
    onChange: () => this.onChange(),
    onPlates: (ids) =>
      void drawPlates(ids).then((images) => {
        if (!this.removed) this.tell({ type: "plates", images }, images.map((image) => image.bitmap));
      }),
    onImagesLost: () => this.onImagesLost(),
  };

  private fail(error: unknown) {
    if (this.removed) return;
    this.failure = error;
    this.onError(error);
  }

  /** Whether frames are drawn here (else the worker draws them on its own). */
  get local() {
    return !this.worker;
  }

  draw(camera: Camera) {
    const drawn = this.here?.draw();
    if (!drawn) return;
    this.onDrawn(drawn, camera);
    // Labels fading: another frame.
    if (drawn.animating) this.onChange();
  }

  /** The map is moving, or still again: plates are placed once it's still. */
  setMoving(moving: boolean) {
    this.tell({ type: "moving", moving }, []);
  }

  setReducedMotion(reduced: boolean) {
    this.tell({ type: "motion", reduced }, []);
  }

  /** `heading`: the view the map is on its way to, if it knows. */
  setCamera(camera: Camera, heading: Camera | null) {
    this.tell({ type: "camera", camera, heading }, []);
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
    this.tell({ type: "size", camera, dpr: this.dpr }, []);
  }

  /** OpenStreetMap's own raster map at this address (`{z}/{x}/{y}`), or null for the vector map. */
  setRaster(template: string | null) {
    this.tell({ type: "raster", template }, []);
  }

  /** The page's images were let go (their atlas filled): it sends them again. */
  onImagesLost: () => void = () => {};

  /** Images the page drew, handed over. */
  addImages(images: MapImage[]) {
    this.tell({ type: "images", images }, images.map((image) => image.bitmap));
  }

  placeImages(placement: ImagePlacement) {
    this.tell({ type: "placeImages", placement }, []);
  }

  /** The transit network's corridors (or the speed view's), or null for none. */
  setTransit(edges: TransitEdge[] | null, kind: TransitKind = "network") {
    this.tell({ type: "transit", edges, kind }, []);
  }

  setTransitLook(look: TransitLook) {
    this.tell({ type: "transitLook", look }, []);
  }

  setTone(tone: Tone) {
    this.tell({ type: "tone", tone }, []);
  }

  setGeometries(geometries: Geometry[]) {
    this.tell({ type: "geometries", geometries }, []);
  }

  setProjectDraws(strokes: ProjectStroke[], dots: ProjectDot[]) {
    this.tell({ type: "draws", strokes, dots }, []);
  }

  setHidden(names: Set<string>, marks: Mark[]) {
    this.tell({ type: "hidden", names, marks }, []);
  }

  redraw() {
    this.tell({ type: "redraw" }, []);
  }

  remove() {
    this.removed = true;
    this.here?.destroy();
    this.worker?.terminate();
    this.canvas.remove();
  }
}

/**
 * Road plates' images, drawn here on the page, which has the fonts
 * (road-style.ts) once they're in, a few at a time while the page is idle:
 * a view's dozens at once were a long task. Each comes once all those asked
 * for at once are drawn.
 */
async function drawPlates(ids: string[]): Promise<PlateImage[]> {
  await pageFontIn();
  return new Promise((resolve) => {
    const queue = [...ids];
    const drawn: { id: string; data: ImageData; ratio: number }[] = [];
    const slice = (deadline?: IdleDeadline) => {
      const until = performance.now() + 8;
      // One at least: called for having waited long enough, not for the page
      // being idle, there's no time left at all, and none was ever drawn.
      do {
        const id = queue.shift()!;
        const image = roadSignImage(id);
        if (image) drawn.push({ id, data: image.data, ratio: image.ratio });
      } while (queue.length && (deadline && !deadline.didTimeout ? deadline.timeRemaining() > 1 : performance.now() < until));
      if (queue.length) return later(slice);
      void Promise.all(
        drawn.map(async ({ id, data, ratio }) => ({ id, ratio, bitmap: await createImageBitmap(data, { premultiplyAlpha: "premultiply" }) })),
      ).then(resolve);
    };
    later(slice);
  });
}

/** A task when the page is idle, or soon: the map stands without its plates until then. */
function later(task: (deadline?: IdleDeadline) => void) {
  if (typeof requestIdleCallback === "function") requestIdleCallback(task, { timeout: 200 });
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
