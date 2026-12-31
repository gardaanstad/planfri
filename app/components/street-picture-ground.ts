/**
 * The base map under a picture of streets (street-picture-maker.ts), from
 * its own deepest tiles, in its own colours: the parts of its style
 * (overview-style.ts) that show this close in and that a picture of a few
 * blocks is better for. First the ground, then its water, then what stands
 * on it, for the streets to be laid between as the map has them.
 */
import { type PictureFrame } from "../lib/street-picture";
import type { StreetTone } from "../lib/street-look";
import { groundZoom } from "../lib/street-tiles";
import { type SourceFeature, type SourceLayer, partsOf, readVectorTile } from "./gl-map/vector/mvt";
import { type Palette, palettes } from "./map-palette";

const layers = new Set(["landcover", "landuse", "water", "waterway", "building", "transportation"]);
export type PictureGround = { x: number; y: number; layers: Map<string, SourceLayer> };
export const readPictureGround = (x: number, y: number, bytes: Uint8Array): PictureGround => ({ x, y, layers: readVectorTile(bytes, layers) });

type Context = Pick<CanvasRenderingContext2D, "save" | "restore" | "beginPath" | "rect" | "moveTo" | "lineTo" | "closePath" | "globalAlpha" | "lineWidth"> & { fillStyle: unknown; strokeStyle: unknown; lineJoin: string; fill: () => void; stroke: () => void; clip: () => void; setLineDash: (dash: number[]) => void };
type Drawn = {
  of: string;
  type: 2 | 3;
  if: (properties: Record<string, unknown>) => boolean;
  fill?: string;
  /** A line along it: its colour, its width in CSS pixels at a zoom, and its dashes in widths. */
  line?: [color: string, width: (zoom: number) => number, dash?: number[]];
  alpha?: number;
};
const oneOf = (...values: unknown[]) => new Set(values);
const has = (key: string, values: ReadonlySet<unknown>) => (properties: Record<string, unknown>) => values.has(properties[key]);
const over = ({ brunnel }: Record<string, unknown>) => brunnel !== "tunnel";

const landOf = (c: Palette): Drawn[] => [
  { of: "landcover", type: 3, if: has("class", oneOf("farmland")), fill: c.farm },
  { of: "landcover", type: 3, if: has("class", oneOf("wood")), fill: c.forest },
  { of: "landcover", type: 3, if: has("class", oneOf("sand")), fill: c.sand },
  { of: "landuse", type: 3, if: has("class", oneOf("residential")), fill: c.streets },
  { of: "landuse", type: 3, if: has("class", oneOf("industrial", "commercial", "retail", "railway", "quarry", "garages")), fill: c.works },
  { of: "landcover", type: 3, if: has("subclass", oneOf("park", "garden", "recreation_ground", "golf_course", "village_green", "allotments", "grass", "meadow", "grassland")), fill: c.park, alpha: 0.9 },
  { of: "landuse", type: 3, if: has("class", oneOf("cemetery")), fill: c.park },
  { of: "landuse", type: 3, if: has("class", oneOf("pitch", "track", "stadium", "playground")), fill: c.pitch, alpha: 0.75 },
];
const waterOf = (c: Palette): Drawn[] => [
  { of: "water", type: 3, if: over, fill: c.water, line: [c.shore, () => 1.2] },
  { of: "waterway", type: 2, if: over, line: [c.stream, (zoom) => 1.2 * 1.3 ** (zoom - 14)] },
  { of: "transportation", type: 3, if: has("class", oneOf("pier", "path", "minor", "service")), fill: c.paved },
];
const builtOf = (c: Palette): Drawn[] => {
  const height = ({ render_height }: Record<string, unknown>) => Number(render_height ?? 0);
  const steps: [number, number, string][] = [[-Infinity, 18, c.building[0]], [18, 38, c.building[1]], [38, Infinity, c.building[2]]];
  const railway = (properties: Record<string, unknown>) => over(properties) && (properties.class === "rail" || (properties.class === "transit" && properties.subclass !== "tram")) && !("service" in properties);
  return [
    ...steps.map(([from, to, fill]): Drawn => ({ of: "building", type: 3, if: (properties) => height(properties) >= from && height(properties) < to, fill })),
    { of: "building", type: 3, if: () => true, line: [c.buildingEdge, () => 1] },
    { of: "transportation", type: 2, if: (properties) => over(properties) && properties.class === "rail" && "service" in properties, line: [c.rail, (zoom) => 1.3 ** (zoom - 16)], alpha: 0.6 },
    { of: "transportation", type: 2, if: railway, line: [c.rail, (zoom) => 3 * 1.3 ** (zoom - 16)] },
    { of: "transportation", type: 2, if: railway, line: [c.railGap, (zoom) => 1.6 * 1.3 ** (zoom - 16), [5, 5]] },
  ];
};
const partsIn = { land: landOf, water: waterOf, built: builtOf };

/** Draws a part of the base map, tile by tile, each within its own edges, but for houses that are gone, by where each of their rings begins (world pixels). */
export function paintGround(context: Context, grounds: readonly PictureGround[], frame: PictureFrame, tone: StreetTone, part: keyof typeof partsIn, gone?: ReadonlySet<string>) {
  const span = 256 / 2 ** groundZoom;
  for (const { x, y, layers } of grounds) {
    const [left, top, across] = [(x * span - frame.box[0]) * frame.scale, (y * span - frame.box[1]) * frame.scale, span * frame.scale];
    if (left > frame.width || top > frame.height || left + across < 0 || top + across < 0) continue;
    context.save();
    context.beginPath();
    context.rect(Math.round(left), Math.round(top), Math.round(across), Math.round(across));
    context.clip();
    for (const { of, type, if: wanted, fill, line, alpha = 1 } of partsIn[part](palettes[tone])) {
      const layer = layers.get(of);
      if (!layer) continue;
      const per = across / layer.extent;
      context.beginPath();
      let any = false;
      for (const feature of layer.features) if (feature.type === type && wanted(feature.properties)) any = trace(layer, feature) || any;
      if (!any) continue;
      context.globalAlpha = alpha;
      if (fill) {
        context.fillStyle = fill;
        context.fill();
      }
      if (line) {
        const width = line[1](frame.zoom) * frame.ratio;
        context.strokeStyle = line[0];
        context.lineWidth = width;
        context.lineJoin = "round";
        context.setLineDash((line[2] ?? []).map((share) => share * width));
        context.stroke();
      }
      function trace(layer: SourceLayer, feature: SourceFeature) {
        let traced = false;
        for (const points of partsOf(layer, feature)) {
          if (of === "building" && gone?.has(`${x * span + points[0] * (span / layer.extent)},${y * span + points[1] * (span / layer.extent)}`)) continue;
          const xs = points.filter((_, i) => i % 2 === 0).map((at) => left + at * per);
          const ys = points.filter((_, i) => i % 2 === 1).map((at) => top + at * per);
          if (Math.max(...xs) < 0 || Math.min(...xs) > frame.width || Math.max(...ys) < 0 || Math.min(...ys) > frame.height) continue;
          traced = true;
          for (const [i, at] of xs.entries()) if (i) context.lineTo(at, ys[i]);
          else context.moveTo(at, ys[i]);
          if (type === 3) context.closePath();
        }
        return traced;
      }
    }
    context.restore();
  }
}
