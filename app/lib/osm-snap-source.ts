/**
 * Fills the networks drawings snap to (osm-snap.ts) as the map moves: from
 * OpenFreeMap's vector tiles, the ones the base map's vector styles draw,
 * served in tens of milliseconds and cached by the browser, and from
 * OpenStreetMap's railways and roads under construction or proposed, which
 * the tiles leave out (/api/osm-lines).
 *
 * Each tile zoom gets a network of its own, so a line simplified for a far
 * view never tangles with the same line in detail. Shared by every drawing
 * map on the page, so a second drawing starts with what the first loaded.
 */
import { VectorTile, type VectorTileFeature } from "@mapbox/vector-tile";
import Pbf from "pbf";
import type { OsmLine } from "./osm-candidates";
import {
  SnapNetwork,
  toWorld,
  type SnapFamily,
  type XY,
} from "./osm-snap";

export type SnapStatus = "far" | "loading" | "ready" | "error";

/** Below this map zoom, a pixel is too much ground to snap with. */
export const snapMinZoom = 9;
// Vector tiles are made for 512px; the map's zoom counts 256px ones. The
// tiles stop at 14, which holds everything; nearer views overzoom it.
const tileZoomFor = (zoom: number) =>
  Math.max(snapMinZoom - 1, Math.min(14, Math.round(zoom) - 1));
const extent = 4096;
/** How far past a tile's edge its shapes go before they're cut, in its own units. */
const tileMargin = 60;
const retryAfter = 30_000;
// Specs run without OpenFreeMap (see playwright.config.ts), so the map
// under a spec's clicks never changes with the world's.
const tilesEnabled = process.env.NEXT_PUBLIC_BASEMAP !== "off";
const tileJsonUrl = "https://tiles.openfreemap.org/planet";

type Kind = { family: SnapFamily; rank: number };

/**
 * How major a line is, for tracing to keep to its kind: 3 main roads and
 * railways, 2 streets, trams and ramps, 1 service roads and sidings, 0
 * paths and outlines.
 */
function transportKind(properties: VectorTileFeature["properties"]): Kind | null {
  const kind = String(properties.class ?? "").replace(/_construction$/, "");
  const subclass = String(properties.subclass ?? "");
  if (properties.indoor) return null;
  if (kind === "rail" || kind === "transit") {
    if (properties.service) return { family: "rail", rank: 1 };
    const main = ["rail", "narrow_gauge", "subway", "light_rail"].includes(subclass);
    return { family: "rail", rank: main ? 3 : 2 };
  }
  switch (kind) {
    case "motorway":
    case "trunk":
    case "primary":
    case "secondary":
      return { family: "road", rank: properties.ramp ? 2 : 3 };
    case "tertiary":
    case "minor":
    case "busway":
      return { family: "road", rank: 2 };
    case "service":
    case "track":
      return { family: "road", rank: 1 };
    case "path":
      return subclass === "platform" || subclass === "corridor"
        ? null
        : { family: "road", rank: subclass === "pedestrian" ? 1 : 0 };
  }
  return null;
}
const outlineLayers = new Set(["building", "landuse", "park", "water"]);
/** Ground that's a place of its own to draw, not a district's whole land use. */
const grounds = new Set(["school", "university", "kindergarten", "college", "hospital", "stadium", "pitch", "playground", "cemetery", "zoo", "military", "quarry", "railway", "track", "theme_park", "bus_station"]);

function plannedKind({ kind, mode }: OsmLine): Kind {
  if (kind === "rail") return { family: "rail", rank: mode === "tram" ? 2 : 3 };
  return { family: "road", rank: mode === "tertiary" ? 2 : 3 };
}

/**
 * Reads a tile's lines, or its outlines (buildings, land use, parks,
 * water), into its zoom's network. Outlines are most of a town's tile, and
 * only areas snap to them, so they're read when an area is drawn.
 */
export function readTile(
  buffer: ArrayBuffer,
  [z, x, y]: [number, number, number],
  network: SnapNetwork,
  part: "lines" | "outlines",
) {
  const tile = new VectorTile(new Pbf(buffer));
  const size = 2 ** -z;
  const ends: number[] = [];
  for (const [name, layer] of Object.entries(tile.layers)) {
    const outline = outlineLayers.has(name);
    if (part === "outlines" ? !outline : name !== "transportation") continue;
    const scale = size / layer.extent;
    const world = ({ x: px, y: py }: { x: number; y: number }): XY => [
      x * size + px * scale,
      y * size + py * scale,
    ];
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i);
      if (outline) {
        if (feature.type !== 3) continue;
        const kind = name === "building" ? "building" : name === "water" ? "water" : name === "park" || grounds.has(String(feature.properties.class)) ? "ground" : null;
        // Whole, to take as it is; one cut where the tile ends is whole in the next.
        const past = (value: number) => value <= -tileMargin || value >= layer.extent + tileMargin;
        if (kind)
          for (const ring of feature.loadGeometry())
            if (ring.length > 3 && !ring.some((point) => past(point.x) || past(point.y)))
              network.addArea({ kind, ...(kind === "ground" && { sort: name === "park" ? "park" : String(feature.properties.class) }), ring: ring.slice(0, -1).map(world) });
        // A shape cut at the tile's edge gains sides along it that aren't
        // there: leave out what lies wholly past the edge, which the next
        // tile holds.
        for (const ring of feature.loadGeometry()) {
          let run: XY[] = [];
          const flush = () => {
            if (run.length > 1) network.addLine(run, "area", 0);
            run = [];
          };
          for (let j = 1; j < ring.length; j++) {
            const a = ring[j - 1];
            const b = ring[j];
            const past =
              (a.x < 0 && b.x < 0) ||
              (a.y < 0 && b.y < 0) ||
              (a.x > layer.extent && b.x > layer.extent) ||
              (a.y > layer.extent && b.y > layer.extent);
            if (past) {
              flush();
              continue;
            }
            if (!run.length) run.push(world(a));
            run.push(world(b));
          }
          flush();
        }
        continue;
      }
      if (feature.type !== 2) continue;
      const kind = transportKind(feature.properties);
      if (!kind) continue;
      for (const line of feature.loadGeometry())
        ends.push(...network.addLine(line.map(world), kind.family, kind.rank));
    }
  }
  network.join(ends);
}

const parts = (outlines: boolean) =>
  outlines ? (["lines", "outlines"] as const) : (["lines"] as const);

type TileState = { state: "loading" | "done" } | { state: "failed"; at: number };

class SnapSource {
  private networks = new Map<number, SnapNetwork>();
  private tiles = new Map<string, TileState>();
  private template: Promise<string | null> | null = null;
  private templateFailed = 0;
  private planned: OsmLine[] | null = null;
  private plannedRequested = false;
  private listeners = new Set<() => void>();

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private changed() {
    for (const listener of this.listeners) listener();
  }

  /** The network to snap to at a map zoom; null too far out. */
  network(zoom: number): SnapNetwork | null {
    return zoom < snapMinZoom ? null : this.networkAt(tileZoomFor(zoom));
  }
  private networkAt(z: number) {
    let network = this.networks.get(z);
    if (!network) {
      const size = 2 ** -z;
      network = new SnapNetwork(size / 16, size / extent);
      if (this.planned) addPlanned(network, this.planned);
      this.networks.set(z, network);
    }
    return network;
  }

  private tilesIn([min, max]: [XY, XY], zoom: number) {
    const z = tileZoomFor(zoom);
    const n = 2 ** z;
    const clamp = (value: number) => Math.max(0, Math.min(n - 1, Math.floor(value * n)));
    const out: [number, number, number][] = [];
    for (let x = clamp(min[0]); x <= clamp(max[0]); x++)
      for (let y = clamp(min[1]); y <= clamp(max[1]); y++) out.push([z, x, y]);
    return out;
  }

  /**
   * Loads what snapping needs for a view, given as world corners: lines,
   * and outlines too for an area.
   */
  load(view: [XY, XY], zoom: number, outlines: boolean) {
    if (!this.plannedRequested) {
      this.plannedRequested = true;
      void this.loadPlanned();
    }
    if (zoom < snapMinZoom || !tilesEnabled) return;
    const tiles = this.tilesIn(view, zoom);
    // A view this wide is a mistake; tiles stop at 14, views don't.
    if (tiles.length > 48) return;
    let started = false;
    for (const tile of tiles)
      for (const part of parts(outlines)) {
        const key = `${part}:${tile.join("/")}`;
        const known = this.tiles.get(key);
        if (known && (known.state !== "failed" || Date.now() - known.at < retryAfter))
          continue;
        this.tiles.set(key, { state: "loading" });
        void this.loadTile(tile, part, key);
        started = true;
      }
    if (started) this.changed();
  }

  /** How snapping stands for a view: tiles still loading, or failed. */
  status(view: [XY, XY], zoom: number, outlines: boolean): SnapStatus {
    if (zoom < snapMinZoom) return "far";
    if (!tilesEnabled) return "ready";
    let failed = false;
    for (const tile of this.tilesIn(view, zoom))
      for (const part of parts(outlines)) {
        const state = this.tiles.get(`${part}:${tile.join("/")}`)?.state;
        if (state === "loading") return "loading";
        if (state === "failed") failed = true;
      }
    return failed ? "error" : "ready";
  }

  private tileUrl() {
    if (this.template && !(this.templateFailed && Date.now() - this.templateFailed > retryAfter))
      return this.template;
    this.templateFailed = 0;
    this.template = fetch(tileJsonUrl)
      .then((response) => (response.ok ? response.json() : null))
      .then((json: { tiles?: string[] } | null) => json?.tiles?.[0] ?? null)
      .catch(() => null)
      .then((url) => {
        if (!url) this.templateFailed = Date.now();
        return url;
      });
    return this.template;
  }

  private async loadTile(
    tile: [number, number, number],
    part: "lines" | "outlines",
    key: string,
  ) {
    try {
      const template = await this.tileUrl();
      if (!template) throw new Error("No tiles");
      const [z, x, y] = tile;
      const response = await fetch(
        template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)),
      );
      // Open sea has no tile.
      if (response.status !== 404) {
        if (!response.ok) throw new Error(String(response.status));
        readTile(await response.arrayBuffer(), tile, this.networkAt(z), part);
      }
      this.tiles.set(key, { state: "done" });
    } catch {
      this.tiles.set(key, { state: "failed", at: Date.now() });
    }
    this.changed();
  }

  private async loadPlanned() {
    try {
      const response = await fetch("/api/osm-lines");
      if (!response.ok) return;
      const { lines } = (await response.json()) as { lines: OsmLine[] };
      this.planned = lines;
      for (const network of this.networks.values()) addPlanned(network, lines);
      this.changed();
    } catch {
      /* Snapping works on without them. */
    }
  }
}

function addPlanned(network: SnapNetwork, lines: OsmLine[]) {
  const ends: number[] = [];
  for (const line of lines) {
    const { family, rank } = plannedKind(line);
    ends.push(...network.addLine(line.points.map(toWorld), family, rank));
  }
  network.join(ends);
}

let source: SnapSource | null = null;
/** The page's one source, made on first use. */
export function snapSource() {
  source ??= new SnapSource();
  return source;
}
