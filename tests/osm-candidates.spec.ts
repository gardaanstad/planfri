import type { GlMap } from "../app/components/gl-map/gl-map";
import type { Page } from "@playwright/test";
import { externalCache } from "../app/lib/db/schema";
import type { Point, Project } from "../app/lib/data";
import { buildOsmCandidates, type OverpassWay } from "../app/lib/osm-build";
import { type OsmCandidate, type OsmFeed } from "../app/lib/osm-candidates";
import {
  cookieHeaders,
  db,
  expect,
  member,
  mutation,
  newModerator,
  pressOnMap,
  shot,
  signIn,
  test,
  uniqueName,
} from "./support";

/** Evenly spaced points from one place to another. */
function straight(from: Point, to: Point, count: number): Point[] {
  return Array.from({ length: count }, (_, i): Point => [
    from[0] + ((to[0] - from[0]) * i) / (count - 1),
    from[1] + ((to[1] - from[1]) * i) / (count - 1),
  ]);
}
let nextNode = 1;
/**
 * A way through `points`; `ends` pins the first and last node ids, so ways
 * can meet. Other nodes are unique.
 */
function way(
  id: number,
  points: Point[],
  tags: Record<string, string>,
  ends: [number?, number?] = [],
): OverpassWay {
  const nodes = points.map(() => 1_000_000 + nextNode++);
  if (ends[0] !== undefined) nodes[0] = ends[0];
  if (ends[1] !== undefined) nodes[nodes.length - 1] = ends[1];
  return {
    type: "way",
    id,
    nodes,
    geometry: points.map(([lat, lon]) => ({ lat, lon })),
    tags,
  };
}
const construction = (extra: Record<string, string> = {}) => ({
  railway: "construction",
  construction: "rail",
  ...extra,
});
const proposed = (extra: Record<string, string> = {}) => ({
  railway: "proposed",
  proposed: "rail",
  ...extra,
});

const road = (status: "construction" | "proposed", type: string, extra: Record<string, string> = {}) => ({
  highway: status,
  [status]: type,
  ...extra,
});

// Lines far from anything other specs add, so matches stay predictable.
// Slanted: a level line's box has no height, which Playwright can't click.
const fixture = buildOsmCandidates([
  way(900001, straight([69.94, 23.0], [69.96, 23.3], 12), construction({
    name: "Altabanen",
    operator: "Bane NOR",
    opening_date: "2029",
  })),
  way(900002, straight([69.59, 18.7], [69.61, 18.95], 12), proposed({ proposed: "tram", name: "Tromsøtrikken" })),
  way(900003, straight([69.71, 29.9], [69.73, 30.1], 12), proposed()),
  way(900004, straight([70.0, 24.0], [70.05, 24.3], 12), road("construction", "trunk", {
    ref: "E 6",
    description: "E6 Testfjorden",
  })),
]);
const [alta, tromso, kirkenes, testfjorden] = [
  "Altabanen",
  "Tromsøtrikken",
  "",
  "E6 Testfjorden",
].map((wanted) =>
  fixture.find((candidate) => (candidate.description ?? candidate.name) === wanted)!,
);
// Long ago: reading the candidates never reads OSM again by itself.
const fetchedAt = new Date("2026-01-02T10:00:00Z");
/** The candidates as read from OSM, so no spec reads the network. */
async function seedFeed() {
  await db
    .insert(externalCache)
    .values({ key: "osm-candidates:v2", data: fixture, fetchedAt })
    .onConflictDoUpdate({
      target: externalCache.key,
      set: { data: fixture, fetchedAt },
    });
}
/** Turns the mode on from its button over the map. */
async function turnOn(page: Page) {
  const toggle = page.getByRole("button", { name: "Nye veier og baner", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  // Its button says it's on, and the list steps aside, with nothing to
  // bring it back while the mode is on.
  await expect(page.locator("[data-mode-on]")).toBeVisible();
  await expect(page.getByRole("region", { name: "Prosjektliste", exact: true })).toBeHidden();
  await expect(page.locator("[data-sidebar-toggle]")).toBeHidden();
  // Nor do any of its header's or filter row's controls stay behind.
  for (const name of ["Konto", "Filtre"])
    await expect(page.getByRole("button", { name, exact: true })).toBeHidden();
  return page.getByRole("region", { name: "Nye veier og baner fra OpenStreetMap" });
}

// Hidden candidates are shared by every moderator, so these run one at a
// time: each sees the others' hiding and resetting only once it's done.
test.describe("on the map", () => {
  test.describe.configure({ mode: "serial" });

  test("only moderators read and hide candidates", async ({ request }) => {
    await seedFeed();
    const moderator = await newModerator();
    const person = await member({ username: uniqueName() });
    expect((await request.get("/api/osm-candidates")).status()).toBe(401);
    expect(
      (await request.get("/api/osm-candidates", { headers: cookieHeaders(person) })).status(),
    ).toBe(403);
    const read = async () => {
      const response = await request.get("/api/osm-candidates", {
        headers: cookieHeaders(moderator),
      });
      expect(response.ok()).toBe(true);
      return (await response.json()) as OsmFeed;
    };
    const feed = await read();
    expect(feed.candidates.map((candidate: OsmCandidate) => candidate.id)).toEqual(
      fixture.map((candidate) => candidate.id),
    );
    // Months old, and still not read again.
    expect(feed.fetchedAt).toBe(fetchedAt.toISOString());

    const dismiss = (dismissed: boolean, account = moderator, id = kirkenes.id) =>
      mutation(
        request,
        "/api/osm-candidates",
        { action: "dismiss", ids: [id], dismissed },
        account,
      );
    expect((await dismiss(true, person)).status()).toBe(403);
    expect((await dismiss(true, moderator, "drop table")).status()).toBe(400);
    expect((await dismiss(true)).ok()).toBe(true);
    expect((await read()).dismissed).toContain(kirkenes.id);
    expect((await dismiss(false)).ok()).toBe(true);
    expect((await read()).dismissed).not.toContain(kirkenes.id);
  });

  test("members and visitors have no OSM mode", async ({ page, context }) => {
    const check = async () => {
      await expect(page.getByRole("button", { name: "Kollektivtransport", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Nye veier og baner", exact: true })).toHaveCount(0);
    };
    await page.goto("/");
    await check();
    await signIn(context, await member({ username: uniqueName() }));
    await page.reload();
    await check();
  });

  test("a moderator starts a project from a railway under construction", async ({
    page,
    context,
    request,
  }) => {
    await seedFeed();
    const moderator = await newModerator();
    // One an earlier try started covers the railway still.
    const { projects } = (await (await request.get("/api/community")).json()) as { projects: Project[] };
    for (const { id } of projects.filter(({ title }) => title === "Altabanen"))
      await mutation(request, "/api/community", { action: "delete-project", projectId: id }, moderator);
    await signIn(context, moderator);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?kart=69.95,23.15,10");
    const panel = await turnOn(page);
    const line = page.locator(`[data-osm-id="${alta.id}"]`);
    await expect(line).toHaveAttribute("data-osm-state", "new");

    await pressOnMap(page, alta.id, { osm: true });
    await expect(panel.getByRole("heading", { name: "Altabanen" })).toBeVisible();
    // Second longest of what's left to review.
    await expect(panel.locator("[data-osm-position]")).toHaveText("2 / 4");
    await expect(panel).toContainText("Under bygging · Jernbane · 12 km · Alta · 2029");
    await shot(page, "osm-selected");

    await panel.getByRole("button", { name: "Opprett prosjekt" }).click();
    const editor = page.locator("[data-project-editor]");
    await expect(editor.getByLabel("Prosjektnavn")).toHaveValue("Altabanen");
    await expect(
      editor.getByRole("radio", { name: "Under bygging", exact: true }),
    ).toBeChecked();
    await expect(editor.getByLabel("Ferdigår")).toHaveValue("2029");
    await expect(editor.getByLabel("Utvikler", { exact: true })).toHaveValue("Bane NOR");
    await expect(editor.getByLabel("Sted", { exact: true })).toHaveValue("Alta");
    await expect(editor.locator('[data-field="categories"]')).toContainText("Jernbane");
    // The title is there; the description is what's left to write.
    await expect(editor.getByLabel("Beskrivelse")).toBeFocused();
    await editor.getByLabel("Beskrivelse").fill("Ny jernbane til Alta.");
    await editor.getByRole("button", { name: "Legg til prosjekt" }).click();
    await expect(page.getByText("Prosjektet er lagt til")).toBeVisible();
    // A project covers it now: still drawn, but out of the review.
    await expect(line).toHaveAttribute("data-osm-state", "exists");

    // The mode stays on in this browser.
    await page.reload();
    await expect(page.locator(`[data-osm-id="${alta.id}"]`)).toHaveAttribute(
      "data-osm-state",
      "exists",
    );
    // With the new project closed, j steps through what's left, longest
    // first, framing each.
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(page.locator("[data-project-layer]")).toHaveCount(0);
    // Keys apply once the panel above has let go of them.
    await expect(async () => {
      if (!(await panel.locator("[data-osm-selected]").count()))
        await page.keyboard.press("j");
      await expect(panel.locator("[data-osm-position]")).toHaveText("1 / 3", {
        timeout: 1000,
      });
    }).toPass();
    await expect(panel.getByRole("heading", { name: "E6 Testfjorden" })).toBeVisible();
    await page.keyboard.press("j");
    await expect(panel.locator("[data-osm-position]")).toHaveText("2 / 3");
    await expect(panel.locator("[data-osm-selected]")).not.toHaveAttribute(
      "data-osm-selected",
      alta.id,
    );

    // The map's projects can step out of the way: seen where the new one is.
    await page.locator("[data-map-view]").evaluate((element) => (element as Element & { glMapForTests?: GlMap }).glMapForTests!.jumpTo({ center: [69.95, 23.15], zoom: 10 }));
    const created = page.locator("[data-project-map] [data-project-id]");
    await expect(created).not.toHaveCount(0);
    await panel.getByRole("button", { name: "Flere valg" }).click();
    await page
      .getByRole("menuitemcheckbox", { name: "Skjul eksisterende prosjekter" })
      .click();
    await expect(created).toHaveCount(0);
    await panel.getByRole("button", { name: "Flere valg" }).click();
    await expect(
      page.getByRole("menuitemcheckbox", { name: "Skjul eksisterende prosjekter" }),
    ).toHaveAttribute("aria-checked", "true");
    await page
      .getByRole("menuitemcheckbox", { name: "Skjul eksisterende prosjekter" })
      .click();
    await expect(created).not.toHaveCount(0);
  });

  test("a moderator drawing a project makes one its alignment in a click", async ({
    page,
    context,
  }) => {
    await seedFeed();
    await signIn(
      context,
      await newModerator(),
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?kart=69.95,23.15,10");
    await page.getByRole("button", { name: "Legg til prosjekt" }).first().click();
    const map = page.locator("[data-draw-surface-map]");
    const line = map.locator(`[data-osm-id="${alta.id}"]`);
    await map.getByRole("button", { name: "Kartlag", exact: true }).click();
    const toggle = page.getByRole("switch", { name: "Nye veier og baner" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(line).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-project-editor]")).toBeVisible();
    await pressOnMap(page, alta.id, { osm: true, map });
    const vertices = map.locator(".draw-vertex");
    await expect(vertices).toHaveCount(alta.path.length);
    const shape = (name: string) => map.getByRole("button", { name, exact: true });
    await expect(shape("Trasé")).toHaveAttribute("aria-pressed", "true");
    // One undo takes it all back, the shape too.
    await map.getByRole("button", { name: "Angre" }).click();
    await expect(vertices).toHaveCount(0);
    await expect(shape("Område")).toHaveAttribute("aria-pressed", "true");
  });

  test("roads and railways, built and proposed, are shown or left out", async ({
    page,
    context,
  }) => {
    await seedFeed();
    await signIn(
      context,
      await newModerator(),
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?kart=70.02,24.15,10");
    const panel = await turnOn(page);
    const roadLine = page.locator(`[data-osm-id="${testfjorden.id}"]`);
    await pressOnMap(page, testfjorden.id, { osm: true });
    await expect(panel.getByRole("heading", { name: "E6 Testfjorden" })).toBeVisible();
    await expect(panel).toContainText("Under bygging · Vei · E6 · ");
    await shot(page, "osm-road");

    const check = (name: string) => panel.getByRole("checkbox", { name, exact: true });
    await check("Vei").click();
    await expect(check("Vei")).toHaveAttribute("aria-checked", "false");
    await expect(roadLine).toHaveCount(0);
    await expect(page.locator(`[data-osm-id="${alta.id}"]`)).toHaveCount(1);
    await check("Vei").click();
    await expect(roadLine).toHaveCount(1);
    await check("Foreslått").click();
    await expect(page.locator(`[data-osm-id="${tromso.id}"]`)).toHaveCount(0);
    await expect(roadLine).toHaveCount(1);
  });

  test("a moderator hides a candidate, and can take it back", async ({
    page,
    context,
  }) => {
    await seedFeed();
    await signIn(
      context,
      await newModerator(),
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?kart=69.6,18.82,11");
    const panel = await turnOn(page);
    const line = page.locator(`[data-osm-id="${tromso.id}"]`);
    await pressOnMap(page, tromso.id, { osm: true });
    await expect(panel.getByRole("heading", { name: "Tromsøtrikken" })).toBeVisible();
    await expect(panel).toContainText("Foreslått · Trikk");
    await panel.getByRole("button", { name: "Skjul", exact: true }).click();
    await expect(line).toHaveCount(0);
    await page.getByRole("button", { name: "Angre" }).click();
    await expect(line).toHaveAttribute("data-osm-state", "new");
    await expect(panel.getByRole("heading", { name: "Tromsøtrikken" })).toBeVisible();

    // Hidden again, then all brought back from the menu.
    await panel.getByRole("button", { name: "Skjul", exact: true }).click();
    await expect(line).toHaveCount(0);
    await panel.getByRole("button", { name: "Flere valg" }).click();
    await page.getByRole("menuitem", { name: "Nullstill skjulte" }).click();
    await expect(line).toHaveAttribute("data-osm-state", "new");
    await expect(page.getByText("1 vises igjen")).toBeVisible();

    // Updating from OSM is tucked into a menu, with when it was last read.
    await panel.getByRole("button", { name: "Flere valg" }).click();
    await expect(
      page.getByRole("menuitem", { name: /Oppdater fra OpenStreetMap/ }),
    ).toContainText("Hentet 2. jan.");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // Escape lets go of the candidate, and so does its card's X; the bar's
    // own X turns the mode off.
    await page.keyboard.press("Escape");
    await expect(panel.locator("[data-osm-selected]")).toHaveCount(0);
    await page.keyboard.press("j");
    await expect(panel.locator("[data-osm-selected]")).toHaveCount(1);
    await panel.getByRole("button", { name: "Fjern valget" }).click();
    await expect(panel.locator("[data-osm-selected]")).toHaveCount(0);
    await panel.getByRole("button", { name: "Slå av nye veier og baner" }).click();
    await expect(panel).toHaveCount(0);
    await expect(line).toHaveCount(0);
    await expect(page.locator("[data-mode-on]")).toHaveCount(0);
    // The list comes back.
    await expect(page.getByRole("region", { name: "Prosjektliste", exact: true })).toBeVisible();
    await expect(page.locator("[data-sidebar-toggle]")).toBeVisible();
  });
});
