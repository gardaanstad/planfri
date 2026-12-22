import { randomUUID } from "node:crypto";
import { devices, type APIRequestContext } from "@playwright/test";
import type { Project } from "../app/lib/data";
import { externalCache } from "../app/lib/db/schema";
import { type StreetPlans } from "../app/lib/street";
import { streetTileOf } from "../app/lib/street-tiles";
import { seedProjects } from "../scripts/seed-data";
import { addressOf, apart, createProject, db, expect, member, newModerator, origin, phased, projectAction, seedPath, signIn, test, touchMove, uniqueName } from "./support";
import { section } from "./street-fixtures";

type Account = Awaited<ReturnType<typeof member>>;

async function publish(request: APIRequestContext, moderator: Account, overrides: Partial<Project> = {}) {
  const project: Project = apart(seedProjects[0], {
    id: `test-project-${randomUUID()}`,
    title: uniqueName("Gata"),
    categories: ["Samferdsel", "Sykkel og gange"],
    ...phased({ status: "planned", year: "2030" }),
    geometryType: "line",
    geometry: [
      [62.0, 9.0],
      [62.001, 9.0],
    ],
    center: [62.0005, 9.0],
    crossSections: [section],
    ...overrides,
  });
  await createProject(request, project, moderator);
  return project;
}

test("a street's page draws its section, today's and the planned, and how its width is shared", async ({ browser, request }) => {
  const moderator = await newModerator();
  const project = await publish(request, moderator);
  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(seedPath(project));
  const shown = page.locator('[data-street-part="Gatesnitt"]');
  await expect(shown).toBeVisible();
  await expect(shown.locator("[data-part-name]")).toHaveText("Snitt A · Ved torget");
  // The planned first.
  await expect(shown.locator("[data-cross-section]")).toHaveAttribute("data-cross-section", "after");
  await expect(shown.locator("[data-section-caption]")).toHaveText("2 fortau · 2 sykkelveier · 2 kjørefelt · 15 m");
  await expect(shown.getByRole("img", { name: /som planlagt/ })).toBeVisible();
  const shares = shown.locator("[data-street-shares]");
  await expect(shares.getByRole("row", { name: /Parkering/ }).getByRole("cell")).toHaveText(["4 m", "–", "−4 m"]);
  await expect(shares.getByRole("row", { name: /Biltrafikk/ }).getByRole("cell")).toHaveText(["6 m", "6 m", "–"]);
  // A row pointed at says so over the drawing.
  await shares.getByRole("row", { name: /Sykkel/ }).hover();
  await expect(shown.locator("[data-section-caption]")).toHaveText("Sykkel · 4 m · 27 %");
  // The other layout lies under the drawing, and a press on it changes the two round, the ground where it was.
  const drawing = shown.getByRole("img");
  const height = (await drawing.boundingBox())!.height;
  await shown.getByRole("button", { name: "Vis i dag" }).click();
  await expect(shown.locator("[data-cross-section]")).toHaveAttribute("data-cross-section", "before");
  await expect(shown.getByRole("button", { name: "Vis planlagt" })).toBeVisible();
  expect((await drawing.boundingBox())!.height).toBe(height);
  // The address opens what was shown.
  await expect(page).toHaveURL(/[?&]vis=idag/);
  await page.reload();
  await expect(shown.locator("[data-cross-section]")).toHaveAttribute("data-cross-section", "before");
  await expect(shown.locator("[data-section-caption]")).toHaveText("2 fortau · parkering · 2 kjørefelt · 15 m");
  // A strip pointed at is named, with its width and way.
  await shown.locator('[data-strip="car"]').first().hover();
  await expect(shown.locator("[data-section-caption]")).toHaveText("Kjørefelt · 3 m · mot sør");
  await context.close();
});

test("a moderator builds a street's section strip by strip", async ({ browser, request }) => {
  const moderator = await newModerator();
  const project = await publish(request, moderator, { crossSections: undefined });
  const context = await browser.newContext({ baseURL: origin });
  await signIn(context, moderator);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  // No street there in OpenStreetMap, which a new section asks by itself.
  await page.route(/\/api\/gater\?t=/, (route) => route.fulfill({ json: { ways: [], trees: [], read: "" } }));
  await page.goto(seedPath(project));
  await projectAction(page, "Rediger prosjekt");
  const field = page.locator('[data-field="crossSections"]');
  await field.locator("[data-add-section]").click();
  // The planned layout, first to be drawn, from a common one, then a lane made wider.
  await field.getByRole("button", { name: "Bygate med sykkelfelt" }).click();
  await field.getByRole("button", { name: "Kjørefelt, 3 m" }).first().click();
  await field.getByRole("button", { name: "Bredere" }).click();
  await field.getByRole("button", { name: "Bredere" }).click();
  await expect(field.getByLabel("Bredde i meter")).toHaveValue("3,2");
  // The last strip's edge dragged out makes it wider; dragged along, a strip changes places.
  const sidewalk = field.getByRole("button", { name: "Fortau, 3 m" }).last();
  await sidewalk.click();
  const edge = (await field.locator('[data-strip-edge="right"]').boundingBox())!;
  const drag = async (x: number, y: number, by: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + by, y, { steps: 6 });
    await page.mouse.up();
  };
  await drag(edge.x + edge.width / 2, edge.y + edge.height / 2, 24);
  await expect(field.getByRole("button", { name: "Fortau, 3 m" })).toHaveCount(1);
  await field.getByLabel("Bredde i meter").fill("3,5");
  await expect(field.getByRole("button", { name: "Fortau, 3,5 m" })).toBeVisible();
  const first = (await field.getByRole("button", { name: "Fortau, 3 m" }).boundingBox())!;
  await drag(first.x + first.width / 2, first.y + first.height / 2, 40);
  await expect(field.locator("button[data-strip]").first()).toHaveAttribute("data-strip", "cycle");
  await field.locator("button[data-strip]").nth(1).focus();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(field.locator("button[data-strip]").first()).toHaveAttribute("data-strip", "walk");
  // Focus goes with it.
  await expect(field.locator("button[data-strip]").first()).toBeFocused();
  // The edge between two moves what's between them: the street stays as wide. Escape lets go, and an undo is done again.
  const lanes = field.locator('button[data-strip="car"]');
  await lanes.first().click();
  const inner = (await field.locator('[data-strip-edge="right"]').boundingBox())!;
  await drag(inner.x + inner.width / 2, inner.y + inner.height / 2, 24);
  await expect(lanes.first()).not.toHaveAttribute("aria-label", "Kjørefelt, 3,2 m");
  await expect(lanes.last()).not.toHaveAttribute("aria-label", "Kjørefelt, 3 m");
  await page.keyboard.press("Escape");
  await expect(field.locator("[data-lane-fields]")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(lanes.first()).toHaveAttribute("aria-label", "Kjørefelt, 3,2 m");
  await field.getByRole("button", { name: "Gjør om" }).click();
  await expect(lanes.first()).not.toHaveAttribute("aria-label", "Kjørefelt, 3,2 m");
  // One taken out with its trash, which takes the focus with it, comes back too.
  await lanes.first().click();
  await field.getByRole("button", { name: "Fjern feltet" }).click();
  await expect(lanes).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(lanes.first()).toHaveAttribute("aria-label", "Kjørefelt, 3,2 m");
  await page.locator("[data-edit-dock]").getByRole("button", { name: "Lagre" }).click();
  await expect(page.getByText("Endringen er lagret")).toBeVisible();
  const shown = page.locator('[data-street-part="Gatesnitt"]');
  await expect(shown.locator("[data-section-caption]")).toHaveText("2 fortau · 2 sykkelfelt · 2 kjørefelt · 16,3 m");
  const saved = (await (await request.get(`/api/projects/${project.id}`)).json()) as Project;
  expect(saved.crossSections?.[0].after?.[2]).toEqual({ kind: "car", width: 3.2, dir: "backward" });
  // Placed along the line where the section was added: its middle, looked along it.
  expect(saved.crossSections?.[0].at).toEqual([62.0005, 9]);
  expect(saved.crossSections?.[0].bearing).toBe(0);
  await context.close();
});

test("today's layout is read off OpenStreetMap, and what's edited while it's read stays", async ({ browser, request }) => {
  const moderator = await newModerator();
  const project = await publish(request, moderator, { crossSections: undefined });
  const context = await browser.newContext({ baseURL: origin });
  await signIn(context, moderator);
  const page = await context.newPage();
  // The street under the project's line, held back until it's let go.
  let release = () => {};
  const held = new Promise<void>((go) => (release = go));
  const [lat, lng] = project.center;
  const ways = [{ id: 900_000_002, tags: { highway: "secondary", lanes: "2", sidewalk: "both" }, line: [lat - 0.003, lng, lat + 0.003, lng] }];
  await page.route(/\/api\/gater\?t=/, async (route) => {
    await held;
    await route.fulfill({ json: { ways, trees: [], read: "" } });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(seedPath(project));
  await projectAction(page, "Rediger prosjekt");
  const field = page.locator('[data-field="crossSections"]');
  await field.locator("[data-add-section]").click();
  // Asked for by itself, the way to start from it is on its way.
  const today = field.locator("[data-section-starts]").getByRole("button", { name: "Som i dag" });
  await expect(today).toBeDisabled();
  await field.getByLabel("Navn på snitt A").fill("Ved brua");
  release();
  await expect(today).toBeEnabled();
  // A street built from its walls in: each strip pressed lands where such ones lie.
  await field.getByRole("button", { name: "Felt for felt" }).click();
  for (const kind of ["walk", "cycle", "cycle", "car", "car", "green"]) await field.locator(`[data-new-strip="${kind}"]`).first().click();
  const drawn = field.locator("button[data-strip]");
  await expect(drawn).toHaveCount(7);
  expect(await drawn.evaluateAll((all) => all.map((one) => one.getAttribute("data-strip")))).toEqual(["walk", "green", "cycle", "car", "car", "cycle", "walk"]);
  await expect(field.locator("[data-street-today]")).toBeVisible();
  await field.getByRole("button", { name: "Lik på begge sider" }).click();
  await expect(drawn).toHaveCount(8);
  await field.getByRole("radio", { name: "I dag" }).click();
  await expect(drawn).toHaveCount(4);
  await expect(field.getByLabel("Navn på snitt A")).toHaveValue("Ved brua");
  await expect(field.getByRole("button", { name: "Hent på nytt fra OpenStreetMap" })).toBeVisible();
  // Looked at the other way, the street is turned round with it.
  await expect(field.getByText("Sett mot nord")).toBeVisible();
  await field.getByRole("button", { name: "Se snittet fra den andre veien" }).click();
  await expect(field.getByText("Sett mot sør")).toBeVisible();
  await context.close();
});

test("Gatebilde draws the streets close in, and a street pressed opens its section", async ({ page }) => {
  // A street of our own where no spec looks, in the store of OpenStreetMap's
  // tiles the server keeps (`STREET_LANES=off` reads only that).
  const [lat, lng] = [62.21, 9.31];
  const { x, y } = streetTileOf([lat, lng]);
  const ways = [
    {
      id: 900_000_001,
      tags: { highway: "secondary", name: "Prøvegata", lanes: "2", cycleway: "lane", sidewalk: "both" },
      line: [lat, lng - 0.004, lat, lng + 0.004],
    },
  ];
  const data = { ways, trees: [] };
  await db
    .insert(externalCache)
    .values({ key: `streets:v4:15/${x}/${y}`, data, fetchedAt: new Date() })
    .onConflictDoUpdate({ target: externalCache.key, set: { data, fetchedAt: new Date() } });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/?kart=${lat},${lng},15`);
  await page.getByRole("button", { name: "Gatebilde", exact: true }).click();
  const bar = page.locator("[data-street-bar]");
  await expect(bar).toBeVisible();
  // Zoomed out past the streets: a way in.
  await expect(page.locator('[data-street-hint="far"]')).toBeVisible();
  await page.getByRole("button", { name: "Gå nærmere" }).click();
  await expect(page.locator("[data-street-hint]")).toHaveCount(0);
  await expect(page.locator("[data-streets-pressable]")).toHaveCount(1);
  // The street runs through the map's middle: pointed at, it's named; pressed, its section opens.
  const map = page.locator("[data-project-map]").first();
  const box = (await map.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2);
  const tooltip = page.getByText("2 fortau · 2 sykkelfelt · 2 kjørefelt", { exact: true });
  await expect(tooltip).toBeVisible();
  await page.mouse.click(box.x + box.width / 2 + 40, box.y + box.height / 2);
  const panel = page.locator("[data-street-panel]");
  await expect(tooltip).toBeHidden();
  await expect(panel.getByRole("heading", { name: "Prøvegata" })).toBeVisible();
  await expect(panel.locator("[data-section-caption]")).toHaveText("2 fortau · 2 sykkelfelt · 2 kjørefelt · ca. 16,1 m");
  await page.getByRole("button", { name: "Lukk gata" }).click();
  await expect(panel).toHaveCount(0);

  // With a plan for it, the street that isn't drawn is pressed all the same, and compared with today's as the project has it.
  let plans: StreetPlans = [];
  await page.route("**/api/gater/planer", (route) => route.fulfill({ json: plans }));
  const view = (name: string) => bar.getByRole("radio", { name });
  await view("Planlagt").click();
  await expect(page.locator('[data-street-hint="unplanned"]')).toHaveText("Ingen prosjekter har planlagte gater ennå");
  await view("I dag").click();
  const { before, after } = section;
  plans = [{ projectId: "p", title: "Prøvegata, ny", line: [[lat, lng - 0.003], [lat, lng + 0.003]], junctions: [], sections: [{ id: "x-1", letter: "A", at: [lat, lng], bearing: 90, before, after }] }];
  await view("Planlagt").click();
  await expect(page.locator("[data-street-hint]")).toHaveCount(0);
  await page.mouse.click(box.x + box.width / 2 + 40, box.y + box.height / 2);
  await expect(panel.locator("[data-cross-section]")).toHaveAttribute("data-cross-section", "after");
  await expect(panel).toContainText("Gatesnitt fra prosjektet");
  await expect(panel.getByRole("row", { name: /Parkering/ }).getByRole("cell")).toHaveText(["4 m", "–", "−4 m"]);
  await panel.getByRole("radio", { name: "I dag" }).click();
  await expect(view("I dag")).toBeChecked();
  await page.getByRole("button", { name: "Lukk gata" }).click();
  await bar.getByRole("button", { name: "Slå av gatebilde" }).click();
  await expect(bar).toHaveCount(0);
});

test("going from transit to Gatebilde and out again brings the projects and the list back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/?kart=62.21,9.31,12");
  const list = page.getByRole("button", { name: "Skjul prosjektlisten" });
  await expect(list).toBeVisible();
  await page.getByRole("button", { name: "Kollektivtransport", exact: true }).click();
  await expect(page.locator("[data-transit-bar]")).toBeVisible();
  await page.getByRole("button", { name: "Gatebilde", exact: true }).click();
  const bar = page.locator("[data-street-bar]");
  await expect(bar).toBeVisible();
  await expect(page.locator("[data-transit-bar]")).toHaveCount(0);
  await expect(bar.getByRole("checkbox", { name: "Prosjekter" })).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Vis prosjektlisten" })).toBeVisible();
  await bar.getByRole("button", { name: "Slå av gatebilde" }).click();
  await expect(list).toBeVisible();
  await page.getByRole("button", { name: "Kartlag" }).click();
  await expect(page.getByRole("switch", { name: "Prosjekter" })).toBeChecked();
});

test.describe("on a phone", () => {
  const { viewport, userAgent } = devices["iPhone 13"];
  test.use({ viewport, userAgent, hasTouch: true, isMobile: true });

  test("Gatebilde's Prosjekter leaves the list's sheet folded", async ({ page }) => {
    await page.goto("/?kart=62.21,9.31,12");
    await page.getByRole("button", { name: "Gatebilde", exact: true }).tap();
    const bar = page.locator("[data-street-bar]");
    await expect(bar).toBeVisible();
    await page.touchscreen.tap(viewport.width / 2, 200);
    const sheet = page.locator("[data-explorer-drawer]");
    const head = async () => Math.round((await sheet.boundingBox())!.y);
    await expect.poll(head).toBeGreaterThan(viewport.height - 120);
    const box = bar.getByRole("checkbox", { name: "Prosjekter" });
    await box.tap();
    await expect(box).toBeChecked();
    // Longer than the sheet takes to slide up.
    await page.waitForTimeout(700);
    expect(await head()).toBeGreaterThan(viewport.height - 120);
  });

  test("the project's sheet folds out of its street's way, and closes only from there", async ({ page, request }) => {
    const moderator = await newModerator();
    // Away from other specs' projects, one of which a tap on the map could open.
    const [lat, lng] = [63.72, 11.93];
    const project = await publish(request, moderator, {
      geometry: [
        [lat, lng],
        [lat + 0.001, lng],
      ],
      center: [lat + 0.0005, lng],
      crossSections: [{ ...section, at: [lat + 0.0005, lng] }],
    });
    await page.goto(await addressOf(project.id));
    const sheet = page.locator("[data-project-drawer]");
    await page.locator("[data-show-on-map]").first().tap();
    await expect(sheet).toHaveAttribute("data-snap", "partial");
    // Where its grip is, once it's come to rest.
    const grip = async () => {
      let last = NaN;
      let at = { x: 0, y: 0 };
      await expect
        .poll(async () => {
          const box = (await sheet.locator(":scope > [aria-hidden]").first().boundingBox())!;
          at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          const still = at.y === last;
          last = at.y;
          return still;
        })
        .toBe(true);
      return at;
    };
    // Swiped down, it's folded to its header, the project still open.
    let from = await grip();
    await touchMove(page, from, { x: from.x, y: from.y + 300 }, { steps: 8 });
    await expect(sheet).toHaveAttribute("data-snap", "folded");
    await expect(page.locator("[data-project-close]")).toBeInViewport();
    // A tap on the map leaves it so, to look about; one on the sheet unfolds it, and one on the map folds it again.
    await page.touchscreen.tap(40, 160);
    await expect(sheet).toHaveAttribute("data-snap", "folded");
    await sheet.locator(":scope > [aria-hidden]").first().tap();
    await expect(sheet).toHaveAttribute("data-snap", "partial");
    await page.touchscreen.tap(40, 160);
    await expect(sheet).toHaveAttribute("data-snap", "folded");
    // From there a swipe down closes it.
    from = await grip();
    await touchMove(page, from, { x: from.x, y: viewport.height - 2 }, { steps: 3 });
    await expect(sheet).toBeHidden();
  });
});
