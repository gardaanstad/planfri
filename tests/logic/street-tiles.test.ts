/** The streets' tiles: what each holds, packed and in a file of them all, and the order they're made in. */
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FromStreets, StreetMaker, type StreetTilePlace } from "../../app/components/street-maker";
import { packStreets, readStreets } from "../../app/lib/street-pack";
import { packFile, StreetPackFile } from "../../app/lib/street-pack-file";
import { type StreetContent, shareOut, blockOf, streetTileOf, tileKey, tileNumber, tilesNear } from "../../app/lib/street-tiles";

/** A place some metres east and north of the middle of the tile Grünerløkka lies in. */
const { x: tx, y: ty } = streetTileOf([59.9225, 10.7585]);
const corner = (x: number, y: number): [number, number] => [(180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** 15))), (x / 2 ** 15) * 360 - 180];
const metre = { lat: 1 / 111_320, lng: 1 / (111_320 * Math.cos((59.92 * Math.PI) / 180)) };
const spot = ([lat, lng]: [number, number], east: number, north: number) => [Math.round((lat + north * metre.lat) * 1e6) / 1e6, Math.round((lng + east * metre.lng) * 1e6) / 1e6];

test("a tile knows the ways and trees just past its edge", () => {
  const west = corner(tx, ty + 0.5);
  const past = (metres: number) => [...tilesNear([...spot(west, -metres, 0), ...spot(west, -metres, 20)], 80)];
  // The tile west of it holds one 60 m off the edge between them, and so does this one; one 100 m off isn't its.
  expect(past(60).sort()).toEqual([tileNumber(tx - 1, ty), tileNumber(tx, ty)]);
  expect(past(100)).toEqual([tileNumber(tx - 1, ty)]);
  // One that cuts a corner of it between two far-off points is in it all the same.
  const north = corner(tx, ty);
  expect([...tilesNear([...spot(north, -300, -40), ...spot(north, 40, 300)], 0)]).toContain(tileNumber(tx, ty - 1));

  const block = blockOf(tx, ty);
  const way = { id: 7, tags: { highway: "residential" }, line: [...spot(west, -60, 0), ...spot(west, -60, 20)] };
  const tiles = shareOut(block, { ways: [way], trees: [...spot(west, -20, 0), ...spot(west, -50, 0)] });
  expect(tiles.get(`${tx}/${ty}`)?.ways).toEqual([way]);
  expect(tiles.get(`${tx}/${ty}`)?.trees).toEqual(spot(west, -20, 0));
  // A fast road is known from further off: what's drawn along it looks further.
  const off = (tags: Record<string, string>) => shareOut(block, { ways: [{ id: 8, tags, line: [...spot(west, -150, 0), ...spot(west, -150, 20)] }], trees: [] }).get(`${tx}/${ty}`)?.ways.length;
  expect([off({ highway: "residential" }), off({ highway: "motorway_link" }), off({ highway: "secondary", maxspeed: "80" })]).toEqual([0, 1, 1]);
});

const content: StreetContent = {
  ways: [
    { id: 4_000_000_123, tags: { highway: "footway", name: "Åsveien" }, line: [59.922511, 10.758499, 59.9226, 10.7584] },
    { id: 23, tags: { highway: "residential", oneway: "yes" }, line: [59.92, 10.75, 59.919999, 10.7512, 59.93, 10.7] },
    { id: 24, tags: { highway: "residential", oneway: "yes" }, line: [-59.92, -10.75, 0, 0] },
  ],
  trees: [59.922, 10.758, 59.921, 10.7591],
};
test("a tile packed is the same unpacked, its ways by their ids", () => {
  const packed = packStreets(content);
  expect(readStreets(packed)).toEqual({ ...content, ways: [content.ways[1], content.ways[2], content.ways[0]] });
  expect(packed.length).toBeLessThan(JSON.stringify(content).length / 2);
  expect(readStreets(packStreets({ ways: [], trees: [] }))).toEqual({ ways: [], trees: [] });
  // As JSON too, as the server sends one it has read itself.
  expect(readStreets(new TextEncoder().encode(JSON.stringify(content)))).toEqual(content);
  expect(() => readStreets(new Uint8Array([99, 0, 0]))).toThrow();
});

test("a file of tiles gives each back by its number, and one cut short isn't one", async () => {
  const folder = await mkdtemp(join(tmpdir(), "streets-"));
  try {
    const tiles = [5, 9, 1_000_000].map((number, i) => ({ number, bytes: new Uint8Array(i * 3 + 1).fill(i + 1) }));
    const bytes = Buffer.concat(packFile(tiles, new Date("2026-12-21T21:22:00Z")));
    const path = join(folder, "norway.pack");
    await writeFile(path, bytes);
    const pack = await StreetPackFile.open(path);
    expect(pack.tiles).toBe(3);
    expect(pack.read.toISOString()).toBe("2026-12-21T21:22:00.000Z");
    for (const { number, bytes } of tiles) expect(await pack.tile(number)).toEqual(bytes as Uint8Array<ArrayBuffer>);
    for (const none of [0, 6, 2_000_000]) expect(await pack.tile(none)).toBeUndefined();
    await pack.close();
    await writeFile(path, bytes.subarray(0, -1));
    await expect(StreetPackFile.open(path)).rejects.toThrow("cut short");
    expect(() => packFile([tiles[1], tiles[0]], new Date())).toThrow("order");
  } finally {
    await rm(folder, { recursive: true });
  }
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
/** A maker whose tiles come when they're let go, and what it says. */
function making() {
  const waiting = new Map<string, (response: Response) => void>();
  const asked: string[] = [];
  globalThis.fetch = ((url: string, { signal }: { signal: AbortSignal }) =>
    new Promise<Response>((resolve, reject) => {
      const key = new URL(url, "http://x").searchParams.get("t")!;
      asked.push(key);
      waiting.set(key, resolve);
      signal.addEventListener("abort", () => reject(new Error("aborted")));
    })) as unknown as typeof fetch;
  const heard: FromStreets[] = [];
  const maker = new StreetMaker((message) => heard.push(message));
  const place = (dx: number): StreetTilePlace => ({ key: tileKey(tx + dx, ty), x: tx + dx, y: ty });
  const way = (dx: number) => ({ id: 1, tags: { highway: "residential", lanes: "2" }, line: [...spot(corner(tx + dx + 0.5, ty + 0.5), -50, 0), ...spot(corner(tx + dx + 0.5, ty + 0.5), 50, 0)] });
  const come = async (dx: number, status = 200) => {
    waiting.get(place(dx).key)!(status === 200 ? new Response(packStreets({ ways: [way(dx)], trees: [] }) as Uint8Array<ArrayBuffer>) : new Response(null, { status }));
    await Bun.sleep(30);
  };
  const made = () => heard.flatMap((message) => (message.type === "mesh" ? [message.key] : []));
  /** Wanted by a page that has heard of all that's made, or of so many. */
  const want = (tiles: (number | StreetTilePlace)[], ahead: number[] = [], known = made().length) =>
    maker.tell({ type: "want", tiles: tiles.map((tile) => (typeof tile === "number" ? place(tile) : tile)), ahead: ahead.map(place), ground: false, heard: known });
  return { maker, heard, asked, place, come, want, made };
}

test("tiles in view are made before those ahead of it, each once, and what's no longer wanted isn't", async () => {
  const { heard, asked, place, come, want, made } = making();
  want([0, 1], [2, 3]);
  expect(asked).toEqual([0, 1, 2, 3].map((dx) => place(dx).key));
  // One ahead waits for the view to be whole, though it came first.
  await come(2);
  expect(made()).toEqual([]);
  await come(1);
  expect(made()).toEqual([place(1).key]);
  await come(0);
  expect(made()).toEqual([1, 0, 2].map((dx) => place(dx).key));
  // The map has moved on: the last isn't waited for, and one wanted again needn't be asked for.
  want([2], []);
  await Bun.sleep(30);
  expect(asked).toHaveLength(4);
  expect(made()).toEqual([1, 0, 2, 2].map((dx) => place(dx).key));
  expect(heard.filter(({ type, key }) => type === "read" && key === place(2).key)).toHaveLength(2);
});

test("a tile asked for again before the page heard it was made isn't made twice, and only the last ask counts", async () => {
  const { place, come, want, made } = making();
  want([0, 1, 2]);
  await come(0);
  expect(made()).toEqual([place(0).key]);
  // As the map moves while tiles are made, the page asks before it has heard.
  want([0, 1, 2], [], 0);
  want([2, 0, 1], [], 0);
  await come(1);
  await come(2);
  expect(made()).toEqual([0, 1, 2].map((dx) => place(dx).key));
  // One it has let go of since is made anew; told of two views at once, only what the last shows.
  want([1]);
  want([0]);
  await Bun.sleep(30);
  expect(made()).toEqual([0, 1, 2, 0].map((dx) => place(dx).key));
});

test("a tile that can't be had is said to be, and one outside Norway is empty", async () => {
  const { heard, place, come, want } = making();
  want([0, 1]);
  await come(0, 503);
  expect(heard).toEqual([{ type: "read", key: place(0).key, bytes: null }]);
  await come(1, 400);
  expect(heard.slice(1).map((message) => [message.type, message.key, message.type === "mesh" && message.mesh])).toEqual([
    ["read", place(1).key, false],
    ["mesh", place(1).key, undefined],
  ]);
});

test("a plan's round goes with the tiles made without what it takes the place of", async () => {
  const { maker, heard, place, come, want } = making();
  want([0]);
  await come(0);
  const [lat, lng] = corner(tx + 0.5, ty + 0.5);
  const line = [-80, 80].map((east) => spot([lat, lng], east, 0) as [number, number]);
  maker.tell({ type: "replace", plans: [{ line, reach: [-8, 8], paths: false }], round: 3 });
  want([0]);
  await Bun.sleep(30);
  const meshes = heard.flatMap((message) => (message.type === "mesh" ? [message] : []));
  expect(meshes.map(({ key, round, bare }) => [key, round, bare])).toEqual([
    [place(0).key, 0, false],
    [place(0).key, 3, false],
  ]);
  expect(meshes[0].mesh).toBeDefined();
  expect(meshes[1].mesh).toBeUndefined();
  // One that does nothing to the streets there leaves the mesh the page has.
  const aside = [-80, 80].map((east) => spot([lat, lng], east, 200) as [number, number]);
  maker.tell({ type: "replace", plans: [], round: 4 });
  want([0]);
  await Bun.sleep(30);
  maker.tell({ type: "replace", plans: [{ line: aside, reach: [-8, 8], paths: false }], round: 5 });
  want([{ ...place(0), again: true }]);
  await Bun.sleep(30);
  const last = heard.at(-1)!;
  expect(last.type === "mesh" && [last.round, last.same, last.mesh]).toEqual([5, undefined, expect.anything()]);
  maker.tell({ type: "replace", plans: [{ line: aside.map(([lat, lng]) => [lat + 1, lng]), reach: [-8, 8], paths: false }], round: 6 });
  want([{ ...place(0), again: true }]);
  maker.tell({ type: "replace", plans: [], round: 7 });
  await Bun.sleep(30);
  want([{ ...place(0), again: true }]);
  await Bun.sleep(30);
  const same = heard.at(-1)!;
  expect(same.type === "mesh" && [same.round, same.same, same.mesh]).toEqual([7, true, undefined]);
});
