import { expect, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Comment } from "../app/lib/data";
import { seedProjects } from "../scripts/seed-data";
import {
  commentCounts,
  commentHome,
  discussionThreads,
} from "../app/lib/discussion";
import {
  pageOf,
  expectDropdown,
  apart,
  member,
  mutation,
  openDiscussion,
  phased,
  projectAction,
  shot,
  signIn,
  uniqueName,
  addressOf,
  seedPath,
  test,
} from "./support";

const project = seedProjects[0];

/**
 * A project's timeline with its events named, as its embed draws it, in a
 * page of its own as wide as the project panel's line. The panel's own
 * line names its phases alone, its events dots.
 */
async function namedTimeline(page: Page, id: string) {
  const embed = await page.context().newPage();
  await embed.setViewportSize({ width: 465, height: 800 });
  await embed.goto(`/embed${await pageOf(id)}`);
  return embed.getByRole("list", { name: "Fase" });
}
const path = seedPath(project);

test("recent activity includes old parent conversations with new nested replies", () => {
  const base = {
    projectId: project.id,
    author: "neighbor",
    text: "Comment",
    votes: 0,
  };
  const comments: Comment[] = [
    { ...base, id: "old", date: "2026-01-01T00:00:00Z", votes: 40 },
    { ...base, id: "reply", parentId: "old", date: "2026-01-02T00:00:00Z" },
    { ...base, id: "nested", parentId: "reply", date: "2026-09-28T00:00:00Z" },
    { ...base, id: "new", date: "2026-09-27T00:00:00Z" },
    { ...base, id: "quiet", date: "2026-02-01T00:00:00Z" },
  ];
  expect(
    discussionThreads(comments, "newest", { since: "2026-09-01" }).map(
      (c) => c.id,
    ),
  ).toEqual(["new", "old"]);
  expect(discussionThreads(comments, "newest").map((c) => c.id)).toEqual([
    "new",
    "quiet",
    "old",
  ]);
  expect(discussionThreads(comments, "top")[0].id).toBe("old");
});

test("relevant sort puts threads active since the latest update first, each group by votes", () => {
  const base = { projectId: project.id, author: "neighbor", text: "Comment" };
  const comments: Comment[] = [
    { ...base, id: "old-top", date: "2026-01-01T00:00:00Z", votes: 40 },
    { ...base, id: "old-low", date: "2026-01-02T00:00:00Z", votes: 2 },
    { ...base, id: "new-low", date: "2026-09-10T00:00:00Z", votes: 1 },
    { ...base, id: "new-top", date: "2026-09-12T00:00:00Z", votes: 5 },
    {
      ...base,
      id: "revived",
      parentId: "old-low",
      date: "2026-09-11T00:00:00Z",
      votes: 0,
    },
  ];
  expect(
    discussionThreads(comments, "relevant", { latest: "2026-09-01" }).map(
      (c) => c.id,
    ),
  ).toEqual(["new-top", "old-low", "new-low", "old-top"]);
});

test("a thread lives where its first comment was written, its replies with it", () => {
  const base = {
    projectId: project.id,
    author: "neighbor",
    text: "Comment",
    votes: 0,
    date: "2026-09-01T00:00:00Z",
  };
  const comments: Comment[] = [
    { ...base, id: "general" },
    { ...base, id: "under", updateId: "u1" },
    // A reply's own reference never moves it out of its thread.
    { ...base, id: "reply", parentId: "under", updateId: "u2" },
    { ...base, id: "nested", parentId: "reply" },
    { ...base, id: "gone", parentId: "under", deleted: true },
    { ...base, id: "elsewhere", updateId: "u2" },
  ];
  expect(discussionThreads(comments, "newest").map((c) => c.id)).toEqual([
    "general",
  ]);
  expect(
    discussionThreads(comments, "newest", { updateId: "u1" }).map((c) => c.id),
  ).toEqual(["under"]);
  expect(commentHome(comments, "nested")).toBe("u1");
  expect(commentHome(comments, "general")).toBe("");
  expect(commentHome(comments, "missing")).toBeUndefined();
  expect(Object.fromEntries(commentCounts(comments))).toEqual({
    "": 1,
    u1: 3,
    u2: 1,
  });
});

test("comments load per project or per author; an unchanged read comes back empty", async ({
  request,
}) => {
  const { comments } = await (
    await request.get(`/api/comments?project=${project.id}`)
  ).json();
  expect(comments.length).toBeGreaterThan(0);
  expect(comments.every((c: Comment) => c.projectId === project.id)).toBe(true);
  // Nobody else writes as a new author, so the read stays unchanged.
  const url = `/api/comments?author=${uniqueName()}`;
  const first = await request.get(url);
  expect(await first.json()).toEqual({ comments: [] });
  const again = await request.get(url, {
    headers: { "If-None-Match": first.headers().etag },
  });
  expect(again.status()).toBe(304);
  expect((await request.get("/api/comments")).status()).toBe(400);
});

test("project discussion accepts no update, validates references, and preserves legacy comments", async ({
  request,
}) => {
  const person = await member({ username: uniqueName() });
  const text = `Overall ${randomUUID()}`;
  const response = await mutation(
    request,
    "/api/community",
    { action: "comment", projectId: project.id, text },
    person,
  );
  expect(response.ok()).toBe(true);
  const data = await response.json();
  const root = data.comments.find((c: Comment) => c.text === text);
  expect(root.updateId).toBeUndefined();
  expect(
    data.comments.find((c: Comment) => c.id === "c7").updateId,
  ).toBeUndefined();
  expect(data.comments.find((c: Comment) => c.id === "c4").updateId).toBe(
    "u-fasader",
  );
  const reply = await mutation(
    request,
    "/api/community",
    {
      action: "comment",
      projectId: project.id,
      parentId: root.id,
      updateId: "u-byrom",
      text: "A new milestone is relevant to this conversation",
    },
    person,
  );
  expect(reply.ok()).toBe(true);
  // A reply stays in its thread, whatever update it names.
  expect(
    (await reply.json()).comments.find((c: Comment) => c.parentId === root.id)
      .updateId,
  ).toBeUndefined();
  expect(
    (
      await mutation(
        request,
        "/api/community",
        {
          action: "comment",
          projectId: seedProjects[1].id,
          parentId: root.id,
          text: "Wrong project",
        },
        person,
      )
    ).status(),
  ).toBe(400);
  expect(
    (
      await mutation(
        request,
        "/api/community",
        {
          action: "comment",
          projectId: project.id,
          updateId: "missing",
          text: "Wrong context",
        },
        person,
      )
    ).status(),
  ).toBe(400);
});

test("comments under an update stay there, the discussion pointing to the newest update's, and drafts are kept", async ({
  page,
  context,
}) => {
  await signIn(context, await member({ username: uniqueName() }));
  await page.goto(path);
  await openDiscussion(page);
  const discussion = page.getByRole("region", {
    name: "Kommentarer",
    exact: true,
  });
  await expect(discussion.locator('[data-comment-id="c1"]')).toBeVisible();
  await expect(discussion.locator('[data-comment-id="c7"]')).toBeVisible();
  // c3 lives under the newest update, c4 under an older one.
  await expect(discussion.locator('[data-comment-id="c3"]')).toHaveCount(0);
  await expect(discussion.locator('[data-comment-id="c4"]')).toHaveCount(0);
  const notice = discussion.locator("[data-latest-comments]");
  // Other specs comment there too, so the count is read, not assumed.
  await expect(notice).toHaveText(
    /^\d+ kommentar(er)? under nyeste oppdatering$/,
  );
  const before = parseInt((await notice.textContent())!);
  await notice.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  await shot(page, "latest-comments-notice");
  const composer = page.getByRole("textbox", { name: "Kommenter prosjektet" });
  const draft = `Whole project ${randomUUID()}`;
  await composer.fill(draft);
  await page.getByRole("button", { name: /^Oppdateringer/ }).click();
  const timeline = page.getByRole("region", {
    name: "Prosjektoppdateringer",
    exact: true,
  });
  const entry = timeline.locator("#update-u-byrom");
  const toggle = entry.locator("[data-comments-toggle]");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const section = entry.getByRole("region", {
    name: "Kommentarer til oppdateringen",
    exact: true,
  });
  await expect(section).toBeVisible();
  await expect(section.locator('[data-comment-id="c3"]')).toBeVisible();
  await expect(section.locator('[data-comment-id="c1"]')).toHaveCount(0);
  await expect(section.locator('[data-comment-id="c4"]')).toHaveCount(0);
  const text = `About byrom ${randomUUID()}`;
  await section
    .getByRole("textbox", { name: "Kommenter oppdateringen", exact: true })
    .fill(text);
  await section
    .getByRole("button", { name: "Send kommentar", exact: true })
    .click();
  await expect(section.getByText(text, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Kommentarer/ }).click();
  await expect(composer).toHaveValue(draft);
  await expect(discussion.getByText(text, { exact: true })).toHaveCount(0);
  await expect
    .poll(async () => parseInt((await notice.textContent())!))
    .toBeGreaterThan(before);
  await page.reload();
  await openDiscussion(page);
  await expect(discussion.getByText(text, { exact: true })).toHaveCount(0);
  // The notice opens the update with its comments unfolded.
  await notice.click();
  await expect(entry).toHaveAttribute("data-highlighted", "true");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(section.getByText(text, { exact: true })).toBeVisible();
});

test("moderators set a project's phase, dates and milestones on its timeline, with or without Foreslått", async ({
  page,
  context,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "timeline-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const fresh = {
    ...apart(project),
    id,
    title: "Test av tidslinjen",
    ...phased({ status: "planned", year: "", phaseDates: { proposed: "2018", planned: "2020" } }),
    updates: [],
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: fresh, create: true },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  await signIn(context, moderator);
  await page.goto(`${await addressOf(id)}`);
  await projectAction(page, "Rediger prosjekt");
  const timeline = page.locator('[data-field="timeline"]');
  const editor = timeline.getByRole("list", { name: "Tidslinje" });
  // The timeline is its own editor: each date is typed where it shows.
  await expect(
    timeline.getByRole("textbox", { name: "Foreslått dato" }),
  ).toHaveValue("2018");
  await expect(
    timeline.getByRole("textbox", { name: "Planstart" }),
  ).toHaveValue("2020");
  await expect(timeline.getByRole("radio", { name: "Planlegges" })).toBeChecked();
  // "Nå" over a step makes it the phase the project is in.
  await timeline.getByRole("radio", { name: "Under bygging" }).check();
  await expect(editor).toHaveAttribute("data-phase-strip", "construction");
  await timeline.getByRole("textbox", { name: "Byggestart" }).fill("4.2024");
  await timeline.getByRole("textbox", { name: "Ferdigår" }).fill("2029");
  // Never a proposal: its dot takes Foreslått off the line, its date with it.
  await timeline
    .getByRole("button", { name: "Fjern Foreslått fra tidslinjen" })
    .click();
  await expect(
    timeline.getByRole("textbox", { name: "Foreslått dato" }),
  ).toHaveCount(0);
  await expect(
    timeline.getByRole("button", { name: "Legg til Foreslått" }),
  ).toBeVisible();
  // A milestone goes on the line where its date falls, named as it's added.
  await timeline.getByRole("button", { name: "Legg til hendelse" }).click();
  await expect(
    timeline.getByRole("textbox", { name: "Hendelse", exact: true }),
  ).toBeFocused();
  await page.keyboard.type("Plan vedtatt");
  await timeline
    .getByRole("textbox", { name: "Dato for Plan vedtatt" })
    .fill("6.2022");
  // One too close to Byggestart to sit beside it hangs below, by a leader.
  await timeline.getByRole("button", { name: "Legg til hendelse" }).click();
  await page.keyboard.type("Anbud");
  await timeline
    .getByRole("textbox", { name: "Dato for Anbud" })
    .fill("3.2024");
  await expect(editor.locator("[data-milestone-leader]").first()).toBeVisible();
  // Pressing the line adds one there, dated where it's pressed.
  await editor.locator('[data-add-milestone="construction"]').click();
  await expect(
    timeline
      .getByRole("textbox", { name: "Hendelse", exact: true })
      .and(page.locator('[value=""]')),
  ).toBeFocused();
  await expect(
    timeline.getByRole("textbox", { name: "Dato for hendelsen" }),
  ).toHaveValue(/^\d{1,2}\.202[4-9]$/);
  await timeline
    .getByRole("button", { name: "Fjern hendelsen fra tidslinjen" })
    .click();
  await expect(editor.locator("[data-milestone]")).toHaveCount(2);
  await shot(page, "timeline-editor");
  const bar = page.getByRole("region", { name: "Redigering", exact: true });
  await expect(bar).toContainText("1 endring");
  await bar.getByRole("button", { name: "1 endring", exact: true }).click();
  await expect(bar).toContainText("Uten Foreslått");
  await expect(bar).toContainText("Plan vedtatt juni 2022");
  await bar.getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(bar).toHaveCount(0);
  const phases = page
    .locator("[data-project-meta]")
    .getByRole("list", { name: "Fase" });
  await expect(phases.getByRole("listitem")).toHaveText([
    /^Planstart, 2020/,
    /^Byggestart, apr. 2024/,
    "Ferdig, 2029",
  ]);
  // Events are dots on the panel's line, named under the pointer and
  // pressed for their entries.
  await expect(phases.locator("[data-milestone-label]")).toHaveCount(0);
  await expect(
    phases.getByRole("button", { name: "Plan vedtatt · juni 2022" }),
  ).toBeVisible();
  await expect(
    phases.getByRole("button", { name: "Anbud · mars 2024" }),
  ).toBeVisible();
  await phases.scrollIntoViewIfNeeded();
  await shot(page, "timeline-milestones");
  // Named, as the embed names them: Plan vedtatt sits by its dot; Anbud,
  // crowded, hangs below it.
  const named = await namedTimeline(page, id);
  await expect(named.locator("[data-milestone]")).toHaveText([
    "Plan vedtatt, juni 2022",
    "Anbud, mars 2024",
  ]);
  const top = (name: string) =>
    named
      .locator("[data-milestone-label]", { hasText: name })
      .evaluate((element) => element.getBoundingClientRect().top);
  const stepTop = await named
    .locator("[data-step-label]")
    .first()
    .evaluate((element) => element.getBoundingClientRect().top);
  expect(await top("Plan vedtatt")).toBeCloseTo(stepTop, 0);
  expect(await top("Anbud")).toBeGreaterThan(stepTop + 20);
  await expect(named.locator("[data-milestone-leader]").first()).toBeVisible();
  await named.page().close();
  // Back on the line, it's the first step again.
  await projectAction(page, "Rediger prosjekt");
  await timeline.getByRole("button", { name: "Legg til Foreslått" }).click();
  await expect(editor.getByRole("listitem").first()).toHaveAttribute(
    "data-phase",
    "proposed",
  );
  // Taking off the step it's in undoes it: "Nå" goes back to the one before.
  await timeline.getByRole("radio", { name: "Planlegges" }).check();
  await timeline
    .getByRole("button", { name: "Fjern Planlegges fra tidslinjen" })
    .click();
  await expect(timeline.getByRole("radio", { name: "Foreslått" })).toBeChecked();
  await expect(
    timeline.getByRole("button", { name: "Legg til Planlegges" }),
  ).toBeVisible();
  await timeline.getByRole("radio", { name: "Under bygging" }).check();
  // Any step can come off, Byggestart too (a project never built), but the last.
  await expect(
    timeline.getByRole("button", {
      name: "Fjern Under bygging fra tidslinjen",
    }),
  ).toBeVisible();
  // A milestone comes off by its dot too.
  await timeline
    .getByRole("button", { name: "Fjern Anbud fra tidslinjen" })
    .click();
  // Never done: no Ferdig, and the line runs off the end, fading.
  await timeline
    .getByRole("button", { name: "Fjern Ferdig fra tidslinjen" })
    .click();
  await expect(
    editor.locator("[data-phase=construction] [data-phase-tail]"),
  ).toBeVisible();
  await bar.getByRole("button", { name: "1 endring", exact: true }).click();
  await expect(bar).toContainText("Uten Planlegges og Ferdig");
  await bar.getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(phases.getByRole("listitem")).toHaveText([
    /^Foreslått/,
    "Byggestart, apr. 2024",
  ]);
  // The one event left, a dot on the line, named under the pointer.
  await expect(phases.locator("[data-milestone]")).toHaveCount(1);
  await expect(
    phases.getByRole("button", { name: "Plan vedtatt · juni 2022" }),
  ).toBeVisible();
  await expect(phases).toHaveAttribute("data-phase-strip", "construction");
});

test("a project planned, set aside and taken up again: its timeline steps back and on, and reads so everywhere", async ({
  page,
  context,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "timeline-shelf-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const fresh = {
    ...apart(project),
    id,
    title: "Satt på vent",
    ...phased({
      status: "planned",
      year: "2030",
      phaseDates: { proposed: "2018", planned: "2020", construction: "2026" },
    }),
    updates: [],
  };
  const created = await mutation(
    request,
    "/api/community",
    { action: "project", project: fresh, create: true },
    moderator,
  );
  expect(created.ok(), await created.text()).toBe(true);
  await signIn(context, moderator);
  await page.goto(`${await addressOf(id)}`);
  const phases = page
    .locator("[data-project-meta]")
    .getByRole("list", { name: "Fase" });
  const bar = page.getByRole("region", { name: "Redigering", exact: true });
  const timeline = page.locator('[data-field="timeline"]');
  const editor = timeline.getByRole("list", { name: "Tidslinje" });

  // Set aside: a proposal again, dated as typed, with nothing ahead of it.
  await projectAction(page, "Rediger prosjekt");
  await timeline.getByRole("button", { name: "Lagt på is", exact: true }).click();
  await expect(
    timeline.getByRole("textbox", { name: "Dato for lagt på is", exact: true }),
  ).toBeFocused();
  await page.keyboard.type("3.2023");
  await expect(timeline.getByRole("radio", { name: "Lagt på is" })).toBeChecked();
  await expect(editor.locator("[data-step]")).toHaveCount(3);
  await expect(editor.locator("[data-phase-tail]")).toBeVisible();
  // What it lacks to go on waits below, as its phases.
  for (const name of ["Planlegges", "Under bygging", "Ferdig"])
    await expect(timeline.getByRole("button", { name: `Legg til ${name}` })).toBeVisible();
  await expect(
    timeline.getByRole("button", { name: "Lagt på is", exact: true }),
  ).toHaveCount(0);
  await bar.getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(bar).toHaveCount(0);
  await expect(phases.getByRole("listitem")).toHaveText([
    "Foreslått, 2018",
    "Planstart, 2020",
    "Lagt på is, mars 2023",
  ]);
  await expect(phases).toHaveAttribute("data-phase-strip", "proposed");
  await expect(page.locator("[data-shelved]").first()).toBeVisible();
  await shot(page, "timeline-shelved");

  // Taken up again: planned anew from 2025, due in 2032.
  await projectAction(page, "Rediger prosjekt");
  await timeline.getByRole("button", { name: "Legg til Planlegges" }).click();
  await expect(timeline.getByRole("textbox", { name: "Ny planstart", exact: true })).toBeFocused();
  await page.keyboard.type("2025");
  await timeline.getByRole("radio", { name: "Planlegges på nytt" }).check();
  await timeline.getByRole("button", { name: "Legg til Ferdig" }).click();
  await page.keyboard.type("2032");
  // Under "Kilder og detaljer", a step put at the end is made Byggestart
  // (the one planned before went when it was set aside) and moved in
  // before Ferdig.
  await timeline.getByRole("button", { name: "Kilder og detaljer" }).click();
  await timeline.getByRole("button", { name: "Legg til fase" }).click();
  const details = timeline.locator("[data-step-details]");
  await details.last().getByRole("combobox").selectOption("construction");
  await details
    .last()
    .getByRole("button", { name: "Flytt Under bygging tidligere" })
    .click();
  await expect(details.nth(4)).toContainText("Byggestart");
  await timeline.getByRole("textbox", { name: "Byggestart", exact: true }).fill("2028");
  await bar.getByRole("button", { name: /^\d+ endring/ }).click();
  await expect(bar).toContainText(
    "Foreslått 2018 → Planstart 2020 → Lagt på is mars 2023 → Ny planstart 2025 → Byggestart 2028 → Ferdig 2032",
  );
  await bar.getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(bar).toHaveCount(0);
  await expect(phases.getByRole("listitem")).toHaveText([
    "Foreslått, 2018",
    "Planstart, 2020",
    "Lagt på is, mars 2023",
    "Ny planstart, 2025",
    "Byggestart, 2028",
    // Due in 2030 before it was set aside: its history says so.
    "Ferdig, 2032 (først 2030)",
  ]);
  await expect(phases.locator("[aria-current=step]")).toContainText("Ny planstart");
  await expect(phases).toHaveAttribute("data-phase-strip", "planned");
  await expect(page.locator("[data-project-meta]")).toContainText("2032");
  // Oppdateringer tells each step it took, newest first; those ahead are
  // the line's.
  const entries = page.locator("#project-panel-updates article[data-entry=phase]");
  await expect(entries.locator("h3")).toHaveText([
    "2025 · Ny planstart",
    "mars 2023 · Lagt på is",
    "2020 · Planstart",
    "2018 · Foreslått",
  ]);
  await shot(page, "timeline-taken-up-again");
});

test("Nå stands at the latest event that has happened, or where a moderator puts it, and the line is passed only that far", async ({
  page,
  context,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "timeline-now-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const fresh = {
    ...apart(project),
    id,
    title: "Test av Nå",
    ...phased({ status: "construction", year: "2040", phaseDates: { planned: "2020", construction: "2024-01" } }),
    updates: [
      { id: "now-dig", title: "Graving", date: "2024-06" },
      { id: "now-tunnel", title: "Gjennomslag", date: "2025-01" },
    ],
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: fresh, create: true },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  await signIn(context, moderator);
  await page.goto(`${await addressOf(id)}`);
  const strip = page
    .locator("[data-project-meta]")
    .locator("[data-phase=construction] [data-phase-reached]");
  const passed = async () =>
    Number(await strip.getAttribute("data-phase-reached"));
  const following = await passed();
  await projectAction(page, "Rediger prosjekt");
  const timeline = page.locator('[data-field="timeline"]');
  // By default, over the latest event that has happened.
  await expect(
    timeline.getByRole("radio", { name: "Nå: Gjennomslag" }),
  ).toBeChecked();
  await expect(
    timeline.getByRole("radio", { name: "Under bygging" }),
  ).not.toBeChecked();
  // Put back on an earlier one, the line is passed as far as that and no further.
  await timeline.getByRole("radio", { name: "Nå: Graving" }).check();
  const bar = page.getByRole("region", { name: "Redigering", exact: true });
  await expect(bar).toContainText("1 endring");
  await bar.getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(bar).toHaveCount(0);
  await expect.poll(passed).toBeLessThan(following);
  await expect(
    page.locator("[data-project-meta] [data-phase-progress]"),
  ).toHaveAttribute("data-phase-progress", "0.000");
  const data = await (await request.get("/api/community")).json();
  expect(
    data.projects.find((item: { id: string }) => item.id === id).nowAt,
  ).toBe("now-dig");
  // On the phase itself, the line stops at its start.
  await projectAction(page, "Rediger prosjekt");
  await expect(
    timeline.getByRole("radio", { name: "Nå: Graving" }),
  ).toBeChecked();
  await timeline.getByRole("radio", { name: "Under bygging" }).check();
  await expect(
    timeline.locator("[data-phase=construction] [data-phase-reached]"),
  ).toHaveCount(0);
});

test("the timeline's line is passed as far as the latest event that has happened, and leaders break behind every label", async ({
  page,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "timeline-line-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const fresh = {
    ...apart(project),
    id,
    title: "Hendelser etter planstart",
    // No Byggestart, so the stretch under way has no fill of its own.
    ...phased({ status: "planned", year: "2031", phaseDates: { proposed: "2018", planned: "2020" } }),
    updates: [
      { id: "vedtatt", title: "Plan vedtatt", date: "2022-06" },
      { id: "anbud", title: "Anbud", date: "2022-09" },
      { id: "kontrakt", title: "Kontrakt", date: "2023-01" },
      { id: "senere", title: "Senere", date: "2099" },
    ],
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: fresh, create: true },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  // Its events named, as the embed draws them.
  const phases = await namedTimeline(page, id);
  // Passed up to Kontrakt, partway along the stretch from Planstart.
  const reached = Number(
    await phases
      .locator('[data-phase="planned"] [data-phase-reached]')
      .getAttribute("data-phase-reached"),
  );
  expect(reached).toBeGreaterThan(0);
  expect(reached).toBeLessThan(1);
  await expect(
    phases.locator('[data-phase="construction"] [data-phase-reached]'),
  ).toHaveCount(0);
  // No leader crosses a label, whichever was placed first.
  await expect(phases.locator("[data-milestone-leader]").first()).toBeVisible();
  expect(await leaderCrossings(phases)).toBe(0);
});

/**
 * How many leaders cross the text of a label's line, a name or a date:
 * passing beside a line's text, inside the label's box, is fine.
 */
function leaderCrossings(phases: Locator) {
  return phases.evaluate((list) => {
    const range = document.createRange();
    const lines = [
      ...list.querySelectorAll("[data-step-label], [data-milestone-label]"),
    ]
      // An event with no room to be named keeps its label unseen.
      .filter((label) => getComputedStyle(label).visibility !== "hidden")
      .flatMap((label) =>
        [...label.children].map((child) => {
          const own = child.getBoundingClientRect();
          range.selectNodeContents(child);
          const text = range.getBoundingClientRect();
          return {
            left: Math.max(text.left, own.left),
            right: Math.min(text.right, own.right),
            top: own.top,
            bottom: own.bottom,
          };
        }),
      );
    return [...list.querySelectorAll("[data-milestone-leader]")].filter(
      (leader) => {
        const line = leader.getBoundingClientRect();
        return lines.some(
          (text) =>
            line.left < text.right &&
            line.right > text.left &&
            line.top < text.bottom &&
            line.bottom > text.top,
        );
      },
    ).length;
  });
}

test("a leader hides behind only the line of a label it would cross, a name, and shows beside a shorter date", async ({
  page,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "timeline-leader-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const fresh = {
    ...apart(project),
    id,
    title: "Leder forbi datoen",
    ...phased({ status: "planned", year: "2034", phaseDates: { planned: "2018", construction: "2032" } }),
    updates: [
      {
        id: "kontrakt",
        title: "Kontrakt for hele utbyggingen signert",
        date: "2033-01",
      },
    ],
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: fresh, create: true },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  // Its events named, as the embed draws them.
  const phases = await namedTimeline(page, id);
  // Too wide to sit beside Byggestart, it hangs below, its leader passing
  // "Byggestart" but not "2032".
  const leaders = phases.locator(
    '[data-milestone="kontrakt"] [data-milestone-leader]',
  );
  await expect(leaders.first()).toBeVisible();
  const date = await phases
    .locator('[data-phase="construction"] [data-step-label] > :last-child')
    .boundingBox();
  const beside = await leaders.evaluateAll(
    (segments, date) =>
      segments.some((segment) => {
        const box = segment.getBoundingClientRect();
        const middle = date!.y + date!.height / 2;
        return box.top < middle && box.bottom > middle;
      }),
    date,
  );
  expect(beside).toBe(true);
  expect(await leaderCrossings(phases)).toBe(0);
});

test("on a crowded timeline, what has happened stays before a phase not yet reached, and the most important events are named in two rows at most", async ({
  page,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "timeline-crowded-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const months = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"];
  const fresh = {
    ...apart(project),
    id,
    title: "Mange hendelser",
    // Byggestart long overdue: everything since happened while planning.
    ...phased({ status: "planned", year: "2016", phaseDates: { planned: "2010", construction: "2012" } }),
    updates: [
      ...months.map((month) => ({
        id: `hendelse-${month}`,
        title: `Møte nummer ${month}`,
        date: `2013-${month}`,
      })),
      { id: "vedtatt", title: "Plan vedtatt", date: "2013-11" },
      { id: "siste", title: "Siste nytt", date: "2014-06" },
    ],
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: fresh, create: true },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  // Its events named, as the embed draws them.
  const phases = await namedTimeline(page, id);
  await expect(
    phases.locator('[data-phase="planned"] [data-milestone-dot]'),
  ).toHaveCount(12);
  await expect(
    phases.locator('[data-phase="construction"] [data-milestone-dot]'),
  ).toHaveCount(0);
  // The latest is named, beside the phases or one row below; the rest wait
  // as dots, named under the pointer.
  const named = phases.locator("[data-milestone-label]:visible");
  await expect(named.filter({ hasText: "Siste nytt" })).toHaveCount(1);
  const tops = await phases.evaluate((list) => [
    ...new Set(
      [...list.querySelectorAll("[data-step-label], [data-milestone-label]")]
        .filter((label) => getComputedStyle(label).visibility !== "hidden")
        .map((label) => Math.round(label.getBoundingClientRect().top)),
    ),
  ]);
  expect(tops.length).toBeLessThanOrEqual(2);
  expect(await named.count()).toBeLessThan(12);
  await expect(
    phases.locator('[data-tooltip^="Møte nummer"]').first(),
  ).toBeAttached();
});

test("Oppdateringer tells the timeline's events and the phases reached, the next one first, and the line opens each", async ({
  page,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "timeline-entries-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const fresh = {
    ...apart(project),
    id,
    title: "Hendelser i oppdateringene",
    ...phased({ status: "construction", year: "2099", phaseDates: { planned: "2020", construction: "2024-04" } }),
    updates: [
      { id: "vedtatt", title: "Plan vedtatt", date: "2022-06" },
      {
        id: "post",
        title: "Spaden i jorda",
        body: "Arbeidet er i gang.",
        date: "2024-05-02T10:00:00",
      },
      {
        id: "fersk",
        title: "Første tunnel er ferdig",
        body: "Gjennombrudd.",
        date: new Date(Date.now() - 3.5 * 86_400_000).toISOString(),
      },
      {
        id: "post-2",
        title: "Riggen er på plass",
        body: "Brakkene står.",
        date: "2024-05-09T10:00:00",
      },
      { id: "apning", title: "Første del åpner", date: "2098-05" },
      { id: "senere", title: "Siste del åpner", date: "2098-09" },
    ],
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: fresh, create: true },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  await page.goto(`${await addressOf(id)}`);
  const panel = page.locator("#project-panel-updates");
  const entries = panel.locator("article");
  // What's next comes once the reader's clock is known: a ready sign too.
  await expect(entries.first()).toHaveAttribute("data-upcoming", "true");
  await expect(entries.first().locator("p").first()).toHaveText(
    /^mai 2098( · Kommenter)?$/,
  );
  // A recent post says how long ago, its date under the pointer.
  const recent = panel.locator("#update-fersk time");
  await expect(recent).toHaveText("for 3 dager siden");
  await expect(recent).toHaveAttribute("data-tooltip", /\d{4}$/);
  await expect(recent).toHaveCSS("user-select", "none");
  // Posts and events newest first, the phases reached among them as one
  // line each, its date and name; a phase nothing dates last. Later events
  // and Ferdig wait on the line alone.
  await expect(entries.locator("h3")).toHaveText([
    "Første del åpner",
    "Første tunnel er ferdig",
    "Riggen er på plass",
    "Spaden i jorda",
    "apr. 2024 · Byggestart",
    "Plan vedtatt",
    "2020 · Planstart",
    "Foreslått",
  ]);
  await expect(panel.locator("#update-phase-construction")).toContainText(
    "apr. 2024",
  );
  await shot(page, "timeline-entries");
  const phases = page
    .locator("[data-project-meta]")
    .getByRole("list", { name: "Fase" });
  // Every entry but Foreslått, which no date names on the line.
  await expect(phases.locator("[data-opens]")).toHaveCount(7);
  // Posts a week apart, on a line of decades, each still show a dot.
  const dotX = (id: string) =>
    phases.locator(`[data-milestone-dot="${id}"]`).evaluate((dot) => {
      const box = dot.getBoundingClientRect();
      return (box.left + box.right) / 2;
    });
  await expect
    .poll(async () => Math.abs((await dotX("post-2")) - (await dotX("post"))))
    .toBeGreaterThanOrEqual(8);
  // The fill under way reaches the dot of the latest that has happened,
  // wherever it was moved aside to.
  await expect
    .poll(
      async () =>
        (await phases
          .locator("[data-phase-progress]")
          .evaluate((fill) => fill.getBoundingClientRect().right)) -
        (await dotX("fersk")),
    )
    .toBeGreaterThanOrEqual(-0.5);
  await expect(
    phases.locator('[data-milestone-dot="senere"]'),
  ).not.toHaveAttribute("data-opens");
  // From the other tab, a step or an event on the line opens its entry.
  await page
    .locator("#project-sections")
    .getByRole("button", { name: "Kommentarer" })
    .click();
  await expect(panel).toBeHidden();
  await phases.getByRole("button", { name: /^Plan vedtatt/ }).click();
  await expect(panel).toBeVisible();
  await expect(panel.locator("#update-vedtatt")).toHaveAttribute(
    "data-highlighted",
    "true",
  );
  await expect(panel.locator("#update-vedtatt")).toBeInViewport();
  // A step's dot opens it too, underlining its name under the pointer.
  const step = phases.locator('[data-phase="construction"]');
  await step.locator("button[aria-hidden]").first().hover();
  await expect(step.locator("[data-step-label] [data-name]")).toHaveCSS(
    "text-decoration-line",
    "underline",
  );
  await step.locator("button[aria-hidden]").first().click();
  await expect(panel.locator("#update-phase-construction")).toHaveAttribute(
    "data-highlighted",
    "true",
  );
});

test("on desktop the drawing takes the map area, its tools over it", async ({
  page,
  context,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "drawing-moderator@example.test",
  });
  await signIn(context, moderator);
  await page.goto(path);
  await projectAction(page, "Rediger prosjekt");
  const surface = page.locator("[data-draw-surface-map]");
  const points = project.geometry.length;
  await expect(surface.locator(".draw-vertex")).toHaveCount(points);
  expect((await surface.boundingBox())!.width).toBeGreaterThan(600);
  const tools = surface.getByRole("toolbar", { name: "Tegneverktøy" });
  await expect(tools.getByRole("button", { name: "Område" })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Angre" })).toBeDisabled();
  // Clearing everything is a button of its own, beside the band.
  await expect(
    tools.getByRole("button", { name: "Fjern alle punkter" }),
  ).toHaveCount(0);
  await expect(
    surface
      .locator("[data-draw-clear]")
      .getByRole("button", { name: "Fjern alle punkter" }),
  ).toBeEnabled();
  await expect(tools).toContainText(`${points} punkter`);
  // No small map, nor a control to enlarge it, in the panel.
  const field = page.locator('[data-field="geometry"]');
  await expect(field.locator(".leaflet-container")).toHaveCount(0);
  await expect(
    field.getByRole("button", { name: "Forstørr kartet" }),
  ).toHaveCount(0);
});

test("moderators edit the reference page and publish sourced updates without new comment sections", async ({
  page,
  context,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "discussion-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const fresh = {
    ...apart(project),
    id,
    title: "Test av prosjektkunnskap",
    updates: [],
    website: "https://example.org/project",
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: fresh, create: true },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  await signIn(context, moderator);
  await page.goto(`${await addressOf(id)}`);
  await expect(
    page.getByRole("heading", { name: "Ingen kommentarer ennå" }),
  ).toBeVisible();
  // Edit mode: everything is editable in place, and changes are marked and
  // counted in the dock, which lists them on request.
  await projectAction(page, "Rediger prosjekt");
  const bar = page.getByRole("region", { name: "Redigering", exact: true });
  await expect(bar).toContainText("Ingen endringer");
  await page
    .getByRole("textbox", { name: "Prosjektnavn", exact: true })
    .fill("Omdøpt prosjekt");
  await page
    .getByRole("textbox", { name: "Beskrivelse", exact: true })
    .fill("En varig beskrivelse av prosjektet.");
  await page
    .getByRole("textbox", { name: "Prosjektlenke", exact: true })
    .fill("https://example.org/details");
  await page
    .getByRole("radiogroup", { name: "Status", exact: true })
    .getByRole("radio", { name: "Ferdig", exact: true })
    .check();
  await expect(bar).toContainText("4 endringer");
  await page
    .getByRole("button", { name: "Tilbakestill tidslinje", exact: true })
    .first()
    .click();
  await expect(bar).toContainText("3 endringer");
  // Editing draws on OpenStreetMap's map, which shows lines under construction.
  await expect(
    page.locator("[data-map-style]", { has: page.locator(".draw-vertex") }),
  ).toHaveAttribute("data-map-style", "osm");
  // A point dragged on the map counts as a change to the outline.
  const vertex = page.locator(".draw-vertex").first();
  await page
    .getByRole("region", { name: "Tegn prosjektområdet på kartet" })
    .scrollIntoViewIfNeeded();
  const box = (await vertex.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 30, { steps: 5 });
  await page.mouse.up();
  await expect(bar).toContainText("4 endringer");
  await page.getByRole("button", { name: "Angre", exact: true }).click();
  await expect(bar).toContainText("3 endringer");
  // An area fills between its points; a route is only its line.
  const outline = page.locator("path.draw-shape").first();
  await expect(outline).not.toHaveCSS("fill", "none");
  await page.getByRole("button", { name: "Trasé", exact: true }).click();
  await expect(outline).toHaveCSS("fill", "none");
  // A point clicked is picked, to draw on from; Escape lets it go.
  const vertices = page.locator(".draw-vertex");
  await vertices.first().click();
  await expect(vertices.first()).toHaveClass(/draw-vertex-picked/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".draw-vertex-picked")).toHaveCount(0);
  await page.getByRole("button", { name: "Område", exact: true }).click();
  await expect(outline).not.toHaveCSS("fill", "none");
  await expect(bar).toContainText("3 endringer");
  // Clearing the outline asks first, with keeping it as the default.
  await page
    .getByRole("button", { name: "Fjern alle punkter", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Behold", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Fjern alle punkter", exact: true }),
  ).toBeFocused();
  await expect(bar).toContainText("3 endringer");
  // The count opens the changes, old beside new.
  await bar.getByRole("button", { name: "3 endringer", exact: true }).click();
  const review = bar.getByRole("list", { name: "Endringer", exact: true });
  await expect(review.getByRole("listitem")).toHaveCount(3);
  await expect(review).toContainText("Omdøpt prosjekt");
  await bar.getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(page.getByText("3 endringer er lagret")).toBeVisible();
  await expect(bar).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Omdøpt prosjekt", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Om prosjektet" }),
  ).toContainText("En varig beskrivelse");
  // Leaving with unsaved changes asks first; Esc doesn't close the project.
  await projectAction(page, "Rediger prosjekt");
  await page
    .getByRole("textbox", { name: "Utvikler", exact: true })
    .fill("Statsbygg");
  await page.keyboard.press("Escape");
  await expect(bar).toContainText("Forkaste 1 endring?");
  await bar.getByRole("button", { name: "Forkast", exact: true }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.locator("[data-project-post]")).toBeVisible();
  await page.getByRole("button", { name: /^Oppdateringer/ }).click();
  await page
    .getByRole("button", { name: "Skriv en oppdatering", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Overskrift", exact: true })
    .fill("Planen er vedtatt");
  await page
    .getByRole("textbox", { name: "Oppdatering", exact: true })
    .fill("En ny milepæl med en egen kilde.");
  await page
    .getByRole("textbox", { name: "Kildelenke (valgfritt)", exact: true })
    .fill("https://example.org/decision");
  await page
    .getByRole("button", { name: "Publiser oppdatering", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Kilde", exact: true }),
  ).toHaveAttribute("href", "https://example.org/decision");
  await expect(
    page.getByRole("heading", { name: "Planen er vedtatt", exact: true }),
  ).toBeVisible();
  // Moderators edit a published update in its place.
  await page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "Planen er vedtatt" }) })
    .getByRole("button", { name: "Rediger oppdatering", exact: true })
    .click();
  const editor = page.getByRole("form", { name: "Rediger Planen er vedtatt" });
  await editor
    .getByRole("textbox", { name: "Overskrift", exact: true })
    .fill("Planen er endelig vedtatt");
  await editor
    .getByRole("textbox", { name: "Oppdatering", exact: true })
    .fill("Kommunestyret stemte for.");
  await editor
    .getByRole("textbox", { name: "Kildelenke (valgfritt)", exact: true })
    .fill("https://example.org/vote");
  await editor
    .getByRole("button", { name: "Lagre oppdateringen", exact: true })
    .click();
  await expect(page.getByText("Oppdateringen er lagret")).toBeVisible();
  await expect(editor).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Planen er endelig vedtatt" }),
  ).toBeVisible();
  await expect(page.getByText("Kommunestyret stemte for.")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Kilde", exact: true }),
  ).toHaveAttribute("href", "https://example.org/vote");
  await page.getByRole("button", { name: /^Kommentarer/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Kommenter prosjektet" }),
  ).toHaveCount(1);
  await page.reload();
  await expect(
    page
      .locator("[data-project-meta]")
      .getByRole("link", { name: "Nettside", exact: true }),
  ).toHaveAttribute("href", "https://example.org/details");
  await expect(
    page.getByRole("region", { name: "Om prosjektet" }),
  ).toContainText("En varig beskrivelse");
  const invalid = await mutation(
    request,
    "/api/community",
    {
      action: "project",
      project: { ...fresh, website: "javascript:alert(1)" },
      create: false,
    },
    moderator,
  );
  expect(invalid.ok()).toBe(false);
});

test("an update nobody has commented on offers a quiet Kommenter that opens its composer", async ({
  page,
  context,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "first-comment-moderator@example.test",
  });
  const id = `test-project-${randomUUID()}`;
  const fresh = {
    ...apart(project),
    id,
    title: "Uten kommentarer",
    updates: [
      {
        id: `stille-${randomUUID()}`,
        title: "Stille oppdatering",
        body: "Ingen har sagt noe om denne ennå.",
        date: "2026-01-10T12:00:00",
      },
    ],
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", project: fresh, create: true },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  await signIn(context, await member({ username: uniqueName() }));
  await page.goto(`${await addressOf(id)}`);
  await page.getByRole("button", { name: /^Oppdateringer/ }).click();
  const timeline = page.getByRole("region", {
    name: "Prosjektoppdateringer",
    exact: true,
  });
  const entry = timeline
    .locator("article")
    .filter({ hasText: "Stille oppdatering" });
  await expect(entry.locator("[data-no-comments]")).toHaveText("Kommenter");
  await entry
    .getByRole("button", { name: "Kommenter «Stille oppdatering»" })
    .click();
  await expect(
    entry.getByRole("textbox", {
      name: "Kommenter oppdateringen",
      exact: true,
    }),
  ).toBeFocused();
  // Open, it closes as any update's comments do.
  const toggle = entry.locator("[data-comments-toggle]");
  await expect(toggle).toHaveText("Skjul kommentarer");
  await toggle.click();
  await expect(entry.locator("[data-no-comments]")).toBeVisible();
});

test("replies under an update stay in their thread there", async ({
  page,
  context,
}) => {
  await signIn(context, await member({ username: uniqueName() }));
  await page.goto(path);
  await page.getByRole("button", { name: /^Oppdateringer/ }).click();
  const entry = page.locator("#update-u-byrom");
  await entry.locator("[data-comments-toggle]").click();
  const section = entry.getByRole("region", {
    name: "Kommentarer til oppdateringen",
    exact: true,
  });
  const rootId = await section
    .locator("[data-comment-id]")
    .first()
    .getAttribute("data-comment-id");
  const first = section.locator(`[data-comment-id="${rootId}"]`);
  await first
    .getByRole("button", { name: "Svar", exact: true })
    .first()
    .click();
  const text = `Nytt perspektiv ${randomUUID()} https://example.org/source`;
  await section.getByRole("textbox", { name: /^Svar til / }).fill(text);
  await section.getByRole("button", { name: "Send svar", exact: true }).click();
  const reply = first.getByText(text, { exact: true });
  await expect(reply).toBeVisible();
  await expect(
    reply.getByRole("link", {
      name: "https://example.org/source",
      exact: true,
    }),
  ).toHaveAttribute("href", "https://example.org/source");
  await page.getByRole("button", { name: /^Kommentarer/ }).click();
  await expect(
    page
      .getByRole("region", { name: "Kommentarer", exact: true })
      .locator(`[data-comment-id="${rootId}"]`),
  ).toHaveCount(0);
});

test("on a phone, tapping a comment's name line folds its thread", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await openDiscussion(page);
  const discussion = page.getByRole("region", {
    name: "Kommentarer",
    exact: true,
  });
  const thread = discussion.locator('[data-comment-id="c1"]');
  const text = thread.getByText(/^Veldig fint at promenaden/);
  const reply = thread.locator('[data-comment-id="c2"]');
  const row = thread.locator("[data-identity-row]").first();
  await expect(reply).toBeVisible();
  await shot(page, "comment-thread-open");
  // The body keeps its own tap.
  await text.click();
  await expect(reply).toBeVisible();
  await row.locator("time").click();
  await expect(text).toBeHidden();
  await expect(reply).toBeHidden();
  await shot(page, "comment-thread-folded");
  // Out at the line's far end, past the date.
  await row.click({
    position: { x: (await row.boundingBox())!.width - 4, y: 4 },
  });
  await expect(text).toBeVisible();
  await expect(reply).toBeVisible();
});

test("a reply closes on cancel or a click elsewhere, keeping its draft only for the latter", async ({
  page,
  context,
}) => {
  await signIn(context, await member({ username: uniqueName() }));
  await page.goto(path);
  await openDiscussion(page);
  const thread = page
    .getByRole("region", { name: "Kommentarer", exact: true })
    .locator('[data-comment-id="c1"]');
  const open = thread
    .getByRole("button", { name: "Svar", exact: true })
    .first();
  const field = thread.getByRole("textbox", { name: /^Svar til / });
  await open.click();
  await field.fill("Et utkast");
  await thread.getByText(/^Veldig fint at promenaden/).click();
  await expect(field).toBeHidden();
  await open.click();
  await expect(field).toHaveValue("Et utkast");
  await thread.getByRole("button", { name: "Avbryt", exact: true }).click();
  await expect(field).toBeHidden();
  await expect(open).toBeFocused();
  await open.click();
  await expect(field).toHaveValue("");
});

test("a vote shows at once and goes back if the server refuses it", async ({
  page,
  context,
}) => {
  await signIn(context, await member({ username: uniqueName() }));
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/community", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await held;
    await route.fulfill({
      status: 500,
      json: { error: "Serveren svarte ikke." },
    });
  });
  await page.goto(path);
  await openDiscussion(page);
  const votes = page
    .getByRole("region", { name: "Kommentarer", exact: true })
    .locator('[data-comment-id="c1"]')
    .getByRole("group", { name: /^Stem på kommentaren/ })
    .first();
  const up = votes.getByRole("button", { name: /^Stem opp/ });
  const count = votes.locator("[aria-live]");
  const before = Number(await count.textContent());
  await up.click();
  await expect(up).toHaveAttribute("aria-pressed", "true");
  await expect(count).toHaveText(String(before + 1));
  await votes.getByRole("button", { name: /^Stem ned/ }).click();
  await expect(votes).toHaveAttribute("data-vote", "-1");
  await expect(count).toHaveText(String(before - 1));
  release();
  await expect(votes).toHaveAttribute("data-vote", "0");
  await expect(count).toHaveText(String(before));
  await expect(page.getByText("Serveren svarte ikke.").first()).toBeVisible();
});

/** Posts a comment as `account` and returns its id. */
async function postComment(
  request: Parameters<typeof mutation>[0],
  account: Awaited<ReturnType<typeof member>>,
  text: string,
  parentId?: string,
) {
  const response = await mutation(
    request,
    "/api/community",
    { action: "comment", projectId: project.id, text, parentId },
    account,
  );
  expect(response.ok()).toBe(true);
  const { comments } = await response.json();
  return comments.find((c: Comment) => c.text === text).id as string;
}

test("only a comment's author deletes it; one with replies stays as a placeholder until they go", async ({
  request,
}) => {
  const author = await member({ username: uniqueName() });
  const other = await member({ username: uniqueName() });
  const root = await postComment(request, author, `Slett meg ${randomUUID()}`);
  const reply = await postComment(request, other, `Svar ${randomUUID()}`, root);
  const remove = (commentId: string, account: typeof author) =>
    mutation(
      request,
      "/api/community",
      { action: "delete-comment", commentId },
      account,
    );
  expect((await remove(root, other)).status()).toBe(403);
  expect(
    (
      await mutation(request, "/api/community", {
        action: "delete-comment",
        commentId: root,
      })
    ).status(),
  ).toBe(401);
  const deleted = await remove(root, author);
  expect(deleted.ok()).toBe(true);
  const { comments } = await deleted.json();
  expect(comments.find((c: Comment) => c.id === root)).toMatchObject({
    deleted: true,
    author: "",
    text: "",
  });
  expect(comments.find((c: Comment) => c.id === reply).parentId).toBe(root);
  // Gone from its author's profile, and deleted only once.
  const own = await (
    await request.get(`/api/comments?author=${author.username}`)
  ).json();
  expect(own.comments).toEqual([]);
  expect((await remove(root, author)).status()).toBe(404);
  // The last reply going takes the placeholder with it.
  const last = await (await remove(reply, other)).json();
  expect(
    last.comments.some((c: Comment) => c.id === root || c.id === reply),
  ).toBe(false);
});

test("the menu on your own comment deletes it, from a dropdown or a phone's sheet", async ({
  page,
  context,
  request,
}) => {
  const author = await member({ username: uniqueName() });
  const other = await member({ username: uniqueName() });
  await signIn(context, author);
  const withReply = await postComment(
    request,
    author,
    `Med svar ${randomUUID()}`,
  );
  const replyText = `Svar ${randomUUID()}`;
  await postComment(request, other, replyText, withReply);
  const alone = await postComment(request, author, `Alene ${randomUUID()}`);
  await page.goto(path);
  await openDiscussion(page);
  const discussion = page.getByRole("region", {
    name: "Kommentarer",
    exact: true,
  });
  // Only your own comments have the menu.
  await expect(
    discussion
      .locator('[data-comment-id="c1"]')
      .first()
      .locator("[data-comment-menu]")
      .first(),
  ).toHaveCount(0);
  const thread = discussion.locator(`[data-comment-id="${withReply}"]`);
  const menu = thread
    .getByRole("button", { name: "Valg for kommentaren" })
    .first();
  await menu.click();
  await expect(page.getByRole("menuitem", { name: "Slett" })).toBeVisible();
  await shot(page, "comment-menu");
  await page.getByRole("menuitem", { name: "Slett" }).click();
  const confirm = page.getByRole("dialog", { name: "Slette kommentaren?" });
  await expect(confirm.getByText("Svarene blir stående.")).toBeVisible();
  await shot(page, "comment-delete-confirm");
  await confirm.getByRole("button", { name: "Slett", exact: true }).click();
  await expect(thread.getByText("Slettet kommentar")).toBeVisible();
  await expect(thread.getByText(replyText)).toBeVisible();
  await thread.scrollIntoViewIfNeeded();
  await shot(page, "comment-placeholder");
  await expect(
    thread.getByRole("button", { name: "Valg for kommentaren" }),
  ).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  // On a phone the project opens anew in a drawer, on its updates.
  await openDiscussion(page);
  const single = discussion.locator(`[data-comment-id="${alone}"]`);
  await single.getByRole("button", { name: "Valg for kommentaren" }).click();
  const sheet = page.getByRole("dialog", { name: "Valg for kommentaren" });
  await shot(page, "comment-menu-sheet");
  await sheet.getByRole("button", { name: "Slett" }).click();
  const phoneConfirm = page.getByRole("dialog", {
    name: "Slette kommentaren?",
  });
  await expect(phoneConfirm.getByText("Svarene blir stående.")).toHaveCount(0);
  await phoneConfirm
    .getByRole("button", { name: "Slett", exact: true })
    .click();
  await expect(single).toHaveCount(0);
});

test("the menu on your own comment is a dropdown on desktop", async ({
  page,
  context,
  request,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const author = await member({ username: uniqueName() });
  await signIn(context, author);
  const text = `Egen ${randomUUID()}`;
  const id = await postComment(request, author, text);
  await page.goto(path);
  await openDiscussion(page);
  const discussion = page.getByRole("region", {
    name: "Kommentarer",
    exact: true,
  });
  const own = discussion.locator(`[data-comment-id="${id}"]`);
  const trigger = own
    .getByRole("button", { name: "Valg for kommentaren" })
    .first();
  await trigger.scrollIntoViewIfNeeded();
  await expectDropdown(
    page,
    trigger,
    page.getByRole("menu", { name: "Valg for kommentaren" }),
    // The comment's words, above the menu that opens under its actions.
    own.getByText(text),
  );
});
