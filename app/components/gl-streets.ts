/**
 * The streets layer (street-layer.ts) on the map's own renderer: its meshes
 * handed to the renderer (`GlMap.setStreets`), which draws them over the
 * base map's shapes and under its labels, in its worker too, each uploaded
 * once (gl-map/streets.ts). Draws nothing on the page: a component so its
 * code, with the streets' geometry, loads as there are streets to show.
 */
import type { RefObject } from "react";
import type { GlMap } from "./gl-map/gl-map";
import type { StreetLayer } from "./map-api";
import { type StreetLayerOptions, type StreetPointer, useStreetLayer } from "./street-layer";

export function GlStreets({
  map,
  pointerRef,
  streets,
  ...options
}: StreetLayerOptions & {
  map: GlMap;
  /** Filled with what answers the pointer over the streets, while the lanes show. */
  pointerRef: RefObject<StreetPointer | null>;
  streets: StreetLayer;
}) {
  useStreetLayer(
    map,
    () => map.surface,
    () => ({
      set: (group, meshes) => map.setStreets(group, meshes),
      look: (look) => map.setStreetLook(look),
    }),
    pointerRef,
    streets,
    options,
  );
  return null;
}
