/**
 * A bus line's route, drawn while one of its buses is open: buses aren't
 * part of the transit diagram, so their lines are read from Entur's Journey
 * Planner as the bus is opened, every way the line runs, and drawn under
 * the vehicles in the line's colour, over a casing in the page's surface.
 */
import type maplibregl from "maplibre-gl";
import { graphql, journeyPlanner } from "../lib/entur";
import { decodePolyline } from "../lib/transit-estimate";
import { mapAlive } from "./map-view";

const query = `query ($id: ID!) { line(id: $id) { journeyPatterns { pointsOnLink { points } } } }`;
type Answer = { line: { journeyPatterns: { pointsOnLink: { points: string | null } | null }[] } | null };

/** Each line's paths, read once per visit; null where Entur has none. */
const paths = new Map<string, Promise<[number, number][][] | null>>();

function pathsOf(line: string) {
  let known = paths.get(line);
  if (!known) {
    known = graphql<Answer>(journeyPlanner, query, { id: line })
      .then((data) => {
        // Patterns that share a path are drawn once.
        const unique = new Set(
          (data.line?.journeyPatterns ?? []).flatMap((pattern) => pattern.pointsOnLink?.points ?? []),
        );
        const decoded = [...unique].map(decodePolyline).filter((path) => path.length > 1);
        return decoded.length ? decoded : null;
      })
      .catch(() => {
        // Tried again the next time one of its buses is opened.
        paths.delete(line);
        return null;
      });
    paths.set(line, known);
  }
  return known;
}

const routeSource = "transit-route";
const none = (): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features: [] });
/** Each map's route drawn now; the style carries it, so a style set afresh keeps it. */
const routes = new WeakMap<maplibregl.Map, GeoJSON.FeatureCollection>();

/**
 * The style with the route's source and layers, under what's added after;
 * the casing in the page's surface as it is now (the style is set afresh
 * as the theme changes).
 */
export function withBusRoute(
  style: maplibregl.StyleSpecification,
  map: maplibregl.Map | null,
): maplibregl.StyleSpecification {
  const round = { "line-cap": "round", "line-join": "round" } as const;
  const casing =
    (map && getComputedStyle(map.getContainer()).getPropertyValue("--color-surface").trim()) || "#ffffff";
  return {
    ...style,
    sources: {
      ...style.sources,
      [routeSource]: { type: "geojson", data: (map && routes.get(map)) ?? none() },
    },
    layers: [
      ...style.layers,
      {
        id: "transit-route-casing",
        type: "line",
        source: routeSource,
        layout: round,
        paint: { "line-color": casing, "line-width": 7, "line-opacity": 0.85 },
      },
      {
        id: "transit-route",
        type: "line",
        source: routeSource,
        layout: round,
        paint: { "line-color": ["get", "color"], "line-width": 4, "line-opacity": 0.9 },
      },
    ],
  };
}

/** Draws the route of the line `show` is given (by `draw`: its paths, in its colour, or none), until shown another or none. */
export function busRoute(draw: (paths: [number, number][][] | null, color: string) => void) {
  let current: string | null = null;
  let color = "";
  return {
    show(line: string | null, nextColor: string) {
      if (line === current && nextColor === color) return;
      const same = line === current;
      current = line;
      color = nextColor;
      if (!same || !line) draw(null, "");
      if (!line) return;
      void pathsOf(line).then((drawn) => {
        if (current !== line) return;
        draw(drawn, color);
      });
    },
    remove() {
      current = null;
      draw(null, "");
    },
  };
}

/** MapLibre's map's route: its source's data set (the style carries it, so a style set afresh keeps it). */
export function maplibreRoute(map: maplibregl.Map) {
  return (paths: [number, number][][] | null, color: string) => {
    const data: GeoJSON.FeatureCollection = paths
      ? {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: { type: "MultiLineString", coordinates: paths.map((path) => path.map(([lat, lng]) => [lng, lat])) },
              properties: { color },
            },
          ],
        }
      : none();
    routes.set(map, data);
    // Gone with the map, if it went first.
    if (mapAlive(map)) map.getSource<maplibregl.GeoJSONSource>(routeSource)?.setData(data);
  };
}
