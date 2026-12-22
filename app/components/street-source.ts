/**
 * OpenStreetMap's streets for Gatebilde, whichever map draws them:
 * the zoom-15 tiles (`/api/gater`, lib/street-tiles.ts) the views in use
 * need, a tile's margin round them, read a few at a time and let go once
 * no view needs them; each way read once (it comes whole in every tile it
 * touches), and a mesh a tile, its neighbours' made again as it comes,
 * since they may learn of a junction from it, and those by a plan as it
 * shows or goes (`replace`). One source for the page: both maps follow it
 * (gl-streets.ts, map-streets.ts), each its own view, and a section read
 * off the map loads what it needs here too (`streetsAround`).
 *
 * Meshes are made in a worker (street-worker.ts), one at a time, those in a
 * view first; where it can't start, here. The worker reads the ground round
 * the streets too, from the base map's tiles over those kept, and a tile's
 * mesh made before its ground came is made again.
 */
import { basemapEnabled } from "../lib/basemap";
import { groundZoom } from "../lib/ground-look";
import type { Point } from "../lib/data";
import { laneOffsets } from "../lib/street";
import type { Box } from "../lib/street-draw";
import { roadBeside } from "../lib/street-cut";
import { type StreetLine, isCrossing } from "../lib/street-geometry";
import { type W, metresPerWorld, nearest, pointOf, worldOf } from "../lib/street-line";
import { streetZoom } from "../lib/street-look";
import { type GoneRoad, type Laying, goneRoads, laid } from "../lib/street-replaced";
import { StreetStore, type StreetTileMesh, tileKey, tileWorld } from "../lib/street-store";
import { type StreetTile, streetTilesIn, streetTileUrl, streetTileZoom } from "../lib/street-tiles";
import type { GroundMesh } from "./gl-map/vector/ground";
import type { StreetStatus } from "./map-api";
import type { FromStreets, ToStreets } from "./street-worker";

/** Tiles kept at most; those furthest from every view go first. */
const maxTiles = 40;
/** Tiles read at once. */
const concurrency = 4;

/** How far to the side of a plan's press the street it takes the place of may lie, in metres. */
const underPlan = 25;

/** A view, in the maps' world pixels (the world 256 wide) and the app's zoom. */
export type StreetView = { zoom: number; box: Box };

type Tile = {
  key: string;
  x: number;
  y: number;
  /** `queued` to be read, `loading` being read, `error` to be read again later. */
  state: "queued" | "loading" | "ready" | "error";
  mesh: StreetTileMesh | null;
  /** Its mesh is to be made (again). */
  stale: boolean;
  /** Its mesh has been made once (none, where it draws nothing). */
  built: boolean;
  /** Its mesh was made without the ground it lies on, which hadn't come. */
  bare: boolean;
  abort: AbortController | null;
  failures: number;
  retryAt: number;
};

/** The base map's tile a tile's ground is in. */
const groundsDown = streetTileZoom - groundZoom;
const groundOf = ({ x, y }: { x: number; y: number }) => `${groundZoom}/${x >> groundsDown}/${y >> groundsDown}`;

/** The tiles a box (world pixels) touches, and a margin of `margin` tiles round it. */
function tilesOf(box: StreetView["box"], margin: number) {
  const pad = margin * tileWorld;
  return streetTilesIn({ west: (box[0] - pad) / 256, north: (box[1] - pad) / 256, east: (box[2] + pad) / 256, south: (box[3] + pad) / 256 });
}

class StreetSource {
  private tiles = new Map<string, Tile>();
  /** The streets themselves, as the worker has them too. */
  private store = new StreetStore();
  /** What makes the meshes: not started yet, or not to be had (null). */
  private worker: Worker | null | undefined;
  /** The tile whose mesh is being made there. */
  private making: string | null = null;
  private plans: readonly Laying[] = [];
  /** The same as they lie on the ground, to be pressed there. */
  private ground: ReturnType<typeof laid> = [];
  private gone: readonly GoneRoad[] = [];
  private showing = new Map<symbol, readonly Laying[]>();
  private views = new Map<symbol, StreetView | null>();
  /** Tiles a section read off the map waits for: kept until it has them. */
  private pinned = new Map<string, number>();
  /** The ground under the tiles kept, by the base map's tile: null until it has come. */
  private grounds = new Map<string, GroundMesh[] | null>();
  private inFlight = 0;
  private listeners = new Set<() => void>();
  private notifying = false;
  private buildTask = 0;
  private retryTimer = 0;
  /** Bumped as meshes change, for whoever compares; and as streets are read or let go. */
  version = 0;
  read = 0;

  // -------------------------------------------------------------------------
  // Who follows it.

  /** A view to follow (null: none, the streets off); its tiles are read, a margin round them. */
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
    let error = false;
    for (const { x, y } of tilesOf(view.box, 0)) {
      const tile = this.tiles.get(tileKey(x, y));
      // One that failed is still away while it's asked for again.
      if (tile?.failures) error = true;
      else if (tile?.state !== "ready" || (!tile.built && (tile.stale || this.making === tile.key))) return "loading";
    }
    return error ? "error" : "ready";
  }

  /** Whether any tile in a view has streets to draw. */
  drawsIn(view: StreetView | null) {
    if (!view || view.zoom < streetZoom.from) return false;
    return tilesOf(view.box, 0).some(({ x, y }) => Boolean(this.tiles.get(tileKey(x, y))?.mesh));
  }

  /** The roads plans take the place of, once a view's streets are all there: then the base map's own go, which would show under them. */
  goneIn(view: StreetView): readonly GoneRoad[] | undefined {
    return this.plans.length && this.statusFor(view) === "ready" && this.drawsIn(view) ? this.gone : undefined;
  }

  /** Every tile's mesh made so far. */
  meshes(): StreetTileMesh[] {
    const out: StreetTileMesh[] = [];
    for (const tile of this.tiles.values()) if (tile.mesh) out.push(tile.mesh);
    return out;
  }

  /** The houses and lawns round them read so far. */
  surroundings(): GroundMesh[] {
    return [...this.grounds.values()].flatMap((meshes) => meshes ?? []);
  }

  lines(): Iterable<StreetLine> {
    return this.store.lines.values();
  }

  line(id: number) {
    return this.store.lines.get(id);
  }

  /** Where the streets read so far meet. */
  get net() {
    return this.store.net;
  }

  /**
   * The plans a map shows (none: it's gone, or shows today's): what of
   * today's streets they take the place of is left out. Two maps at once,
   * one taking over from the other, show the same.
   */
  replace(id: symbol, shown: readonly Laying[] | null) {
    if (shown) this.showing.set(id, shown);
    else this.showing.delete(id);
    const plans = [...this.showing.values()].at(-1) ?? [];
    if (JSON.stringify(plans) === JSON.stringify(this.plans)) return;
    const boxes = laid([...this.plans, ...plans]).map(({ box }) => box);
    this.plans = plans;
    this.ground = laid(plans);
    this.gone = goneRoads(plans);
    this.store.replace(plans);
    this.worker?.postMessage({ type: "replace", plans } satisfies ToStreets);
    for (const tile of this.tiles.values()) {
      const [west, north] = [tile.x * tileWorld, tile.y * tileWorld];
      if (tile.built && boxes.some((box) => box[0] < west + tileWorld && box[2] > west && box[1] < north + tileWorld && box[3] > north)) tile.stale = true;
    }
    this.read++;
    this.scheduleBuild();
    this.changed();
  }

  /**
   * The street drawn under a point (world pixels) at a zoom: of the ways
   * whose strips reach it, within `slack` CSS pixels, one it lies on
   * itself before one it's only near, a road before a path, then the
   * nearest middle line. Crossings, drawn only as their stripes, never. On
   * a plan laid out there, the street it takes the place of, though that
   * isn't drawn: whichever still is comes first.
   */
  streetAt(at: W, zoom: number, slack = 3): StreetLine | undefined {
    if (zoom < streetZoom.from) return undefined;
    const scale = 2 ** zoom;
    // The widest street reaches some 30 m from its line, and the slack past it.
    const reach = 40 / metresPerWorld(pointOf(at)[0]) + slack / scale;
    const planned = Boolean(this.planAt(at));
    let best: { line: StreetLine; rank: number; distance: number } | undefined;
    for (const line of this.linesNear(at, reach)) {
      if (isCrossing(line) || !line.lanes.length) continue;
      const near = nearest(line, at);
      const hidden = this.net.hides(line, near.along);
      if (hidden && !planned) continue;
      const strips = laneOffsets(line.lanes, line.centre);
      const left = strips[0].from;
      const right = strips[strips.length - 1].to;
      // A plan is pressed anywhere on it, however narrow today's street under it is.
      const slackMetres = hidden && line.road ? underPlan : slack / scale / line.perMetre;
      const inside = near.offset >= left && near.offset <= right && near.beyond <= 0;
      if (!inside && !(near.offset >= left - slackMetres && near.offset <= right + slackMetres && near.beyond <= slackMetres)) continue;
      // One in a tunnel only where there's none over it, and of those a plan takes the place of its road.
      const rank = (hidden ? 4 + (line.road ? 0 : 4) : 0) + (inside ? 0 : 2) + (line.road ? 0 : 1) + (line.tunnel ? 12 : 0);
      const distance = Math.abs(near.offset) + near.beyond;
      if (!best || rank < best.rank || (rank === best.rank && distance < best.distance)) best = { line, rank, distance };
    }
    return best?.line;
  }

  /** The ways in the tiles within `reach` of a place, both in world pixels. */
  private *linesNear(at: W, reach: number): Generator<StreetLine> {
    const seen = new Set<number>();
    for (const { x, y } of tilesOf([at[0] - reach, at[1] - reach, at[0] + reach, at[1] + reach], 0))
      for (const id of this.store.idsIn(tileKey(x, y))) {
        const line = seen.has(id) ? undefined : this.line(id);
        seen.add(id);
        if (line) yield line;
      }
  }

  /** The street a way is part of at a place: the road it runs beside as its sidewalk or the like, or the way itself. */
  streetOf(line: StreetLine, at: W): StreetLine {
    return line.road ? line : (roadBeside(this.linesNear(at, 40 / metresPerWorld(pointOf(at)[0])), line, at) ?? line);
  }

  /** The planned layout laid on the ground at a place, if any. */
  planAt(at: W) {
    return this.ground.find(({ reach, ground }) => {
      if (!reach) return false;
      const foot = nearest(ground, at);
      return foot.beyond <= 0 && foot.offset >= reach[0] && foot.offset <= reach[1];
    });
  }

  /** The ways in the tiles round some places, read as needed, for a section or an intersection read off the map. */
  async around(points: readonly Point[], metres: number): Promise<StreetLine[]> {
    const wanted = points.flatMap((point) => {
      const at = worldOf(point);
      const reach = metres / metresPerWorld(point[0]);
      return tilesOf([at[0] - reach, at[1] - reach, at[0] + reach, at[1] + reach], 0).map(({ x, y }) => tileKey(x, y));
    });
    const keys = [...new Set(wanted)].map((key) => {
      this.pinned.set(key, (this.pinned.get(key) ?? 0) + 1);
      // One that failed is read again at once.
      const tile = this.tiles.get(key);
      if (tile?.state === "error") tile.retryAt = 0;
      return key;
    });
    try {
      this.update();
      await new Promise<void>((resolve) => {
        const settled = () => keys.every((key) => ["ready", "error"].includes(this.tiles.get(key)?.state ?? ""));
        if (settled()) return resolve();
        const stop = this.subscribe(() => {
          if (!settled()) return;
          stop();
          resolve();
        });
      });
      const tiles = keys.map((key) => this.tiles.get(key)!);
      if (tiles.every((tile) => tile.state === "error")) throw new Error("OpenStreetMap svarer ikke akkurat nå.");
      const ids = new Set(tiles.flatMap((tile) => (tile.state === "ready" ? this.store.idsIn(tile.key) : [])));
      return [...ids].flatMap((id) => this.line(id) ?? []);
    } finally {
      for (const key of keys) {
        const count = (this.pinned.get(key) ?? 1) - 1;
        if (count > 0) this.pinned.set(key, count);
        else this.pinned.delete(key);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Reading tiles.

  /** The tiles wanted, nearest a view's middle first: each view's, a margin round it, and those pinned. */
  private wanted() {
    const wanted = new Map<string, { x: number; y: number; distance: number }>();
    for (const view of this.views.values()) {
      if (!view || view.zoom < streetZoom.from) continue;
      const mx = (view.box[0] + view.box[2]) / 2 / tileWorld;
      const my = (view.box[1] + view.box[3]) / 2 / tileWorld;
      for (const { x, y } of tilesOf(view.box, 1)) {
        const key = tileKey(x, y);
        const distance = Math.hypot(x + 0.5 - mx, y + 0.5 - my);
        const now = wanted.get(key);
        if (!now || distance < now.distance) wanted.set(key, { x, y, distance });
      }
    }
    for (const key of this.pinned.keys()) {
      const [, x, y] = key.split("/").map(Number);
      wanted.set(key, { x, y, distance: -1 });
    }
    return wanted;
  }

  private update() {
    const wanted = this.wanted();
    // Reads no longer wanted stop.
    for (const tile of this.tiles.values())
      if (!wanted.has(tile.key) && (tile.state === "queued" || tile.state === "loading")) {
        tile.abort?.abort();
        this.tiles.delete(tile.key);
      }
    for (const [key, { x, y }] of wanted)
      if (!this.tiles.has(key))
        this.tiles.set(key, { key, x, y, state: "queued", mesh: null, stale: false, built: false, bare: false, abort: null, failures: 0, retryAt: 0 });
    this.evict(wanted);
    this.keepGround();
    this.pump(wanted);
    // Meshes for tiles read while no view drew them (a section read off the map).
    if (this.drawing()) for (const tile of this.tiles.values()) if (tile.state === "ready" && !tile.built && this.making !== tile.key && this.store.drawable(tile.key)) tile.stale = true;
    this.scheduleBuild();
    this.changed();
  }

  private pump(wanted = this.wanted()) {
    const now = performance.now();
    const next = [...this.tiles.values()]
      .filter((tile) => wanted.has(tile.key) && (tile.state === "queued" || (tile.state === "error" && tile.retryAt <= now)))
      .sort((a, b) => wanted.get(a.key)!.distance - wanted.get(b.key)!.distance);
    for (const tile of next) {
      if (this.inFlight >= concurrency) break;
      void this.fetch(tile);
    }
    // Those that failed are read again once their time comes.
    const retries = [...this.tiles.values()].filter((tile) => tile.state === "error" && wanted.has(tile.key) && tile.retryAt > now);
    window.clearTimeout(this.retryTimer);
    if (retries.length) {
      const soonest = Math.min(...retries.map((tile) => tile.retryAt));
      this.retryTimer = window.setTimeout(() => this.update(), Math.max(50, soonest - now));
    }
  }

  private async fetch(tile: Tile) {
    const abort = new AbortController();
    tile.abort = abort;
    tile.state = "loading";
    this.inFlight++;
    let body: StreetTile | null = null;
    let retry = false;
    try {
      const response = await fetch(streetTileUrl(tile.x, tile.y), { signal: abort.signal });
      // Outside Norway, or a tile it won't serve: nothing there.
      if (response.status === 400) body = { ways: [], trees: [], read: "" };
      else if (!response.ok) retry = true;
      else body = (await response.json()) as StreetTile;
    } catch {
      if (abort.signal.aborted) {
        this.inFlight--;
        return this.pump();
      }
      retry = true;
    }
    this.inFlight--;
    tile.abort = null;
    // Gone meanwhile.
    if (this.tiles.get(tile.key) !== tile) return this.pump();
    if (!body || retry) {
      // OpenStreetMap away (503): again in 5, 10, 20 … seconds, a minute at most.
      tile.state = "error";
      tile.failures++;
      tile.retryAt = performance.now() + Math.min(60_000, 5000 * 2 ** (tile.failures - 1));
    } else this.take(tile, body);
    this.pump();
    this.scheduleBuild();
    this.changed();
  }

  private take(tile: Tile, body: StreetTile) {
    tile.state = "ready";
    tile.failures = 0;
    this.store.take(tile.x, tile.y, body);
    this.maker()?.postMessage({ type: "take", x: tile.x, y: tile.y, body } satisfies ToStreets);
    this.read++;
    // Its mesh, and its neighbours' again: a junction in it may reach into theirs.
    if (this.drawing()) {
      tile.stale = this.store.drawable(tile.key);
      for (const next of this.beside(tile)) if (next.state === "ready" && this.store.drawable(next.key)) next.stale = true;
    }
  }

  /** Whether any view draws the streets now. */
  private drawing() {
    for (const view of this.views.values()) if (view) return true;
    return false;
  }

  /** Past the most kept, tiles no view or section needs go, furthest first, and the ways only they held. */
  private evict(wanted: Map<string, unknown>) {
    if (this.tiles.size <= maxTiles) return;
    const centres = [...this.views.values()].flatMap((view) =>
      view ? [[(view.box[0] + view.box[2]) / 2 / tileWorld, (view.box[1] + view.box[3]) / 2 / tileWorld]] : [],
    );
    const away = (tile: Tile) => Math.min(Infinity, ...centres.map(([x, y]) => Math.hypot(tile.x + 0.5 - x, tile.y + 0.5 - y)));
    const spare = [...this.tiles.values()].filter((tile) => !wanted.has(tile.key)).sort((a, b) => away(b) - away(a));
    const gone = spare.slice(0, this.tiles.size - maxTiles);
    if (!gone.length) return;
    for (const tile of gone) {
      this.tiles.delete(tile.key);
      if (tile.mesh) this.version++;
    }
    const keys = gone.map((tile) => tile.key);
    this.store.drop(keys);
    this.worker?.postMessage({ type: "drop", keys } satisfies ToStreets);
    this.read++;
  }

  /** The ground under the tiles kept: read as the first of them comes, and gone with the last. */
  private keepGround() {
    const under = new Set([...this.tiles.values()].map(groundOf));
    for (const [key, meshes] of this.grounds) {
      if (under.has(key)) continue;
      this.grounds.delete(key);
      this.worker?.postMessage({ type: "dropGround", key } satisfies ToStreets);
      if (meshes) this.version++;
    }
    if (!this.drawing() || !basemapEnabled()) return;
    for (const key of under) {
      if (this.grounds.has(key)) continue;
      const maker = this.maker();
      if (!maker) return;
      this.grounds.set(key, null);
      const [, x, y] = key.split("/").map(Number);
      maker.postMessage({ type: "ground", key, x, y } satisfies ToStreets);
    }
  }

  private grounded(key: string, meshes: GroundMesh[]) {
    if (!this.grounds.has(key)) return;
    this.grounds.set(key, meshes);
    for (const tile of this.tiles.values()) if (tile.bare && groundOf(tile) === key) tile.stale = true;
    this.version++;
    this.scheduleBuild();
    this.changed();
  }

  // -------------------------------------------------------------------------
  // Meshes, one at a time, those in a view first.

  /** The worker that makes them, started before the first tile is read, so it's told of every one; null where it can't be had. */
  private maker(): Worker | null {
    if (this.worker !== undefined) return this.worker;
    try {
      this.worker = new Worker(new URL("./street-worker.ts", import.meta.url), { type: "module" });
    } catch {
      return (this.worker = null);
    }
    this.worker.onmessage = ({ data }: MessageEvent<FromStreets>) => (data.type === "mesh" ? this.made(data.key, data.mesh, data.bare) : this.grounded(data.key, data.meshes));
    // Its code gone (a deploy since the page was loaded), or failing: they're made here, on bare ground.
    this.worker.onerror = () => {
      this.worker?.terminate();
      this.worker = null;
      this.grounds.clear();
      this.version++;
      const tile = this.making && this.tiles.get(this.making);
      this.making = null;
      if (tile) tile.stale = true;
      this.scheduleBuild();
    };
    if (this.plans.length) this.worker.postMessage({ type: "replace", plans: this.plans } satisfies ToStreets);
    return this.worker;
  }

  private *beside(tile: Tile): Generator<Tile> {
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const next = this.tiles.get(tileKey(tile.x + dx, tile.y + dy));
      if (next) yield next;
    }
  }

  /** Whether a tile's mesh is to be made now: one made before waits for its neighbours still coming, to be made again once for them all. */
  private due(tile: Tile) {
    if (!tile.stale || tile.state !== "ready") return false;
    return !tile.built || ![...this.beside(tile)].some((next) => next.state === "loading" || next.state === "queued");
  }

  private scheduleBuild() {
    if (this.buildTask || this.making) return;
    if (![...this.tiles.values()].some((tile) => this.due(tile))) return;
    this.buildTask = window.setTimeout(() => {
      this.buildTask = 0;
      this.buildOne();
    });
  }

  private buildOne() {
    const due = [...this.tiles.values()].filter((tile) => this.due(tile));
    if (!due.length) return;
    const wanted = this.wanted();
    const distance = (tile: Tile) => wanted.get(tile.key)?.distance ?? Infinity;
    const tile = due.reduce((a, b) => (distance(b) < distance(a) ? b : a));
    tile.stale = false;
    this.making = tile.key;
    const ground = groundOf(tile);
    if (this.worker) this.worker.postMessage({ type: "mesh", key: tile.key, ...(this.grounds.has(ground) && { ground }) } satisfies ToStreets);
    else this.made(tile.key, this.store.mesh(tile.key));
  }

  private made(key: string, mesh: StreetTileMesh | undefined, bare = false) {
    this.making = null;
    const tile = this.tiles.get(key);
    if (tile?.state === "ready") {
      tile.built = true;
      tile.mesh = mesh ?? null;
      tile.bare = bare;
      // Its ground came as it was made.
      if (bare && this.grounds.get(groundOf(tile))) tile.stale = true;
      this.version++;
      this.changed();
    }
    this.scheduleBuild();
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

/**
 * The ways round some places, as a section or an intersection read off the
 * map needs them: their tiles and those within `metres` of them read (or as
 * kept), Gatebilde on or not. Rejects only where OpenStreetMap answered for
 * none of them.
 */
export const streetsAround = (points: readonly Point[], metres = 60) => streetSource.around(points, metres);
