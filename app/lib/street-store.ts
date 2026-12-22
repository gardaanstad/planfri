/**
 * OpenStreetMap's streets by tile, as they're read, and each tile's mesh: the
 * ways, where they meet, and what of them plans take the place of. The page
 * keeps one (components/street-source.ts), to know what's under the pointer;
 * its worker another (components/street-worker.ts), which makes the meshes.
 */
import type { Box, StreetMesh } from "./street-draw";
import { type GroundShape, isCrossing, isZebra, type StreetLine, type StreetSquare, streetLine, streetSquare, streetTileMesh } from "./street-geometry";
import type { Stretch, W } from "./street-line";
import { StreetNet } from "./street-net";
import { type Laying, laid, replacedOn } from "./street-replaced";
import { type StreetTile, streetTileZoom } from "./street-tiles";

/** A tile's width in world pixels at zoom 0. */
export const tileWorld = 256 / 2 ** streetTileZoom;
/** How far past a tile's edge a house or a lawn matters to its streets: some 20 m. */
const shapesReach = tileWorld / 32;
export const tileKey = (x: number, y: number) => `${streetTileZoom}/${x}/${y}`;

/** A tile's mesh, and the lines of its painted crossings (world pixels), which the map's names keep off. */
export type StreetTileMesh = StreetMesh & { zebras?: W[][] };
/** The base map's houses and lawns round a tile's streets, each with its extent. */
export type Surroundings = Record<"walls" | "lawns", { box: Box; rings: GroundShape }[]>;

type Tile = { x: number; y: number; ids: number[]; trees: readonly number[] };

export class StreetStore {
  private tiles = new Map<string, Tile>();
  /** How many kept tiles hold each way. */
  private owners = new Map<number, number>();
  readonly lines = new Map<number, StreetLine>();
  private squares = new Map<number, StreetSquare>();
  /** Where the streets read so far meet; a new one as some go. */
  net = new StreetNet();
  private plans: ReturnType<typeof laid> = [];
  private hidden = new Map<number, readonly Stretch[]>();

  /** A tile read: its ways, each once however many tiles it's in. */
  take(x: number, y: number, body: StreetTile) {
    const tile: Tile = { x, y, ids: [], trees: body.trees };
    this.tiles.set(tileKey(x, y), tile);
    let hid = false;
    for (const way of body.ways) {
      tile.ids.push(way.id);
      this.owners.set(way.id, (this.owners.get(way.id) ?? 0) + 1);
      if (this.lines.has(way.id)) continue;
      // One way that can't be read is one street missing, not the tile.
      try {
        const square = streetSquare(way.id, way.tags, way.line);
        if (square) this.squares.set(way.id, square);
        const line = streetLine(way.id, way.tags, way.line);
        if (!line) continue;
        this.lines.set(way.id, line);
        this.net.add(line);
        hid = this.hides(line) || hid;
      } catch (error) {
        console.error(`OpenStreetMap way ${way.id}`, error);
      }
    }
    if (hid) this.net.hide(this.hidden);
  }

  /** Tiles let go of, and the ways only they held. */
  drop(keys: Iterable<string>) {
    let gone = false;
    for (const key of keys) {
      const tile = this.tiles.get(key);
      if (!tile) continue;
      this.tiles.delete(key);
      for (const id of tile.ids) {
        const count = (this.owners.get(id) ?? 1) - 1;
        if (count > 0) this.owners.set(id, count);
        else {
          this.owners.delete(id);
          this.lines.delete(id);
          this.squares.delete(id);
          this.hidden.delete(id);
          gone = true;
        }
      }
    }
    if (!gone) return;
    this.net = new StreetNet();
    for (const line of this.lines.values()) this.net.add(line);
    this.net.hide(this.hidden);
  }

  /** The plans that show now, in place of what they replace. */
  replace(plans: readonly Laying[]) {
    this.plans = laid(plans);
    this.hidden.clear();
    for (const line of this.lines.values()) this.hides(line);
    this.net.hide(this.hidden);
  }
  private hides(line: StreetLine) {
    if (!this.plans.length) return false;
    const stretches = replacedOn(line, this.plans);
    if (stretches.length) this.hidden.set(line.id, stretches);
    return stretches.length > 0;
  }

  /** The ways a tile holds, drawn or not. */
  idsIn(key: string): readonly number[] {
    return this.tiles.get(key)?.ids ?? [];
  }
  /** Whether there's anything in a tile to make a mesh of. */
  drawable(key: string) {
    const tile = this.tiles.get(key);
    return Boolean(tile && tile.ids.length + tile.trees.length);
  }

  /** A tile's mesh, laid out to the houses and lawns `round` it once they're known. */
  mesh(key: string, round?: Surroundings): StreetTileMesh | undefined {
    const tile = this.tiles.get(key);
    if (!tile) return undefined;
    const { x, y } = tile;
    // Those of the tiles round it reach in over its edge, streets and rows of trees alike.
    const ids = new Set<number>();
    const trees: number[] = [];
    for (const dx of [-1, 0, 1])
      for (const dy of [-1, 0, 1]) {
        const near = this.tiles.get(tileKey(x + dx, y + dy));
        if (!near) continue;
        for (const id of near.ids) ids.add(id);
        trees.push(...near.trees);
      }
    const lines = [...ids].flatMap((id) => this.lines.get(id) ?? []);
    const squares = [...ids].flatMap((id) => this.squares.get(id) ?? []);
    // One tile that can't be drawn is a tile missing, not all that come after it.
    try {
      const box: Box = [x * tileWorld, y * tileWorld, (x + 1) * tileWorld, (y + 1) * tileWorld];
      const near = (shapes: Surroundings["walls"] = []) =>
        shapes.flatMap(({ box: [west, north, east, south], rings }) => (west < box[2] + shapesReach && east > box[0] - shapesReach && north < box[3] + shapesReach && south > box[1] - shapesReach ? [rings] : []));
      const mesh = streetTileMesh(key, box, lines, this.net, { squares, trees, plans: this.plans, walls: near(round?.walls), lawns: near(round?.lawns) });
      const zebras = tile.ids.flatMap((id) => {
        const line = this.lines.get(id);
        return line && isCrossing(line) && isZebra(line) && !this.net.hiddenOn(line).length ? [line.points] : [];
      });
      return mesh && { ...mesh, ...(zebras.length && { zebras }) };
    } catch (error) {
      console.error(`Street tile ${key}`, error);
      return undefined;
    }
  }
}
