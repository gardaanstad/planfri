import { expect, type Page } from "@playwright/test";
import manifest from "../app/components/map-still.json";
import { stillInputs } from "../scripts/map-still-inputs";
import { test } from "./support";

test("the map's still is drawn from the map as it is", () => {
  // Otherwise the map's first view jumps as it takes over from its still.
  expect(manifest.inputs, "the still is stale: draw it again with `bun scripts/map-still.ts`").toBe(stillInputs());
});

type Seen = {
  /** As the page's body came in: the still's zoom, its picture and how many of its marks show. */
  first: { zoom: string | null; image: string; groups: number; dots: number } | null;
  /** As the map's own groups came up: where the still's named groups stood, and the map's. */
  still: Record<string, [number, number]>;
  live: Record<string, [number, number]>;
};

/** Watches the still from the first byte: what showed, and where its groups stood against the map's. */
async function watchStill(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("planfri:basemap", "on");
    const seen: Seen = { first: null, still: {}, live: {} };
    Object.assign(window, { seen });
    const centres = (selector: string, name: (element: Element) => string | null) =>
      Object.fromEntries(
        [...document.querySelectorAll(selector)].map((element) => {
          const box = element.getBoundingClientRect();
          return [name(element), [box.x + box.width / 2, box.y + box.height / 2]];
        }),
      );
    document.addEventListener("DOMContentLoaded", () => {
      const zoom = document.documentElement.getAttribute("data-still");
      const marks = document.querySelector(`[data-still-zoom="${zoom}"]`);
      const image = document.querySelector(".map-still-image");
      seen.first = {
        zoom,
        image: image ? getComputedStyle(image).backgroundImage : "",
        groups: marks?.querySelectorAll(".still-group").length ?? 0,
        dots: marks?.querySelectorAll("circle").length ?? 0,
      };
    });
    // The page's <html> isn't there yet as this runs.
    new MutationObserver(() => {
      if (!document.documentElement.hasAttribute("data-still-live") || Object.keys(seen.live).length) return;
      const zoom = document.documentElement.getAttribute("data-still");
      seen.still = centres(`[data-still-zoom="${zoom}"] .still-group.is-named`, (element) => element.querySelector("b")!.textContent);
      seen.live = centres(".project-cluster[data-city]", (element) => element.getAttribute("data-city"));
    }).observe(document, { subtree: true, attributeFilter: ["data-still-live"] });
  });
}

const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: Seen }).seen);

test("the map opens over its still, which gives way once the map has drawn the view", async ({ page }) => {
  await watchStill(page);
  const picture = page.waitForResponse((response) => response.url().includes("/map-still/"));
  await page.goto("/");
  expect((await picture).status()).toBe(200);
  const { first } = await seen(page);
  // A desktop window frames Norway at a half step the pictures are drawn at.
  expect(first?.zoom).toMatch(/^\d+(\.5)?$/);
  expect(first?.image).toContain("/map-still/");
  expect((first?.groups ?? 0) + (first?.dots ?? 0)).toBeGreaterThan(0);
  await expect(page.locator("[data-basemap]")).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
  await expect(page.locator("html")).not.toHaveAttribute("data-still");
  await expect(page.locator("[data-map-still]")).toHaveCount(0);
  // Its named groups stood where the map's own stand, whole pixels alike.
  const { still, live } = await seen(page);
  expect(Object.keys(still).length).toBeGreaterThan(0);
  for (const [city, [x, y]] of Object.entries(still)) {
    expect(live[city], city).toBeDefined();
    expect(Math.abs(live[city][0] - x), city).toBeLessThan(0.75);
    expect(Math.abs(live[city][1] - y), city).toBeLessThan(0.75);
  }
});

test("a view of its own opens without the still", async ({ page }) => {
  await watchStill(page);
  await page.goto("/?kart=59.91,10.75,12");
  expect((await seen(page)).first?.zoom).toBeNull();
  await expect(page.locator("[data-map-still]")).toHaveCount(0);
  // Nor where the map was left elsewhere last time.
  await page.evaluate(() => localStorage.setItem("planfri-map-view", JSON.stringify({ center: [63.43, 10.39], zoom: 11 })));
  await page.goto("/");
  expect((await seen(page)).first?.zoom).toBeNull();
  await expect(page.locator("[data-map-still]")).toHaveCount(0);
  await expect(page.locator("[data-map-view]")).toBeAttached();
});
