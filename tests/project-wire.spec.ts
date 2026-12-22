import { expect, test } from "./support";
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
