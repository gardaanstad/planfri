/**
 * A project's map drawing as it's drawn on its map (element-tools.ts), shared
 * by the field that holds it (map-drawing-input.tsx) and the map beside it,
 * or over it on a phone: what's picked, what a press on the map does, and
 * each change handed back. There only while the map's presses are the
 * drawing's.
 */
import { useSyncExternalStore } from "react";
import type { Point } from "../data";
import type { CrossSection } from "../street";
import type { DrawingView, GoneStreet, LineKind, MapDrawing, RoadKind, Surface, ThingKind } from "./model";
import type { PlacedStamp } from "./placing";

/** What a press on the map does besides picking. */
export const drawingTools = ["road", "ramp", "area", "line", "thing", "stamp", "trace"] as const;
export type DrawingTool = (typeof drawingTools)[number];
/** What each draws, as it was last chosen; a ramp is what it lies between, and `trace` lays a plan under it all (tracing.ts). */
/** How an area is laid: corner by corner, or whole by two spots. */
export type AreaShape = "points" | "rectangle" | "circle";
export type ToolKinds = { road: RoadKind; area: Surface; line: LineKind; thing: ThingKind; stamp: PlacedStamp };

/** What's picked: some of its elements, and of one alone, which of its points. */
export type Picked = { ids: readonly string[]; point?: number };
export type DrawingEdited = {
  projectId: string;
  drawing: MapDrawing;
  /** The project's line and sections, whose streets are laid out there already. */
  line: readonly Point[];
  sections: readonly CrossSection[];
  picked: Picked;
  tool?: DrawingTool;
  kinds: ToolKinds;
  areaShape: AreaShape;
  shapeArea: (shape: AreaShape) => void;
  /** A street of today's picked, to be taken away. */
  street?: GoneStreet;
  /** What there was no room for, or what else came of the last thing done. */
  said?: string;
  /** `seen`: pressed on the map, which stays where it is; else it comes to it. */
  pick: (picked?: Picked, seen?: boolean) => void;
  pickStreet: (street: GoneStreet) => void;
  /** The road picked cut across for a cross-section of the project's, or the one made of it brought into sight; none where it can't be. */
  cut?: { letter?: string; busy?: boolean; press: () => void };
  /** Takes the street picked away; none where no more may be. */
  takeAway?: () => void;
  /** Takes up a tool, to draw `kind`, or puts it down: what's being laid is then done. */
  take: <T extends DrawingTool>(tool?: T, kind?: T extends keyof ToolKinds ? ToolKinds[T] : undefined) => void;
  /** The drawing as it's to be, and what's picked of it then; `kind` names a change that goes on, as typing does. False where there's no room for it. */
  change: (drawing: MapDrawing, picked?: Picked, kind?: string) => boolean;
  /** Takes out what's picked, or makes one more of it beside it. */
  remove: () => void;
  copy: () => void;
  /** As a hand holds it, for the map to draw meanwhile; none as it lets go. */
  hold: (drawing?: MapDrawing) => void;
  /** `scope` marks what ⌘Z is its for. */
  undo: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; scope: { "data-undoes": string } };
  /** Back to the project's line. */
  done: () => void;
};

const edited = new Map<string, DrawingEdited>();
const listeners = new Set<() => void>();
export function setDrawingEdited(projectId: string, now: DrawingEdited | undefined) {
  if (now) edited.set(projectId, now);
  else if (!edited.delete(projectId)) return;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useDrawingEdited = (projectId: string) =>
  useSyncExternalStore(
    subscribe,
    () => edited.get(projectId),
    () => undefined,
  );

/** What the map it's drawn on shows now, for a view to be named; while it's there. */
type Seen = () => Pick<DrawingView, "at" | "reach">;
let seen: Seen | undefined;
export const drawnMapShows = () => seen?.();
export function showsDrawnMap(now: Seen) {
  seen = now;
  return () => {
    if (seen === now) seen = undefined;
  };
}
