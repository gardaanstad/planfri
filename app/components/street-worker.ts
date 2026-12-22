/**
 * Gatebilde's meshes made off the page's thread: laying a tile's streets out
 * and filling the ground between them takes some tens of milliseconds on a
 * desktop and several times that on a phone. It keeps the streets read as
 * the page does (street-source.ts), told of each tile as it comes or goes;
 * and the ground round them (gl-map/vector/ground.ts), which it reads
 * itself from the base map's tiles, a map's own fetches of them kept in the
 * browser's cache.
 */
import { bakedBase } from "../lib/basemap";
import type { Manifest } from "../lib/baked-tiles";
import { groundZoom } from "../lib/ground-look";
import type { Laying } from "../lib/street-replaced";
import { type StreetTileMesh, StreetStore } from "../lib/street-store";
import type { StreetTile } from "../lib/street-tiles";
import { NoTile, readAt, sourceTile } from "./gl-map/source-tile";
import { type GroundMesh, type TileGround, tileGround } from "./gl-map/vector/ground";

/**
 * A tile as read, tiles let go of, the plans that show, the ground of a
 * base map's tile to read or let go of, or a tile's mesh to make (`ground`:
 * the ground it lies on, where that's asked for).
 */
export type ToStreets =
  | { type: "take"; x: number; y: number; body: StreetTile }
  | { type: "drop"; keys: string[] }
  | { type: "replace"; plans: readonly Laying[] }
  | { type: "ground"; key: string; x: number; y: number }
  | { type: "dropGround"; key: string }
  | { type: "mesh"; key: string; ground?: string };
/** A tile's mesh (`bare`: made before the ground it lies on was in), or a base map's tile's ground. */
export type FromStreets = { type: "mesh"; key: string; mesh: StreetTileMesh | undefined; bare: boolean } | { type: "ground"; key: string; meshes: GroundMesh[] };

type WorkerScope = {
  postMessage: (message: FromStreets, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<ToStreets>) => void) | null;
};
const scope = self as unknown as WorkerScope;
const store = new StreetStore();

/** The base map's tiles whose ground is wanted: `first` settles as the first try at it does. */
type Kept = { abort: AbortController; shapes?: Omit<TileGround, "meshes">; first: Promise<void> };
const grounds = new Map<string, Kept>();
/** How long a tile's mesh waits for ground on its way, rather than be made twice, in milliseconds. */
const patience = 600;

/** The version of the tiles the map reads: what the overview was baked from, for its own fetches to be found in the browser's cache; none baked, the latest. */
let version: Promise<void> | null = null;
const versionRead = () =>
  (version ??= fetch(`${bakedBase}manifest.json`)
    .then((response) => (response.ok ? (response.json() as Promise<Manifest>) : null))
    .then((manifest) => {
      if (manifest) readAt(manifest.source);
    })
    .catch(() => {}));

function readGround(key: string, x: number, y: number) {
  const abort = new AbortController();
  const { signal } = abort;
  const read = async (tries: number): Promise<void> => {
    try {
      await versionRead();
      const bytes = await sourceTile(groundZoom, x, y, signal);
      if (signal.aborted) return;
      const { meshes, walls, lawns } = tileGround(key, x, y, bytes);
      kept.shapes = { walls, lawns };
      scope.postMessage({ type: "ground", key, meshes }, meshes.flatMap(({ vertices, out, indices }) => [vertices.buffer, out.buffer, indices.buffer] as ArrayBuffer[]));
    } catch (error) {
      // None there, or no longer wanted; else again in 5, 10, 20 … seconds, a minute at most.
      if (signal.aborted || error instanceof NoTile) return;
      setTimeout(() => {
        if (!signal.aborted) void read(tries + 1);
      }, Math.min(60_000, 5000 * 2 ** tries));
    }
  };
  const kept: Kept = { abort, first: Promise.resolve() };
  grounds.set(key, kept);
  kept.first = read(0);
}

async function make(key: string, ground?: string) {
  const under = ground ? grounds.get(ground) : undefined;
  if (under && !under.shapes) await Promise.race([under.first, new Promise((resolve) => setTimeout(resolve, patience))]);
  const mesh = store.mesh(key, under?.shapes);
  scope.postMessage({ type: "mesh", key, mesh, bare: Boolean(ground && !under?.shapes) }, mesh ? [mesh.vertices.buffer as ArrayBuffer, mesh.indices.buffer as ArrayBuffer] : []);
}

scope.onmessage = ({ data }) => {
  if (data.type === "take") store.take(data.x, data.y, data.body);
  else if (data.type === "drop") store.drop(data.keys);
  else if (data.type === "replace") store.replace(data.plans);
  else if (data.type === "ground") readGround(data.key, data.x, data.y);
  else if (data.type === "dropGround") {
    grounds.get(data.key)?.abort.abort();
    grounds.delete(data.key);
  } else void make(data.key, data.ground);
};
