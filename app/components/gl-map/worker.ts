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
  | { type: "drawn"; complete: boolean; tiles: number; dots: number; camera: Camera }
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
let frame = 0;
let camera: Camera | null = null;
const post = (message: FromWorker) => scope.postMessage(message);

const request = () => {
  if (frame || !renderer?.ready) return;
  frame = scope.requestAnimationFrame(() => {
    frame = 0;
    if (!renderer || !camera) return;
    const drawn = renderer.draw();
    post({ type: "drawn", ...drawn, camera });
    // Labels fading: another frame.
    if (drawn.animating) request();
  });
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
      break;
    case "size":
      camera = message.camera;
      renderer?.setSize(message.camera.width, message.camera.height, message.dpr);
      renderer?.setCamera(message.camera);
      break;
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
