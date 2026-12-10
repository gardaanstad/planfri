import { expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Project } from "../app/lib/data";
import { builtBy, developerHref, developerSlug, developersOf } from "../app/lib/developers";
import { developerSections } from "../app/lib/developer-page";
import { developerInitials, developerProfile } from "../app/lib/developer-profiles";
import { budgetChange, driftSummary, median, percentText, yearsText } from "../app/lib/drift";
import { buildingByYear, buildYears, driftByCategory } from "../app/lib/figures";
import { changedRows, consultationRows, nextStart, overrunRows, startingRows } from "../app/lib/front-page";
import { cleanPlanName, inPlan, planHref, planKind, plansOf } from "../app/lib/plans";
import { readRawInput } from "../app/lib/raw-input";
import { applyChanges } from "../app/lib/suggestions";
import { upgradeProject } from "../app/lib/timeline";
import { seedProjects } from "../scripts/seed-data";
import {
  addressOf,
  apart,
  pageOf,
  cookieHeaders,
  member,
  mutation,
  origin,
  phased,
  projectAction,
  shot,
  signIn,
  test,
  uniqueName,
} from "./support";

type Account = Awaited<ReturnType<typeof member>>;

/** A project of a spec's own, its facts as given. */
function fresh(overrides: Partial<Project> = {}): Project {
  return {
    ...apart(seedProjects[0]),
    id: `test-pages-${randomUUID()}`,
    title: `Sideprosjekt ${randomUUID().slice(0, 6)}`,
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

/** A moderator; each test its own, as each email is one account. */
const moderatorAccount = (name: string) =>
  member({ username: uniqueName(), email: `pages-${name}-moderator@example.test` });

// ---------------------------------------------------------------------------
// Without a browser

test("developers are one page however their projects spell them", () => {
  const projects = [
    { developer: "Nye Veier" },
    { developer: "Nye veier" },
    { developer: " nye  veier " },
    { developer: "Ikke oppgitt" },
    { developer: "" },
    { developer: "Bane NOR" },
    { developer: "Statens vegvesen" },
    { developer: "SVV" },
    // A programme's sections count, not the programme.
    { developer: "Bane NOR", programme: true },
  ] as Project[];
  expect(developersOf(projects)).toEqual([
    { slug: "nye-veier", name: "Nye Veier", count: 3 },
    { slug: "statens-vegvesen", name: "Statens vegvesen", count: 2 },
    { slug: "bane-nor", name: "Bane NOR", count: 1 },
  ]);
  expect(developerHref("Nye veier")).toBe("/utvikler/nye-veier");
  expect(developerSlug("Oslo kommune")).toBe("oslo-kommune");
  expect(builtBy({ developer: "SVV" } as Project, "statens-vegvesen")).toBe(true);
  expect(builtBy({ developer: "Ikke oppgitt" } as Project, "ikke-oppgitt")).toBe(false);
});

test("plans are named once, sorted by kind, NTP's latest period first", () => {
  expect(cleanPlanName("  NTP 2025 - 2036 ")).toBe("NTP 2025–2036");
  expect(planHref("NTP 2025-2036")).toBe("/plan/ntp-2025-2036");
  expect(planKind("Nasjonal transportplan 2022–2033")).toBe("ntp");
  expect(planKind("KVU Oslo-navet")).toBe("kvu");
  expect(planKind("Regional transportplan Vestland")).toBe("regional");
  expect(planKind("Fjordbyplanen")).toBe("other");
  const projects = [
    { plans: ["NTP 2022–2033", "NTP 2025-2036"] },
    { plans: ["NTP 2025–2036", "NTP 2025 – 2036"] },
    { plans: ["KVU Oslo-navet"] },
    { plans: ["Byvekstavtale Oslo"] },
    {},
  ] as Project[];
  expect(plansOf(projects).map(({ name, count }) => [name, count])).toEqual([
    ["NTP 2025–2036", 2],
    ["NTP 2022–2033", 1],
    ["KVU Oslo-navet", 1],
    ["Byvekstavtale Oslo", 1],
  ]);
  expect(inPlan(projects[1], "ntp-2025-2036")).toBe(true);
  expect(inPlan(projects[2], "ntp-2025-2036")).toBe(false);
});

test("drift adds up as medians among the projects whose figures moved", () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([1, 2, 3, 10])).toBe(2.5);
  expect(median([])).toBeUndefined();
  expect(percentText(34.4)).toBe("+34 %");
  expect(percentText(-5)).toBe("−5 %");
  expect(yearsText(1.5)).toBe("+1,5 år");
  const grown = fresh({
    budget: 3_000_000_000,
    budgetEstimates: [{ value: 2_000_000_000, date: "2019", source: "https://example.org" }],
    yearEstimates: [{ value: "2026", date: "2019", source: "https://example.org" }],
  });
  const steady = fresh();
  expect(budgetChange(grown)).toBe(50);
  expect(driftSummary([grown, steady])).toEqual({
    budget: { of: 2, moved: 1, median: 50 },
    year: { of: 2, moved: 1, median: 3 },
  });
});

test("the front page's lists: consultations by deadline, starts ahead, overruns, latest changes", () => {
  const today = "2026-12-10";
  const consulting = (id: string, deadline: string, date = "2026-11-20") =>
    fresh({
      id,
      title: id,
      updates: [
        {
          id: `${id}-h`,
          title: "Høring",
          date,
          sourceUrl: "https://example.org",
          consultation: { deadline },
        },
      ],
    });
  const rows = consultationRows(
    [
      consulting("later", "2027-01-15"),
      consulting("sooner", "2026-12-20"),
      consulting("closed", "2026-12-01"),
      consulting("ahead", "2027-02-01", "2027-01-05"),
    ],
    today,
  );
  expect(rows.map((row) => [row.title, row.figure])).toEqual([
    ["sooner", "om 10 dager"],
    ["later", "om 36 dager"],
  ]);
  expect(rows[0].note).toBe("frist 20. desember");

  const planned = (id: string, start: string) =>
    upgradeProject(
      fresh({
        id,
        title: id,
        timeline: [
          { id: "a", phase: "planned", date: "2020", now: true },
          { id: "b", phase: "construction", date: start },
          { id: "c", phase: "completed", date: "2035" },
        ],
      }),
    );
  const soon = planned("soon", "2027-03");
  const far = planned("far", "2033");
  expect(nextStart(soon)).toBe("2027-03");
  expect(startingRows([far, soon], 2026).map((row) => [row.title, row.figure])).toEqual([
    ["soon", "mars 2027"],
  ]);

  const grown = fresh({
    title: "grown",
    budget: 3_000_000_000,
    budgetEstimates: [{ value: 1_000_000_000, date: "2019", source: "https://example.org" }],
  });
  const shrunk = fresh({
    title: "shrunk",
    budget: 1_000_000_000,
    budgetEstimates: [{ value: 2_000_000_000, date: "2019", source: "https://example.org" }],
  });
  expect(overrunRows([shrunk, grown]).map((row) => [row.title, row.figure, row.note])).toEqual([
    ["grown", "+200 %", "fra 1 mrd. kr"],
  ]);

  const older = fresh({ title: "older", updated: "2026-11-01T10:00:00.000Z" });
  const newer = fresh({ title: "newer", updated: "2026-12-09T10:00:00.000Z" });
  expect(changedRows([older, newer], today).map((row) => [row.title, row.figure])).toEqual([
    ["newer", "9. desember"],
    ["older", "1. november"],
  ]);
});

test("what's being built each year counts each project from its start to the year before it's done", () => {
  const project = fresh({
    ...phased({
      status: "construction",
      year: "2028",
      phaseDates: { construction: "2025-04" },
    }),
    budget: 1_000_000_000,
  });
  expect(buildYears(project, 2026)).toEqual([2025, 2027]);
  const bars = buildingByYear([project], 2026, 2024, 2029);
  expect(bars.map((bar) => [bar.year, bar.budget, bar.ahead])).toEqual([
    [2024, 0, false],
    [2025, 1_000_000_000, false],
    [2026, 1_000_000_000, false],
    [2027, 1_000_000_000, true],
    [2028, 0, true],
    [2029, 0, true],
  ]);
  const rows = driftByCategory([project, fresh()], 1);
  expect(rows[0]).toMatchObject({ name: "Byutvikling", count: 2 });
});

test("pasted research carries plans and where the budget, developer and plans are from", () => {
  const draft = fresh({ plans: ["NTP 2022–2033"] });
  const result = readRawInput(
    JSON.stringify({
      planfri: 2,
      plans: ["NTP 2025-2036", "NTP 2022–2033"],
      sources: {
        budget: "https://example.org/budsjett",
        utvikler: "https://example.org/utvikler",
        planer: "https://example.org/ntp",
      },
    }),
    draft,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.patch.plans).toEqual(["NTP 2022–2033", "NTP 2025–2036"]);
  expect(result.patch.budgetSource).toBe("https://example.org/budsjett");
  expect(result.patch.developerSource).toBe("https://example.org/utvikler");
  expect(result.patch.plansSource).toBe("https://example.org/ntp");
  expect(result.filled).toEqual(["developer", "budget", "plans"]);
});

test("a correction sets or removes a fact's source and the plans", () => {
  const project = fresh({ budgetSource: "https://example.org/a", plans: ["NTP 2025–2036"] });
  const changed = applyChanges(project, { budgetSource: "", plans: [], developerSource: "https://example.org/b" });
  expect(changed.budgetSource).toBeUndefined();
  expect(changed.plans).toBeUndefined();
  expect(changed.developerSource).toBe("https://example.org/b");
});

test("a developer's profile names its pieces; each is drawn from its projects, none empty", () => {
  expect(developerInitials("Bane NOR")).toBe("BN");
  expect(developerInitials("Statsbygg")).toBe("ST");
  expect(developerProfile("bane-nor").kind).toBe("Statsforetak");
  expect(developerProfile("ukjent")).toEqual({});
  const first = fresh({
    city: "Moss",
    ...phased({ status: "construction", year: "2029", phaseDates: { construction: "2022" } }),
    plans: ["NTP 2025–2036"],
  });
  const second = fresh({
    city: "Moss",
    ...phased({ status: "construction", year: "2030", phaseDates: { construction: "2024" } }),
  });
  const sections = developerSections(["schedule", "places", "categories", "plans"], [first, second], 2026);
  // One place and one category: nothing to compare, so left out.
  expect(sections.map((section) => section.kind)).toEqual(["schedule", "plans"]);
  const schedule = sections[0];
  if (schedule.kind !== "schedule") throw new Error("not a schedule");
  expect(schedule.rows.map((row) => [row.start, row.end])).toEqual([
    [2022, 2029],
    [2024, 2030],
  ]);
  expect(sections[1]).toMatchObject({ kind: "plans", rows: [{ name: "NTP 2025–2036", count: 1 }] });
});

// ---------------------------------------------------------------------------
// The site

test("the front page answers at a glance; the map is at /kart, and old links still find it", async ({
  page,
  request,
}) => {
  const old = await request.get("/?sted=Oslo&status=construction", { maxRedirects: 0 });
  expect(old.status()).toBe(308);
  expect(old.headers().location).toBe("/kart?sted=Oslo&status=construction");
  // The front page's own address, without the explorer's.
  expect((await request.get("/?utm_source=x", { maxRedirects: 0 })).status()).toBe(200);

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Utforsk infrastruktur- og byutviklingsprosjekter i Norge",
  );
  // What's being built, and what it costs once anything has a budget, over
  // every project by where it stands, each part opening those on the map.
  await expect(page.locator("[data-front-building]")).toContainText(/^\d+ prosjekter? bygges/);
  await expect(page.locator('[data-status-share="construction"]')).toHaveAttribute("href", "/kart?status=construction");
  await expect(page.locator('[data-status-segment="construction"]')).toBeAttached();
  // On a page of its own, not a card: the site's header, with the search
  // and the map, and its foot.
  await expect(page.locator("[data-site-header] [data-header-map]")).toHaveAttribute("href", "/kart?sted=Norge");
  await expect(page.locator("[data-site-footer]")).toBeVisible();
  // What's current, each list with rows and the way to all of it; what
  // changed and what's near are their own pages.
  await expect(page.locator('[data-front-list="sist-endret"]')).toHaveCount(0);
  for (const list of await page.locator("[data-front-list]").all())
    expect(await list.locator("[data-brief-row]").count()).toBeGreaterThan(0);
  const first = page.locator("[data-front-list]").first();
  if (await first.count()) {
    const list = await first.getAttribute("data-front-list");
    const title = await first.getByRole("heading", { level: 2 }).textContent();
    await first.locator("[data-see-all]").click();
    await expect(page).toHaveURL(new RegExp(`/${list}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title!);
  }
  await page.goto("/sist-endret");
  expect(await page.locator("[data-brief-row]").count()).toBeGreaterThan(5);
  // What Planfri is, then single projects in two thirds and the places,
  // categories and developers in the last third.
  await page.goto("/");
  await expect(page.locator("[data-year-chart]")).toHaveCount(0);
  const [projects, browse] = await Promise.all(
    ["[data-front-projects]", "[data-front-browse-column]"].map((selector) => page.locator(selector).boundingBox()),
  );
  expect(browse!.x).toBeGreaterThan(projects!.x + projects!.width);
  // What opens next comes first, when something being built is due.
  if (await page.locator("[data-front-spotlight]").count())
    await expect(page.locator("[data-front-projects] section").first()).toHaveAttribute("data-front-spotlight", "");
  for (const title of ["Steder", "Kategorier", "Utviklere"])
    await expect(page.locator(`[data-front-browse-column] [data-front-browse="${title}"]`)).toBeVisible();
  await expect(page.locator('[data-explore-tile="Oslo"]')).toHaveAttribute("href", "/sted/oslo");
  await shot(page, "front-page");

  // The header's search opens the map, searched; its button the map.
  // The header's search drops its results down as it's typed, as the map's
  // does; Enter on the field searches the map.
  const search = page.locator("[data-site-header]").getByRole("combobox", { name: "Søk prosjekt eller sted" });
  await search.fill("follobanen");
  await expect(page.locator('[data-site-search-results] [data-search-project]').first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/prosjekt\/follobanen$/);
  await page.goto("/");
  await search.fill("follobanen");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/kart\?q=follobanen$/);
  // The map opens on all of Norway, whatever view was left last.
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("planfri-map-view") ?? "{}").zoom);
  await page.goto("/kart?kart=59.9100,10.7500,15");
  await expect.poll(stored).toBe(15);
  await page.goto("/");
  // The front page's map is a picture with the projects over it: nothing
  // of the live map loads there.
  await expect(page.locator("[data-front-map-marks] circle").first()).toBeAttached();
  await expect(page.locator("[data-front-map] iframe, [data-front-map] [data-project-map]")).toHaveCount(0);
  expect(await stored()).toBe(15);
  await page.locator("[data-header-map]").click();
  await expect(page).toHaveURL(/\/kart\?kart=[\d.]+,[\d.]+,[3-6](\.5)?$/);
  await expect(page.getByRole("region", { name: "Prosjektliste", exact: true })).toBeVisible();
  // Its logo leads back to the front page.
  await expect(page.locator("[data-explorer-brand]")).toHaveAttribute("href", "/");
  // The map in sight there opens it too.
  await page.goto("/");
  await expect(page.locator("[data-front-map]")).toHaveAttribute("href", "/kart?sted=Norge");
  await expect(page.locator("[data-front-map] img").first()).toHaveAttribute("src", "/kartbilde/lys.webp");
});

test("a developer's page takes what its profile gives: its mark, its facts, the pieces it shows", async ({
  page,
}) => {
  await page.goto("/utvikler/bane-nor");
  const head = page.locator('[data-developer-head="bane-nor"]');
  await expect(head.getByRole("heading", { level: 1 })).toHaveText("Bane NOR");
  await expect(head.locator("[data-developer-mark]")).toHaveText("BN");
  await expect(head.locator("[data-developer-facts]")).toContainText("Statsforetak");
  await expect(head.getByRole("link", { name: "banenor.no" })).toHaveAttribute("href", "https://www.banenor.no");
  // Its pieces in its profile's order, those with anything to show.
  const kinds = await page
    .locator("[data-developer-section]")
    .evaluateAll((sections) => sections.map((section) => section.getAttribute("data-developer-section")));
  // Only those with anything to show (see the unit test above for each).
  expect(kinds.filter((kind) => kind !== "plans")).toEqual(
    ["schedule", "places"].filter((kind) => kinds.includes(kind)),
  );
  await shot(page, "developer-profile");
});

test("a developer's page lists its projects, however written, with what they cost and how they've done", async ({
  page,
  request,
}) => {
  const moderator = await moderatorAccount("developer");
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
  await save(request, moderator, fresh({ developer: name.toLowerCase(), budget: 1_000_000_000 }));
  const href = developerHref(name);

  await page.goto(href);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.locator("[data-collection-row]")).toHaveCount(2);
  const plate = page.locator("[data-figure-plate]");
  await expect(plate.locator('[data-plate-figure="Samlet budsjett"]')).toContainText("4 mrd. kr");
  await expect(plate.locator('[data-plate-figure="Budsjettendring"]')).toContainText("+50 %");
  await expect(plate.locator('[data-plate-figure="Budsjettendring"]')).toContainText("1 av 2 endret");
  await shot(page, "developer-page");

  // The project's page names it, linked, with where that's from.
  await page.goto(await addressOf(grown.id));
  const developer = page.locator("[data-meta-developer]");
  await expect(developer.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  await expect(developer.locator('[data-source-mark="Utvikler"]')).toHaveAttribute(
    "href",
    "https://example.org/utvikler",
  );

  // Listed for search engines and agents, and among all developers.
  expect(await (await request.get("/sitemap.xml")).text()).toContain(`${origin}${href}<`);
  expect(await (await request.get("/llms.txt")).text()).toContain(`(${origin}${href})`);
  const markdown = await (await request.get(`${await pageOf(grown.id)}.md`)).text();
  expect(markdown).toContain(`${origin}${href})`);
  await page.goto("/utviklere");
  await expect(page.locator(`[data-brief-row="${href.split("/").pop()}"]`)).toContainText("2 prosjekter");
  expect((await request.get("/utvikler/finnes-ikke")).status()).toBe(404);
});

test("a plan's page lists what it funds, and shows where on a map", async ({ page, request }) => {
  const moderator = await moderatorAccount("plan");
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
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(plan);
  await expect(page.locator(`[data-collection-row="${funded.id}"]`)).toBeVisible();
  await expect(page.locator("[data-collection-map]")).toHaveAttribute(
    "src",
    new RegExp(`^/embed\\?id=${funded.id}`),
  );
  await shot(page, "plan-page");
  await page.goto("/planer");
  await expect(page.locator('[data-directory-group="Nasjonal transportplan"]')).toContainText(plan);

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
  const markdown = await (await request.get(`${await pageOf(funded.id)}.md`)).text();
  expect(markdown).toContain(`| Planer | [${plan}](${origin}${href}) ([kilde](https://example.org/ntp)) |`);
});

test("moderators set plans and sources in the editor; members suggest them", async ({
  page,
  context,
  request,
}) => {
  const moderator = await moderatorAccount("editor");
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

test("Tall draws what's being built per year and how budgets and years have moved", async ({ page }) => {
  await page.goto("/tall");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tall");
  const chart = page.locator("[data-year-chart]");
  await expect(chart.locator("[data-year]")).toHaveCount(19);
  const now = new Date().getFullYear();
  await expect(chart.locator(`[data-year="${now}"]`)).toHaveAttribute("data-tooltip", new RegExp(`^${now}: `));
  // The same as a table, for screen readers.
  await expect(chart.getByRole("table")).toHaveCount(1);
  await expect(page.locator('[data-drift-table="Kategori"] [data-drift-row="Samferdsel"]')).toBeVisible();
  await expect(page.locator('[data-drift-table="Utvikler"] [data-drift-row]').first()).toBeVisible();
  await shot(page, "figures");
});

test("Under bygging nær meg puts the nearest first once it knows where you are", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["geolocation"]);
  // At Oslo S.
  await context.setGeolocation({ latitude: 59.911, longitude: 10.753 });
  await page.goto("/naer-meg");
  const list = page.locator("[data-near-list]");
  await expect(list).toHaveAttribute("data-near-list", "all");
  await page.getByRole("button", { name: "Bruk posisjonen min", exact: true }).click();
  await expect(list).toHaveAttribute("data-near-list", "near");
  const figures = await list.locator("[data-brief-figure]").allTextContents();
  const km = figures.map((text) =>
    text.endsWith(" m") ? Number.parseFloat(text) / 1000 : Number.parseFloat(text.replace(",", ".")),
  );
  expect(km.length).toBeGreaterThan(1);
  expect([...km].sort((a, b) => a - b)).toEqual(km);
  expect(km[0]).toBeLessThan(20);
});

test("a project opened from a page is a page of its own; Se på kartet opens it beside the map", async ({
  page,
  request,
}) => {
  // The page: its title, facts and text, the map one press away.
  await page.goto("/prosjekt/follobanen");
  await expect(page.locator("[data-project-page-title]")).toHaveText("Follobanen");
  await expect(page.locator("[data-site-header]")).toBeVisible();
  await expect(page.locator("[data-project-map]")).toHaveCount(0);
  const button = page.locator("[data-project-map-button]");
  await expect(button).toHaveText("Se på kartet");
  await expect(button).toHaveAttribute("href", "/kart/prosjekt/follobanen");
  // Its title and column carry over into the sidebar's as the map comes in.
  expect(
    await page
      .locator("[data-project-page-title]")
      .evaluate((title) => getComputedStyle(title).viewTransitionName),
  ).toBe("project-title");
  await button.click();
  await expect(page).toHaveURL(/\/kart\/prosjekt\/follobanen/);
  await expect(page.locator("#project-card-title")).toHaveText("Follobanen");
  await expect(page.locator("[data-project-map]")).toBeVisible();

  // Pages link to the page; the map's own list opens projects beside it.
  await page.goto("/sted/oslo");
  await expect(page.locator("[data-collection-row]").first()).toHaveAttribute("href", /^\/prosjekt\//);
  // Its canonical address is the page's, from either.
  const canonical = async (path: string) =>
    /<link rel="canonical" href="([^"]+)"/.exec(await (await request.get(path)).text())?.[1];
  expect(await canonical("/kart/prosjekt/follobanen")).toBe(`${origin}/prosjekt/follobanen`);
  expect(await canonical("/prosjekt/follobanen")).toBe(`${origin}/prosjekt/follobanen`);
  expect((await request.get("/prosjekt/finnes-ikke")).status()).toBe(404);
});
