/**
 * What the page tells the renderer (`GlRenderer.tell`), alike whether it
 * draws in a worker, which each is sent to (worker.ts), or on the page's
 * own thread (engine.ts).
 */
import type { Tone } from "../../lib/baked-tiles";
import type { StreetMesh } from "../../lib/street-draw";
import type { PageImage } from "./atlas";
import type { Camera } from "./camera";
import type { ImagePlacement } from "./images";
import type { Mark } from "./label-layer";
import type { Geometry, ProjectDot, ProjectStroke } from "./shapes";
import type { StreetGroup, StreetLook } from "./streets";
import type { TransitEdge, TransitKind, TransitLook } from "./transit";

export type Command =
  /** `heading`: the view the map is on its way to, if it knows: a flight's end, or where the wheel or a throw leaves it. */
  | { type: "camera"; camera: Camera; heading: Camera | null }
  | { type: "size"; camera: Camera; dpr: number }
  | { type: "tone"; tone: Tone }
  /** The projects' shapes and those drawn as they are (an open bus's route, the candidates), each kept on the GPU by its key: one no longer given goes. */
  | { type: "geometries"; geometries: Geometry[] }
  /** What's drawn of them, lowest first: their strokes and fills, then dots. */
  | { type: "draws"; strokes: ProjectStroke[]; dots: ProjectDot[] }
  /** City labels the map's groups name, and boxes its groups and dots take: labels under them hide. */
  | { type: "hidden"; names: Set<string>; marks: Mark[] }
  | { type: "motion"; reduced: boolean }
  /** The hand, a flight or a throw is moving the map, or it's still again: plates are placed once it is. */
  | { type: "moving"; moving: boolean }
  /** OpenStreetMap's own raster map at this address (`{z}/{x}/{y}`), or null for the vector map. */
  | { type: "raster"; template: string | null }
  /** The transit network's corridors, the speed view's or the railways being built (`kind`), or null for none. */
  | { type: "transit"; edges: TransitEdge[] | null; kind: TransitKind }
  /** How the transit network shows: its tone, stepped back, lines brought out. */
  | { type: "transitLook"; look: TransitLook }
  /** A group of streets drawn to scale (streets.ts): its meshes kept, by key, and those new or changed. */
  | { type: "streets"; group: StreetGroup; keys: string[]; meshes: StreetMesh[] }
  /** How the base map shows under them. */
  | { type: "streetLook"; look: StreetLook }
  /** Images the page drew for it to place (the transit layer's stations, names and badges), handed over. */
  | { type: "images"; images: PageImage[] }
  /** Where they go: over the base map and its labels, under the projects. */
  | { type: "placeImages"; placement: ImagePlacement }
  /** Road plates' images, drawn by the page as the renderer asked for them. */
  | { type: "plates"; images: PageImage[] }
  /** Nothing new, but drawn again. */
  | { type: "redraw" };
