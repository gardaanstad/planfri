/**
 * A bus line's route, drawn while one of its buses is open: buses aren't
 * part of the transit diagram, so their lines are read from Entur's Journey
 * Planner as the bus is opened, every way the line runs, and drawn under
 * the vehicles in the line's colour.
 */
import L from "leaflet";
import { graphql } from "../lib/entur";
import { decodePolyline } from "../lib/transit-estimate";

const journeyPlanner = "https://api.entur.io/journey-planner/v3/graphql";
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

/** Draws the route of the line `show` is given, until shown another or none. */
export function busRoute(map: L.Map) {
  if (!map.getPane("transitRoute")) {
    // Under the vehicles (380).
    map.createPane("transitRoute").style.zIndex = "375";
  }
  const renderer = L.svg({ pane: "transitRoute", padding: 0.5 });
  const group = L.layerGroup();
  let current: string | null = null;
  let color = "";

  return {
    show(line: string | null, nextColor: string) {
      if (line === current && nextColor === color) return;
      const same = line === current;
      current = line;
      color = nextColor;
      if (!same) group.clearLayers();
      if (!line) {
        group.remove();
        return;
      }
      void pathsOf(line).then((drawn) => {
        if (current !== line) return;
        group.clearLayers();
        if (!drawn) return;
        const options = { renderer, interactive: false, lineCap: "round", lineJoin: "round" } as const;
        group.addLayer(L.polyline(drawn, { ...options, className: "transit-route-casing", weight: 7 }));
        group.addLayer(L.polyline(drawn, { ...options, color, weight: 4, opacity: 0.9 }));
        if (!map.hasLayer(group)) group.addTo(map);
      });
    },
    remove() {
      current = null;
      group.clearLayers();
      group.remove();
    },
  };
}
