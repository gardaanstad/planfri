/**
 * What the transit layer marks on the map: the picked station, the one
 * under the pointer, and lines
 * brought out with the rest fading back. Set as feature state, by each
 * feature's id, which only repaints: changing a filter or a data-driven
 * paint property instead makes MapLibre re-read the whole network, and its
 * lines and names flicker back in. Each change costs the map for every
 * feature it touches, so only what shows the lines is marked, and stations
 * and names; strands and badges fade by a plain paint value.
 *
 * Which features show a line comes from the network itself, read once
 * (the browser already has it from the map) into an index.
 */
import type maplibregl from "maplibre-gl";
import { transitFiles } from "../lib/transit";
import { transitDimming, transitMarkSource, transitSource } from "./transit-style";

export type TransitNetworkIndex = {
  /** Stations and names, drawn from their own source: what fades by feature state. */
  marks: Set<number>;
  /** For each line, the features showing it: for a corridor piece, its slots as bits. */
  lines: Map<string, Map<number, number>>;
  /** Station features by the stop place departures are read for. */
  stations: Map<string, number[]>;
  /** Station names by stop place. */
  names: Map<string, number[]>;
};

type NetworkFeature = { id?: number; properties: Record<string, string | number> };

let loading: Promise<TransitNetworkIndex> | null = null;
/** The network's index, read once; again after a failure. */
export function loadNetworkIndex() {
  loading ??= fetch(transitFiles.network)
    .then((response) => response.json() as Promise<{ features: NetworkFeature[] }>)
    .then(({ features }) => {
      const lines = new Map<string, Map<number, number>>();
      const stations = new Map<string, number[]>();
      const names = new Map<string, number[]>();
      const marks = new Set<number>();
      const add = (line: string, id: number, bits: number) => {
        let shown = lines.get(line);
        if (!shown) lines.set(line, (shown = new Map()));
        shown.set(id, (shown.get(id) ?? 0) | bits);
      };
      features.forEach((feature, index) => {
        const id = feature.id ?? index;
        const properties = feature.properties;
        const ids = (value: unknown) => String(value ?? "").split("|").filter(Boolean);
        if (properties.k === "e")
          for (let slot = 0; slot < Number(properties.n); slot++)
            for (const line of ids(properties[`l${slot}`])) add(line, id, 1 << slot);
        else for (const line of ids(properties.l)) add(line, id, 1);
        if (properties.k !== "e") marks.add(id);
        if (properties.k === "s") {
          const group = String(properties.p);
          stations.set(group, [...(stations.get(group) ?? []), id]);
        }
        if (properties.k === "t") {
          const group = String(properties.p);
          names.set(group, [...(names.get(group) ?? []), id]);
        }
      });
      return { marks, lines, stations, names };
    })
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

/** What to mark: the picked and the hovered station's stop place, and the lines to bring out. */
export type TransitMarks = { picked: string | null; hovered: string | null; highlight: string[] | null };

/**
 * Marks one map, changing only the features whose marks change. A fresh
 * network (a new base map, the layer turned on again) starts unmarked:
 * `reset` forgets what was set.
 */
export function transitMarker(map: maplibregl.Map, index: TransitNetworkIndex) {
  let picked: number[] = [];
  let hovered: number[] = [];
  // Lit slots by feature while a highlight is on; null while none is.
  let lit: Map<number, number> | null = null;
  const set = (id: number, state: Record<string, unknown>) =>
    map.setFeatureState({ source: index.marks.has(id) ? transitMarkSource : transitSource, id }, state);
  // Strands and badges fade while anything is lit; a no-op where they already do.
  const restyle = () => {
    for (const [layer, property, value] of transitDimming(Boolean(lit)))
      if (map.getLayer(layer)) map.setPaintProperty(layer, property, value);
  };
  return {
    reset() {
      picked = [];
      hovered = [];
      lit = null;
    },
    /** After the style changes: one rebuilt in place takes its paint from the style again. */
    restyle,
    apply(marks: TransitMarks) {
      if (!map.getSource(transitSource) || !map.getSource(transitMarkSource)) return;
      const nextPicked = index.stations.get(marks.picked ?? "") ?? [];
      for (const id of picked) if (!nextPicked.includes(id)) set(id, { picked: false });
      for (const id of nextPicked) if (!picked.includes(id)) set(id, { picked: true });
      picked = nextPicked;
      const nextHovered = marks.hovered
        ? [...(index.stations.get(marks.hovered) ?? []), ...(index.names.get(marks.hovered) ?? [])]
        : [];
      for (const id of hovered) if (!nextHovered.includes(id)) set(id, { hovered: false });
      for (const id of nextHovered) if (!hovered.includes(id)) set(id, { hovered: true });
      hovered = nextHovered;

      let nextLit: Map<number, number> | null = null;
      for (const line of marks.highlight ?? [])
        for (const [id, bits] of index.lines.get(line) ?? []) {
          nextLit ??= new Map();
          nextLit.set(id, (nextLit.get(id) ?? 0) | bits);
        }
      if (!nextLit) {
        if (lit) {
          for (const id of lit.keys()) set(id, { lit: 0 });
          for (const id of index.marks) set(id, { dim: false });
        }
      } else if (!lit) {
        for (const [id, bits] of nextLit) set(id, { lit: bits });
        for (const id of index.marks) set(id, { dim: true });
      } else {
        for (const id of new Set([...lit.keys(), ...nextLit.keys()]))
          if ((lit.get(id) ?? 0) !== (nextLit.get(id) ?? 0)) set(id, { lit: nextLit.get(id) ?? 0 });
      }
      lit = nextLit;
      restyle();
    },
  };
}
