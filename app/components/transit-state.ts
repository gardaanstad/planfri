/**
 * What the transit layer marks on the map: the picked station, and lines
 * brought out with the rest fading back. Set as feature state, by each
 * feature's id, which only repaints: changing a filter or a data-driven
 * paint property instead makes MapLibre re-read the whole network, and its
 * lines and names flicker back in.
 *
 * Which features show a line comes from the network itself, read once
 * (the browser already has it from the map) into an index.
 */
import type maplibregl from "maplibre-gl";
import { transitFiles } from "../lib/transit";
import { transitSource } from "./transit-style";

export type TransitNetworkIndex = {
  count: number;
  /** For each line, the features showing it: for a corridor piece, its slots as bits. */
  lines: Map<string, Map<number, number>>;
  /** Station features by the stop place departures are read for. */
  stations: Map<string, number[]>;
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
        if (properties.k === "s") {
          const group = String(properties.p);
          stations.set(group, [...(stations.get(group) ?? []), id]);
        }
      });
      return { count: features.length, lines, stations };
    })
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

/** What to mark: the picked station's stop place, and the lines to bring out. */
export type TransitMarks = { picked: string | null; highlight: string[] | null };

/**
 * Marks one map, changing only the features whose marks change. A fresh
 * network (a new base map, the layer turned on again) starts unmarked:
 * `reset` forgets what was set.
 */
export function transitMarker(map: maplibregl.Map, index: TransitNetworkIndex) {
  let picked: number[] = [];
  // Lit slots by feature while a highlight is on; null while none is.
  let lit: Map<number, number> | null = null;
  const set = (id: number, state: Record<string, unknown>) =>
    map.setFeatureState({ source: transitSource, id }, state);
  return {
    reset() {
      picked = [];
      lit = null;
    },
    apply(marks: TransitMarks) {
      if (!map.getSource(transitSource)) return;
      const nextPicked = index.stations.get(marks.picked ?? "") ?? [];
      for (const id of picked) if (!nextPicked.includes(id)) set(id, { picked: false });
      for (const id of nextPicked) if (!picked.includes(id)) set(id, { picked: true });
      picked = nextPicked;

      let nextLit: Map<number, number> | null = null;
      for (const line of marks.highlight ?? [])
        for (const [id, bits] of index.lines.get(line) ?? []) {
          nextLit ??= new Map();
          nextLit.set(id, (nextLit.get(id) ?? 0) | bits);
        }
      if (!nextLit) {
        if (lit) for (let id = 0; id < index.count; id++) set(id, { dim: false, lit: 0 });
      } else if (!lit) {
        for (let id = 0; id < index.count; id++) set(id, { dim: true, lit: nextLit.get(id) ?? 0 });
      } else {
        for (const id of new Set([...lit.keys(), ...nextLit.keys()]))
          if ((lit.get(id) ?? 0) !== (nextLit.get(id) ?? 0)) set(id, { lit: nextLit.get(id) ?? 0 });
      }
      lit = nextLit;
    },
  };
}
