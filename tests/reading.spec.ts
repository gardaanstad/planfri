import type { Page } from "@playwright/test";
import { devices } from "@playwright/test";
import { readingCookie } from "../app/components/reading-mode";
import { expect, origin, shot, test, touchMove } from "./support";

/** Lesemodus: a page of its own feel, on phones under a finger, on desktop by the keys and the wheel. */
test.beforeEach(({ context }) => context.addCookies([{ name: readingCookie, value: "1", url: origin }]));

const inReading = (page: Page) =>
  expect(page.locator("[data-explorer-root]")).toHaveAttribute("data-reading", "");
/** How far down what's on top is scrolled. */
const scrolled = (page: Page) =>
  page.evaluate(() =>
    Math.round(
      [...document.querySelectorAll("[data-drawer-scroll]")].filter((scroller) => !scroller.closest("[inert]")).at(-1)!
        .scrollTop,
    ),
  );

test.describe("on a phone", () => {
  const { viewport, userAgent } = devices["iPhone 13"];
  test.use({ viewport, userAgent, hasTouch: true, isMobile: true });

  const list = (page: Page) => page.locator("[data-explorer-drawer]");
  const drawer = (page: Page, path: string) =>
    page.locator('[data-panel-drawer="entry"]', { has: page.locator(`[data-entry-path="${path}"]`) });
  const top = (page: Page, of: ReturnType<typeof list>) => of.evaluate((sheet) => Math.round(sheet.getBoundingClientRect().top));

  test("the list is a page: it scrolls under a finger from its top, and nothing drags it", async ({ page }) => {
    await page.goto("/");
    await inReading(page);
    const rest = await top(page, list(page));
    // No grip over its head, unseen, to press or to land on.
    await expect(page.getByRole("button", { name: /Utvid prosjektlisten|Vis mer av kartet/ })).toHaveCount(0);
    await touchMove(page, { x: 150, y: 600 }, { x: 150, y: 250 }, {
      before: async () => expect(await top(page, list(page))).toBe(rest),
    });
    await expect.poll(() => scrolled(page)).toBeGreaterThan(150);
    // Its head stands on a surface of its own over what has passed under it.
    await expect(page.locator("[data-list-header]")).toHaveAttribute("data-scrolled", "");
    await expect(page.locator("[data-list-header]")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await shot(page, "reading-phone-list");
    await page.locator("[data-explorer-drawer] [data-drawer-scroll]").evaluate((scroller) => (scroller.scrollTop = 0));
    await touchMove(page, { x: 150, y: 300 }, { x: 150, y: 600 }, {
      before: async () => expect(await top(page, list(page))).toBe(rest),
    });
  });

  test("the server draws the list where it stays", async ({ browser }) => {
    const context = await browser.newContext({ viewport, userAgent, hasTouch: true, isMobile: true, javaScriptEnabled: false });
    await context.addCookies([{ name: readingCookie, value: "1", url: origin }]);
    const page = await context.newPage();
    // Without its scripts it never hydrates, which `goto` waits for.
    await page.goto(origin, { waitUntil: "commit" });
    await page.waitForLoadState();
    // From the screen's top to the dock, 56px along its foot.
    expect((await list(page).boundingBox())!.y).toBeLessThan(70);
    const rows = (await page.locator("[data-explorer-drawer] [data-drawer-scroll]").boundingBox())!;
    expect(rows.y + rows.height).toBeGreaterThan(viewport.height - 60);
    await context.close();
  });

  test("a page pulled down parts from the one it goes back to, there and scrolled as it was", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => Object.assign(window, { stayed: true }));
    // From the list, in place: no page is loaded.
    await list(page).locator('a[href="/steder"]').click();
    const places = drawer(page, "/steder");
    await expect(places).toBeVisible();
    await places.locator("[data-drawer-scroll]").evaluate((scroller) => (scroller.scrollTop = 60));
    const from = await scrolled(page);
    const link = places.locator('a[href^="/sted/"]').nth(3);
    const href = (await link.getAttribute("href"))!;
    await link.evaluate((element: HTMLElement) => element.click());
    const place = drawer(page, href);
    await expect(place.getByRole("heading", { level: 1 })).toBeFocused();

    const rest = await top(page, place);
    // A little way, and back.
    await touchMove(page, { x: 200, y: 300 }, { x: 200, y: 420 }, {
      stepMs: 40,
      before: async () => {
        expect(await top(page, place)).toBeGreaterThan(rest + 60);
        // What shows over it is the page it was opened from.
        expect(
          await page.evaluate(() =>
            document.elementFromPoint(200, 75)?.closest("[data-panel-drawer]")?.querySelector("[data-entry-path]")?.getAttribute("data-entry-path"),
          ),
        ).toBe("/steder");
        await shot(page, "reading-phone-pulled");
        await page.waitForTimeout(150);
      },
    });
    await expect.poll(() => top(page, place)).toBe(rest);
    // Down, and away: back a step.
    await touchMove(page, { x: 200, y: 300 }, { x: 200, y: 800 });
    await expect(place).toHaveCount(0);
    await expect(page).toHaveURL(/\/steder$/);
    expect(await scrolled(page)).toBe(from);
    expect(await page.evaluate(() => "stayed" in window)).toBe(true);
  });

  test("let go, a page goes on from the finger, away and never back up first", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await list(page).locator('a[href="/steder"]').click();
    const places = drawer(page, "/steder");
    await expect(places).toBeVisible();
    await places.evaluate((sheet) => {
      const seen: number[] = [];
      Object.assign(window, { seen });
      document.addEventListener(
        "touchend",
        () => {
          const look = () => {
            if (!sheet.isConnected) return;
            seen.push(sheet.getBoundingClientRect().top);
            requestAnimationFrame(look);
          };
          look();
        },
        { capture: true, once: true },
      );
    });
    await touchMove(page, { x: 200, y: 300 }, { x: 200, y: 720 }, { steps: 10 });
    await expect(places).toHaveCount(0);
    const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
    // Drawn on its way, at least once, between where it was let go and gone.
    const height = viewport.height;
    expect(seen.some((y) => y > seen[0] + 5 && y < height - 5), seen.join(" ")).toBe(true);
    expect(seen.every((y, index) => index === 0 || y >= seen[index - 1] - 1), seen.join(" ")).toBe(true);
  });

  test("the search lies over what's open, and closes onto it, opening nothing", async ({ page }) => {
    await page.goto("/");
    await page.locator("[data-dock-search]").tap();
    const search = page.locator("[data-search-drawer]");
    await expect(search).toBeVisible();
    await page.locator("#project-search").fill("qqqq");
    await expect(search.getByRole("option")).toHaveCount(0);
    await shot(page, "reading-phone-search");
    await search.getByRole("button", { name: "Avbryt" }).tap();
    await expect(search).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });

  test("Nær meg opens the place one is in, there being no map to go to", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 59.913, longitude: 10.75 });
    await page.goto("/");
    await page.locator("[data-dock-search]").tap();
    await page.getByRole("option", { name: "Nær meg" }).tap();
    await expect(drawer(page, "/sted/oslo")).toBeVisible();
  });

  test("its settings leave out what only the map's list and the map have", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Innstillinger" }).tap();
    const sheet = page.getByRole("dialog", { name: "Innstillinger" });
    await expect(sheet.getByRole("switch")).toHaveText(["Mørk modus", "Lesemodus"]);
    await expect(sheet.getByText("Kompakt")).toHaveCount(0);
  });
});

test.describe("on a desktop", () => {
  test("the keys and the wheel scroll the page, wherever focus and the pointer are", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 400 });
    await page.goto("/steder");
    await inReading(page);
    await page.keyboard.press("PageDown");
    expect(await scrolled(page)).toBeGreaterThan(100);
    await page.keyboard.press("Home");
    expect(await scrolled(page)).toBe(0);
    // Over the bar, which lies beside what scrolls.
    await page.mouse.move(640, 20);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => scrolled(page)).toBeGreaterThan(50);
    // In the search, the keys are the field's.
    const at = await scrolled(page);
    await page.locator("#project-search").focus();
    await page.keyboard.press("End");
    expect(await scrolled(page)).toBe(at);
  });

  test("a page the browser kept from before Lesemodus was turned off opens beside the map", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto("/");
    await inReading(page);
    await page.goto("/utvikler/bane-nor");
    await page.locator("[data-reading-nav] [data-reading-toggle]").click();
    await expect(page.locator("[data-explorer-root]")).not.toHaveAttribute("data-reading", "");
    // Its own copy of the list, drawn in Lesemodus.
    await page.goBack();
    await expect(page).toHaveURL(/\/(\?|$)/);
    await expect(page.locator("[data-explorer-root]")).not.toHaveAttribute("data-reading", "");
    await expect(page.locator("[data-project-map]")).toBeVisible();
    expect(errors).toEqual([]);
  });
});
