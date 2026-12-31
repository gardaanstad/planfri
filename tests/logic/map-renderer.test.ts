import { expect, test } from "bun:test";
import earcut from "earcut";
import { inColumns, TileBuilder, tileColumns, type TileHeader } from "../../app/lib/baked-tiles";
import { extrusionScale, floatLineStride, LineStrip, type MeshData } from "../../app/lib/line-strip";
import { ImageAtlas, pushQuad } from "../../app/components/gl-map/atlas";
import { Fades } from "../../app/components/gl-map/fades";
import { LabelLayer } from "../../app/components/gl-map/label-layer";
import { shapeUnits } from "../../app/components/gl-map/shapes";
import type { GpuTile, TileView } from "../../app/components/gl-map/tiles";
import { defaultStatus, exploreSearch, parseView } from "../../app/lib/explore-state";
import { readTriangles, writeTriangles } from "../../app/lib/triangles";

test("the address keeps the view to a pixel, however close in", () => {
  const at = (zoom: number) => {
    const search = exploreSearch({ query: "", status: defaultStatus, category: [], sort: "", view: { center: [59.9127891, 10.7601712], zoom }, place: "" } as never);
    return parseView(new URLSearchParams(search).get("kart"))!.center;
  };
  for (const zoom of [8, 13, 14.5, 16.5, 17, 19]) {
    const pixels = (256 * 2 ** zoom) / 360;
    expect(Math.abs(at(zoom)[1] - 10.7601712) * pixels).toBeLessThan(1);
    // A degree of latitude here is twice as many as one of longitude.
    expect(Math.abs(at(zoom)[0] - 59.9127891) * pixels * 2).toBeLessThan(1);
  }
});

// ---------------------------------------------------------------------------

/** A strip's vertices: where each is, and how far out of the line it's drawn, in half widths. */
function verticesOf({ vertices }: MeshData) {
  const view = new DataView(vertices);
  return Array.from({ length: vertices.byteLength / floatLineStride }, (_, i) => {
    const at = i * floatLineStride;
    return {
      x: view.getFloat32(at, true),
      y: view.getFloat32(at + 4, true),
      ex: view.getInt16(at + 8, true) / extrusionScale,
      ey: view.getInt16(at + 10, true) / extrusionScale,
    };
  });
}

test("a district's band turns a sharp corner on its mitre, the way the corner points", () => {
  // A triangle with a corner of 40° at its first point, its middle up to the right.
  const angle = (40 * Math.PI) / 180;
  const strip = new LineStrip(true);
  strip.add([0, 0, 1000, 0, 1000 * Math.cos(angle), 1000 * Math.sin(angle), 0, 0], 8, "miter", "butt", 4, true);
  const corner = verticesOf(strip.done()).filter(({ x, y }) => x === 0 && y === 0);
  expect(corner).toHaveLength(2);
  const length = 1 / Math.sin(angle / 2);
  for (const { ex, ey } of corner) {
    expect(Math.hypot(ex, ey)).toBeCloseTo(length, 1);
    // Along the corner's middle, in or out: nothing across it.
    expect(ex * Math.sin(angle / 2) - ey * Math.cos(angle / 2)).toBeCloseTo(0, 1);
  }
});

test("a sharp round corner is drawn whole, its inside too", () => {
  // A right angle, its width 2 (half widths of 1) on lines 100 long.
  const strip = new LineStrip(true);
  strip.add([0, 0, 100, 0, 100, 100], 6, "round", "butt", 2, false);
  const mesh = strip.done();
  const vertices = verticesOf(mesh).map(({ x, y, ex, ey }) => [x + ex, y + ey]);
  let area = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [[ax, ay], [bx, by], [cx, cy]] = [0, 1, 2].map((k) => vertices[mesh.indices[i + k]]);
    area += Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
  }
  // Two arms to the inside corner, 99 long, and the corner itself: a square
  // and two half squares, and the fan's two triangles (a round quarter's π/4 less their cut).
  expect(area).toBeGreaterThan(2 * 2 * 99 + 1 + 2 + 2 * 0.35 - 0.05);
  expect(area).toBeLessThan(2 * 2 * 99 + 1 + 2 + Math.PI / 4 + 0.05);
});

// ---------------------------------------------------------------------------

/** A WebGL that takes everything and draws nothing. */
const blankGl = new Proxy({}, { get: (_, name) => (/^[A-Z\d_]+$/.test(String(name)) ? 0 : () => ({})) }) as WebGL2RenderingContext;

const blankProgram = { program: {}, uniforms: {}, attributes: {} };

/** A street map's tile with names at places on it (0 to 1 across), laid out at its own step alone. */
function tileOf(z: number, x: number, y: number, names: Record<string, [number, number]>): GpuTile {
  const extent = 4096;
  const labels = Object.entries(names).map(([name, [u, v]], i) => ({ name, layer: "place_town", x: u * extent, y: v * extent, order: i }));
  const header: TileHeader = {
    z, x, y, extent, labels,
    fills: [],
    lines: [],
    steps: [{ zoom: z, texts: [], placed: labels.flatMap((_, i) => [i, -30, -8, 30, 8, 0]) }],
    placeInView: true,
  };
  return { key: { z, x, y }, name: `${z}/${x}/${y}`, source: "streets", header, fill: null, line: null, draws: [], steps: [{ letters: null, draws: [] }], used: 0, fresh: false };
}

test("names stay up as the map zooms from one tile's to the next's, and are handed on", async () => {
  const plates = { version: 0, ready: () => [], show: () => {} };
  const fades = new Fades();
  const layer = new LabelLayer(blankGl, blankProgram, plates as never, fades);
  const camera = (zoom: number) => ({ x: 128, y: 128, zoom, width: 800, height: 600 });
  const looks = { looks: { shows: () => true }, batches: [] } as never;
  const place = (view: Omit<TileView, "visits" | "complete">, zoom: number) =>
    layer.update({ ...view, visits: [], complete: !view.pending.size }, camera(zoom), "light", looks, true);
  /** How much of each name shows now, by tile. */
  const seen = () => {
    const inside = layer as unknown as { live: Set<{ tile: GpuTile }>; opacity(set: object, label: number, now: number): number };
    return Object.fromEntries(
      [...inside.live].flatMap((set) =>
        set.tile.header.labels.map(({ name }, i) => [`${set.tile.key.z} ${name}`, inside.opacity(set, i, fades.now())]),
      ),
    );
  };
  const from = tileOf(11, 1024, 1024, { Lillestrøm: [0.5, 0.5], Kjeller: [0.2, 0.7] });
  const to = tileOf(10, 512, 512, { Lillestrøm: [0.25, 0.25], Jessheim: [0.8, 0.8] });

  place({ z: 11, drawn: [from], pending: new Map() }, 12);
  expect(seen()).toEqual({ "11 Lillestrøm": 1, "11 Kjeller": 1 });
  // Zoomed out past the step, the next tile still loading: they stay.
  place({ z: 10, drawn: [], pending: new Map([["10/512/512", null]]) }, 11.9);
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect(seen()).toEqual({ "11 Lillestrøm": 1, "11 Kjeller": 1 });
  // It's in: the name both have stays as it is, the others come and go.
  place({ z: 10, drawn: [to], pending: new Map() }, 11.8);
  const handed = seen();
  expect(handed["10 Lillestrøm"]).toBe(1);
  expect(handed["11 Lillestrøm"]).toBe(0);
  expect(handed["11 Kjeller"]).toBeGreaterThan(0.5);
  expect(handed["10 Jessheim"]).toBeLessThan(0.5);
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect(seen()).toMatchObject({ "10 Lillestrøm": 1, "10 Jessheim": 1, "11 Kjeller": 0 });
});

test("a name under the map's first groups goes at once as they come, and later ones fade", () => {
  const plates = { version: 0, ready: () => [], show: () => {} };
  const fades = new Fades();
  const layer = new LabelLayer(blankGl, blankProgram, plates as never, fades);
  const tile = tileOf(11, 1024, 1024, { Lillestrøm: [0.5, 0.5], Kjeller: [0.2, 0.7] });
  const place = () =>
    layer.update({ z: 11, drawn: [tile], pending: new Map(), visits: [], complete: true }, { x: 128, y: 128, zoom: 12, width: 800, height: 600 }, "light", { looks: { shows: () => true }, batches: [] } as never, false);
  const shows = (label: number) => {
    const inside = layer as unknown as { live: Set<object>; opacity(set: object, label: number, now: number): number };
    return inside.opacity([...inside.live][0], label, fades.now());
  };
  /** A group's mark over the place at these shares of the tile. */
  const over = (x: number, y: number): [number, number, number, number, number, number] => [((1024 + x) * 256) / 2048, ((1024 + y) * 256) / 2048, -10, -10, 10, 10];
  place();
  expect([shows(0), shows(1)]).toEqual([1, 1]);
  layer.setHidden(new Set(), [over(0.2, 0.7)]);
  place();
  expect([shows(0), shows(1)]).toEqual([1, 0]);
  layer.setHidden(new Set(), [over(0.2, 0.7), over(0.5, 0.5)]);
  place();
  expect(shows(0)).toBeGreaterThan(0.5);
  expect(shows(1)).toBe(0);
});

test("a name clears a project's line, and a town's stays though one lies over it", () => {
  const plates = { version: 0, ready: () => [], show: () => {} };
  const fades = new Fades();
  const layer = new LabelLayer(blankGl, blankProgram, plates as never, fades);
  const tile = tileOf(11, 1024, 1024, { Lillestrøm: [0.5, 0.5], Kjeller: [0.2, 0.7], Skedsmo: [0.8, 0.2] });
  tile.header.labels[1].layer = tile.header.labels[2].layer = "place_suburb";
  const place = () =>
    layer.update({ z: 11, drawn: [tile], pending: new Map(), visits: [], complete: true }, { x: 128, y: 128, zoom: 12, width: 800, height: 600 }, "light", { looks: { shows: () => true }, batches: [] } as never, false);
  const shown = () => {
    const inside = layer as unknown as { live: Set<{ values: Float32Array }> };
    return [0, 1, 2].map((label) => [...inside.live][0].values[label * 4] === 1);
  };
  place();
  expect(shown()).toEqual([true, true, true]);
  // A road through the town and the first suburb.
  const world = (u: number, v: number) => [((1024 + u) * 256) / 2048, ((1024 + v) * 256) / 2048];
  const [from, by, to] = [world(0.2, 0.7), world(0.5, 0.5), world(0.6, 0.5)];
  const points = new Float64Array([from, by, to].flatMap(([x, y]) => [(x - from[0]) * shapeUnits, (y - from[1]) * shapeUnits]));
  layer.setLines({ name: "road", lines: [{ origin: from as [number, number], box: [from[0], by[1], to[0], from[1]], points, half: 3 }] });
  place();
  expect(shown()).toEqual([true, false, true]);
  layer.setLines({ name: "", lines: [] });
  place();
  expect(shown()).toEqual([true, true, true]);
});

test("a name set aside stays on its side as the map zooms, rather than hopping back and forth", () => {
  const layer = new LabelLayer(blankGl, blankProgram, { version: 0, ready: () => [], show: () => {} } as never, new Fades());
  const tile = tileOf(11, 1024, 1024, { Asker: [0.5, 0.5] });
  // Over its place, or to the right or left of it.
  tile.header.steps[0].placed = [0, -20, -6, 20, 6, 2, 29, 0, 9, -6, 49, 6, -29, 0, -49, -6, -9, 6];
  const place = () =>
    layer.update({ z: 11, drawn: [tile], pending: new Map(), visits: [], complete: true }, { x: 128, y: 128, zoom: 12, width: 800, height: 600 }, "light", { looks: { shows: () => true }, batches: [] } as never, false);
  const shift = () => [...(layer as unknown as { live: Set<{ values: Float32Array }> }).live][0].values[1];
  const at = (1024.5 * 256) / 2048;
  /** A station's ring so far to the right of the place. */
  const ring = (dx: number): [number, number, number, number, number, number] => [at, at, dx - 3, -3, dx + 3, 3];
  place();
  expect(shift()).toBe(0);
  layer.setHidden(new Set(), [ring(0)]);
  place();
  expect(shift()).toBe(29);
  // Clear again, it's no reason to move; something on its side is.
  layer.setHidden(new Set(), []);
  place();
  expect(shift()).toBe(29);
  layer.setHidden(new Set(), [ring(30)]);
  place();
  expect(shift()).toBe(0);
});

test("triangles written small come back the same ones, turned the same way", () => {
  const trip = (indices: number[]) => {
    const written: number[] = [];
    writeTriangles(indices, (value) => written.push(value));
    const read: [number, number, number][] = [];
    let at = 0;
    readTriangles(() => written[at++], (a, b, c) => read.push([a, b, c]));
    expect(at).toBe(written.length);
    // Each by its corners, in whatever order.
    const named = (triangles: [number, number, number][]) => triangles.map((corners) => [...corners].sort((a, b) => a - b).join()).sort();
    const given = Array.from({ length: indices.length / 3 }, (_, i): [number, number, number] => [indices[i * 3], indices[i * 3 + 1], indices[i * 3 + 2]]);
    expect(named(read)).toEqual(named(given));
    return written.length;
  };
  // A star with a square hole, and as much again beside it.
  const star = Array.from({ length: 40 }, (_, i) => {
    const turn = (i / 40) * 2 * Math.PI;
    const far = i % 2 ? 100 : 60;
    return [far * Math.cos(turn), far * Math.sin(turn)];
  }).flat();
  const shape = earcut([...star, -10, -10, -10, 10, 10, 10, 10, -10], [40]);
  const both = [...shape, ...shape.map((index) => index + 44)];
  const numbers = trip(both);
  // Some three numbers a triangle as they were; now about one, and its bits.
  expect(numbers).toBeLessThan(both.length * 0.6);
  trip([]);
  trip([0, 1, 2]);
  // Three on an edge, and one whose rim edge has another beyond it.
  trip([0, 5, 9, 0, 9, 3, 0, 9, 7, 1, 2, 8, 2, 1, 6]);
});

test("an image on the map is drawn with a clear pixel round it, and no other image's near", () => {
  const atlas = new ImageAtlas(blankGl, { width: 100, height: 60 });
  const image = (id: string, width: number, height: number) => ({ id, ratio: 2, bitmap: { width, height, close() {} } as ImageBitmap });
  /** Where an image is drawn from on the atlas, and how large, in CSS pixels. */
  const drawnOf = (id: string) => {
    const data: number[] = [];
    pushQuad(data, [0, 0, 0, 0], atlas.get(id)!, []);
    const corners = Array.from({ length: 6 }, (_, i) => data.slice(i * 8 + 4, i * 8 + 8));
    const span = (at: number) => [Math.min(...corners.map((corner) => corner[at])), Math.max(...corners.map((corner) => corner[at]))];
    return { x: span(0), y: span(1), u: span(2), v: span(3) };
  };
  expect(atlas.add([image("E 6", 40, 20), image("E 18", 40, 20), image("22", 30, 20)])).toBe(false);
  // Its 40 by 20 pixels are 20 by 10 on screen, and a pixel more, half of one there, on every side.
  const { x, y, u, v } = drawnOf("E 6");
  expect([x, y]).toEqual([[-10.5, 10.5], [-5.5, 5.5]]);
  expect([u[1] - u[0], v[1] - v[0]]).toEqual([42, 22]);
  const all = ["E 6", "E 18", "22"].map(drawnOf);
  for (const one of all) {
    expect(Math.min(one.u[0], one.v[0])).toBeGreaterThanOrEqual(1);
    for (const other of all)
      if (other !== one) expect(Math.max(other.u[0] - one.u[1], one.u[0] - other.u[1], other.v[0] - one.v[1], one.v[0] - other.v[1])).toBeGreaterThanOrEqual(1);
  }
  // No room for a third row: it lets go of them all, and starts again with those after it.
  expect(atlas.add([image("E 39", 60, 20), image("150", 40, 20), image("4", 30, 20)])).toBe(true);
  expect(["E 6", "E 39", "150"].map((id) => atlas.get(id))).toEqual([undefined, undefined, undefined]);
  expect(drawnOf("4").u[0]).toBeGreaterThanOrEqual(1);
});

test("a deepest tile's large batches are drawn by the columns in sight, with every triangle that reaches them", () => {
  // Small ones all over, and a few long ones, as a city's houses are.
  const [points, indices]: [number[], number[]] = [[], []];
  const random = (seed: number) => ((Math.sin(seed) * 43758.5453) % 1 + 1) % 1;
  for (let i = 0; i < 6000; i++) {
    const [x, y, wide] = [random(i) * 4200 - 60, random(i + 0.5) * 4096, i % 900 ? 20 : 600].map(Math.round);
    points.push(x, y, x + wide, y, x, y + 20);
    indices.push(i * 3, i * 3 + 1, i * 3 + 2);
  }
  const tile = new TileBuilder([{ paint: {} } as never, { paint: {} } as never], 14);
  tile.fill(0, points, points.length, indices, indices.length);
  tile.fill(1, points, 12, indices, 6);
  const { fill } = tile.done({ extent: 4096 } as TileHeader);
  const [large, small] = fill.draws;
  expect(small.columns).toBeUndefined();
  expect(inColumns(small, 3, 4)).toEqual([small.first, small.count]);
  const places = new Int16Array(fill.vertices);
  const triangle = (at: number) => [0, 1, 2].map((k) => fill.indices[at + k]);
  const column = (x: number) => Math.max(0, Math.min(tileColumns - 1, Math.floor((x / 4096) * tileColumns)));
  // The same triangles, in another order.
  const own = Array.from({ length: large.count / 3 }, (_, t) => triangle(large.first + t * 3).join());
  expect(own.toSorted()).toEqual(Array.from({ length: 6000 }, (_, i) => [i * 3, i * 3 + 1, i * 3 + 2].join()).toSorted());
  for (const [from, to] of [[0, 0], [5, 7], [15, 15], [0, 15]]) {
    const [first, count] = inColumns(large, from, to);
    const drawn = new Set(Array.from({ length: count / 3 }, (_, t) => first + t * 3));
    for (let at = large.first; at < large.first + large.count; at += 3) {
      const xs = triangle(at).map((corner) => places[corner * 4]);
      if (column(Math.min(...xs)) <= to && column(Math.max(...xs)) >= from) expect(drawn.has(at)).toBe(true);
    }
    if (to - from < 3) expect(count).toBeLessThan(large.count / 2);
  }
});
