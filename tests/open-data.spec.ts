import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { project } from "../app/lib/db/schema";
import { openDataFields, parseBbox } from "../app/lib/open-data";
import { db, member, mutation, origin, uniqueName, test } from "./support";

const geojson = `${origin}/api/data/prosjekter.geojson`;
const csv = `${origin}/api/data/prosjekter.csv`;

type Feature = {
  id: string;
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, unknown>;
};
async function features(query = ""): Promise<Feature[]> {
  const response = await fetch(`${geojson}${query}`);
  expect(response.status).toBe(200);
  return (await response.json()).features;
}

test("the GeoJSON export holds every published project, drawn in lng/lat", async () => {
  // Other specs add and delete projects meanwhile: the export holds every
  // project there both before and after it, and none there at neither.
  const ids = async () =>
    new Set((await db.select({ id: project.id }).from(project)).map((row) => row.id));
  const before = await ids();
  const response = await fetch(geojson);
  expect(response.headers.get("content-type")).toContain("application/geo+json");
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  expect(response.headers.get("cache-control")).toContain("public");
  const body = await response.json();
  expect(body.type).toBe("FeatureCollection");
  const after = await ids();
  const exported = new Set<string>(body.features.map((feature: Feature) => feature.id));
  expect([...before].filter((id) => after.has(id) && !exported.has(id))).toEqual([]);
  expect([...exported].filter((id) => !before.has(id) && !after.has(id))).toEqual([]);
  const follo = body.features.find((feature: Feature) => feature.id === "follobanen");
  expect(follo.geometry.type).toBe("LineString");
  // Longitude first: Oslo lies near 10.7° E, 59.9° N.
  expect(follo.geometry.coordinates[0]).toEqual([10.756, 59.9105]);
  expect(follo.properties).toMatchObject({
    title: "Follobanen",
    status: "completed",
    status_label: "Ferdigstilt",
    year: "2022",
    developer: "Bane NOR",
    url: expect.stringMatching(/\/prosjekt\/follobanen$/),
  });
  // Areas close their ring.
  const area = body.features.find((feature: Feature) => feature.geometry.type === "Polygon");
  const ring = area.geometry.coordinates[0];
  expect(ring.at(-1)).toEqual(ring[0]);
});

test("the export carries public fields only", async ({ request }) => {
  const allowed = new Set<string>(openDataFields.map(([field]) => field));
  for (const feature of await features())
    for (const key of Object.keys(feature.properties))
      expect(allowed.has(key), key).toBe(true);
  // A correction waiting for a moderator stays out.
  const person = await member({ username: uniqueName() });
  const secret = `Uavklart navn ${randomUUID().slice(0, 6)}`;
  const submitted = await mutation(
    request,
    "/api/suggestions",
    {
      action: "submit",
      suggestion: {
        kind: "correction",
        projectId: "follobanen",
        changes: { title: secret },
        note: "",
      },
    },
    person,
  );
  expect(submitted.ok()).toBe(true);
  const [follo] = await features("?q=follobanen");
  expect(follo.properties.title).toBe("Follobanen");
  expect(await (await fetch(csv)).text()).not.toContain(secret);
  expect(JSON.stringify(await features())).not.toContain(secret);
  // Neither are photos, texts, comments or members.
  const header = (await (await fetch(csv)).text()).split("\r\n")[0];
  for (const leak of ["image", "comments", "contributors", "description"])
    expect(header).not.toContain(leak);
});

test("the export takes the explorer's filters and a bounding box", async () => {
  const all = await features();
  const building = await features("?status=construction");
  expect(building.length).toBeGreaterThan(0);
  expect(building.length).toBeLessThan(all.length);
  expect(building.every((feature) => feature.properties.status === "construction")).toBe(true);

  const rail = await features("?kategori=Jernbane");
  expect(rail.map((feature) => feature.id)).toContain("follobanen");
  expect(
    rail.every((feature) => (feature.properties.categories as string[]).includes("Jernbane")),
  ).toBe(true);

  expect((await features("?q=follo")).map((feature) => feature.id)).toEqual(["follobanen"]);

  // Around Ski, at Follobanen's south end, and nowhere near Fornebu.
  const box = await features("?bbox=10.8,59.7,10.86,59.74");
  expect(box.map((feature) => feature.id)).toContain("follobanen");
  expect(box.map((feature) => feature.id)).not.toContain("fornebubanen");
  expect((await fetch(`${geojson}?bbox=1,2,3`)).status).toBe(400);
  expect(parseBbox("10.9,59.7,10.8,59.74")).toBeNull();
});

test("filters read whatever their case and accents, and one there isn't is refused, not ignored", async ({ page }) => {
  const ids = async (query: string) => (await features(query)).map((feature) => feature.id);
  expect(await ids("?status=Construction&sted=oslo")).toEqual(await ids("?status=construction&sted=Oslo"));
  expect(await ids("?kategori=jernbane")).toEqual(await ids("?kategori=Jernbane"));
  for (const query of ["status=bygges", "kategori=Romfart", "sted=Atlantis"]) {
    const [name, value] = query.split("=");
    for (const address of [geojson, csv]) {
      const response = await fetch(`${address}?${query}`);
      expect(response.status, `${address}?${query}`).toBe(400);
      expect((await response.json()).error, name).toContain(`«${value}»`);
    }
  }
  // A misspelt place frames an empty map, never every project.
  await page.goto(`${origin}/embed?sted=Atlantis`);
  await expect(page.getByText("0 prosjekter")).toBeVisible();
});

test("a framed map leaves the page its scroll, and says how it zooms", async ({ page }) => {
  await page.route("**/vert.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><body style="margin:0;height:3000px"><iframe src="${origin}/embed?status=construction" style="width:700px;height:420px;border:0"></iframe>`,
    }),
  );
  await page.goto(`${origin}/vert.html`);
  const frame = page.frameLocator("iframe");
  await expect(frame.locator("[data-project-id], [data-project-dot], [data-cluster]").first()).toBeAttached();
  const hint = frame.locator("[data-zoom-hint]");
  await expect(hint).toHaveAttribute("data-zoom-hint", "false");
  await page.mouse.move(350, 210);
  await page.mouse.wheel(0, 100);
  await expect(hint).toHaveAttribute("data-zoom-hint", "true");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(100);
  await expect(hint).toHaveAttribute("data-zoom-hint", "false");
  // With Ctrl it's the map's: the page stays.
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect(hint).toHaveAttribute("data-zoom-hint", "false");
  expect(await page.evaluate(() => window.scrollY)).toBe(100);
});

test("the CSV export is one row per project, with its centre", async () => {
  const response = await fetch(`${csv}?q=follo`);
  expect(response.headers.get("content-type")).toContain("text/csv");
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  const [header, row, end] = (await response.text()).replace(/^﻿/, "").split("\r\n");
  const columns = header.split(",");
  expect(columns).toEqual(openDataFields.map(([field]) => field));
  // "Oslo S – Ski, Oslo" is quoted, its comma kept.
  expect(row).toContain('"Oslo S – Ski, Oslo"');
  const cells = row.split(",");
  expect(cells[0]).toBe("follobanen");
  // The centre ends the row.
  expect(Number(cells.at(-2))).toBeCloseTo(59.835);
  expect(Number(cells.at(-1))).toBeCloseTo(10.8);
  expect(end).toBe("");
});

test("a project's embed renders it and may be framed anywhere", async ({ page }) => {
  const response = await page.goto(`${origin}/embed/prosjekt/follobanen?tema=mork`);
  expect(response?.headers()["content-security-policy"]).toBe("frame-ancestors *");
  await expect(page.getByRole("heading", { name: "Follobanen" })).toBeVisible();
  await expect(page.getByText("Ferdigstilt")).toBeVisible();
  const link = page.getByRole("link", { name: "Se på Planfri" });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("href", /\/prosjekt\/follobanen$/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  // No account controls.
  await expect(page.getByRole("button", { name: "Logg inn" })).toHaveCount(0);

  const map = await fetch(`${origin}/embed?sted=Oslo&status=construction`);
  expect(map.headers.get("content-security-policy")).toBe("frame-ancestors *");
  // The map of projects draws them.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/embed?status=construction`);
  await expect(page.locator("[data-project-id], [data-project-dot], [data-cluster]").first()).toBeAttached();
  expect(errors).toEqual([]);
  // Everything else may only be framed by Planfri itself.
  const explorer = await fetch(`${origin}/prosjekt/follobanen`);
  expect(explorer.headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
  expect((await fetch(`${origin}/embed/prosjekt/finnes-ikke`)).status).toBe(404);
});
