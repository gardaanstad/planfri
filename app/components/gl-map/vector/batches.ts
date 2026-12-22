/**
 * What draws alike (app/lib/baked-tiles.ts's `BatchDef`): a style layer, or
 * the part of one whose features share their paint, with its paint sampled
 * across zooms for both tones. Made as features come, at bake time and in
 * the tile worker alike: a feature whose paint depends on it (a road's
 * colour by its class) goes in the batch of the features painted the same.
 */
import { type BatchDef, maxSampledZoom, samplesPerZoom, type Tone } from "../../../lib/baked-tiles";
import { type CompiledLayer, type EvalFeature, rgba } from "./style";

const paintNames: Record<string, string[]> = {
  background: ["background-color", "background-opacity"],
  fill: ["fill-color", "fill-opacity"],
  line: ["line-color", "line-opacity", "line-width", "line-blur", "line-gap-width"],
  symbol: ["text-color", "text-opacity", "text-halo-color", "text-halo-width", "text-halo-blur"],
};

/** Samples alike at every zoom as one, which reads the same (baked-tiles.ts's `sampleAt`): most are, and the manifest was four fifths them. */
const shortest = (values: number[] | number[][]) => (values.every((value) => String(value) === String(values[0])) ? (values.slice(0, 1) as typeof values) : values);

/** A property's values at each sample (`samplesPerZoom` a zoom), for a feature where they depend on one. */
function sampled(layer: CompiledLayer, name: string, feature: EvalFeature | undefined, group: "paint" | "layout" = "paint") {
  const property = layer[group][name];
  const out: (number | number[])[] = [];
  for (let i = 0; i <= maxSampledZoom * samplesPerZoom; i++) {
    const value = property.at(i / samplesPerZoom, feature);
    out.push(typeof value === "number" ? Math.round(value * 1000) / 1000 : rgba(value).map((c) => Math.round(c * 1000) / 1000));
  }
  return out as number[] | number[][];
}

export class BatchTable {
  readonly batches: BatchDef[] = [];
  private ids = new Map<string, number>();

  /** The style's layers in each tone: the same layers, in the same order. */
  constructor(private styles: Record<Tone, CompiledLayer[]>) {}

  /**
   * What of a feature decides whether a layer draws it, and in which batch:
   * what its filter, its paint (in either tone) and its order read, or null
   * where that can't be told. Features alike in it draw alike, so that's
   * worked out once for them all (tile.ts): it samples the paint at every
   * zoom in both tones, and a tile's thousands of roads share a handful of
   * classes.
   */
  readsOf(layer: CompiledLayer) {
    const reads = new Set<string>(layer.filterReads);
    let known = layer.filterReads !== null;
    const names = [...(paintNames[layer.type] ?? []), `${layer.type}-sort-key`];
    for (const tone of ["light", "dark"] as const) {
      const own = this.styles[tone][layer.index];
      for (const name of names) {
        const property = own.paint[name] ?? own.layout[name];
        if (!property?.featureDependent) continue;
        if (!property.reads) known = false;
        else for (const read of property.reads) reads.add(read);
      }
    }
    return known ? [...reads].sort() : null;
  }

  /** The batch a feature draws in: its layer's, or one of its paint's where that depends on features. */
  of(layer: CompiledLayer, feature: EvalFeature | undefined) {
    const tones: Tone[] = ["light", "dark"];
    const own = (tone: Tone) => this.styles[tone][layer.index];
    const kind = layer.type === "symbol" ? "text" : (layer.type as "background" | "fill" | "line");
    const names = [...(paintNames[layer.type] ?? []), ...(layer.type === "symbol" ? ["text-size"] : [])];
    const groupOf = (of: CompiledLayer, name: string) => (name in of.paint ? "paint" : "layout");
    const dependent = feature ? names.filter((name) => (layer.paint[name] ?? layer.layout[name])?.featureDependent) : [];
    const sortProperty = layer.layout[layer.type === "line" ? "line-sort-key" : "fill-sort-key"];
    const sortKey = feature && sortProperty?.featureDependent ? Number(sortProperty.at(layer.minzoom, feature) ?? 0) : 0;
    const key = [
      layer.id,
      sortKey,
      ...dependent.flatMap((name) => tones.map((tone) => JSON.stringify(sampled(own(tone), name, feature, groupOf(own(tone), name))))),
    ].join("|");
    let id = this.ids.get(key);
    if (id !== undefined) return id;
    id = this.batches.length;
    this.ids.set(key, id);
    const paint = Object.fromEntries(
      tones.map((tone) => [tone, Object.fromEntries(names.map((name) => [name, shortest(sampled(own(tone), name, feature, groupOf(own(tone), name)))]))]),
    ) as BatchDef["paint"];
    const dashes = layer.type === "line" ? (layer.paint["line-dasharray"]?.at(layer.minzoom) as number[] | undefined) : undefined;
    const lineLayout =
      layer.type === "line"
        ? {
            join: layer.layout["line-join"].at(layer.minzoom, feature) as BatchDef["join"],
            cap: layer.layout["line-cap"].at(layer.minzoom, feature) as BatchDef["cap"],
            miterLimit: layer.layout["line-miter-limit"].at(layer.minzoom, feature) as number,
          }
        : {};
    this.batches.push({
      layer: layer.id,
      kind,
      // Sort keys stay within a layer.
      order: layer.index * 1000 + Math.max(-500, Math.min(499, sortKey)),
      paint,
      ...(dashes && dashes.length > 1 && { dashes }),
      ...lineLayout,
      minzoom: layer.minzoom,
      maxzoom: layer.maxzoom,
    });
    return id;
  }

  /** A text layer's batch: its paint, whatever the feature. */
  private texts = new Map<CompiledLayer, number>();
  ofText(layer: CompiledLayer) {
    let id = this.texts.get(layer);
    if (id === undefined) this.texts.set(layer, (id = this.of(layer, undefined)));
    return id;
  }
}
