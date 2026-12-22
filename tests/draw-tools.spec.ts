import { randomUUID } from "node:crypto";
import { devices, type Page } from "@playwright/test";
import type { Point } from "../app/lib/data";
import type { OsmLine } from "../app/lib/osm-candidates";
import { seedProjects } from "../scripts/seed-data";
import { addressOf, apart, createProject, expect, newModerator, projectAction, signIn, test } from "./support";

/** Four streets round a block some 220 × 200 m, as OpenStreetMap's planned ones, the only ones a spec's map has. */
const spot: Point = [62.31, 9.41];

const streets: OsmLine[] = (
  [
    [[62.309, 9.407], [62.309, 9.4155]],
    [[62.311, 9.407], [62.311, 9.4155]],
    [[62.3083, 9.408], [62.3117, 9.408]],
    [[62.3083, 9.4122], [62.3117, 9.4122]],
  ] as Point[][]
).map((points) => ({ kind: "road", mode: "tertiary", points }));

const property: Point[] = [[62.3096, 9.409], [62.3096, 9.4105], [62.3103, 9.4105], [62.3103, 9.409]];

async function editing(page: Page, context: Parameters<typeof signIn>[0]) {
  const moderator = await newModerator();
  const id = `test-project-${randomUUID()}`;
  const geometry: Point[] = [[62.3088, 9.407], [62.3112, 9.407], [62.3112, 9.4132], [62.3088, 9.4132]];
  await createProject(page.request, apart(seedProjects[0], { id, title: `Tegnetest ${id.slice(-6)}`, updates: [], geometryType: "area", geometry, center: spot }), moderator);
  await page.route("**/api/osm-lines", (route) => route.fulfill({ json: { lines: streets } }));
  await page.route("https://ws.geonorge.no/eiendom/**", (route) =>
    route.fulfill({ json: { features: [{ geometry: { type: "Polygon", coordinates: [[...property, property[0]].map(([lat, lng]) => [lng, lat])] } }] } }),
  );
  await signIn(context, moderator);
  await page.goto(await addressOf(id));
  return geometry;
}

test("a project is drawn with the tools: a rectangle by a street, a corner rounded, a block from the map, by hand and tidied", async ({ page, context }) => {
  await editing(page, context);
  await projectAction(page, "Rediger prosjekt");
  const surface = page.locator("[data-draw-surface-map]");
  const tools = surface.getByRole("toolbar", { name: "Tegneverktøy" });
  const vertices = surface.locator(".draw-vertex");
  const status = tools.getByRole("status");
  await expect(vertices).toHaveCount(4);
  const middles = async () => Promise.all((await vertices.all()).map(async (one) => { const box = (await one.boundingBox())!; return [box.x + box.width / 2, box.y + box.height / 2] as const; }));
  // Where a place is on screen, by the drawing's own corners.
  const corners = await middles();
  const [[left, bottom], , [right, top]] = corners;
  const screen = ([lat, lng]: Point) => [left + ((lng - 9.407) / 0.0062) * (right - left), bottom - ((lat - 62.3088) / 0.0024) * (bottom - top)] as const;

  // Two presses, the second across from the first; the sides run as the street does, and the tool is put down.
  await tools.getByRole("radio", { name: "Rektangel" }).click();
  await page.mouse.click(...screen([62.3094, 9.4092]));
  await page.mouse.move(...screen([62.3104, 9.4112]), { steps: 3 });
  await expect(surface.locator(".draw-measure")).toContainText(/\d+ m × \d+ m/);
  await page.mouse.click(...screen([62.3104, 9.4112]));
  await expect(tools.getByRole("radio", { name: "Punkt for punkt" })).toBeChecked();
  await expect(vertices).toHaveCount(4);
  await expect(status).toContainText(/4 punkter · 1[12](,\d)? daa/);
  const tidy = tools.getByRole("button", { name: "Rydd opp" });
  await expect(tidy).toBeDisabled();

  // A corner pressed has a handle inside it that rounds it; undone and done again.
  await page.mouse.click(...(await middles())[1]);
  const round = (await surface.locator(".draw-round").boundingBox())!;
  const [rx, ry] = [round.x + round.width / 2, round.y + round.height / 2];
  const [cx, cy] = [(await middles()).reduce((sum, [x]) => sum + x, 0) / 4, (await middles()).reduce((sum, [, y]) => sum + y, 0) / 4];
  await page.mouse.move(rx, ry);
  await page.mouse.down();
  await page.mouse.move(rx + (cx - rx) * 0.4, ry + (cy - ry) * 0.4, { steps: 6 });
  await expect(surface.locator(".draw-measure")).toContainText("radius");
  await page.mouse.up();
  await expect.poll(() => vertices.count()).toBeGreaterThan(8);
  await tools.getByRole("button", { name: "Angre", exact: true }).click();
  await expect(vertices).toHaveCount(4);
  await tools.getByRole("button", { name: "Gjør om", exact: true }).click();
  await expect.poll(() => vertices.count()).toBeGreaterThan(8);
  await tools.getByRole("button", { name: "Angre", exact: true }).click();

  // Several picked move together, the shape kept.
  const before = await middles();
  await page.mouse.click(...before[0]);
  await page.keyboard.down("Shift");
  await page.mouse.click(...before[2]);
  await page.keyboard.up("Shift");
  await tools.getByRole("button", { name: "Velg alle punkter" }).click();
  await expect(tools).toContainText("4 valgt");
  await page.mouse.move(...before[0]);
  await page.mouse.down();
  await page.mouse.move(before[0][0] + 40, before[0][1] - 25, { steps: 5 });
  await page.mouse.up();
  const after = await middles();
  for (const [i, [x, y]] of after.entries()) {
    expect(Math.abs(x - before[i][0] - 40)).toBeLessThan(2);
    expect(Math.abs(y - before[i][1] + 25)).toBeLessThan(2);
  }
  await page.keyboard.press("Escape");

  // The block between the streets, drawn in to their kerbs; then the property there instead, one step to undo.
  await tools.getByRole("radio", { name: "Fra kartet" }).click();
  await page.mouse.click(...screen(spot));
  await expect(status).toContainText(/4 punkter · 4\d(,\d)? daa/);
  const shapes = surface.getByRole("radiogroup", { name: "Hva som hentes fra kartet" });
  await expect(shapes.getByRole("radio", { name: "Kvartal" })).toBeChecked();
  await shapes.getByRole("radio", { name: "Eiendom" }).click();
  await expect(status).toContainText(/4 punkter · 6(,\d)? daa/);
  await tools.getByRole("button", { name: "Angre", exact: true }).click();
  await expect(status).toContainText(/4 punkter · 1[12](,\d)? daa/);
  // Escape puts the tool down, not the editor.
  await page.keyboard.press("Escape");
  await expect(tools.getByRole("radio", { name: "Punkt for punkt" })).toBeChecked();
  await expect(surface).toBeVisible();

  // By hand, a shaky box: straight sides and square corners as it's let go.
  await tools.getByRole("radio", { name: "Frihånd" }).click();
  const rough: Point[] = [[62.3093, 9.4087], [62.31015, 9.40872], [62.3107, 9.4086], [62.31074, 9.41], [62.31066, 9.4114], [62.3101, 9.41146], [62.3093, 9.41133], [62.30927, 9.4099], [62.30933, 9.4088]];
  await page.keyboard.down("Alt");
  await page.mouse.move(...screen(rough[0]));
  await page.mouse.down();
  for (const point of rough.slice(1)) await page.mouse.move(...screen(point), { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(status).toContainText("4 punkter");
  await tools.getByRole("radio", { name: "Punkt for punkt" }).click();
  const [a, b, c] = await middles();
  const angle = Math.abs(Math.atan2(a[1] - b[1], a[0] - b[0]) - Math.atan2(c[1] - b[1], c[0] - b[0]));
  expect(Math.abs(Math.sin(angle))).toBeGreaterThan(0.999);

  // A corner pulled askew is tidied back: pointed at, the button shows what it would make.
  await page.keyboard.down("Alt");
  await page.mouse.move(...a);
  await page.mouse.down();
  await page.mouse.move(a[0] + 9, a[1] + 7, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(tidy).toBeEnabled();
  await tidy.hover();
  await expect(surface.locator(".is-proposing .draw-proposed")).toHaveAttribute("d", /^M.+Z$/);
  await tidy.click();
  await expect(tidy).toBeDisabled();
  await expect(vertices).toHaveCount(4);
});

test.describe("on a phone", () => {
  const { viewport, userAgent } = devices["iPhone 13"];
  test.use({ viewport, userAgent, hasTouch: true, isMobile: true });

  test("a finger draws by hand and takes shapes from the map", async ({ page, context }) => {
    await editing(page, context);
    await page.getByRole("button", { name: "Handlinger" }).click();
    await page.getByRole("dialog", { name: "Handlinger" }).getByRole("button", { name: "Rediger prosjekt", exact: true }).click();
    const ways = page.locator("[data-draw-ways]");
    await ways.scrollIntoViewIfNeeded();
    const vertices = page.locator(".draw-vertex");
    await expect(vertices).toHaveCount(4);
    const [first, across] = await Promise.all([vertices.nth(0).boundingBox(), vertices.nth(2).boundingBox()]);
    const at = (x: number, y: number) => ({ x: first!.x + 13 + (across!.x - first!.x) * x, y: first!.y + 13 + (across!.y - first!.y) * y });
    await ways.getByRole("radio", { name: "Fra kartet" }).tap();
    const middle = at(0.5, 0.5);
    await page.touchscreen.tap(middle.x, middle.y);
    await expect(page.getByRole("radiogroup", { name: "Hva som hentes fra kartet" }).getByRole("radio", { name: "Eiendom" })).toBeVisible();

    // A finger draws rather than moves the map.
    await ways.getByRole("radio", { name: "Frihånd" }).tap();
    const session = await page.context().newCDPSession(page);
    const touch = (type: string, points: { x: number; y: number }[]) => session.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: points });
    await touch("touchStart", [at(0.2, 0.2)]);
    for (let i = 1; i <= 30; i++) {
      const turn = (i / 30) * 2 * Math.PI;
      await touch("touchMove", [at(0.5 - 0.3 * Math.cos(turn), 0.5 - 0.3 * Math.sin(turn))]);
    }
    await touch("touchEnd", []);
    // Two fingers move the map all the same, and draw nothing.
    const outline = page.locator(".draw-shape").first();
    const corners = async () => (await outline.getAttribute("d"))!.split("L").length;
    const wide = async () => {
      const xs = (await outline.getAttribute("d"))!.match(/-?[\d.]+(?= )/g)!.map(Number);
      return Math.max(...xs) - Math.min(...xs);
    };
    const [drawn, across_] = [await corners(), await wide()];
    await touch("touchStart", [at(0.45, 0.5)]);
    await touch("touchMove", [at(0.44, 0.5)]);
    await touch("touchStart", [at(0.44, 0.5), at(0.56, 0.5)]);
    for (let i = 1; i <= 10; i++) await touch("touchMove", [at(0.44 - i * 0.02, 0.5), at(0.56 + i * 0.02, 0.5)]);
    await touch("touchEnd", []);
    await expect.poll(wide).toBeGreaterThan(across_ * 1.5);
    expect(await corners()).toBe(drawn);
    // A tap right after does what it says.
    await ways.getByRole("radio", { name: "Punkt for punkt" }).tap();
    await expect.poll(() => vertices.count()).toBeGreaterThan(8);
    // Those on top of each other wait till there's room.
    expect(await page.locator(".draw-vertex.is-crowded").count()).toBeGreaterThan(0);
    await expect(page.locator("[data-draw-tools]").getByRole("button", { name: "Område" })).toHaveAttribute("aria-pressed", "true");
  });
});
