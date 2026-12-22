/**
 * MapLibre's map as a surface for the map's overlays (map-surface.ts): its
 * own markers, its camera in the app's zoom. One per map, made when first
 * asked for: `covered`, given then, is what lies over it.
 */
import maplibregl from "maplibre-gl";
import type { MapSurface } from "./map-surface";
import { type Covered, glZoom, limitsOf, mapAlive, sightOf, viewOf, zoomOf } from "./map-view";

const surfaces = new WeakMap<maplibregl.Map, MapSurface>();

export function maplibreSurface(map: maplibregl.Map, covered: () => Covered = () => ({ left: 0, bottom: 0 })): MapSurface {
  let surface = surfaces.get(map);
  if (surface) return surface;
  surface = {
    container: map.getContainer(),
    canvas: map.getCanvas(),
    view: () => viewOf(map),
    sight: () => sightOf(viewOf(map), covered()),
    zoom: () => zoomOf(map),
    limits: () => limitsOf(map),
    alive: () => mapAlive(map),
    project: ([lat, lng]) => {
      const at = map.project([lng, lat]);
      return [at.x, at.y];
    },
    unproject: (at) => {
      const lngLat = map.unproject(at);
      return [lngLat.lat, lngLat.lng];
    },
    on: (type, listener) => map.on(type, listener),
    off: (type, listener) => map.off(type, listener),
    flyTo: (center, zoom, { duration, easing }) =>
      map.flyTo({ center: [center[1], center[0]], zoom: glZoom(zoom), duration, curve: 1.42, easing }),
    jumpTo: (center, zoom) => map.jumpTo({ center: [center[1], center[0]], zoom: glZoom(zoom) }),
    panBy: (dx, dy) => map.panBy([dx, dy], { duration: 0 }),
    marker(element) {
      const marker = new maplibregl.Marker({ element, anchor: "center" });
      let added = false;
      return {
        element,
        at: () => {
          const lngLat = marker.getLngLat();
          return [lngLat.lat, lngLat.lng];
        },
        setAt([lat, lng]) {
          const now = added ? marker.getLngLat() : null;
          if (now && now.lat === lat && now.lng === lng) return;
          marker.setLngLat([lng, lat]);
          // Placed before it's added, so it never shows at the corner.
          if (!added) marker.addTo(map);
          added = true;
        },
        remove() {
          marker.remove();
          added = false;
        },
      };
    },
  };
  surfaces.set(map, surface);
  return surface;
}
