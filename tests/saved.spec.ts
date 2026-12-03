import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { seedProjects } from "../scripts/seed-data";
import type { Unread } from "../app/lib/unread";
import type { AlertPage } from "../app/lib/alerts";
import { alert } from "../app/lib/db/schema";
import {
  cookieHeaders,
  db,
  member,
  mutation,
  openAccountPlace,
  openSaved,
  shot,
  signIn,
  uniqueName,
  addressOf,
  test,
} from "./support";

// Projects no other spec comments on, one set per test, so each test's
// unread counts only change through the test itself.
type Account = Awaited<ReturnType<typeof member>>;

async function readUnread(request: APIRequestContext, account: Account) {
  const response = await request.get("/api/seen", {
    headers: cookieHeaders(account),
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as Unread;
}
const entry = (unread: Unread, projectId: string) =>
  unread.projects.find((item) => item.projectId === projectId);
/** Opens a project, as the app does when it shows one. */
async function view(
  request: APIRequestContext,
  account: Account,
  projectId: string,
) {
  const { readAt } = await readUnread(request, account);
  const response = await mutation(
    request,
    "/api/seen",
    { action: "seen", projectId, readAt },
    account,
  );
  expect(response.ok()).toBe(true);
  return (await response.json()) as Unread;
}
async function post(
  request: APIRequestContext,
  account: Account,
  data: Record<string, unknown>,
) {
  const response = await mutation(request, "/api/community", data, account);
  expect(response.ok()).toBe(true);
  return response.json();
}
const save = (
  request: APIRequestContext,
  account: Account,
  projectId: string,
  saved = true,
) => post(request, account, { action: "save", projectId, saved });
async function commentAs(
  request: APIRequestContext,
  account: Account,
  projectId: string,
  text: string,
  parentId?: string,
) {
  const data = await post(request, account, {
    action: "comment",
    projectId,
    text,
    parentId,
  });
  return data.comments.find(
    (item: { text: string; author: string }) =>
      item.text === text && item.author === account.username,
  ).id as string;
}

test("opened projects count what is new per project and clear one at a time", async ({
  request,
}) => {
  const [opened, discussed, unseen] = [
    seedProjects[4],
    seedProjects[5],
    seedProjects[6],
  ];
  const reader = await member({ username: uniqueName() });
  const neighbour = await member({ username: uniqueName() });
  expect((await request.get("/api/seen")).status()).toBe(401);
  expect((await readUnread(request, reader)).projects).toEqual([]);
  // Activity from before the first view is never new.
  expect(entry(await view(request, reader, opened.id), opened.id)).toMatchObject(
    { comments: 0, replies: 0, updates: 0 },
  );
  const first = await commentAs(request, neighbour, opened.id, "Første");
  await commentAs(request, neighbour, opened.id, "Andre");

  // Commenting counts as opening; replies to the reader count separately,
  // and the reader's own comments never count.
  const mine = await commentAs(request, reader, discussed.id, "Min kommentar");
  await commentAs(request, neighbour, discussed.id, "Svar til deg", mine);
  // A project the reader never opened has no read state at all.
  await commentAs(request, neighbour, unseen.id, "Ikke åpnet");

  const unread = await readUnread(request, reader);
  expect(entry(unread, opened.id)).toMatchObject({
    comments: 2,
    replies: 0,
    updates: 0,
    first: { commentId: first },
  });
  expect(entry(unread, discussed.id)).toMatchObject({
    comments: 0,
    replies: 1,
  });
  expect(entry(unread, unseen.id)).toBeUndefined();
  // The neighbour opened by commenting, but their own comments never count.
  expect(
    (await readUnread(request, neighbour)).projects.every(
      (item) => item.comments + item.replies + item.updates === 0,
    ),
  ).toBe(true);

  const seen = (projectId: string, origin?: string) =>
    mutation(
      request,
      "/api/seen",
      { action: "seen", projectId, readAt: unread.readAt },
      reader,
      origin,
    );
  expect((await seen(opened.id, "https://evil.test")).status()).toBe(403);
  expect((await seen("finnes-ikke")).status()).toBe(404);
  const response = await seen(opened.id);
  expect(response.ok()).toBe(true);
  const after = (await response.json()) as Unread;
  expect(entry(after, opened.id)).toMatchObject({ comments: 0 });
  expect(entry(after, opened.id)?.first).toBeUndefined();
  // The other project keeps its own count.
  expect(entry(after, discussed.id)).toMatchObject({ replies: 1 });

  // Activity after the read that was marked is new again.
  await commentAs(request, neighbour, opened.id, "Senere");
  expect(entry(await readUnread(request, reader), opened.id)).toMatchObject({
    comments: 1,
  });

  // Saving and unsaving only change the saved list, never the read state.
  const community = () =>
    request
      .get("/api/community", { headers: cookieHeaders(reader) })
      .then((response) => response.json());
  expect((await community()).saved).toEqual([]);
  await save(request, reader, opened.id);
  expect((await community()).saved).toEqual([opened.id]);
  expect(entry(await readUnread(request, reader), opened.id)).toMatchObject({
    comments: 1,
  });
  await save(request, reader, opened.id, false);
  expect((await community()).saved).toEqual([]);
  expect(entry(await readUnread(request, reader), opened.id)).toMatchObject({
    comments: 1,
  });
});

for (const [viewport, project, saved] of [
  [{ width: 1280, height: 800 }, seedProjects[7], seedProjects[12]],
  [{ width: 390, height: 844 }, seedProjects[10], seedProjects[13]],
] as const) {
  test(`the project list and Lagret mark what is new at ${viewport.width}px`, async ({
    page,
    context,
    request,
  }) => {
    const mobile = viewport.width < 800;
    await page.setViewportSize(viewport);
    const reader = await member({ username: uniqueName() });
    const neighbour = await member({ username: uniqueName() });
    await view(request, reader, project.id);
    await view(request, reader, saved.id);
    await save(request, reader, saved.id);
    const news = `Les dette ${randomUUID()}`;
    await commentAs(request, neighbour, project.id, news);
    await commentAs(request, neighbour, project.id, "Og dette");
    await commentAs(request, neighbour, saved.id, "Her også");
    await signIn(context, reader);
    await page.goto(`/?q=${encodeURIComponent(project.title)}`);

    const card = page.locator(`[data-card-id="${project.id}"]`).last();
    await expect(card).toHaveAttribute("data-unread", "true");
    await expect(card.locator("[data-unread-mark]")).toContainText("2 nye");
    await expect(card.locator("[data-unread-mark]")).toHaveAttribute(
      "data-tooltip",
      "2 nye kommentarer",
    );
    await shot(page, `unread-card-${viewport.width}`);

    // The card opens its project at the first new comment and reads it.
    const title = card.getByRole("link", {
      name: new RegExp(`^${project.title} ·`),
    });
    // The server renders the list, so a click can land before hydration.
    await expect(async () => {
      await title.click();
      await expect(
        page.locator("[data-highlighted]", { hasText: news }),
      ).toBeVisible({ timeout: 1000 });
    }).toPass();
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(card).not.toHaveAttribute("data-unread");
    await expect(card.locator("[data-unread-mark]")).toHaveCount(0);
    // There is no badge or count anywhere else.
    await expect(page.locator("[data-unread-badge]")).toHaveCount(0);

    // Lagret shows saved projects as the same cards, news included.
    await openSaved(page);
    const list = mobile
      ? page.locator('[data-panel-drawer="saved"] [data-saved-projects]')
      : page.locator('[data-sidebar-panel="saved"] [data-saved-projects]');
    await expect(list).toBeVisible();
    await expect(list.locator("[data-card-id]")).toHaveCount(1);
    const savedCard = list.locator(`[data-card-id="${saved.id}"]`);
    await expect(savedCard.locator("[data-unread-mark]")).toContainText("1 ny");
    await shot(page, `saved-${viewport.width}`);
    // Opening it from there reads it too.
    await savedCard
      .getByRole("link", { name: new RegExp(`^${saved.title} ·`) })
      .click();
    await expect(
      page.locator("[data-highlighted]", { hasText: "Her også" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(savedCard.locator("[data-unread-mark]")).toHaveCount(0);
  });
}

/** Desktop: saving, in a project's menu. */
function saveMenu(page: Page) {
  return {
    menu: page
      .locator("[data-project-actions]")
      .getByRole("button", { name: "Flere valg" }),
    save: page.getByRole("menuitemcheckbox", { name: "Lagre", exact: true }),
    unsave: page.getByRole("menuitemcheckbox", {
      name: "Fjern fra lagrede",
      exact: true,
    }),
  };
}

test("opening a project page starts its read state; saving can be undone", async ({
  page,
  context,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  const project = seedProjects[11];
  const reader = await member({ username: uniqueName() });
  await signIn(context, reader);
  await page.goto(`${await addressOf(project.id)}`);
  await expect
    .poll(async () => entry(await readUnread(request, reader), project.id))
    .toMatchObject({ comments: 0 });

  const { menu, save, unsave } = saveMenu(page);
  // The server renders the menu's button, so a click can land before
  // hydration.
  await expect(async () => {
    await menu.click();
    await save.click({ timeout: 1000 });
  }).toPass();
  await expect(page.getByText(`Lagret ${project.title}`)).toBeVisible();
  await menu.click();
  await expect(unsave).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Angre" }).click();
  await menu.click();
  await expect(save).toHaveAttribute("aria-checked", "false");

  await save.click();
  // The first toast may still be on its way out.
  await expect(page.getByText(`Lagret ${project.title}`).last()).toBeVisible();
  await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
  await openSaved(page);
  const panel = page.locator('[data-sidebar-panel="saved"]');
  await expect(panel.locator(`[data-card-id="${project.id}"]`)).toBeVisible();
  await expect(panel.locator("[data-unread-mark]")).toHaveCount(0);
});

test("saving shows at once and goes back if the server refuses it", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const project = seedProjects[14];
  const reader = await member({ username: uniqueName() });
  await signIn(context, reader);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/community", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await held;
    await route.fulfill({ status: 500, json: { error: "Serveren svarte ikke." } });
  });
  await page.goto(`${await addressOf(project.id)}`);
  const { menu, save } = saveMenu(page);
  // The server renders the menu's button, so a click can land before
  // hydration.
  await expect(async () => {
    await menu.click();
    await save.click({ timeout: 1000 });
  }).toPass();
  await expect(page.getByText(`Lagret ${project.title}`)).toBeVisible();
  release();
  await expect(page.getByText("Serveren svarte ikke.")).toBeVisible();
  await menu.click();
  await expect(save).toHaveAttribute("aria-checked", "false");
});

async function alertCount(request: APIRequestContext, account: Account) {
  const response = await request.get("/api/community", {
    headers: cookieHeaders(account),
  });
  return (await response.json()).alerts as number;
}
async function readAlerts(
  request: APIRequestContext,
  account: Account,
  before?: string,
) {
  const response = await request.get(
    `/api/alerts${before ? `?before=${encodeURIComponent(before)}` : ""}`,
    { headers: cookieHeaders(account) },
  );
  expect(response.ok()).toBe(true);
  return (await response.json()) as AlertPage;
}

test("a reply alerts the author of what it answers, once, and goes with its subject", async ({
  request,
}) => {
  const project = seedProjects[15];
  const reader = await member({ username: uniqueName() });
  const neighbour = await member({ username: uniqueName() });
  const mine = await commentAs(request, reader, project.id, "Min kommentar");
  // Neither one's own replies nor others' comments alert.
  await commentAs(request, reader, project.id, "Mitt eget svar", mine);
  await commentAs(request, neighbour, project.id, "Ikke et svar");
  expect(await alertCount(request, reader)).toBe(0);
  // A reply deleted again takes its alert with it.
  const gone = await commentAs(request, neighbour, project.id, "Angret", mine);
  expect(await alertCount(request, reader)).toBe(1);
  await post(request, neighbour, { action: "delete-comment", commentId: gone });
  expect(await alertCount(request, reader)).toBe(0);
  // So does the comment it answered.
  const other = await commentAs(request, reader, project.id, "Slettes");
  await commentAs(request, neighbour, project.id, "Svar på den", other);
  expect(await alertCount(request, reader)).toBe(1);
  await post(request, reader, { action: "delete-comment", commentId: other });
  expect(await alertCount(request, reader)).toBe(0);
  expect((await readAlerts(request, reader)).alerts).toEqual([]);
  // The neighbour, replied to by the reader, has theirs.
  const theirs = await commentAs(request, neighbour, project.id, "Hei");
  await commentAs(request, reader, project.id, "Hei selv", theirs);
  const [alert] = (await readAlerts(request, neighbour)).alerts;
  expect(alert).toMatchObject({
    kind: "reply",
    actor: reader.username,
    subject: "Hei selv",
    parent: "Hei",
    read: false,
  });
  expect((await request.get("/api/alerts")).status()).toBe(401);
});

test("Varsler pages by 50, newest first", async ({ page, context, request }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const project = seedProjects[15];
  const reader = await member({ username: uniqueName() });
  const start = Date.now() - 60 * 60_000;
  await db.insert(alert).values(
    Array.from({ length: 53 }, (_, index) => ({
      id: randomUUID(),
      userId: reader.id,
      kind: "reply",
      projectId: project.id,
      subjectId: `missing-${randomUUID()}`,
      createdAt: new Date(start + index * 1000),
      seenAt: new Date(),
      readAt: new Date(),
    })),
  );
  const first = await readAlerts(request, reader);
  expect(first.alerts).toHaveLength(50);
  expect(first.more).toBeTruthy();
  const dates = first.alerts.map((item) => Date.parse(item.date));
  expect(dates).toEqual([...dates].sort((a, b) => b - a));
  const rest = await readAlerts(request, reader, first.more);
  expect(rest.alerts).toHaveLength(3);
  expect(rest.more).toBeUndefined();
  expect(Date.parse(rest.alerts[0].date)).toBeLessThan(dates.at(-1)!);

  await signIn(context, reader);
  await page.goto("/");
  await expect(async () => {
    await openAccountPlace(page, "Varsler", 1000);
  }).toPass();
  // Desktop: the inbox up from the pill's bell.
  const list = page.locator("[data-alerts-popup] [data-alerts]");
  await expect(list.locator("[data-alert]")).toHaveCount(50);
  await list.getByRole("button", { name: "Vis eldre" }).click();
  await expect(list.locator("[data-alert]")).toHaveCount(53);
  await expect(list.getByRole("button", { name: "Vis eldre" })).toHaveCount(0);
});

for (const [viewport, project] of [
  [{ width: 1280, height: 800 }, seedProjects[8]],
  [{ width: 390, height: 844 }, seedProjects[9]],
] as const) {
  test(`replies raise the avatar's badge and are listed in Varsler at ${viewport.width}px`, async ({
    page,
    context,
    request,
  }) => {
    const mobile = viewport.width < 800;
    await page.setViewportSize(viewport);
    const reader = await member({ username: uniqueName() });
    const neighbour = await member({ username: uniqueName() });
    const mine = await commentAs(
      request,
      reader,
      project.id,
      `Min kommentar ${randomUUID()}`,
    );
    await commentAs(request, reader, project.id, "Mitt eget svar", mine);
    const text = `Et svar til deg ${randomUUID()}`;
    const reply = await commentAs(request, neighbour, project.id, text, mine);
    expect(await alertCount(request, reader)).toBe(1);

    await signIn(context, reader);
    await page.goto("/");
    // Phones count them on the avatar; desktop marks the pill's bell and
    // counts them in its name.
    const trigger = page.getByRole("button", {
      name: mobile ? "Konto (1 nytt varsel)" : "Varsler (1 nytt)",
    });
    if (mobile)
      await expect(trigger.locator("[data-alerts-badge]")).toHaveText("1");
    else await expect(trigger.locator("[data-alerts-badge]")).toBeVisible();
    await shot(page, `alerts-badge-${viewport.width}`);
    // The server renders the header, so a press can land before hydration.
    await expect(async () => {
      await openAccountPlace(page, "Varsler", 1000);
    }).toPass();
    // Desktop: a dropdown from the bell, as an inbox.
    const list = page.locator(
      mobile
        ? '[data-panel-drawer="alerts"] [data-alerts]'
        : "[data-alerts-popup] [data-alerts]",
    );
    const rows = list.locator("[data-alert]");
    await expect(rows).toHaveCount(1);
    const row = rows.first();
    await expect(row).toHaveAttribute("data-unread", "true");
    await expect(row).toContainText(`${neighbour.username} svarte deg`);
    await expect(row).toContainText(text);
    await expect(row).toContainText(project.title);
    await expect(row).toContainText("Du skrev: «Min kommentar");
    // Opening the list clears the badge, here and on the server, but the
    // row stays unread until it's opened. (Desktop: the header is under the
    // panel now, hidden from the accessibility tree; phones: the bar gives
    // way to the panel.)
    if (mobile) await expect(page.locator("[data-map-bar]")).toHaveCount(0);
    else
      await expect(page.locator("[data-account-menu]").first()).toHaveAttribute(
        "aria-label",
        "Konto",
      );
    await expect(page.locator("[data-alerts-badge]")).toHaveCount(0);
    expect(await alertCount(request, reader)).toBe(0);
    await shot(page, `alerts-${viewport.width}`);

    // The row opens the project at the reply, which reads it.
    await row.getByRole("button").click();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(project.id)}`));
    await expect(
      page.locator(`[data-comment-id="${reply}"]`).first(),
    ).toBeInViewport();
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    // Desktop's inbox closed as the project opened: open it again.
    if (!mobile) await openAccountPlace(page, "Varsler");
    await expect(row).not.toHaveAttribute("data-unread");
    await expect
      .poll(async () => (await readAlerts(request, reader)).alerts[0].read)
      .toBe(true);

    // Desktop: closed first, so the replies to come aren't seen in it as
    // they arrive.
    if (!mobile) {
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-alerts-popup]")).toHaveCount(0);
    }
    // Later replies raise it again; "Merk alle som lest" reads them all.
    await commentAs(request, neighbour, project.id, "Ett til", mine);
    await commentAs(request, neighbour, project.id, "Og ett til", mine);
    expect(await alertCount(request, reader)).toBe(2);
    await page.goto("/");
    await expect(
      page.getByRole("button", {
        name: mobile ? "Konto (2 nye varsler)" : "Varsler (2 nye)",
      }),
    ).toBeVisible();
    await expect(async () => {
      await openAccountPlace(page, "Varsler", 1000);
    }).toPass();
    await expect(rows).toHaveCount(3);
    await expect(list.locator("[data-alert][data-unread]")).toHaveCount(2);
    await shot(page, `alerts-unread-${viewport.width}`);
    await list.getByRole("button", { name: "Merk alle som lest" }).click();
    await expect(list.locator("[data-alert][data-unread]")).toHaveCount(0);
    await expect
      .poll(async () =>
        (await readAlerts(request, reader)).alerts.every((item) => item.read),
      )
      .toBe(true);
  });
}
