import type { APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { type Project, slugify } from "../app/lib/data";
import { seedProjects } from "../scripts/seed-data";
import type { SuggestionLists } from "../app/lib/suggestions";
import { eq } from "drizzle-orm";
import { project as projectTable, suggestion as suggestionTable, user as userTable } from "../app/lib/db/schema";
import { agentName, agentUserId } from "../app/lib/suggestions";
import {
  accountMenuItem,
  addressOf,
  apart,
  cookieHeaders,
  createProject,
  db,
  expect,
  member,
  mutation,
  newModerator,
  offset,
  origin,
  phased,
  png,
  projectAction,
  shot,
  signIn,
  test,
  uniqueName,
} from "./support";
import { moveTo } from "../app/lib/timeline";

type Account = Awaited<ReturnType<typeof member>>;

/** A fresh project, so suggestions never change what other tests read. */
async function freshProject(
  request: APIRequestContext,
  moderator: Account,
  title = `Forslagsprosjekt ${randomUUID().slice(0, 6)}`,
) {
  const project: Project = {
    ...apart(seedProjects[0]),
    id: `test-project-${randomUUID()}`,
    title,
    ...phased({ status: "planned", year: "2030" }),
    developer: "Statens vegvesen",
    updates: [],
    website: "https://example.org/project",
  };
  await createProject(request, project, moderator);
  return project;
}

/** A project's full record: the community read carries only its list form. */
async function readProject(request: APIRequestContext, id: string) {
  const response = await request.get(`/api/projects/${encodeURIComponent(id)}`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as Project;
}

async function lists(request: APIRequestContext, account: Account) {
  const response = await request.get("/api/suggestions", {
    headers: cookieHeaders(account),
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as SuggestionLists;
}

test("suggestions are authorized, validated and applied on the server", async ({
  request,
}) => {
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  const project = await freshProject(request, moderator);
  const submit = (suggestion: unknown, account?: Account) =>
    mutation(
      request,
      "/api/suggestions",
      { action: "submit", suggestion },
      account,
    );

  // Signed-out visitors and moderators don't queue suggestions.
  // Building begun: "Nå" on Byggestart, dated this autumn.
  const building = moveTo(project.timeline, "construction").map((step) =>
    step.phase === "construction" ? { ...step, date: "2026-10" } : step,
  );
  const correction = {
    kind: "correction",
    projectId: project.id,
    changes: { timeline: building, developer: "Bane NOR", website: "" },
    note: "Byggestart i høst.",
  };
  expect((await submit(correction)).status()).toBe(401);
  expect((await submit(correction, moderator)).status()).toBe(400);
  // The timeline as it is changes nothing.
  expect(
    (await submit({ ...correction, changes: { timeline: project.timeline } }, person))
      .status(),
  ).toBe(400);
  expect(
    (
      await submit(
        { kind: "update", projectId: project.id, text: "Tips", sourceUrl: "http://example.org" },
        person,
      )
    ).status(),
  ).toBe(400);
  expect((await submit(correction, person)).status()).toBe(201);

  // A member's photo stays private until the tip that uses it is approved.
  const uploaded = await request.post("/api/uploads", {
    headers: { Origin: origin, ...cookieHeaders(person) },
    multipart: { file: { name: "a.png", mimeType: "image/png", buffer: png() } },
  });
  const image = (await uploaded.json()).src as string;
  const stranger = await member({ username: uniqueName() });
  expect(
    (
      await submit(
        {
          kind: "update",
          projectId: project.id,
          text: "Kontrakten er signert.",
          sourceUrl: "https://example.org/kontrakt",
          image,
        },
        stranger,
      )
    ).status(),
  ).toBe(400);
  expect(
    (
      await submit(
        {
          kind: "update",
          projectId: project.id,
          text: "Kontrakten er signert. Arbeidet starter i mars.",
          sourceUrl: "https://example.org/kontrakt",
          image,
        },
        person,
      )
    ).status(),
  ).toBe(201);

  const mine = (await lists(request, person)).mine;
  expect(mine.map((item) => [item.kind, item.status])).toEqual([
    ["update", "pending"],
    ["correction", "pending"],
  ]);
  expect((await lists(request, person)).queue).toBeUndefined();
  const queue = (await lists(request, moderator)).queue!.filter(
    (item) => item.projectId === project.id,
  );
  expect(queue).toHaveLength(2);
  const [pendingTip, pendingCorrection] = queue;
  const community = await (
    await request.get("/api/community", { headers: cookieHeaders(moderator) })
  ).json();
  expect(community.suggestions).toBeGreaterThanOrEqual(2);

  // Only moderators review, and each suggestion only once.
  const approve = (body: Record<string, unknown>, account: Account) =>
    mutation(request, "/api/suggestions", { action: "approve", ...body }, account);
  expect((await approve({ id: pendingCorrection.id }, person)).status()).toBe(403);
  expect(
    (
      await approve({ id: pendingCorrection.id, keys: ["timeline", "website"] }, moderator)
    ).status(),
  ).toBe(200);
  expect((await approve({ id: pendingCorrection.id }, moderator)).status()).toBe(409);
  let current = await readProject(request, project.id);
  expect(current.status).toBe("construction");
  expect(current.timeline.find((step) => step.now)).toMatchObject({
    phase: "construction",
    date: "2026-10",
  });
  expect(current.website).toBeUndefined();
  // Unselected changes are left out.
  expect(current.developer).toBe("Statens vegvesen");

  expect((await request.get(image)).status()).toBe(404);
  expect(
    (await approve({ id: pendingTip.id, title: "Kontrakt signert" }, moderator)).status(),
  ).toBe(200);
  current = await readProject(request, project.id);
  expect(current.updates[0]).toMatchObject({
    title: "Kontrakt signert",
    body: "Kontrakten er signert. Arbeidet starter i mars.",
    sourceUrl: "https://example.org/kontrakt",
    images: [{ src: image, credit: `@${person.username}` }],
  });
  expect((await request.get(image)).status()).toBe(200);
  expect(current.updates[0].via).toBe(person.username);
  expect(current.contributors).toEqual([person.username]);
  // A moderator saving the project as read doesn't store the credits.
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: current, create: false },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  const [stored] = await db
    .select({ data: projectTable.data })
    .from(projectTable)
    .where(eq(projectTable.id, project.id));
  expect(stored.data.contributors).toBeUndefined();
  expect(stored.data.updates[0].via).toBeUndefined();

  // Rejections keep their reason for the member.
  await submit({ ...correction, changes: { developer: "Nye Veier" } }, person);
  const rejected = (await lists(request, person)).mine[0];
  expect(
    (
      await mutation(
        request,
        "/api/suggestions",
        { action: "reject", id: rejected.id, reason: "Mangler kilde." },
        moderator,
      )
    ).status(),
  ).toBe(200);
  expect((await lists(request, person)).mine[0]).toMatchObject({
    status: "rejected",
    reason: "Mangler kilde.",
  });
  expect((await readProject(request, project.id)).developer).toBe(
    "Statens vegvesen",
  );
});

test("a page loaded before timelines were steps still saves, suggests and approves", async ({
  request,
}) => {
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  const project = await freshProject(request, moderator);
  const save = async (sent: Record<string, unknown>) =>
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: sent, create: false },
        moderator,
      )
    ).ok();
  // Saved in the old form, with no timeline: read as one.
  const old = { ...project } as Record<string, unknown>;
  delete old.timeline;
  expect(
    await save({
      ...old,
      status: "construction",
      year: "2031",
      phaseDates: { planned: "2019", construction: "2024-05" },
      skippedPhases: ["proposed"],
      phaseSources: { construction: "https://example.org/byggestart" },
    }),
  ).toBe(true);
  let current = await readProject(request, project.id);
  expect(current).toMatchObject({ status: "construction", year: "2031" });
  expect(current.timeline).toEqual([
    { id: "planned", phase: "planned", date: "2019" },
    {
      id: "construction",
      phase: "construction",
      date: "2024-05",
      source: "https://example.org/byggestart",
      now: true,
    },
    { id: "completed", phase: "completed", date: "2031" },
  ]);
  expect(current).not.toHaveProperty("phaseDates");
  // A page loaded mid-deploy sends the timeline it read beside its own
  // edits in the old form: the edits win.
  expect(
    await save({
      ...current,
      status: "completed",
      year: "2025",
      phaseDates: { planned: "2019", construction: "2022" },
      skippedPhases: ["proposed"],
    }),
  ).toBe(true);
  current = await readProject(request, project.id);
  expect(current).toMatchObject({ status: "completed", year: "2025" });

  // A correction in the old form reads as one to the timeline.
  const submitted = await mutation(
    request,
    "/api/suggestions",
    {
      action: "submit",
      suggestion: {
        kind: "correction",
        projectId: project.id,
        changes: { status: "construction", year: "2028" },
        note: "",
      },
    },
    person,
  );
  expect(submitted.status()).toBe(201);
  const pending = (await lists(request, moderator)).queue!.find(
    (item) => item.projectId === project.id,
  )!;
  expect(pending.kind).toBe("correction");
  const changes = (pending.data as { changes: Record<string, unknown> }).changes;
  expect(Object.keys(changes)).toEqual(["timeline"]);
  // Approved by its old keys, as a page loaded before would name them.
  expect(
    (
      await mutation(
        request,
        "/api/suggestions",
        { action: "approve", id: pending.id, keys: ["status", "year"] },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  current = await readProject(request, project.id);
  expect(current).toMatchObject({ status: "construction", year: "2028" });
  // Its steps kept their ids: Planstart's date as it was.
  expect(current.timeline.find((step) => step.id === "planned")?.date).toBe("2019");

  // One the old code stored while the deploy went out: read over the
  // project's timeline, and approved as one.
  const id = randomUUID();
  await db
    .insert(suggestionTable)
    .values({
      id,
      kind: "correction",
      projectId: project.id,
      userId: person.id,
      // The old form's keys, which the app no longer has.
      data: {
        changes: { status: "completed", year: "2027", phaseSources: {} },
        base: { status: "construction", year: "2028", phaseSources: {} },
      } as unknown as typeof suggestionTable.$inferInsert.data,
      createdAt: new Date(),
    });
  const stored = (await lists(request, moderator)).queue!.find((item) => item.id === id)!;
  expect(Object.keys((stored.data as { changes: object }).changes)).toEqual(["timeline"]);
  expect(
    (await mutation(request, "/api/suggestions", { action: "approve", id }, moderator)).ok(),
  ).toBe(true);
  current = await readProject(request, project.id);
  expect(current).toMatchObject({ status: "completed", year: "2027" });
});

test("members suggest photos; approval credits and publishes them", async ({
  request,
}) => {
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  const project = await freshProject(request, moderator);
  const upload = async (account: Account) =>
    (
      await (
        await request.post("/api/uploads", {
          headers: { Origin: origin, ...cookieHeaders(account) },
          multipart: { file: { name: "a.png", mimeType: "image/png", buffer: png() } },
        })
      ).json()
    ).src as string;
  const submit = (changes: unknown, account: Account) =>
    mutation(
      request,
      "/api/suggestions",
      {
        action: "submit",
        suggestion: { kind: "correction", projectId: project.id, changes, note: "" },
      },
      account,
    );
  const photo = await upload(person);
  const another = await upload(person);
  // Someone else's private photo can't be suggested.
  const stranger = await member({ username: uniqueName() });
  expect((await submit({ image: photo }, stranger)).status()).toBe(400);
  // Photos the project has keep their credits; the member credits only the
  // ones they add, and is credited for those they don't name a source for.
  expect(
    (
      await submit(
        {
          image: photo,
          images: [
            { src: project.image, credit: "@noen_andre" },
            { src: another, credit: "Bane NOR", date: "2023" },
          ],
        },
        person,
      )
    ).status(),
  ).toBe(201);
  expect((await request.get(photo)).status()).toBe(404);
  const pending = (await lists(request, moderator)).queue!.find(
    (item) => item.projectId === project.id,
  )!;
  expect(
    (
      await mutation(
        request,
        "/api/suggestions",
        { action: "approve", id: pending.id },
        moderator,
      )
    ).status(),
  ).toBe(200);
  const saved = await readProject(request, project.id);
  expect(saved.image).toBe(photo);
  expect(saved.imageCredit).toBe(`@${person.username}`);
  expect(saved.imageSource).toBeUndefined();
  expect(saved.images).toEqual([
    {
      src: project.image,
      alt: project.title,
      credit: project.imageCredit,
      ...(project.imageSource && { source: project.imageSource }),
    },
    { src: another, alt: project.title, credit: "Bane NOR", date: "2023" },
  ]);
  expect((await request.get(photo)).status()).toBe(200);
});

test("members are limited to ten suggestions an hour", async ({ request }) => {
  const person = await member({ username: uniqueName() });
  const tip = {
    kind: "update",
    projectId: seedProjects[1].id,
    text: "Et tips.",
    sourceUrl: "https://example.org/tips",
  };
  for (let i = 0; i < 10; i++)
    expect(
      (
        await mutation(
          request,
          "/api/suggestions",
          { action: "submit", suggestion: tip },
          person,
        )
      ).status(),
    ).toBe(201);
  expect(
    (
      await mutation(
        request,
        "/api/suggestions",
        { action: "submit", suggestion: tip },
        person,
      )
    ).status(),
  ).toBe(429);
});

test("members suggest corrections and tips; moderators review a diff, approve, and credit them", async ({
  browser,
  request,
}) => {
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  const project = await freshProject(request, moderator);

  const memberContext = await browser.newContext({ baseURL: origin });
  await signIn(memberContext, person);
  const page = await memberContext.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${await addressOf(project.id)}`);
  // Members don't get the moderators' direct tools.
  await expect(
    page.getByRole("button", { name: "Rediger prosjekt", exact: true }),
  ).toHaveCount(0);
  await projectAction(page, "Foreslå endring");
  await page
    .getByRole("radiogroup", { name: "Status", exact: true })
    .getByRole("radio", { name: "Under bygging" })
    .check();
  await page
    .getByRole("textbox", { name: "Utvikler", exact: true })
    .fill("Nye Veier");
  await page
    .getByRole("textbox", { name: "Beskrivelse", exact: true })
    .fill(`${project.description}\n\nByggestart er satt til mars.`);
  const bar = page.getByRole("region", { name: "Redigering", exact: true });
  await expect(bar).toContainText("3 endringer");
  await bar.getByRole("button", { name: "Send", exact: true }).click();
  await expect(bar).toContainText("Foreslå 3 endringer");
  await bar.getByRole("textbox", { name: "Merknad" }).fill("Se kunngjøringen.");
  await bar.getByRole("button", { name: "Send forslag", exact: true }).click();
  await expect(page.getByText("Forslaget er sendt")).toBeVisible();
  await expect(bar).toHaveCount(0);
  // The project itself is unchanged until a moderator approves.
  await expect(page.locator("[data-project-meta]")).toContainText(
    "Statens vegvesen",
  );

  await page.getByRole("button", { name: /^Oppdateringer/ }).click();
  await page.getByRole("button", { name: "Send tips", exact: true }).click();
  await page.getByRole("textbox", { name: "Tips", exact: true }).fill(
    "Reguleringsplanen er vedtatt.",
  );
  const send = page.getByRole("button", { name: "Send tips", exact: true });
  await expect(send).toBeDisabled();
  await page
    .getByRole("textbox", { name: "Kildelenke", exact: true })
    .fill("https://example.org/vedtak");
  await send.click();
  await expect(page.getByText("Tipset er sendt")).toBeVisible();

  // Members have no page of their own suggestions: its address is the
  // explorer's.
  await page.goto("/forslag");
  await expect(page).toHaveURL(/:\d+\/(\?|$)/);
  await expect(page.getByRole("region", { name: "Prosjektliste", exact: true })).toBeVisible();
  await expect(page.locator('[data-sidebar-panel="suggestions"]')).toHaveCount(0);

  const moderatorContext = await browser.newContext({ baseURL: origin });
  await signIn(moderatorContext, moderator);
  const review = await moderatorContext.newPage();
  await review.setViewportSize({ width: 1280, height: 900 });
  await review.goto("/");
  // The queue is in the moderator's menu on the account's pill, the
  // shield carrying its count in its name and a dot.
  const nav = review.locator("[data-explorer-pill] [data-moderator-menu]");
  await expect(nav).toHaveAccessibleName(/^Moderator \(\d+\)$/);
  await expect(nav.locator("[data-queue-dot]")).toBeVisible();
  await nav.click();
  await review.getByRole("menuitem", { name: /^Ettersyn og forslag/ }).click();
  // The queue page may still be compiling on its first visit in dev.
  await expect(review).toHaveURL(/\/forslag/, { timeout: 20_000 });
  // One list: what waits first, open.
  await expect(review.getByRole("button", { name: /^Til behandling/ })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const correction = review
    .locator('article[data-suggestion="correction"]')
    .filter({ hasText: project.title });
  // Rows start collapsed: the project, then the change count and date, and
  // no actions until opened.
  await expect(correction.locator("[data-summary]")).toHaveText("3 endringer");
  await expect(correction.locator('[data-field="developer"]')).toHaveCount(0);
  await expect(
    correction.getByRole("button", { name: "Godkjenn", exact: true }),
  ).toHaveCount(0);
  await correction.locator("[data-row-toggle]").click();
  await expect(correction).toContainText(`@${person.username}`);
  await expect(correction.getByRole("figure")).toContainText("Se kunngjøringen.");
  // The whole text shows; only the added sentence is marked, with a +.
  const description = correction.locator("[data-text-diff]");
  await expect(description.locator("ins")).toHaveText(
    "Byggestart er satt til mars.",
  );
  await expect(description.locator("del")).toHaveCount(0);
  await expect(description.locator('[data-marker="+"]')).toHaveCount(1);
  await expect(description.locator('[data-marker="−"]')).toHaveCount(0);
  await expect(description.locator("p")).toHaveCount(3);
  const developer = correction.locator('[data-field="developer"]');
  await expect(developer.locator("del")).toHaveText("Statens vegvesen");
  await expect(developer.locator("ins")).toHaveText("Nye Veier");

  // Opening another row closes this one.
  const tip = review
    .locator('article[data-suggestion="update"]')
    .filter({ hasText: project.title });
  await tip.locator("[data-row-toggle]").click();
  await expect(tip).toHaveAttribute("data-expanded", "true");
  await expect(correction).not.toHaveAttribute("data-expanded", "true");
  await correction.locator("[data-row-toggle]").click();
  await expect(tip).not.toHaveAttribute("data-expanded", "true");

  // Leave fields out from their menu; with none left, nothing to approve.
  const approve = correction.getByRole("button", { name: "Godkjenn", exact: true });
  const exclude = async (label: string) => {
    await correction.getByRole("button", { name: `Valg for ${label}` }).click();
    await review
      .getByRole("menuitem", { name: "Ikke ta med denne endringen" })
      .click();
  };
  for (const label of ["utvikler", "tidslinje", "beskrivelse"]) await exclude(label);
  await expect(developer).toHaveAttribute("data-excluded", "true");
  await expect(approve).toBeDisabled();
  for (const field of ["timeline", "description"])
    await correction
      .locator(`[data-field="${field}"]`)
      .getByRole("button", { name: "Ta med igjen" })
      .click();
  await expect(approve).toBeEnabled();
  // The row leaves at once and the next one opens, while the review is sent.
  const approved = review.waitForResponse(
    (response) =>
      response.url().endsWith("/api/suggestions") &&
      response.request().method() === "POST",
  );
  await approve.click();
  await expect(correction).toHaveCount(0);
  await expect(review.locator("article[data-suggestion][data-expanded]")).toHaveCount(1);
  expect((await approved).ok()).toBe(true);
  let current = await readProject(request, project.id);
  expect(current.status).toBe("construction");
  expect(current.developer).toBe("Statens vegvesen");
  expect(current.description).toContain("Byggestart er satt til mars.");

  await expect(tip.locator("[data-summary]")).toHaveText(
    "Reguleringsplanen er vedtatt.",
  );
  if (!(await tip.getAttribute("data-expanded")))
    await tip.locator("[data-row-toggle]").click();
  await expect(
    tip.getByRole("textbox", { name: "Overskrift", exact: true }),
  ).toHaveValue("Reguleringsplanen er vedtatt.");
  await tip
    .getByRole("textbox", { name: "Overskrift", exact: true })
    .fill("Plan vedtatt");
  const published = review.waitForResponse(
    (response) =>
      response.url().endsWith("/api/suggestions") &&
      response.request().method() === "POST",
  );
  await tip.getByRole("button", { name: "Godkjenn", exact: true }).click();
  await expect(tip).toHaveCount(0);
  await published;
  current = await readProject(request, project.id);
  expect(current.updates[0]).toMatchObject({
    title: "Plan vedtatt",
    body: "Reguleringsplanen er vedtatt.",
    sourceUrl: "https://example.org/vedtak",
  });

  // What's been handled is folded at the list's end.
  const handled = review.getByRole("button", { name: /^Behandlet/ });
  await expect(handled).toHaveAttribute("aria-expanded", "false");
  await handled.click();
  await expect(
    review.locator("article[data-suggestion]").filter({ hasText: project.title }).first(),
  ).toContainText("Godkjent");
  await moderatorContext.close();

  // Credits are read from approved suggestions, never stored on the project.
  expect(current.contributors).toEqual([person.username]);
  expect(current.updates[0].via).toBe(person.username);
  const visitor = await browser.newPage();
  await visitor.setViewportSize({ width: 1280, height: 900 });
  await visitor.goto(`${await addressOf(project.id)}?visning=full`);
  await expect(visitor.locator("header").first()).not.toContainText(
    `@${person.username}`,
  );
  await visitor.getByRole("button", { name: /^Oppdateringer/ }).click();
  const update = visitor.locator(`#update-${current.updates[0].id}`);
  await expect(update).toContainText(`via @${person.username}`);
  await update.getByRole("link", { name: `@${person.username}` }).click();
  await expect(visitor).toHaveURL(
    new RegExp(`/profil/${person.username}(\\?|$)`),
  );
  await visitor.close();

  // The member's pill carries no mark of their suggestions being reviewed.
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Innstillinger", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /behandlet/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Konto", exact: true })).toBeVisible();
  await memberContext.close();
});

test("members suggest new projects; moderators edit and publish them", async ({
  browser,
  request,
}) => {
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  const title = `Foreslått bru ${randomUUID().slice(0, 6)}`;
  const memberContext = await browser.newContext({ baseURL: origin });
  await signIn(memberContext, person);
  const page = await memberContext.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Legg til prosjekt" }),
  ).toHaveCount(0);
  await page
    .getByRole("region", { name: "Prosjektliste" })
    .getByRole("button", { name: "Foreslå prosjekt" })
    .click();
  const dialog = page.locator("[data-project-editor]");
  await dialog.getByLabel("Prosjektnavn").fill(title);
  await dialog.getByLabel("Beskrivelse").fill("En ny bru over fjorden.");
  await dialog.getByRole("button", { name: "Kategori", exact: true }).click();
  const categoryMenu = page.getByRole("listbox", { name: "Kategori", exact: true });
  await categoryMenu.getByRole("option", { name: "Samferdsel", exact: true }).click();
  await categoryMenu.getByRole("option", { name: "Vei", exact: true }).click();
  await page.keyboard.press("Escape");
  // Typing narrows the places below; one none match is added as new.
  const place = dialog.getByRole("combobox", { name: "Sted", exact: true });
  // Opened over all of Norway, there's no place to start in.
  await expect(place).toHaveValue("");
  await place.click();
  const places = page.getByRole("listbox", { name: "Forslag til sted", exact: true });
  await expect(places.getByRole("option").nth(3)).toHaveText("Stavanger");
  await place.fill("nar");
  await expect(places.getByRole("option").first()).toHaveText("Narvik");
  await place.press("Enter");
  await expect(place).toHaveValue("Narvik");
  await expect(places).toBeHidden();
  // A place no project is in: once published, this one's is known.
  const town = `Ly${randomUUID().replace(/[^a-f]/g, "").slice(0, 6)}by`;
  await place.fill(town.slice(0, -2));
  await expect(places.getByRole("option")).toHaveCount(1);
  await place.pressSequentially("by");
  await places.getByRole("option", { name: `Legg til ${town}` }).click();
  await expect(place).toHaveValue(town);
  await expect(places).toBeHidden();
  await dialog
    .getByLabel("Legg til bilde")
    .setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: png() });
  await expect
    .poll(() =>
      dialog
        .getByRole("img", { name: "Bilde 1" })
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBeGreaterThan(0);
  // On desktop, drawn on the explorer's map beside the form.
  const surface = page.locator("[data-draw-surface-map] [data-map-view]");
  for (const [x, y] of [[-60, 0], [0, -60], [60, 0]])
    await surface.click({ position: await offset(surface, x, y) });
  await expect(page.locator("[data-draw-tools]")).toContainText("3 punkter");
  await dialog.getByRole("button", { name: "Send forslag" }).click();
  await expect(page.getByText("Forslaget er sendt")).toBeVisible();
  // Nothing is published yet.
  const before = await (await request.get("/api/community")).json();
  expect(
    (before.projects as Project[]).some((project) => project.title === title),
  ).toBe(false);
  await memberContext.close();

  const moderatorContext = await browser.newContext({ baseURL: origin });
  await signIn(moderatorContext, moderator);
  const review = await moderatorContext.newPage();
  await review.goto("/forslag");
  const card = review
    .locator('article[data-suggestion="project"]')
    .filter({ hasText: title });
  // Collapsed: the category and date only; details behind the toggle.
  await expect(card.locator("[data-summary]")).toHaveText("Vei");
  await expect(card).not.toContainText("En ny bru over fjorden.");
  await card.locator("[data-row-toggle]").click();
  await expect(card).toContainText("En ny bru over fjorden.");
  await expect(
    card.getByRole("img", { name: "Bilde 1" }),
  ).toBeVisible();
  await card.getByRole("button", { name: "Rediger", exact: true }).click();
  await card
    .getByRole("textbox", { name: "Prosjektnavn" })
    .fill(`${title} (ny)`);
  const approved = review.waitForResponse(
    (response) =>
      response.url().endsWith("/api/suggestions") &&
      response.request().method() === "POST",
  );
  await card.getByRole("button", { name: "Godkjenn", exact: true }).click();
  await expect(card).toHaveCount(0);
  expect((await approved).ok()).toBe(true);

  const after = await (await request.get("/api/community")).json();
  const published = await readProject(
    request,
    (after.projects as Project[]).find(
      (project) => project.title === `${title} (ny)`,
    )!.id,
  );
  expect(published).toMatchObject({
    city: town,
    description: "En ny bru over fjorden.",
    imageCredit: `@${person.username}`,
    updates: [],
  });
  expect(published.created).toBeTruthy();
  expect(published.contributors).toEqual([person.username]);
  expect((await request.get(published.image)).status()).toBe(200);
  await moderatorContext.close();

  // A description that fits has nothing more to show.
  const visitor = await browser.newPage();
  await visitor.goto(`${origin}${await addressOf(published.id)}`);
  await expect(visitor.locator("[data-project-post]")).toContainText(
    "En ny bru over fjorden.",
  );
  await expect(
    visitor.getByRole("button", { name: "Les mer", exact: true }),
  ).toHaveCount(0);
  await visitor.close();
  // Drawn over all of Norway, it would lie under what others press.
  await mutation(request, "/api/community", { action: "delete-project", projectId: published.id }, moderator);
});

test("moderators approve an agent's change in place, leaving fields out", async ({
  browser,
  request,
}) => {
  const moderator = await newModerator();
  const project = await freshProject(
    request,
    moderator,
    `Agentprosjekt ${randomUUID().slice(0, 6)}`,
  );
  const now = new Date();
  await db
    .insert(userTable)
    .values({
      id: agentUserId,
      name: agentName,
      email: "agent@planfri.invalid",
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
  await db.insert(suggestionTable).values({
    id: randomUUID(),
    kind: "agent",
    userId: agentUserId,
    projectId: project.id,
    note: "Fra Nye Veiers nettside.",
    data: {
      raw: JSON.stringify({
        planfri: 1,
        developer: "Nye Veier",
        budget: "1,2 mrd.",
        website: "https://example.org/agent",
      }),
    },
    createdAt: now,
  });

  const context = await browser.newContext({ baseURL: origin });
  await signIn(context, moderator);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/forslag");
  const row = page
    .locator('article[data-suggestion="agent"]')
    .filter({ hasText: project.title });
  await row.locator("[data-row-toggle]").click();
  await expect(row.getByRole("figure")).toContainText("Fra Nye Veiers nettside.");
  // What it changes of the project as it is, as a correction's diff.
  const developer = row.locator('[data-field="developer"]');
  await expect(developer.locator("del")).toHaveText("Statens vegvesen");
  await expect(developer.locator("ins")).toHaveText("Nye Veier");
  await row.getByRole("button", { name: "Valg for nettside" }).click();
  await page.getByRole("menuitem", { name: "Ikke ta med denne endringen" }).click();
  const approved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/suggestions") &&
      response.request().method() === "POST",
  );
  await row.getByRole("button", { name: "Godkjenn", exact: true }).click();
  await expect(row).toHaveCount(0);
  expect((await approved).ok()).toBe(true);
  const current = await readProject(request, project.id);
  expect(current.developer).toBe("Nye Veier");
  expect(current.website).toBe("https://example.org/project");
  await context.close();
});

/** An agent's research, sent as `research.ts suggest` sends it. */
const agentPosts = (request: APIRequestContext, body: Record<string, unknown>) =>
  request.post("/api/agent", {
    headers: { Authorization: "Bearer test-agent-token" },
    data: body,
  });

/** An agent's research, taken. */
async function agentSends(request: APIRequestContext, body: Record<string, unknown>) {
  const response = await agentPosts(request, body);
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()) as {
    id: string;
    projectId?: string;
    published: boolean;
    held?: string[];
    url?: string;
  };
}

/** A point as the server stores it, to six decimals. */
const stored = ([lat, lng]: [number, number]): [number, number] => [
  Math.round(lat * 1e6) / 1e6,
  Math.round(lng * 1e6) / 1e6,
];

/** A spot of a spec's own around Dovre, in Innlandet, where no other project lies. */
function dovreSpot(): [number, number] {
  // To four decimals, so its sums keep within the six the server stores;
  // south of 62.3°, past which it's Trøndelag, and an agent's drawing held.
  const round = (value: number) => Math.round(value * 1e4) / 1e4;
  return [round(61.8 + Math.random() * 0.4), round(9.1 + Math.random() * 0.6)];
}

test("an agent's sure drawing is published at once, else held with why; moderators look it over or take it back", async ({
  browser,
  request,
}) => {
  const moderator = await newModerator();
  const title = `Agentbanen ${randomUUID().slice(0, 6)}`;
  const [lat, lng] = dovreSpot();
  const line = (
    [
      [lat, lng],
      [lat + 0.02, lng + 0.005],
      [lat + 0.04, lng + 0.01],
    ] as [number, number][]
  ).map(stored);
  const raw = (extra: Record<string, unknown> = {}) => ({
    planfri: 2,
    title,
    categories: ["Jernbane"],
    city: "Innlandet",
    timeline: [{ phase: "completed", now: true }],
    drawing: { name: title, kind: "rail" },
    shape: "line",
    geometry: line,
    ...extra,
  });
  const sure = {
    grade: "sure",
    how: `Fra OpenStreetMap: ${title} (jernbane), 4,5 km`,
    issues: [],
    osm: ["w1", "w2"],
  };

  // Not sure: it waits for a moderator, saying why.
  const likely = await agentSends(request, {
    raw: raw({ title: `${title} B` }),
    drawing: { ...sure, grade: "likely" },
    publish: true,
  });
  expect(likely).toMatchObject({ published: false, held: ["Tegningen er ikke sikker (sannsynlig)"] });

  // Sure: on the map at once, as the agent's, for moderators to look over.
  const sent = await agentSends(request, { raw: raw(), drawing: sure, publish: true });
  expect(sent.published).toBe(true);
  expect(sent.url).toContain("/prosjekt/");
  const published = await readProject(request, sent.projectId!);
  expect(published).toMatchObject({ title, geometry: line, geometryType: "line", status: "completed" });
  let read = await lists(request, moderator);
  expect(read.published?.find((item) => item.id === sent.id)).toMatchObject({
    kind: "agent",
    selfPublished: true,
    projectId: sent.projectId,
  });
  expect(read.queue?.find((item) => item.id === likely.id)?.data).toMatchObject({
    held: ["Tegningen er ikke sikker (sannsynlig)"],
    drawing: { grade: "likely" },
  });

  // Planfri has it now: by its title the same is nothing new, and a new
  // drawing a change, which waits; by another, it lies over the one published.
  expect((await agentPosts(request, { raw: raw(), drawing: sure, publish: true })).status()).toBe(422);
  const again = await agentSends(request, {
    raw: raw({ geometry: line.map(([y, x]) => stored([y, x + 0.001])) }),
    drawing: sure,
    publish: true,
  });
  expect(again.published).toBe(false);
  expect(again.held).toContain("Prosjektet er alt tegnet; en ny tegning ser en moderator på");
  const copy = await agentSends(request, {
    raw: raw({ title: `${title} kopi` }),
    drawing: sure,
    publish: true,
  });
  expect(copy.published).toBe(false);
  expect(copy.held).toContain(`Ligger over «${title}» (${sent.projectId})`);

  // "Ser bra ut": it stands, and leaves the group.
  const confirmed = await mutation(
    request,
    "/api/suggestions",
    { action: "confirm", id: sent.id },
    moderator,
  );
  expect(confirmed.ok()).toBe(true);
  read = (await confirmed.json()) as SuggestionLists;
  expect(read.published?.some((item) => item.id === sent.id)).toBe(false);
  expect(read.handled?.find((item) => item.id === sent.id)?.status).toBe("approved");
  expect((await readProject(request, sent.projectId!)).title).toBe(title);

  // A drawing for a project placed by a dot: published at once.
  const spot = dovreSpot();
  const dotted: Project = {
    ...apart(seedProjects[0], {
      city: "Innlandet",
      geometryType: "area",
      geometry: [spot],
      center: spot,
    }),
    id: `test-project-${randomUUID()}`,
    title: `Agentbygg ${randomUUID().slice(0, 6)}`,
    ...phased({ status: "planned", year: "2030" }),
    updates: [],
  };
  await createProject(request, dotted, moderator);
  const ring = (
    [
      spot,
      [spot[0], spot[1] + 0.002],
      [spot[0] + 0.001, spot[1] + 0.002],
      [spot[0] + 0.001, spot[1]],
    ] as [number, number][]
  ).map(stored);
  const drawn = await agentSends(request, {
    raw: { planfri: 2, drawing: { building: "Testveien 1, 2660 Dombås" }, shape: "area", geometry: ring },
    project: dotted.id,
    drawing: { ...sure, how: "Bygningen på Testveien 1, 2660 Dombås i OpenStreetMap, 2 400 m²" },
    publish: true,
  });
  expect(drawn).toMatchObject({ published: true, projectId: dotted.id });
  expect((await readProject(request, dotted.id)).geometry).toEqual(ring);

  // Taken back from Forslag: the dot is back.
  const context = await browser.newContext({ baseURL: origin });
  await signIn(context, moderator);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/forslag");
  const section = page.locator('[data-review-section="published"]');
  const row = section.locator("article").filter({ hasText: dotted.title });
  await expect(row.locator("[data-summary]")).toHaveText("Tegning lagt til");
  await row.locator("[data-row-toggle]").click();
  await expect(row.locator("[data-drawing-note]")).toContainText("Tegning · Sikker: Bygningen på Testveien 1");
  await row.getByRole("button", { name: "Avpubliser", exact: true }).click();
  await row.getByRole("button", { name: "Angre endringen" }).click();
  await expect(row).toHaveCount(0);
  await expect
    .poll(async () => (await readProject(request, dotted.id)).geometry)
    .toEqual([spot]);
  await context.close();

  // A new project taken back is gone.
  const another = await agentSends(request, {
    raw: raw({ title: `${title} C`, geometry: line.map(([y, x]) => stored([y + 0.06, x])) }),
    drawing: sure,
    publish: true,
  });
  expect(another).toMatchObject({ published: true });
  const taken = await mutation(
    request,
    "/api/suggestions",
    { action: "unpublish", id: another.id, reason: "Feil linje" },
    moderator,
  );
  expect(taken.ok()).toBe(true);
  expect((await request.get(`/api/projects/${another.projectId}`)).status()).toBe(404);
  read = (await taken.json()) as SuggestionLists;
  expect(read.handled?.find((item) => item.id === another.id)).toMatchObject({
    status: "rejected",
    reason: "Feil linje",
  });
});

test("an agent's change must change something and goes up at once, its drawing only when sure, one waits per project, and feedback tells what was turned down", async ({
  request,
}) => {
  const moderator = await newModerator();
  const spot = dovreSpot();
  const project: Project = {
    ...apart(seedProjects[0], {
      city: "Innlandet",
      geometryType: "area",
      geometry: [spot],
      center: spot,
    }),
    id: `test-project-${randomUUID()}`,
    title: `Agentflyt ${randomUUID().slice(0, 6)}`,
    ...phased({ status: "planned", year: "2030" }),
    website: "https://example.org/a",
    updates: [],
  };
  await createProject(request, project, moderator);
  const change = (raw: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    agentPosts(request, { raw: { planfri: 2, ...raw }, project: project.id, ...extra });

  // What Planfri has already is nothing to send.
  const same = await change({ website: "https://example.org/a" });
  expect(same.status()).toBe(422);

  // A change goes up at once, for a moderator to look over, and taken back it's undone.
  const website = await change({ website: "https://example.org/b" });
  expect(website.status(), await website.text()).toBe(201);
  const sent = (await website.json()) as { id: string; published: boolean };
  expect(sent.published).toBe(true);
  expect((await readProject(request, project.id)).website).toBe("https://example.org/b");
  const looked = await lists(request, moderator);
  expect(looked.published?.find((item) => item.id === sent.id)).toMatchObject({
    selfPublished: true,
    data: { published: { base: { website: "https://example.org/a" }, fields: ["website"] } },
  });
  expect(
    (await mutation(request, "/api/suggestions", { action: "unpublish", id: sent.id, reason: "Feil side" }, moderator)).ok(),
  ).toBe(true);
  expect((await readProject(request, project.id)).website).toBe("https://example.org/a");

  // A drawing not sure waits; a second is refused while it does, unless it replaces it.
  const ring = (
    [
      spot,
      [spot[0], spot[1] + 0.002],
      [spot[0] + 0.001, spot[1] + 0.002],
      [spot[0] + 0.001, spot[1]],
    ] as [number, number][]
  ).map(stored);
  const sketch = (budget?: string) => ({
    ...(budget && { budget }),
    drawing: { building: "Testveien 2, 2660 Dombås" },
    shape: "area",
    geometry: ring,
  });
  const likely = { grade: "likely", how: "Bygningen på Testveien 2, 2660 Dombås i OpenStreetMap", issues: ["Uten navn"] };
  const held = await change(sketch(), { drawing: likely, publish: true });
  expect(held.status()).toBe(201);
  expect(await held.json()).toMatchObject({ published: false, held: ["Tegningen er ikke sikker (sannsynlig)"] });
  expect((await readProject(request, project.id)).geometry).toEqual([spot]);
  const second = await change(sketch(), { drawing: likely, publish: true });
  expect(second.status()).toBe(409);
  const waiting = (lists: SuggestionLists) =>
    lists.queue?.filter((item) => item.kind === "agent" && item.projectId === project.id) ?? [];

  // A sure drawing with other changes, in its place: all of it goes up.
  const drawn = await change(sketch("2 mrd."), {
    drawing: { ...likely, grade: "sure", issues: [] },
    publish: true,
    replace: true,
  });
  expect(drawn.status()).toBe(201);
  expect(await drawn.json()).toMatchObject({ published: true });
  let now = await readProject(request, project.id);
  expect(now.geometry).toEqual(ring);
  expect(now.budget).toBe(2e9);
  expect(waiting(await lists(request, moderator))).toEqual([]);

  // A new drawing for a project drawn already waits; the rest goes up.
  const redrawn = await change(
    { budget: "3 mrd.", ...sketch(), geometry: ring.map(([y, x]) => stored([y, x + 0.001])) },
    { drawing: { ...likely, grade: "sure", issues: [] }, publish: true },
  );
  expect(redrawn.status()).toBe(201);
  expect(await redrawn.json()).toMatchObject({
    published: true,
    held: ["Prosjektet er alt tegnet; en ny tegning ser en moderator på"],
  });
  now = await readProject(request, project.id);
  expect(now.budget).toBe(3e9);
  expect(now.geometry).toEqual(ring);
  const [rest] = waiting(await lists(request, moderator));
  const restRaw = rest.kind === "agent" ? JSON.parse(rest.data.raw) : {};
  expect(restRaw.geometry).toHaveLength(4);
  expect(restRaw.budget).toBeUndefined();

  // Turned down, and the agent hears why.
  expect(
    (await mutation(request, "/api/suggestions", { action: "reject", id: rest.id, reason: "Feil tegning" }, moderator)).ok(),
  ).toBe(true);
  const feedback = await request.get("/api/agent?days=1", {
    headers: { Authorization: "Bearer test-agent-token" },
  });
  expect(feedback.status()).toBe(200);
  expect(((await feedback.json()) as { turnedDown: { title: string; reason: string }[] }).turnedDown).toContainEqual(
    expect.objectContaining({ title: project.title, reason: "Feil tegning" }),
  );
  expect((await request.get("/api/agent")).status()).toBe(401);
});

test("agents read what waits in Forslag and work on it, publishing only their own sure drawings", async ({
  request,
}) => {
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  const headers = { Authorization: "Bearer test-agent-token" };
  const read = async (id = "") => {
    const response = await request.get(`/api/agent/queue${id && `/${id}`}`, { headers });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  };
  const act = (id: string, body: Record<string, unknown>) =>
    request.post(`/api/agent/queue/${id}`, { headers, data: body });
  const submit = (suggestion: unknown) =>
    mutation(request, "/api/suggestions", { action: "submit", suggestion }, person);

  // A member's new project as a dot, the agent's own not drawn, and a member's tip.
  const spot = dovreSpot();
  const proposal: Project = {
    ...apart(seedProjects[0], { city: "Innlandet", geometryType: "area", geometry: [spot], center: spot }),
    id: `test-project-${randomUUID()}`,
    title: `Medlemsbane ${randomUUID().slice(0, 6)}`,
    ...phased({ status: "planned", year: "2030" }),
    updates: [],
  };
  const proposed = await submit({ kind: "project", project: proposal, note: "Bare et punkt" });
  expect(proposed.status(), await proposed.text()).toBe(201);
  const agentTitle = `Agentkø ${randomUUID().slice(0, 6)}`;
  const own = await agentSends(request, {
    raw: { planfri: 2, title: agentTitle, categories: ["Jernbane"], city: "Innlandet", timeline: [{ phase: "completed", now: true }] },
  });
  const project = await freshProject(request, moderator);
  expect(
    (await submit({ kind: "update", projectId: project.id, text: "Byggestart neste år.", sourceUrl: "https://example.org/tips" })).status(),
  ).toBe(201);

  // Only with the agents' key, and every kind.
  expect((await request.get("/api/agent/queue")).status()).toBe(401);
  type Item = { id: string; kind: string; title: string; author: string; drawn: boolean };
  const items = (await read()).items as Item[];
  const memberItem = items.find((item) => item.title === proposal.title)!;
  expect(memberItem).toMatchObject({ kind: "project", author: person.username, drawn: true });
  expect(items.find((item) => item.id === own.id)).toMatchObject({ kind: "agent project", drawn: false });
  const tip = items.find((item) => item.kind === "update" && item.title === project.title)!;
  expect(tip).toBeTruthy();

  // One reads as research to correct, named by its suggestion.
  const shown = await read(own.id);
  expect(JSON.parse(shown.research)).toMatchObject({ suggestion: own.id, title: agentTitle });
  expect((await read(tip.id)).text).toContain("Byggestart neste år.");

  // The agent's own, drawn sure: published, as it could have been at first.
  const line = (
    [
      [spot[0], spot[1]],
      [spot[0] + 0.02, spot[1] + 0.005],
      [spot[0] + 0.04, spot[1] + 0.01],
    ] as [number, number][]
  ).map(stored);
  const sure = { grade: "sure", how: `Fra OpenStreetMap: ${agentTitle} (jernbane), 4,5 km`, issues: [] };
  const drawn = await act(own.id, {
    action: "update",
    raw: JSON.stringify({ ...JSON.parse(shown.research), drawing: { name: agentTitle, kind: "rail" }, shape: "line", geometry: line }),
    drawing: sure,
    publish: true,
  });
  expect(drawn.status(), await drawn.text()).toBe(200);
  const publication = (await drawn.json()) as { published: boolean; projectId: string };
  expect(publication.published).toBe(true);
  expect((await readProject(request, publication.projectId)).geometry).toEqual(line);

  // A member's, filled in and drawn as a line: it waits for a moderator all the same.
  const other = line.map(([y, x]) => stored([y + 0.08, x]));
  const filled = await act(memberItem.id, {
    action: "update",
    raw: JSON.stringify({ planfri: 2, budget: "2 mrd.", drawing: { name: "X", kind: "rail" }, shape: "line", geometry: other }),
    drawing: { ...sure, how: "Fra OpenStreetMap: X (jernbane)" },
    publish: true,
  });
  expect(filled.status(), await filled.text()).toBe(200);
  expect(await filled.json()).toMatchObject({
    published: false,
    held: ["Et medlems forslag godkjennes av en moderator"],
  });
  expect((await act(memberItem.id, { action: "review", text: "Budsjettet står i statsbudsjettet." })).ok()).toBe(true);

  // Not the agent's to change: a member's tip. It may turn it down.
  expect((await act(tip.id, { action: "update", raw: '{"planfri": 2, "budget": "1 mrd."}' })).status()).toBe(400);
  expect((await act(tip.id, { action: "reject", reason: "Uten kilde for byggestart" })).ok()).toBe(true);
  // Approving is a moderator's.
  expect((await act(memberItem.id, { action: "approve" })).status()).toBe(400);

  const seen = await lists(request, moderator);
  const waiting = seen.queue?.find((item) => item.id === memberItem.id);
  expect(waiting).toMatchObject({
    agentReview: { text: "Budsjettet står i statsbudsjettet." },
    agentEdited: { fields: expect.arrayContaining(["budsjett"]) },
  });
  expect(waiting?.kind === "project" && waiting.data.project).toMatchObject({ budget: 2e9, geometry: other });
  expect(seen.queue?.some((item) => item.id === own.id || item.id === tip.id)).toBe(false);
  expect(seen.handled?.find((item) => item.id === tip.id)).toMatchObject({
    status: "rejected",
    reason: "Uten kilde for byggestart",
    byAgent: true,
  });
});

test("Ettersyn lists projects to check for moderators only; Godkjenn silences an issue, and one is fixed in place", async ({
  browser,
  request,
}) => {
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  // Still Planlegges, though building began in 2020; no photo.
  const project = await freshProject(
    request,
    moderator,
    `Ettersynsprosjekt ${randomUUID().slice(0, 6)}`,
  );
  const late = {
    ...project,
    image: "",
    images: undefined,
    descriptionSource: "https://example.org/kilde",
    ...phased({
      status: "planned",
      year: "2030",
      phaseDates: { planned: "2016", construction: "2020" },
    }),
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: late, create: false },
        moderator,
      )
    ).ok(),
  ).toBe(true);

  // Members and guests can't reach it.
  expect((await request.get("/api/checks")).status()).toBe(401);
  expect(
    (await request.get("/api/checks", { headers: cookieHeaders(person) })).status(),
  ).toBe(403);
  const silence = { action: "silence", projectId: project.id, check: "photo" };
  expect((await mutation(request, "/api/checks", silence, person)).status()).toBe(403);
  const memberContext = await browser.newContext({ baseURL: origin });
  await signIn(memberContext, person);
  const memberPage = await memberContext.newPage();
  await memberPage.setViewportSize({ width: 1280, height: 900 });
  await memberPage.goto("/forslag");
  await expect(memberPage).toHaveURL(/:\d+\/(\?|$)/);
  await expect(memberPage.locator('[data-sidebar-panel="suggestions"]')).toHaveCount(0);
  await expect(memberPage.getByRole("button", { name: /^Ettersyn/ })).toHaveCount(0);
  await expect(memberPage.locator("[data-moderator-menu]")).toHaveCount(0);
  await memberPage.getByRole("button", { name: "Innstillinger", exact: true }).click();
  await expect(accountMenuItem(memberPage, /forslag|Ettersyn/i)).toHaveCount(0);
  await memberContext.close();

  const moderatorContext = await browser.newContext({ baseURL: origin });
  await signIn(moderatorContext, moderator);
  const page = await moderatorContext.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  // Groups of Forslag's list, its serious issues counted on the moderator
  // menu's button; missing facts start folded.
  const queueButton = page.locator("[data-explorer-pill] [data-moderator-menu]");
  await expect(queueButton).toHaveAccessibleName(/^Moderator \(\d+\)$/);
  await expect(queueButton.locator("[data-queue-dot]")).toBeVisible();
  await queueButton.click();
  await page.getByRole("menuitem", { name: /^Ettersyn og forslag/ }).click();
  await expect(page).toHaveURL(/\/forslag/, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Bør sjekkes \d+$/ })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const missing = page.getByRole("button", { name: /^Mangler opplysninger \d+$/ });
  if (await missing.count()) {
    await expect(missing).toHaveAttribute("aria-expanded", "false");
    await missing.click();
  }
  const row = page.locator(`article[data-check-row="${project.id}"]`);
  await expect(row.locator("[data-summary]")).toHaveText(
    "Byggestart 2020 passert · 2 til",
  );
  await expect(row.locator('[data-severity="serious"]')).toHaveCount(1);
  // Wrong statuses come before rows that only miss facts.
  const rows = page.locator("[data-check-row]");
  const minor = page
    .locator("[data-check-row]")
    .filter({ has: page.locator('[data-severity="minor"]') })
    .first();
  const index = async (target: typeof row) =>
    (await rows.evaluateAll((all) => all.map((el) => el.getAttribute("data-check-row")))).indexOf(
      await target.getAttribute("data-check-row"),
    );
  if (await minor.count()) expect(await index(row)).toBeLessThan(await index(minor));

  // j / k move between rows.
  await row.locator("[data-row-toggle]").focus();
  await page.keyboard.press("j");
  await expect(row.locator("[data-row-toggle]")).not.toBeFocused();
  await page.keyboard.press("k");
  await expect(row.locator("[data-row-toggle]")).toBeFocused();

  await row.locator("[data-row-toggle]").click();
  await expect(row).toHaveAttribute("data-expanded", "true");
  await expect(row.locator("[data-check]")).toHaveCount(3);
  // Each issue shows the fields that fix it, as they are.
  const started = row.locator('[data-check="start-passed"]');
  await expect(started.getByRole("combobox", { name: "Status" })).toHaveValue("planned");
  await expect(started.getByRole("textbox", { name: "Byggestart" })).toHaveValue("2020");
  await shot(page, "ettersyn");
  await row
    .locator('[data-check="photo"]')
    .getByRole("button", { name: "Godkjenn" })
    .click();
  await expect(page.getByText("Godkjent")).toBeVisible();
  await expect(row.locator('[data-check="photo"]')).toHaveCount(0);
  await expect(row.locator("[data-check]")).toHaveCount(2);

  // Changed, its Godkjenn turns Lagre and saves the project.
  await started.getByRole("combobox", { name: "Status" }).selectOption("construction");
  await started.getByRole("button", { name: "Lagre" }).click();
  await expect(page.getByText("Lagret", { exact: true })).toBeVisible();
  await expect(started).toHaveCount(0);
  await expect(row.locator("[data-check]")).toHaveCount(1);

  // Silences hold while the fields their check reads stay as they were.
  const queue = async () =>
    (await (
      await request.get("/api/checks", { headers: cookieHeaders(moderator) })
    ).json()) as { project: { id: string }; issues: { check: string }[] }[];
  const issues = async () =>
    (await queue())
      .find((item) => item.project.id === project.id)
      ?.issues.map((issue) => issue.check);
  expect(await issues()).toEqual(["date-sources"]);
  // Planlegges again, as it was.
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: { ...late, title: `${late.title} ny` }, create: false },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  expect(await issues()).toEqual(["start-passed", "date-sources"]);
  const start = { action: "silence", projectId: project.id, check: "start-passed" };
  expect((await mutation(request, "/api/checks", start, moderator)).ok()).toBe(true);
  expect(await issues()).toEqual(["date-sources"]);
  expect(
    (
      await mutation(
        request,
        "/api/community",
        {
          action: "project",
          project: {
            ...late,
            ...phased({
              status: "planned",
              year: "2030",
              phaseDates: { planned: "2016", construction: "2021" },
            }),
          },
          create: false,
        },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  expect(await issues()).toEqual(["start-passed", "date-sources"]);

  // Rediger opens the project in edit mode.
  await row.getByRole("button", { name: "Rediger", exact: true }).click();
  await expect(page.getByRole("region", { name: "Redigering", exact: true })).toBeVisible();
  await moderatorContext.close();
});

test("an agent gives a developer a logo, which marks it at once, and takes it away", async ({ page, request }) => {
  const moderator = await newModerator();
  const name = `Logobygg ${randomUUID().slice(0, 6)}`;
  const slug = slugify(name);
  const spot = dovreSpot();
  const project: Project = {
    ...apart(seedProjects[0], { city: "Innlandet", geometryType: "area", geometry: [spot], center: spot }),
    id: `test-project-${randomUUID()}`,
    title: `Agentlogo ${randomUUID().slice(0, 6)}`,
    ...phased({ status: "planned", year: "2030" }),
    developer: name,
    website: "https://www.logobygg.example/prosjekter/logo/",
    updates: [],
  };
  await createProject(request, project, moderator);

  const headers = { Authorization: "Bearer test-agent-token" };
  expect((await request.get("/api/agent/logos")).status()).toBe(401);
  const developer = async () => {
    const { developers } = (await (await request.get("/api/agent/logos", { headers })).json()) as {
      developers: { slug: string }[];
    };
    return developers.find((item) => item.slug === slug);
  };
  // Its site is read off its projects' pages.
  expect(await developer()).toEqual({ slug, name, count: 1, website: "https://www.logobygg.example" });

  const uploaded = await request.post("/api/agent/uploads", {
    headers,
    multipart: { file: { name: "a.png", mimeType: "image/png", buffer: png(96, 96) } },
  });
  const { src } = (await uploaded.json()) as { src: string };
  const source = "https://www.logobygg.example/";
  const set = (logos: unknown[]) => request.post("/api/agent/logos", { headers, data: { logos } });
  // A developer no project names, an upload that isn't there and one without its page are refused.
  expect((await set([{ developer: "Ingen Slik Utbygger", logo: src, source }])).status()).toBe(400);
  expect((await set([{ developer: slug, logo: `/api/uploads/${"0".repeat(32)}`, source }])).status()).toBe(400);
  expect((await set([{ developer: slug, logo: src }])).status()).toBe(400);
  expect(await developer()).not.toHaveProperty("logo");

  // By its name as by its slug.
  const sent = await set([{ developer: name, logo: src, source }]);
  expect(sent.status(), await sent.text()).toBe(200);
  expect(await sent.json()).toEqual({ developers: [{ slug, name }] });
  expect(await developer()).toMatchObject({ logo: src, source });
  await page.goto(`/utvikler/${slug}`);
  const mark = page.locator("[data-developer-mark]");
  await expect(mark.first()).toHaveAttribute("src", src);

  expect((await set([{ developer: slug, logo: null }])).status()).toBe(200);
  await page.reload();
  await expect(mark.first()).toHaveAttribute("data-developer-mark", "initials");
});

test("an agent uploads photos, the same picture once, and adds them to a project with their credits", async ({ request }) => {
  const moderator = await newModerator();
  const spot = dovreSpot();
  const project: Project = {
    ...apart(seedProjects[0], { city: "Innlandet", geometryType: "area", geometry: [spot], center: spot }),
    id: `test-project-${randomUUID()}`,
    title: `Agentbilder ${randomUUID().slice(0, 6)}`,
    ...phased({ status: "planned", year: "2030" }),
    image: "",
    images: undefined,
    imageCredit: undefined,
    imageDate: undefined,
    imageSource: undefined,
    updates: [],
  };
  await createProject(request, project, moderator);

  const headers = { Authorization: "Bearer test-agent-token" };
  const upload = (buffer: Buffer) =>
    request.post("/api/agent/uploads", { headers, multipart: { file: { name: "a.png", mimeType: "image/png", buffer } } });
  expect((await request.post("/api/agent/uploads", { multipart: { file: { name: "a.png", mimeType: "image/png", buffer: png() } } })).status()).toBe(401);
  const first = await upload(png(64, 48));
  expect(first.status(), await first.text()).toBe(201);
  const { src } = (await first.json()) as { src: string };
  // The same bytes are the same upload; it's public at once.
  expect(((await (await upload(png(64, 48))).json()) as { src: string }).src).toBe(src);
  expect((await request.get(src)).status()).toBe(200);

  // An upload that isn't there is refused.
  const missing = await agentPosts(request, {
    raw: { planfri: 2, photos: [{ url: `/api/uploads/${"0".repeat(32)}`, credit: "Bane NOR" }] },
    project: project.id,
  });
  expect(missing.status()).toBe(400);

  const sent = await agentPosts(request, {
    raw: {
      planfri: 2,
      photos: [{ url: `https://www.planfri.no${src}`, source: "https://www.banenor.no/nordby/", credit: "Bane NOR", date: "2024" }],
    },
    project: project.id,
  });
  expect(sent.status(), await sent.text()).toBe(201);
  expect(((await sent.json()) as { published: boolean }).published).toBe(true);
  const saved = await readProject(request, project.id);
  expect(saved).toMatchObject({ image: src, imageCredit: "Bane NOR", imageSource: "https://www.banenor.no/nordby/", imageDate: "2024" });
});

test("a project whose date is up asks whoever reads it, and the answer comes back to them", async ({
  page,
  context,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  const project = {
    ...apart(seedProjects[0]),
    id: `asked-${randomUUID().slice(0, 8)}`,
    ...phased({ status: "construction", year: "2024", phaseDates: { construction: "2020" } }),
  };
  await createProject(request, project, moderator);
  const path = await addressOf(project.id);
  const box = page.locator("[data-project-question]");
  // A guest sees it, and is asked to log in to answer.
  await page.goto(path);
  await expect(box).toContainText("Ferdig var ventet 2024");
  await box.getByRole("button", { name: "Ja", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("logget inn for å svare");

  await signIn(context, person);
  await page.goto(path);
  await expect(box.getByRole("heading")).toHaveText("Er det ferdig?");
  await box.getByRole("button", { name: "Ikke ennå" }).click();
  await expect(box.getByRole("heading")).toHaveText("Når ventes det ferdig?");
  const year = box.getByRole("button", { name: /^20\d\d$/ }).last();
  const due = (await year.textContent())!;
  await year.click();
  // A source is optional, but has to be one.
  await box.getByLabel("Lenke til kilden, om du har en").fill("tull");
  await box.getByRole("button", { name: "Send svaret" }).click();
  await expect(box.getByRole("alert")).toHaveText("Bruk en https-lenke som kilde");
  await box.getByLabel("Lenke til kilden, om du har en").fill("example.org/ferdig");
  await shot(page, "project-question");
  await box.getByRole("button", { name: "Send svaret" }).click();
  await expect(box).toContainText("En moderator ser over svaret");
  // Answered here, it isn't asked again.
  await page.reload();
  await expect(page.locator("[data-freshness]")).toBeVisible();
  await expect(box).toHaveCount(0);

  const [sent] = (await lists(request, person)).mine;
  expect(sent).toMatchObject({ kind: "correction", status: "pending", note: `Er det ferdig? Ikke ennå, ventes ${due}. Kilde: https://example.org/ferdig` });
  const review = (data: Record<string, unknown>) => mutation(request, "/api/suggestions", data, moderator);
  expect((await review({ action: "approve", id: sent.id })).ok()).toBe(true);
  // A new project turned down has no page to open: its name and why.
  const own = { ...apart(seedProjects[0]), id: "forslag" };
  expect((await mutation(request, "/api/suggestions", { action: "submit", suggestion: { kind: "project", project: own } }, person)).status()).toBe(201);
  const [idea] = (await lists(request, person)).mine;
  expect((await review({ action: "reject", id: idea.id, reason: "Finnes alt." })).ok()).toBe(true);

  const alerts = await (await request.get("/api/alerts", { headers: cookieHeaders(person) })).json();
  expect(alerts.alerts).toMatchObject([
    { kind: "rejected", projectTitle: own.title, data: { about: "Nytt prosjekt", reason: "Finnes alt." } },
    { kind: "approved", projectId: project.id, data: { about: "Rettelse" } },
  ]);
  expect(alerts.alerts[0].projectId).toBeUndefined();
  await page.reload();
  await expect(page.locator("[data-project-plate]")).toContainText(due);
});

test("a project says when it was last looked over", async ({ page, context, request }) => {
  const moderator = await newModerator();
  const project = { ...apart(seedProjects[0]), id: `looked-${randomUUID().slice(0, 8)}`, ...phased({ status: "planned", year: "2040" }) };
  await createProject(request, project, moderator);
  await signIn(context, moderator);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(await addressOf(project.id));
  const line = page.locator("[data-freshness]");
  await expect(line).toContainText("Sist oppdatert");
  await line.getByRole("button", { name: "Merk som sjekket" }).click();
  await expect(line).toContainText("Sist sjekket");
  // Said today, there's nothing more to say; what changed when is a press away.
  await expect(line.getByRole("button", { name: "Merk som sjekket" })).toHaveCount(0);
  await line.getByRole("button", { name: "Historikk" }).click();
  await expect(page.getByRole("heading", { name: "Historikk" })).toBeVisible();
});
