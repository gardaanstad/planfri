/**
 * OpenStreetMap's streets for the map close in, whichever draws it: the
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
import { streetZoom } from "../lib/street-look";
import type { Box } from "../lib/street-mesh";
import type { GoneRoad } from "../lib/street-gone";
import type { Laying } from "../lib/street-replaced";
import type { StreetTileMesh } from "../lib/street-store";
import { streetTilesIn, tileKey, tileWorld } from "../lib/street-tiles";
import type { StreetStatus } from "./map-api";
import { fetchesTwice } from "./gl-map/shared-tile";
import type { FromStreets, StreetTilePlace, ToStreets } from "./street-maker";

/** Tiles kept past those a view shows; those furthest from every view go first. */
const spareTiles = 16;
/** How far ahead of a view tiles are made, in CSS pixels and in tiles, whichever is less, and how many at most: each takes a phone some tenths of a second. */
const aheadBy = { pixels: 420, tiles: 0.5, most: 6 };
/**
 * How many make them at once, by how many tiles are in view (a phone's
 * zoomed out to where streets begin, a dozen) and the cores there are for
 * it, beside the page's own and its renderer's. An iPhone says 4, whatever
 * it has.
 */
const makersFor = (tiles: number) => {
  const cores = navigator.hardwareConcurrency ?? 1;
  return tiles >= 8 && cores >= 8 ? 3 : tiles >= 3 && cores >= 4 ? 2 : tiles ? 1 : 0;
};
/**
 * Short of where streets begin, from these zooms: one that makes them is
 * started, and makes a tile in the middle of the view, if none has been, as
 * the first few take it three times as long as those after; then as many as
 * a view of some tiles takes, and those in the middle of what the map shows
 * once it's come close enough.
 */
export const nearFrom = { first: 14, middle: 15 };
const nearMost = 2;
/** A visitor who has asked their browser to spare the line gets those in view alone. */
const savesData = () => Boolean((navigator as { connection?: { saveData?: boolean } }).connection?.saveData);

/** A view, in the maps' world pixels (the world 256 wide) and the app's zoom. */
export type StreetView = { zoom: number; box: Box };
/** One that's followed: as it stands, the one the map's on its way to (itself, where it's still or in the hand), and whether the map comes closer or has stood still a while. */
type Followed = { view: StreetView; goal: StreetView; nearing: boolean };

type Tile = StreetTilePlace & {
  /** As it came; none till then. */
  bytes: Uint8Array | null;
  mesh: StreetTileMesh | null;
  /** Its mesh is as it should be (none, where it draws nothing); else it's to be made, or made again. */
  made: boolean;
  /** It has been made, if not as it should be now. */
  shown: boolean;
  /** By which round of plans, and when it first was. */
  round: number;
  since: number;
  /** It couldn't be had the last time, and is asked for again in a while. */
  away: boolean;
};

/** The tiles a box (world pixels) touches, and `margin` world pixels round it. */
export const tilesOf = (box: StreetView["box"], margin = 0) => streetTilesIn({ west: (box[0] - margin) / 256, north: (box[1] - margin) / 256, east: (box[2] + margin) / 256, south: (box[3] + margin) / 256 });

/** Who follows the view a page opens on, before there's a map. */
const opening = Symbol("opening");

/** How long a tile takes to fade in as it first comes, and a little (`arrival` in gl-map/streets.ts), in milliseconds. */
const fadesIn = 300;
/** How many of the plans' last changes are remembered, for the tiles being made as they came. */
const roundsKept = 8;

class StreetSource {
  private tiles = new Map<string, Tile>();
  /** What makes the meshes, each told of its own tiles: workers, or where none's to be had the page itself. */
  private makers: ((message: ToStreets) => void)[] = [];
  private workers: Worker[] = [];
  /** How many meshes have come from each. */
  private heardOf: number[] = [];
  /** No worker's to be had: the page makes them. */
  private here = false;
  /** Which of the makers each tile still to be made is asked of. */
  private askedOf = new Map<string, number>();
  private plans: readonly Laying[] = [];
  /** How many times they've changed. */
  private round = 0;
  private gone: readonly GoneRoad[] = [];
  private views = new Map<symbol, Followed>();
  /** Any has been. */
  private made = false;
  /** What was last asked for. */
  private asked = "";
  private listeners = new Set<() => void>();
  private notifying = false;
  /** Bumped as meshes change, for whoever compares; and as tiles are wanted, read or let go of. */
  version = 0;
  read = 0;

  // -------------------------------------------------------------------------
  // Who follows it.

  /** A view to follow: the tiles of the one it's on its way to are made, and those just past it. */
  follow(id: symbol, view: StreetView, goal = view, nearing = false) {
    this.views.delete(opening);
    this.views.set(id, { view, goal, nearing });
    this.update();
  }

  /** The view a map will most likely open on, followed till there's a map; or none comes. */
  open(view: StreetView) {
    if (this.views.size || view.zoom < streetZoom.from) return;
    this.follow(opening, view);
    setTimeout(() => this.views.has(opening) && this.leave(opening), 20_000);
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

  /** How long till all a view shows is by the plans as they are now, those just come faded in, in milliseconds: endless while some are still to be made, but for one that can't be had. */
  settlesIn(view: StreetView): number {
    if (view.zoom < streetZoom.from) return 0;
    const now = performance.now();
    return Math.max(
      0,
      ...tilesOf(view.box).map(({ x, y }) => {
        const tile = this.tiles.get(tileKey(x, y));
        if (tile?.away && !tile.shown) return 0;
        return !tile?.shown || this.changedSince(tile, tile.round) ? Infinity : tile.since + fadesIn - now;
      }),
    );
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

  /** The plans that show, for the tiles in `boxes` (world pixels) to be made again without what they take the place of (street-ways.ts works out what that is, and the roads they're instead of). */
  plan(plans: readonly Laying[], boxes: readonly Box[], gone: readonly GoneRoad[]) {
    this.plans = plans;
    this.gone = gone;
    this.round++;
    this.replaced = [...this.replaced, { round: this.round, boxes }].slice(-roundsKept);
    for (const tell of this.makers) tell({ type: "replace", plans, round: this.round });
    for (const tile of this.tiles.values())
      if (this.changedSince(tile, this.round - 1)) tile.made = false;
      else if (tile.round === this.round - 1) tile.round = this.round;
    this.asked = "";
    this.read++;
    this.update();
  }

  /** Where the plans changed, the last few times they did. */
  private replaced: { round: number; boxes: readonly Box[] }[] = [];
  /** Whether they've changed in a tile since a round. */
  private changedSince({ x, y }: Tile, round: number) {
    if (this.round - round > this.replaced.length) return true;
    const [west, north] = [x * tileWorld, y * tileWorld];
    return this.replaced.some((change) => change.round > round && change.boxes.some((box) => box[0] < west + tileWorld && box[2] > west && box[1] < north + tileWorld && box[3] > north));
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
    /** Those that show now, as the map goes elsewhere. */
    const shown = new Set<string>();
    let near = 0;
    for (const { view, goal, nearing } of this.views.values()) {
      if (view !== goal && view.zoom >= streetZoom.from) for (const { x, y } of tilesOf(view.box)) shown.add(tileKey(x, y));
      if (goal.zoom < nearFrom.first) continue;
      const { box, zoom } = goal;
      const [mx, my] = [(box[0] + box[2]) / 2 / tileWorld, (box[1] + box[3]) / 2 / tileWorld];
      const put = (into: typeof inView, places: { x: number; y: number }[]) => {
        for (const { x, y } of places) {
          const key = tileKey(x, y);
          const distance = Math.hypot(x + 0.5 - mx, y + 0.5 - my);
          if (distance < (into.get(key)?.distance ?? Infinity)) into.set(key, { key, x, y, distance });
        }
      };
      if (zoom < streetZoom.from) {
        const close = zoom >= nearFrom.middle;
        if (!savesData()) near = Math.max(near, close ? 3 : 1);
        const most = !near || !nearing ? 0 : close ? nearMost : this.made ? 0 : 1;
        // Of what's in the middle, those it would see where the streets are whole.
        const share = 2 ** (zoom - streetZoom.whole) / 2;
        const [x, y, w, h] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2, (box[2] - box[0]) * share, (box[3] - box[1]) * share];
        const middle = tilesOf([x - w, y - h, x + w, y + h]).sort((a, b) => Math.hypot(a.x + 0.5 - mx, a.y + 0.5 - my) - Math.hypot(b.x + 0.5 - mx, b.y + 0.5 - my));
        put(ahead, middle.slice(0, most));
        continue;
      }
      put(inView, tilesOf(box));
      put(ahead, tilesOf(box, Math.min(aheadBy.pixels / 2 ** zoom, aheadBy.tiles * tileWorld)));
    }
    for (const [i, [key]] of [...ahead].filter(([key]) => !inView.has(key)).sort(([, a], [, b]) => a.distance - b.distance).entries()) if (i >= aheadBy.most || savesData()) ahead.delete(key);
    for (const key of inView.keys()) ahead.delete(key);
    this.start(near);
    this.evict(inView, ahead, shown);
    // Those that show already, but are to be made again for a plan come or gone, after those that don't.
    const nearestFirst = (places: typeof inView) =>
      [...places.values()]
        .sort((a, b) => Number(this.tiles.get(a.key)?.shown ?? false) - Number(this.tiles.get(b.key)?.shown ?? false) || a.distance - b.distance)
        .flatMap(({ key, x, y }): StreetTilePlace[] => {
          let tile = this.tiles.get(key);
          if (!tile) {
            this.tiles.set(key, (tile = { key, x, y, bytes: null, mesh: null, made: false, shown: false, round: 0, since: 0, away: false }));
            this.read++;
          }
          return tile.made ? [] : [{ key, x, y, ...(tile.shown && { again: true }) }];
        });
    // As the map moves on over the same tiles, no one need hear of it.
    if (this.want(nearestFirst(inView), nearestFirst(ahead)) || version !== this.version || read !== this.read) this.changed();
  }

  /** Asks for tiles to be made; false where that's nothing new. */
  private want(tiles: StreetTilePlace[], ahead: StreetTilePlace[]) {
    const asked = [tiles.map(({ key }) => key), ahead.map(({ key }) => key)].join("|");
    if (asked === this.asked) return false;
    this.asked = asked;
    this.start(tiles.length || Math.min(1, ahead.length));
    // Each to the maker with least to do, and still to that one as the map moves.
    const before = this.askedOf;
    this.askedOf = new Map();
    const shares = this.makers.map(() => ({ tiles: [] as StreetTilePlace[], ahead: [] as StreetTilePlace[] }));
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
    for (const [i, share] of shares.entries()) this.makers[i]({ type: "want", ...share, ground: basemapEnabled(), heard: this.heardOf[i] });
    return true;
  }

  /** Past those a view shows and the spare ones kept, tiles go, furthest first. Those not made yet go as no view needs them. */
  private evict(inView: ReadonlyMap<string, unknown>, ahead: ReadonlyMap<string, unknown>, showing: ReadonlySet<string>) {
    const spare = [...this.tiles.values()].filter(({ key, shown }) => !inView.has(key) && !ahead.has(key) && !(shown && showing.has(key)));
    const centres = [...this.views.values()].map(({ goal: { box } }) => [(box[0] + box[2]) / 2 / tileWorld, (box[1] + box[3]) / 2 / tileWorld]);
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

  /** Starts what makes them, with the first wanted: a worker, and more where there's much to make and the cores for it. */
  private start(tiles: number) {
    const most = this.here ? 0 : makersFor(tiles);
    try {
      while (this.makers.length < most) {
        const worker = new Worker(new URL("./street-worker.ts", import.meta.url), { type: "module" });
        const maker = this.heardOf.push(0) - 1;
        worker.onmessage = ({ data }: MessageEvent<FromStreets>) => this.heard(data, maker);
        // Its code gone (a deploy since the page was loaded), or failing.
        worker.onerror = () => this.makeHere();
        this.workers.push(worker);
        this.makers.push((message) => worker.postMessage(message, message.type === "tiles" && message.port ? [message.port] : []));
        this.string(this.makers.at(-1)!);
        this.makers.at(-1)!({ type: "replace", plans: this.plans, round: this.round });
      }
    } catch {
      this.makeHere();
    }
  }
  /**
   * Strings a port between one that makes them and whoever reads the base
   * map's tiles (`tilesFrom`). Where that's not known yet, as the page
   * opens, it's kept for them: what's asked meanwhile waits in it. Only
   * where each reading them for itself would fetch them anew.
   */
  private string(tell: (message: ToStreets) => void) {
    if (this.serve === null || !fetchesTwice()) return;
    const { port1, port2 } = new MessageChannel();
    if (this.serve) this.serve(port1);
    else this.unserved.push(port1);
    tell({ type: "tiles", port: port2 });
  }
  private serve: ((port: MessagePort) => void) | null | undefined;
  private unserved: MessagePort[] = [];
  /** Who reads the base map's tiles now, given a port to be asked for them at; no one, and those who make streets read them for themselves. */
  tilesFrom(serve: ((port: MessagePort) => void) | null) {
    const waiting = this.unserved.splice(0);
    const first = this.serve === undefined;
    this.serve = serve;
    if (serve && first) for (const port of waiting) serve(port);
    else if (serve) for (const tell of this.makers) this.string(tell);
    else for (const tell of this.makers) tell({ type: "tiles", port: null });
  }

  private makeHere() {
    if (this.here) return;
    this.here = true;
    for (const worker of this.workers.splice(0)) worker.terminate();
    this.makers = [];
    this.heardOf = [0];
    this.askedOf.clear();
    void import("./street-maker").then(({ StreetMaker }) => {
      const maker = new StreetMaker((message) => this.heard(message, 0));
      this.makers = [(message) => maker.tell(message)];
      this.string(this.makers[0]);
      maker.tell({ type: "replace", plans: this.plans, round: this.round });
      this.asked = "";
      this.update();
    });
  }

  private heard(message: FromStreets, maker: number) {
    if (message.type === "mesh") this.heardOf[maker]++;
    const tile = this.tiles.get(message.key);
    if (!tile) return;
    if (message.type === "read") {
      tile.away = !message.bytes;
      if (message.bytes && !tile.bytes) {
        tile.bytes = message.bytes;
        this.read++;
      }
    } else {
      tile.made = !message.bare && !this.changedSince(tile, message.round);
      tile.round = message.round;
      if (message.same) return;
      tile.mesh = message.mesh ?? null;
      if (!tile.shown) tile.since = performance.now();
      tile.shown = true;
      this.made = true;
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
