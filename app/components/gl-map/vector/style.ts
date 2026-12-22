/**
 * A base map style as the bake and the tile worker read it: each layer's
 * filter and properties compiled once, evaluated per feature at a zoom.
 *
 * They read it as the bake writes it (scripts/bake/style.ts), which has
 * MapLibre's own style-spec code check it, give what's unset its default and
 * read the colours. What's left is the few expressions the style is made
 * of, evaluated here as that code evaluates them: with it, the tile worker
 * was three times the bytes, for every visitor, and as slow to start.
 */

/** A feature as expressions read it: its kind (1 point, 2 line, 3 polygon), id and properties. */
export type EvalFeature = { type: 1 | 2 | 3; id?: number; properties: Record<string, unknown> };

/** A value or an expression as the bake writes it: a colour as red, green, blue (multiplied by alpha) and alpha, 0 to 1; a list, or a set of anchors, as a `value`. */
export type Written = string | number | boolean | null | { rgba: number[] } | { value: unknown } | Written[];
type Group = Record<string, Written>;

/** A layer as the bake writes it: what the renderer reads of it, but for what's at its default. */
export type WrittenLayer = {
  id: string;
  /** Its place in the style. */
  index: number;
  type: string;
  sourceLayer?: string;
  minzoom: number;
  maxzoom: number;
  /** Drawn from the base map's vector tiles (scripts/bake/style.ts). */
  vector: boolean;
  filter?: Written;
  layout: Group;
  paint: Group;
};
/** A style's layers, and what their properties are where a layer doesn't say, by its type. */
export type WrittenStyle = { layers: WrittenLayer[]; defaults: Record<string, { layout: Group; paint: Group }> };

export type Property = {
  /** Its value at a zoom, for a feature where it depends on one; null for none. */
  at: (zoom: number, feature?: EvalFeature) => unknown;
  featureDependent: boolean;
  /** What of a feature it reads: its properties by name, `$type` its kind. */
  reads: string[];
};

export type CompiledLayer = Omit<WrittenLayer, "filter" | "layout" | "paint"> & {
  filter: (zoom: number, feature: EvalFeature) => boolean;
  /** What of a feature its filter reads (as `Property.reads`). */
  filterReads: string[];
  layout: Record<string, Property>;
  paint: Record<string, Property>;
};

// ---------------------------------------------------------------------------
// Expressions.

/** What's evaluated for now. */
let zoomNow = 0;
let featureNow: EvalFeature | undefined;

/** A value of another kind than the expression takes: the property is then its default, a filter false. */
class Mismatch extends Error {}

type Color = { r: number; g: number; b: number; a: number };
/** A colour's parts, alpha not multiplied in. */
const parts = ({ r, g, b, a }: Color) => (a ? [r / a, g / a, b / a, a] : [0, 0, 0, 0]);

const kinds = ["Unknown", "Point", "LineString", "Polygon"];
const mix = (from: number, to: number, t: number) => from + t * (to - from);
/** How far between two stops, as an exponential of `base` through both goes. */
function progress(input: number, base: number, lower: number, upper: number) {
  const past = input - lower;
  return base === 1 ? past / (upper - lower) : (Math.pow(base, past) - 1) / (Math.pow(base, upper - lower) - 1);
}

const orders: Record<string, (a: string | number, b: string | number) => boolean> = {
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
};

type Evaluate = () => unknown;

/** An expression made ready to evaluate for `featureNow` at `zoomNow`; what of a feature it reads is added to `reads`. */
function ready(node: Written, reads: Set<string>): Evaluate {
  if (!Array.isArray(node)) {
    let value: unknown = node;
    if (node !== null && typeof node === "object") {
      if ("rgba" in node) {
        const [r, g, b, a] = node.rgba;
        value = { r, g, b, a } satisfies Color;
      } else value = node.value;
    }
    return () => value;
  }
  const [op, ...args] = node as [string, ...Written[]];
  const each = (of: Written[]) => of.map((arg) => ready(arg, reads));
  switch (op) {
    case "zoom":
      return () => zoomNow;
    case "geometry-type":
      reads.add("$type");
      return () => (featureNow ? kinds[featureNow.type] : null);
    case "get": {
      const name = args[0] as string;
      reads.add(name);
      return () => featureNow?.properties[name] ?? null;
    }
    case "has": {
      const name = args[0] as string;
      reads.add(name);
      return () => name in (featureNow?.properties ?? {});
    }
    case "number": {
      const [of] = each(args);
      return () => {
        const value = of();
        if (typeof value !== "number") throw new Mismatch();
        return value;
      };
    }
    case "to-string": {
      const [of] = each(args);
      return () => String(of() ?? "");
    }
    case "concat": {
      const all = each(args);
      return () => all.map((of) => String(of() ?? "")).join("");
    }
    case "!": {
      const [of] = each(args);
      return () => !of();
    }
    case "all": {
      const all = each(args);
      return () => all.every((of) => of());
    }
    case "==":
    case "!=": {
      const [a, b] = each(args);
      const same = op === "==";
      return () => (a() === b()) === same;
    }
    case ">":
    case ">=":
    case "<":
    case "<=": {
      const [a, b] = each(args);
      const holds = orders[op];
      return () => {
        const [left, right] = [a(), b()];
        if (typeof left !== typeof right || (typeof left !== "number" && typeof left !== "string")) throw new Mismatch();
        return holds(left, right as typeof left);
      };
    }
    case "*": {
      const all = each(args) as (() => number)[];
      return () => all.reduce((product, of) => product * of(), 1);
    }
    case "coalesce": {
      const all = each(args);
      return () => {
        for (const of of all) {
          const value = of();
          if (value !== null) return value;
        }
        return null;
      };
    }
    case "case": {
      const all = each(args);
      return () => {
        for (let i = 0; i + 1 < all.length; i += 2) if (all[i]()) return all[i + 1]();
        return all[all.length - 1]();
      };
    }
    case "match": {
      const [input] = each(args.slice(0, 1));
      const outputs = new Map<unknown, Evaluate>();
      for (let i = 1; i + 1 < args.length; i += 2) {
        const [output] = each([args[i + 1]]);
        // Of a label given twice, the first.
        for (const label of [args[i]].flat()) if (!outputs.has(label)) outputs.set(label, output);
      }
      const [otherwise] = each(args.slice(-1));
      return () => (outputs.get(input()) ?? otherwise)();
    }
    case "step": {
      const [input, first] = each(args.slice(0, 2)) as [() => number, Evaluate];
      const steps = args.slice(2);
      const at = steps.filter((_, i) => i % 2 === 0) as number[];
      const outputs = each(steps.filter((_, i) => i % 2 === 1));
      return () => {
        const value = input();
        let i = at.length - 1;
        while (i >= 0 && value < at[i]) i--;
        return (outputs[i] ?? first)();
      };
    }
    case "interpolate": {
      const [base, , ...stops] = args as [number, Written, ...Written[]];
      const [input] = each([args[1]]) as (() => number)[];
      const at = stops.filter((_, i) => i % 2 === 0) as number[];
      const outputs = each(stops.filter((_, i) => i % 2 === 1));
      const last = at.length - 1;
      return () => {
        const value = input();
        if (value <= at[0]) return outputs[0]();
        if (value >= at[last]) return outputs[last]();
        let i = 0;
        while (value >= at[i + 1]) i++;
        const t = progress(value, base, at[i], at[i + 1]);
        const [from, to] = [outputs[i](), outputs[i + 1]()];
        if (typeof from === "number") return mix(from, to as number, t);
        const [start, end] = [parts(from as Color), parts(to as Color)];
        const [r, g, b, a] = start.map((part, k) => mix(part, end[k], t));
        return { r: r * a, g: g * a, b: b * a, a } satisfies Color;
      };
    }
  }
  throw new Error(`The style's "${op}" isn't one the map's own renderer reads (vector/style.ts).`);
}

/** Its value for a feature at a zoom; null where it has none, or meets one of another kind than it takes. */
function evaluated(evaluate: Evaluate, zoom: number, feature: EvalFeature | undefined) {
  zoomNow = zoom;
  featureNow = feature;
  try {
    const value = evaluate();
    return Number.isNaN(value) ? null : value;
  } catch (error) {
    if (error instanceof Mismatch) return null;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Layers.

function compileProperty(written: Written): Property {
  const reads = new Set<string>();
  const evaluate = ready(written, reads);
  const featureDependent = reads.size > 0;
  // One value a zoom, asked for by thousands of features at the same few.
  const atZoom = new Map<number, unknown>();
  return {
    at: featureDependent
      ? (zoom, feature) => evaluated(evaluate, zoom, feature)
      : (zoom) => {
          let known = atZoom.get(zoom);
          if (known === undefined) atZoom.set(zoom, (known = evaluated(evaluate, zoom, undefined)));
          return known;
        },
    featureDependent,
    reads: [...reads],
  };
}

const compileGroup = (group: Group) => Object.fromEntries(Object.entries(group).map(([name, written]) => [name, compileProperty(written)]));

/** A style's layers compiled, each keeping its place in the style (`index`). */
export function compileStyle({ layers, defaults }: WrittenStyle): CompiledLayer[] {
  return layers.map(({ filter, layout, paint, ...layer }) => {
    const reads = new Set<string>();
    const passes = filter === undefined ? null : ready(filter, reads);
    const unset = defaults[layer.type];
    return {
      ...layer,
      filter: passes ? (zoom, feature) => evaluated(passes, zoom, feature) === true : () => true,
      filterReads: [...reads],
      layout: compileGroup({ ...unset?.layout, ...layout }),
      paint: compileGroup({ ...unset?.paint, ...paint }),
    };
  });
}

/** A colour as an expression gives one, as RGBA from 0 to 1, alpha not multiplied in. */
export function rgba(value: unknown): [number, number, number, number] {
  return parts(value as Color) as [number, number, number, number];
}
