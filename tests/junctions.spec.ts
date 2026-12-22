import { randomUUID } from "node:crypto";
import { type APIRequestContext, type Browser, type Page } from "@playwright/test";
import type { Project } from "../app/lib/data";
import { type Junction } from "../app/lib/junction";
import { asRoundabout, hasRefuge } from "../app/lib/junction-edit";
import { directionOf } from "../app/lib/junction-geometry";
import { type Lane } from "../app/lib/street";
import { seedProjects } from "../scripts/seed-data";
import { apart, createProject, expect, member, mutation, newModerator, origin, phased, projectAction, seedPath, signIn, test, uniqueName } from "./support";
import { arm, car, cross, storgata, street, town, walk } from "./street-fixtures";

const { place } = storgata;

type Account = Awaited<ReturnType<typeof member>>;

async function publish(request: APIRequestContext, moderator: Account, overrides: Partial<Project> = {}) {
  const project: Project = apart(seedProjects[0], {
    id: `test-project-${randomUUID()}`,
    title: uniqueName("Krysset"),
    categories: ["Samferdsel", "Vei"],
    ...phased({ status: "planned", year: "2030" }),
    geometryType: "line",
    geometry: [place(0, -100), place(0, 240)],
    center: place(0, 70),
    ...overrides,
  });
  await createProject(request, project, moderator);
  return project;
}

async function open(browser: Browser, project: Project, as?: Account) {
  const context = await browser.newContext({ baseURL: origin });
  if (as) await signIn(context, as);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  // What OpenStreetMap has here, whichever tile is asked for.
  await page.route(/\/api\/gater\?t=/, (route) => route.fulfill({ json: { ways: town, trees: [], read: "" } }));
  await page.goto(seedPath(project));
  return { context, page };
}

const save = async (page: Page) => {
  await page.locator("[data-edit-dock]").getByRole("button", { name: "Lagre" }).click();
  await expect(page.getByText("Endringen er lagret")).toBeVisible();
};

test("a street's page draws its intersections, today's and the planned, one choice for them and its sections", async ({ browser, request }) => {
  const moderator = await newModerator();
  const project = await publish(request, moderator, {
    crossSections: [{ id: "x-0a1b2c3d", at: place(0, 50), bearing: 0, before: street, after: [walk(4), car("backward"), car("forward"), walk(4)] }],
    junctions: [
      { id: "k-0a1b2c3d", name: "Tverrgata", at: place(0, 0), before: { ...cross, arms: cross.arms.map((one) => ({ ...one, name: one.bearing % 180 ? "Tverrgata" : "Storgata" })) }, after: asRoundabout(cross) },
      { id: "k-1a1b2c3d", name: "Smuget", at: place(0, 100), after: { ...cross, raised: true } },
    ],
  });
  const { context, page } = await open(browser, project);
  const shown = page.locator('[data-street-part="Kryss"]');
  await expect(shown.locator("[data-part-name]")).toHaveText("Tverrgata");
  await expect(shown.locator("[data-junction-caption]")).toHaveText("Rundkjøring · 4 armer · 4 gangfelt");
  await expect(shown.getByRole("img", { name: /^Rundkjøring · 4 armer/ })).toBeVisible();
  const figures = shown.locator("[data-junction-figures]");
  await expect(figures.getByRole("row", { name: /Lengste gangfelt/ })).toContainText("6 m3 m");
  await expect(figures.getByRole("row", { name: /Hjørneradius/ })).toContainText("6 m–");
  // Today's, here and in the section: the street is one.
  await shown.getByRole("radio", { name: "I dag" }).click();
  await expect(shown.locator("[data-junction-caption]")).toHaveText("Kryss med høyreregel · 4 armer · 4 gangfelt");
  await expect(page.locator('[data-street-part="Gatesnitt"] [data-cross-section]')).toHaveAttribute("data-cross-section", "before");
  // An arm pointed at is named.
  await shown.locator("[data-arm]").first().hover();
  await expect(shown.locator("[data-junction-caption]")).toHaveText("Storgata, nord · 2 fortau · 2 kjørefelt · 11 m · gangfelt");
  // The other has only a planned layout: that, and no choice.
  await shown.getByRole("radio", { name: "Kryss 2: Smuget" }).click();
  await expect(shown.locator("[data-junction-caption]")).toHaveText("Kryss med høyreregel · opphøyd · 4 armer · 4 gangfelt");
  await expect(shown.getByRole("radio", { name: "Planlagt" })).toHaveCount(0);
  // The number on the map, close in over it, chooses it here.
  await shown.locator("[data-show-on-map]").click();
  await page.locator('[data-street-spot="junction"]').first().locator("span").click();
  await expect(shown.locator("[data-part-name]")).toHaveText("Tverrgata");
  // The plans the map draws hold both, by themselves too.
  const plans = await (await request.get("/api/gater/planer")).json();
  expect(plans.find((plan: { projectId: string }) => plan.projectId === project.id)?.junctions).toHaveLength(2);
  // Its export says what they are.
  const text = await (await request.get(`${seedPath(project)}.md`)).text();
  expect(text).toContain("### Kryss 1 · Tverrgata");
  await context.close();
});

test("a moderator adds an intersection from OpenStreetMap and builds the planned one", async ({ browser, request }) => {
  const moderator = await newModerator();
  const planned: Lane[] = [walk(4), { kind: "cycleway", width: 2, dir: "backward" }, car("backward"), car("forward"), walk(2)];
  const project = await publish(request, moderator, { crossSections: [{ id: "x-0a1b2c3d", at: place(0, 50), bearing: 0, after: planned }] });
  const { context, page } = await open(browser, project, moderator);
  await projectAction(page, "Rediger prosjekt");
  const field = page.locator('[data-field="junctions"]');
  await field.locator("[data-add-junction]").click();
  // The two streets it meets, in their order along it, each drawn as it lies, and where they are on the map: pressed there, it's added.
  await expect(field.locator("[data-found-junction]")).toHaveText(["Tverrgata", "Smuget"]);
  await expect(field.locator("[data-found-junction] svg")).toHaveCount(2);
  const offers = page.locator('[data-draw-surface-map] [data-street-spot="offer"]');
  await expect(offers).toHaveCount(2);
  await offers.first().locator("span").click();
  await expect(offers).toHaveCount(0);
  await expect(field.getByLabel("Navn på kryss 1")).toHaveValue("Tverrgata");
  await expect(field.getByRole("radio", { name: "Planlagt · tomt" })).toBeChecked();
  const drawing = field.locator("[data-junction-drawing]");
  const drawn = (summary: string) => drawing.getByRole("img", { name: summary });

  // The planned from today's, the section's strips on its own street's arms.
  await field.getByRole("button", { name: "Med snitt A" }).click();
  await expect(drawn("Lyskryss · 4 armer · 1 gangfelt.")).toBeVisible();
  // One with arms is a crossroads or a roundabout; an interchange isn't made of one.
  await expect(field.locator("[data-junction-settings]").getByRole("radiogroup", { name: "Form" }).getByRole("radio")).toHaveText(["Kryss", "Rundkjøring"]);
  await field.getByRole("radio", { name: "Vikeplikt" }).click();
  await expect(drawn("Kryss med vikeplikt · 4 armer · 1 gangfelt.")).toBeVisible();
  await field.getByRole("button", { name: "Skarpere hjørner" }).click();
  const radius = field.getByLabel("Hjørnenes radius i meter");
  await expect(radius).toHaveValue("5,5");
  // Its measure on the drawing pulled out, the corners turn rounder.
  const pull = async (from: { x: number; y: number; width: number; height: number }, to: (x: number, y: number) => [number, number]) => {
    const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(...to(x, y), { steps: 6 });
    await page.mouse.up();
  };
  await pull((await field.locator('[data-measure="radius"]').boundingBox())!, (x, y) => [x + 30, y + 30]);
  await expect(radius).not.toHaveValue("5,5");
  await field.getByRole("button", { name: "Angre" }).click();
  await expect(radius).toHaveValue("5,5");

  // A crossing pressed on the drawing is painted; the arm picked, its refuge, and arrows.
  await field.locator('[data-crossing-spot="Vest"]').click();
  await expect(drawn("Kryss med vikeplikt · 4 armer · 2 gangfelt.")).toBeVisible();
  const knob = (name: string) => field.locator("[data-arm-knob]").and(page.getByRole("button", { name }));
  await knob("Tverrgata, vest").click();
  const arms = field.locator("[data-arm-fields]");
  await expect(arms.getByRole("checkbox", { name: "Gangfelt" })).toBeChecked();
  await arms.getByRole("checkbox", { name: "Trafikkøy" }).click();
  await expect(arms.locator("button[data-strip]")).toHaveCount(5);
  await expect(arms.getByRole("checkbox", { name: "Vikeplikt" })).toBeChecked();
  await arms.getByRole("button", { name: "Pil venstre" }).click();
  await expect(arms.getByRole("button", { name: "Pil venstre" })).toHaveAttribute("aria-pressed", "true");

  // Dragged round the middle, it's turned; from the keyboard too, and the arrows go on to the next arm.
  await drawing.scrollIntoViewIfNeeded();
  const box = (await drawing.boundingBox())!;
  const [dx, dy] = directionOf(300);
  await pull((await knob("Tverrgata, vest").boundingBox())!, () => [box.x + box.width / 2 + dx * 100, box.y + box.height / 2 + dy * 100]);
  await expect(arms).toContainText("Nordvest · 300°");
  await knob("Tverrgata, nordvest").focus();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(arms).toContainText("295°");
  await page.keyboard.press("ArrowRight");
  await expect(knob("Storgata, nord")).toBeFocused();
  await expect(knob("Storgata, nord")).toHaveAttribute("aria-pressed", "true");
  await expect(arms.locator('button[data-strip="cycleway"]')).toHaveCount(1);
  // Let go of, one arm more where there's room for it, gone again by Delete, back by Ctrl+Z, gone.
  await expect(field.locator("[data-add-arm]")).toHaveCount(0);
  await arms.getByRole("button", { name: "Hele krysset" }).click();
  await field.locator("[data-add-arm]").first().click();
  await expect(field.locator("[data-arm-knob]")).toHaveCount(5);
  await field.locator('[data-arm-knob][aria-pressed="true"]').focus();
  await page.keyboard.press("Delete");
  await expect(field.locator("[data-arm-knob]")).toHaveCount(4);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field.locator("[data-arm-knob]")).toHaveCount(5);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field.locator("[data-arm-knob]")).toHaveCount(4);

  // The map comes to the section worked on, its cut dragged along the line there, and back by Ctrl+Z.
  const section = page.locator('[data-field="crossSections"]');
  const along = section.getByRole("slider", { name: "Sted langs gata" });
  const was = await along.inputValue();
  await section.getByRole("button", { name: "Vis i kartet" }).click();
  const cut = page.locator("[data-draw-surface-map] [data-street-cut] .street-hold").first();
  await expect(page.locator("[data-draw-surface-map] .is-line-quiet")).toHaveCount(1);
  await pull((await cut.boundingBox())!, (x, y) => [x + 5, y - 60]);
  await expect(along).not.toHaveValue(was);
  await section.getByRole("button", { name: "Angre" }).click();
  await expect(along).toHaveValue(was);

  await save(page);
  const shown = page.locator('[data-street-part="Kryss"]');
  await expect(shown.locator("[data-junction-caption]")).toHaveText("Kryss med vikeplikt · 4 armer · 2 gangfelt");
  const [saved] = ((await (await request.get(`/api/projects/${project.id}`)).json()) as Project).junctions!;
  expect(saved.osm).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(saved.before?.control).toBe("signals");
  expect(saved.after?.radius).toBe(5.5);
  const west = saved.after!.arms.find(({ bearing }) => bearing === 295)!;
  expect(west).toMatchObject({ name: "Tverrgata", crossing: true, yields: true, turns: ["left"] });
  expect(hasRefuge(west.lanes)).toBe(true);
  expect(saved.after!.arms.find(({ bearing }) => bearing === 0)!.lanes).toEqual(planned);
  await context.close();
});

test("an area rebuilt gets its intersection, by hand where OpenStreetMap doesn't answer", async ({ browser, request }) => {
  const moderator = await newModerator();
  const project = await publish(request, moderator, { geometryType: "area", geometry: [place(-40, -40), place(40, -40), place(40, 40), place(-40, 40)], center: place(0, 0) });
  const { context, page } = await open(browser, project, moderator);
  await page.route(/\/api\/gater\?t=/, (route) => route.fulfill({ status: 503, json: {} }));
  await projectAction(page, "Rediger prosjekt");
  // No line to cut a section across.
  await expect(page.locator('[data-field="junctions"]')).toBeVisible();
  await expect(page.locator('[data-field="crossSections"]')).toHaveCount(0);
  const field = page.locator('[data-field="junctions"]');
  await field.locator("[data-add-junction]").click();
  await expect(field.getByText("OpenStreetMap svarer ikke akkurat nå")).toBeVisible();
  await expect(field.getByRole("button", { name: "Prøv igjen" })).toBeVisible();
  await field.getByRole("button", { name: "Tegn selv" }).click();
  await field.locator("[data-junction-starts]").getByRole("button", { name: "Rundkjøring" }).click();
  await field.getByLabel("Sentraløyas radius i meter").fill("12");
  // The island's edge pulled in on the drawing.
  await expect(field.locator('[data-measure="island"]')).toBeVisible();
  await save(page);
  await expect(page.locator('[data-street-part="Kryss"] [data-junction-caption]')).toHaveText("Rundkjøring · 4 armer · 4 gangfelt");
  const [saved] = ((await (await request.get(`/api/projects/${project.id}`)).json()) as Project).junctions!;
  expect(saved.after).toMatchObject({ form: "roundabout", island: 12 });
  expect(saved.at).toEqual(place(0, 0).map((degrees) => expect.closeTo(degrees, 5)));
  await context.close();
});

test("a member's change to an intersection is reviewed as drawings, what can't be one is refused", async ({ browser, request }) => {
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  const junction: Junction = { id: "k-0a1b2c3d", name: "Tverrgata", at: place(0, 0), before: cross };
  const project = await publish(request, moderator, { junctions: [junction] });
  const suggest = (junctions: unknown) =>
    mutation(request, "/api/suggestions", { action: "submit", suggestion: { kind: "correction", projectId: project.id, changes: { junctions }, note: "" } }, person);
  expect((await suggest([{ ...junction, before: undefined }])).status()).toBe(400);
  expect((await suggest([{ ...junction, after: { ...cross, arms: cross.arms.slice(1, 2) } }])).status()).toBe(400);
  expect((await suggest([{ ...junction, after: { ...cross, arms: [arm(0), arm(0)] } }])).status()).toBe(400);
  const sent = await suggest([{ ...junction, before: { ...cross, radius: 3 }, after: asRoundabout(cross) }]);
  expect(sent.status(), await sent.text()).toBe(201);

  const { context, page } = await open(browser, project, moderator);
  await page.goto("/forslag");
  const row = page.locator('article[data-suggestion="correction"]').filter({ hasText: project.title });
  await row.locator("[data-row-toggle]").click();
  const diff = row.locator("[data-junctions-diff]");
  // Today's: as it was and as it would be, and only what differs of its figures. The planned is new, whole.
  await expect(diff.locator("[data-junction-drawing]")).toHaveCount(2);
  await expect(diff.locator("[data-junction-figures]").first().locator("tbody tr")).toHaveText(["Hjørneradius6 m3 m"]);
  await expect(diff.getByRole("radio", { name: "Etter" })).toBeChecked();
  await expect(diff.locator("[data-junction-caption]").last()).toHaveText("Rundkjøring · 4 armer · 4 gangfelt");
  await context.close();
});
