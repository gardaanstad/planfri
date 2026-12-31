import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { Point, Project } from "../app/lib/data";
import { type MapDrawing, placeOf, usualLanes } from "../app/lib/map-drawing/model";
import { seedProjects } from "../scripts/seed-data";
import { e99, roads as today, section } from "./street-fixtures";
import { apart, createProject, expect, newModerator, phased, seedPath, test, uniqueName } from "./support";

const at = (east: number, north: number): Point => placeOf(e99.place(east, north));
const mapDrawing: MapDrawing = {
  roads: [{ id: "r-0000000a", kind: "street", line: [at(90, -200), at(90, 200)], lanes: usualLanes("street"), level: 0 }],
  areas: [{ id: "f-0000000a", surface: "paving", ring: [at(100, -40), at(160, -40), at(160, 40), at(100, 40)] }],
  views: [
    { id: "v-0000000a", name: "Torget", at: at(120, 0), reach: 60 },
    { id: "v-0000000b", name: "Hele gata", at: at(90, 0), reach: 180 },
  ],
};
const project = (patch: Partial<Project> = {}): Project =>
  apart(seedProjects[0], {
    id: `test-project-${randomUUID()}`,
    title: uniqueName("Torget"),
    categories: ["Samferdsel", "Vei"],
    ...phased({ status: "planned", year: "2030" }),
    geometryType: "line",
    geometry: [at(90, -300), at(90, 300)],
    center: at(90, 0),
    crossSections: [{ ...section, at: at(90, -250) }],
    mapDrawing,
    ...patch,
  });
/** The colours in a picture shown, coarsely: how much of each. */
const seen = (page: Page) =>
  page.locator("[data-street-picture] canvas:not(.invisible)").evaluateAll((all) => {
    const top = (all as HTMLCanvasElement[]).sort((a, b) => Number(getComputedStyle(b).zIndex) - Number(getComputedStyle(a).zIndex))[0];
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [30, 20];
    const context = canvas.getContext("2d")!;
    context.drawImage(top, 0, 0, 30, 20);
    return [...context.getImageData(0, 0, 30, 20).data].join();
  });

test("a street's page shows the planned place from above, as today and as planned, and brings it up on the map", async ({ page, request }) => {
  const moderator = await newModerator();
  const [drawn, plain] = [project(), project({ mapDrawing: undefined })];
  await createProject(request, drawn, moderator);
  await createProject(request, plain, moderator);
  let away = false;
  await page.route(/\/api\/gater\?t=/, (route) => (away ? route.fulfill({ status: 503 }) : route.fulfill({ json: { ways: today, trees: [], read: "" } })));
  await page.goto(seedPath(drawn));
  const part = page.locator('[data-street-part="Sett ovenfra"]');
  await part.scrollIntoViewIfNeeded();
  // After the sections, which stay as they are.
  await expect(page.locator("[data-street-part]")).toHaveCount(2);
  await expect(page.locator("[data-street-part]").first()).toHaveAttribute("data-street-part", "Gatesnitt");
  await expect(part.locator("[data-drawing-summary]")).toHaveText("1 vei · plass");
  const picture = part.locator("[data-street-picture]");
  await expect(picture).toHaveAttribute("data-street-picture", "after");
  const planned = await seen(page);
  // One choice for the whole street.
  await part.getByRole("radio", { name: "I dag" }).click();
  await expect(picture).toHaveAttribute("data-street-picture", "before");
  await expect(page.locator("[data-cross-section]")).toHaveAttribute("data-cross-section", "before");
  expect(await seen(page)).not.toBe(planned);
  await part.getByRole("radio", { name: "Planlagt" }).click();
  await expect(picture).toHaveAttribute("data-street-picture", "after");
  expect(await seen(page)).toBe(planned);
  await part.getByRole("radio", { name: "Hele gata" }).click();
  await expect(picture).toHaveAttribute("aria-label", /^Hele gata sett ovenfra/);
  await expect(picture).toHaveAttribute("data-street-picture", "after");
  expect(await seen(page)).not.toBe(planned);
  await picture.click();
  await expect(page.locator('[data-streets="ready"]')).toHaveCount(1);

  // A street with sections alone has no such part.
  await page.goto(seedPath(plain));
  await expect(page.locator('[data-street-part="Gatesnitt"]')).toBeVisible();
  await expect(part).toHaveCount(0);

  // Without its streets there's no picture; the rest stays.
  away = true;
  await page.goto(seedPath(drawn));
  await part.scrollIntoViewIfNeeded();
  await expect(part.locator("[data-from-above]")).toHaveCount(0, { timeout: 15_000 });
  await expect(part.locator("[data-drawing-summary]")).toBeVisible();
  await expect(part.locator("[data-show-on-map]")).toBeVisible();
});
