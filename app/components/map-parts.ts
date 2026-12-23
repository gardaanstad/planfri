/**
 * What the map draws only once it's asked to, each its own code, read then
 * (or ahead, while the page is idle): most who come to the map see its
 * projects alone, and on a phone the map came up later for the rest.
 */
import { lazyPart } from "./lazy-part";

/** The transit network, once the map has its own first view in. */
export const transitPart = lazyPart(() => import("./gl-transit-layer"));
/** Its live vehicles, which come only as it's brought forward. */
export const vehiclesPart = lazyPart(() => import("./gl-transit-vehicles"));
/** Streets drawn to scale (street-layer.ts). */
export const streetsPart = lazyPart(() => import("./gl-streets"));
/** A drawing's editor, on a drawing map. */
export const editorPart = lazyPart(() => import("./map-editor"));
/** OpenStreetMap's candidates, for moderators. */
export const candidatesPart = lazyPart(async () => {
  const [{ osmCandidates }, { glCandidates }] = await Promise.all([import("./map-osm"), import("./gl-candidates")]);
  return { osmCandidates, glCandidates };
});
