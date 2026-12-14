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
import type { SectionLine } from "../lib/entur";
import {
  type TransitConstructionProperties,
  type TransitMode,
  type TransitNetworkIndexFile,
  type TransitSections,
  transitFiles,
} from "../lib/transit";
import { readPacked } from "./transit-data";
import { type SnapNetwork, snapNetwork } from "../lib/transit-snap";
import type { TransitSection } from "./project-map";
import { transitDimming, transitMarkSource, transitSource } from "./transit-style";

export type TransitNetworkIndex = {
  /** Stations and names, drawn from their own source: what fades by feature state. */
  marks: Set<number>;
  /** For each line, the features showing it: for a corridor piece, its slots as bits. */
  lines: Map<string, Map<number, number>>;
  /** Station features by the stop place departures are read for. */
  stations: Map<string, number[]>;
};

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

let loading: Promise<TransitNetworkIndex> | null = null;
/** The network's index, read once; again after a failure. */
export function loadNetworkIndex() {
  loading ??= fetch(transitFiles.networkIndex)
    .then((response) => {
      if (!response.ok) throw new Error(`${response.status}`);
      return response.json() as Promise<TransitNetworkIndexFile>;
    })
    .then((file) => {
      const lines = new Map<string, Map<number, number>>();
      for (const [line, pairs] of Object.entries(file.lines)) {
        const shown = new Map<number, number>();
        for (let at = 0; at < pairs.length; at += 2) shown.set(pairs[at], pairs[at + 1]);
        lines.set(line, shown);
      }
      const marks = new Set<number>();
      for (let at = 0; at < file.marks.length; at += 2)
        for (let id = file.marks[at]; id <= file.marks[at + 1]; id++) marks.add(id);
      return {
        marks,
        lines,
        stations: new Map(Object.entries(file.stations)),
      };
    })
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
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

let sectionsLoading: Promise<TransitSections> | null = null;
/** Which stations each corridor's lines run between, read once; again after a failure. */
export function loadSections() {
  sectionsLoading ??= fetch(transitFiles.sections)
    .then((response) => {
      if (!response.ok) throw new Error(`${response.status}`);
      return response.json() as Promise<TransitSections>;
    })
    .catch((error) => {
      sectionsLoading = null;
      throw error;
    });
  return sectionsLoading;
}

/**
 * The stretch of a corridor (`h`, of mode `mode`) at a point, between the
 * stations either side of it: each line's own, the one whose stations the
 * point lies most nearly between (a line stopping at every station has one
 * for each gap; one passing them by, a longer one). Named by the stations
 * most of its lines run it between, and turned so every line's hops run
 * from the first of them towards the second.
 */
export function sectionAt(
  sections: TransitSections,
  h: number,
  mode: TransitMode,
  [lat, lng]: [number, number],
): TransitSection | null {
  const entry = sections.corridors[h];
  if (!entry?.length) return null;
  // Flat metres near the point are good enough over a stretch.
  const scale = Math.cos((lat * Math.PI) / 180);
  const spot = (station: number) => {
    const [, , lon, la] = sections.stations[station];
    return [(lon - lng) * scale * 111_320, (la - lat) * 111_320] as const;
  };
  const length = ([x, y]: readonly [number, number]) => Math.hypot(x, y);
  type Choice = { line: number; x: number; y: number; hops: number[]; off: number };
  const best = new Map<number, Choice>();
  for (const [line, x, y, ...hops] of entry) {
    const a = spot(x);
    const b = spot(y);
    // How far the way from x to y bends to pass the point: none between them.
    const off = length(a) + length(b) - length([b[0] - a[0], b[1] - a[1]]);
    const kept = best.get(line);
    if (!kept || off < kept.off) best.set(line, { line, x, y, hops, off });
  }
  const choices = [...best.values()];
  const pairs = new Map<string, Choice[]>();
  for (const choice of choices) {
    const key = [choice.x, choice.y].join();
    pairs.set(key, [...(pairs.get(key) ?? []), choice]);
  }
  const [main] = [...pairs.values()].sort(
    (a, b) => b.length - a.length || Math.min(...a.map((c) => c.off)) - Math.min(...b.map((c) => c.off)),
  )[0];
  const [mx, my] = [spot(main.x), spot(main.y)];
  const along = [my[0] - mx[0], my[1] - mx[1]];
  const lines: SectionLine[] = choices.map(({ line, x, y, hops }) => {
    const [cx, cy] = [spot(x), spot(y)];
    // A line between other stations, turned the stretch's way.
    const flip = (cy[0] - cx[0]) * along[0] + (cy[1] - cx[1]) * along[1] < 0;
    const ways: [string, string][] = [];
    for (let k = 0; k + 1 < hops.length; k += 2) {
      const [a, b] = [sections.stops[hops[k]], sections.stops[hops[k + 1]]];
      ways.push(flip ? [b, a] : [a, b]);
    }
    return { id: sections.lines[line], hops: ways };
  });
  const end = (station: number) => ({ id: sections.stations[station][0], name: sections.stations[station][1] });
  const ends: TransitSection["ends"] = [end(main.x), end(main.y)];
  return {
    kind: "section",
    id: `${h}:${ends[0].id}|${ends[1].id}`,
    ends,
    lines,
    mode,
    point: [lat, lng],
  };
}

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
