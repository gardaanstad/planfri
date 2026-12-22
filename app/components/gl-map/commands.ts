/**
 * What the page tells the renderer (engine.ts), alike whether it draws in a
 * worker, which each is sent to (worker.ts), or on the page's own thread.
 */
import type { Tone } from "../../lib/baked-tiles";
import type { Camera } from "./camera";
import type { ImagePlacement, MapImage } from "./images";
import type { Mark } from "./label-layer";
import type { PlateImage } from "./plates";
import type { GlRenderer } from "./renderer";
import type { Geometry, ProjectDot, ProjectStroke } from "./shapes";
import type { TransitEdge, TransitKind, TransitLook } from "./transit";

export type Command =
  /** `heading`: the view the map is on its way to, if it knows. */
  | { type: "camera"; camera: Camera; heading: Camera | null }
  | { type: "size"; camera: Camera; dpr: number }
  | { type: "tone"; tone: Tone }
  | { type: "geometries"; geometries: Geometry[] }
  | { type: "draws"; strokes: ProjectStroke[]; dots: ProjectDot[] }
  | { type: "hidden"; names: Set<string>; marks: Mark[] }
  | { type: "motion"; reduced: boolean }
  | { type: "moving"; moving: boolean }
  | { type: "raster"; template: string | null }
  | { type: "transit"; edges: TransitEdge[] | null; kind: TransitKind }
  | { type: "transitLook"; look: TransitLook }
  | { type: "images"; images: MapImage[] }
  | { type: "placeImages"; placement: ImagePlacement }
  | { type: "plates"; images: PlateImage[] }
  /** Nothing new, but drawn again. */
  | { type: "redraw" };

export function carryOut(renderer: GlRenderer, command: Command) {
  switch (command.type) {
    case "camera":
      return renderer.setCamera(command.camera, command.heading);
    case "size":
      renderer.setSize(command.camera.width, command.camera.height, command.dpr);
      return renderer.setCamera(command.camera);
    case "tone":
      return renderer.setTone(command.tone);
    case "geometries":
      return renderer.setGeometries(command.geometries);
    case "draws":
      return renderer.setProjectDraws(command.strokes, command.dots);
    case "hidden":
      return renderer.setHidden(command.names, command.marks);
    case "motion":
      return renderer.setReducedMotion(command.reduced);
    case "moving":
      return renderer.setMoving(command.moving);
    case "raster":
      return renderer.setRaster(command.template);
    case "transit":
      return renderer.setTransit(command.edges, command.kind);
    case "transitLook":
      return renderer.setTransitLook(command.look);
    case "images":
      return renderer.addImages(command.images);
    case "placeImages":
      return renderer.placeImages(command.placement);
    case "plates":
      return renderer.addPlates(command.images);
  }
}
