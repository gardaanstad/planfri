/** Which streets are asked for as the map moves, and that a tile several need is read once. */
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { serveTiles, sharedTile, TilePort } from "../../app/components/gl-map/shared-tile";
import { NoTile, readAt } from "../../app/components/gl-map/source-tile";
import type { ToStreets } from "../../app/components/street-maker";
import type { StreetView } from "../../app/components/street-source";
import { streetTileOf, tileKey, tileWorld } from "../../app/lib/street-tiles";

const { x: tx, y: ty } = streetTileOf([59.9225, 10.7585]);
/** A phone's view, its middle in the middle of a tile some tiles east. */
function viewAt(east: number, zoom: number): StreetView {
  const [x, y] = [(tx + east + 0.5) * tileWorld, (ty + 0.5) * tileWorld];
  const [w, h] = [390 / 2 ** zoom / 2, 600 / 2 ** zoom / 2];
  return { zoom, box: [x - w, y - h, x + w, y + h] };
}
const tile = (east: number, south = 0) => tileKey(tx + east, ty + south);

/** What each worker the source starts is told. */
const workers: { told: ToStreets[]; say: (data: unknown) => void }[] = [];
const realWorker = globalThis.Worker;
/** What the page's browser is taken for: a phone with four cores, not Safari. */
const browser = { hardwareConcurrency: 4, vendor: "" };
const real = Object.fromEntries(Object.keys(browser).map((name) => [name, Object.getOwnPropertyDescriptor(navigator, name)]));
let source: (typeof import("../../app/components/street-source"))["streetSource"];
beforeAll(async () => {
  globalThis.Worker = class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    told: ToStreets[] = [];
    constructor() {
      workers.push({ told: this.told, say: (data) => this.onmessage?.({ data }) });
    }
    postMessage(message: ToStreets) {
      this.told.push(message);
    }
    terminate() {}
  } as unknown as typeof Worker;
  for (const [name, value] of Object.entries(browser)) Object.defineProperty(navigator, name, { value, configurable: true });
  ({ streetSource: source } = await import("../../app/components/street-source"));
});
afterAll(() => {
  globalThis.Worker = realWorker;
  for (const [name, own] of Object.entries(real)) {
    if (own) Object.defineProperty(navigator, name, own);
    else Reflect.deleteProperty(navigator, name);
  }
});
/** What's wanted now of all of them: in view, and ahead of it. */
const wanted = () => {
  const last = workers.flatMap(({ told }) => told.filter((message) => message.type === "want").at(-1) ?? []);
  const keys = (kind: "tiles" | "ahead") => last.flatMap((want) => want[kind].map(({ key }) => key)).sort();
  return { tiles: keys("tiles"), ahead: keys("ahead") };
};

test("the streets asked for are those where the map is going, and a few before it's close enough", () => {
  const id = Symbol("map");
  // Too far out for any, and on its way no closer.
  source.follow(id, viewAt(0, 12));
  expect(workers).toHaveLength(0);
  // Near, the one in the middle, once it has stood still; not as it's panned there.
  source.follow(id, viewAt(0, 14));
  expect(wanted()).toEqual({ tiles: [], ahead: [] });
  source.follow(id, viewAt(0, 14), undefined, true);
  expect(wanted()).toEqual({ tiles: [], ahead: [tile(0)] });
  // Flown elsewhere from there, those at its end from the first frame, none it passes.
  source.follow(id, viewAt(0, 13.5), viewAt(9, 18), true);
  expect(wanted().tiles).toEqual([tile(9)]);
  source.follow(id, viewAt(4, 17), viewAt(9, 18));
  expect(wanted().tiles).toEqual([tile(9)]);
  // Close in and in the hand, the view's own.
  source.follow(id, viewAt(20, 18));
  expect(wanted().tiles).toEqual([tile(20)]);
  // Where many are in view, two make them on a phone that says it has four cores.
  source.follow(id, viewAt(20, 15.5));
  expect(workers).toHaveLength(2);
  expect(wanted().tiles.length).toBeGreaterThan(5);
  source.leave(id);
});

test("a tile made as the plans changed elsewhere is as it should be, one they changed in is made again", () => {
  const id = Symbol("map");
  source.follow(id, viewAt(30, 18));
  const { round } = workers[0].told.filter((message) => message.type === "replace").at(-1)!;
  const box = (east: number): [number, number, number, number] => [(tx + east + 0.4) * tileWorld, (ty + 0.4) * tileWorld, (tx + east + 0.6) * tileWorld, (ty + 0.6) * tileWorld];
  const made = () => workers[0].say({ type: "mesh", key: tile(30), round, bare: false });
  // The mesh comes from before the change: untouched by it, it isn't asked for again.
  source.plan([], [box(33)], []);
  made();
  source.follow(id, viewAt(30, 18.2));
  expect(wanted().tiles).toEqual([]);
  source.plan([], [box(30)], []);
  expect(wanted().tiles).toEqual([tile(30)]);
  source.leave(id);
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
test("a tile several need at once is fetched once, stopped only when none of them does, and handed on down a port", async () => {
  readAt("test");
  const asked: string[] = [];
  const stopped: string[] = [];
  globalThis.fetch = ((url: string, { signal }: { signal: AbortSignal }) => {
    asked.push(url.split("/").slice(-3).join("/"));
    return new Promise<Response>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(stopped.push(url)));
      setTimeout(() => resolve(url.includes("/9/9") ? new Response(null, { status: 204 }) : new Response(new Uint8Array([1, 2, 3]))), 20);
    });
  }) as unknown as typeof fetch;
  const { port1, port2 } = new MessageChannel();
  serveTiles(port1);
  const there = new TilePort(port2);
  const never = new AbortController().signal;
  const gone = new AbortController();
  const dropped = sharedTile(14, 1, 2, gone.signal).catch(() => "let go of");
  const [here, handedOn] = [sharedTile(14, 1, 2, never), there.tile(14, 1, 2, never)];
  gone.abort();
  expect([await dropped, await here, [...(await handedOn)]]).toEqual(["let go of", new Uint8Array([1, 2, 3]), [1, 2, 3]]);
  expect([asked, stopped]).toEqual([["14/1/2.pbf"], []]);
  // Kept for the next who asks; and one there's none of is said to be.
  await there.tile(14, 1, 2, never);
  expect(asked).toHaveLength(1);
  await expect(there.tile(14, 9, 9, never)).rejects.toBeInstanceOf(NoTile);
  // No one waits for it any more: it's stopped, and fetched anew when asked for.
  const alone = new AbortController();
  const last = sharedTile(14, 3, 4, alone.signal).catch(() => "let go of");
  alone.abort();
  expect([await last, stopped.length]).toEqual(["let go of", 1]);
  await sharedTile(14, 3, 4, never);
  expect(asked.filter((url) => url === "14/3/4.pbf")).toHaveLength(2);
  there.close();
  port1.close();
});
