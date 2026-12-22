import earcut from "earcut";
import { extrusionScale, floatLineStride, LineStrip, type MeshData, type TileHeader } from "../app/lib/baked-tiles";
import { Fades } from "../app/components/gl-map/fades";
import { LabelLayer } from "../app/components/gl-map/label-layer";
import type { GpuTile, TileView } from "../app/components/gl-map/tiles";
import type { GlMap } from "../app/components/gl-map/gl-map";
import { defaultStatus, exploreSearch, parseView } from "../app/lib/explore-state";
import { readTriangles, writeTriangles } from "../app/lib/triangles";
import { expect, type Page } from "@playwright/test";
import { test } from "./support";

// The map's own renderer (app/components/gl-map/): its hand and animations,
// on a map; its lines and labels, on their own, as the specs' builds have no
// base map to draw them on.

/** The map's zoom at each frame from now on, in `window.zooms`, and the wheel's turns as they reach it, in `window.turns`. */
async function watchZoom(page: Page) {
  await page.evaluate(() => {
    const watched = window as unknown as { zooms: number[]; turns: number[] };
    watched.zooms = [];
    watched.turns = [];
    window.addEventListener("wheel", (event) => watched.turns.push(event.deltaY), { passive: true });
    const map = (document.querySelector("[data-map-view]") as Element & { glMapForTests?: GlMap }).glMapForTests!;
    const frame = () => {
      watched.zooms.push(map.getZoom());
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  return {
    zooms: () => page.evaluate(() => (window as unknown as { zooms: number[] }).zooms),
    turned: () => page.evaluate(() => (window as unknown as { turns: number[] }).turns.reduce((sum, turn) => sum + turn, 0)),
  };
}

/** The place under a point of the map. */
const placeAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([x, y]) => {
      const element = document.querySelector("[data-map-view]") as Element & { glMapForTests?: GlMap };
      const { left, top } = element.getBoundingClientRect();
      return element.glMapForTests!.unproject(x - left, y - top);
    },
    [x, y],
  );

const kart = (page: Page) => (new URL(page.url()).searchParams.get("kart") ?? "").split(",").map(Number);

test("a trackpad's small steps zoom the map as they come, never back on the way, and settle on a step", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?kart=62.0000,3.0000,8");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  const { zooms, turned } = await watchZoom(page);
  await page.mouse.move(1000, 450);
  // One about every frame, not waiting for the last to be handled.
  const session = await page.context().newCDPSession(page);
  const turns: Promise<unknown>[] = [];
  for (let i = 0; i < 40; i++) {
    turns.push(session.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 1000, y: 450, deltaX: 0, deltaY: -10 }));
    await page.waitForTimeout(12);
  }
  await Promise.all(turns);
  await expect(page.locator("[data-project-map]")).toHaveAttribute("data-basemap", "idle");
  // As far as the wheel turned, 200 a step, before it settled.
  const target = 8 - (await turned()) / 200;
  expect(target).toBeGreaterThan(8.5);
  const all = await zooms();
  const there = all.findIndex((zoom) => zoom > target - 0.01);
  expect(there).toBeGreaterThan(0);
  expect(all.slice(1, there + 1).filter((zoom, i) => zoom < all[i] - 1e-9)).toEqual([]);
  await expect.poll(() => kart(page)[2]).toBe(Math.round(target * 2) / 2);
});

test("a mouse wheel's notch zooms half a step, and a second goes on from where the first was going", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?kart=62.0000,3.0000,8");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  await page.mouse.move(1000, 450);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => kart(page)[2]).toBe(9.5);
});

test("two quick presses of Zoom inn are two steps", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?kart=62.0000,3.0000,8");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  // Within the first one's quarter of a second.
  await page.getByRole("button", { name: "Zoom inn" }).evaluate((button: HTMLElement) => {
    button.click();
    setTimeout(() => button.click(), 100);
  });
  await expect.poll(() => kart(page)[2]).toBe(10);
});

test("an arrow key pressed again before the map has stopped moves it on as far again", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?kart=62.0000,3.0000,8");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  const canvas = page.locator("[data-map-canvas]");
  await canvas.focus();
  await canvas.evaluate((element) => {
    const press = () => element.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    press();
    setTimeout(press, 60);
  });
  // 200 pixels, where the world is 256 pixels at zoom 0 for its 360 degrees.
  await expect.poll(() => kart(page)[1]).toBeCloseTo(3 + (200 / (256 * 2 ** 8)) * 360, 2);
});

test("a box drawn with Shift is zoomed to, in the map beside the list, and Escape puts one away", async ({ page }) => {
  await page.goto("/?kart=62.0000,3.0000,8");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  const box = page.locator(".map-marquee");
  const drag = async () => {
    await page.keyboard.down("Shift");
    await page.mouse.move(800, 300);
    await page.mouse.down();
    await page.mouse.move(1000, 420, { steps: 4 });
    await expect(box).toBeVisible();
  };
  await drag();
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  expect(kart(page)).toEqual([62, 3, 8]);
  const corners = [await placeAt(page, 800, 300), await placeAt(page, 1000, 420)];
  await drag();
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(box).toHaveCount(0);
  await expect.poll(() => kart(page)[2]).toBeGreaterThan(9.5);
  // Both corners in sight, right of the list.
  const list = (await page.locator("[data-sidebar-bar]").first().boundingBox())!;
  const [topLeft, bottomRight] = [await placeAt(page, list.x + list.width, 0), await placeAt(page, page.viewportSize()!.width, page.viewportSize()!.height)];
  for (const [lat, lng] of corners) {
    expect(lat).toBeLessThan(topLeft[0]);
    expect(lat).toBeGreaterThan(bottomRight[0]);
    expect(lng).toBeGreaterThan(topLeft[1]);
    expect(lng).toBeLessThan(bottomRight[1]);
  }
});

test("a trackpad's pinch in Safari, told of in its own events, zooms the map and not the page", async ({ page }) => {
  await page.goto("/?kart=62.0000,3.0000,8");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  const before = await placeAt(page, 1000, 400);
  const taken = await page.locator("[data-map-canvas]").evaluate((element) =>
    (
      [
        ["gesturestart", 1],
        ["gesturechange", 1.5],
        ["gesturechange", 2.1],
        ["gestureend", 2.1],
      ] as const
    ).map(([type, scale]) => !element.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 1000, clientY: 400 }), { scale }))),
  );
  expect(taken).toEqual([true, true, true, true]);
  await expect.poll(() => kart(page)[2]).toBe(9);
  // What was between the fingers stays there.
  const after = await placeAt(page, 1000, 400);
  expect(after[0]).toBeCloseTo(before[0], 3);
  expect(after[1]).toBeCloseTo(before[1], 3);
});

/** The box of what's in sight of the map, past the list. */
const inSight = (page: Page) =>
  page.evaluate(() => {
    const element = document.querySelector("[data-map-view]") as Element & { glMapForTests?: GlMap };
    const { left, top } = element.getBoundingClientRect();
    const [x0, y0, x1, y1] = element.glMapForTests!.surface.sight();
    return { left: left + x0, top: top + y0, right: left + x1, bottom: top + y1 };
  });

test("Tab goes through what's in sight on the map, not the projects out of view or under the list", async ({ page }) => {
  await page.goto("/?kart=59.9100,10.7500,12");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  const standIns = page.locator("[data-map-stand-ins] button");
  await expect(standIns.first()).toBeAttached();
  // The seeds elsewhere in the country have stand-ins too.
  const sight = await inSight(page);
  expect(sight.left).toBeGreaterThan(300);
  await page.locator("[data-map-canvas]").focus();
  const seen: string[] = [];
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const active = document.activeElement!;
      if (!active.closest("[data-map-view]")) return null;
      const { left, top, right, bottom } = active.getBoundingClientRect();
      return { name: active.getAttribute("aria-label") ?? "", left, top, right, bottom };
    });
    if (!at) break;
    seen.push(at.name);
    expect(at.right, at.name).toBeGreaterThanOrEqual(sight.left);
    expect(at.left, at.name).toBeLessThanOrEqual(sight.right);
    expect(at.bottom, at.name).toBeGreaterThanOrEqual(sight.top);
    expect(at.top, at.name).toBeLessThanOrEqual(sight.bottom);
  }
  expect(seen.length).toBeGreaterThan(2);
  expect(seen.length).toBeLessThan(await standIns.count());
});

test("a tooltip keeps to the map in sight: under its point at the top, aside of it by the list and the edge", async ({ page }) => {
  await page.goto("/?kart=59.9100,10.7500,12");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  await page.evaluate(() => {
    const element = document.querySelector("[data-map-view]") as Element & { glMapForTests?: GlMap };
    const { surface } = element.glMapForTests!;
    // A tooltip as the layers make them, on the map as it is.
    const tooltip = document.createElement("div");
    tooltip.id = "wanted";
    Object.assign(window, { surface });
  });
  const sight = await inSight(page);
  const tooltip = page.locator(".project-tooltip");
  const spots = {
    top: { x: (sight.left + sight.right) / 2, y: sight.top + 20 },
    list: { x: sight.left + 12, y: 400 },
    edge: { x: sight.right - 12, y: 400 },
  };
  for (const [name, spot] of Object.entries(spots)) {
    // A project's point brought to the spot, and hovered there.
    const at = await page.evaluate((spot) => {
      const element = document.querySelector("[data-map-view]") as Element & {
        glMapForTests?: GlMap;
        ownMapForTests?: { pointsOf: (id: string) => [number, number][] };
      };
      const map = element.glMapForTests!;
      const own = element.ownMapForTests!;
      const from = own.pointsOf("fornebubanen")[0];
      map.panBy(from[0] - spot.x, from[1] - spot.y, 0);
      return own.pointsOf("fornebubanen")[0];
    }, spot);
    expect(Math.hypot(at[0] - spot.x, at[1] - spot.y), name).toBeLessThan(2);
    await page.mouse.move(at[0], at[1] + 60);
    await page.mouse.move(at[0], at[1], { steps: 3 });
    await expect(tooltip, name).toHaveCount(1);
    const box = (await tooltip.boundingBox())!;
    expect(box.x, name).toBeGreaterThanOrEqual(sight.left);
    expect(box.x + box.width, name).toBeLessThanOrEqual(sight.right);
    expect(box.y, name).toBeGreaterThanOrEqual(sight.top);
    if (name === "top") expect(box.y).toBeGreaterThan(at[1]);
    else expect(box.y + box.height, name).toBeLessThan(at[1]);
    // Over or under the point it names, however far aside.
    expect(box.x, name).toBeLessThan(at[0]);
    expect(box.x + box.width, name).toBeGreaterThan(at[0]);
  }
});

test("where the browser has no WebGL, the map says so and the list still works", async ({ page }) => {
  await page.addInitScript(() => {
    delete (HTMLCanvasElement.prototype as Partial<HTMLCanvasElement>).transferControlToOffscreen;
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith("webgl") ? null : (getContext as (...args: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof getContext;
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Kartet kan ikke vises her" })).toBeVisible();
  await expect(page.locator("[data-map-loading]")).toHaveCount(0);
  await page.getByRole("link", { name: /Fornebubanen/ }).first().click();
  await expect(page).toHaveURL(/\/prosjekt\/fornebubanen/);
});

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

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("two fingers tapped zoom out a step, around where they were; held, they don't", async ({ page }) => {
    await page.goto("/?kart=62.0000,3.0000,8");
    await expect(page.locator("[data-map-view]")).toBeVisible();
    const session = await page.context().newCDPSession(page);
    const fingers = [
      { x: 150, y: 200, id: 0 },
      { x: 220, y: 220, id: 1 },
    ];
    const touch = (type: "touchStart" | "touchEnd") => session.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : fingers });
    await touch("touchStart");
    await page.waitForTimeout(400);
    await touch("touchEnd");
    await page.waitForTimeout(300);
    expect(kart(page)[2]).toBe(8);
    await touch("touchStart");
    await touch("touchEnd");
    await expect.poll(() => kart(page)[2]).toBe(7);
  });

  test("a pinch goes on as a drag once one finger lifts, and settles on a step with the other", async ({ page }) => {
    await page.goto("/?kart=62.0000,3.0000,8");
    await expect(page.locator("[data-map-view]")).toBeVisible();
    const session = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: [x: number, y: number, id: number][]) =>
      session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });
    await touch("touchStart", [160, 160, 0], [220, 160, 1]);
    // Half again as far apart: 0.58 of a zoom step in.
    for (const spread of [5, 10, 15]) await touch("touchMove", [160 - spread, 160, 0], [220 + spread, 160, 1]);
    // The left one lifts; the other takes the map along: east comes in from the right.
    await touch("touchEnd", [145, 160, 0]);
    for (const x of [215, 195, 175, 155]) await touch("touchMove", [x, 160, 1]);
    await page.waitForTimeout(250);
    await touch("touchEnd");
    await expect.poll(() => kart(page)[2]).toBe(8.5);
    // 80 pixels at zoom 8.5 are a third of a degree and more; the zoom about the middle of the pinch, far less.
    expect(kart(page)[1]).toBeGreaterThan(3.25);
  });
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
