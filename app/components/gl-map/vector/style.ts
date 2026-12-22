/**
 * A base map style as the bake and the tile worker read it: each layer's
 * filter and properties compiled once (MapLibre's own style-spec code),
 * evaluated per feature at a zoom.
 */
import {
  featureFilter,
  type LayerSpecification,
  latest,
  normalizePropertyExpression,
  type StylePropertySpecification,
} from "@maplibre/maplibre-gl-style-spec";

/** A feature as expressions read it: its kind (1 point, 2 line, 3 polygon), id and properties. */
export type EvalFeature = { type: 1 | 2 | 3; id?: number; properties: Record<string, unknown> };

export type Property = {
  /** Its value at a zoom, for a feature where it depends on one. */
  at: (zoom: number, feature?: EvalFeature) => unknown;
  featureDependent: boolean;
  /**
   * What of a feature it reads: its properties by name, `$type` its kind,
   * `$id` its id; null where that can't be told (a name worked out, all its
   * properties at once, its state).
   */
  reads: string[] | null;
};

/** What of a feature a property's value (an expression, or a legacy function) reads; null where that can't be told. */
function readsOf(value: unknown): string[] | null {
  const reads = new Set<string>();
  let known = true;
  const walk = (node: unknown) => {
    if (!known || node === null || typeof node !== "object") return;
    if (!Array.isArray(node)) {
      // A legacy function, by a property's value; its stops.
      const fn = node as { property?: unknown; stops?: unknown };
      if (typeof fn.property === "string") reads.add(fn.property);
      if (fn.stops) walk(fn.stops);
      return;
    }
    const [op, ...args] = node;
    if (op === "get" || op === "has") {
      if (args.length === 1 && typeof args[0] === "string") reads.add(args[0]);
      else known = false;
      return;
    }
    if (op === "geometry-type") reads.add("$type");
    else if (op === "id") reads.add("$id");
    else if (op === "properties" || op === "feature-state") known = false;
    for (const arg of args) walk(arg);
  };
  walk(value);
  return known ? [...reads] : null;
}

/**
 * What of a feature a filter reads. A filter in the style-spec's older form
 * (`["==", "class", "path"]`) names properties where an expression has
 * values, so one that may be in it isn't told.
 */
function filterReads(filter: unknown): string[] | null {
  const older = (node: unknown): boolean => {
    if (!Array.isArray(node)) return false;
    const [op, first] = node;
    if (/^(==|!=|<|>|<=|>=|in|!in|!has|none)$/.test(String(op)) && typeof first === "string") return true;
    return /^(all|any|none|!)$/.test(String(op)) && node.slice(1).some(older);
  };
  return older(filter) ? null : readsOf(filter);
}

export type CompiledLayer = {
  id: string;
  index: number;
  type: LayerSpecification["type"];
  source?: string;
  sourceLayer?: string;
  minzoom: number;
  maxzoom: number;
  filter: (zoom: number, feature: EvalFeature) => boolean;
  /** What of a feature its filter reads (as `Property.reads`). */
  filterReads: string[] | null;
  layout: Record<string, Property>;
  paint: Record<string, Property>;
  raw: LayerSpecification;
};

const specs = latest as unknown as Record<string, Record<string, StylePropertySpecification>>;

function compileProperty(value: unknown, spec: StylePropertySpecification): Property {
  const expression = normalizePropertyExpression(value as never, spec) as unknown as {
    kind: "constant" | "source" | "camera" | "composite";
    evaluate: (globals: { zoom: number }, feature?: unknown) => unknown;
  };
  const featureDependent = expression.kind === "source" || expression.kind === "composite";
  // One value a zoom, asked for by thousands of features at the same few.
  const atZoom = new Map<number, unknown>();
  return {
    at: featureDependent
      ? (zoom, feature) => expression.evaluate({ zoom }, feature)
      : (zoom) => {
          const key = expression.kind === "constant" ? 0 : zoom;
          let known = atZoom.get(key);
          if (known === undefined) atZoom.set(key, (known = expression.evaluate({ zoom })));
          return known;
        },
    featureDependent,
    reads: readsOf(value),
  };
}

function compileGroup(type: string, group: "layout" | "paint", values: Record<string, unknown> = {}) {
  const spec = specs[`${group}_${type}`] ?? {};
  const out: Record<string, Property> = {};
  // Every property, set or not: unset ones take the spec's default.
  for (const [name, propertySpec] of Object.entries(spec)) {
    if (name === "visibility") continue;
    out[name] = compileProperty(values[name] ?? propertySpec.default, propertySpec);
  }
  return out;
}

/** A style's layers compiled, each keeping its place in the style (`index`). */
export function compileStyle(layers: LayerSpecification[]): CompiledLayer[] {
  return layers.map((layer, index) => {
    const filter = "filter" in layer && layer.filter ? featureFilter(layer.filter) : null;
    return {
      id: layer.id,
      index,
      type: layer.type,
      source: "source" in layer ? layer.source : undefined,
      sourceLayer: "source-layer" in layer ? layer["source-layer"] : undefined,
      minzoom: layer.minzoom ?? 0,
      maxzoom: layer.maxzoom ?? 24,
      filter: filter ? (zoom, feature) => filter.filter({ zoom }, feature as never) : () => true,
      filterReads: filter && "filter" in layer ? filterReads(layer.filter) : [],
      layout: compileGroup(layer.type, "layout", ("layout" in layer ? layer.layout : {}) as Record<string, unknown>),
      paint: compileGroup(layer.type, "paint", ("paint" in layer ? layer.paint : {}) as Record<string, unknown>),
      raw: layer,
    };
  });
}

/** A colour, as the style-spec evaluates one, as RGBA from 0 to 1, alpha not multiplied in. */
export function rgba(value: unknown): [number, number, number, number] {
  const color = value as { r: number; g: number; b: number; a: number };
  // style-spec's Color is premultiplied.
  const a = color.a;
  return a === 0 ? [0, 0, 0, 0] : [color.r / a, color.g / a, color.b / a, a];
}

/**
 * The layers drawn from the base map's vector tiles: its fills in a colour
 * (not a sprite's pattern), its lines, and its labels with text (none of
 * the map's own sources, its road signs or the projects' marks).
 */
export function isVectorLayer(layer: CompiledLayer) {
  const raw = layer.raw as { layout?: object; paint?: object };
  if (layer.type === "background") return true;
  if (layer.source !== "openmaptiles" && layer.source !== "openmaptiles-places") return false;
  if (layer.type === "fill") return !("fill-pattern" in (raw.paint ?? {}));
  if (layer.type === "symbol") return "text-field" in (raw.layout ?? {});
  return layer.type === "line";
}
