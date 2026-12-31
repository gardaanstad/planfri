/**
 * The streets layer (street-view-layer.ts) on MapLibre's map: drawn by the same
 * painter as on the map's own (gl-map/streets.ts), in MapLibre's context as
 * custom layers: what lies on the ground of today's streets under the
 * overview's houses, and the carriageways, plans and what's picked over the
 * base map's shapes, under its labels and the transit layer's lines, the
 * candidates and the projects. The overview's own roads go once all the
 * streets in view are in; until then those not covered show under them.
 * The layers are there only while they have something to draw, and are
 * added again after a style set afresh, their meshes uploaded again from
 * what's kept here. A component
 * that draws nothing on the page, as gl-streets.ts is.
 */
import { useEffect, useRef, useState } from "react";
import type maplibregl from "maplibre-gl";
import type { StreetMesh } from "../lib/street-mesh";
import { streetZoom } from "../lib/street-look";
import { mercatorPlace, type StreetFrame, type StreetGroup, StreetPainter } from "./gl-map/streets";
import { maplibreSurface } from "./maplibre-surface";
import { mapAlive, viewOf } from "./map-view";
import { type StreetSink, type StreetsOn, useStreetsOn } from "./street-view-layer";

const layerId = "street-lanes";
/** What of today's streets lies under some of the overview's: its verges under the water, sidewalks and paths under the houses. */
const beneathBase = [
  { id: "street-land", part: "land", under: "water" },
  { id: "street-ground", part: "under", under: "building" },
] as const;
/** The overview's roads, by layer. */
const isRoad = (id: string) => /^(road|bridge|tunnel)_(lines|core)$|^highway_path$/.test(id);

/**
 * The layer the streets go under: the first after the base map's last
 * shape (its labels, or the transit layer's lines put there), before the
 * candidates and the projects.
 */
function beneath(map: maplibregl.Map) {
  const order = map.getLayersOrder();
  let lastShape = -1;
  for (const [index, id] of order.entries()) {
    if (/^(transit|osm-|p-)/.test(id)) break;
    const type = map.getLayer(id)?.type;
    if (id !== layerId && type !== "symbol" && type !== "custom" && !id.startsWith("boundary")) lastShape = index;
  }
  const next = order[lastShape + 1];
  return next && next !== layerId ? next : undefined;
}

export function MapStreets({
  map,
  styled,
  tone,
  ...on
}: Omit<StreetsOn, "sink" | "surfaceOf"> & {
  map: maplibregl.Map | null;
  /** The style is in. */
  styled: boolean;
  tone: () => "light" | "dark";
}) {
  const toneRef = useRef(tone);
  useEffect(() => {
    toneRef.current = tone;
  });
  // What draws, while the style is in: the meshes kept here by group, and the layer drawing them.
  const [sink, setSink] = useState<StreetSink | null>(null);
  useEffect(() => {
    if (!styled || !map) return;
    const held = new Map<StreetGroup, StreetMesh[]>();
    let painter: StreetPainter | null = null;
    /** The overview's roads as they were, while they're out of sight. */
    const roads = new Map<string, unknown>();
    const frameOf = ({ defaultProjectionData }: maplibregl.CustomRenderMethodInput): StreetFrame => {
      const view = viewOf(map);
      return {
        zoom: view.zoom,
        box: [view.left / view.scale, view.top / view.scale, (view.left + view.width) / view.scale, (view.top + view.height) / view.scale],
        place: (mesh, out) => mercatorPlace(defaultProjectionData.mainMatrix, mesh, out),
      };
    };
    const layer: maplibregl.CustomLayerInterface = {
      id: layerId,
      type: "custom",
      renderingMode: "2d",
      onAdd(_, gl) {
        painter?.destroy();
        painter = null;
        // WebGL 2 only; without it, no streets.
        if (!("drawArraysInstanced" in gl)) return;
        try {
          painter = new StreetPainter(gl as WebGL2RenderingContext, true);
        } catch (error) {
          console.error(error);
          return;
        }
        for (const [group, meshes] of held) painter.set(group, meshes);
      },
      render(_, options) {
        if (!painter) return;
        const frame = frameOf(options);
        painter.setTone(toneRef.current());
        const { sets, fading } = painter.sets(frame);
        for (const { keys, strength } of sets) painter.through(strength, () => painter!.drawToday(frame, keys, "over"));
        const landDrawn = Boolean(map.getLayer("street-land"));
        painter.drawOver(frame, painter.asideOver(frame, landDrawn), landDrawn);
        if (fading) map.triggerRepaint();
      },
      onRemove() {
        painter?.destroy();
        painter = null;
      },
    };
    const lower = beneathBase.map(({ id, part, under }) => ({
      under,
      layer: {
        id,
        type: "custom",
        renderingMode: "2d",
        render(_, options) {
          if (!painter) return;
          const frame = frameOf(options);
          painter.setTone(toneRef.current());
          for (const { keys, strength } of painter.sets(frame).sets) if (part !== "land" || painter.hasLand(frame, keys)) painter.through(strength, () => painter!.drawToday(frame, keys, part));
          if (part === "land" && painter.hasLand(frame)) painter.through(1, () => painter!.drawPlannedLand(frame));
        },
      } satisfies maplibregl.CustomLayerInterface as maplibregl.CustomLayerInterface,
    }));
    const drawing = () => [...held.values()].some((meshes) => meshes.length > 0);
    const add = () => {
      if (!mapAlive(map) || !drawing()) return;
      if (!map.getLayer(layerId)) map.addLayer(layer, beneath(map));
      for (const { under, layer } of lower) if (map.getLayer(under) && !map.getLayer(layer.id)) map.addLayer(layer, under);
    };
    const remove = () => {
      for (const id of [...beneathBase.map(({ id }) => id), layerId]) if (map.getLayer(id)) map.removeLayer(id);
    };
    // A style set afresh leaves custom layers out.
    /** The overview's roads out of sight, or back as they were. */
    let whole = false;
    const showRoads = () => {
      if (!mapAlive(map) || whole === roads.size > 0) return;
      if (whole)
        for (const id of map.getLayersOrder().filter(isRoad)) {
          roads.set(id, map.getPaintProperty(id, "line-opacity"));
          map.setPaintProperty(id, "line-opacity", ["interpolate", ["linear"], ["zoom"], streetZoom.from - 1, 1, streetZoom.whole - 1, 0]);
        }
      else {
        for (const [id, opacity] of roads) if (map.getLayer(id)) map.setPaintProperty(id, "line-opacity", opacity);
        roads.clear();
      }
    };
    const restyled = () => {
      roads.clear();
      add();
      showRoads();
    };
    map.on("style.load", restyled);
    setSink({
      set(group, meshes) {
        held.set(group, meshes);
        if (!mapAlive(map)) return;
        painter?.set(group, meshes);
        if (drawing()) add();
        else remove();
        map.triggerRepaint();
      },
      look(look) {
        whole = Boolean(look.whole);
        showRoads();
      },
    });
    return () => {
      setSink(null);
      map.off("style.load", restyled);
      if (mapAlive(map)) remove();
      painter?.destroy();
      painter = null;
    };
  }, [styled, map]);

  return useStreetsOn({ ...on, sink, surfaceOf: () => (map && mapAlive(map) ? maplibreSurface(map) : null) });
}
