/**
 * One vector tile made into the map's own: its features drawn as the style
 * says (`tileGeometry`): polygons triangulated, lines simplified, labels
 * gathered for shaping. Then, its labels laid out at each half zoom step,
 * either written as a tile file (`writeTile`, app/lib/baked-tiles.ts), as
 * the bake makes the overview's, or built for the GPU as it stands
 * (`buildTile`), as the tile worker makes the street map's.
 */
import { type BatchDef, type DecodedTile, offsetScale, StreamWriter, TileBuilder, type TileHeader, writeTileFile } from "../../../lib/baked-tiles";
import { writeTriangles } from "../../../lib/triangles";
import type { BatchTable } from "./batches";
import { quantize, simplify, triangulate, type XY } from "./geometry";
import { type Candidate, eachLetter, fontStackOf, labelText, type Placed } from "./labels";
import { type Part, partsOf, readVectorTile, type SourceFeature, type SourceLayer } from "./mvt";
import type { CompiledLayer } from "./style";

export type TileId = { z: number; x: number; y: number };

export type TileGeometry = {
  id: TileId;
  extent: number;
  /** Its numbered roads, for their plates (`TileHeader.roads`). */
  roads: NonNullable<TileHeader["roads"]>;
  /** Each batch's polygons, triangulated: vertices and indices into them. */
  fills: Map<number, { vertices: number[]; indices: number[] }>;
  /** Each batch's lines: their points, and whether each closes on itself. */
  lines: Map<number, { points: Part[]; closed: boolean[] }>;
};

/** Lines and outlines keep their points to within a little under half a tile unit. */
const tolerance = 0.45;

/**
 * What the style's layers read of a source layer's features, and what came
 * of features alike in it (by the layer and the zoom): the batch each layer
 * draws them in, or -1 where its filter leaves them out.
 */
type Verdicts = { reads: string[] | null; byKey: Map<string, number>; drawn: Map<string, number[]> };
const verdictsOf = new WeakMap<BatchTable, Map<string, Verdicts>>();

function verdictsFor(batches: BatchTable, name: string, layers: readonly CompiledLayer[]) {
  let known = verdictsOf.get(batches);
  if (!known) verdictsOf.set(batches, (known = new Map()));
  let own = known.get(name);
  if (!own) {
    const reads = layers.map((layer) => batches.readsOf(layer));
    known.set(name, (own = { reads: reads.every((read) => read) ? [...new Set(["$type", ...(reads.flat() as string[])])] : null, byKey: new Map(), drawn: new Map() }));
  }
  return own;
}

function grouped<K, T>(items: readonly T[], keyOf: (item: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/** A source layer's features, each one's geometry read once for all the layers that draw it. */
class Source {
  private shapes: (Part[] | undefined)[] = [];
  private kinds: number[] = [];
  private q: number;

  constructor(
    readonly layer: SourceLayer,
    private verdicts: Verdicts,
    private batches: BatchTable,
    private zoom: number,
    extent: number,
  ) {
    this.q = extent / layer.extent;
    const { reads, byKey } = verdicts;
    if (reads)
      for (const feature of layer.features) {
        let key = "";
        for (const read of reads) {
          const value = read === "$type" ? feature.type : read === "$id" ? feature.id : feature.properties[read];
          // A number and its digits as text read alike otherwise.
          key += value === undefined ? "|" : typeof value === "string" ? `|"${value}` : `|${String(value)}`;
        }
        let kind = byKey.get(key);
        if (kind === undefined) byKey.set(key, (kind = byKey.size));
        this.kinds.push(kind);
      }
  }

  /** The batch a layer draws each feature in (0 for its labels, which have the layer's), or -1. */
  drawnBy(layer: CompiledLayer): (index: number) => number {
    const work = (feature: SourceFeature) => {
      // Polygons fill; they and lines are drawn as lines.
      if ((layer.type === "fill" && feature.type !== 3) || (layer.type === "line" && feature.type === 1)) return -1;
      if (!layer.filter(this.zoom, feature)) return -1;
      return layer.type === "symbol" ? 0 : this.batches.of(layer, feature);
    };
    if (!this.verdicts.reads) return (index) => work(this.layer.features[index]);
    const key = `${layer.index}|${this.zoom}`;
    let drawn = this.verdicts.drawn.get(key);
    if (!drawn) this.verdicts.drawn.set(key, (drawn = []));
    return (index) => (drawn[this.kinds[index]] ??= work(this.layer.features[index]));
  }

  /** A feature's shape in the tile's units, simplified. */
  shape(index: number) {
    return (this.shapes[index] ??= partsOf(this.layer, this.layer.features[index]).map((part) => simplify(quantize(part, this.q), tolerance)));
  }

  /** A feature's points in the tile's units, all of them, as labels are placed on. */
  points(index: number): XY[][] {
    return partsOf(this.layer, this.layer.features[index]).map((part) => {
      const out: XY[] = [];
      for (let i = 0; i < part.length; i += 2) out.push({ x: Math.round(part[i] * this.q), y: Math.round(part[i + 1] * this.q) });
      return out;
    });
  }
}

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
  bytes: Uint8Array,
  layers: readonly CompiledLayer[],
  batches: BatchTable,
  extent: number,
  candidates: Candidate[],
  sequenceBase: number,
  deepest = false,
): TileGeometry {
  const fills: TileGeometry["fills"] = new Map();
  const lines: TileGeometry["lines"] = new Map();
  const bySource = grouped(
    layers.filter((layer) => layer.type !== "background"),
    (layer) => layer.sourceLayer!,
  );
  const tile = readVectorTile(bytes, new Set([...bySource.keys(), roadNames]));
  const sources = new Map<string, Source>();
  for (const [name, drawing] of bySource) {
    const layer = tile.get(name);
    if (layer) sources.set(name, new Source(layer, verdictsFor(batches, name, drawing), batches, id.z, extent));
  }
  let sequence = 0;
  for (const layer of layers) {
    if (layer.type === "background") continue;
    if ((!deepest && id.z < Math.floor(layer.minzoom)) || id.z >= layer.maxzoom) continue;
    const source = sources.get(layer.sourceLayer!);
    if (!source) continue;
    const drawnBy = source.drawnBy(layer);
    for (const [index, feature] of source.layer.features.entries()) {
      const batch = drawnBy(index);
      if (batch < 0) continue;
      if (layer.type === "fill") {
        let buffer = fills.get(batch);
        if (!buffer) fills.set(batch, (buffer = { vertices: [], indices: [] }));
        triangulate(buffer, source.shape(index));
      } else if (layer.type === "line") {
        let buffer = lines.get(batch);
        if (!buffer) lines.set(batch, (buffer = { points: [], closed: [] }));
        for (const part of source.shape(index)) {
          if (part.length < 4) continue;
          buffer.points.push(part);
          buffer.closed.push(feature.type === 3);
        }
      } else if (layer.type === "symbol") {
        const text = labelText(layer, id.z, feature);
        if (!text) continue;
        const base = {
          tile: `${id.z}/${id.x}/${id.y}`,
          tileZoom: id.z,
          tileX: id.x,
          tileY: id.y,
          layer,
          sortKey: Number(layer.layout["symbol-sort-key"].at(id.z, feature) ?? 0) || 0,
          rank: Number(feature.properties.rank ?? 0) || 0,
          text,
          stack: fontStackOf(layer, id.z, feature),
          feature,
        };
        const placement = layer.layout["symbol-placement"].at(id.z, feature);
        for (const part of source.points(index)) {
          if (placement === "point" || feature.type === 1) {
            // A point's every point; a line's first, as MapLibre places a
            // point label on a line (an area's would be at its middle: none
            // of the styles have one).
            if (feature.type === 3) continue;
            for (const point of feature.type === 1 ? part : part.slice(0, 1)) {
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
  return { id, extent, fills, lines, roads: roadsOf(id, tile.get(roadNames), extent) };
}

/** The source layer the roads' numbers are in. */
const roadNames = "transportation_name";
/** The zoom (MapLibre's) from which plates go up: road-style.ts's `farthest`, a step out. */
const roadsFrom = 4;
const numberedClasses = new Set(["motorway", "trunk", "primary", "secondary"]);

/** A tile's numbered roads, by number and class, their pieces' lines joined in one entry. */
function roadsOf(id: TileId, source: SourceLayer | undefined, extent: number): TileGeometry["roads"] {
  if (!source || id.z < roadsFrom) return [];
  const q = extent / source.extent;
  const byRoad = new Map<string, TileGeometry["roads"][number]>();
  for (const feature of source.features) {
    const { ref, class: roadClass, route_1_network: network } = feature.properties;
    if (ref === undefined || typeof roadClass !== "string" || !numberedClasses.has(roadClass) || feature.type !== 2) continue;
    const key = `${ref}|${roadClass}|${network ?? ""}`;
    let road = byRoad.get(key);
    if (!road) byRoad.set(key, (road = { ref: String(ref), class: roadClass, ...(typeof network === "string" && { network }), lines: [] }));
    for (const part of partsOf(source, feature)) road.lines.push(part.map((value) => Math.round(value * q)));
  }
  return [...byRoad.values()];
}

/** Where a label goes in the tile's header, in its order of importance (lower first) for the map placing it. */
export type LabelOrder = (candidate: Candidate) => number;

export type TileStep = { zoom: number; placed: Placed[] };

const byOrder = (ids: Iterable<number>, defs: readonly BatchDef[]) => [...ids].sort((a, b) => defs[a].order - defs[b].order);
const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * A tile's labels as its header says them, and each step's by batch, in the
 * order they draw. Placed at bake time, a step's labels are those shown
 * there; laid out for the map to place (`order` given), they're every one,
 * each with its importance.
 */
function layOut(steps: TileStep[], batches: BatchTable, order?: LabelOrder) {
  const labels: TileHeader["labels"] = [];
  const labelIndex = new Map<Candidate, number>();
  const laid = steps.map((step) => {
    const byBatch = grouped(step.placed, (placed) => batches.ofText(placed.candidate.layer));
    const texts = byOrder(byBatch.keys(), batches.batches).map((batch) => ({ batch, placed: byBatch.get(batch)! }));
    const placed: number[] = [];
    for (const text of texts)
      for (const { candidate, anchor, box, others = [] } of text.placed) {
        let label = labelIndex.get(candidate);
        if (label === undefined) {
          label = labels.length;
          labelIndex.set(candidate, label);
          labels.push({ name: candidate.text, layer: candidate.layer.id, x: anchor.x, y: anchor.y, ...(order && { order: order(candidate) }) });
        }
        placed.push(label, tenth(box[0]), tenth(box[1]), tenth(box[2]), tenth(box[3]), others.length);
        for (const { shift, box: other } of others) placed.push(tenth(shift[0]), tenth(shift[1]), tenth(other[0]), tenth(other[1]), tenth(other[2]), tenth(other[3]));
      }
    return { zoom: step.zoom, texts, placed };
  });
  return { labels, labelIndex, steps: laid };
}

const headerOf = (geometry: TileGeometry, parts: Pick<TileHeader, "fills" | "lines" | "steps" | "labels">, order?: LabelOrder): TileHeader => ({
  z: geometry.id.z,
  x: geometry.id.x,
  y: geometry.id.y,
  extent: geometry.extent,
  ...parts,
  ...(order && { placeInView: true }),
  ...(geometry.roads.length && { roads: geometry.roads }),
});

/** A tile built for the GPU, with its labels at each step laid out for the map to place (`order`). */
export function buildTile(geometry: TileGeometry, steps: TileStep[], batches: BatchTable, order: LabelOrder): DecodedTile {
  const defs = batches.batches;
  const { labels, labelIndex, steps: laid } = layOut(steps, batches, order);
  const tile = new TileBuilder(defs, geometry.id.z);
  for (const batch of byOrder(geometry.fills.keys(), defs)) {
    const { vertices, indices } = geometry.fills.get(batch)!;
    tile.fill(batch, vertices, vertices.length, indices, indices.length);
  }
  for (const batch of byOrder(geometry.lines.keys(), defs)) {
    const { points, closed } = geometry.lines.get(batch)!;
    tile.lines(batch, (line) => points.forEach((part, i) => line(part, part.length, closed[i])));
  }
  for (const { texts } of laid)
    tile.step(
      texts.map(({ batch, placed }) => ({
        batch,
        add: (letter) => {
          for (const label of placed) {
            const index = labelIndex.get(label.candidate)!;
            eachLetter(label, offsetScale, (ax, ay, x0, y0, x1, y1, x2, y2, x3, y3, tex) =>
              letter(index, ax, ay, x0, y0, x1, y1, x2, y2, x3, y3, tex.x, tex.y, tex.w, tex.h),
            );
          }
        },
      })),
    );
  return tile.done(headerOf(geometry, { fills: [], lines: [], labels, steps: laid.map(({ zoom, placed }) => ({ zoom, texts: [], placed })) }, order));
}

/** A letter by its place in the atlas, for the number it has among them all (`Manifest.letters`). */
export const letterKey = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => `${x},${y},${w},${h}`;

/** A tile file: its fills and lines in their batches' order, and its labels' letters at each step, by their number (`letterKey`). */
export function writeTile(geometry: TileGeometry, steps: TileStep[], batches: BatchTable, letters: ReadonlyMap<string, number>) {
  const defs = batches.batches;
  const out = new StreamWriter();
  const stream = (write: () => void) => {
    const at = out.bytes.length;
    write();
    return { at, length: out.bytes.length - at };
  };
  const fills: TileHeader["fills"] = byOrder(geometry.fills.keys(), defs).map((batch) => {
    const { vertices, indices } = geometry.fills.get(batch)!;
    return {
      batch,
      ...stream(() => {
        out.uint(vertices.length / 2);
        let x = 0;
        let y = 0;
        for (let i = 0; i < vertices.length; i += 2) {
          out.int(vertices[i] - x);
          out.int(vertices[i + 1] - y);
          x = vertices[i];
          y = vertices[i + 1];
        }
        writeTriangles(indices, (value) => out.uint(value));
      }),
    };
  });
  const lines: TileHeader["lines"] = byOrder(geometry.lines.keys(), defs).map((batch) => {
    const { points, closed } = geometry.lines.get(batch)!;
    return {
      batch,
      ...stream(() => {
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
  const { labels, labelIndex, steps: laid } = layOut(steps, batches);
  const headerSteps: TileHeader["steps"] = laid.map(({ zoom, texts, placed }) => ({
    zoom,
    texts: texts.map(({ batch, placed: list }) => ({
      batch,
      ...stream(() => {
        out.uint(list.length);
        let lastX = 0;
        let lastY = 0;
        const anchor = (ax: number, ay: number) => {
          out.int(ax - lastX);
          out.int(ay - lastY);
          lastX = ax;
          lastY = ay;
        };
        for (const label of list) {
          type Written = { ax: number; ay: number; corners: number[]; tex: Parameters<typeof letterKey>[0] };
          const own: Written[] = [];
          eachLetter(label, offsetScale, (ax, ay, x0, y0, x1, y1, x2, y2, x3, y3, tex) => own.push({ ax, ay, corners: [x0, y0, x1, y1, x2, y2, x3, y3], tex }));
          // Upright: its letters at one anchor, each as large as it lies in the atlas.
          const upright = own.every(({ ax, ay, corners: [x0, y0, ...rest], tex }) => {
            const [right, bottom] = [x0 + tex.w * offsetScale, y0 + tex.h * offsetScale];
            return ax === own[0].ax && ay === own[0].ay && rest.join() === [right, y0, x0, bottom, right, bottom].join();
          });
          out.uint(labelIndex.get(label.candidate)!);
          out.uint(own.length * 2 + (upright ? 1 : 0));
          let x = 0;
          let y = 0;
          for (const [i, { ax, ay, corners, tex }] of own.entries()) {
            if (!upright || !i) anchor(ax, ay);
            out.uint(letters.get(letterKey(tex))!);
            if (!upright) {
              for (const value of corners) out.int(value);
              continue;
            }
            out.int(corners[0] - x);
            out.int(corners[1] - y);
            x = corners[0];
            y = corners[1];
          }
        }
      }),
    })),
    placed,
  }));
  return writeTileFile(headerOf(geometry, { fills, lines, steps: headerSteps, labels }), out.bytes);
}
