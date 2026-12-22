/**
 * The base maps' styles as the bake reads them: the map's own styles
 * (base-style.ts's `localize`, which the tile worker doesn't run: the bake
 * writes what it needs), read by MapLibre's own style-spec code and written
 * as the renderer's own evaluates them (gl-map/vector/style.ts), for the
 * bake and the tile worker alike.
 */
import {
  expression,
  type FilterSpecification,
  latest,
  type LayerSpecification,
  normalizePropertyExpression,
  featureFilter,
  type StylePropertySpecification,
} from "@maplibre/maplibre-gl-style-spec";
import { localize, overviewBase } from "../../app/components/base-style";
import type { Written, WrittenLayer, WrittenStyle } from "../../app/components/gl-map/vector/style";

export { type CompiledLayer, compileStyle, type EvalFeature, rgba } from "../../app/components/gl-map/vector/style";
export type { Tone } from "../../app/lib/baked-tiles";

/** The overview's style for a tone, as the map makes it, without the projects' marks' cities. */
export function overviewStyle(tone: "light" | "dark") {
  return localize(overviewBase, tone);
}

/** The properties the renderer reads (gl-map/vector/), by layer type. */
export const readProperties: Record<string, { layout: string[]; paint: string[] }> = {
  background: { layout: [], paint: ["background-color", "background-opacity"] },
  fill: { layout: ["fill-sort-key"], paint: ["fill-color", "fill-opacity"] },
  line: {
    layout: ["line-join", "line-cap", "line-miter-limit", "line-sort-key"],
    paint: ["line-color", "line-opacity", "line-width", "line-blur", "line-gap-width", "line-dasharray"],
  },
  symbol: {
    layout: [
      "symbol-placement",
      "symbol-sort-key",
      "text-anchor",
      "text-field",
      "text-font",
      "text-justify",
      "text-letter-spacing",
      "text-line-height",
      "text-max-angle",
      "text-max-width",
      "text-offset",
      "text-padding",
      "text-size",
      "text-transform",
      "text-variable-anchor-offset",
    ],
    paint: ["text-color", "text-opacity", "text-halo-color", "text-halo-width", "text-halo-blur"],
  },
};

const { isExpression } = expression;
/** A property as the style-spec has it; a label's text is of a kind its types leave out. */
type Spec = Omit<StylePropertySpecification, "type"> & { type: StylePropertySpecification["type"] | "formatted"; default?: unknown };
const specs = latest as unknown as Record<string, Record<string, Spec>>;
const read = (value: unknown, spec: Spec) => normalizePropertyExpression(value as never, spec as StylePropertySpecification);

/** A constant as MapLibre's own code reads it for a property: a colour's numbers, an anchor set's list. */
function constant(value: unknown, spec: Spec): Written {
  const property = read(value, spec);
  if (property.kind !== "constant") throw new Error(`Not a constant: ${JSON.stringify(value)}`);
  const known = property.evaluate({ zoom: 0 }) as unknown;
  if (known === undefined || known === null) return null;
  if (spec.type === "color") {
    const { r, g, b, a } = known as { r: number; g: number; b: number; a: number };
    if (!a && String(known) !== "rgba(0,0,0,0)") throw new Error(`A colour with no alpha loses its own: ${value}`);
    return { rgba: [r, g, b, a] };
  }
  if (spec.type === "variableAnchorOffsetCollection") return { value: { values: (known as { values: unknown[] }).values } };
  if (spec.type === "formatted") return String(known);
  return typeof known === "object" ? { value: known } : (known as Written);
}

/** An expression with the values it gives as a property takes them. */
function written(node: unknown, spec: Spec): Written {
  if (!Array.isArray(node)) return constant(node, spec);
  const [op, ...args] = node as [string, ...unknown[]];
  const plain = (arg: unknown): Written => (Array.isArray(arg) ? [arg[0] as string, ...arg.slice(1).map((each) => (op === "match" ? (each as Written) : plain(each)))] : (arg as Written));
  const given = (arg: unknown) => written(arg, spec);
  switch (op) {
    case "literal":
      return constant(node, spec);
    case "case":
      return [op, ...args.map((arg, i) => (i % 2 === 1 || i === args.length - 1 ? given(arg) : condition(arg)))];
    case "match":
      return [op, plain(args[0]), ...args.slice(1).map((arg, i, rest) => (i % 2 === 1 || i === rest.length - 1 ? given(arg) : (arg as Written)))];
    case "interpolate": {
      const [[kind, base = 1], input, ...stops] = args as [[string, number?], unknown, ...unknown[]];
      if (kind !== "linear" && kind !== "exponential") throw new Error(`An interpolation the renderer doesn't read: ${kind}`);
      return [op, kind === "linear" ? 1 : base, plain(input), ...stops.map((arg, i) => (i % 2 ? given(arg) : (arg as Written)))];
    }
    case "step":
      return [op, plain(args[0]), given(args[1]), ...args.slice(2).map((arg, i) => (i % 2 ? given(arg) : (arg as Written)))];
    case "*":
      return [op, ...args.map(given)];
    case "get":
      if (spec.type === "number") return ["number", node as Written];
      break;
    case "concat":
      if (spec.type === "formatted") return node as Written;
      break;
    case "coalesce":
      // Each may be missing; the text's then empty.
      if (spec.type === "formatted") return ["to-string", node as Written];
  }
  throw new Error(`The style's ${JSON.stringify(node)} isn't one the renderer reads (gl-map/vector/style.ts).`);
}

/** A condition, a filter's or a case's: its values as they are. One in the style-spec's older form, whose names an expression would read as values, is refused. */
function condition(node: unknown): Written {
  if (!Array.isArray(node)) return node as Written;
  const [op, ...args] = node as [string, ...unknown[]];
  if (["==", "!=", ">", ">=", "<", "<="].includes(op) && !Array.isArray(args[0])) throw new Error(`An older filter: ${JSON.stringify(node)}`);
  if (op === "match") return [op, condition(args[0]), ...(args.slice(1) as Written[])];
  return [op, ...args.map(condition)];
}

/**
 * The layers drawn from the base map's vector tiles: its fills in a colour
 * (not a sprite's pattern), its lines, and its labels with text (none of
 * the map's own sources, its road signs or the projects' marks).
 */
function isVectorLayer(layer: LayerSpecification) {
  if (layer.type === "background") return true;
  if (!("source" in layer) || (layer.source !== "openmaptiles" && layer.source !== "openmaptiles-places")) return false;
  if (layer.type === "fill") return !("fill-pattern" in (layer.paint ?? {}));
  if (layer.type === "symbol") return "text-field" in (layer.layout ?? {});
  return layer.type === "line";
}

const defaults: WrittenStyle["defaults"] = Object.fromEntries(
  Object.entries(readProperties).map(([type, groups]) => {
    const of = (group: "layout" | "paint") =>
      Object.fromEntries(
        groups[group].map((name) => {
          const spec = specs[`${group}_${type}`][name];
          return [name, spec.default === undefined ? null : constant(spec.default, spec)];
        }),
      );
    return [type, { layout: of("layout"), paint: of("paint") }];
  }),
);

/** A style as the renderer reads it. */
export function writtenStyle(layers: LayerSpecification[]): WrittenStyle {
  return {
    defaults,
    layers: layers.map((layer, index): WrittenLayer => {
      const filter = "filter" in layer ? (layer.filter as FilterSpecification | undefined) : undefined;
      // Throws at one that isn't as it should be.
      if (filter) featureFilter(filter);
      const vector = isVectorLayer(layer);
      const of = (group: "layout" | "paint") => {
        const values = (layer[group] ?? {}) as Record<string, unknown>;
        return Object.fromEntries(
          (vector ? (readProperties[layer.type]?.[group] ?? []) : [])
            .filter((name) => values[name] !== undefined)
            .map((name) => {
              const spec = specs[`${group}_${layer.type}`][name];
              // Throws at one that isn't as it should be.
              read(values[name], spec);
              return [name, isExpression(values[name]) ? written(values[name], spec) : constant(values[name], spec)];
            }),
        );
      };
      return {
        id: layer.id,
        index,
        type: layer.type,
        ...("source-layer" in layer && layer["source-layer"] && { sourceLayer: layer["source-layer"] }),
        minzoom: layer.minzoom ?? 0,
        maxzoom: layer.maxzoom ?? 24,
        vector,
        ...(filter && vector && { filter: condition(filter) }),
        layout: of("layout"),
        paint: of("paint"),
      };
    }),
  };
}
