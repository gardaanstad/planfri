import { devices, expect, type Locator } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Point } from "../app/lib/data";
import type { OsmLine } from "../app/lib/osm-candidates";
import {
  allFamilies,
  lineFamilies,
  SnapNetwork,
  type XY,
} from "../app/lib/osm-snap";
import { seedProjects } from "../scripts/seed-data";
import { apart, member, mutation, projectAction, signIn, uniqueName, addressOf, test } from "./support";

// A small patch of world: cells of 1e-4, points joining within 1e-8.
const network = () => new SnapNetwork(1e-4, 1e-8);
const o = 0.5;
const at = (x: number, y: number): XY => [o + x * 1e-5, o + y * 1e-5];

test.describe("the snapping network", () => {
  test("a route follows the line it's on, keeping to lines as major", () => {
    const net = network();
    // A motorway curving north between two points; a footway cuts across.
    net.addLine([at(0, 0), at(5, -4), at(10, -5), at(15, -4), at(20, 0)], "road", 3);
    net.addLine([at(0, 0), at(20, 0)], "road", 0);
    const from = net.nearest(at(0.2, -0.1), 1e-5, { families: lineFamilies })!;
    const to = net.nearest(at(19.8, -0.1), 1e-5, { families: lineFamilies, prefer: from })!;
    expect(from.node).toBeDefined();
    // Both ends meet the footway too; preferring the motorway keeps to it.
    const path = net.route({ ...from, rank: 3 }, { ...to, rank: 3 }, 1)!;
    expect(path).toHaveLength(4);
    expect(path[1]).toEqual(at(10, -5));
    // From a footway, the footway is the way.
    expect(net.route({ ...from, rank: 0 }, { ...to, rank: 0 }, 1)).toEqual([at(20, 0)]);
    // Too long a way round is no way.
    expect(net.route({ ...from, rank: 3 }, { ...to, rank: 3 }, 21e-5)).toBeNull();
  });

  test("corners win over the line near them; points along a curve don't", () => {
    const net = network();
    net.addLine([at(0, 0), at(10, 0.2), at(20, 0)], "rail", 3);
    net.addLine([at(20, 0), at(20, 10)], "rail", 3);
    // Near a gentle bend: a spot on the line, under the pointer.
    const bend = net.nearest(at(7, 1), 2e-5, { families: lineFamilies })!;
    expect(bend.node).toBeUndefined();
    expect(bend.at[0]).toBeCloseTo(at(7, 0)[0], 6);
    // Near a turn: the corner itself.
    const corner = net.nearest(at(19.5, 0.5), 2e-5, { families: lineFamilies })!;
    expect(corner.at).toEqual(at(20, 0));
    // Outlines are for areas only.
    const outline = network();
    outline.addLine([at(0, 0), at(10, 0), at(10, 10), at(0, 0)], "area", 0);
    expect(outline.nearest(at(5, 1), 2e-5, { families: lineFamilies })).toBeNull();
    expect(outline.nearest(at(5, 1), 2e-5, { families: allFamilies })).not.toBeNull();
  });

  test("a line stopping on another joins it, and routes don't change family", () => {
    const net = network();
    net.addLine([at(0, 0), at(20, 0)], "road", 2);
    // Ends on the first line without sharing a point with it.
    const ends = net.addLine([at(10, 10), at(10, 1e-4)], "road", 2);
    net.join(ends);
    const from = net.nearest(at(0, 0), 1e-5, { families: lineFamilies })!;
    const to = net.nearest(at(10, 10), 1e-5, { families: lineFamilies })!;
    expect(net.route(from, to, 1)).toEqual([at(10, 1e-4), at(10, 10)]);
    net.addLine([at(0, 5), at(5, 5)], "rail", 3);
    const rail = net.nearest(at(5, 5), 1e-5, { families: lineFamilies })!;
    expect(net.route(from, rail, 1)).toBeNull();
  });
});

test("drawing snaps to OpenStreetMap's lines, follows them between clicks, and can be switched off", async ({
  page,
  context,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "snapping-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const start: Point = [62.05, 9.1];
  const end: Point = [62.056, 9.12];
  expect(
    (
      await mutation(
        request,
        "/api/community",
        {
          action: "project",
          project: apart(seedProjects[0], {
            id,
            title: "Test av festing",
            updates: [],
            geometryType: "line",
            geometry: [start, end],
            center: start,
          }),
          create: true,
        },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  // A railway under construction arcing north between the project's ends.
  const arc = (t: number): Point => [
    start[0] + (end[0] - start[0]) * t + 0.0015 * Math.sin(Math.PI * t),
    start[1] + (end[1] - start[1]) * t,
  ];
  const line: OsmLine = {
    kind: "rail",
    mode: "rail",
    points: Array.from({ length: 25 }, (_, i) => arc(i / 24)),
  };
  await page.route("**/api/osm-lines", (route) =>
    route.fulfill({ json: { lines: [line] } }),
  );
  await signIn(context, moderator);
  await page.goto(`${await addressOf(id)}`);
  await projectAction(page, "Rediger prosjekt");
  const surface = page.locator("[data-draw-surface-map]");
  const vertices = surface.locator(".draw-vertex");
  await expect(vertices).toHaveCount(2);
  // The map frames the two ends: from them, where any point is on screen.
  const centre = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const a = await centre(vertices.first());
  const b = await centre(vertices.last());
  const screen = ([lat, lng]: Point) => ({
    x: a.x + ((lng - start[1]) / (end[1] - start[1])) * (b.x - a.x),
    y: a.y + ((lat - start[0]) / (end[0] - start[0])) * (b.y - a.y),
  });
  // Clicks land a few pixels off the line.
  const near = (t: number) => {
    const { x, y } = screen(arc(t));
    return { x: x + 4, y: y + 5 };
  };
  const tools = surface.getByRole("toolbar", { name: "Tegneverktøy" });
  const snap = tools.getByRole("button", { name: "Fest til kartet" });
  await expect(snap).toHaveAttribute("aria-pressed", "true");
  await surface.getByRole("button", { name: "Fjern alle punkter" }).click();
  await tools.getByRole("button", { name: "Fjern", exact: true }).click();
  await expect(vertices).toHaveCount(0);

  // Over the line, a ring shows where the click lands.
  let spot = near(0.15);
  await page.mouse.move(spot.x, spot.y);
  await expect(surface.locator(".draw-snap")).toHaveCount(1);
  await page.mouse.click(spot.x, spot.y);
  await expect(vertices).toHaveCount(1);
  const first = await centre(vertices.first());
  const onLine = screen(arc(0.15));
  expect(Math.abs(first.y - onLine.y)).toBeLessThan(3);
  // Further along it, the drawing follows the arc there.
  spot = near(0.85);
  await page.mouse.click(spot.x, spot.y);
  expect(await vertices.count()).toBeGreaterThan(4);
  const top = await centre(vertices.nth(Math.floor((await vertices.count()) / 2)));
  expect(Math.abs(top.y - screen(arc(0.5)).y)).toBeLessThan(25);
  await tools.getByRole("button", { name: "Angre", exact: true }).click();
  await expect(vertices).toHaveCount(1);

  // Alt held: a free point, straight from the last.
  await page.keyboard.down("Alt");
  await page.mouse.click(spot.x, spot.y);
  await page.keyboard.up("Alt");
  await expect(vertices).toHaveCount(2);
  // That point dragged by its handle to a few pixels off the line lands on it.
  const distanceToArc = ({ x, y }: { x: number; y: number }) =>
    Math.min(
      ...Array.from({ length: 1001 }, (_, i) => {
        const at = screen(arc(i / 1000));
        return Math.hypot(at.x - x, at.y - y);
      }),
    );
  const held = await centre(vertices.last());
  const target = near(0.5);
  expect(distanceToArc(target)).toBeGreaterThan(4);
  await page.mouse.move(held.x, held.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 8 });
  await expect(surface.locator(".draw-snap")).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(async () => distanceToArc(await centre(vertices.last()))).toBeLessThan(2);
  await tools.getByRole("button", { name: "Angre", exact: true }).click();
  await tools.getByRole("button", { name: "Angre", exact: true }).click();

  // Switched off, nothing snaps, and it stays off.
  await snap.click();
  await expect(snap).toHaveAttribute("aria-pressed", "false");
  await page.mouse.move(spot.x, spot.y);
  await expect(surface.locator(".draw-snap")).toHaveCount(0);
  await page.mouse.click(spot.x, spot.y);
  await expect(vertices).toHaveCount(2);
  const free = await centre(vertices.last());
  expect(Math.abs(free.y - spot.y)).toBeLessThan(2);
  expect(
    await page.evaluate(() => localStorage.getItem("planfri-draw-snap-off")),
  ).toBe("1");
});

test.describe("drawing on a phone", () => {
  test.use({
    viewport: devices["iPhone 13"].viewport,
    userAgent: devices["iPhone 13"].userAgent,
    hasTouch: true,
    isMobile: true,
  });

  test("a point tapped has a button by it on the map that removes it", async ({
    page,
    context,
    request,
  }) => {
    const moderator = await member({
      username: uniqueName(),
      email: "phone-drawing-moderator@example.test",
    });
    const id = `test-project-${randomUUID()}`;
    const geometry: Point[] = [
      [62.05, 9.1],
      [62.053, 9.11],
      [62.056, 9.12],
    ];
    expect(
      (
        await mutation(
          request,
          "/api/community",
          {
            action: "project",
            project: apart(seedProjects[0], {
              id,
              title: "Test av punkter på telefon",
              updates: [],
              geometryType: "line",
              geometry,
              center: geometry[1],
            }),
            create: true,
          },
          moderator,
        )
      ).ok(),
    ).toBe(true);
    await signIn(context, moderator);
    await page.goto(`${await addressOf(id)}`);
    await page.getByRole("button", { name: "Handlinger" }).click();
    await page
      .getByRole("dialog", { name: "Handlinger" })
      .getByRole("button", { name: "Rediger prosjekt", exact: true })
      .click();
    const tools = page.locator("[data-draw-tools]");
    await tools.scrollIntoViewIfNeeded();
    const vertices = page.locator(".draw-vertex");
    await expect(vertices).toHaveCount(3);
    const remove = page.getByRole("button", { name: "Fjern punktet", exact: true });
    await expect(remove).toHaveCount(0);
    await vertices.nth(1).tap();
    await expect(vertices.nth(1)).toHaveClass(/draw-vertex-picked/);
    await expect(remove).toBeVisible();
    // Picked, the band has one trash: clearing everything waits.
    await expect(tools.getByRole("button", { name: "Fjern alle punkter" })).toHaveCount(0);
    await remove.tap();
    await expect(vertices).toHaveCount(2);
    // The point before is picked, so another press goes on removing.
    await expect(vertices.first()).toHaveClass(/draw-vertex-picked/);
    await expect(remove).toBeVisible();
    await tools.getByRole("button", { name: "Angre", exact: true }).tap();
    await expect(vertices).toHaveCount(3);
  });
});
