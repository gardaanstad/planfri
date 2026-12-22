/**
 * The streets layer (street-layer.ts) on MapLibre's map: drawn by the same
 * painter as on the map's own (gl-map/streets.ts), in MapLibre's context as
 * a custom layer over the base map's shapes and under its labels and the
 * transit layer's lines, the candidates and the projects. Another right
 * over the overview's bare land draws what grows round them, by the same
 * painter; OpenStreetMap's own map has none. The layers are there only
 * while they have something to draw, and are added again after a style set
 * afresh, their meshes uploaded again from what's kept here. A component
 * that draws nothing on the page, as gl-streets.ts is.
 */
import { type RefObject, useEffect, useRef } from "react";
import type maplibregl from "maplibre-gl";
import type { StreetMesh } from "../lib/street-draw";
import { mercatorPlace, type StreetFrame, type StreetGroup, StreetPainter } from "./gl-map/streets";
import type { StreetLayer } from "./map-api";
import { maplibreSurface } from "./maplibre-surface";
import { mapAlive, viewOf } from "./map-view";
import { type StreetLayerOptions, type StreetPointer, type StreetSink, useStreetLayer } from "./street-layer";

const layerId = "street-lanes";
const groundId = "street-ground";
/** The overview's land, which the ground lies on. */
const landId = "background";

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
  pointerRef,
  streets,
  tone,
  ...options
}: StreetLayerOptions & {
  map: maplibregl.Map | null;
  /** The style is in. */
  styled: boolean;
  /** Filled with what answers the pointer over the streets, while the lanes show. */
  pointerRef: RefObject<StreetPointer | null>;
  streets: StreetLayer;
  tone: () => "light" | "dark";
}) {
  const toneRef = useRef(tone);
  useEffect(() => {
    toneRef.current = tone;
  });
  // What draws, while the style is in: the meshes kept here by group, and the layer drawing them.
  const sinkRef = useRef<StreetSink | null>(null);
  useEffect(() => {
    if (!styled || !map) return;
    const held = new Map<StreetGroup, StreetMesh[]>();
    let painter: StreetPainter | null = null;
    let ground = false;
    const frameOf = ({ defaultProjectionData }: maplibregl.CustomRenderMethodInput): StreetFrame => {
      const view = viewOf(map);
      return {
        zoom: view.zoom,
        box: [view.left / view.scale, view.top / view.scale, (view.left + view.width) / view.scale, (view.top + view.height) / view.scale],
        place: (mesh, out) => mercatorPlace(defaultProjectionData.mainMatrix, mesh, out),
        ground: ground && Boolean(map.getLayer(landId)),
        target: null,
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
        painter.setTone(toneRef.current());
        painter.draw(frameOf(options));
      },
      onRemove() {
        painter?.destroy();
        painter = null;
      },
    };
    const land: maplibregl.CustomLayerInterface = {
      id: groundId,
      type: "custom",
      renderingMode: "2d",
      render(_, options) {
        painter?.setTone(toneRef.current());
        if (ground) painter?.drawLand(frameOf(options));
      },
    };
    const drawing = () => [...held.values()].some((meshes) => meshes.length > 0);
    const add = () => {
      if (!mapAlive(map) || !drawing()) return;
      if (!map.getLayer(layerId)) map.addLayer(layer, beneath(map));
      const order = map.getLayersOrder();
      if (order.includes(landId) && !order.includes(groundId)) map.addLayer(land, order[order.indexOf(landId) + 1]);
    };
    const remove = () => {
      for (const id of [groundId, layerId]) if (map.getLayer(id)) map.removeLayer(id);
    };
    // A style set afresh leaves custom layers out.
    map.on("style.load", add);
    sinkRef.current = {
      set(group, meshes) {
        held.set(group, meshes);
        if (!mapAlive(map)) return;
        painter?.set(group, meshes);
        if (drawing()) add();
        else remove();
        map.triggerRepaint();
      },
      look(look) {
        ground = Boolean(look.ground);
        if (mapAlive(map)) map.triggerRepaint();
      },
    };
    return () => {
      sinkRef.current = null;
      map.off("style.load", add);
      if (mapAlive(map)) remove();
      painter?.destroy();
      painter = null;
    };
  }, [styled, map]);

  useStreetLayer(
    styled,
    () => (map && mapAlive(map) ? maplibreSurface(map) : null),
    () => sinkRef.current,
    pointerRef,
    streets,
    options,
  );
  return null;
}
