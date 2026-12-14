import { expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Project, ProjectUpdate } from "../app/lib/data";
import {
  consultationState,
  daysLeftText,
  formatDay,
  osloDay,
} from "../app/lib/consultations";
import { seedProjects } from "../scripts/seed-data";
import { apart, member, mutation, origin, phased, signIn, uniqueName, addressOf, test } from "./support";

type Account = Awaited<ReturnType<typeof member>>;

const day = (offset: number) => osloDay(Date.now() + offset * 86_400_000);

function consultation(
  id: string,
  opened: string,
  deadline: string,
): ProjectUpdate {
  return {
    id,
    title: "Reguleringsplan på høring",
    date: opened,
    sourceUrl: "https://example.org/horing",
    consultation: { deadline, by: "Oslo kommune" },
  };
}

async function publish(
  request: APIRequestContext,
  moderator: Account,
  title: string,
  updates: ProjectUpdate[],
) {
  const project: Project = apart(seedProjects[0], {
    id: `test-project-${randomUUID()}`,
    title,
    ...phased({ status: "planned", year: "2030" }),
    updates,
  });
  const response = await mutation(
    request,
    "/api/community",
    { action: "project", project, create: true },
    moderator,
  );
  expect(response.ok(), await response.text()).toBe(true);
  return project;
}

test("a consultation is open through its deadline day in Norwegian time", () => {
  const update = consultation("c", "2026-11-20", "2027-01-15");
  expect(consultationState(update, "2026-11-19")).toBe("upcoming");
  expect(consultationState(update, "2026-11-20")).toBe("open");
  expect(consultationState(update, "2027-01-15")).toBe("open");
  expect(consultationState(update, "2027-01-16")).toBe("closed");
  // 23:30 UTC on the 15th is already the 16th in Oslo.
  expect(osloDay(Date.parse("2027-01-15T23:30:00Z"))).toBe("2027-01-16");
  expect(osloDay(Date.parse("2027-01-15T22:30:00Z"))).toBe("2027-01-15");
  // Opened in a month: open from its first day.
  expect(consultationState({ ...update, date: "2026-11" }, "2026-11-01")).toBe(
    "open",
  );
  expect(daysLeftText("2027-01-15", "2027-01-03")).toBe("om 12 dager");
  expect(daysLeftText("2027-01-15", "2027-01-14")).toBe("i morgen");
  expect(formatDay("2027-01-15", "2027-01-03")).toBe("15. januar");
  expect(formatDay("2027-01-15", "2026-12-03")).toBe("15. januar 2027");
});

test("open consultations: the list's chip and the page's notice", async ({
  browser,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "consultation-moderator@example.test",
  });
  const tag = randomUUID().slice(0, 6);
  const open = await publish(request, moderator, `Høringsprosjekt ${tag}`, [
    consultation(`c-${tag}-open`, day(-10), day(3)),
  ]);
  const closed = await publish(request, moderator, `Avsluttet høring ${tag}`, [
    consultation(`c-${tag}-closed`, day(-60), day(-2)),
  ]);

  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const list = page.getByRole("region", { name: "Prosjektliste" });
  const openRow = list.locator(`[data-card-id="${open.id}"]`);
  const closedRow = list.locator(`[data-card-id="${closed.id}"]`);
  await expect(closedRow).toHaveCount(1);
  // A quiet chip while it's open, how long is left, tinted in its last week.
  const chip = openRow.locator("[data-consultation-chip]");
  await expect(chip).toHaveText("Høringsfrist om 3 dager");
  await expect(chip).toHaveAttribute("data-consultation-chip", "soon");
  await expect(closedRow.locator("[data-consultation-chip]")).toHaveCount(0);

  // The project's page says so under the intro: how long is left (the day
  // in its tooltip), what it is, who takes the input, and where to answer.
  await page.goto(`${await addressOf(open.id)}`);
  const notice = page.locator("[data-consultation-notice]");
  const deadline = notice.locator("[data-consultation-deadline]");
  await expect(deadline).toHaveText("Åpen høring · frist om 3 dager");
  await expect(deadline).toHaveAttribute(
    "data-tooltip",
    `Frist ${formatDay(day(3), day(0))}`,
  );
  await expect(notice).toContainText("Reguleringsplan på høring");
  await expect(notice).toContainText("Oslo kommune tar imot innspill");
  await expect(
    notice.getByRole("link", { name: "Les og gi innspill" }),
  ).toHaveAttribute("href", "https://example.org/horing");

  // Closed, it's only an event on the timeline.
  await page.goto(`${await addressOf(closed.id)}`);
  await expect(page.locator("[data-consultation-notice]")).toHaveCount(0);
  await page.getByRole("button", { name: /^Oppdateringer/ }).click();
  await expect(
    page.locator(`#update-c-${tag}-closed [data-consultation]`),
  ).toHaveText(`Høringen ble avsluttet ${formatDay(day(-2), day(0))} · Oslo kommune`);
  await context.close();
});

test("a member's correction adding a consultation reads as one in the queue", async ({
  browser,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "consultation-review-moderator@example.test",
  });
  const person = await member({ username: uniqueName() });
  const project = await publish(
    request,
    moderator,
    `Rettet høring ${randomUUID().slice(0, 6)}`,
    [],
  );
  const response = await mutation(
    request,
    "/api/suggestions",
    {
      action: "submit",
      suggestion: {
        kind: "correction",
        projectId: project.id,
        changes: {
          updates: [consultation("m-horing", "2026-11-20", "2027-01-15")],
        },
        note: "",
      },
    },
    person,
  );
  expect(response.status(), await response.text()).toBe(201);
  // Without a link, it isn't one.
  const missing = await mutation(
    request,
    "/api/suggestions",
    {
      action: "submit",
      suggestion: {
        kind: "correction",
        projectId: project.id,
        changes: {
          updates: [
            {
              ...consultation("m-x", "2026-11-20", "2027-01-15"),
              sourceUrl: undefined,
            },
          ],
        },
        note: "",
      },
    },
    person,
  );
  expect(missing.status()).toBe(400);

  const context = await browser.newContext({ baseURL: origin });
  await signIn(context, moderator);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/forslag");
  const row = page
    .locator('article[data-suggestion="correction"]')
    .filter({ hasText: project.title });
  await row.locator("[data-row-toggle]").click();
  const added = row.locator('[data-consultation-diff="added"]');
  await expect(added.locator("ins")).toHaveText(
    "Reguleringsplan på høring · åpnet 20. november 2026 · frist 15. januar 2027 · Oslo kommune",
  );
  // Its page as a link by its host, beside it.
  await expect(added.locator('a[href="https://example.org/horing"]')).toContainText("example.org");
  await context.close();
});
