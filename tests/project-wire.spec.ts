import { apart, createProject, drawnLayers, expect, newModerator, phased, settled, test } from "./support";
import { seedProjects } from "../scripts/seed-data";
import type { Point } from "../app/lib/data";
import { decodeList } from "../app/lib/project-wire";

test("the list is read by its hash for good, and as it was by a page from before", async ({ request }) => {
  // Other specs save projects meanwhile, and only the list now is answered as it was: then from the start.
  await expect(async () => {
    const home = await (await request.get("/")).text();
    const url = home.match(/\/api\/projects\?v=[\w.-]+/)![0];
    const now = await request.get(url);
    expect(now.headers()["cache-control"]).toContain("immutable");
    expect(now.headers()["content-encoding"]).toBe("br");
    const projects = decodeList(await now.json());
    expect(projects.map(({ id }) => id)).toContain("fornebubanen");
    // Asked for as it was before there were columns: the projects themselves.
    const before = await request.get(url.replace(/\.2$/, ""));
    expect(before.headers()["cache-control"]).toContain("immutable");
    expect(await before.json()).toEqual(projects);
    // In two parts, as the page asks for it: kept for good too.
    for (const part of ["first", "rest"]) {
      const answer = await request.get(`${url}&part=${part}`);
      expect(answer.headers()["cache-control"]).toContain("immutable");
      expect(answer.headers()["content-encoding"]).toBe("br");
    }
    expect((await request.get("/api/projects?v=gone.2&part=first")).status()).toBe(404);
    // Since a list the server doesn't know: all of them, kept by no one.
    const since = await request.get(`${url}&since=gone`);
    expect(since.headers()["cache-control"]).toBe("no-store");
    expect(((await since.json()) as { all?: true }).all).toBe(true);
    // Another hash is answered now, and not kept.
    expect((await request.get("/api/projects?v=gone.2")).headers()["cache-control"]).toBe("no-store");
  }).toPass();
});

test("the page asks for the list once, from its head, by a fetch and not a preload", async ({ page }) => {
  // Safari reads a file again that a preload is still bringing.
  const asked: { url: string; by: string }[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/projects?v=")) asked.push({ url: request.url(), by: request.resourceType() });
  });
  await page.goto("/");
  await expect(page.locator("[data-card-id]").first()).toBeVisible();
  // A newer one it may have asked for since, should another spec save a project, is another address.
  expect(asked.filter(({ url }) => url === asked[0].url).map(({ by }) => by)).toEqual(["fetch"]);
  await expect(page.locator('link[rel="preload"][as="fetch"][href^="/"]')).toHaveCount(0);
});

test("the map opens with the list's first part, and has all of it once the rest is in", async ({ page, request }) => {
  const id = `test-project-deler-${crypto.randomUUID().slice(0, 8)}`;
  const seed = apart(seedProjects.find(({ geometryType }) => geometryType === "line")!, { id, title: `Deler ${id.slice(-8)}`, geometryType: "line", updates: [], budget: undefined, ...phased({ status: "planned" }) });
  // With nothing dated it ranks last, not among the rows the page comes with, whole.
  // West of where the other specs' lie, long enough to show as a line from afar, its bends too small to.
  const [lat, lng] = [62.0, 8.0];
  const geometry = Array.from({ length: 60 }, (_, i): Point => [lat + i * 0.005, lng + Math.sin(i / 2) * 0.0002]);
  await createProject(request, { ...seed, center: geometry[30], geometry }, await newModerator());
  let send = () => {};
  const sent = new Promise<void>((resolve) => (send = resolve));
  const asked: string[] = [];
  await page.route("**/api/projects?*", async (route) => {
    asked.push(new URL(route.request().url()).searchParams.get("part") ?? "whole");
    if (asked.at(-1) === "rest") await sent;
    await route.continue();
  });
  await page.goto(`/?kart=${geometry[30].join()},10`);
  await settled(page);
  await expect.poll(() => asked).toContain("rest");
  expect(asked[0]).toBe("first");
  const points = () =>
    page.evaluate((id) => {
      type OwnMap = { pointsOf: (id: string) => unknown[] };
      return (document.querySelector("[data-map-view]") as unknown as { ownMapForTests?: OwnMap }).ownMapForTests!.pointsOf(id).length;
    }, id);
  const rough = await points();
  expect(rough).toBeGreaterThan(0);
  expect(rough).toBeLessThan(100);
  const drawn = await drawnLayers(page, id);
  send();
  // Its shape is whole then, and drawn as it was: a changed project was gone from the map until the next zoom.
  await expect.poll(points).toBeGreaterThan(200);
  await expect.poll(() => drawnLayers(page, id)).toEqual(drawn);
  // Its own record is what it's edited from.
  const record = (await (await request.get(`/api/projects/${id}`)).json()) as { geometry: Point[] };
  expect(record.geometry).toHaveLength(60);
});
