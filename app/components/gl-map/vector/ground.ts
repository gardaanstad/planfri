/**
 * What the base map has round the streets, read from its own deepest tiles
 * for the streets' meshes to be laid by (lib/street-fill.ts): a sidewalk
 * paved out to a house's wall, no grass laid on a lawn. The base map draws
 * them itself. Read where the meshes are made (street-maker.ts).
 */
import type { GroundShape } from "../../../lib/street-geometry";
import type { W } from "../../../lib/street-line";
import type { Box } from "../../../lib/street-mesh";
import { groundZoom } from "../../../lib/street-tiles";
import type { XY } from "./geometry";
import { type Part, partsOf, readVectorTile } from "./mvt";

const tileSpan = 256 / 2 ** groundZoom;

export type BoxedShape = { box: Box; rings: GroundShape };
export type TileGround = { walls: BoxedShape[]; lawns: BoxedShape[] };

const area = (ring: readonly XY[]) => {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j].x - ring[i].x) * (ring[i].y + ring[j].y);
  return sum;
};
/**
 * A feature's polygons by their rings: each outer ring followed by its
 * holes, outer rings turning the way the first does; open (a ring closes on
 * its first point), and those with no area left out.
 */
function ringsOf(rings: XY[][]): XY[][][] {
  const all = rings.filter((ring) => ring.length >= 3 && Math.abs(area(ring)) > 0.5);
  const polygons: XY[][][] = [];
  for (const ring of all) {
    const [first, last] = [ring[0], ring[ring.length - 1]];
    const open = first.x === last.x && first.y === last.y ? ring.slice(0, -1) : ring;
    if (Math.sign(area(ring)) === Math.sign(area(all[0]))) polygons.push([open]);
    else polygons[polygons.length - 1].push(open);
  }
  return polygons;
}
const pointsOf = (part: Part): XY[] => Array.from({ length: part.length / 2 }, (_, i) => ({ x: part[i * 2], y: part[i * 2 + 1] }));

/** A tile's houses and lawns, in world pixels. */
export function tileGround(x: number, y: number, bytes: Uint8Array): TileGround {
  const origin: W = [x * tileSpan, y * tileSpan];
  const tile = readVectorTile(bytes, new Set(["building", "landcover"]));
  const extent = (tile.get("building") ?? tile.get("landcover"))?.extent ?? 4096;
  const perUnit = tileSpan / extent;
  const shapeOf = (rings: readonly XY[][]): BoxedShape => {
    const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const point of rings[0]) {
      box[0] = Math.min(box[0], origin[0] + point.x * perUnit);
      box[1] = Math.min(box[1], origin[1] + point.y * perUnit);
      box[2] = Math.max(box[2], origin[0] + point.x * perUnit);
      box[3] = Math.max(box[3], origin[1] + point.y * perUnit);
    }
    return { box, rings: rings.map((ring) => ring.map((point): W => [origin[0] + point.x * perUnit, origin[1] + point.y * perUnit])) };
  };
  const shapes = (name: string, wanted: (properties: Record<string, unknown>) => boolean) => {
    const layer = tile.get(name);
    return (layer?.features ?? []).flatMap((feature) => (feature.type === 3 && feature.geometry >= 0 && wanted(feature.properties) ? ringsOf(partsOf(layer!, feature).map(pointsOf)).map(shapeOf) : []));
  };
  return { walls: shapes("building", () => true), lawns: shapes("landcover", ({ class: kind }) => kind === "wood" || kind === "grass") };
}
