/**
 * One vector tile made into the map's own: its features drawn as the style
 * says (`tileGeometry`): polygons triangulated, lines simplified, labels
 * gathered for shaping; then written as a tile file (app/lib/baked-tiles.ts,
 * `writeTile`) with its labels at each half zoom step. The bake makes the
 * overview's this way, the tile worker the street map's.
 */
import type { VectorTile } from "@mapbox/vector-tile";
import { offsetScale, StreamWriter, type TileHeader, writeTileFile } from "../../../lib/baked-tiles";
import type { BatchTable } from "./batches";
import { simplify, triangulate, type XY } from "./geometry";
import { type Candidate, fontStackOf, labelText, type Placed } from "./labels";
import type { CompiledLayer, EvalFeature } from "./style";

export type TileId = { z: number; x: number; y: number };

export type TileGeometry = {
  id: TileId;
  extent: number;
  /** Its numbered roads, for their plates (`TileHeader.roads`). */
  roads: NonNullable<TileHeader["roads"]>;
  /** Each batch's polygons, triangulated: vertices and indices into them. */
  fills: Map<number, { vertices: number[]; indices: number[] }>;
  /** Each batch's lines: their points, and whether each closes on itself. */
  lines: Map<number, { points: number[][]; closed: boolean[] }>;
};

/** Lines and outlines keep their points to within a little under half a tile unit. */
const tolerance = 0.45;

/**
 * A tile's features, layer by layer, as the style draws them at the tile's
 * zoom, in `extent` units: fills and lines into their batches, labels into
 * `candidates` (each labelled `sequence` on from `sequenceBase`, the order
 * it came in). A label belongs to the tile its anchor is in (a line's, its
 * middle): the tiles around carry it too, past their edges. The `deepest`
 * tiles, drawn on past their zoom, take the layers showing only deeper too.
 */
export function tileGeometry(
  id: TileId,
  tile: VectorTile,
  layers: readonly CompiledLayer[],
  batches: BatchTable,
  extent: number,
  candidates: Candidate[],
  sequenceBase: number,
  deepest = false,
): TileGeometry {
  const fills: TileGeometry["fills"] = new Map();
  const lines: TileGeometry["lines"] = new Map();
  let sequence = 0;
  for (const layer of layers) {
    if (layer.type === "background") continue;
    if ((!deepest && id.z < Math.floor(layer.minzoom)) || id.z >= layer.maxzoom) continue;
    const source = tile.layers[layer.sourceLayer!];
    if (!source) continue;
    const q = extent / source.extent;
    const quantize = (part: XY[]) => {
      const out: XY[] = [];
      for (const p of part) {
        const x = Math.round(p.x * q);
        const y = Math.round(p.y * q);
        const last = out[out.length - 1];
        if (!last || last.x !== x || last.y !== y) out.push({ x, y });
      }
      return out;
    };
    for (let i = 0; i < source.length; i++) {
      const vt = source.feature(i);
      const feature: EvalFeature = { type: vt.type as 1 | 2 | 3, id: vt.id, properties: vt.properties };
      if (!layer.filter(id.z, feature)) continue;
      if (layer.type === "fill") {
        if (vt.type !== 3) continue;
        const batch = batches.of(layer, feature);
        let buffer = fills.get(batch);
        if (!buffer) fills.set(batch, (buffer = { vertices: [], indices: [] }));
        const rings = (vt.loadGeometry() as XY[][]).map((ring) => simplify(quantize(ring), tolerance));
        triangulate(buffer, rings);
      } else if (layer.type === "line") {
        if (vt.type === 1) continue;
        const batch = batches.of(layer, feature);
        let buffer = lines.get(batch);
        if (!buffer) lines.set(batch, (buffer = { points: [], closed: [] }));
        for (const part of vt.loadGeometry() as XY[][]) {
          const points = simplify(quantize(part), tolerance);
          if (points.length < 2) continue;
          buffer.points.push(points.flatMap((p) => [p.x, p.y]));
          buffer.closed.push(vt.type === 3);
        }
      } else if (layer.type === "symbol") {
        const text = labelText(layer, id.z, feature);
        if (!text) continue;
        const stack = fontStackOf(layer, id.z, feature);
        const sortKey = Number(layer.layout["symbol-sort-key"].at(id.z, feature) ?? 0) || 0;
        const rank = Number(vt.properties.rank ?? 0) || 0;
        const base = {
          tile: `${id.z}/${id.x}/${id.y}`,
          tileZoom: id.z,
          tileX: id.x,
          tileY: id.y,
          layer,
          sortKey,
          rank,
          text,
          stack,
          feature,
        };
        const placement = layer.layout["symbol-placement"].at(id.z, feature);
        for (const raw of vt.loadGeometry() as XY[][]) {
          const part = raw.map((p) => ({ x: Math.round(p.x * q), y: Math.round(p.y * q) }));
          if (placement === "point" || vt.type === 1) {
            // A point's every point; a line's first, as MapLibre places a
            // point label on a line (an area's would be at its middle: none
            // of the styles have one).
            if (vt.type === 3) continue;
            for (const point of vt.type === 1 ? part : part.slice(0, 1)) {
              if (point.x < 0 || point.y < 0 || point.x >= extent || point.y >= extent) continue;
              candidates.push({ ...base, extent, sequence: sequenceBase + sequence++, anchor: point });
            }
          } else if (part.length > 1) {
            const mid = part[Math.floor(part.length / 2)];
            if (mid.x < 0 || mid.y < 0 || mid.x >= extent || mid.y >= extent) continue;
            candidates.push({ ...base, extent, sequence: sequenceBase + sequence++, line: part });
          }
        }
      }
    }
  }
  return { id, extent, fills, lines, roads: roadsOf(id, tile, extent) };
}

/** The zoom (MapLibre's) from which plates go up: road-style.ts's `farthest`, a step out. */
const roadsFrom = 4;
const numberedClasses = new Set(["motorway", "trunk", "primary", "secondary"]);

/** A tile's numbered roads, by number and class, their pieces' lines joined in one entry. */
function roadsOf(id: TileId, tile: VectorTile, extent: number): TileGeometry["roads"] {
  const source = tile.layers.transportation_name;
  if (!source || id.z < roadsFrom) return [];
  const q = extent / source.extent;
  const byRoad = new Map<string, TileGeometry["roads"][number]>();
  for (let i = 0; i < source.length; i++) {
    const feature = source.feature(i);
    const { ref, class: roadClass, route_1_network: network } = feature.properties;
    if (ref === undefined || typeof roadClass !== "string" || !numberedClasses.has(roadClass) || feature.type !== 2) continue;
    const key = `${ref}|${roadClass}|${network ?? ""}`;
    let road = byRoad.get(key);
    if (!road) byRoad.set(key, (road = { ref: String(ref), class: roadClass, ...(typeof network === "string" && { network }), lines: [] }));
    for (const part of feature.loadGeometry() as XY[][]) road.lines.push(part.flatMap((p) => [Math.round(p.x * q), Math.round(p.y * q)]));
  }
  return [...byRoad.values()];
}

/** Where a label goes in the tile's header, in its order of importance (lower first) for the map placing it. */
export type LabelOrder = (candidate: Candidate) => number;

/**
 * A tile file: its fills and lines in their batches' order, and its labels'
 * glyphs at each step. Placed at bake time, a step's labels are those shown
 * there; laid out for the map to place (`order` given), they're every one,
 * each with its importance.
 */
export function writeTile(
  geometry: TileGeometry,
  steps: { zoom: number; placed: Placed[] }[],
  batches: BatchTable,
  order?: LabelOrder,
) {
  const defs = batches.batches;
  const payload: number[] = [];
  const stream = (write: (out: StreamWriter) => void) => {
    const out = new StreamWriter();
    write(out);
    const at = payload.length;
    for (const byte of out.bytes) payload.push(byte);
    return { at, length: out.bytes.length };
  };
  const byOrder = (ids: Iterable<number>) => [...ids].sort((a, b) => defs[a].order - defs[b].order);
  const fills: TileHeader["fills"] = byOrder(geometry.fills.keys()).map((batch) => {
    const { vertices, indices } = geometry.fills.get(batch)!;
    return {
      batch,
      ...stream((out) => {
        out.uint(vertices.length / 2);
        out.uint(indices.length);
        let x = 0;
        let y = 0;
        for (let i = 0; i < vertices.length; i += 2) {
          out.int(vertices[i] - x);
          out.int(vertices[i + 1] - y);
          x = vertices[i];
          y = vertices[i + 1];
        }
        let last = 0;
        for (const index of indices) {
          out.int(index - last);
          last = index;
        }
      }),
    };
  });
  const lines: TileHeader["lines"] = byOrder(geometry.lines.keys()).map((batch) => {
    const { points, closed } = geometry.lines.get(batch)!;
    return {
      batch,
      ...stream((out) => {
        out.uint(points.length);
        let x = 0;
        let y = 0;
        for (const [p, line] of points.entries()) {
          out.uint((line.length / 2) * 2 + (closed[p] ? 1 : 0));
          for (let i = 0; i < line.length; i += 2) {
            out.int(line[i] - x);
            out.int(line[i + 1] - y);
            x = line[i];
            y = line[i + 1];
          }
        }
      }),
    };
  });
  // Labels: each placed label's glyphs, by layer, at each step.
  const labels: TileHeader["labels"] = [];
  const labelIndex = new Map<Candidate, number>();
  const headerSteps: TileHeader["steps"] = steps.map((step) => {
    const byBatch = new Map<number, Placed[]>();
    for (const placed of step.placed) {
      const batch = batches.ofText(placed.candidate.layer);
      byBatch.set(batch, [...(byBatch.get(batch) ?? []), placed]);
    }
    const placedOut: number[] = [];
    const texts = byOrder(byBatch.keys()).map((batch) => {
      const list = byBatch.get(batch)!;
      return {
        batch,
        ...stream((out) => {
          out.uint(list.reduce((sum, placed) => sum + placed.glyphs.length, 0));
          let ax = 0;
          let ay = 0;
          for (const placed of list) {
            let label = labelIndex.get(placed.candidate);
            if (label === undefined) {
              label = labels.length;
              labelIndex.set(placed.candidate, label);
              labels.push({
                name: placed.candidate.text,
                layer: placed.candidate.layer.id,
                x: placed.anchor.x,
                y: placed.anchor.y,
                ...(order && { order: order(placed.candidate) }),
              });
            }
            const others = placed.others ?? [];
            placedOut.push(
              label,
              ...placed.box.map((v) => Math.round(v * 10) / 10),
              others.length,
              ...others.flatMap((other) => [...other.shift, ...other.box].map((v) => Math.round(v * 10) / 10)),
            );
            for (const glyph of placed.glyphs) {
              out.uint(label);
              out.int(glyph.anchor.x - ax);
              out.int(glyph.anchor.y - ay);
              ax = glyph.anchor.x;
              ay = glyph.anchor.y;
              for (const corner of glyph.corners) {
                out.int(Math.round(corner[0] * offsetScale));
                out.int(Math.round(corner[1] * offsetScale));
              }
              out.uint(glyph.tex.x);
              out.uint(glyph.tex.y);
              out.uint(glyph.tex.w);
              out.uint(glyph.tex.h);
            }
          }
        }),
      };
    });
    return { zoom: step.zoom, texts, placed: placedOut };
  });
  const header: TileHeader = {
    z: geometry.id.z,
    x: geometry.id.x,
    y: geometry.id.y,
    extent: geometry.extent,
    fills,
    lines,
    steps: headerSteps,
    labels,
    ...(order && { placeInView: true }),
    ...(geometry.roads.length && { roads: geometry.roads }),
  };
  return writeTileFile(header, payload);
}
