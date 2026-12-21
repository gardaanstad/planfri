/**
 * The renderer in a worker, drawing on the page's canvas handed over as an
 * OffscreenCanvas: the tiles fetched, unzipped, decoded and drawn here, off
 * the page's thread. The page sends the camera and what's on the map; this
 * draws on its own frames whenever something changed, and says what each
 * frame drew (gl-map.ts).
 */
import type { Manifest, Tone } from "../../lib/baked-tiles";
import type { Camera } from "./camera";
import type { TransitEdge, TransitKind, TransitLook } from "./transit";
import type { ImagePlacement, MapImage } from "./images";
import { type Geometry, GlRenderer, type Mark, type PlateImage, type ProjectDot, type ProjectStroke } from "./renderer";

export type ToWorker =
  | { type: "init"; canvas: OffscreenCanvas; base: string | null; tone: Tone; camera: Camera; dpr: number; manifest: Manifest | null; atlas: ImageBitmap | null }
  | { type: "camera"; camera: Camera }
  | { type: "size"; camera: Camera; dpr: number }
  | { type: "tone"; tone: Tone }
  | { type: "geometries"; geometries: Geometry[] }
  | { type: "draws"; strokes: ProjectStroke[]; dots: ProjectDot[] }
  | { type: "hidden"; names: string[]; marks: Mark[] }
  | { type: "motion"; reduced: boolean }
  | { type: "moving"; moving: boolean }
  | { type: "raster"; template: string | null }
  | { type: "transit"; edges: TransitEdge[] | null; kind: TransitKind }
  | { type: "transitLook"; look: TransitLook }
  | { type: "images"; images: MapImage[] }
  | { type: "placeImages"; placement: ImagePlacement }
  | { type: "plates"; images: PlateImage[] }
  | { type: "redraw" };

export type FromWorker =
  | { type: "ready" }
  | { type: "drawn"; complete: boolean; tiles: number; covered: number; dots: number; camera: Camera }
  /** Road plates' images to draw: the page has the fonts. */
  | { type: "plates"; ids: string[] }
  /** The page's images were let go: it sends them again. */
  | { type: "imagesLost" }
  | { type: "error"; message: string };

/** A worker's own scope, as far as this uses it (the project's types are the page's). */
type WorkerScope = {
  postMessage: (message: FromWorker) => void;
  requestAnimationFrame: (callback: () => void) => number;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};
const scope = self as unknown as WorkerScope;
let renderer: GlRenderer | null = null;
let camera: Camera | null = null;
const post = (message: FromWorker) => scope.postMessage(message);

/**
 * When frames are drawn. A move of the camera is drawn as it comes, as the
 * page sends it once in each of its frames (gl-map.ts), so the map shows
 * the view the page moved its markers for, in the same frame: drawn on the
 * worker's next frame instead, it lagged them a frame, and two moves fell
 * in one frame and none in the next as the page's frames and the worker's
 * drifted apart. Anything else is drawn on the next frame, as is a second
 * move within one.
 */
let frame = 0;
/** Something to draw. */
let dirty = false;
/** Drawn since the last frame began. */
let drewThisFrame = false;
/** The page is moving the map, and when its last move came. */
let moving = false;
let movedAt = -Infinity;
/** A move came that this frame couldn't draw: drawn as the next begins. */
let moveWaiting = false;

const tick = () => {
  frame = 0;
  drewThisFrame = false;
  if (!dirty) return;
  // While the page sends a move every frame, what else changed (labels
  // fading, a tile in) is drawn with the move about to come; drawn now,
  // the move would wait for the next frame. Not if none has come for
  // longer than a frame and a half.
  if (!moveWaiting && moving && performance.now() - movedAt < 24) return schedule();
  draw();
};
const schedule = () => {
  if (!frame) frame = scope.requestAnimationFrame(tick);
};
const draw = () => {
  if (!renderer?.ready || !camera) return;
  dirty = false;
  drewThisFrame = true;
  moveWaiting = false;
  const drawn = renderer.draw();
  post({ type: "drawn", ...drawn, camera });
  // Labels fading: another frame.
  if (drawn.animating) dirty = true;
  // The next frame's start, to draw what came meanwhile, or the next move at once.
  schedule();
};
/** Drawn on the next frame. */
const request = () => {
  dirty = true;
  if (renderer?.ready) schedule();
};
/** The camera moved: drawn now, unless this frame has been. */
const moved = () => {
  dirty = true;
  movedAt = performance.now();
  if (!renderer?.ready) return;
  if (!drewThisFrame) return draw();
  moveWaiting = true;
  schedule();
};

scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  switch (message.type) {
    case "init": {
      try {
        renderer = new GlRenderer(message.canvas, message.base);
      } catch (error) {
        post({ type: "error", message: String(error) });
        return;
      }
      camera = message.camera;
      renderer.setTone(message.tone);
      renderer.setSize(message.camera.width, message.camera.height, message.dpr);
      renderer.setCamera(message.camera);
      renderer.onChange = request;
      renderer.onPlates = (ids) => post({ type: "plates", ids });
      renderer.onImagesLost = () => post({ type: "imagesLost" });
      renderer.onLost = () => {
        // Nothing more to draw with.
        renderer = null;
        post({ type: "error", message: "WebGL context lost" });
      };
      void renderer.init(message.manifest && message.atlas ? { manifest: message.manifest, atlas: message.atlas } : null).then(
        () => {
          post({ type: "ready" });
          request();
        },
        (error) => post({ type: "error", message: String(error) }),
      );
      return;
    }
    case "camera":
      camera = message.camera;
      renderer?.setCamera(message.camera);
      return moved();
    case "size":
      camera = message.camera;
      renderer?.setSize(message.camera.width, message.camera.height, message.dpr);
      renderer?.setCamera(message.camera);
      return moved();
    case "tone":
      renderer?.setTone(message.tone);
      break;
    case "geometries":
      renderer?.setGeometries(message.geometries);
      break;
    case "draws":
      renderer?.setProjectDraws(message.strokes, message.dots);
      break;
    case "hidden":
      renderer?.setHidden(new Set(message.names), message.marks);
      break;
    case "motion":
      renderer?.setReducedMotion(message.reduced);
      break;
    case "moving":
      moving = message.moving;
      renderer?.setMoving(message.moving);
      break;
    case "raster":
      renderer?.setRaster(message.template);
      break;
    case "transit":
      renderer?.setTransit(message.edges, message.kind);
      break;
    case "transitLook":
      renderer?.setTransitLook(message.look);
      break;
    case "images":
      renderer?.addImages(message.images);
      break;
    case "placeImages":
      renderer?.placeImages(message.placement);
      break;
    case "plates":
      renderer?.addPlates(message.images);
      break;
    case "redraw":
      break;
  }
  request();
};
