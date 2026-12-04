import { expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { ProjectHistory } from "../app/lib/history";
import type { Project } from "../app/lib/data";
import {
  budgetDrift,
  budgetDriftText,
  figureHistory,
  yearDrift,
  yearDriftText,
} from "../app/lib/drift";
import { seedProjects } from "../scripts/seed-data";
import { eq } from "drizzle-orm";
import { project as projectTable, projectRevision } from "../app/lib/db/schema";
import {
  cookieHeaders,
  db,
  apart,
  dueIn,
  member,
  phased,
  mutation,
  projectAction,
  signIn,
  uniqueName,
  addressOf,
  test,
} from "./support";

type Account = Awaited<ReturnType<typeof member>>;

function freshProject(overrides: Partial<Project> = {}): Project {
  return {
    ...apart(seedProjects[0]),
    id: `test-history-${randomUUID()}`,
    title: `Historikkprosjekt ${randomUUID().slice(0, 6)}`,
    ...phased({ status: "construction", year: "2027" }),
    budget: 4_200_000_000,
    developer: "Bane NOR",
    updates: [],
    ...overrides,
  };
}

async function save(
  request: APIRequestContext,
  moderator: Account,
  project: Project,
  create = false,
) {
  const response = await mutation(
    request,
    "/api/community",
    { action: "project", project, create },
    moderator,
  );
  expect(response.ok()).toBe(true);
  return (await response.json()).project as Project;
}

async function history(
  request: APIRequestContext,
  id: string,
  account?: Account,
) {
  return request.get(`/api/history?project=${encodeURIComponent(id)}`, {
    headers: account ? cookieHeaders(account) : {},
  });
}

async function readProject(request: APIRequestContext, id: string) {
  const data = await (await request.get("/api/community")).json();
  return (data.projects as Project[]).find((project) => project.id === id);
}

test("drift reads from estimates and recorded changes as one history", () => {
  const space = /\s/g;
  const project = {
    budget: 7_800_000_000,
    budgetEstimates: [
      { value: 4_200_000_000, date: "2022", source: "https://example.no/a" },
    ],
    recorded: {
      budget: [
        { value: 4_200_000_000, at: "2026-02-01T00:00:00.000Z" },
        { value: 7_800_000_000, at: "2026-06-01T00:00:00.000Z", via: "kari" },
      ],
      year: [],
    },
    status: "construction" as const,
    year: "2029",
    yearEstimates: [
      { value: "2025", date: "2019", source: "https://example.no/b" },
      { value: "2027", date: "2023-04", source: "https://example.no/c" },
    ],
  };
  const budget = budgetDrift(project)!;
  // The same figure recorded later joins the hand-entered one.
  expect(budget.figures.map((figure) => figure.value)).toEqual([
    4_200_000_000, 7_800_000_000,
  ]);
  expect(budget.figures[1].via).toBe("kari");
  expect(budgetDriftText(budget)?.replace(space, " ")).toBe("+86 % siden 2022");
  expect(yearDriftText(yearDrift(project)!)).toBe("først 2025");
  // Back where it began, or never changed: nothing to say.
  expect(
    budgetDriftText(
      figureHistory(5e8, [{ value: 5e8, date: "2020", source: "https://x.no" }], [
        { value: 6e8, at: "2026-01-01T00:00:00.000Z" },
        { value: 5e8, at: "2026-02-01T00:00:00.000Z" },
      ])!,
    ),
  ).toBeUndefined();
  expect(budgetDrift({ budget: 5e8 })).toBeUndefined();
  // A smaller budget says so.
  expect(
    budgetDriftText(
      budgetDrift({
        budget: 180_000_000,
        budgetEstimates: [
          { value: 240_000_000, date: "2023", source: "https://x.no" },
        ],
      })!,
    )?.replace(space, " "),
  ).toBe("−25 % siden 2023");
  // A proposal has no year to drift.
  expect(yearDrift({ ...project, status: "proposed" })).toBeUndefined();
});

test("every change records a revision, kept as a trail once deleted", async ({
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "history-moderator@example.test",
  });
  const person = await member({ username: uniqueName() });
  const created = await save(request, moderator, freshProject(), true);
  const id = created.id;

  // A moderator's edit and a member's approved correction.
  await save(request, moderator, {
    ...dueIn(created, "2028"),
    budget: 6_000_000_000,
  });
  const submitted = await mutation(
    request,
    "/api/suggestions",
    {
      action: "submit",
      suggestion: {
        kind: "correction",
        projectId: id,
        changes: {
          budget: 7_800_000_000,
          budgetEstimates: [
            { value: 3_100_000_000, date: "2019", source: "https://example.no/budsjett" },
          ],
        },
        note: "",
      },
    },
    person,
  );
  expect(submitted.ok()).toBe(true);
  const { mine } = await submitted.json();
  expect(
    (
      await mutation(
        request,
        "/api/suggestions",
        { action: "approve", id: mine[0].id },
        moderator,
      )
    ).ok(),
  ).toBe(true);

  // Public: newest first, the member credited, the editors unnamed.
  const response = await history(request, id);
  expect(response.ok()).toBe(true);
  const text = await response.text();
  expect(text).not.toContain("@example.test");
  const read = JSON.parse(text) as ProjectHistory;
  expect(read.revisions.map((revision) => revision.kind)).toEqual([
    "edit",
    "edit",
    "create",
  ]);
  expect(read.revisions[0].suggestion).toEqual({
    kind: "correction",
    via: person.username,
  });
  expect(read.revisions[0].data.budget).toBe(7_800_000_000);
  expect(read.revisions[1].data.year).toBe("2028");
  expect(read.revisions.every((revision) => !revision.by)).toBe(true);
  // Moderators see which of them it was.
  const forModerators = (await (
    await history(request, id, moderator)
  ).json()) as ProjectHistory;
  expect(forModerators.revisions[1].by).toBe(moderator.username);

  // The recorded figures reach the project as it's read.
  const project = (await readProject(request, id))!;
  expect(project.recorded?.budget.map((figure) => figure.value)).toEqual([
    4_200_000_000, 6_000_000_000, 7_800_000_000,
  ]);
  expect(project.recorded?.budget.at(-1)?.via).toBe(person.username);
  expect(project.recorded?.year.map((figure) => figure.value)).toEqual([
    "2027",
    "2028",
  ]);
  expect(project.budgetEstimates).toHaveLength(1);

  // Deleted, its history is gone from the app, its revisions kept in the
  // table, the deletion last, as a trail to recover by hand.
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "delete-project", projectId: id },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  expect(await readProject(request, id)).toBeUndefined();
  expect((await history(request, id)).status()).toBe(404);
  expect((await history(request, id, moderator)).status()).toBe(404);
  const trail = await db
    .select({ kind: projectRevision.kind, data: projectRevision.data })
    .from(projectRevision)
    .where(eq(projectRevision.projectId, id))
    .orderBy(projectRevision.createdAt);
  expect(trail.map((row) => row.kind)).toEqual([
    "create",
    "edit",
    "edit",
    "delete",
  ]);
  expect(trail.at(-1)?.data.budget).toBe(7_800_000_000);
  // Nothing restores it.
  expect(
    (
      await mutation(
        request,
        "/api/history",
        { action: "restore-deleted", projectId: id },
        moderator,
      )
    ).status(),
  ).toBe(405);
});

test("the drift summary is stored with the project as each revision is written", async ({
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "history-summary-moderator@example.test",
  });
  const stored = async (id: string) =>
    (
      await db
        .select({ recorded: projectTable.recorded })
        .from(projectTable)
        .where(eq(projectTable.id, id))
    )[0]?.recorded;
  const budgets = (recorded: Project["recorded"] | null | undefined) =>
    recorded?.budget.map((figure) => figure.value);
  const created = await save(request, moderator, freshProject(), true);
  // One revision records no change yet.
  expect(await stored(created.id)).toBeNull();

  // An edit: both figures changed, each from its first value.
  const edited = await save(request, moderator, {
    ...dueIn(created, "2028"),
    budget: 6_000_000_000,
  });
  expect(budgets(edited.recorded)).toEqual([4_200_000_000, 6_000_000_000]);
  expect((await stored(created.id))?.year.map((figure) => figure.value)).toEqual([
    "2027",
    "2028",
  ]);

  // Earlier estimates by hand change nothing recorded; the budget alone
  // staying put keeps the summary as it was.
  const estimated = await save(request, moderator, {
    ...edited,
    budgetEstimates: [
      { value: 3_000_000_000, date: "2019", source: "https://example.no/a" },
    ],
  });
  expect(budgets(await stored(created.id))).toEqual([
    4_200_000_000, 6_000_000_000,
  ]);
  expect(estimated.budgetEstimates).toHaveLength(1);

  // A later change appends to it.
  await save(request, moderator, { ...estimated, budget: 7_000_000_000 });
  expect(budgets(await stored(created.id))).toEqual([
    4_200_000_000, 6_000_000_000, 7_000_000_000,
  ]);

  // The community read takes it from the project row, never the revisions:
  // with them gone, it reads the same. Moved to no project rather than
  // deleted: the server's project snapshot is named by the newest
  // revision's rowid, which deleting it would hand to the next write, so
  // other specs would read a snapshot from before.
  await db
    .update(projectRevision)
    .set({ projectId: `${created.id}-gone` })
    .where(eq(projectRevision.projectId, created.id));
  expect(budgets((await readProject(request, created.id))?.recorded)).toEqual([
    4_200_000_000, 6_000_000_000, 7_000_000_000,
  ]);
});

test("a project shows how its budget and year drifted, and its changes", async ({
  page,
  context,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "history-ui-moderator@example.test",
  });
  const created = await save(
    request,
    moderator,
    freshProject({
      budgetEstimates: [
        {
          value: 4_200_000_000,
          date: "2017",
          source: "https://www.banenor.no/prosjekter/driftbyen",
        },
      ],
      yearEstimates: [
        {
          value: "2025",
          date: "2017",
          source: "https://www.banenor.no/prosjekter/driftbyen",
        },
      ],
    }),
    true,
  );
  await save(request, moderator, {
    ...dueIn(created, "2029"),
    budget: 7_800_000_000,
  });

  await signIn(context, moderator);
  await page.goto(`${await addressOf(created.id)}`);
  const meta = page.locator("[data-project-meta]");
  const drift = meta.getByRole("button", { name: /\+86 % siden 2017/ });
  await expect(drift).toBeVisible();
  await expect(
    meta.locator("[data-phase='completed'] [data-year-drift]"),
  ).toHaveText("(først 2025)");
  // Pressed, it lists every figure, newest first, with where it's from. The
  // server renders the button; React takes it over as it hydrates.
  await expect
    .poll(() =>
      drift.evaluate((element) =>
        Object.keys(element).some((key) => key.startsWith("__reactProps")),
      ),
    )
    .toBe(true);
  await drift.click();
  const popover = page.getByRole("dialog", { name: "Budsjett" });
  await expect(popover).toBeVisible();
  const figures = popover.locator("[data-figure]");
  await expect(figures).toHaveCount(2);
  await expect(figures.first()).toContainText("7,8 mrd. kr");
  await expect(figures.last()).toContainText("banenor.no");
  // Escape closes it alone, the project staying open.
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(drift).toBeFocused();

  // "Endringer" opens the history as a view, back to the project.
  await projectAction(page, "Endringer");
  const view = page.locator("[data-project-history]");
  await expect(
    view.getByRole("heading", { name: "Endringer" }),
  ).toBeVisible();
  const entries = view.locator("[data-revision]");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("Endret");
  await expect(entries.first()).toContainText("Redaksjonen");
  // The latest change opens with the view, field by field.
  await expect(
    entries.first().locator('[data-field="budget"]'),
  ).toContainText("7,8 mrd. kr");
  // Nothing in it changes the project: there is no restoring.
  await expect(
    view.getByRole("button", { name: /Gjenopprett/ }),
  ).toHaveCount(0);
  await view.getByRole("button", { name: "Tilbake" }).click();
  await expect(page.locator("[data-project-meta]")).toContainText("7,8 mrd. kr");
});

test("the figure line shows the budget whole, its drift after it, at any width", async ({
  page,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "history-meta-moderator@example.test",
  });
  const created = await save(
    request,
    moderator,
    freshProject({
      district: "Dombås – Hjerkinn – Kongsvoll",
      developer: "Statens vegvesen, Nye Veier og Bane NOR",
      website: "https://www.vegvesen.no/vegprosjekter/e18",
      budget: 7_800_000_000,
      budgetEstimates: [
        { value: 4_200_000_000, date: "2017", source: "https://www.banenor.no/a" },
      ],
    }),
    true,
  );
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${await addressOf(created.id)}`);
    const meta = page.locator("[data-project-meta]:visible");
    // The line over the figures leaves the budget to them, and names the
    // developer as such.
    await expect(meta.locator("[data-meta-row]")).not.toContainText("mrd.");
    await expect(meta.locator("[data-meta-developer]")).toContainText(
      "Byggherre Statens vegvesen",
    );
    const budget = meta.locator('[data-project-plate] [data-figure="budget"]');
    await expect(budget).toContainText("Budsjett7,8 mrd. kr");
    const drift = budget.getByRole("button", { name: /\+86 % siden 2017/ });
    await expect(drift).toHaveText("+86 %");
    // After the figure, the figure whole, and nothing past the column.
    const { after, cut, overflow } = await drift.evaluate((button) => {
      const value = button
        .closest("[data-figure]")!
        .querySelector("dt + dd")!;
      const note = button.getBoundingClientRect();
      const figure = value.getBoundingClientRect();
      const column = button
        .closest("[data-project-meta]")!
        .getBoundingClientRect();
      return {
        after: note.left >= figure.right - 0.5 || note.top >= figure.bottom - 0.5,
        cut: value.scrollWidth > value.clientWidth,
        overflow: note.right > column.right + 0.5,
      };
    });
    expect(after).toBe(true);
    expect(cut).toBe(false);
    expect(overflow).toBe(false);
  }
});
