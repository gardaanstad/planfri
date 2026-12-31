import { randomUUID } from "node:crypto";
import { type APIRequestContext, type Page } from "@playwright/test";
import type { Project } from "../app/lib/data";
import { oneWay } from "../app/lib/street-levels";
import { seedProjects } from "../scripts/seed-data";
import { apart, createProject, expect, member, mutation, newModerator, origin, phased, projectAction, seedPath, signIn, test, uniqueName } from "./support";
import { deck, e99, green, roads } from "./street-fixtures";

const { place } = e99;

type Account = Awaited<ReturnType<typeof member>>;

async function publish(request: APIRequestContext, moderator: Account, overrides: Partial<Project>) {
  const project: Project = apart(seedProjects[0], {
    id: `test-project-${randomUUID()}`,
    title: uniqueName("E99 Motorveien"),
    categories: ["Samferdsel", "Vei"],
    ...phased({ status: "planned", year: "2030" }),
    geometryType: "line",
    geometry: [place(0, -380), place(0, 880)],
    center: place(0, 200),
    ...overrides,
  });
  await createProject(request, project, moderator);
  return project;
}

const answer = (page: Page) => page.route(/\/api\/gater\?t=/, (route) => route.fulfill({ json: { ways: roads, trees: [], read: "" } }));

test("a road in several levels is drawn as one cut and chosen along its profile", async ({ browser, request }) => {
  const moderator = await newModerator();
  const project = await publish(request, moderator, {
    crossSections: [
      { id: "x-0a1b2c3d", name: "Over tunnelen", at: place(0, 600), bearing: 0, before: oneWay("forward", 2), after: [green], afterDecks: [deck({ name: "Prøvetunnelen" })] },
      { id: "x-1a1b2c3d", name: "I dagen", at: place(0, -200), bearing: 0, after: [...oneWay("backward", 2), ...oneWay("forward", 2)] },
    ],
  });
  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await answer(page);
  await page.goto(seedPath(project));
  const shown = page.locator('[data-street-part="Gatesnitt"]');
  // Letters in their order along the road, not in the project's.
  const letters = shown.locator("[data-long-profile]").getByRole("radio");
  await expect(letters).toHaveText(["B", "A"]);
  await expect(shown.locator("[data-section-caption]")).toHaveText("3 + 3 kjørefelt i tunnel · 20 m på bakken");
  await expect(shown.getByRole("img", { name: /Prøvetunnelen · 3 \+ 3 kjørefelt · 22 m ned/ })).toBeVisible();
  // A lane in the tunnel is named, with where it is.
  await shown.locator('[data-strip="car"]').first().hover();
  await expect(shown.locator("[data-section-caption]")).toHaveText("Kjørefelt · 3,5 m · mot sør · Prøvetunnelen");
  await letters.first().click();
  await expect(shown.locator("[data-part-name]")).toHaveText("Snitt B · I dagen · 580 m");
  await page.keyboard.press("ArrowRight");
  await expect(shown.locator("[data-part-name]")).toHaveText("Snitt A · Over tunnelen · 680 m");
  await context.close();
});

test("a moderator puts a road under a lid, moves where it goes under, and drags a cut on the map", async ({ browser, request }) => {
  const moderator = await newModerator();
  const project = await publish(request, moderator, {
    crossSections: [{ id: "x-1a1b2c3d", at: place(0, -200), bearing: 0, before: [...oneWay("backward", 2), ...oneWay("forward", 2)] }, { id: "x-2a1b2c3d", at: place(0, 700), bearing: 0, after: [green] }],
  });
  const context = await browser.newContext({ baseURL: origin });
  await signIn(context, moderator);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await answer(page);
  await page.goto(seedPath(project));
  await projectAction(page, "Rediger prosjekt");
  const field = page.locator('[data-field="crossSections"]');
  await field.getByRole("radio", { name: /Planlagt/ }).click();
  // A road's own ways to start come first, this one's under a lid among them.
  await field.getByRole("button", { name: "Under lokk", exact: true }).click();
  const spots = field.locator("[data-level-spot]");
  await expect(spots).toHaveCount(3);
  await field.locator('[data-level-spot="box"]').first().click();
  const fields = field.locator("[data-deck-fields]");
  await fields.getByLabel("Nivåets navn").fill("Prøvelokket");
  await fields.getByRole("button", { name: "Dypere" }).click();
  await expect(fields.getByLabel("Dybde i meter")).toHaveValue("9");
  // Pulled down by its knob it lies deeper; undone, as it was.
  const knob = (await field.locator("[data-level-knob]").boundingBox())!;
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  await expect(fields.getByLabel("Dybde i meter")).not.toHaveValue("9");
  await field.getByRole("button", { name: "Angre" }).click();
  await expect(fields.getByLabel("Dybde i meter")).toHaveValue("9");
  // A tunnel under it all, with one tube more.
  await field.locator("[data-add-level]").click();
  await field.locator("[data-level-choices]").getByRole("button", { name: "Fjelltunnel" }).click();
  await field.locator("[data-add-tube]").click();
  await expect(spots).toHaveCount(6);
  // Where the next section takes over, along the profile.
  const edge = field.locator('[data-profile-edge="B"]');
  const before = await edge.getAttribute("aria-valuetext");
  await edge.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
  await expect(edge).not.toHaveAttribute("aria-valuetext", before!);

  // The map comes to the section worked on, its cut dragged along the line there, and back by undoing.
  const along = field.getByRole("slider", { name: "Sted langs gata" });
  const was = await along.inputValue();
  await field.getByRole("button", { name: "Vis i kartet" }).click();
  await expect(page.locator("[data-draw-surface-map] .is-line-quiet")).toHaveCount(1);
  const cut = (await page.locator("[data-draw-surface-map] [data-street-cut] .street-hold").first().boundingBox())!;
  const [x, y] = [cut.x + cut.width / 2, cut.y + cut.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 5, y - 60, { steps: 6 });
  await page.mouse.up();
  await expect(along).not.toHaveValue(was);
  await field.getByRole("button", { name: "Angre" }).click();
  await expect(along).toHaveValue(was);

  await page.locator("[data-edit-dock]").getByRole("button", { name: "Lagre" }).click();
  await expect(page.getByText("Endringen er lagret")).toBeVisible();

  const saved = (await (await request.get(`/api/projects/${project.id}`)).json()) as Project;
  const [first, second] = saved.crossSections!;
  expect(first.afterDecks!.map(({ form, level, tubes }) => [form, level, tubes.length])).toEqual([["box", 9, 2], ["bore", 21, 3]]);
  expect(first.afterDecks![0].name).toBe("Prøvelokket");
  expect(second.from).toBeDefined();
  await context.close();
});

test("levels that can't be are refused, and what a page opened before a deploy still sends is dropped", async ({ request }) => {
  const moderator = await newModerator();
  const send = (patch: object) =>
    mutation(request, "/api/community", { action: "project", create: true, project: apart(seedProjects[0], { id: `test-project-${randomUUID()}`, title: uniqueName("E99"), ...phased({ status: "planned", year: "2030" }), ...patch } as Partial<Project>) }, moderator);
  const section = (patch: object) => ({ crossSections: [{ id: "x-1", ...patch }] });
  expect((await send(section({ afterDecks: [deck()] }))).status()).toBe(200);
  expect((await send(section({ afterDecks: [deck({ tubes: [] })] }))).status()).toBe(400);
  expect((await send(section({ afterDecks: [deck(), deck()] }))).status()).toBe(400);
  expect((await send(section({ afterDecks: [deck({ level: 200 })] }))).status()).toBe(400);
  // Intersections, as projects had them before map drawings: not refused, not kept.
  const junctions = [{ id: "k-1", at: place(0, 0), after: { form: "cross" } }];
  const id = `test-project-${randomUUID()}`;
  expect((await send({ id, junctions, ...section({ after: [green] }) })).status()).toBe(200);
  expect(await (await request.get(`/api/projects/${id}`)).json()).not.toHaveProperty("junctions");
  const person = await member({ username: uniqueName() });
  const suggest = (changes: object) => mutation(request, "/api/suggestions", { action: "submit", suggestion: { kind: "correction", projectId: id, changes, note: "" } }, person);
  expect((await suggest({ junctions, title: uniqueName("E99 ny") })).status()).toBe(201);
});
