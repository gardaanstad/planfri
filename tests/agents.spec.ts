import { expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Project } from "../app/lib/data";
import { slugify } from "../app/lib/data";
import { pickSlug, slugBase } from "../app/lib/db/slugs";
import { seedProjects } from "../scripts/seed-data";
import { member, mutation, origin, uniqueName, test } from "./support";

const follo = seedProjects.find((project) => project.id === "follobanen")!;

/** The page's structured data, every node of its graphs. */
function jsonLd(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].flatMap(
    ([, text]) => JSON.parse(text)["@graph"],
  );
}

async function mcp(request: APIRequestContext, method: string, params: unknown = {}) {
  const response = await request.post("/api/mcp", {
    data: { jsonrpc: "2.0", id: 1, method, params },
    headers: { Accept: "application/json, text/event-stream" },
  });
  expect(response.status()).toBe(200);
  return (await response.json()).result;
}

test("addresses name projects by title, namesakes and renames included", async ({
  request,
}) => {
  expect(slugify("Møre og Romsdal")).toBe("more-og-romsdal");
  expect(slugify("CO₂-lagring")).toBe("co2-lagring");
  expect(slugBase("–?!")).toBe("prosjekt");
  // A namesake counts on past slugs others have had; its own it may take again.
  const owners = new Map([
    ["e6-roterud-storhove", "a"],
    ["e6-roterud-storhove-2", "b"],
  ]);
  expect(pickSlug("E6 Roterud - Storhove", "c", owners)).toBe("e6-roterud-storhove-3");
  expect(pickSlug("E6 Roterud - Storhove", "b", owners)).toBe("e6-roterud-storhove-2");

  const moderator = await member({
    username: uniqueName(),
    email: "agents-moderator@example.test",
  });
  const tag = randomUUID().slice(0, 8);
  const save = async (project: Project, create: boolean) => {
    const response = await mutation(
      request,
      "/api/community",
      { action: "project", create, project },
      moderator,
    );
    expect(response.ok()).toBe(true);
    return (await response.json()).project as Project;
  };
  const fresh = (): Project => ({
    ...follo,
    id: `test-agents-${randomUUID()}`,
    title: `Søndre Ålgård bru ${tag}`,
    updates: [],
    related: [],
  });
  const first = await save(fresh(), true);
  const second = await save(fresh(), true);
  const slug = `sondre-algard-bru-${tag}`;
  expect(first.slug).toBe(slug);
  expect(second.slug).toBe(`${slug}-2`);

  const canonical = async (path: string) => {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    return (await response.text()).match(/<link rel="canonical" href="([^"]+)"/)![1];
  };
  expect(await canonical(`/prosjekt/${slug}`)).toBe(`${origin}/prosjekt/${slug}`);
  expect(await canonical(`/prosjekt/${slug}-2`)).toBe(`${origin}/prosjekt/${slug}-2`);
  // Ids aren't addresses.
  expect((await request.get(`/prosjekt/${first.id}`)).status()).toBe(404);

  // Renamed, it moves to its new name; its old one still leads there, and
  // its namesake keeps its own.
  const renamed = await save({ ...first, title: `Nordre Ålgård bru ${tag}` }, false);
  expect(renamed.slug).toBe(`nordre-algard-bru-${tag}`);
  expect(await canonical(`/prosjekt/${slug}`)).toBe(`${origin}/prosjekt/nordre-algard-bru-${tag}`);
  expect(await canonical(`/prosjekt/${slug}-2`)).toBe(`${origin}/prosjekt/${slug}-2`);
  // Edits that leave the title reading the same keep the slug.
  expect((await save({ ...renamed, title: `Nordre  Ålgård bru ${tag}` }, false)).slug).toBe(
    renamed.slug,
  );
  // Named back, it takes its first slug again.
  expect((await save({ ...renamed, title: `Søndre Ålgård bru ${tag}` }, false)).slug).toBe(slug);

  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain(`<loc>${origin}/prosjekt/${slug}-2</loc>`);
});

test("pages describe themselves to search engines as structured data", async ({ request }) => {
  const project = jsonLd(await (await request.get("/prosjekt/follobanen")).text());
  const place = project.find((node) => node["@type"] === "Place")!;
  expect(place.name).toBe("Follobanen");
  expect(place.geo).toMatchObject({ "@type": "GeoCoordinates" });
  const crumbs = project.find((node) => node["@type"] === "BreadcrumbList")!;
  expect(JSON.stringify(crumbs)).toContain(`${origin}/sted/oslo`);

  const home = jsonLd(await (await request.get("/")).text());
  expect(home.find((node) => node["@type"] === "WebSite")).toMatchObject({
    potentialAction: { "@type": "SearchAction" },
  });

  const data = jsonLd(await (await request.get("/apne-data")).text());
  const dataset = data.find((node) => node["@type"] === "Dataset")!;
  expect(JSON.stringify(dataset.distribution)).toContain("/api/data/prosjekter.geojson");
});

test("a project's page reads as Markdown, by .md or by Accept", async ({ request }) => {
  const html = await (await request.get("/prosjekt/follobanen")).text();
  expect(html).toContain(
    `<link rel="alternate" type="text/markdown" href="${origin}/prosjekt/follobanen.md"/>`,
  );
  for (const response of [
    await request.get("/prosjekt/follobanen.md"),
    await request.get("/prosjekt/follobanen", { headers: { Accept: "text/markdown" } }),
  ]) {
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/markdown");
    const markdown = await response.text();
    expect(markdown).toMatch(/^---\nid: "follobanen"\n/);
    expect(markdown).toContain('status: "completed"');
    expect(markdown).toContain("\n# Follobanen\n");
    expect(markdown).toContain("## Om prosjektet");
  }
  // Browsers asking for HTML first still get the page.
  const browser = await request.get("/prosjekt/follobanen", {
    headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
  });
  expect(browser.headers()["content-type"]).toContain("text/html");
  expect((await request.get("/prosjekt/finnes-ikke.md")).status()).toBe(404);
});

test("llms.txt says where everything is, and llms-full.txt holds it all", async ({ request }) => {
  const index = await (await request.get("/llms.txt")).text();
  expect(index).toMatch(/^# Planfri\n\n> /);
  expect(index).toContain(`(${origin}/prosjekt/follobanen.md)`);
  expect(index).toContain(`${origin}/api/mcp`);
  expect(index).toContain(`(${origin}/sted/oslo)`);
  const full = await (await request.get("/llms-full.txt")).text();
  expect(full).toContain("\n# Follobanen\n");
});

test("places and categories have addresses of their own, their entries beside the map", async ({ request }) => {
  const oslo = await request.get("/sted/oslo");
  expect(oslo.status()).toBe(200);
  const html = await oslo.text();
  expect(html).toContain("<title>Byutvikling og infrastruktur i Oslo · Planfri</title>");
  expect(html).toContain(`<link rel="canonical" href="${origin}/sted/oslo"/>`);
  expect(html).toContain('data-entry-path="/sted/oslo"');
  expect(html).toContain('href="/prosjekt/follobanen"');
  const crumbs = jsonLd(html).find((node) => node["@type"] === "CollectionPage")!;
  expect(JSON.stringify(crumbs)).toContain(`${origin}/prosjekt/follobanen`);

  const rail = await (await request.get("/kategori/jernbane")).text();
  expect(rail).toContain('href="/prosjekt/follobanen"');
  expect(rail).toContain('href="/kategori/samferdsel"');

  expect((await request.get("/sted/atlantis")).status()).toBe(404);

  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const path of ["/sted/oslo", "/kategori/jernbane", "/apne-data"])
    expect(sitemap).toContain(`<loc>${origin}${path}</loc>`);
});

test("robots let crawlers read the open data and photos, and the projects the pages load", async ({ request }) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Allow: /api/data/");
  expect(robots).toContain("Allow: /api/uploads/");
  expect(robots).toContain("Allow: /api/projects?v=");
});

test("the export narrows to projects by id, and is described as OpenAPI", async ({ request }) => {
  const response = await request.get("/api/data/prosjekter.geojson?id=follobanen,rogfast");
  const ids = (await response.json()).features.map((feature: { id: string }) => feature.id);
  expect(ids.sort()).toEqual(["follobanen", "rogfast"]);
  const spec = await (await request.get("/api/data/openapi.json")).json();
  expect(spec.openapi).toBe("3.1.0");
  expect(Object.keys(spec.paths)).toContain("/api/data/prosjekter.geojson");
});

test("agents can search and read projects over MCP", async ({ request }) => {
  const init = await mcp(request, "initialize", { protocolVersion: "2025-06-18" });
  expect(init.protocolVersion).toBe("2025-06-18");
  expect(init.capabilities.tools).toBeDefined();
  const notified = await request.post("/api/mcp", {
    data: { jsonrpc: "2.0", method: "notifications/initialized" },
  });
  expect(notified.status()).toBe(202);

  const { tools } = await mcp(request, "tools/list");
  expect(tools.map((tool: { name: string }) => tool.name)).toEqual([
    "search_projects",
    "get_project",
  ]);

  const search = await mcp(request, "tools/call", {
    name: "search_projects",
    arguments: { query: "follobanen" },
  });
  expect(search.content[0].text).toContain("Follobanen (id: follobanen)");

  const read = await mcp(request, "tools/call", {
    name: "get_project",
    arguments: { id: `${origin}/prosjekt/follobanen` },
  });
  expect(read.content[0].text).toContain("\n# Follobanen\n");
  const missing = await mcp(request, "tools/call", {
    name: "get_project",
    arguments: { id: "finnes-ikke" },
  });
  expect(missing.isError).toBe(true);
});
