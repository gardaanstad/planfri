/**
 * OpenStreetMap's streets for Gatebilde, whichever map draws them: the
 * zoom-15 tiles (`/api/gater`, lib/street-tiles.ts) the views in use show,
 * and those the map may move on to next. They're read and laid out as meshes
 * in a worker (street-maker.ts), which is told what's wanted as the views
 * move; here they're kept, a mesh a tile, until no view has needed them for
 * a while, and made again as a plan that takes the place of some shows or
 * goes (`replace`). One source for the page: both maps follow it
 * (gl-streets.ts, map-streets.ts), each its own view.
 *
 * What's asked of the streets themselves (which one lies under the pointer,
 * what a plan crosses) is street-ways.ts's, with all that reads and lays out
 * a street: more code than this, and none that it takes to show them.
 */
import { basemapEnabled } from "../lib/basemap";
import { groundKeyOf } from "../lib/ground-look";
import { streetZoom } from "../lib/street-look";
import type { Box } from "../lib/street-mesh";
import type { GoneRoad } from "../lib/street-gone";
import type { Laying } from "../lib/street-replaced";
import type { StreetTileMesh } from "../lib/street-store";
import { streetTilesIn, tileKey, tileWorld } from "../lib/street-tiles";
import type { GroundMesh } from "./gl-map/vector/ground";
import type { StreetStatus } from "./map-api";
import type { FromStreets, StreetTilePlace, ToStreets } from "./street-maker";

/** Tiles kept past those a view shows; those furthest from every view go first. */
const spareTiles = 16;
/** How far ahead of a view tiles are made, in CSS pixels and in tiles, whichever is less, and how many at most: each takes a phone some tenths of a second. */
const aheadBy = { pixels: 420, tiles: 0.5, most: 6 };
/** How many tiles in view it takes for two to make them at once, twice as fast: a phone's zoomed out to where streets begin, a dozen. */
const manyTiles = 3;
/** Whether there are cores for it, beside the page's own, its renderer's and what else a phone does. */
const manyCores = () => (navigator.hardwareConcurrency ?? 1) >= 6;
/** A visitor who has asked their browser to spare the line gets those in view alone. */
const savesData = () => Boolean((navigator as { connection?: { saveData?: boolean } }).connection?.saveData);

/** A view, in the maps' world pixels (the world 256 wide) and the app's zoom. */
export type StreetView = { zoom: number; box: Box };

type Tile = StreetTilePlace & {
  /** As it came; none till then. */
  bytes: Uint8Array | null;
  mesh: StreetTileMesh | null;
  /** Its mesh is as it should be (none, where it draws nothing); else it's to be made, or made again. */
  made: boolean;
  /** It has been made, if not as it should be now. */
  shown: boolean;
  /** It couldn't be had the last time, and is asked for again in a while. */
  away: boolean;
};

/** The tiles a box (world pixels) touches, and `margin` world pixels round it. */
export const tilesOf = (box: StreetView["box"], margin = 0) => streetTilesIn({ west: (box[0] - margin) / 256, north: (box[1] - margin) / 256, east: (box[2] + margin) / 256, south: (box[3] + margin) / 256 });

class StreetSource {
  private tiles = new Map<string, Tile>();
  /** What makes the meshes, each told of its own tiles: workers, or where none's to be had the page itself. */
  private makers: ((message: ToStreets) => void)[] = [];
  private workers: Worker[] = [];
  /** No worker's to be had: the page makes them. */
  private here = false;
  /** Which of the makers each tile still to be made is asked of. */
  private askedOf = new Map<string, number>();
  private plans: readonly Laying[] = [];
  /** How many times they've changed. */
  private round = 0;
  private gone: readonly GoneRoad[] = [];
  private views = new Map<symbol, StreetView | null>();
  /** The ground under the tiles kept, by the base map's tile: null until it has come. */
  private grounds = new Map<string, GroundMesh[] | null>();
  /** What was last asked for. */
  private asked = "";
  private listeners = new Set<() => void>();
  private notifying = false;
  /** Bumped as meshes change, for whoever compares; and as tiles are wanted, read or let go of. */
  version = 0;
  read = 0;

  // -------------------------------------------------------------------------
  // Who follows it.

  /** A view to follow (null: none, the streets off); its tiles are made, and those just past it. */
  follow(id: symbol, view: StreetView | null) {
    this.views.set(id, view);
    this.update();
  }

  /** The view goes, and with it what only it needed. */
  leave(id: symbol) {
    this.views.delete(id);
    this.update();
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** How the streets in a view are coming along. */
  statusFor(view: StreetView | null): StreetStatus {
    if (!view || view.zoom < streetZoom.from) return "far";
    let away = false;
    for (const { x, y } of tilesOf(view.box)) {
      const tile = this.tiles.get(tileKey(x, y));
      // One that couldn't be had is still away while it's asked for again.
      if (tile?.away) away = true;
      else if (!tile?.shown) return "loading";
    }
    return away ? "error" : "ready";
  }

  /** Whether any tile in a view has streets to draw. */
  drawsIn(view: StreetView | null) {
    if (!view || view.zoom < streetZoom.from) return false;
    return tilesOf(view.box).some(({ x, y }) => Boolean(this.tiles.get(tileKey(x, y))?.mesh));
  }

  /** The roads plans take the place of, once a view's streets are all there: then the base map's own go, which would show under them. */
  goneIn(view: StreetView): readonly GoneRoad[] | undefined {
    return this.plans.length && this.statusFor(view) === "ready" && this.drawsIn(view) ? this.gone : undefined;
  }

  /** Every tile's mesh made so far. */
  meshes(): StreetTileMesh[] {
    return [...this.tiles.values()].flatMap(({ mesh }) => mesh ?? []);
  }

  /** The houses and lawns round them read so far. */
  surroundings(): GroundMesh[] {
    return [...this.grounds.values()].flatMap((meshes) => meshes ?? []);
  }

  /** The plans that show, for the tiles in `boxes` (world pixels) to be made again without what they take the place of (street-ways.ts works out what that is, and the roads they're instead of). */
  plan(plans: readonly Laying[], boxes: readonly Box[], gone: readonly GoneRoad[]) {
    this.plans = plans;
    this.gone = gone;
    this.round++;
    for (const tell of this.makers) tell({ type: "replace", plans, round: this.round });
    for (const tile of this.tiles.values()) {
      const [west, north] = [tile.x * tileWorld, tile.y * tileWorld];
      if (boxes.some((box) => box[0] < west + tileWorld && box[2] > west && box[1] < north + tileWorld && box[3] > north)) tile.made = false;
    }
    this.asked = "";
    this.read++;
    this.update();
  }

  /** How many times the plans that show have changed. */
  get plansRound() {
    return this.round;
  }
  /** A tile as it came, where one's kept: null while it's on its way. */
  bytesOf(key: string): Uint8Array | null | undefined {
    return this.tiles.get(key)?.bytes;
  }

  // -------------------------------------------------------------------------
  // What's wanted, and what comes.

  private update() {
    const { version, read } = this;
    const inView = new Map<string, StreetTilePlace & { distance: number }>();
    const ahead = new Map<string, StreetTilePlace & { distance: number }>();
    for (const view of this.views.values()) {
      if (!view || view.zoom < streetZoom.from) continue;
      const { box, zoom } = view;
      const [mx, my] = [(box[0] + box[2]) / 2 / tileWorld, (box[1] + box[3]) / 2 / tileWorld];
      const put = (into: typeof inView, places: { x: number; y: number }[]) => {
        for (const { x, y } of places) {
          const key = tileKey(x, y);
          const distance = Math.hypot(x + 0.5 - mx, y + 0.5 - my);
          if (distance < (into.get(key)?.distance ?? Infinity)) into.set(key, { key, x, y, distance });
        }
      };
      put(inView, tilesOf(box));
      put(ahead, tilesOf(box, Math.min(aheadBy.pixels / 2 ** zoom, aheadBy.tiles * tileWorld)));
    }
    for (const [i, [key]] of [...ahead].filter(([key]) => !inView.has(key)).sort(([, a], [, b]) => a.distance - b.distance).entries()) if (i >= aheadBy.most || savesData()) ahead.delete(key);
    for (const key of inView.keys()) ahead.delete(key);
    this.evict(inView, ahead);
    const nearestFirst = (places: typeof inView) =>
      [...places.values()]
        .sort((a, b) => a.distance - b.distance)
        .flatMap(({ key, x, y }): StreetTilePlace[] => {
          let tile = this.tiles.get(key);
          if (!tile) {
            this.tiles.set(key, (tile = { key, x, y, bytes: null, mesh: null, made: false, shown: false, away: false }));
            this.read++;
          }
          return tile.made ? [] : [{ key, x, y, ...(tile.shown && { again: true }) }];
        });
    // As the map moves on over the same tiles, no one need hear of it.
    if (this.want(nearestFirst(inView), nearestFirst(ahead)) || version !== this.version || read !== this.read) this.changed();
  }

  /** Asks for tiles to be made, and the ground under those kept; false where that's nothing new. */
  private want(tiles: StreetTilePlace[], ahead: StreetTilePlace[]) {
    const under = new Set(basemapEnabled() ? [...this.tiles.values()].map(groundKeyOf) : []);
    for (const [key, meshes] of this.grounds) {
      if (under.has(key)) continue;
      this.grounds.delete(key);
      if (meshes) this.version++;
    }
    for (const key of under) if (!this.grounds.has(key)) this.grounds.set(key, null);
    const grounds = [...this.grounds].flatMap(([key, meshes]) => (meshes ? [] : [key]));
    const asked = [tiles.map(({ key }) => key), ahead.map(({ key }) => key), grounds].join("|");
    if (asked === this.asked) return false;
    this.asked = asked;
    this.start(tiles.length);
    // Each to the maker with least to do, and still to that one as the map moves.
    const before = this.askedOf;
    this.askedOf = new Map();
    const shares = this.makers.map(() => ({ tiles: [] as StreetTilePlace[], ahead: [] as StreetTilePlace[], grounds: [] as string[] }));
    if (!shares.length) return true;
    for (const [kind, places] of [
      ["tiles", tiles],
      ["ahead", ahead],
    ] as const)
      for (const place of places) {
        const least = shares.reduce((best, share, i) => (share[kind].length < shares[best][kind].length ? i : best), 0);
        const maker = before.get(place.key) ?? least;
        this.askedOf.set(place.key, maker);
        shares[maker][kind].push(place);
      }
    // Its ground from one that needs it anyway.
    for (const key of grounds) (shares.find((share) => [...share.tiles, ...share.ahead].some((place) => groundKeyOf(place) === key)) ?? shares[0]).grounds.push(key);
    for (const [i, share] of shares.entries()) this.makers[i]({ type: "want", ...share, ground: basemapEnabled() });
    return true;
  }

  /** Past those a view shows and the spare ones kept, tiles go, furthest first. Those not made yet go as no view needs them. */
  private evict(inView: ReadonlyMap<string, unknown>, ahead: ReadonlyMap<string, unknown>) {
    const spare = [...this.tiles.values()].filter(({ key }) => !inView.has(key) && !ahead.has(key));
    const centres = [...this.views.values()].flatMap((view) =>
      view ? [[(view.box[0] + view.box[2]) / 2 / tileWorld, (view.box[1] + view.box[3]) / 2 / tileWorld]] : [],
    );
    const away = (tile: Tile) => Math.min(Infinity, ...centres.map(([x, y]) => Math.hypot(tile.x + 0.5 - x, tile.y + 0.5 - y)));
    const kept = new Set(
      spare
        .filter(({ shown }) => shown)
        .sort((a, b) => away(a) - away(b))
        .slice(0, spareTiles),
    );
    const gone = spare.filter((tile) => !kept.has(tile));
    if (!gone.length) return;
    for (const { key, mesh } of gone) {
      this.tiles.delete(key);
      if (mesh) this.version++;
    }
    this.read++;
  }

  /** Starts what makes them, with the first wanted: a worker, and one more where there's much to make and the cores for it. */
  private start(tiles: number) {
    const most = this.here ? 0 : tiles >= manyTiles && manyCores() ? 2 : tiles ? 1 : 0;
    try {
      while (this.makers.length < most) {
        const worker = new Worker(new URL("./street-worker.ts", import.meta.url), { type: "module" });
        worker.onmessage = ({ data }: MessageEvent<FromStreets>) => this.heard(data);
        // Its code gone (a deploy since the page was loaded), or failing.
        worker.onerror = () => this.makeHere();
        this.workers.push(worker);
        this.makers.push((message) => worker.postMessage(message));
        this.makers.at(-1)!({ type: "replace", plans: this.plans, round: this.round });
      }
    } catch {
      this.makeHere();
    }
  }
  private makeHere() {
    if (this.here) return;
    this.here = true;
    for (const worker of this.workers.splice(0)) worker.terminate();
    this.makers = [];
    this.askedOf.clear();
    void import("./street-maker").then(({ StreetMaker }) => {
      const maker = new StreetMaker((message) => this.heard(message));
      this.makers = [(message) => maker.tell(message)];
      maker.tell({ type: "replace", plans: this.plans, round: this.round });
      this.asked = "";
      this.update();
    });
  }

  private heard(message: FromStreets) {
    if (message.type === "ground") {
      if (!this.grounds.has(message.key)) return;
      this.grounds.set(message.key, message.meshes);
      this.version++;
      return this.changed();
    }
    const tile = this.tiles.get(message.key);
    if (!tile) return;
    if (message.type === "read") {
      tile.away = !message.bytes;
      if (message.bytes && !tile.bytes) {
        tile.bytes = message.bytes;
        this.read++;
      }
    } else {
      tile.made = !message.bare && message.round === this.round;
      if (message.same) return;
      tile.mesh = message.mesh ?? null;
      tile.shown = true;
      this.version++;
    }
    this.changed();
  }

  private changed() {
    if (this.notifying) return;
    this.notifying = true;
    queueMicrotask(() => {
      this.notifying = false;
      for (const listener of [...this.listeners]) listener();
    });
  }
}

/** The page's one store of OpenStreetMap's streets. */
export const streetSource = new StreetSource();
