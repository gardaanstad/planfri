/**
 * What the page tells the renderer (`GlRenderer.tell`), alike whether it
 * draws in a worker, which each is sent to (worker.ts), or on the page's
 * own thread (engine.ts).
 */
import type { Tone } from "../../lib/baked-tiles";
import type { StreetMesh } from "../../lib/street-draw";
import type { PageImage } from "./atlas";
import type { Camera } from "./camera";
import type { Changes } from "./changes";
import type { Mark } from "./label-layer";
import type { Geometry, ProjectDot, ProjectStroke } from "./shapes";
import type { StreetGroup, StreetLook } from "./streets";
import type { TransitShow } from "./transit/layer";
import type { VehiclesShow } from "./transit/vehicles";

export type Command =
  /** `heading`: the view the map is on its way to, if it knows: a flight's end, or where the wheel or a throw leaves it. */
  | { type: "camera"; camera: Camera; heading: Camera | null }
  | { type: "size"; camera: Camera; dpr: number }
  | { type: "tone"; tone: Tone }
  /** The projects' shapes and those drawn as they are (an open bus's route, the candidates), each kept on the GPU by its key: one no longer named goes, and those new are given. */
  | { type: "geometries"; keys: string[]; geometries: Geometry[] }
  /** What's drawn of them, lowest first: their strokes and fills, then dots, each as it changed, or null where it's as it was; and whether those that do step back for an open project. */
  | { type: "draws"; strokes: Changes<ProjectStroke> | null; dots: Changes<ProjectDot> | null; stepBack: boolean }
  /** City labels the map's groups name, and boxes its groups and dots take: labels under them hide. */
  | { type: "hidden"; names: Set<string>; marks: Mark[] }
  | { type: "motion"; reduced: boolean }
  /** The hand, a flight or a throw is moving the map, or it's still again: plates are placed once it is. */
  | { type: "moving"; moving: boolean }
  /** OpenStreetMap's own raster map at this address (`{z}/{x}/{y}`), or null for the vector map. */
  | { type: "raster"; template: string | null }
  /** How the transit layer stands, which it reads and draws for itself (transit/layer.ts): all of it as it's turned on, then what changed; null while it's off. */
  | { type: "transit"; show: TransitShow | Partial<TransitShow> | null }
  /** The transit layer's live vehicles, where each is and goes (transit/vehicles.ts); null while they're hidden. */
  | { type: "vehicles"; show: VehiclesShow | null }
  /** A group of streets drawn to scale (streets.ts): its meshes kept, by key, and those new or changed. */
  | { type: "streets"; group: StreetGroup; keys: string[]; meshes: StreetMesh[] }
  /** How the base map shows under them. */
  | { type: "streetLook"; look: StreetLook }
  /** Whoever makes the streets, at the port's other end, asks for the base map's tiles there (shared-tile.ts). */
  | { type: "serveTiles"; port: MessagePort }
  /** Road plates' images, drawn by the page as the renderer asked for them. */
  | { type: "plates"; images: PageImage[] }
  /** Nothing new, but drawn again. */
  | { type: "redraw" };
