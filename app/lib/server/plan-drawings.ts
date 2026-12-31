import "server-only";
import { createHash } from "node:crypto";
import type { Project } from "../data";
import { type MapDrawing, hasElements, placesIn } from "../map-drawing/model";

/** A project's map drawing as the map asks for it: where it lies, as JSON, and that JSON's hash, which its address is told by. */
export type SentDrawing = { box: [south: number, west: number, north: number, east: number]; v: string; json: string };
/** Made once for each drawing as the snapshot holds it. */
const sent = new WeakMap<MapDrawing, SentDrawing | null>();
export function sentDrawing({ mapDrawing, geometry }: Pick<Project, "mapDrawing" | "geometry">): SentDrawing | undefined {
  if (!mapDrawing) return undefined;
  if (!sent.has(mapDrawing)) sent.set(mapDrawing, made(mapDrawing, geometry));
  return sent.get(mapDrawing) ?? undefined;
}
function made(drawing: MapDrawing, geometry: Project["geometry"]): SentDrawing | null {
  // One that only takes streets away does so along the project's line.
  const places = hasElements(drawing) ? placesIn(drawing) : geometry;
  if (!places.length) return null;
  const [lats, lngs] = [places.map(([lat]) => lat), places.map(([, lng]) => lng)];
  // What only its page tells is left out.
  const { roads, areas, lines, things, gone } = drawing;
  const json = JSON.stringify({ roads, areas, lines, things, gone } satisfies MapDrawing);
  return { box: [Math.min(...lats), Math.min(...lngs), Math.max(...lats), Math.max(...lngs)], v: createHash("sha1").update(json).digest("base64url").slice(0, 12), json };
}
