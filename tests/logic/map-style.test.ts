import { expect, test } from "bun:test";
import { featureFilter, latest, normalizePropertyExpression, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { localize, overviewBase } from "../../app/components/base-style";
import { mapFonts } from "../../app/lib/map-fonts";
import { compileStyle, type EvalFeature, overviewStyle, readProperties, rgba, writtenStyle } from "../../scripts/bake/style";

// The renderer evaluates the base map's style with code of its own
// (gl-map/vector/style.ts), a tenth of the style-spec's bytes: it has to
// come to what the style-spec does, for whatever the tiles hold.

const values = {
  class: ["motorway", "trunk", "primary", "secondary", "minor", "service", "track", "path", "rail", "transit", "pier", "city", "town", "village", "suburb", "hamlet", "country", "state", "runway", "taxiway", "residential", "park", "peak", "ferry", "river", "lake", "sea", "wood", "farmland", "aerodrome", 7, undefined],
  subclass: ["glacier", "ice_shelf", "park", undefined],
  brunnel: ["tunnel", "bridge", undefined],
  ramp: [1, 0, "1", undefined],
  rank: [1, 2, 4, "3", undefined],
  admin_level: [2, 4, undefined],
  maritime: [1, 0, undefined],
  disputed: [1, 0, undefined],
  ele: [2469, 700, 90, undefined],
  render_height: [6, 18, 90, undefined],
  iata: ["OSL", undefined],
  abroad: [1, undefined, undefined],
  service: ["siding", undefined],
  iso_a2: ["NO", undefined],
  claimed_by: ["X", undefined],
  oneway: [1, -1, undefined],
  "name:no": ["Tromsø", undefined],
  "name:latin": ["Tromso", undefined],
  name: ["Romsa", 9, undefined],
  name_int: ["Tromso", undefined],
};

/** Features of every kind and class, the rest of their properties each in turn. */
const features: EvalFeature[] = values.class.flatMap((name, i) =>
  ([1, 2, 3] as const).flatMap((type) =>
    [0, 1, 2, 3].map((turn) => {
      const properties: Record<string, unknown> = {};
      for (const [k, [key, options]] of Object.entries(values).entries()) {
        const value = key === "class" ? name : options[(turn * 5 + i + k * type) % options.length];
        if (value !== undefined) properties[key] = value;
      }
      return { type, properties };
    }),
  ),
);
const zooms = [0, 3, 4.5, 5.8, 6, 7.25, 8, 11, 12.75, 14, 17, 19];

test("the base map's style reads as MapLibre's own code reads it", () => {
  const specs = latest as unknown as Record<string, Record<string, never>>;
  const plain = (value: unknown) =>
    value === undefined || value === null
      ? null
      : typeof value === "object" && "r" in value
        ? rgba(value).map((part) => Math.round(part * 1e9))
        : typeof value === "object" && "sections" in value
          ? String(value)
          : typeof value === "object" && "values" in value
            ? JSON.stringify(value.values)
            : typeof value === "object"
              ? JSON.stringify(value)
              : value;
  let compared = 0;
  for (const tone of ["light", "dark"] as const) {
    const { layers } = overviewStyle(tone);
    const own = compileStyle(writtenStyle(layers));
    for (const [index, layer] of layers.entries()) {
      if (!own[index].vector) continue;
      const filter = "filter" in layer && layer.filter ? featureFilter(layer.filter) : null;
      if (filter)
        for (const feature of features)
          expect(own[index].filter(9, feature), `${layer.id}: ${JSON.stringify(feature)}`).toBe(filter.filter({ zoom: 9 }, feature as never));
      for (const group of ["layout", "paint"] as const)
        for (const name of readProperties[layer.type][group]) {
          const spec = specs[`${group}_${layer.type}`][name] as { default?: unknown };
          const set = (layer[group] as Record<string, unknown> | undefined)?.[name] ?? spec.default;
          if (set === undefined) {
            expect(own[index][group][name].at(9)).toBeNull();
            continue;
          }
          const theirs = normalizePropertyExpression(set as never, spec as never);
          const mine = own[index][group][name];
          expect(mine.featureDependent, `${layer.id} ${name}`).toBe(theirs.kind === "source" || theirs.kind === "composite");
          for (const zoom of zooms)
            for (const feature of mine.featureDependent ? features : [features[0]]) {
              compared++;
              const want = plain(theirs.evaluate({ zoom }, feature as never));
              const got = plain(mine.at(zoom, feature));
              if (JSON.stringify(got) !== JSON.stringify(want)) expect(got, `${layer.id} ${name} at ${zoom} for ${JSON.stringify(feature)}`).toEqual(want);
            }
        }
    }
  }
  expect(compared).toBeGreaterThan(50_000);
});

test("a style the renderer can't read is refused as it's baked", () => {
  const layer = { id: "roads", type: "line", source: "openmaptiles", "source-layer": "transportation" } as const;
  expect(() => writtenStyle([{ ...layer, paint: { "line-width": ["max", ["get", "lanes"], 2] } }])).toThrow(/isn't one the renderer reads/);
  expect(() => compileStyle(writtenStyle([{ ...layer, filter: ["in", "a", ["get", "class"]] }]))).toThrow(/isn't one the map's own renderer reads/);
  // The style-spec's older form of a filter.
  expect(() => writtenStyle([{ ...layer, filter: ["==", "class", "path"] }])).toThrow(/An older filter/);
});

test("the overview's style is one MapLibre draws too, its names in the map's letters", () => {
  for (const tone of ["light", "dark"] as const) {
    const style = localize(overviewBase, tone, ["Oslo"]);
    expect(validateStyleMin(style)).toEqual([]);
    const fonts = style.layers.flatMap((layer) => (layer.type === "symbol" && (layer.layout?.["text-font"] as string[])) || []);
    for (const font of fonts) expect(Object.keys(mapFonts)).toContain(font);
  }
});
