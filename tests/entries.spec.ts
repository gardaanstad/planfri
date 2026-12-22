import type { APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Project } from "../app/lib/data";
import { developerHref } from "../app/lib/developers";
import { planHref } from "../app/lib/plans";
import { seedProjects } from "../scripts/seed-data";
import {
  addressOf,
  apart,
  cookieHeaders,
  expect,
  member,
  mutation,
  newModerator,
  origin,
  phased,
  projectAction,
  shot,
  signIn,
  test,
  uniqueName,
} from "./support";

type Account = Awaited<ReturnType<typeof member>>;

function fresh(overrides: Partial<Project> = {}): Project {
  return {
    ...apart(seedProjects[0]),
    id: `test-entries-${randomUUID()}`,
    title: `Oppslagsprosjekt ${randomUUID().slice(0, 6)}`,
    ...phased({ status: "construction", year: "2029" }),
    budget: 2_000_000_000,
    updates: [],
    ...overrides,
  };
}

async function save(request: APIRequestContext, moderator: Account, project: Project) {
  const response = await mutation(
    request,
    "/api/community",
    { action: "project", project, create: true },
    moderator,
  );
  expect(response.ok()).toBe(true);
  return (await response.json()).project as Project;
}

// ---------------------------------------------------------------------------
// In the sidebar

/** The entry open in the sidebar. */
const entryPanel = (page: import("@playwright/test").Page, path: string) =>
  page.locator(`[data-sidebar-layer="entry"] [data-entry-path="${path}"]`);

test("the map is the front page again; links from when it was at /kart still find it", async ({
  page,
  request,
}) => {
  const moved = async (from: string) => {
    const response = await request.get(from, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    return response.headers().location;
  };
  expect(await moved("/kart?sted=Oslo&status=construction")).toBe("/?sted=Oslo&status=construction");
  expect(await moved("/kart/prosjekt/follobanen")).toBe("/prosjekt/follobanen");
  expect(await moved("/naer-meg")).toBe("/");
  expect(await moved("/sist-endret")).toBe("/");
  await page.goto("/");
  await expect(page.getByRole("combobox", { name: "Søk etter prosjekt eller sted" })).toBeVisible();
  await expect(page.locator("[data-card-id]").first()).toBeVisible();
});

test("a developer's entry takes what its profile gives: its mark, its facts, the pieces it shows", async ({
  page,
}) => {
  await page.goto("/utvikler/bane-nor");
  const entry = entryPanel(page, "/utvikler/bane-nor");
  await expect(entry.getByRole("heading", { level: 1 })).toHaveText("Bane NOR");
  await expect(entry.locator("[data-developer-mark]")).toHaveText("BN");
  await expect(entry.locator("[data-entry-lead]")).toContainText("Statsforetak");
  await expect(entry.getByRole("link", { name: "banenor.no" })).toHaveAttribute("href", "https://www.banenor.no");
  // Its pieces in its profile's order, those with anything to show.
  const kinds = await entry
    .locator("[data-entry-section]")
    .evaluateAll((sections) => sections.map((section) => section.getAttribute("data-entry-section")));
  expect(kinds).toEqual(["plans", "places"].filter((kind) => kinds.includes(kind)));
  await expect(page).toHaveTitle("Bane NOR · Planfri");
  await shot(page, "developer-entry");
});

test("a project's developer opens beside the map, over it, with its projects however written", async ({
  page,
  request,
}) => {
  const moderator = await newModerator();
  const name = `Testbygg ${randomUUID().slice(0, 6)}`;
  const grown = await save(
    request,
    moderator,
    fresh({
      developer: name,
      developerSource: "https://example.org/utvikler",
      budget: 3_000_000_000,
      budgetEstimates: [{ value: 2_000_000_000, date: "2019", source: "https://example.org" }],
    }),
  );
  const other = await save(request, moderator, fresh({ developer: name.toLowerCase(), budget: 1_000_000_000 }));
  const href = developerHref(name);

  // The project names it, linked, with where that's from.
  await page.goto(await addressOf(grown.id));
  const developer = page.locator("[data-meta-developer]");
  await expect(developer.locator('[data-source-mark="Utvikler"]')).toHaveAttribute(
    "href",
    "https://example.org/utvikler",
  );
  await developer.getByRole("link", { name, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${href}(\\?|$)`));
  const entry = entryPanel(page, href);
  await expect(entry.getByRole("heading", { level: 1 })).toHaveText(name);
  // Over the project it came from, in the sidebar, beside the map.
  await expect(page.locator('[data-sidebar-layer="project"]')).toHaveAttribute("inert", "");
  await expect(page.locator("[data-project-map]")).toBeVisible();
  await expect(entry.locator("[data-entry-project]")).toHaveCount(2);
  const plate = entry.locator("[data-figure-plate]");
  await expect(plate.locator('[data-plate-figure="Samlet budsjett"]')).toContainText("4 mrd. kr");
  // One project's change is no median: said in words, how many and by how much.
  await expect(plate.locator('[data-plate-figure="Budsjettendring"]')).toHaveCount(0);
  await expect(plate.locator('[data-plate-figure="Endringer"]')).toContainText("Budsjett +50 % for 1 av 2");
  await shot(page, "developer-over-project");

  // One of its projects opens over it; closing it comes back to the entry,
  // and closing that to the project it was opened from.
  // Each with its timeline along the axis the list shares.
  await expect(entry.locator(`[data-entry-project="${grown.id}"] [data-section-bar]`)).toBeVisible();
  await expect(entry.locator("[data-entry-axis]")).toHaveCount(1);
  await entry.locator(`[data-entry-project="${other.id}"]`).click();
  await expect(page).toHaveURL(new RegExp(`${await addressOf(other.id)}(\\?|$)`));
  await expect(page.locator('[data-sidebar-layer="entry"]')).toHaveAttribute("inert", "");
  await page.keyboard.press("Escape");
  await expect(entry).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${href}(\\?|$)`));
  await entry.getByRole("button", { name: "Lukk", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${await addressOf(grown.id)}(\\?|$)`));
  await expect(page.locator('[data-sidebar-layer="entry"]')).toHaveCount(0);

  // Listed for search engines and agents, and among all developers.
  expect(await (await request.get("/sitemap.xml")).text()).toContain(`${origin}${href}<`);
  expect(await (await request.get("/llms.txt")).text()).toContain(`(${origin}${href})`);
  const markdown = await (await request.get(`${await addressOf(grown.id)}.md`)).text();
  expect(markdown).toContain(`${origin}${href})`);
  const html = await (await request.get(href)).text();
  expect(html).toContain(`<title>${name} · Planfri</title>`);
  expect(html).toContain(`<link rel="canonical" href="${origin}${href}"/>`);
  await page.goto("/utviklere");
  await expect(page.locator(`[data-entry-row="${name}"]`)).toContainText("2 prosjekter");
  expect((await request.get("/utvikler/finnes-ikke")).status()).toBe(404);
});

test("a plan's entry lists what it funds; the project names it, with where its facts are from", async ({
  page,
  request,
}) => {
  const moderator = await newModerator();
  const plan = `NTP 2025–2036 test ${randomUUID().slice(0, 6)}`;
  const funded = await save(
    request,
    moderator,
    fresh({
      plans: [plan.replace("–", "-")],
      plansSource: "https://example.org/ntp",
      budgetSource: "https://example.org/budsjett",
    }),
  );
  const href = planHref(plan);
  await page.goto(href);
  const entry = entryPanel(page, href);
  await expect(entry.getByRole("heading", { level: 1 })).toHaveText(plan);
  await expect(entry.locator("[data-entry-lead]")).toHaveText("Nasjonal transportplan");
  await expect(entry.locator(`[data-entry-project="${funded.id}"]`)).toBeVisible();
  await shot(page, "plan-entry");
  await page.goto("/planer");
  await expect(page.locator('[data-plans-group="Nasjonal transportplan"]')).toContainText(plan);

  // The project names its plans, linked, and where the facts are from,
  // numbered as they come.
  await page.goto(await addressOf(funded.id));
  const plans = page.locator("[data-meta-plans]");
  await expect(plans.getByRole("link", { name: plan, exact: true })).toHaveAttribute("href", href);
  const marks = page.locator("[data-source-mark]");
  await expect(marks).toHaveText(["1", "2"]);
  await expect(page.locator('[data-source-mark="Budsjett"]')).toHaveAccessibleName(
    "Kilde for budsjett: example.org",
  );
  const markdown = await (await request.get(`${await addressOf(funded.id)}.md`)).text();
  expect(markdown).toContain(`| Planer | [${plan}](${origin}${href}) ([kilde](https://example.org/ntp)) |`);
  // Its place and category open theirs.
  await page.locator("[data-meta-category] a").click();
  await expect(page.locator('[data-sidebar-layer="entry"] [data-entry="category"]')).toBeVisible();
});

test("the search finds developers, plans and categories, and a place opens its entry", async ({ page }) => {
  await page.goto("/?kart=59.9100,10.7500,13");
  const search = page.getByRole("combobox", { name: "Søk etter prosjekt eller sted" });
  await search.fill("bane nor");
  const option = page.locator('[data-search-entry="/utvikler/bane-nor"]');
  await expect(option).toHaveAccessibleName(/^Bane NOR, Utvikler, \d+ prosjekt(er)?$/);
  await shot(page, "search-entries");
  await option.click();
  await expect(page).toHaveURL(/\/utvikler\/bane-nor(\?|$)/);
  await expect(entryPanel(page, "/utvikler/bane-nor")).toBeVisible();
  // Closed, the list is as it was.
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/:\d+\/\?/);
  await expect(page.locator('[data-sidebar-layer="entry"]')).toHaveCount(0);

  await search.fill("tall");
  await page.locator('[data-search-entry="/tall"]').click();
  await expect(entryPanel(page, "/tall").getByRole("heading", { level: 1 })).toHaveText("Tall");
  await page.keyboard.press("Escape");

  await search.fill("Bergen");
  await page.locator('[data-search-option="place"]', { hasText: "Bergen" }).first().click();
  await expect(page).toHaveURL(/\/sted\/bergen(\?|$)/);
  const bergen = entryPanel(page, "/sted/bergen");
  await expect(bergen.locator("[data-entry-lead]")).toHaveText("By i Vestland");
  await expect(bergen.locator("[data-entry-project]").first()).toBeVisible();
  // The map went there, and stays as the entry closes.
  await expect.poll(() => new URL(page.url()).searchParams.get("kart") ?? "").toMatch(/^60\./);
  await page.keyboard.press("Escape");
  await expect.poll(() => new URL(page.url()).searchParams.get("kart") ?? "").toMatch(/^60\./);
});

test("moderators set plans and sources in the editor; members suggest them", async ({
  page,
  context,
  request,
}) => {
  const moderator = await newModerator();
  const project = await save(request, moderator, fresh());
  await signIn(context, moderator);
  await page.goto(await addressOf(project.id));
  await projectAction(page, "Rediger prosjekt");
  await page.getByRole("textbox", { name: "Kilde for budsjett" }).fill("https://example.org/budsjett");
  const plans = page.locator("[data-plans-input]");
  await plans.getByRole("combobox", { name: "Legg til plan" }).fill("NTP 2025 - 2036");
  await page.keyboard.press("Enter");
  await expect(plans.locator("[data-plan-chip]")).toHaveText(["NTP 2025–2036"]);
  await shot(page, "plans-input");
  const bar = page.getByRole("region", { name: "Redigering", exact: true });
  await expect(bar).toContainText("2 endringer");
  await bar.getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(bar).toHaveCount(0);
  const saved = (await (await request.get(`/api/projects/${project.id}`)).json()) as Project;
  expect(saved.budgetSource).toBe("https://example.org/budsjett");
  expect(saved.plans).toEqual(["NTP 2025–2036"]);

  // A member's correction carries them too.
  const person = await member({ username: uniqueName() });
  const submitted = await mutation(
    request,
    "/api/suggestions",
    {
      action: "submit",
      suggestion: {
        kind: "correction",
        projectId: project.id,
        changes: { plans: ["NTP 2025–2036", "KVU Testbyen"], developerSource: "https://example.org/b" },
        note: "",
      },
    },
    person,
  );
  expect(submitted.status()).toBe(201);
  const queue = (await (
    await request.get("/api/suggestions", { headers: cookieHeaders(moderator) })
  ).json()) as { queue: { id: string; projectId: string }[] };
  const pending = queue.queue.find((item) => item.projectId === project.id)!;
  expect(
    (await mutation(request, "/api/suggestions", { action: "approve", id: pending.id }, moderator)).ok(),
  ).toBe(true);
  const corrected = (await (await request.get(`/api/projects/${project.id}`)).json()) as Project;
  expect(corrected.plans).toEqual(["NTP 2025–2036", "KVU Testbyen"]);
  expect(corrected.developerSource).toBe("https://example.org/b");
});

test("back to an entry brings its scroll and order back, focus on its heading; Søk opens over it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto("/utviklere");
  const list = entryPanel(page, "/utviklere");
  await list.getByRole("button", { name: /^Sorter utviklere/ }).click();
  await page.getByRole("option", { name: "Alfabetisk" }).click();
  const scroller = list.locator("[data-entry-scroll]");
  const kept = await scroller.evaluate((el) => (el.scrollTop = Math.min(200, el.scrollHeight - el.clientHeight)));
  const row = list.locator("[data-entry-row]").nth(3);
  const href = (await row.getAttribute("href"))!;
  // Pressed where it stands, without scrolling it into view.
  await row.evaluate((link) => (link as HTMLElement).click());
  const developer = entryPanel(page, href);
  await expect(developer).toBeVisible();
  await expect(developer.getByRole("heading", { level: 1 })).toBeFocused();
  expect(await developer.locator("[data-entry-scroll]").evaluate((el) => el.scrollTop)).toBe(0);
  await page.goBack();
  await expect(list).toBeVisible();
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(kept);
  await expect(list.getByRole("button", { name: /^Sorter utviklere/ })).toHaveAccessibleName(
    "Sorter utviklere: Alfabetisk",
  );
  await expect(list.getByRole("heading", { level: 1 })).toBeFocused();

  // Beside the map the entry covers the sidebar's search: its own Søk
  // opens one over it, and its arrow goes back.
  await list.locator("[data-entry-search]").click();
  const over = page.locator("[data-search-over]");
  const search = over.getByRole("combobox", { name: "Søk etter prosjekt eller sted" });
  await expect(search).toBeFocused();
  await expect(over.locator('[data-search-entry="/tall"]')).toBeVisible();
  await search.fill("tall");
  await over.locator('[data-search-entry="/tall"]').click();
  await expect(entryPanel(page, "/tall")).toBeVisible();
  await expect(over).toHaveCount(0);
  await page.locator('[data-sidebar-layer="entry"] [data-entry-search]').click();
  await page.locator("[data-search-back]").click();
  await expect(page.locator("[data-search-over]")).toHaveCount(0);
  await expect(entryPanel(page, "/tall")).toBeVisible();
});

test("Tall draws what's being built per year and how budgets and years have moved", async ({ page }) => {
  await page.goto("/tall");
  const entry = entryPanel(page, "/tall");
  await expect(entry.getByRole("heading", { level: 1 })).toHaveText("Tall");
  const chart = entry.locator("[data-year-chart]");
  await expect(chart.locator("[data-year]")).toHaveCount(19);
  const now = new Date().getFullYear();
  await expect(chart.locator(`[data-year="${now}"]`)).toHaveAttribute("data-tooltip", new RegExp(`^${now}: `));
  // The same as a table, for screen readers.
  await expect(chart.getByRole("table")).toHaveCount(1);
  await expect(entry.locator('[data-drift-table="Kategori"] [data-drift-row="Samferdsel"]')).toBeVisible();
  // A row opens its category's entry in Tall's place.
  await entry.locator('[data-drift-table="Kategori"] [data-drift-row="Samferdsel"] a').click();
  await expect(page).toHaveURL(/\/kategori\/samferdsel(\?|$)/);
  await expect(entryPanel(page, "/kategori/samferdsel")).toBeVisible();
  await page.goBack();
  await expect(entryPanel(page, "/tall")).toBeVisible();
  await shot(page, "figures");
});

test("Lesemodus lays the list and entries across the window without the map, and holds in this browser", async ({
  page,
  context,
}) => {
  const reading = async () =>
    (await context.cookies()).find((cookie) => cookie.name === "planfri-les")?.value;
  await page.goto("/utvikler/bane-nor");
  await expect(page.locator("[data-project-map]")).toBeVisible();
  await entryPanel(page, "/utvikler/bane-nor").locator("[data-reading-toggle]").click();
  await expect(page.locator("[data-explorer-root]")).toHaveAttribute("data-reading", "");
  await expect(page.locator("[data-project-map]")).toBeHidden();
  const width = page.viewportSize()!.width;
  expect((await page.locator("#project-panel").boundingBox())!.width).toBeGreaterThan(width - 40);
  expect(await reading()).toBe("1");
  await shot(page, "reading-entry");

  // A page opened in it: the index over the projects, each with its
  // timeline, and no map at all.
  await page.goto("/");
  await expect(page.locator("[data-wiki-index]")).toBeVisible();
  await expect(page.locator("[data-project-map]")).toHaveCount(0);
  await expect(page.locator("[data-explorer-layer] [data-entry-project] [data-section-bar]").first()).toBeVisible();
  await shot(page, "reading-home");
  // Its index opens entries, as everywhere.
  const first = page.locator('[data-wiki-row="Utviklere"] a').first();
  const href = (await first.getAttribute("href"))!;
  await first.click();
  await expect(entryPanel(page, href)).toBeVisible();

  // A plain page: one bar across the top with the search and the account,
  // no card under the list, no blurs, and nothing that moves into place.
  const nav = page.locator("[data-reading-nav]");
  await expect(nav.getByRole("combobox", { name: "Søk etter prosjekt eller sted" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Logg inn" })).toBeVisible();
  await expect(page.locator("[data-explorer-pill]")).toHaveCount(0);
  await expect(page.locator("[data-edge-blur]").first()).toBeHidden();
  expect(
    await page
      .locator('[data-sidebar-layer="entry"]')
      .evaluate((layer) => layer.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length),
  ).toBe(0);

  // Back to the map: there now, and for the next page too.
  await nav.locator("[data-reading-toggle]").click();
  await expect(page.locator("[data-project-map]")).toBeVisible();
  await expect(page.locator("[data-explorer-root]")).not.toHaveAttribute("data-reading", "");
  expect(await reading()).toBeUndefined();
});
