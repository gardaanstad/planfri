import type { GlMap } from "../app/components/gl-map/gl-map";
import { scaleBar } from "../app/components/map-view";
import type { Page } from "@playwright/test";
import { baseMapOn, drawnLayers, expect, pressOnMap, settled, test, wholeList } from "./support";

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

test("a mouse's notch in Firefox, told of in lines, zooms half a step, never past it and back", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?kart=62.0000,3.0000,8");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  await settled(page);
  const { zooms } = await watchZoom(page);
  const turn = (notches: number) =>
    page.locator("[data-map-canvas]").evaluate((canvas, notches) => {
      // As Firefox has it: pixels, a line 19 of them, once a delta is read before the mode; and quick notches' lines added up in one event.
      const event = new WheelEvent("wheel", { clientX: 1000, clientY: 450, bubbles: true, cancelable: true });
      let mode: number | null = null;
      const lines = -6 * notches;
      Object.defineProperties(event, {
        deltaMode: { get: () => (mode ??= 1) },
        deltaY: { get: () => ((mode ??= 0) ? lines : lines * 19) },
        wheelDeltaY: { value: 120 },
      });
      canvas.dispatchEvent(event);
    }, notches);
  await turn(1);
  await expect.poll(() => kart(page)[2]).toBe(8.5);
  await turn(2);
  await expect.poll(() => kart(page)[2]).toBe(9.5);
  const all = await zooms();
  expect(all.filter((zoom, i) => i && zoom < all[i - 1] - 1e-9)).toEqual([]);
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
  // Those under the list have stand-ins too, and none elsewhere in the country.
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  const boxes = await standIns.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as DOMRect));
  for (const { left, right, top, bottom } of boxes) {
    expect(right).toBeGreaterThanOrEqual(view.x);
    expect(left).toBeLessThanOrEqual(view.x + view.width);
    expect(bottom).toBeGreaterThanOrEqual(view.y);
    expect(top).toBeLessThanOrEqual(view.y + view.height);
  }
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

test("the scale bar is the view's on a page opened on a project", async ({ page }) => {
  await page.goto("/prosjekt/follobanen");
  await expect(page.locator("[data-map-view]")).toBeVisible();
  const viewNow = () =>
    page.evaluate(() => (document.querySelector("[data-map-view]") as Element & { glMapForTests?: GlMap }).glMapForTests!.surface.view());
  // Framed on it, from the whole of Norway the map was made on.
  await expect.poll(async () => (await viewNow()).zoom).toBeGreaterThan(8);
  await expect(page.locator("[data-map-scale]")).toHaveText(scaleBar(await viewNow(), 80).label);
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
  await wholeList(page);
  await page.getByRole("link", { name: /Fornebubanen/ }).first().click();
  await expect(page).toHaveURL(/\/prosjekt\/fornebubanen/);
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
    await settled(page);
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

test("where the baked overview can't be had, MapLibre draws the map", async ({ page }) => {
  await baseMapOn(page);
  await page.route("**/baked-*/**", (route) => route.fulfill({ status: 404 }));
  await page.goto("/?kart=59.9100,10.7500,13");
  // Asked for three times over first, then MapLibre's megabyte.
  await expect(page.locator("[data-basemap]")).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
  expect(
    await page.locator("[data-map-view]").evaluate((element) => "mapForTests" in element),
  ).toBe(true);
  // The projects on it, and pressed as on the map's own.
  expect(Object.keys(await drawnLayers(page, "bispevika-sor")).length).toBeGreaterThan(0);
  await pressOnMap(page, "bispevika-sor");
  await expect(page).toHaveURL(/\/prosjekt\/bispevika-sor/);
});
