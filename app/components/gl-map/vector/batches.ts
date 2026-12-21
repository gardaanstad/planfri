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
   * Batches found before, by the layer and what of the feature its paint
   * reads: working a feature's batch out samples its paint at every zoom in
   * both tones, the tile worker's costliest work, and a tile's roads share a
   * handful of classes.
   */
  private found = new Map<string, number>();
  /** Per layer: what of a feature its dependent paint reads, in either tone, or null where that can't be told. */
  private readsByLayer = new Map<number, string[] | null>();

  private readsOf(layer: CompiledLayer, names: string[]) {
    if (this.readsByLayer.has(layer.index)) return this.readsByLayer.get(layer.index)!;
    const reads = new Set<string>();
    let known = true;
    for (const tone of ["light", "dark"] as const) {
      const own = this.styles[tone][layer.index];
      for (const name of names) {
        const property = own.paint[name] ?? own.layout[name];
        if (!property?.featureDependent) continue;
        if (!property.reads) known = false;
        else for (const read of property.reads) reads.add(read);
      }
    }
    const result = known ? [...reads].sort() : null;
    this.readsByLayer.set(layer.index, result);
    return result;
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
    const reads = feature && dependent.length ? this.readsOf(layer, names) : null;
    const quick =
      feature &&
      reads &&
      `${layer.index}|${sortKey}|${JSON.stringify(reads.map((read) => (read === "$type" ? feature.type : read === "$id" ? feature.id : feature.properties[read])))}`;
    if (quick) {
      const known = this.found.get(quick);
      if (known !== undefined) return known;
    }
    const key = [
      layer.id,
      sortKey,
      ...dependent.flatMap((name) => tones.map((tone) => JSON.stringify(sampled(own(tone), name, feature, groupOf(own(tone), name))))),
    ].join("|");
    let id = this.ids.get(key);
    if (quick && id !== undefined) this.found.set(quick, id);
    if (id !== undefined) return id;
    id = this.batches.length;
    if (quick) this.found.set(quick, id);
    this.ids.set(key, id);
    const paint = Object.fromEntries(
      tones.map((tone) => [tone, Object.fromEntries(names.map((name) => [name, sampled(own(tone), name, feature, groupOf(own(tone), name))]))]),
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
