import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, type Page } from "@playwright/test";
import type { Project } from "../app/lib/data";
import { seedProjects } from "../scripts/seed-data";
import { addressOf, apart, member, mutation, phased, projectAction, signIn, test, uniqueName } from "./support";

type Account = Awaited<ReturnType<typeof member>>;

/** A project of the spec's own, saved. */
async function created(request: APIRequestContext, moderator: Account): Promise<Project> {
  const project: Project = {
    ...apart(seedProjects[0]),
    id: `test-project-${randomUUID()}`,
    title: `Redigeres ${randomUUID().slice(0, 6)}`,
    ...phased({ status: "planned", year: "2030" }),
    developer: "Bane NOR",
    website: undefined,
    updates: [],
  };
  const response = await mutation(request, "/api/community", { action: "project", project, create: true }, moderator);
  expect(response.ok(), await response.text()).toBe(true);
  return read(request, project.id);
}
const read = async (request: APIRequestContext, id: string) =>
  (await (await request.get(`/api/projects/${id}`)).json()) as Project;
const website = (page: Page) => page.locator('[data-field="website"] input');
const dock = (page: Page) => page.getByRole("region", { name: "Redigering", exact: true });

const email = (name: string) => `editing-${name}-moderator@example.test`;

test("an edit saves over what someone else saved meanwhile, theirs kept", async ({ page, context, request }) => {
  const moderator = await member({ username: uniqueName(), email: email("both") });
  const project = await created(request, moderator);
  await signIn(context, moderator);
  await page.goto(await addressOf(project.id));
  await projectAction(page, "Rediger prosjekt");
  await website(page).fill("https://example.org/min");

  // Someone else's save, of another field.
  const theirs = await mutation(
    request,
    "/api/community",
    { action: "project", project: { ...project, developer: "Nye Veier" }, create: false, base: project.updated },
    moderator,
  );
  expect(theirs.ok(), await theirs.text()).toBe(true);

  await dock(page).getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(dock(page)).toHaveCount(0);
  expect(await read(request, project.id)).toMatchObject({
    website: "https://example.org/min",
    developer: "Nye Veier",
  });

  // A whole record saved from before that is refused, not laid over it.
  const stale = await mutation(
    request,
    "/api/community",
    { action: "project", project, create: false, base: project.updated },
    moderator,
  );
  expect(stale.status()).toBe(409);
  expect((await read(request, project.id)).developer).toBe("Nye Veier");
});

test("edits left unsaved are kept for the visit, and gone on with", async ({ page, context, request }) => {
  const moderator = await member({ username: uniqueName(), email: email("kept") });
  const project = await created(request, moderator);
  await signIn(context, moderator);
  await page.goto("/");
  await page.goto(await addressOf(project.id));
  await projectAction(page, "Rediger prosjekt");
  await website(page).fill("https://example.org/halvferdig");

  // Lagret opened in its place.
  await page.getByRole("button", { name: "Lagret", exact: true }).first().click();
  await expect(page.locator("[data-project-post]")).toHaveCount(0);
  await page.getByRole("button", { name: "Fortsett", exact: true }).click();
  await expect(website(page)).toHaveValue("https://example.org/halvferdig");
  // Not saved until it is.
  expect((await read(request, project.id)).website ?? "").toBe("");
  await dock(page).getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(dock(page)).toHaveCount(0);
  expect((await read(request, project.id)).website).toBe("https://example.org/halvferdig");
});

test("a page from the sidebar's foot is a step in the history", async ({ page, context }) => {
  await signIn(context, await member({ username: uniqueName() }));
  await page.goto("/sted/oslo");
  const place = page.locator('[data-sidebar-panel="entry"]');
  const saved = page.locator('[data-sidebar-panel="saved"]');
  await expect(place).toBeVisible();
  await page.getByRole("button", { name: "Lagret", exact: true }).first().click();
  await expect(saved).toBeVisible();
  // The page's own back, hydrated already.
  await page.evaluate(() => history.back());
  await expect(saved).toHaveCount(0);
  await expect(place).toBeVisible();
  await page.evaluate(() => history.forward());
  await expect(saved).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(saved).toHaveCount(0);
});
