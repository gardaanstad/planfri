/**
 * Gatebilde's tiles made: read (`/api/gater`), laid out as meshes, and the
 * ground round them with them (gl-map/vector/ground.ts), from the base map's
 * tiles, which a map's own fetches have left in the browser's cache. In a
 * worker (street-worker.ts): a tile takes some tens of milliseconds on a
 * desktop and several times that on a phone. Where no worker's to be had,
 * on the page.
 *
 * It's told what's wanted, first things first, whenever that changes, and
 * makes one tile at a time, so what the map has moved on from is never
 * waited for. A tile's mesh is made once: when its houses are in, or were
 * too long about it. Those only ahead of the view wait till it's whole.
 */
import { bakedBase } from "../lib/basemap";
import type { Manifest } from "../lib/baked-tiles";
import { groundKeyOf, groundZoom } from "../lib/ground-look";
import { buffersOf } from "../lib/street-mesh";
import { readStreets } from "../lib/street-pack";
import { type Laying, laid } from "../lib/street-replaced";
import { type LaidPlans, readTile, type StreetTileMesh } from "../lib/street-store";
import { packedTileUrl } from "../lib/street-tiles";
import { NoTile, readAt, sourceTile } from "./gl-map/source-tile";
import { type GroundMesh, type TileGround, tileGround } from "./gl-map/vector/ground";

/** A tile of streets, by its key and place; `again`: the page has its mesh, from before the plans that show changed. */
export type StreetTilePlace = { key: string; x: number; y: number; again?: boolean };
export type ToStreets =
  /** The tiles to make, all of them, those in view nearest first and then those ahead of it; and the base map's whose ground isn't drawn yet. `ground`: whether there's a base map to read. */
  | { type: "want"; tiles: StreetTilePlace[]; ahead: StreetTilePlace[]; grounds: string[]; ground: boolean }
  /** The plans that show, the `round`th to: tiles made from here on leave out what they take the place of. */
  | { type: "replace"; plans: readonly Laying[]; round: number };
export type FromStreets =
  /** A tile as it came, for the page to read its ways where it needs them; or it couldn't be had, and is asked for again in a while. */
  | { type: "read"; key: string; bytes: Uint8Array | null }
  /** Its mesh, none where it draws nothing, by which round of plans; `bare`: made before the ground it lies on was in, to be made again; `same`: it's as the page has it. */
  | { type: "mesh"; key: string; mesh?: StreetTileMesh; round: number; bare: boolean; same?: boolean }
  | { type: "ground"; key: string; meshes: GroundMesh[] };

/** Tiles read at once. */
const concurrency = 6;
/** How long a tile's mesh waits for ground on its way, rather than be made twice, in milliseconds. */
const patience = 600;
/** How long before a tile that couldn't be had is asked for again: 5, 10, 20 … seconds, a minute at most. */
const wait = (tries: number) => Math.min(60_000, 5000 * 2 ** (tries - 1));
/** Tiles read, and houses and lawns, kept for another go: when a plan comes or goes, or the map comes back. */
const bytesKept = 60;
const groundsKept = 6;

type Tile = StreetTilePlace & {
  /** The base map's tile its ground is in. */
  ground: string;
  bytes: Uint8Array | null;
  readAt: number;
  reading: AbortController | null;
  failures: number;
  retryAt: number;
  /** Made, but without the ground it lies on: again once that's in. */
  bare: boolean;
};
/** The ground in one of the base map's tiles: read, and made shapes of as the first of its streets' tiles is made, some 30 ms on a desktop. */
type Ground = {
  key: string;
  abort: AbortController;
  bytes: Uint8Array | null;
  /** It's in, or there's none there. */
  here: boolean;
  shapes?: Omit<TileGround, "meshes">;
};

/** The version of the tiles the map reads: what the overview was baked from, for its own fetches to be found in the browser's cache; none baked, the latest. */
let version: Promise<void> | null = null;
const versionRead = () =>
  (version ??= fetch(`${bakedBase}manifest.json`)
    .then((response) => (response.ok ? (response.json() as Promise<Manifest>) : null))
    .then((manifest) => {
      if (manifest) readAt(manifest.source);
    })
    .catch(() => {}));

export class StreetMaker {
  private tiles = new Map<string, Tile>();
  /** Those in view, and those ahead of it, in the order they're made. */
  private inView: string[] = [];
  private ahead: string[] = [];
  private bytes = new Map<string, Uint8Array>();
  /** What plans did to each tile as it was last made. */
  private planned = new Map<string, string>();
  private grounds = new Map<string, Ground>();
  private grounded = false;
  private groundsDue = new Set<string>();
  private plans: LaidPlans = [];
  private round = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private timerAt = Infinity;

  constructor(private hear: (message: FromStreets, transfer: ArrayBuffer[]) => void) {}

  tell(message: ToStreets) {
    if (message.type === "want") return this.want(message);
    this.plans = laid(message.plans);
    this.round = message.round;
  }

  private want({ tiles, ahead, grounds, ground }: Extract<ToStreets, { type: "want" }>) {
    this.inView = tiles.map(({ key }) => key);
    this.ahead = ahead.map(({ key }) => key);
    this.grounded = ground;
    const before = this.tiles;
    this.tiles = new Map();
    for (const place of [...tiles, ...ahead]) {
      let tile = before.get(place.key);
      if (!tile) {
        const bytes = this.bytes.get(place.key) ?? null;
        tile = { ...place, ground: groundKeyOf(place), bytes, readAt: performance.now(), reading: null, failures: 0, retryAt: 0, bare: false };
        if (bytes) this.hear({ type: "read", key: place.key, bytes }, []);
      }
      tile.again = place.again;
      this.tiles.set(place.key, tile);
    }
    for (const [key, tile] of before) if (!this.tiles.has(key)) tile.reading?.abort();
    this.groundsDue = new Set(ground ? grounds : []);
    this.step();
  }

  /** Reads what's to be read, and makes the next that can be. */
  private step() {
    const now = performance.now();
    if (this.grounded) for (const key of new Set([...this.groundsDue, ...[...this.tiles.values()].map(({ ground }) => ground)])) if (!this.grounds.has(key)) void this.readGround(key);
    this.letGo();
    const reading = [...this.tiles.values()].filter((tile) => tile.reading).length;
    const unread = (keys: string[]) => this.those(keys).filter((tile) => !tile.bytes && !tile.reading && tile.retryAt <= now);
    // Those ahead once the view's are in or on their way.
    for (const tile of [...unread(this.inView), ...unread(this.ahead)].slice(0, Math.max(0, concurrency - reading))) void this.read(tile);

    const tile = this.next(now);
    if (tile) this.make(tile);
    // Ground no tile still to be made lies on, which would bring it.
    const lies = new Set([...this.tiles.values()].flatMap(({ ground, bare }) => (bare ? [] : ground)));
    const due = !tile && [...this.groundsDue].find((key) => this.grounds.get(key)?.here && !lies.has(key));
    if (due) this.shapesOf(due);
    // Again at once if there's more to make, else when one waited for is due.
    if (tile || due) return this.stepIn(0);
    const times = [...this.tiles.values()].map((tile) => (!tile.bytes ? (tile.reading ? Infinity : tile.retryAt) : tile.bare ? Infinity : tile.readAt + patience));
    const soonest = Math.min(Infinity, ...times.filter((at) => at > now));
    if (soonest < Infinity) this.stepIn(soonest - now);
  }
  private stepIn(ms: number) {
    const at = performance.now() + ms;
    if (this.timer !== undefined && this.timerAt <= at) return;
    clearTimeout(this.timer);
    this.timerAt = at;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.step();
    }, ms);
  }

  /** The next to make: in view first, and none ahead while any there is still on its way. */
  private next(now: number): Tile | undefined {
    const ready = (tile: Tile) => {
      if (!tile.bytes) return false;
      const grounded = !this.grounded || Boolean(this.grounds.get(tile.ground)?.here);
      return grounded || (!tile.bare && now >= tile.readAt + patience);
    };
    const inView = this.those(this.inView);
    const next = inView.find(ready);
    if (next || inView.some((tile) => !tile.bare && !tile.failures)) return next;
    return this.those(this.ahead).find(ready);
  }
  private those(keys: readonly string[]) {
    return keys.flatMap((key) => this.tiles.get(key) ?? []);
  }

  private make(tile: Tile) {
    const { key, again } = tile;
    let mesh: StreetTileMesh | undefined;
    let same = false;
    // One tile that can't be drawn is a tile missing, not all that come after it.
    try {
      const read = readTile(tile, readStreets(tile.bytes!), this.plans);
      // A plan comes or goes: most tiles near it it does nothing to.
      same = Boolean(again) && this.planned.get(key) === read.planned;
      if (!same) mesh = read.mesh(this.grounded ? this.shapesOf(tile.ground) : undefined);
      keep(this.planned, key, read.planned, bytesKept);
    } catch (error) {
      console.error(`Street tile ${key}`, error);
    }
    tile.bare = !same && this.grounded && !this.grounds.get(tile.ground)?.here;
    if (tile.bare) this.planned.delete(key);
    else this.tiles.delete(key);
    this.hear({ type: "mesh", key, mesh, round: this.round, bare: tile.bare, ...(same && { same }) }, mesh ? buffersOf(mesh) : []);
  }

  private async read(tile: Tile) {
    const abort = (tile.reading = new AbortController());
    let bytes: Uint8Array | null = null;
    try {
      const response = await fetch(packedTileUrl(tile.x, tile.y), { signal: abort.signal });
      if (response.ok) bytes = new Uint8Array(await response.arrayBuffer());
      // Outside Norway, or a tile it won't serve: nothing there.
      else if (response.status === 400) bytes = nothing;
    } catch {
      /* Away, or no longer wanted. */
    }
    if (abort.signal.aborted) return;
    tile.reading = null;
    tile.readAt = performance.now();
    if (bytes) {
      tile.bytes = bytes;
      tile.failures = 0;
      keep(this.bytes, tile.key, bytes, bytesKept);
      this.hear({ type: "read", key: tile.key, bytes }, []);
    } else {
      tile.failures++;
      tile.retryAt = tile.readAt + wait(tile.failures);
      this.hear({ type: "read", key: tile.key, bytes: null }, []);
    }
    this.step();
  }

  private async readGround(key: string, tries = 1): Promise<void> {
    const [, x, y] = key.split("/").map(Number);
    const ground: Ground = this.grounds.get(key) ?? { key, abort: new AbortController(), bytes: null, here: false };
    this.grounds.set(key, ground);
    const { signal } = ground.abort;
    try {
      await versionRead();
      const bytes = await sourceTile(groundZoom, x, y, signal);
      if (signal.aborted) return;
      ground.bytes = bytes;
    } catch (error) {
      if (signal.aborted) return;
      if (!(error instanceof NoTile)) {
        setTimeout(() => {
          if (!signal.aborted) void this.readGround(key, tries + 1);
        }, wait(tries));
        return;
      }
    }
    ground.here = true;
    this.step();
  }
  /** A ground's houses and lawns, its meshes handed on where they're asked for. */
  private shapesOf(key: string): Ground["shapes"] {
    const ground = this.grounds.get(key);
    if (!ground?.here) return undefined;
    const due = this.groundsDue.delete(key);
    if (ground.bytes && (!ground.shapes || due)) {
      const [, x, y] = key.split("/").map(Number);
      try {
        const { meshes, ...shapes } = tileGround(key, x, y, ground.bytes);
        ground.shapes = shapes;
        if (due) this.hear({ type: "ground", key, meshes }, meshes.flatMap((mesh) => [...buffersOf(mesh), mesh.out.buffer]));
        return shapes;
      } catch (error) {
        // One that can't be read is as one there's none of.
        console.error(`Ground ${key}`, error);
        ground.bytes = null;
      }
    }
    if (due) this.hear({ type: "ground", key, meshes: [] }, []);
    return ground.shapes;
  }
  /** Grounds nothing wants now go, but for the last few, and at once those still on their way. */
  private letGo() {
    const wanted = new Set([...this.groundsDue, ...[...this.tiles.values()].map(({ ground }) => ground)]);
    const spare = [...this.grounds.values()].filter(({ key }) => !wanted.has(key));
    for (const { key, abort } of new Set([...spare.filter(({ here }) => !here), ...spare.slice(0, -groundsKept)])) {
      abort.abort();
      this.grounds.delete(key);
    }
  }
}

/** A tile with nothing in it. */
const nothing = new TextEncoder().encode('{"ways":[],"trees":[]}');

/** Keeps the last few of something, by when they were last put there. */
function keep<T>(map: Map<string, T>, key: string, value: T, most: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > most) map.delete(map.keys().next().value!);
}
