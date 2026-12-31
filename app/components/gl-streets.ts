/**
 * The streets layer (street-view-layer.ts) on the map's own renderer: its
 * meshes handed to the renderer (`GlMap.setStreets`), which draws them over
 * the base map's shapes and under its labels, in its worker too, each
 * uploaded once (gl-map/streets.ts). Draws nothing on the page: a component
 * so its code loads as there are streets to show.
 */
import { useMemo } from "react";
import { type Camera, cornerOf } from "./gl-map/camera";
import type { GlMap } from "./gl-map/gl-map";
import { streetSource } from "./street-source";
import { onWorld, type StreetSink, type StreetsOn, useStreetsOn } from "./street-view-layer";

/** The streets of the view the page will most likely open on, made while there's no map yet. */
export const openStreets = (camera: Camera) => streetSource.open(onWorld({ ...cornerOf(camera), ...camera }));

export function GlStreets({ map, ...on }: Omit<StreetsOn, "sink" | "surfaceOf"> & { map: GlMap }) {
  const sink = useMemo((): StreetSink => ({ set: (group, meshes) => map.setStreets(group, meshes), look: (look) => map.setStreetLook(look), serveTiles: (port) => map.serveTiles(port) }), [map]);
  return useStreetsOn({ ...on, sink, surfaceOf: () => map.surface });
}
