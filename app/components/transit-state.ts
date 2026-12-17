/**
 * What the transit layer marks on the map: the picked station (or both
 * ends of a picked stretch), the one under the pointer, and lines brought
 * out with the rest fading back. Set as feature state, by each feature's
 * id, which only repaints: changing a filter or a data-driven paint
 * property instead makes MapLibre re-read the whole network, and its
 * lines and names flicker back in. Each change costs the map for every
 * feature it touches, so only what shows the lines is marked, and stations
 * and names; strands and badges fade by a plain paint value.
 *
 * Which features show a line comes from the network's index
 * (network-index.json, written with it by scripts/transit.ts: ids, no
 * geometry), read once. Which stations
 * a corridor's lines run between comes from sections.json, read once the
 * network is in.
 */
import type maplibregl from "maplibre-gl";
import type { TransitConstructionProperties } from "../lib/transit";
import { readPacked } from "./transit-data";
export { loadSections, sectionAt } from "../lib/transit-sections";
export { loadNetworkIndex, type TransitNetworkIndex } from "../lib/transit-index";
import type { TransitNetworkIndex } from "../lib/transit-index";
import { type SnapNetwork, snapNetwork } from "../lib/transit-snap";
import { transitDimming, transitMarkSource, transitSource } from "./transit-style";


/**
 * Once the map has read and drawn the network's corridors (or isn't
 * reading them): what's read after them doesn't hold them up, and their
 * file is in the browser's cache, rather than downloaded twice at once.
 * Not waited for long.
 */
export function corridorsRead(map: maplibregl.Map | undefined) {
  if (!map) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      map.off("sourcedata", check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      try {
        if (!map.getSource(transitSource) || map.isSourceLoaded(transitSource)) done();
      } catch {
        done();
      }
    };
    const timer = setTimeout(done, 10_000);
    map.on("sourcedata", check);
    check();
  });
}

type EdgeFeature = {
  properties: Record<string, string | number>;
  geometry: { type: string; coordinates: unknown };
};

let snapping: Promise<SnapNetwork> | null = null;
/**
 * The network's corridors (edges.json), to put live vehicles on their
 * lines; read once `map` has, once, again after a failure.
 */
export function loadSnapNetwork(map?: maplibregl.Map) {
  snapping ??= corridorsRead(map)
    .then(() => readPacked<{ features: EdgeFeature[] }>("edges"))
    .then(({ features }) => snapNetwork(features))
    .catch((error) => {
      snapping = null;
      throw error;
    });
  return snapping;
}

type ConstructionFile = {
  features: { properties: TransitConstructionProperties; geometry: { coordinates: [number, number][] } }[];
};
let construction: ConstructionFile | null = null;
let constructionLoading: Promise<ConstructionFile> | null = null;
/** The railways being built (construction.json), for the speed view to match to projects; read once, again after a failure. */
export function loadConstruction() {
  constructionLoading ??= readPacked<ConstructionFile>("construction")
    .then((file) => (construction = file))
    .catch((error) => {
      constructionLoading = null;
      throw error;
    });
  return constructionLoading;
}
/** The railways being built, once read. */
export const constructionRead = () => construction;


/** What to mark: the picked stations' and the hovered one's stop places, and the lines to bring out. */
export type TransitMarks = { picked: string[]; hovered: string | null; highlight: string[] | null };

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
      const nextPicked = marks.picked.flatMap((id) => index.stations.get(id) ?? []);
      for (const id of picked) if (!nextPicked.includes(id)) set(id, { picked: false });
      for (const id of nextPicked) if (!picked.includes(id)) set(id, { picked: true });
      picked = nextPicked;
      const nextHovered = index.stations.get(marks.hovered ?? "") ?? [];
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
