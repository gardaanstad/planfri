/**
 * The base maps' styles as the bake reads them: the map's own styles
 * (base-style.ts's `localize`, which the tile worker doesn't run: the bake
 * writes what it needs), compiled by the shared code the tile worker
 * compiles them with (app/components/gl-map/vector/style.ts).
 */
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { localize } from "../../app/components/base-style";
import darkStyle from "../../app/components/basemap/dark.json";

export { type CompiledLayer, compileStyle, type EvalFeature, rgba } from "../../app/components/gl-map/vector/style";
export type { Tone } from "../../app/lib/baked-tiles";

/** The overview's style for a tone, as the map makes it, without the projects' marks' cities. */
export function overviewStyle(tone: "light" | "dark") {
  return localize(darkStyle as unknown as StyleSpecification, tone, []);
}
