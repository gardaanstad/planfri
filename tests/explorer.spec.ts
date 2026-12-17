import {
  devices,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { seedProjects } from "../scripts/seed-data";
import { districtCategory } from "../app/lib/categories";
import { drawnOf, hitAt, Tier } from "../app/components/map-projects";
import { worldOf } from "../app/components/map-view";
import { findPlace, mainCities, placeInView, projectPlaces } from "../app/lib/places";
import {
  expectDropdown,
  member,
  mutation,
  openOwnProfile,
  openSaved,
  middleOf,
  onScreen,
  shot,
  signIn,
  swipeDown,
  touchMove,
  uniqueName,
  addressOf,
  apart,
  seedPath,
  test,
  drawnLayers,
  hoverOnMap,
  pressOnMap,
} from "./support";

const project = seedProjects[0];
// Phones: the project in the open above the list at its middle height.
const aboveDrawer = "/?kart=59.8915,10.7608,13";

/**
 * An area drawn as when hovered or its card is: over the rest, filled
 * deeper, its thin outline firmer; not in its own tier as well.
 */
async function expectLitUp(page: Page, id: string) {
  await expect
    .poll(() => drawnLayers(page, id))
    .toEqual({
      "p-up-fill": expect.objectContaining({ opacity: expect.closeTo(0.34, 3) }),
      "p-up-edge": expect.objectContaining({ width: 2, opacity: 1 }),
    });
}
const projectPath = seedPath(project);
// Explorer URLs carry the filters and map position as a query string.
const atProject = new RegExp(`${projectPath}(\\?|$)`);
const atList = /:\d+\/(\?|$)/;

/** The explorer's drawer folded down to its head. */
const compact = "compact";
/** Phones: the list's folded height, and its full one's room above it for the bar. */
const compactHeight = 66;
const barRoom = 60;
/** Phones: the filters' button, at the end of the quick filters' row. */
const filtersButton = (page: Page) =>
  page
    .locator("[data-explorer-drawer] [data-status-key-row]")
    .getByRole("button", { name: "Filtre", exact: true });

async function expectDrawerHeight(
  page: Page,
  fraction: number | typeof compact,
  drawer: "explorer" | "project" | "saved" = "explorer",
) {
  const height = await page.evaluate(() => window.innerHeight);
  if (fraction === compact) fraction = compactHeight / height;
  // At full height the list stops under the bar.
  else if (fraction === 1 && drawer === "explorer")
    fraction = (height - barRoom) / height;
  // Panels other than projects are drawers named by `data-panel-drawer`.
  const selector =
    drawer === "saved"
      ? `[data-panel-drawer="${drawer}"]`
      : `[data-${drawer}-drawer]`;
  await expect
    .poll(() =>
      page.locator(selector).evaluate((element) => {
        return (
          (window.innerHeight - element.getBoundingClientRect().top) /
          window.innerHeight
        );
      }),
    )
    .toBeCloseTo(fraction, 1);
}

/** Folds the list down from the middle height it opens at. */
async function foldList(page: Page) {
  await expectDrawerHeight(page, 0.58);
  await swipeDown(
    page,
    page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }),
  );
  await expectDrawerHeight(page, compact);
}

/** Each project lies in the box: as its shape, its dot, or its group. */
async function expectMembersIn(
  page: Page,
  ids: string[],
  box: { left: number; top: number; right: number; bottom: number },
) {
  await expect
    .poll(() =>
      page.evaluate(
        ({ ids, box }) =>
          ids.filter((id) => {
            const element = [
              `[data-project-id="${id}"]`,
              `[data-project-dot="${id}"]`,
              `.project-cluster[data-cluster~="${id}"]`,
            ]
              .map((selector) => document.querySelector(selector))
              .find(
                (candidate) =>
                  candidate && getComputedStyle(candidate).display !== "none",
              );
            if (!element) return true;
            const rect = element.getBoundingClientRect();
            return (
              rect.left < box.left ||
              rect.top < box.top ||
              rect.right > box.right ||
              rect.bottom > box.bottom
            );
          }),
        { ids, box },
      ),
    )
    .toEqual([]);
}

// Desktop: the filter popover, open on one of its sections.
async function openFilter(page: Page, section: "Kategori" | "Status") {
  await page
    .getByRole("region", { name: "Filtrer prosjekter", exact: true })
    .getByRole("button", { name: "Filtre", exact: true })
    .click();
  const popover = page.locator("[data-filter-popover]");
  await expect(popover).toBeVisible();
  const row = popover.getByRole("button", { name: new RegExp(`^${section}`) });
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
  return popover.getByRole("listbox", {
    name: section === "Status" ? "Prosjektstatus" : "Kategori",
    exact: true,
  });
}

// Desktop: the settings menu in the account's foot, where the list's views are.
async function openSettings(page: Page) {
  await page.locator("[data-explorer-pill] [data-settings-menu]").click();
  const views = page.getByRole("group", { name: "Visning" });
  await expect(views).toBeVisible();
  return views;
}

// Desktop: picks the list's view in the settings menu, which stays open
// on it, so the two can be compared, and closes it.
async function chooseView(page: Page, view: "Kompakt" | "Utvidet") {
  const views = await openSettings(page);
  const choice = views.getByRole("menuitemradio", { name: view });
  await choice.click();
  await expect(choice).toBeChecked();
  await expect(views).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(views).toBeHidden();
}

async function expectMenuFits(menu: Locator) {
  await expect(menu).toBeVisible();
  await expect
    .poll(() =>
      menu.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.left >= 0 &&
          rect.right <= window.innerWidth &&
          rect.top >= 0 &&
          rect.bottom <= window.innerHeight
        );
      }),
    )
    .toBe(true);
}

/** Drags a finger up from near the bottom of `target`, at most 320px. */
async function swipeUp(page: Page, target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error("Swipe target is not visible");
  const x = box.x + box.width / 2;
  // Never lower than the folded list's top edge.
  const y = Math.min(
    box.y + box.height - 20,
    page.viewportSize()!.height - compactHeight + 2,
  );
  await touchMove(page, { x, y }, { x, y: y - Math.min(320, y - 40) });
}

/** Drags a finger `dy` pixels from the middle of `target`. */
async function drag(
  page: Page,
  target: Locator,
  dy: number,
  options: Parameters<typeof touchMove>[3] = {},
) {
  const from = await middleOf(target);
  await touchMove(page, from, { x: from.x, y: from.y + dy }, { steps: 12, ...options });
}

// The smallest phone: narrow and short, so overflow and drawer heights bite.
const viewport = { width: 320, height: 568 };

test.describe(`mobile explorer at ${viewport.width}px`, () => {
  // A phone's user agent, so the server renders the mobile layout first.
  test.use({
    viewport,
    isMobile: true,
    hasTouch: true,
    userAgent: devices["Pixel 7"].userAgent,
  });

  test("the list's sheet floats over the map at its middle height, its grip at its top, folded to its head", async ({
    page,
  }) => {
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    const drawer = page.locator("[data-explorer-drawer]");
    // At the middle height it stands 8px clear of the screen's sides.
    const box = (await drawer.boundingBox())!;
    const width = page.viewportSize()!.width;
    expect(Math.round(box.x)).toBe(8);
    expect(Math.round(box.width)).toBe(width - 16);
    // The grip sits inside the sheet's top, over the head's row: above the
    // logo and the place, between them.
    const [edge, grip, logo, place] = await Promise.all([
      drawer.boundingBox(),
      drawer.locator("[data-sheet-grip]").first().boundingBox(),
      drawer.locator("[data-list-head] [data-explorer-brand] svg").boundingBox(),
      drawer.locator("[data-list-head] section").getByRole("button", { name: /^Sted/ }).boundingBox(),
    ]);
    expect(grip!.y).toBeGreaterThan(edge!.y);
    expect(grip!.y + grip!.height).toBeLessThan(logo!.y);
    expect(grip!.x).toBeGreaterThan(logo!.x + logo!.width);
    expect(grip!.x + grip!.width).toBeLessThan(place!.x);
    // Folded, its head is all of it.
    await foldList(page);
    const [folded, foldedHead] = await Promise.all([
      drawer.boundingBox(),
      drawer.locator("[data-list-head]").boundingBox(),
    ]);
    expect(foldedHead!.y + foldedHead!.height).toBeLessThanOrEqual(
      folded!.y + folded!.height + 1,
    );
  });

  test("the list's sheet glides between its heights, and moves at once under reduced motion", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    const drawer = page.locator("[data-explorer-drawer]");
    // How long the sheet takes to move, unlike the still interface around it.
    const duration = () =>
      drawer.evaluate((element) =>
        Math.max(...getComputedStyle(element).transitionDuration.split(",").map(parseFloat)),
      );
    expect(await duration()).toBeGreaterThan(0.3);
    // On its way, it passes between the heights: its transition runs. Heard
    // as it starts, as the page may be busy starting up until it has ended.
    await drawer.evaluate((element) =>
      element.addEventListener("transitionrun", (event) => {
        if (event.target === element) element.dataset.glided = "";
      }),
    );
    await page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }).click();
    await expect(drawer).toHaveAttribute("data-glided");
    await expectDrawerHeight(page, 1);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(
      await drawer.evaluate((element) => getComputedStyle(element).transitionProperty),
    ).toBe("none");
  });

  test("a tap beside an alignment still opens it", async ({ page }) => {
    await page.goto("/?kart=59.1200,5.5000,8");
    await foldList(page);
    const line = page.locator('[data-project-id="rogfast"]');
    await expect(line).toBeVisible();
    // A point midway along the line, and the way across it there.
    const points = await onScreen(
      line,
      seedProjects.find((project) => project.id === "rogfast")!.geometry,
    );
    const legs = points.slice(1).map((b, index) => {
      const a = points[index];
      return { a, b, length: Math.hypot(b.x - a.x, b.y - a.y) };
    });
    let left = legs.reduce((sum, leg) => sum + leg.length, 0) / 2;
    const leg = legs.find((leg) => (left -= leg.length) <= 0)!;
    const t = 1 + left / leg.length;
    const x = leg.a.x + (leg.b.x - leg.a.x) * t;
    const y = leg.a.y + (leg.b.y - leg.a.y) * t;
    const nx = -(leg.b.y - leg.a.y) / leg.length;
    const ny = (leg.b.x - leg.a.x) / leg.length;
    // Well off the drawn line, inside the band around it.
    await page.touchscreen.tap(x + nx * 22, y + ny * 22);
    await expect(page).toHaveURL(/\/prosjekt\/e39-rogfast\?/);
  });

  test("the list is hidden under a project only once focus has left its card", async ({
    page,
  }) => {
    // Chrome only checks aria-hidden against focus with its accessibility
    // tree on, as when DevTools or a screen reader is open.
    const blocked: string[] = [];
    const cdp = await page.context().newCDPSession(page);
    cdp.on("Log.entryAdded", ({ entry }) => {
      if (entry.text.includes("aria-hidden")) blocked.push(entry.text);
    });
    await cdp.send("Log.enable");
    await cdp.send("Accessibility.enable");
    await page.goto("/?kart=59.9100,10.7500,13");
    // The drawer, past the static copy that stands in for it until it mounts.
    const list = page.getByRole("region", { name: "Prosjektliste", exact: true });
    const card = list.locator("[data-card-link]").first();
    await expect(card).toBeVisible();
    await card.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#project-card-title")).toBeFocused();
    // The list under it is still hidden from assistive technology.
    await expect(list).toHaveCount(0);
    expect(blocked).toEqual([]);
  });

  test("projects open in their own drawer over the map and preserve map, history, and reading space", async ({
    page,
  }) => {
    // The list opens at the middle height, and unfolds to full height.
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    const expand = page.getByRole("button", {
      name: "Utvid prosjektlisten",
      exact: true,
    });
    await expand.click();
    await expectDrawerHeight(page, 1);
    await expect(
      page.getByRole("region", { name: "Prosjektliste", exact: true }),
    ).toBeVisible();
    const result = page
      .getByRole("region", { name: "Prosjektliste", exact: true })
      .getByRole("link", { name: new RegExp(project.title) })
      .first();
    const projectDrawer = page.locator("[data-project-drawer]");
    await result.click();
    await expect(page).toHaveURL(atProject);
    // A project opened from the list rests at the middle height over the
    // map, centered on it, with the list come down behind it.
    await expectDrawerHeight(page, 0.58, "project");
    await expectDrawerHeight(page, 0.58);
    await expect(page.locator("[data-map-controls]")).toBeVisible();
    await expect(
      page.locator(`[data-project-id="${project.id}"]`),
    ).toBeInViewport();
    await expect(projectDrawer.locator("[data-project-post]")).toBeVisible();
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(page).toHaveURL(atList);
    await expect(projectDrawer).toBeHidden();
    // Closed, it takes the list back to full height, focus on its card.
    await expectDrawerHeight(page, 1);
    await expect(result).toBeFocused();
    await result.click();
    await page.goBack();
    await expect(projectDrawer).toBeHidden();
    await expectDrawerHeight(page, 1);
    await page.goForward();
    await expectDrawerHeight(page, 0.58, "project");
    await page.reload();
    await expectDrawerHeight(page, 1, "project");
    // From the folded list, over the project on the map.
    await page.goto("/?kart=59.9100,10.7500,13");
    await expect(projectDrawer).toBeHidden();
    await foldList(page);
    // Until the map regroups at its new zoom, the shape can be hidden in a
    // group, and a key pressed on it would go elsewhere.
    const shape = page.locator(`[data-project-id="${project.id}"]`);
    await expect(shape).toBeVisible();
    await shape.press("Enter");
    await expect(page).toHaveURL(atProject);
    // Opened from the map, it rests at the middle height over it, and the
    // folded list stays folded behind it.
    await expectDrawerHeight(page, 0.58, "project");
    await expectDrawerHeight(page, compact);
    // Swiping the project away goes back to the folded list.
    // By its grip: the map controls ride above it.
    await swipeDown(page, projectDrawer.locator(":scope > [aria-hidden]"));
    await expect(page).toHaveURL(atList);
    await expect(projectDrawer).toBeHidden();
    await expectDrawerHeight(page, compact);
    // Folded, it stays at its top rather than scrolling to the project.
    await page.waitForTimeout(100);
    expect(
      await page
        .locator("[data-explorer-drawer] [data-drawer-scroll]")
        .evaluate((element) => element.scrollTop),
    ).toBe(0);
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
  });

  test("a photo tapped in an expanded card opens the project, not the lightbox", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("button", { name: "Utvid prosjektlisten", exact: true })
      .click();
    // The views are in settings, beside Logg inn.
    await page
      .locator("[data-map-bar]")
      .getByRole("button", { name: "Innstillinger", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Innstillinger" })
      .getByRole("button", { name: "Utvidet" })
      .click();
    const card = page
      .getByRole("region", { name: "Prosjektliste", exact: true })
      .locator("[data-card-id]")
      .filter({ has: page.getByRole("group", { name: /^Bilder av / }) })
      .first();
    const id = await card.getAttribute("data-card-id");
    await card
      .getByRole("group", { name: /^Bilder av / })
      .getByRole("button")
      .first()
      .tap();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id!)}`));
    await expect(page.getByRole("dialog", { name: /^Bilder av / })).toHaveCount(0);
  });

  test("sideways drags stay on the page unless a gallery can scroll that way", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("button", { name: "Utvid prosjektlisten", exact: true })
      .click();
    // The views are in settings, beside Logg inn.
    await page
      .locator("[data-map-bar]")
      .getByRole("button", { name: "Innstillinger", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Innstillinger" })
      .getByRole("button", { name: "Utvidet" })
      .click();
    const card = page
      .getByRole("region", { name: "Prosjektliste", exact: true })
      .locator("[data-card-id]")
      .filter({ has: page.getByRole("group", { name: /^Bilder av / }) })
      .filter({ has: page.getByRole("button", { name: /^Neste/ }) })
      .first();
    const gallery = card
      .getByRole("group", { name: /^Bilder av / })
      .locator("img")
      .first();
    await expect(gallery).toBeVisible();
    // Whether the first move of a drag by (dx, dy) from the element's
    // middle is cancelled, which is when swipe navigation takes a gesture.
    const firstMoveCancelled = (target: Locator, dx: number, dy: number) =>
      target.evaluate(
        (element, [dx, dy]) => {
          const rect = element.getBoundingClientRect();
          const x = rect.left + rect.width / 2;
          const y = rect.top + rect.height / 2;
          const touch = (dx: number, dy: number) =>
            new Touch({
              identifier: 1,
              target: element,
              clientX: x + dx,
              clientY: y + dy,
            });
          const event = (type: string, dx: number, dy: number) =>
            new TouchEvent(type, {
              bubbles: true,
              cancelable: true,
              touches: type === "touchend" ? [] : [touch(dx, dy)],
              changedTouches: [touch(dx, dy)],
            });
          element.dispatchEvent(event("touchstart", 0, 0));
          const move = event("touchmove", dx, dy);
          element.dispatchEvent(move);
          element.dispatchEvent(event("touchend", dx, dy));
          return move.defaultPrevented;
        },
        [dx, dy],
      );
    const title = card.getByRole("heading").first();
    expect(await firstMoveCancelled(title, 12, 2)).toBe(true);
    expect(await firstMoveCancelled(title, -12, 2)).toBe(true);
    // Up and down still scroll the list.
    expect(await firstMoveCancelled(title, 2, -12)).toBe(false);
    // The gallery runs round, so it scrolls either way: on to its next
    // photo, and back past its first to its last.
    expect(await firstMoveCancelled(gallery, -12, 2)).toBe(false);
    expect(await firstMoveCancelled(gallery, 12, 2)).toBe(false);
  });

  test("the sheet's head holds the logo and the place, the filters and the order end the quick filters, no count; the views are in settings' drawer", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,14");
    await page
      .getByRole("button", { name: "Utvid prosjektlisten", exact: true })
      .click();
    const list = page.getByRole("region", { name: "Prosjektliste", exact: true });
    // The rows and the map say how many; phones have no count.
    await expect(list.locator("[data-card-id]").first()).toBeVisible();
    await expect(list.getByRole("status")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Visning/ })).toHaveCount(0);
    const sort = page.getByRole("button", { name: /^Sorter prosjekter:/ });
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    const filterButton = filtersButton(page);
    const placeButton = filters.getByRole("button", { name: /^Sted/ });
    const brand = page
      .locator("[data-list-head]")
      .getByRole("link", { name: "Planfri hjem", exact: true });
    const chips = page.locator(
      "[data-explorer-drawer] [data-status-key-row] [data-status-key]",
    );
    const bar = page.locator("[data-map-bar]");

    // The logo, then the place at the line's end; the filters and the
    // order end the quick filters' row under it, past the chips, the
    // rows under that; the search stands over the map, in the bar the full
    // list stops under.
    const firstRow = list.locator("[data-card-id]").first();
    const [sortBox, filterBox, placeBox, brandBox, chipsBox, listBox, rowBox, barBox] =
      await Promise.all(
        [sort, filterButton, placeButton, brand, chips, list, firstRow, bar].map(
          (locator) => locator.boundingBox(),
        ),
      );
    const middle = (box: { y: number; height: number } | null) =>
      box!.y + box!.height / 2;
    const right = (box: { x: number; width: number } | null) =>
      box!.x + box!.width;
    expect(Math.abs(middle(placeBox) - middle(brandBox))).toBeLessThan(2);
    expect(Math.abs(middle(filterBox) - middle(sortBox))).toBeLessThan(1);
    expect(Math.abs(middle(chipsBox) - middle(sortBox))).toBeLessThan(2);
    expect(brandBox!.x - listBox!.x).toBeLessThanOrEqual(18);
    expect(right(brandBox)).toBeLessThan(placeBox!.x);
    expect(right(listBox) - right(placeBox)).toBeLessThan(18);
    expect(sortBox!.y).toBeGreaterThan(placeBox!.y + placeBox!.height - 1);
    expect(right(chipsBox)).toBeLessThanOrEqual(filterBox!.x);
    expect(right(filterBox)).toBeLessThanOrEqual(sortBox!.x + 1);
    expect(right(listBox) - right(sortBox)).toBeLessThan(18);
    expect(rowBox!.y).toBeGreaterThan(sortBox!.y + sortBox!.height - 1);
    expect(barBox!.y + barBox!.height).toBeLessThan(listBox!.y);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await shot(page, "mobile-list-rows");

    // Signed out, settings beside Logg inn hold the card layouts and dark
    // mode.
    await bar.getByRole("button", { name: "Innstillinger", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Innstillinger" });
    const compactRow = sheet.getByRole("button", { name: "Kompakt" });
    const expandedRow = sheet.getByRole("button", { name: "Utvidet" });
    await expect(compactRow).toHaveAttribute("aria-pressed", "true");
    await expect(expandedRow).toHaveAttribute("aria-pressed", "false");
    await expect(sheet.getByRole("switch", { name: "Mørk modus" })).toBeVisible();
    await shot(page, "mobile-settings-sheet");
    await expandedRow.click();
    await expect(sheet).toBeHidden();
    await bar.getByRole("button", { name: "Innstillinger", exact: true }).click();
    await expect(expandedRow).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });

  test("Les mer takes a project at the middle height to the full height", async ({
    page,
  }) => {
    await page.goto(aboveDrawer);
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    await expectDrawerHeight(page, 0.58, "project");
    const drawer = page.locator("[data-project-drawer]");
    await drawer.getByRole("button", { name: "Les mer", exact: true }).click();
    await expectDrawerHeight(page, 1, "project");
    // Dragged back to the middle height, the text folds as "Vis mindre" would.
    await drag(page, drawer.locator(":scope > [aria-hidden]"), 220);
    await expectDrawerHeight(page, 0.58, "project");
    await expect(
      drawer.getByRole("button", { name: "Les mer", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  test("a project tapped on the map opens at the middle height, centered above it", async ({
    page,
  }) => {
    await page.goto(aboveDrawer);
    const shape = page.locator(`[data-project-id="${project.id}"]`);
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    await expectDrawerHeight(page, 0.58, "project");
    // Centered in the map the drawer leaves open, at the same zoom.
    await expect
      .poll(() =>
        shape.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return [
            Math.round(box.x + box.width / 2 - window.innerWidth / 2),
            Math.round(box.y + box.height / 2 - (window.innerHeight * 0.42) / 2),
          ];
        }),
      )
      .toEqual([expect.closeTo(0, -1), expect.closeTo(0, -1)]);
    await expect
      .poll(() => new URL(page.url()).searchParams.get("kart"))
      .toMatch(/,13$/);
    // The map's controls stay above it; at full height they are covered.
    const controls = page.locator("[data-map-controls]");
    await expect(controls).toBeVisible();
    const drawer = page.locator("[data-project-drawer]");
    // A blur along the sheet's bottom edge, above its floating gap,
    // says the project goes on below.
    const fade = drawer.locator("[data-scroll-fade]");
    await expect
      .poll(() =>
        fade.evaluate((element) =>
          Math.abs(Math.round(window.innerHeight - element.getBoundingClientRect().bottom)),
        ),
      )
      .toBeLessThanOrEqual(8);
    await shot(page, "mobile-project-fade");
    await drawer.locator("[data-project-scroll]").hover();
    await page.mouse.wheel(0, 300);
    await expectDrawerHeight(page, 1, "project");
    await expect(controls).toBeHidden();
    await expect(fade).toHaveCount(0);
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(page).toHaveURL(atList);
    await expect(drawer).toBeHidden();
    await expectDrawerHeight(page, 0.58);
    // Back to the area it was opened from at the zoom it had.
    await expect
      .poll(() => new URL(page.url()).searchParams.get("kart"))
      .toMatch(/^59\.\d+,10\.7608,13$/);
  });

  test("a project's text keeps its lines as its drawer grows to full width", async ({
    page,
  }) => {
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await page
      .getByRole("region", { name: "Prosjektliste", exact: true })
      .getByRole("link", { name: new RegExp(project.title) })
      .first()
      .click();
    await expectDrawerHeight(page, 0.58, "project");
    const drawer = page.locator("[data-project-drawer]");
    // Long enough to break somewhere else 16px wider.
    await drawer
      .getByText(project.description.split("\n\n")[0], { exact: true })
      .evaluate((element) => {
        element.textContent = `${element.textContent} `.repeat(4);
        element.setAttribute("data-long-text", "");
      });
    const text = drawer.locator("[data-long-text]");
    const lines = () =>
      text.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return [...range.getClientRects()]
          .filter((rect) => rect.width > 8)
          .map((rect) => Math.round(rect.width));
      });
    const floating = await lines();
    expect(floating.length).toBeGreaterThan(2);
    const width = () =>
      drawer.evaluate((element) => element.getBoundingClientRect().width);
    const narrow = await width();
    // Sent to full height, and dragged there.
    await drawer.locator("[data-project-scroll]").hover();
    await page.mouse.wheel(0, 300);
    await expectDrawerHeight(page, 1, "project");
    // Edge to edge at full height, its text keeping the lines it had.
    await expect.poll(width).toBeGreaterThan(narrow);
    expect(await lines()).toEqual(floating);
    const top = await middleOf(drawer.getByRole("heading", { level: 1 }));
    await touchMove(page, top, { x: top.x, y: top.y + 200 });
    await expectDrawerHeight(page, 0.58, "project");
    // Floating again, it is free to fit the text anew.
    await expect(drawer.locator("[data-sheet-pinned]")).toHaveCount(0);
    expect(await lines()).toEqual(floating);
    await swipeUp(page, drawer);
    await expectDrawerHeight(page, 1, "project");
    expect(await lines()).toEqual(floating);
  });

  test("a touch on the map folds a project over it down to its header", async ({
    page,
  }) => {
    await page.goto(aboveDrawer);
    // From the list at the middle height, which folds under the project.
    await expectDrawerHeight(page, 0.58);
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    const drawer = page.locator("[data-project-drawer]");
    await expectDrawerHeight(page, 0.58, "project");
    await expectDrawerHeight(page, 0.58);
    // A finger across the map above it folds it down to its header, the
    // title and its buttons, what's under it out of sight below, and
    // folds the list down under it; the project stays open.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await expectDrawerHeight(page, compact);
    await expect(drawer.locator("[data-project-close]")).toBeInViewport();
    await expect
      .poll(() =>
        drawer
          .locator("[data-project-header]")
          .evaluate((element) => window.innerHeight - element.getBoundingClientRect().bottom),
      )
      // The folded sheet floats 8px over the bottom, its header's room inside it.
      .toBeLessThanOrEqual(20);
    await expect
      .poll(() =>
        drawer.evaluate(
          (element) => window.innerHeight - element.getBoundingClientRect().top,
        ),
      )
      .toBeLessThan(viewport.height * 0.45);
    await expect(drawer.locator("[data-scroll-fade]")).toHaveCount(0);
    await expect(page).toHaveURL(atProject);
    await expect(page.locator("[data-map-controls]")).toBeVisible();
    await shot(page, "mobile-project-folded");
    // A tap on it unfolds it, and the list with it.
    await drawer.locator(":scope > [aria-hidden]").tap();
    await expectDrawerHeight(page, 0.58, "project");
    await expectDrawerHeight(page, 0.58);
    // Folded again, a flick down closes it, short as it is, and the list
    // comes back up to the middle height.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    const grip = await middleOf(drawer.locator(":scope > [aria-hidden]"));
    await touchMove(page, grip, { x: grip.x, y: viewport.height - 2 }, { steps: 3 });
    await expect(page).toHaveURL(atList);
    await expect(drawer).toBeHidden();
    await expectDrawerHeight(page, 0.58);
  });

  test("a tap on the map closes a project opened from it", async ({ page }) => {
    await page.goto("/?kart=59.9100,10.7500,13");
    await foldList(page);
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    const drawer = page.locator("[data-project-drawer]");
    await expectDrawerHeight(page, 0.58, "project");
    // A drag folds it; it stays open.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await expect(page).toHaveURL(atProject);
    // A tap closes it at once, back to the folded list it was opened over.
    await page.touchscreen.tap(40, 60);
    await expect(page).toHaveURL(atList);
    await expect(drawer).toBeHidden();
    await expectDrawerHeight(page, compact);
  });

  test("a project that zoomed the map far in flies back out on closing", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/?kart=59.9100,10.7500,6");
    await expectDrawerHeight(page, 0.58);
    const kart = () => new URL(page.url()).searchParams.get("kart")!;
    await expect.poll(kart).toMatch(/,6$/);
    const before = kart().split(",").map(Number);
    // Grouped at this zoom: opened from its stand-in, as from the list.
    await page.locator(`[data-project-id="${project.id}"]`).dispatchEvent("click");
    await expect(page).toHaveURL(atProject);
    await expect.poll(() => Number(kart().split(",")[2])).toBeGreaterThan(10);
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(page).toHaveURL(atList);
    await expectDrawerHeight(page, 0.58);
    // Back where it was, at the zoom it had.
    await expect.poll(() => kart().split(",").map(Number)).toEqual([
      expect.closeTo(before[0], 2),
      expect.closeTo(before[1], 2),
      6,
    ]);
  });

  test("a project closed after the map was moved leaves the map there", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,13");
    await foldList(page);
    const shape = page.locator(`[data-project-id="${project.id}"]`);
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    await expectDrawerHeight(page, 0.58, "project");
    // Where on screen the project lies: the drawer's height changes the
    // view the URL names, not what is where.
    const at = () =>
      shape.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return [Math.round(box.x), Math.round(box.y)];
      });
    const opened = await at();
    await touchMove(page, { x: 160, y: 60 }, { x: 60, y: 160 }, { steps: 10 });
    await expect.poll(at).not.toEqual(opened);
    await page.waitForTimeout(600);
    const moved = await at();
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(page).toHaveURL(atList);
    await expectDrawerHeight(page, compact);
    await page.waitForTimeout(500);
    expect(await at()).toEqual(moved);
  });

  test("a project opened from the full list closes back to it, scrolled and ordered as it was", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("button", { name: "Utvid prosjektlisten", exact: true })
      .click();
    await expectDrawerHeight(page, 1);
    const scroller = page.locator(
      "[data-explorer-drawer] [data-drawer-scroll]",
    );
    const cards = scroller.locator("[data-card-id]");
    const order = () =>
      cards.evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-card-id")),
      );
    await scroller.evaluate((element) => {
      element.scrollTop = 600;
    });
    const before = { order: await order(), scroll: 600 };
    // The card nearest the top of what shows.
    const id = await scroller.evaluate((element) => {
      const top = element.getBoundingClientRect().top + 40;
      return [...element.querySelectorAll("[data-card-id]")]
        .find((card) => card.getBoundingClientRect().top >= top)!
        .getAttribute("data-card-id")!;
    });
    await scroller
      .locator(`[data-card-id="${id}"]`)
      .getByRole("link")
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id!)}(\\?|$)`));
    await expectDrawerHeight(page, 0.58, "project");
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(page).toHaveURL(atList);
    await expectDrawerHeight(page, 1);
    await page.waitForTimeout(600);
    expect(await order()).toEqual(before.order);
    expect(await scroller.evaluate((element) => element.scrollTop)).toBe(
      before.scroll,
    );
    // Brought down over the map, the list follows the map again.
    await page
      .getByRole("button", { name: "Vis mer av kartet", exact: true })
      .click();
    await expectDrawerHeight(page, compact);
  });

  test("the list rests at the middle height, the map above it", async ({
    page,
  }) => {
    await page.goto("/");
    await foldList(page);
    const handle = page.getByRole("button", {
      name: "Utvid prosjektlisten",
      exact: true,
    });
    // A swipe up from the folded list stops at the middle height.
    await swipeUp(page, handle);
    await expectDrawerHeight(page, 0.58);
    const list = page.getByRole("region", {
      name: "Prosjektliste",
      exact: true,
    });
    const result = list
      .getByRole("link", { name: new RegExp(project.title) })
      .first();
    await expect(result).toBeInViewport();
    await expect(page.locator("[data-map-controls]")).toBeVisible();
    // Held to the screen's edge beside the sheet, in its viewport.
    await expect(
      page.locator(
        "[data-slot=drawer-viewport]:has([data-explorer-drawer]) > [data-scroll-fade]",
      ),
    ).toHaveCount(1);
    await shot(page, "mobile-list-middle");
    // A project opened from it rests at the same height over it.
    await result.click();
    await expect(page).toHaveURL(atProject);
    await expectDrawerHeight(page, 0.58, "project");
    await expectDrawerHeight(page, 0.58);
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(page).toHaveURL(atList);
    await expectDrawerHeight(page, 0.58);
    await expect(result).toBeFocused();
    // The handle opens it the rest of the way.
    await handle.click();
    await expectDrawerHeight(page, 1);
  });

  test("a scrolled list at the middle height scrolls back to its top before the drawer folds", async ({
    page,
  }) => {
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    const list = page.locator("[data-explorer-drawer] [data-drawer-scroll]");
    // As if scrolled at the full height and brought back down.
    await list.evaluate((element) => {
      element.scrollTop = 120;
    });
    await expect(list).toHaveAttribute("data-scrolled", "");
    const box = (await list.boundingBox())!;
    const x = box.x + box.width / 2;
    // On the rows, below the head stuck at the list's top.
    const y = box.y + 100;
    // A short swipe down scrolls the list, not the drawer.
    await touchMove(page, { x, y }, { x, y: y + 80 }, { steps: 12 });
    await expectDrawerHeight(page, 0.58);
    await expect
      .poll(() => list.evaluate((element) => element.scrollTop))
      .toBeLessThan(120);
    // Back at the top, the next swipe down folds it.
    await list.evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect(list).not.toHaveAttribute("data-scrolled");
    await touchMove(page, { x, y }, { x, y: y + 200 }, { steps: 12 });
    await expectDrawerHeight(page, compact);
  });

  test("panning the map folds the list down from the middle height", async ({
    page,
  }) => {
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    // The page hydrates before the map's code has come.
    await expect(page.locator("[data-map-view]")).toBeVisible();
    // A finger across the map above the list, not on the list itself.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expectDrawerHeight(page, compact);
  });

  test("the map credits start folded behind a button and fold again once the map is moved", async ({
    page,
  }) => {
    await page.goto("/");
    const credits = page.locator("#map-credits");
    const toggle = page.getByRole("button", { name: "Kartkilder" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(credits).toBeHidden();
    await toggle.click();
    await expect(credits).toContainText("OpenStreetMap");
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(credits).toBeHidden();
  });

  test("zooming the map folds the list down from the middle height", async ({
    page,
  }) => {
    await page.goto("/");
    const expand = page.getByRole("button", {
      name: "Utvid prosjektlisten",
      exact: true,
    });
    await expectDrawerHeight(page, 0.58);
    await expect(page.locator("[data-map-view]")).toBeVisible();
    // Two fingers spread apart on the map above the list.
    const session = await page.context().newCDPSession(page);
    const pinch = (type: "touchStart" | "touchMove" | "touchEnd", spread = 0) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd"
            ? []
            : [
                { x: 180, y: 140 - spread, id: 0 },
                { x: 180, y: 180 + spread, id: 1 },
              ],
      });
    await pinch("touchStart");
    for (let step = 1; step <= 8; step++) await pinch("touchMove", step * 6);
    await pinch("touchEnd");
    await session.detach();
    await expectDrawerHeight(page, compact);
    // As does a double tap.
    await swipeUp(page, expand);
    await expectDrawerHeight(page, 0.58);
    await page.locator("[data-project-map]").dblclick({ position: { x: 120, y: 100 } });
    await expectDrawerHeight(page, compact);
  });

  test("wheel and touch expand the map drawer before scrolling list, project, and account content", async ({
    page,
  }) => {
    await page.goto(projectPath);
    await expectDrawerHeight(page, 1, "project");
    // The project drawer has no lower heights; it scrolls right away.
    const content = page.locator("[data-project-scroll]");
    await content.hover();
    await page.mouse.wheel(0, 300);
    await expect
      .poll(() => content.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    await expectDrawerHeight(page, 1, "project");
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expectDrawerHeight(page, 0.58);
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    await filters.hover();
    await page.mouse.wheel(0, 200);
    await expectDrawerHeight(page, 1);
    await page
      .getByRole("button", { name: "Vis mer av kartet", exact: true })
      .click();
    await expectDrawerHeight(page, compact);
    // A swipe up stops at the middle height, the next goes on to the top.
    await swipeUp(page, filters);
    await expectDrawerHeight(page, 0.58);
    await swipeUp(page, filters);
    await expectDrawerHeight(page, 1);
    // Logging in asks in a sheet over the drawer, which stays put.
    await page.getByRole("button", { name: "Logg inn", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Logg inn" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Logg inn" })).toHaveCount(0);
    await expectDrawerHeight(page, 1);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("a sideways swipe on the map pans it, not the browser's history", async ({
    page,
  }) => {
    await page.goto("/");
    const map = page.locator("[data-project-map] [data-map-view]");
    await expect(map).toBeVisible();
    // A move within the map's click tolerance is left to the browser by
    // the map; that first move is when a browser with swipe navigation takes
    // the gesture. Chromium holds such small moves back from the page, so
    // they're dispatched directly.
    const smallMoveCancelled = await map.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const touch = (x: number) =>
        new Touch({
          identifier: 1,
          target: element,
          clientX: x,
          clientY: rect.top + 100,
        });
      const event = (type: string, x: number) =>
        new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          touches: type === "touchend" ? [] : [touch(x)],
          changedTouches: [touch(x)],
        });
      const x = rect.left + 40;
      element.dispatchEvent(event("touchstart", x));
      const move = event("touchmove", x + 1);
      element.dispatchEvent(move);
      element.dispatchEvent(event("touchend", x + 1));
      return move.defaultPrevented;
    });
    expect(smallMoveCancelled).toBe(true);
    const view = () => new URL(page.url()).searchParams.get("kart");
    await expect.poll(view).not.toBeNull();
    const before = view();
    const box = (await map.boundingBox())!;
    const x = box.x + 40;
    const y = box.y + Math.min(box.height / 2, 120);
    await touchMove(page, { x, y }, { x: x + 180, y }, { steps: 12 });
    await expect.poll(view).not.toBe(before);
  });

  test("a modal sheet pushes the page back, and lets it go as it closes", async ({
    page,
  }) => {
    await page.goto("/");
    const root = page.locator("html");
    const pageScale = () =>
      page.evaluate(() => getComputedStyle(document.body).scale);
    await expect(
      page.getByRole("region", { name: "Filtrer prosjekter", exact: true }),
    ).toBeVisible();
    // The list's own drawer is part of the page, not a sheet over it.
    await expect(root).not.toHaveAttribute("data-pushed");
    expect(await pageScale()).toBe("none");
    await filtersButton(page).click();
    const sheet = page.getByRole("dialog", { name: "Filtre", exact: true });
    await expect(sheet).toBeVisible();
    await expect(root).toHaveAttribute("data-pushed");
    expect(Number(await pageScale())).toBeLessThan(1);
    // The sheet, in the top layer, is not pushed with it.
    const box = await sheet.boundingBox();
    expect(box?.width).toBe(viewport.width);
    await shot(page, "pushed-filters");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(root).not.toHaveAttribute("data-pushed");
    expect(await pageScale()).toBe("none");
  });

  test("a sheet is dragged closed from its top, and springs back from a short drag", async ({
    page,
  }) => {
    await page.goto("/");
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    // A tap still chooses.
    await filtersButton(page).click();
    const sheet = page.getByRole("dialog", { name: "Filtre", exact: true });
    await sheet.getByRole("button", { name: /^Status/ }).click();
    const status = sheet.getByRole("listbox", {
      name: "Prosjektstatus",
      exact: true,
    });
    await expect(status).toBeVisible();
    const sheetTop = () =>
      sheet.evaluate(
        (element) => element.firstElementChild!.getBoundingClientRect().top,
      );
    const rest = await sheetTop();
    await status.getByRole("option", { name: /^Ferdigstilt/ }).tap();
    await expect(status.getByRole("option", { selected: true })).toHaveCount(3);
    // A short, slow drag follows the finger, then springs back.
    let dragged = 0;
    await drag(page, status.getByRole("option").first(), 60, {
      steps: 20,
      stepMs: 40,
      before: async () => {
        dragged = (await sheetTop()) - rest;
      },
    });
    expect(dragged).toBeGreaterThan(30);
    await expect(status).toBeVisible();
    await expect.poll(sheetTop).toBeCloseTo(rest, 0);
    // Up never moves it up.
    await drag(page, status.getByRole("option").first(), -80, {
      before: async () => {
        expect(await sheetTop()).toBeCloseTo(rest, 0);
      },
    });
    await expect(status).toBeVisible();
    // A quick drag down closes it, from a list that doesn't scroll.
    await drag(page, status.getByRole("option").first(), 220);
    await expect(sheet).toBeHidden();
    await expect(filtersButton(page)).toHaveAttribute("data-active");
    // A list that scrolls closes from its top: "Sted"'s, on a screen too
    // short for all its places.
    await page.setViewportSize({ width: viewport.width, height: 420 });
    await filters.getByRole("button", { name: /^Sted/ }).click();
    const place = page.getByRole("listbox", { name: "Sted", exact: true });
    await expect(place).toBeVisible();
    // Past half its height.
    await drag(page, place.getByRole("option").first(), 220, { steps: 8 });
    await expect(place).toBeHidden();
    // Scrolled down, a drag first scrolls the list back to its top.
    await filters.getByRole("button", { name: /^Sted/ }).click();
    await expect(place).toBeVisible();
    await place.evaluate((element) => (element.scrollTop = 120));
    await drag(page, place.getByRole("option").nth(4), 60, {
      steps: 10,
      stepMs: 30,
    });
    await expect(place).toBeVisible();
    await expect.poll(() => place.evaluate((element) => element.scrollTop)).toBeLessThan(120);
    // Its handle drags it wherever the list is.
    await place.evaluate((element) => (element.scrollTop = 120));
    await drag(page, place.locator("[data-swipe-handle]"), 220, { steps: 8 });
    await expect(place).toBeHidden();
    await expect(
      filters.getByRole("button", { name: "Sted: Norge", exact: true }),
    ).toBeVisible();
  });

  test("a sheet blurs out at its end only while there is more below", async ({
    page,
  }) => {
    await page.goto("/");
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    // How far an edge's blur has come in (see `EdgeBlur`).
    const opacity = (menu: Locator) =>
      menu.evaluate((element) =>
        Number(
          getComputedStyle(
            element.parentElement!.querySelector(
              "[data-slot=choice-fade][data-edge=bottom]",
            )!,
          ).getPropertyValue("--edge-in"),
        ),
      );
    // More below: a whole blur at the end, part of it near the end, none
    // there. "Sted"'s, on a screen too short for all its places.
    await page.setViewportSize({ width: viewport.width, height: 420 });
    await filters.getByRole("button", { name: /^Sted/ }).click();
    const place = page.getByRole("listbox", { name: "Sted", exact: true });
    await expect(place).toBeVisible();
    await expect.poll(() => opacity(place)).toBe(1);
    // Nothing above yet; scrolled, the top blurs in under the title.
    const topFade = (menu: Locator) =>
      menu.evaluate((element) =>
        Number(
          getComputedStyle(
            element.querySelector("[data-slot=choice-fade][data-edge=top]")!,
          ).getPropertyValue("--edge-in"),
        ),
      );
    await expect.poll(() => topFade(place)).toBe(0);
    await place.evaluate((element) => (element.scrollTop = 16));
    await expect.poll(() => topFade(place)).toBeCloseTo(0.5, 1);
    await place.evaluate((element) => (element.scrollTop = 60));
    // Mid-list, both ends show more.
    await expect.poll(() => topFade(place)).toBe(1);
    await expect.poll(() => opacity(place)).toBe(1);
    await shot(page, "mobile-sheet-both-fades");
    await place.evaluate((element) => {
      element.scrollTop = element.scrollHeight - element.clientHeight - 16;
    });
    await expect.poll(() => opacity(place)).toBeCloseTo(0.5, 1);
    await place.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect.poll(() => opacity(place)).toBe(0);
    // The last option is in full view, and the blur doesn't take its taps.
    const last = place.getByRole("option").last();
    const reachable = await last.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const scroller = element.closest("[role=listbox]")!.getBoundingClientRect();
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.bottom - 2,
      );
      return rect.bottom <= scroller.bottom && !!hit && element.contains(hit);
    });
    expect(reachable).toBe(true);
    await last.click();
    await expect(place).toBeHidden();
  });

  test("the place sheet lays its places two to a row, under their headings", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("region", { name: "Filtrer prosjekter", exact: true })
      .getByRole("button", { name: /^Sted/ })
      .click();
    const place = page.getByRole("listbox", { name: "Sted", exact: true });
    await expect(place).toBeVisible();
    const box = async (name: string) =>
      (await place.getByRole("option", { name, exact: true }).boundingBox())!;
    // Side by side: "Nær meg" and Norway, then Oslo and Bergen.
    for (const [left, right] of [["Nær meg", "Norge"], ["Oslo", "Bergen"]]) {
      const [a, b] = [await box(left), await box(right)];
      expect(Math.round(a.y)).toBe(Math.round(b.y));
      expect(b.x).toBeGreaterThan(a.x + a.width - 1);
    }
    await expect(place.getByRole("group", { name: "Byer", exact: true })).toBeVisible();
    await expect(place.getByRole("group", { name: "Fylker", exact: true })).toBeAttached();
  });

  test("a tap switches the map layer and leaves the sheet open, though Safari doesn't focus what it taps", async ({
    page,
  }) => {
    // As in Safari: pressing a button leaves focus on the body, not the button.
    await page.addInitScript(() =>
      document.addEventListener(
        "mousedown",
        (event) => {
          if (!(event.target as Element).closest("button")) return;
          event.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
        },
        true,
      ),
    );
    await page.goto("/");
    const map = page.locator("[data-project-map]");
    await expect(map).toHaveAttribute("data-map-style", "standard");
    await page.getByRole("button", { name: "Kartlag", exact: true }).tap();
    // Phones choose from a sheet, not the desktop menu.
    const sheet = page.getByRole("dialog", { name: "Kartlag" });
    await expect(sheet).toBeVisible();
    await expect(page.getByRole("group", { name: "Kartlag" })).toHaveCount(0);
    await sheet.getByRole("button", { name: "OpenStreetMap", exact: true }).tap();
    await expect(map).toHaveAttribute("data-map-style", "osm");
    // It stays open as layers are chosen, so they can be compared.
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("button", { name: "OpenStreetMap", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await sheet.getByRole("button", { name: "Oversiktskart", exact: true }).tap();
    await expect(map).toHaveAttribute("data-map-style", "standard");
    await expect(sheet).toBeVisible();
  });

  test("filters and keyboard search work at full and compact map heights", async ({
    page,
  }) => {
    await page.goto("/");
    // Category and status share one sheet, behind one button.
    const filterButton = filtersButton(page);
    await expect(filterButton).not.toHaveAttribute("data-active");
    await filterButton.click();
    const sheet = page.getByRole("dialog", { name: "Filtre", exact: true });
    await expectMenuFits(sheet.locator(":scope > div"));
    const categoryRow = sheet.getByRole("button", { name: /^Kategori/ });
    const statusRow = sheet.getByRole("button", { name: /^Status/ });
    // Titled as the sort sheet is, it opens with its sections closed, the
    // categories reading as nothing while none is chosen.
    await expect(sheet.locator("[data-slot=filter-title]")).toHaveText(
      "Filtrer prosjekter",
    );
    // The filters' sheet holds no search: that's the bar's, over the map.
    await expect(sheet.getByRole("textbox")).toHaveCount(0);
    await expect(categoryRow).toHaveAttribute("aria-expanded", "false");
    await expect(
      sheet.getByRole("listbox", { name: "Kategori", exact: true }),
    ).toBeHidden();
    await expect(categoryRow).toHaveText("KategoriAlle");
    await expect(statusRow).toHaveAttribute("aria-expanded", "false");
    // A row opens its options; the other row stays.
    await statusRow.click();
    const status = sheet.getByRole("listbox", {
      name: "Prosjektstatus",
      exact: true,
    });
    await expectMenuFits(status);
    await expect(statusRow).toHaveAttribute("aria-expanded", "true");
    await expect(categoryRow).toBeVisible();
    await expect(status.getByRole("option", { selected: true })).toHaveCount(
      4,
    );
    await shot(page, "mobile-status-sheet");
    await status
      .getByRole("option", { name: "Ferdigstilt", exact: true })
      .click();
    await expect(status.getByRole("option", { selected: true })).toHaveCount(
      3,
    );
    // Another row opens in its place, below the first.
    await categoryRow.click();
    await expect(status).toBeHidden();
    await expect(statusRow).toHaveAttribute("aria-expanded", "false");
    await expect(
      sheet.getByRole("listbox", { name: "Kategori", exact: true }),
    ).toBeVisible();
    const categoryBox = await categoryRow.boundingBox();
    const statusBox = await statusRow.boundingBox();
    expect(statusBox!.y).toBeGreaterThan(categoryBox!.y);
    await expect(statusRow).toBeInViewport();
    // Chosen again, it folds back to both rows.
    await categoryRow.click();
    await expect(
      sheet.getByRole("listbox", { name: "Kategori", exact: true }),
    ).toBeHidden();
    await categoryRow.click();
    await sheet
      .getByRole("option", { name: project.categories[0], exact: true })
      .click();
    await expect(categoryRow).toContainText(project.categories[0]);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(filterButton).toBeFocused();
    await expect(filterButton).toHaveAttribute("data-active");
    // The list has no reset of its own: it is in the sheet, by its title.
    await expect(
      page.getByRole("button", { name: "Nullstill filtre", exact: true }),
    ).toHaveCount(0);
    await filterButton.click();
    const reset = sheet.getByRole("button", {
      name: "Nullstill filtre",
      exact: true,
    });
    await reset.click();
    await expect(reset).toHaveCount(0);
    await expect(categoryRow).toHaveText("KategoriAlle");
    await expect(sheet).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(filterButton).not.toHaveAttribute("data-active");
    await swipeDown(
      page,
      page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }),
    );
    await expectDrawerHeight(page, compactHeight / viewport.height);
    const search = page
      .locator("[data-map-bar]")
      .getByRole("combobox", { name: "Søk etter prosjekt eller sted" });
    const results = page.getByRole("listbox", { name: "Søkeforslag", exact: true });
    // In it, the list stays folded, and what it finds shows under the bar:
    // empty, the places to go to.
    await search.click();
    await expectDrawerHeight(page, compactHeight / viewport.height);
    await expect(results.getByRole("option", { name: /^Nær meg/ })).toBeVisible();
    await expect(results.getByRole("option", { name: /^Oslo/ })).toBeVisible();
    await shot(page, "mobile-search-open");
    await search.fill("Ingen slike prosjekter");
    await expect(results.getByRole("option")).toHaveCount(0);
    await expect(results).toContainText("Ingen prosjekter, steder eller utviklere passer søket.");
    // Enter shows every hit in the list, raised to the middle height.
    await search.press("Enter");
    await expect(results).toBeHidden();
    await expectDrawerHeight(page, 0.58);
    await expect(
      page
        .getByRole("region", { name: "Prosjektliste", exact: true })
        .getByRole("heading", { name: "Ingen treff", exact: true }),
    ).toBeVisible();
    // Enter, on no row, takes every hit, even with one project found,
    // keeping the search; the filters' button marks only the filters.
    await search.click();
    await search.fill(project.title);
    await expect(results.locator("[data-search-project]").first()).toHaveAttribute(
      "data-search-project",
      project.id,
    );
    await search.press("Enter");
    await expect(search).not.toBeFocused();
    await expect(page).not.toHaveURL(atProject);
    await expect(search).toHaveValue(project.title);
    await expect(filterButton).not.toHaveAttribute("data-active");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await page
      .locator("[data-map-bar]")
      .getByRole("button", { name: "Tøm søk", exact: true })
      .click();
    // ✕ empties it and closes its results.
    await expect(search).toHaveValue("");
    await expect(search).not.toBeFocused();
    await expect(results).toBeHidden();
    // Empty, while they show, it closes them.
    await search.click();
    await expect(results).toBeVisible();
    await page
      .locator("[data-map-bar]")
      .getByRole("button", { name: "Lukk søk", exact: true })
      .click();
    await expect(results).toBeHidden();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
  });

  test("overview, timeline, and discussion remain readable without horizontal overflow", async ({
    page,
  }) => {
    await page.goto(projectPath);
    await expect(
      page.getByRole("region", { name: "Om prosjektet", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: /^Oppdateringer/ }).click();
    const timeline = page.getByRole("region", {
      name: "Prosjektoppdateringer",
      exact: true,
    });
    await expect(
      timeline.getByRole("heading", { name: "Nye byrom tar form" }),
    ).toBeVisible();
    await timeline
      .locator("[data-comments-toggle]")
      .first()
      .click();
    await expect(
      timeline
        .getByRole("region", {
          name: "Kommentarer til oppdateringen",
          exact: true,
        })
        .first(),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() =>
          [
            ...document.querySelectorAll(
              "[data-project-post], [data-project-scroll]",
            ),
          ].every((element) => element.scrollWidth <= element.clientWidth),
        ),
      )
      .toBe(true);
    await shot(page, `project-discussion-${viewport.width}`);
  });

  test("with nothing matching, a note above the drawer clears the filters", async ({
    page,
  }) => {
    await page.goto("/?status=completed&kategori=Drikkevann");
    const note = page.getByRole("button", {
      name: "Ingen treff med filtrene, nullstill filtre",
      exact: true,
    });
    await expect(note).toBeVisible();
    // The credits fold to make room for it.
    await expect(page.locator("#map-credits")).toHaveCount(0);
    // Just above the drawer.
    const noteBox = (await note.boundingBox())!;
    const drawerBox = (await page
      .locator("[data-explorer-drawer]")
      .boundingBox())!;
    const gap = drawerBox.y - (noteBox.y + noteBox.height);
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(40);
    await shot(page, `nothing-matches-${viewport.width}`);
    await note.click();
    await expect(note).toBeHidden();
    await expect(page).not.toHaveURL(/kategori=/);
  });
});

test("saved projects keep their collection and full reading height", async ({
  page,
  context,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const person = await member({
    username: uniqueName("drawer"),
  });
  await signIn(context, person);
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "save", projectId: project.id, saved: true },
        person,
      )
    ).ok(),
  ).toBe(true);
  await page.goto("/");
  // Desktop markup comes first here, then the mobile drawer replaces it.
  await expect(page.locator("[data-explorer-drawer]")).toBeVisible();
  await openSaved(page);
  // Panels open in drawers of their own, over the explorer where it was.
  await expectDrawerHeight(page, 1, "saved");
  await expectDrawerHeight(page, 0.58);
  await page
    .getByRole("region", { name: "Lagret", exact: true })
    .getByRole("link", { name: new RegExp(project.title) })
    .first()
    .click();
  await expectDrawerHeight(page, 1, "project");
  await page
    .getByRole("button", { name: "Lukk prosjekt", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Lagret", exact: true, level: 1 }),
  ).toBeVisible();
  await expectDrawerHeight(page, 1, "saved");
});

test.describe("desktop explorer", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  const oslo = "/?kart=59.9100,10.7500,13";
  const listRegion = (page: Page) =>
    page.getByRole("region", { name: "Prosjektliste", exact: true });
  const card = (page: Page, title: string) =>
    listRegion(page).getByRole("link", { name: new RegExp(`^${title} · `) });
  /** Two map views within a hair of each other, at one zoom. */
function nearView(a: string, b: string) {
  const [x, y] = [a, b].map((view) => view.split(",").map(Number));
  return (
    x[2] === y[2] &&
    Math.abs(x[0] - y[0]) <= 0.0002 &&
    Math.abs(x[1] - y[1]) <= 0.0002
  );
}
const mapParam = (page: Page) => new URL(page.url()).searchParams.get("kart");

  test("the sort and filter dropdowns keep the page behind from hovering, and a click there only closes them", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(oslo);
    // The map's count narrows the sort's trigger: measured once it shows.
    await expect(page.getByRole("status", { name: /^\d+ på kartet$/ })).toBeVisible();
    // The list moves to what the map shows: measured once its rows are
    // still.
    await expect
      .poll(() =>
        listRegion(page).evaluate(
          (element) => element.getAnimations({ subtree: true }).length,
        ),
      )
      .toBe(0);
    const first = listRegion(page).locator("[data-card-id] a").first();
    await expectDropdown(
      page,
      page.getByRole("button", { name: /^Sorter prosjekter:/ }),
      page.getByRole("listbox", { name: "Sorter prosjekter", exact: true }),
      // The fourth row: the menu, dropping from the end of the chips' row,
      // covers the first ones' middles.
      listRegion(page).locator("[data-card-id] a").nth(3),
    );
    await expectDropdown(
      page,
      page.getByRole("button", { name: "Filtre", exact: true }),
      page.locator("[data-filter-popover]"),
      // Clear of the popover, which covers the list's first rows.
      page.getByRole("button", { name: "Skjul prosjektlisten", exact: true }),
    );
    // Closed, the list is back to hand.
    const url = page.url();
    await first.click();
    await expect(page).not.toHaveURL(url);
  });

  test("the map's layer menu is a dropdown, and stays open as layers are chosen", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(oslo);
    const trigger = page.getByRole("button", { name: "Kartlag", exact: true });
    const popup = page.getByRole("group", { name: "Kartlag" });
    await expectDropdown(
      page,
      trigger,
      popup,
      // Under the layer button, clear of the menu above it.
      page.getByRole("button", { name: "Zoom inn", exact: true }),
    );
    // Choosing a layer leaves it open, so layers can be compared.
    await trigger.click();
    const osm = popup.getByRole("button", { name: "OpenStreetMap", exact: true });
    await osm.click();
    await expect(osm).toHaveAttribute("aria-pressed", "true");
    await expect(popup).toBeVisible();
  });

  test("Tidsreise shows the map and list as they stand in a year, and keeps it in the URL", async ({
    page,
  }) => {
    const now = new Date().getFullYear();
    const year = () => new URL(page.url()).searchParams.get("ar");
    await page.goto(oslo);
    // A mode, in Visninger: not among Kartlag's layers.
    await page.getByRole("button", { name: "Kartlag", exact: true }).click();
    await expect(page.getByRole("switch", { name: "Tidsreise" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Visninger", exact: true }).click();
    const toggle = page.getByRole("switch", { name: "Tidsreise" });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-mode-on]")).toBeVisible();
    // Its bar stands over the map, not in the list.
    await expect(page.locator("[data-time-travel-bar]")).toBeVisible();
    await expect(page.locator("[data-explorer-drawer] [data-year-slider], [data-sidebar-mode] [data-year-slider]")).toHaveCount(0);
    const bar = page.getByRole("group", { name: "Tidsreise" });
    const slider = bar.getByRole("slider", { name: "År" });
    // It starts at this year, with every project as it stands.
    await expect(bar.locator("[data-year]")).toHaveText(String(now));
    // The count under it says how many there are then, the year said once.
    await expect(page.locator("[data-year-count]")).toHaveAttribute(
      "aria-label",
      new RegExp(` i ${now}$`),
    );
    await expect(page.locator("[data-year-count]")).not.toContainText(String(now));
    await expect.poll(year).toBe(String(now));
    const park = page.locator('[data-card-id="middelalderparken"]');
    await expect(park).toContainText("Ferdigstilt");

    // Rewound past when it was there, the park leaves the list and the map.
    await slider.focus();
    await page.keyboard.press("Home");
    const first = Number(await slider.getAttribute("min"));
    await expect(bar.locator("[data-year]")).toHaveText(String(first));
    await expect.poll(year).toBe(String(first));
    await expect(park).toHaveCount(0);
    await expect(
      page.locator('[data-project-id="middelalderparken"], [data-project-dot="middelalderparken"]'),
    ).toHaveCount(0);

    // A shared year opens on it, and on what's done that year.
    await page.goto(`${oslo}&ar=2035`);
    await expect(page.locator("[data-year-count]")).toHaveAttribute(
      "aria-label",
      / i 2035$/,
    );
    const quay = page.locator('[data-card-id="gronlikaia"]');
    await expect(quay).toContainText("Ferdigstilt");
    await expect(page.locator('[data-project-id="gronlikaia"]')).toHaveAttribute(
      "aria-label",
      "Grønlikaia, Ferdigstilt",
    );
    const opening = page.locator("[data-year-opening]");
    await expect(opening).toHaveAccessibleName(/åpner i 2035$/);
    await opening.click();
    await expect(opening).toHaveAttribute("aria-pressed", "true");
    await expect(quay).toBeVisible();
    // Oslo Horisont is done by 2030: there, but not opening.
    await expect(page.locator('[data-card-id="oslo-horisont"]')).toHaveCount(0);
    await opening.click();
    await expect(page.locator('[data-card-id="oslo-horisont"]')).toContainText(
      "Ferdigstilt",
    );

    // Pressing the year goes back to this year.
    await bar.locator("[data-year]").click();
    await expect(bar.locator("[data-year]")).toHaveText(String(now));
    await expect.poll(year).toBe(String(now));

    // Kollektivtransport turned on turns it off: one mode at a time.
    await page.getByRole("button", { name: "Visninger", exact: true }).click();
    await page.getByRole("switch", { name: "Kollektivtransport" }).click();
    await expect(page.getByRole("switch", { name: "Tidsreise" })).not.toBeChecked();
    await page.getByRole("switch", { name: "Tidsreise" }).click();
    await expect(page.getByRole("switch", { name: "Kollektivtransport" })).not.toBeChecked();
    await page.keyboard.press("Escape");

    // Off by its bar's ✕, the bar is gone, the year leaves the URL and
    // each project is as it stands.
    await page.getByRole("button", { name: "Slå av tidsreise", exact: true }).click();
    await expect(bar).toHaveCount(0);
    await expect(page.locator("[data-mode-on]")).toHaveCount(0);
    await expect.poll(year).toBeNull();
    await expect(quay).toContainText("Planlegges");
  });

  test("Tidsreise's bar stands over the phone's map, the list's drawer as it always is", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      ...devices["iPhone 13"],
      viewport: { width: 360, height: 740 },
    });
    const page = await context.newPage();
    await page.goto(`${oslo}&ar=2035`);
    const bar = page.locator("[data-time-travel-bar]");
    const row = bar.getByRole("group", { name: "Tidsreise" });
    await expect(row).toBeVisible();
    await expectDrawerHeight(page, 0.58);
    await swipeDown(
      page,
      page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }),
    );
    // Folded as without it: the year is over the map, not in the list.
    await expect
      .poll(() =>
        page
          .locator("[data-explorer-drawer]")
          .evaluate((element) => window.innerHeight - element.getBoundingClientRect().top),
      )
      .toBeLessThan(compactHeight + 4);
    const box = (await bar.boundingBox())!;
    expect(box.y).toBeLessThan(200);
    // Dragging the slider sets the year.
    const slider = row.getByRole("slider", { name: "År" });
    const track = (await slider.boundingBox())!;
    await page.mouse.move(track.x + 10, track.y + track.height / 2);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(row.locator("[data-year]")).not.toHaveText("2035");
    // Its ✕ turns it off.
    await bar.getByRole("button", { name: "Slå av tidsreise", exact: true }).tap();
    await expect(bar).toHaveCount(0);
    await context.close();
  });

  test("what's on the map is counted for screen readers alone, with no count row", async ({
    page,
  }) => {
    // Zoomed in on central Oslo: fewer in view than in Oslo.
    await page.goto("/?kart=59.9100,10.7500,14");
    const visible = page.getByRole("status", { name: /^\d+ på kartet$/ });
    // In words, to a screen reader: so many on the map.
    await expect(visible).toHaveText(/^\d+ på kartet$/);
    await expect(
      visible.locator("xpath=ancestor::div[contains(@class, 'sr-only')]"),
    ).toHaveCount(1);
    // No row shows it, nor a way out to the place: the out of view ones
    // follow under their own heading.
    await expect(page.locator("[data-list-count]")).toHaveCount(0);
    await expect(page.locator("[data-in-place]")).toHaveCount(0);
    await expect(
      listRegion(page).getByRole("list", { name: "Utenfor kartet i Oslo" }),
    ).toBeVisible();
    await shot(page, "list-count-place");
  });

  test("the place's projects out of view follow those in view, at full strength", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,14");
    const list = page.getByRole("region", { name: "Prosjektliste" });
    const cards = list.locator("[data-card-id]");
    await expect(
      list.getByRole("list", { name: "Utenfor kartet i Oslo" }),
    ).toBeVisible();
    const outOfView = list.locator("[data-off-map]");
    // Once the map has settled on what it shows.
    let visible = 0;
    await expect(async () => {
      visible = Number(
        (await page
          .getByRole("status", {
            name: /^\d+ på kartet$/,
          })
          .getAttribute("aria-label"))!.match(/^\d+/)![0],
      );
      expect(visible).toBeGreaterThan(0);
      const count = await cards.count();
      expect(count).toBeGreaterThan(visible);
      expect(await outOfView.count()).toBe(count - visible);
    }).toPass();
    // Every card out of view comes after the visible ones.
    await expect(cards.nth(visible)).toHaveAttribute("data-off-map", "true");
    await expect(cards.nth(visible - 1)).not.toHaveAttribute("data-off-map");
    await expect(outOfView.first()).toHaveCSS("opacity", "1");
  });

  test("zoomed in where no project is, the place around the view still lists its projects", async ({
    page,
  }) => {
    // In Oslo, but with no project in view.
    await page.goto("/?kart=59.9900,10.8600,16");
    const list = page.getByRole("region", { name: "Prosjektliste" });
    await expect(
      page.getByRole("status", { name: "0 på kartet" }),
    ).toBeVisible();
    const offMap = list.getByRole("list", { name: "Utenfor kartet i Oslo" });
    await expect(offMap).toBeVisible();
    await expect(offMap.locator("[data-card-id]").first()).toBeVisible();
    await expect(list.locator("[data-card-id]:not([data-off-map])")).toHaveCount(
      0,
    );
  });

  test("the end of the list offers a missing project", async ({ page }) => {
    await page.goto("/");
    const missing = listRegion(page).getByRole("button", {
      name: "Foreslå prosjekt",
    });
    // With too few rows to fill the list, it stays at the bottom.
    await page
      .getByRole("combobox", { name: "Søk etter prosjekt eller sted" })
      .fill("zzzzqqq");
    await page.keyboard.press("Enter");
    await expect(
      listRegion(page).getByRole("heading", { name: "Ingen treff", exact: true }),
    ).toBeVisible();
    await expect(async () => {
      const [list, button] = await Promise.all([
        listRegion(page).boundingBox(),
        missing.boundingBox(),
      ]);
      // Only the list's bottom padding below it.
      const gap = list!.y + list!.height - (button!.y + button!.height);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(48);
    }).toPass();
    await missing.click();
    await expect(page.locator(".toast")).toContainText("foreslå prosjekter");
  });

  test("the sidebar's bar floats over the list, which blurs under it once scrolled and at its end while there is more; the account's card below", async ({
    page,
  }) => {
    await page.goto("/");
    const list = listRegion(page);
    await expect(list.getByRole("link", { name: / · / }).first()).toBeVisible();
    // The toggle, the logo, the search and the filters head the sheet,
    // floating over the list's top, and stay as it scrolls. No tabs on
    // desktop.
    const bar = page.locator("[data-sidebar-bar]");
    const barBox = (await bar.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(barBox.y).toBeGreaterThanOrEqual(listBox.y - 1);
    await expect(
      bar.getByRole("link", { name: "Planfri hjem", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Liste" })).toHaveCount(0);
    // No count row: the list's first row starts below the bar.
    await expect(page.locator("[data-list-count]")).toHaveCount(0);
    const firstRow = (await list.locator("[data-card-id]").first().boundingBox())!;
    expect(firstRow.y).toBeGreaterThanOrEqual(barBox.y + barBox.height - 1);
    // The search takes the bar's free width, from the logo to the filters.
    const [logo, field, filters] = await Promise.all([
      bar.getByRole("link", { name: "Planfri hjem", exact: true }).boundingBox(),
      page.locator("[data-search-field]").boundingBox(),
      page.getByRole("button", { name: "Filtre", exact: true }).boundingBox(),
    ]);
    expect(field!.x - (logo!.x + logo!.width)).toBeLessThanOrEqual(1);
    expect(filters!.x - (field!.x + field!.width)).toBeLessThanOrEqual(12);
    // How far an edge's blur has come in (see `EdgeBlur`): the top is the
    // bar's, floating over the list.
    const fade = (edge: "top" | "bottom") =>
      page
        .locator(`[data-explorer-layer] [data-list-fade=${edge}]`)
        .evaluate((element) =>
          Number(getComputedStyle(element).getPropertyValue("--edge-in")),
        );
    await expect.poll(() => fade("top")).toBe(0);
    await expect.poll(() => fade("bottom")).toBe(1);
    await list.evaluate((element) => (element.scrollTop = 200));
    await expect.poll(() => fade("top")).toBe(1);
    expect((await bar.boundingBox())!.y).toBe(barBox.y);
    await list.evaluate((element) => (element.scrollTop = element.scrollHeight));
    await expect.poll(() => fade("bottom")).toBe(0);
    // The account's card stands below the sheet.
    const pill = (await page.locator("[data-explorer-pill]").boundingBox())!;
    expect(pill.y).toBeGreaterThanOrEqual(listBox.y + listBox.height);
    await shot(page, "desktop-list-sheet");
  });

  test("a menu leaves the page, and the map, their width", async ({ page }) => {
    await page.goto("/");
    // The page never scrolls, so Base UI's lock, which reserves a
    // scrollbar's gutter where one shows, leaves it alone.
    const layout = () =>
      page.evaluate(() => ({
        overflow: getComputedStyle(document.documentElement).overflowY,
        gutter: document.documentElement.style.scrollbarGutter,
        map: Math.round(document.querySelector("main")!.getBoundingClientRect().width),
      }));
    const before = await layout();
    expect(before.overflow).toBe("hidden");
    await page.getByRole("button", { name: /^Sted/ }).first().click();
    await expect(page.getByRole("listbox", { name: "Sted" })).toBeVisible();
    expect(await layout()).toEqual(before);
  });

  test("signed out, the account's bar has the settings menu: dark mode and the views", async ({
    page,
  }) => {
    await page.goto("/");
    const pill = page.locator("[data-explorer-pill]");
    await expect(pill.locator("[data-theme-toggle]")).toHaveCount(0);
    const settings = pill.getByRole("button", { name: "Innstillinger", exact: true });
    await expect(settings).toBeVisible();
    const views = await openSettings(page);
    await expect(views.getByRole("menuitemradio")).toHaveText(["Kompakt", "Utvidet"]);
    // Signed out, nothing but dark mode and the views.
    await expect(page.getByRole("menuitem")).toHaveCount(0);
    const dark = page.getByRole("menuitemcheckbox", { name: "Mørk modus" });
    await expect(dark).not.toBeChecked();
    await dark.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("the search is a box of its own in the sidebar's bar", async ({ page }) => {
    await page.goto("/");
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    const search = filters.getByRole("combobox", {
      name: "Søk etter prosjekt eller sted",
    });
    // Always there; a press anywhere in its box focuses it.
    await expect(search).toBeVisible();
    await page.locator("[data-search-field]").click({ position: { x: 4, y: 4 } });
    await expect(search).toBeFocused();
    await search.fill("Bergen");
    // What it finds takes the list's place: the places, then the projects.
    const results = page.getByRole("listbox", { name: "Søkeforslag", exact: true });
    await expect(results.getByRole("option").first()).toHaveAccessibleName(
      /^Bergen, Vestland/,
    );
    await expect(results.locator('[data-search-project="bybanen"]')).toBeVisible();
    await shot(page, "desktop-search-active");
    // Enter, on no row, lists every hit.
    await search.press("Enter");
    await expect(results).toBeHidden();
    await expect(search).not.toBeFocused();
    await expect(search).toHaveValue("Bergen");
    await expect(page.getByRole("status", { name: /^\d+ treff$/ })).toBeVisible();
    // "/" goes back to it; its ✕ empties it and closes its results.
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await expect(results).toBeVisible();
    await filters.getByRole("button", { name: "Tøm søk", exact: true }).click();
    await expect(search).toHaveValue("");
    await expect(search).not.toBeFocused();
    await expect(results).toBeHidden();
    await expect(page.getByRole("status", { name: /^\d+ treff$/ })).toBeHidden();
    await expect(filters.getByRole("button", { name: "Tøm søk", exact: true })).toHaveCount(0);
    // Escape empties it, then leaves it.
    await search.click();
    await search.fill("Oslo");
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await search.press("Escape");
    await expect(search).not.toBeFocused();
  });

  test("the search's results open a project or go to a place, opening its entry", async ({ page }) => {
    await page.goto("/");
    const search = page.getByRole("combobox", { name: "Søk etter prosjekt eller sted" });
    const results = page.getByRole("listbox", { name: "Søkeforslag", exact: true });
    // A typo and a missing ring still find it, its words marked.
    await search.fill("bybanen asnae");
    const bybanen = results.locator('[data-search-project="bybanen"]');
    await expect(bybanen).toBeVisible();
    await search.fill("bybanen");
    await expect(bybanen.locator("mark")).toHaveText("Bybanen");
    // The arrows move through the rows, which the field names as active.
    await search.press("ArrowDown");
    await expect(search).toHaveAttribute(
      "aria-activedescendant",
      (await bybanen.getAttribute("id"))!,
    );
    // A project chosen opens, the search kept for the list behind it.
    await search.press("Enter");
    await expect(page).toHaveURL(/\/prosjekt\/bybanen-til-asane\?q=bybanen/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Bybanen til Åsane" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(search).toHaveValue("bybanen");
    // A place chosen goes there as "Sted" does, the search gone, and its
    // entry opens beside the map; closed, the list is on the place.
    await search.fill("berg");
    await results.getByRole("option", { name: /^Bergen, Vestland/ }).click();
    await expect(results).toBeHidden();
    await expect(page).toHaveURL(/\/sted\/bergen(\?|$)/);
    await expect(
      page.locator('[data-sidebar-layer="entry"] [data-entry-path="/sted/bergen"]'),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-sidebar-layer="entry"]')).toHaveCount(0);
    await expect(search).toHaveValue("");
    await expect(page.getByRole("button", { name: "Sted: Bergen", exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/[?&]q=/);
    // Leaving the field, as for a drag of the map, leaves the results be,
    // and doesn't search; Escape then closes them, the search as it was.
    await search.fill("Bergen");
    await expect(results).toBeVisible();
    await page.mouse.move(1000, 400);
    await page.mouse.down();
    await page.mouse.move(900, 450, { steps: 4 });
    await page.mouse.up();
    await expect(search).not.toBeFocused();
    await expect(results).toBeVisible();
    await expect(page).not.toHaveURL(/[?&]q=/);
    await page.keyboard.press("Escape");
    await expect(results).toBeHidden();
    await expect(search).toHaveValue("");
  });

  test("no strip between neighbouring tabs is dead to the pointer", async ({
    page,
  }) => {
    // Every point across the gap between two neighbours hits one of them.
    async function noDeadGap(first: Locator, second: Locator) {
      const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
      const y = Math.round(a!.y + a!.height / 2);
      const hits = await page.evaluate(
        ({ from, to, y }) => {
          const tags: string[] = [];
          for (let x = from; x <= to; x++) {
            const hit = document.elementFromPoint(x, y)?.closest("button");
            tags.push(hit?.dataset.gapProbe ?? `none at ${x}`);
          }
          return tags;
        },
        { from: Math.ceil(a!.x + a!.width), to: Math.floor(b!.x), y },
      );
      // Neighbours that meet leave no gap at all.
      if (b!.x - (a!.x + a!.width) < 1) return;
      expect(hits.length).toBeGreaterThan(1);
      expect(hits.filter((hit) => hit.startsWith("none"))).toEqual([]);
    }
    async function probe(first: Locator, second: Locator) {
      await first.evaluate((element) => (element.dataset.gapProbe = "first"));
      await second.evaluate((element) => (element.dataset.gapProbe = "second"));
      await noDeadGap(first, second);
    }
    await page.goto(`${await addressOf(seedProjects[0].id)}`);
    const tabs = page.locator("#project-sections").getByRole("button");
    await expect(tabs.first()).toBeVisible();
    // Below the project's head: brought into view, where the pointer can be.
    await tabs.first().scrollIntoViewIfNeeded();
    await probe(tabs.nth(0), tabs.nth(1));
  });

  test("the list switches between expanded cards and compact rows", async ({
    page,
  }) => {
    // Central Oslo, where the projects other specs make don't come first.
    await page.goto(oslo);
    const list = page.getByRole("region", { name: "Prosjektliste", exact: true });
    // The views are in the settings menu, compact rows the default and
    // first.
    const views = await openSettings(page);
    await expect(views.getByRole("menuitemradio")).toHaveText(["Kompakt", "Utvidet"]);
    await expect(views.getByRole("menuitemradio", { name: "Kompakt" })).toBeChecked();
    const expanded = () => chooseView(page, "Utvidet");
    const compact = () => chooseView(page, "Kompakt");
    await page.keyboard.press("Escape");
    await expect(views).toBeHidden();
    await expanded();

    // Expanded cards add the description and a carousel of every photo.
    const cards = list.locator("[data-card-id]");
    await expect(cards.first()).toHaveAttribute("data-density", "expanded");
    const first = cards.first();
    const gallery = first.getByRole("group", { name: /^Bilder av / });
    await expect(gallery).toBeVisible();
    await expect(first.locator("img").first()).toHaveJSProperty("complete", true);
    // Its spinner goes once the photo is in.
    await expect(gallery.locator("[data-photo-pending]")).toHaveCount(0);
    await shot(page, "list-expanded");
    await first.getByRole("heading").hover();
    await shot(page, "list-expanded-hover");

    // Like a feed post: the counts and saving sit under the photos.
    const comments = first.getByRole("button", { name: /^\d+ kommentarer?$/ });
    const [galleryBox, commentsBox] = await Promise.all([
      gallery.boundingBox(),
      comments.boundingBox(),
    ]);
    expect(commentsBox!.y).toBeGreaterThan(galleryBox!.y + galleryBox!.height);
    await expect(first.getByRole("button", { name: "Lagre" })).toBeVisible();
    // A project with none says so, still a way into its discussion.
    await expect(
      list
        .locator("[data-card-id]:not([data-off-map])")
        .getByRole("button", { name: "Ingen kommentarer", exact: true })
        .first(),
    ).toContainText("Ingen kommentarer");
    // The comment count opens the project at its discussion.
    await comments.click();
    await expect(
      page.getByRole("button", { name: /^Kommentarer/ }),
    ).toBeInViewport();
    await page.goBack();
    // A photo opens the project too, not the lightbox.
    const id = await first.getAttribute("data-card-id");
    await gallery.getByRole("button").first().click();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id!)}`));
    await expect(page.getByRole("dialog", { name: /^Bilder av / })).toHaveCount(0);
    await page.goBack();
    const titleTop = await first.getByRole("heading").boundingBox();

    // Tag the photo, to tell whether it outlives the switches.
    await first.locator("img").first().evaluate((img) => {
      img.dataset.kept = "";
    });

    await compact();

    // Compact rows share one height, with no description or gallery.
    await expect(cards.first()).toHaveAttribute("data-density", "compact");
    const heights = await cards.evaluateAll((items) =>
      items.slice(0, 6).map((item) => item.getBoundingClientRect().height),
    );
    expect(new Set(heights).size).toBe(1);
    // The place and title stay where they were.
    expect((await first.getByRole("heading").boundingBox())!.y).toBe(
      titleTop!.y,
    );
    await expect(list.getByRole("group", { name: /^Bilder av / })).toHaveCount(0);
    await shot(page, "list-compact");
    await cards.nth(1).hover();
    await shot(page, "list-compact-hover");
    // Compact rows load no photos; the expanded ones stay mounted, hidden.
    await expect(cards.locator("img:not([hidden] img)")).toHaveCount(0);

    // Back to expanded, the photos are the ones already shown, not loaded
    // anew with a blank frame.
    await expanded();
    await expect(cards.first()).toHaveAttribute("data-density", "expanded");
    await expect(
      first.getByRole("group", { name: /^Bilder av / }).locator("img[data-kept]"),
    ).toBeVisible();
    await compact();

    // The choice is kept in this browser.
    await page.reload();
    await expect(
      (await openSettings(page)).getByRole("menuitemradio", { name: "Kompakt" }),
    ).toBeChecked();
  });

  test("the strip between two cards opens the card it hovers", async ({
    page,
  }) => {
    await page.goto(oslo);
    // Once the map has narrowed the list to its view, the rows stay put
    // under the pointer.
    await expect(card(page, "Nyhavna")).toHaveCount(0);
    const row = listRegion(page).locator(`[data-card-id="${project.id}"]`);
    const box = (await row.boundingBox())!;
    // Above the card link's reach, just under the border of the card before.
    const x = box.x + box.width / 2;
    const y = box.y + 3;
    await page.mouse.move(x, y);
    // Its shape lights up once the page is hydrated.
    await expectLitUp(page, project.id);
    expect(
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.hasAttribute("data-card-gap"),
        [x, y],
      ),
    ).toBe(true);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(project.id)}`));
  });

  test("the quick filters' Alle is picked while nothing is filtered, and undoes the filters", async ({
    page,
  }) => {
    await page.goto("/");
    const chips = page.getByRole("group", { name: "Hurtigfiltre" });
    const all = chips.getByRole("button", { name: "Alle", exact: true });
    // First, picked with nothing filtered.
    await expect(chips.getByRole("button").first()).toHaveAccessibleName("Alle");
    await expect(all).toHaveAttribute("aria-pressed", "true");
    // A category's chip unpicks it; Alle undoes it.
    await chips.getByRole("button", { name: "Samferdsel", exact: true }).click();
    await expect(page).toHaveURL(/kategori=Samferdsel/);
    await expect(all).toHaveAttribute("aria-pressed", "false");
    await all.click();
    await expect(page).not.toHaveURL(/kategori=/);
    await expect(all).toHaveAttribute("aria-pressed", "true");
    // So does a status set elsewhere (the address, as Filtre writes it).
    await page.goto("/?status=construction");
    await expect(all).toHaveAttribute("aria-pressed", "false");
    await all.click();
    await expect(page).not.toHaveURL(/status=/);
    await expect(all).toHaveAttribute("aria-pressed", "true");
  });

  test("the sort names its order at the end of the quick filters' row, and status shows what it hides", async ({
    page,
  }) => {
    await page.goto("/");
    const row = page.locator("[data-status-key-row]");
    const chips = row.getByRole("group", { name: "Hurtigfiltre" });
    const sort = row.getByRole("button", { name: /^Sorter prosjekter:/ });
    await expect(
      page.locator("[data-sidebar-bar]").getByRole("button", { name: /^Sorter prosjekter:/ }),
    ).toHaveCount(0);
    // On the chips' line, at its right end.
    const [rowBox, chipsBox, sortBox] = await Promise.all([
      row.boundingBox(),
      chips.boundingBox(),
      sort.boundingBox(),
    ]);
    expect(
      Math.abs(sortBox!.y + sortBox!.height / 2 - (chipsBox!.y + chipsBox!.height / 2)),
    ).toBeLessThanOrEqual(2);
    expect(sortBox!.x).toBeGreaterThanOrEqual(chipsBox!.x + chipsBox!.width - 1);
    expect(rowBox!.x + rowBox!.width - (sortBox!.x + sortBox!.width)).toBeLessThanOrEqual(8);
    // Narrowed, the chips scroll under a wheel's turn.
    await page
      .locator("[style*='--sidebar-width']")
      .evaluate((element: HTMLElement) => element.style.setProperty("--panel-width", "360px"));
    await expect(row).toHaveAttribute("data-overflow", "");
    const box = (await chips.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => chips.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    // Its icon and its order, no tooltip; no count row under the bar.
    await expect(sort).toHaveText(/Aktuelt/);
    await expect(sort).not.toHaveAttribute("data-tooltip");
    await expect(page.locator("[data-list-count]")).toHaveCount(0);
    // Every status shows by default.
    const menu = await openFilter(page, "Status");
    // Rows as in the other menus, sized for a pointer, tinting at once.
    expect((await menu.getByRole("option").first().boundingBox())!.height).toBe(
      36,
    );
    await expect(
      page.locator("[data-filter-popover]").getByRole("button", { name: /^Status/ }),
    ).toHaveCSS("transition-duration", "0s");
    // Several can be chosen: every row shows its box, each chosen one
    // checked.
    await expect(menu).toHaveAttribute("aria-multiselectable", "true");
    await expect(menu.getByRole("option", { selected: true })).toHaveCount(4);
    await expect(
      menu.getByRole("option").locator("[data-slot=choice-checkbox]"),
    ).toHaveCount(await menu.getByRole("option").count());
    await expect(
      menu.getByRole("option", { selected: true }).locator("svg.lucide-check"),
    ).toHaveCount(4);
    await shot(page, "desktop-status-menu");
    await menu.getByRole("option", { name: /^Foreslått/ }).click();
    await menu.getByRole("option", { name: /^Planlegges/ }).click();
    await menu.getByRole("option", { name: /^Ferdigstilt/ }).click();
    // The last status shown stays shown.
    await menu.getByRole("option", { name: /^Under bygging/ }).click();
    await expect(menu.getByRole("option", { selected: true })).toHaveCount(1);
    await expect(page).toHaveURL(/status=construction/);
    // The reset is in the popover's first line, and only there: the list
    // names no filters.
    const popover = page.locator("[data-filter-popover]");
    const popoverReset = popover.getByRole("button", {
      name: "Nullstill filtre",
      exact: true,
    });
    await expect(popoverReset).toBeVisible();
    await expect(page.locator("[data-list-filters]")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Nullstill filtre", exact: true }),
    ).toHaveCount(1);
    await shot(page, "desktop-filter-reset");
    // All of them is no filter, and the default.
    await menu.getByRole("option", { name: /^Foreslått/ }).click();
    await menu.getByRole("option", { name: /^Planlegges/ }).click();
    await menu.getByRole("option", { name: /^Ferdigstilt/ }).click();
    await expect(menu.getByRole("option", { selected: true })).toHaveCount(4);
    await expect(page).not.toHaveURL(/status=/);
    await expect(popoverReset).toHaveCount(0);
    // Pressed, it undoes the filters and leaves the popover open where it was.
    await menu.getByRole("option", { name: /^Planlegges/ }).click();
    await expect(page).toHaveURL(/status=/);
    await popoverReset.click();
    await expect(menu.getByRole("option", { selected: true })).toHaveCount(4);
    await expect(page).not.toHaveURL(/status=/);
    await expect(popover).toBeVisible();
    await expect(popoverReset).toHaveCount(0);
    await expect(popover.getByRole("button", { name: /^Kategori/ })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Nullstill filtre", exact: true }),
    ).toBeHidden();
  });

  test("status and category filters combine, sort, and survive a reload", async ({
    page,
  }) => {
    await page.goto("/");
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    // No place filter: the map is the place.
    const filterButton = filters.getByRole("button", {
      name: "Filtre",
      exact: true,
    });
    await expect(filterButton).not.toHaveAttribute("data-active");
    const status = await openFilter(page, "Status");
    await status.getByRole("option", { name: /^Foreslått/ }).click();
    await status.getByRole("option", { name: /^Planlegges/ }).click();
    await status.getByRole("option", { name: /^Ferdigstilt/ }).click();
    await page.keyboard.press("Escape");
    // One filter set reads as set on the filter button.
    await expect(filterButton).toHaveAttribute("data-active", "true");
    // Main categories first; a chosen one opens its subcategories.
    const [main, sub] = project.categories;
    // Opened again, it opens with its sections closed, not where it was
    // left, and offers the reset.
    await filterButton.click();
    await expect(
      page.locator("[data-filter-popover]").getByRole("button", {
        name: "Nullstill filtre",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page
        .locator("[data-filter-popover]")
        .getByRole("button", { name: /^Status/ }),
    ).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    // The whole name: Byutvikling, not Byutviklingsområde.
    const optionName = (name: string) => new RegExp(`^${name}(?![\\p{L}])`, "u");
    const categoryMenu = await openFilter(page, "Kategori");
    // Every main category shows; none waits under "Vis flere".
    for (const name of ["Samferdsel", "Byutvikling", "Annet"])
      await expect(
        categoryMenu.getByRole("option", { name: optionName(name) }),
      ).toBeVisible();
    await expect(categoryMenu.getByRole("button", { name: "Vis flere" })).toHaveCount(0);
    await shot(page, "category-menu");
    const subOption = categoryMenu.getByRole("option", { name: optionName(sub) });
    await expect(subOption).toBeHidden();
    const mainOption = categoryMenu.getByRole("option", { name: optionName(main) });
    await expect(mainOption).toHaveAccessibleName(main);
    await mainOption.click();
    await expect(mainOption).toHaveAttribute("aria-selected", "true");
    await expect(subOption).toBeVisible();
    // All of it, until a subcategory narrows it.
    const group = categoryMenu.getByRole("group", { name: main });
    const all = group.getByRole("option", { name: "Alle", exact: true });
    await expect(all).toHaveAttribute("aria-selected", "true");
    // A chip keeps its size, and its neighbours their places, as it's chosen.
    const before = await subOption.boundingBox();
    await subOption.click();
    await expect(subOption).toHaveAttribute("aria-selected", "true");
    await expect(subOption).toHaveCSS("font-weight", "500");
    expect(await subOption.boundingBox()).toEqual(before);
    await expect(all).toHaveAttribute("aria-selected", "false");
    await expect(mainOption).toHaveAttribute("aria-selected", "true");
    await expect(
      page
        .locator("[data-filter-popover]")
        .getByRole("button", { name: /^Kategori/ }),
    ).toContainText(sub);
    // "Alle" widens it back to all of the main, still open.
    await all.click();
    await expect(all).toHaveAttribute("aria-selected", "true");
    await expect(subOption).toHaveAttribute("aria-selected", "false");
    await expect(subOption).toBeVisible();
    // So does unchoosing its last subcategory.
    await subOption.click();
    await subOption.click();
    await expect(all).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(new RegExp(`kategori=${main}(&|$)`));
    await subOption.click();
    await expect(subOption).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(
      new RegExp(`status=construction&kategori=${main},${sub}`),
    );
    const cards = listRegion(page).locator("[data-card-id]");
    await expect(cards.first()).toBeVisible();
    // Other specs add projects as they run; only the seed's are known here.
    // The list swaps its rows in a transition, after the address has
    // changed: read it once the rows outside the filter have left.
    const seedListed = async () => {
      const ids = await cards.evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-card-id")),
      );
      return seedProjects.filter((seed) => ids.includes(seed.id));
    };
    await expect
      .poll(async () =>
        (await seedListed())
          .filter((seed) => !seed.categories.includes(sub))
          .map((seed) => seed.id),
      )
      .toEqual([]);
    const listed = await seedListed();
    expect(listed.length).toBeGreaterThan(0);
    for (const seed of listed) expect(seed.categories).toContain(sub);
    await openFilter(page, "Kategori");
    await subOption.click();
    // "Alle", already chosen, takes the main off, as its row does.
    await all.click();
    await expect(mainOption).toHaveAttribute("aria-selected", "false");
    await expect(subOption).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/kategori=/);
    await page.getByRole("button", { name: /^Sorter prosjekter:/ }).click();
    const sort = page.getByRole("listbox", {
      name: "Sorter prosjekter",
      exact: true,
    });
    await expectMenuFits(sort);
    await sort.getByRole("option", { name: "Alfabetisk", exact: true }).click();
    await expect(sort).toBeHidden();
    await expect(
      page.getByRole("button", {
        name: "Sorter prosjekter: Alfabetisk",
        exact: true,
      }),
    ).toBeFocused();
    await expect(page).toHaveURL(/sorter=title/);
    await page.reload();
    await expect(filterButton).toHaveAttribute("data-active", "true");
    await expect(
      (await openFilter(page, "Status")).getByRole("option", { selected: true }),
    ).toHaveText([/^Under bygging/]);
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", {
        name: "Sorter prosjekter: Alfabetisk",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page).toHaveURL(/status=construction&sorter=title&kart=/);
  });

  test("Budsjett sorts the list and a category's entry by budget, largest first, those without one last", async ({
    page,
    request,
  }) => {
    const moderator = await member({
      username: uniqueName("budget"),
      email: "budget-moderator@example.test",
    });
    const tag = uniqueName("budsjett");
    const made = [
      ["middle", 2_400_000_000],
      ["none", undefined],
      ["largest", 31_000_000_000],
      ["smallest", 850_000_000],
    ] as const;
    const ids: Record<string, string> = {};
    for (const [name, budget] of made) {
      const project = apart(seedProjects[0], {
        id: `test-project-${tag}-${name}`,
        title: `${tag} ${name}`,
        categories: ["Samferdsel", "Jernbane"],
        budget,
      });
      ids[name] = project.id;
      const response = await mutation(
        request,
        "/api/community",
        { action: "project", project, create: true },
        moderator,
      );
      expect(response.ok(), await response.text()).toBe(true);
    }
    const expected = ["largest", "middle", "smallest", "none"].map((name) => ids[name]);
    const own = (found: (string | null)[]) =>
      found.filter((id) => id && Object.values(ids).includes(id));

    await page.goto(`/?q=${tag}&kart=62.0000,9.0000,13`);
    await page.getByRole("button", { name: /^Sorter prosjekter:/ }).click();
    await page
      .getByRole("listbox", { name: "Sorter prosjekter", exact: true })
      .getByRole("option", { name: "Budsjett", exact: true })
      .click();
    await expect(page).toHaveURL(/sorter=budget/);
    const cards = listRegion(page).locator("[data-card-id]");
    await expect
      .poll(async () =>
        own(await cards.evaluateAll((els) => els.map((el) => el.getAttribute("data-card-id")))),
      )
      .toEqual(expected);

    // A category's entry beside the map sorts its own the same way.
    await page.goto("/kategori/jernbane");
    const entry = page.locator('[data-sidebar-layer="entry"]');
    await entry.getByRole("button", { name: "Sorter prosjektene: Status", exact: true }).click();
    await page
      .getByRole("listbox", { name: "Sorter prosjektene", exact: true })
      .getByRole("option", { name: "Budsjett", exact: true })
      .click();
    await expect
      .poll(async () =>
        own(
          await entry
            .locator("[data-entry-project]")
            .evaluateAll((els) => els.map((el) => el.getAttribute("data-entry-project"))),
        ),
      )
      .toEqual(expected);
  });

  test("the list follows the map, and search can frame matches outside it", async ({
    page,
  }) => {
    // A first visit opens on southern Norway, framed in what the sidebar
    // leaves in sight: the map's centre stands west of it.
    await page.goto("/");
    await expect.poll(() => mapParam(page)).toMatch(/^60\.\d+,\d+\.\d+,[56](\.5)?$/);
    await expect(card(page, "Nyhavna")).toBeVisible();
    await expect(card(page, project.title)).toBeVisible();
    // A shared view opens where it was shared, and narrows the list.
    await page.goto(oslo);
    await expect(card(page, project.title)).toBeVisible();
    await expect(card(page, "Nyhavna")).toHaveCount(0);
    await page.getByRole("button", { name: "Zoom ut", exact: true }).click();
    await expect.poll(() => mapParam(page)).toMatch(/^59\.9\d*,10\.75\d*,12$/);
    // Searching lists every hit, wherever it is, and the map frames them.
    const search = page.getByRole("combobox", {
      name: "Søk etter prosjekt eller sted",
    });
    await search.fill("Bergen");
    await search.press("Enter");
    await expect(card(page, "Bybanen til Åsane")).toBeVisible();
    await expect.poll(() => mapParam(page)).toMatch(/^60\./);
    await expect(page).toHaveURL(/[?&]q=Bergen&/);
    await page.reload();
    // Reopened, the words are still in the field.
    await expect(page.locator("#project-search")).toHaveValue("Bergen");
    await expect(card(page, "Bybanen til Åsane")).toBeVisible();
    // Without a view in the URL, the explorer reopens on the last one.
    await page.goto(oslo);
    await expect(card(page, "Nyhavna")).toHaveCount(0);
    await page.goto("/");
    await expect
      .poll(() => mapParam(page))
      .toMatch(/^59\.9\d+,10\.7[45]\d+,13$/);
  });

  test("hovering a card highlights its shape, not the other way round", async ({
    page,
  }) => {
    await page.goto(oslo);
    await card(page, project.title).hover();
    // An area fills deeper and its thin outline firms up, as a district's does.
    await expectLitUp(page, project.id);
    // The list stays put when a shape is hovered.
    const list = listRegion(page);
    const top = await list.evaluate((element) => element.scrollTop);
    await hoverOnMap(page, "regjeringskvartalet");
    await page.waitForTimeout(300);
    expect(await list.evaluate((element) => element.scrollTop)).toBe(top);
  });

  test("hovering a card shows its tooltip over the middle of its shape", async ({
    page,
  }) => {
    await page.goto(oslo);
    const tooltip = page.locator(".project-tooltip");
    await card(page, project.title).hover();
    await expect(tooltip).toHaveCount(1);
    await expect(tooltip).toContainText(project.title);
    const shape = (await page
      .locator(`[data-project-id="${project.id}"]`)
      .boundingBox())!;
    const box = (await tooltip.boundingBox())!;
    // Centred just above the shape, pointing down at it.
    expect(
      Math.abs(box.x + box.width / 2 - (shape.x + shape.width / 2)),
    ).toBeLessThan(2);
    expect(box.y + box.height).toBeLessThanOrEqual(shape.y);
    expect(box.y + box.height).toBeGreaterThan(shape.y - 16);
    await shot(page, "card-hover-tooltip");
    await page.mouse.move(1000, 790);
    await expect(tooltip).toHaveCount(0);
  });

  test("a shape's tooltip goes away while the map is dragged", async ({
    page,
  }) => {
    await page.goto(oslo);
    // The pointer starts at the window's corner, over the map now that it
    // runs on under the sidebar, and may hover what lies there: off it, on
    // the account's pill, nothing shows.
    await page.mouse.move(250, 770);
    await expect(page.locator(".project-tooltip")).toHaveCount(0);
    const tooltip = page.locator(".project-tooltip");
    const shape = page.locator(`[data-project-id="${project.id}"]`);
    const box = (await shape.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await expect(tooltip).toContainText(project.title);
    await page.mouse.down();
    await page.mouse.move(x - 60, y - 40, { steps: 6 });
    await expect(tooltip).toHaveCount(0);
    // Held still, so the map doesn't glide on, and released over the shape,
    // which rode along with the pointer: it's back.
    await page.waitForTimeout(250);
    await page.mouse.up();
    await page.mouse.move(x - 58, y - 38);
    await expect(tooltip).toContainText(project.title);
  });

  test("pressing a shape keeps its tooltip at the pointer", async ({ page }) => {
    await page.goto(oslo);
    // The pointer starts at the window's corner, over the map now that it
    // runs on under the sidebar, and may hover what lies there: off it, on
    // the account's pill, nothing shows.
    await page.mouse.move(250, 770);
    await expect(page.locator(".project-tooltip")).toHaveCount(0);
    const tooltip = page.locator(".project-tooltip");
    const shape = page.locator(`[data-project-id="${project.id}"]`);
    const box = (await shape.boundingBox())!;
    // Off its middle, where a tooltip opened by focus would sit.
    const x = box.x + box.width * 0.3;
    const y = box.y + box.height * 0.6;
    await page.mouse.move(x, y);
    await expect(tooltip).toContainText(project.title);
    const at = (await tooltip.boundingBox())!;
    await page.mouse.down();
    await expect(shape).toBeFocused();
    expect(await tooltip.boundingBox()).toEqual(at);
    await page.mouse.up();
    await expect(page).toHaveURL(atProject);
  });

  test("hovering a card shows no tooltip while most of its shape is out of sight", async ({
    page,
  }) => {
    await page.goto(oslo);
    const tooltip = page.locator(".project-tooltip");
    const path = page.locator(`[data-project-id="${project.id}"]`);
    await card(page, project.title).hover();
    await expect(tooltip).toHaveCount(1);
    await page.mouse.move(1000, 790);
    await expect(tooltip).toHaveCount(0);
    // Dragged until only a sliver of the shape is left by the sidebar.
    const view = (await page.locator("[data-map-view]").boundingBox())!;
    const shape = (await path.boundingBox())!;
    const from = { x: view.x + view.width - 60, y: view.y + view.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(
      from.x - (shape.x - view.x) - shape.width * 0.8,
      from.y,
      { steps: 12 },
    );
    await page.mouse.up();
    await card(page, project.title).hover();
    await expectLitUp(page, project.id);
    await page.waitForTimeout(300);
    await expect(tooltip).toHaveCount(0);
  });

  test("filtering draws only the shapes that come and go", async ({ page }) => {
    await page.goto(oslo);
    const kept = page.locator(`[data-project-id="${project.id}"]`);
    await expect(kept).toBeVisible();
    await kept.evaluate((element) => element.setAttribute("data-test-kept", ""));
    const shapes = page.locator("[data-map-stand-ins] [data-project-id]");
    const before = await shapes.count();
    await (await openFilter(page, "Status"))
      .getByRole("option", { name: /^Ferdigstilt/ })
      .click();
    await page.keyboard.press("Escape");
    await expect
      .poll(() => shapes.count())
      .toBeLessThan(before);
    // The project already on the map keeps its shape.
    await expect(kept).toHaveAttribute("data-test-kept", "");
  });

  test("hovering a grouped project's card lights up its group, and only that", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,10");
    const group = page.locator(`.project-cluster[data-cluster~="${project.id}"]`);
    await expect(group).toBeVisible();
    // Hovering touches the existing markers; nothing is redrawn. (What
    // holds them is the map's: MapLibre's canvas container, or its own.)
    await group.evaluate((marker) => {
      const changes = { count: 0 };
      Object.assign(window, { markerChanges: changes });
      new MutationObserver((records) => {
        for (const record of records)
          changes.count += record.addedNodes.length + record.removedNodes.length;
      }).observe(marker.parentElement!, { childList: true, subtree: true });
    });
    await card(page, project.title).hover();
    await expect(group).toHaveClass(/is-highlighted/);
    // The project stays in its group instead of being pulled out of it.
    await expect(page.locator(`[data-project-id="${project.id}"]`)).toBeHidden();
    await expect(page.locator(".project-cluster.is-highlighted")).toHaveCount(1);
    // Its tooltip points at the group.
    const tooltip = page.locator(".project-tooltip");
    await expect(tooltip).toContainText(project.title);
    const marker = (await group.boundingBox())!;
    const box = (await tooltip.boundingBox())!;
    expect(
      Math.abs(box.x + box.width / 2 - (marker.x + marker.width / 2)),
    ).toBeLessThan(2);
    expect(box.y + box.height).toBeLessThanOrEqual(marker.y);
    await page.mouse.move(1000, 790);
    await expect(group).not.toHaveClass(/is-highlighted/);
    expect(
      await page.evaluate(
        () => (window as unknown as { markerChanges: { count: number } }).markerChanges.count,
      ),
    ).toBe(0);
  });

  test("a group flies in to frame its projects beside the list", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/?kart=59.9100,10.7500,10");
    const group = page.locator(`.project-cluster[data-cluster~="${project.id}"]`);
    const members = (await group.getAttribute("data-cluster"))!.split(" ");
    const before = new URL(page.url()).searchParams.get("kart");
    await group.click();
    // It animates: the view is still on its way a moment later.
    await page.waitForTimeout(150);
    expect(new URL(page.url()).searchParams.get("kart")).toBe(before);
    await expect
      .poll(() => new URL(page.url()).searchParams.get("kart"))
      .not.toBe(before);
    const zoom = Number(new URL(page.url()).searchParams.get("kart")!.split(",")[2]);
    expect(zoom).toBeGreaterThanOrEqual(11);
    const map = (await page.locator("[data-map-view]").boundingBox())!;
    await expectMembersIn(page, members, {
      left: map.x,
      top: map.y,
      right: map.x + map.width,
      bottom: map.y + map.height,
    });
  });

  test("groups only merge and split as the map zooms, and keep their place", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,10");
    await expect(page.locator(".project-cluster").first()).toBeVisible();
    const groups = () =>
      page.locator(".project-cluster").evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            ids: element.getAttribute("data-cluster")!.split(" "),
            x: rect.x + rect.width / 2,
            y: rect.y + rect.height / 2,
          };
        }),
      );
    const before = await groups();
    const marker = page.locator(`.project-cluster[data-cluster="${before[0].ids.join(" ")}"]`);
    await marker.evaluate((element) => element.setAttribute("data-old", ""));
    await page.getByRole("button", { name: "Zoom ut", exact: true }).click();
    await expect.poll(() => mapParam(page)).toMatch(/,9$/);
    // Zoomed out, every group lies whole inside a larger one.
    const out = await groups();
    for (const { ids } of before)
      expect(
        out.some((group) => ids.every((id) => group.ids.includes(id))),
        ids.join(" "),
      ).toBe(true);
    await page.getByRole("button", { name: "Zoom inn", exact: true }).click();
    await expect.poll(() => mapParam(page)).toMatch(/,10$/);
    // Back in, the same groups stand in the same places.
    const after = await groups();
    expect(after.map(({ ids }) => ids).sort()).toEqual(
      before.map(({ ids }) => ids).sort(),
    );
    for (const group of before) {
      const match = after.find(({ ids }) => ids.join(" ") === group.ids.join(" "))!;
      expect(Math.abs(match.x - group.x)).toBeLessThan(1);
      expect(Math.abs(match.y - group.y)).toBeLessThan(1);
    }
    // A group that stays the same keeps its marker rather than being redrawn.
    if (out.some(({ ids }) => ids.join(" ") === before[0].ids.join(" ")))
      await expect(marker).toHaveAttribute("data-old", "");
  });

  test("a group dragged under the map's controls stays under them", async ({ page }) => {
    await page.goto("/?kart=59.9100,10.7500,10");
    const group = page.locator(".project-cluster").first();
    await expect(group).toBeVisible();
    const zoomOut = page.getByRole("button", { name: "Zoom ut", exact: true });
    const target = await middleOf(zoomOut);
    const from = await middleOf(group);
    // Grabbed on the map just beside the group, it's carried under the button.
    const grab = await page.evaluate(([x, y]) => {
      for (const [dx, dy] of [[0, 40], [40, 0], [0, -40], [-40, 0], [40, 40]])
        if (document.elementFromPoint(x + dx, y + dy)?.matches("canvas")) return [dx, dy];
      return null;
    }, [from.x, from.y]);
    expect(grab).not.toBeNull();
    await page.mouse.move(from.x + grab![0], from.y + grab![1]);
    await page.mouse.down();
    await page.mouse.move(target.x + grab![0], target.y + grab![1], { steps: 12 });
    await page.mouse.up();
    const moved = await middleOf(group);
    expect(Math.hypot(moved.x - target.x, moved.y - target.y)).toBeLessThan(12);
    expect(
      await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label"), [
        target.x,
        target.y,
      ]),
    ).toBe("Zoom ut");
  });

  test("a click on an alignment opens it, and its panel takes focus", async ({ page }) => {
    await page.goto("/?kart=59.1200,5.5000,8");
    const line = page.locator('[data-project-id="rogfast"]');
    await expect(line).toBeAttached();
    const points = await onScreen(line, seedProjects.find((project) => project.id === "rogfast")!.geometry);
    // Midway along the line, on the drawn line itself.
    const legs = points.slice(1).map((b, index) => ({ a: points[index], b }));
    const lengths = legs.map(({ a, b }) => Math.hypot(b.x - a.x, b.y - a.y));
    let left = lengths.reduce((sum, length) => sum + length, 0) / 2;
    const index = lengths.findIndex((length) => (left -= length) <= 0);
    const { a, b } = legs[index];
    const t = 1 + left / lengths[index];
    await page.mouse.click(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
    await expect(page).toHaveURL(/\/prosjekt\/e39-rogfast\?/);
    // Not the shape's stand-in, which the press focused first.
    await expect(page.getByRole("heading", { level: 1, name: "E39 Rogfast" })).toBeFocused();
  });

  test("the shapes' stand-ins follow the map as it's dragged", async ({ page }) => {
    await page.goto(oslo);
    const shape = page.locator(`[data-project-id="${project.id}"]`);
    const before = (await shape.boundingBox())!;
    const view = (await page.locator("[data-map-view]").boundingBox())!;
    const from = { x: view.x + view.width - 200, y: view.y + 200 };
    const by = { x: -120, y: 80 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 10 });
    // Held still, so the map doesn't glide on after.
    await page.waitForTimeout(250);
    await page.mouse.up();
    await expect
      .poll(async () => {
        const box = (await shape.boundingBox())!;
        return [box.x - before.x, box.y - before.y, box.width - before.width];
      })
      .toEqual([expect.closeTo(by.x, 0), expect.closeTo(by.y, 0), expect.closeTo(0, 0)]);
    // Still where the map draws it: pressed there, it opens.
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
  });

  test("a view in a link opens at the scale it always did", async ({ page }) => {
    // The map's zoom is 256-pixel tiles' (as when it was Leaflet), not MapLibre's.
    await page.goto("/?kart=59.9100,10.7500,13");
    await expect(page.locator("[data-map-scale]")).toHaveText("500 m");
    expect(mapParam(page)).toMatch(/,13$/);
  });

  test("a project closed after the map was moved leaves the map there", async ({
    page,
  }) => {
    await page.goto(oslo);
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    const map = page.locator("[data-map-view]");
    // Framed on the project, then dragged by hand.
    await page.waitForTimeout(400);
    const framed = mapParam(page);
    const box = (await map.boundingBox())!;
    await page.mouse.move(box.x + box.width - 120, box.y + 120);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 320, box.y + 260, { steps: 10 });
    await page.mouse.up();
    await expect.poll(() => mapParam(page)).not.toBe(framed);
    await page.waitForTimeout(600);
    const moved = mapParam(page);
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(page).toHaveURL(atList);
    // The URL takes the view back from the history entry once the step lands.
    await expect.poll(() => mapParam(page)).toBe(moved);
    await page.waitForTimeout(500);
    expect(mapParam(page)).toBe(moved);
  });

  test("a project opened from the map takes the open one's place", async ({
    page,
  }) => {
    await page.goto(oslo);
    const open = async (id: string) => {
      await pressOnMap(page, id);
      await expect(page).toHaveURL(new RegExp(`${await addressOf(id!)}(\\?|$)`));
    };
    await open(project.id);
    // Out again from where it flew in, to the other.
    for (let step = 0; step < 3; step++) await page.getByRole("button", { name: "Zoom ut", exact: true }).click();
    await open("regjeringskvartalet");
    await expect(
      page.getByRole("button", { name: "Lukk prosjekt", exact: true }),
    ).toHaveCount(1);
    // Closing it goes back to the list, not to the one before.
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(page).toHaveURL(/:\d+\/(\?|$)/);
    await expect(
      page.getByRole("button", { name: "Lukk prosjekt", exact: true }),
    ).toHaveCount(0);
  });

  test("a project clicked on the map shows no focus ring; the keyboard's does", async ({
    page,
  }) => {
    await page.goto(oslo);
    const shape = page.locator(`[data-project-id="${project.id}"]`);
    // The ring is drawn on the map, in the accent, rather than round the
    // stand-in.
    const accent = await page
      .locator("[data-map-view]")
      .evaluate((element) => getComputedStyle(element).getPropertyValue("--color-accent").trim().toLowerCase());
    const stroke = async () => [
      await shape.evaluate((element) => getComputedStyle(element).outlineStyle),
      Object.values(await drawnLayers(page, project.id)).some(
        ({ width, color }) => width === 5 && color === accent,
      ),
    ];
    const drawn = await stroke();
    expect(drawn).toEqual(["none", false]);
    // Opened and closed by pointer, focus comes back to it without a ring.
    await pressOnMap(page, project.id);
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(shape).toBeFocused();
    expect(await stroke()).toEqual(drawn);
    // Closed with Escape, too: Escape isn't taken for keyboard navigation.
    await pressOnMap(page, project.id);
    await expect(
      page.getByRole("button", { name: "Lukk prosjekt", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Lukk prosjekt", exact: true }),
    ).toHaveCount(0);
    await expect(shape).toBeFocused();
    expect(await stroke()).toEqual(drawn);
    // Once the keyboard is used, the focused shape takes the accent ring.
    await page.keyboard.press("Shift");
    await expect.poll(async () => (await stroke())[1]).toBe(true);
    expect((await stroke())[0]).toBe("none");
  });

  test("a dropdown opened by pointer shows no focus ring; the keyboard's does", async ({
    page,
  }) => {
    await page.goto("/");
    const focusOutline = () =>
      page.evaluate(() => {
        const element = document.activeElement;
        return element && element !== document.body
          ? getComputedStyle(element).outlineStyle
          : null;
      });
    await page.getByRole("button", { name: /^Sorter prosjekter:/ }).click();
    const list = page.getByRole("listbox", {
      name: "Sorter prosjekter",
      exact: true,
    });
    await expect(list).toBeVisible();
    expect(await focusOutline()).not.toBe("solid");
    await page.keyboard.press("ArrowDown");
    await expect.poll(focusOutline).toBe("solid");
  });

  test("zoomed out, an alignment becomes a dot that still opens it", async ({
    page,
  }) => {
    const line = page.locator('[data-project-id="rogfast"]');
    const dot = page.locator('[data-project-dot="rogfast"]');
    await page.goto("/?kart=59.1200,5.5000,8");
    await expect(line).toBeVisible();
    await expect(dot).toHaveCount(0);
    await page.goto("/?kart=59.1200,5.5000,7.5");
    await expect(dot).toBeVisible();
    await expect(line).toBeHidden();
    // The map takes the pointer: its stand-in only says where the dot is.
    await hoverOnMap(page, "rogfast");
    await expect(page.locator(".project-tooltip")).toContainText("E39 Rogfast");
    await pressOnMap(page, "rogfast");
    await expect(page).toHaveURL(/\/prosjekt\/e39-rogfast\?/);
  });

  test("zoomed out, an area shows as its dot alone", async ({ page }) => {
    const area = page.locator('[data-project-id="bispevika-sor"]');
    const dot = page.locator('[data-project-dot="bispevika-sor"]');
    await page.goto("/?kart=59.9035,10.7608,12.5");
    await expect(area).toBeVisible();
    await expect(dot).toHaveCount(0);
    await page.goto("/?kart=59.9035,10.7608,11.5");
    await expect(dot).toBeVisible();
    await expect(area).toBeHidden();
    await dot.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/prosjekt\/bispevika-sor\?/);
  });

  test("zoomed out, a smaller project becomes its dot sooner", async ({
    page,
  }) => {
    const small = page.locator('[data-project-dot="oslo-horisont"]');
    const large = page.locator('[data-project-id="bispevika-sor"]');
    await page.goto("/?kart=59.9100,10.7500,12.5");
    await expect(small).toBeVisible();
    await expect(large).toBeVisible();
    const short = page.locator('[data-project-dot="akerselva"]');
    const long = page.locator('[data-project-id="fornebubanen"]');
    await page.goto("/?kart=59.9100,10.7500,11");
    await expect(short).toBeVisible();
    await expect(long).toBeVisible();
  });

  test("the list panel resizes by pointer and keyboard, and remembers it", async ({
    page,
  }) => {
    await page.goto(oslo);
    const handle = page.getByRole("separator", {
      name: "Bredde på prosjektlisten",
    });
    const panel = page.locator("#project-panel");
    const width = () =>
      panel.evaluate((element) => element.getBoundingClientRect().width);
    await expect(handle).toHaveAttribute("aria-valuenow", /^\d+$/);
    const start = Number(await handle.getAttribute("aria-valuenow"));
    await expect.poll(width).toBe(start);
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, 400);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, 400, { steps: 6 });
    await expect(page.locator("[data-resizing]")).toHaveCount(1);
    await page.mouse.up();
    await expect(page.locator("[data-resizing]")).toHaveCount(0);
    await expect.poll(width).toBe(start + 60);
    await expect(handle).toHaveAttribute("aria-valuenow", String(start + 60));
    // Keys step it; it never leaves its range.
    await handle.focus();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(width).toBe(start + 44);
    await page.keyboard.press("End");
    const max = Number(await handle.getAttribute("aria-valuemax"));
    await expect.poll(width).toBe(max);
    expect(max).toBeLessThan(1280 - 300);
    await page.keyboard.press("Home");
    const min = Number(await handle.getAttribute("aria-valuemin"));
    await expect.poll(width).toBe(min);
    // Filtre is a symbol alone; a tooltip names it.
    const tooltip = page.locator("[role=tooltip][popover]");
    await page.getByRole("button", { name: "Filtre", exact: true }).hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText("Filtre");
    await page.mouse.move(0, 0);
    await expect(tooltip).toBeHidden();
    // At its narrowest, the pill still fits, the toggle before the tabs.
    const right = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element) => element.getBoundingClientRect().right);
    // The pill stands 18px in, as the list does; the bar fits too.
    expect(await right("[data-explorer-nav]")).toBeLessThanOrEqual(18 + min);
    expect(await right("[data-sidebar-bar] > section")).toBeLessThanOrEqual(18 + min);
    await page.reload();
    await expect.poll(width).toBe(min);
    // A double click returns to the default width.
    await handle.dblclick();
    await expect.poll(width).toBe(start);
  });

  test("a narrow sidebar tightens its controls together, at one width", async ({
    page,
  }) => {
    await page.goto(oslo);
    const header = page.locator("[data-explorer-pill]");
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    const handle = page.getByRole("separator", {
      name: "Bredde på prosjektlisten",
    });
    const login = header.getByRole("button", { name: "Logg inn", exact: true });
    // Below 450px the sidebar is narrow (`narrow:`).
    const narrow = () =>
      page
        .locator("[data-explorer-layer]")
        .evaluate((layer) => layer.getBoundingClientRect().width < 450);
    const filterButton = filters.getByRole("button", {
      name: "Filtre",
      exact: true,
    });
    const search = filters.getByRole("combobox", {
      name: "Søk etter prosjekt eller sted",
    });
    const place = filters.getByRole("button", { name: /^Sted: / });
    // No menu of extras: signed out, the pill holds logging in and the
    // settings menu.
    await expect(header.getByRole("button", { name: "Flere valg" })).toHaveCount(0);
    await expect(header.locator("[data-theme-toggle]")).toHaveCount(0);
    await expect(
      header.getByRole("button", { name: "Innstillinger", exact: true }),
    ).toBeVisible();
    // The filter button and the search show at every width.
    await expect(filterButton).toBeVisible();
    await expect(search).toBeVisible();
    expect(await narrow()).toBe(false);
    await expect(login).toHaveText("Logg inn");
    await shot(page, "sidebar-full");
    // A step at a time, until it turns narrow.
    await handle.focus();
    for (let step = 0; step < 20 && !(await narrow()); step++)
      await page.keyboard.press("ArrowLeft");
    expect(await narrow()).toBe(true);
    // Logging in keeps its name at every width.
    await expect(login).toHaveText("Logg inn");
    await expect(place).toBeVisible();
    await expect(search).toBeVisible();
    // One step back, it is full again.
    await page.keyboard.press("ArrowRight");
    await expect.poll(narrow).toBe(false);
    // At its narrowest, nothing wraps, the place keeps its name, and the
    // search keeps room to type.
    await page.keyboard.press("Home");
    const min = Number(await handle.getAttribute("aria-valuemin"));
    const right = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element) => element.getBoundingClientRect().right);
    // The pill and the bar stand 18px in, as the list does.
    expect(await right("[data-explorer-nav]")).toBeLessThanOrEqual(18 + min);
    expect(await right("[data-sidebar-bar] > section")).toBeLessThanOrEqual(18 + min);
    // (The sort beside the filters takes 42px of it: some 60px are left.)
    expect((await search.boundingBox())!.width).toBeGreaterThan(56);
    await expect(place).not.toHaveText("");
    await shot(page, "sidebar-narrow");
    // The filter button holds category and status.
    await filterButton.click();
    const popover = page.getByRole("dialog", { name: "Filtre", exact: true });
    await expect(popover).toBeVisible();
    await popover.getByRole("button", { name: /^Status/ }).click();
    await popover
      .getByRole("listbox", { name: "Prosjektstatus" })
      .getByRole("option", { name: /^Ferdigstilt/ })
      .click();
    await expect(page).toHaveURL(/status=proposed,planned,construction/);
    await shot(page, "sidebar-narrow-filters");
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(filterButton).toHaveAttribute("data-active", "true");
    // Logging in is still a press away.
    await login.click();
    await expect(page.getByRole("dialog", { name: "Logg inn" })).toBeVisible();
  });

  test("a narrow sidebar keeps titles to two lines, whole in a tooltip", async ({
    page,
  }) => {
    await page.goto("/");
    const handle = page.getByRole("separator", {
      name: "Bredde på prosjektlisten",
    });
    await handle.focus();
    await page.keyboard.press("Home");
    const titles = page.locator("[data-card-id] h2 a");
    await expect(titles.first()).toBeVisible();
    // Every title, in either view, stops at two lines.
    for (const density of ["Kompakt", "Utvidet"] as const) {
      await chooseView(page, density);
      const clamps = await titles.evaluateAll((buttons) =>
        buttons.map(
          (button) =>
            getComputedStyle(button.querySelector("[data-tooltip-clip]")!)
              .webkitLineClamp,
        ),
      );
      expect(new Set(clamps)).toEqual(new Set(["2"]));
    }
    // A title shown whole needs no tooltip.
    const tooltip = page.locator("[role=tooltip][popover]");
    const [first, second] = [titles.nth(0), titles.nth(1)];
    await first.hover();
    await expect(tooltip).toBeHidden();
    // One too long for two lines ends in an ellipsis, and shows whole in its
    // tooltip.
    const long =
      "Et svært langt prosjektnavn som trenger mange flere linjer enn to for å bli lest helt ferdig";
    await second.evaluate((button, title) => {
      button.dataset.tooltip = title;
      button.querySelector("[data-tooltip-clip]")!.textContent = title;
    }, long);
    const lines = await second.evaluate((button) => {
      const text = button.querySelector<HTMLElement>("[data-tooltip-clip]")!;
      return text.clientHeight / parseFloat(getComputedStyle(text).lineHeight);
    });
    expect(Math.round(lines)).toBe(2);
    await second.hover();
    await expect(tooltip).toHaveText(long);
    await shot(page, "sidebar-narrow-title");
    // Back on a whole one, it goes.
    await first.hover();
    await expect(tooltip).toBeHidden();
  });

  test("projects open in a panel beside the map and return to the list", async ({
    page,
  }) => {
    await page.goto(oslo);
    const list = listRegion(page);
    // Wait for the map to narrow the list to its view.
    await expect(card(page, "Nyhavna")).toHaveCount(0);
    const target = list.locator("[data-card-id]").last();
    const id = await target.getAttribute("data-card-id");
    await target.scrollIntoViewIfNeeded();
    const scrolled = await list.evaluate((element) => element.scrollTop);
    expect(scrolled).toBeGreaterThan(0);
    const listView = mapParam(page);
    await target.getByRole("link").first().click();
    const panel = page.locator("[data-project-post]");
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id!)}\\?kart=`));
    // A sidebar over the list sidebar, covering it, with the list still
    // mounted (and inert) beneath it.
    const layer = page.locator("[data-project-layer]");
    await expect(layer).toBeVisible();
    await expect(page.locator("[data-explorer-layer]")).toHaveAttribute(
      "inert",
      "",
    );
    // It takes the list's whole sheet, 8px in from the window, over the
    // account's pill, which it leaves in sight.
    const sheet = (await page.locator("[data-sidebar-sheet]").boundingBox())!;
    await expect
      .poll(async () => {
        const box = await layer.boundingBox();
        return (
          box &&
          [box.x, box.y, box.width, box.height].map(Math.round)
        );
      })
      .toEqual([8, 8, sheet.width, sheet.height].map(Math.round));
    await expect(
      page
        .locator("[data-explorer-pill]")
        .getByRole("button", { name: "Innstillinger", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Prosjektkart" }).first(),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator('[data-slot="drawer-popup"]')).toHaveCount(0);
    // The panel frames the project; the map shows where it is.
    await expect.poll(() => mapParam(page)).not.toBe(listView);
    // Escape returns to the list as it was, map included.
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(list).toBeVisible();
    await expect(page).toHaveURL(atList);
    // As it was, give or take the URL's last decimal: flying back from a
    // project framed further out can land a few metres off.
    await expect.poll(() => nearView(mapParam(page) ?? "", listView ?? "")).toBe(true);
    await expect
      .poll(() => list.evaluate((element) => element.scrollTop))
      .toBe(scrolled);
    await expect(target.getByRole("link").first()).toBeFocused();
    // Browser history and reloads keep working on project URLs.
    await target.getByRole("link").first().click();
    await page.goBack();
    await expect(panel).toBeHidden();
    await page.goForward();
    await expect(panel).toBeVisible();
    await page.reload();
    await expect(panel).toBeVisible();
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(list).toBeVisible();
    await expect(page).toHaveURL(/\/\?kart=/);
  });

  test("the list collapses to the map, and projects still open beside it", async ({
    page,
  }) => {
    await page.goto(oslo);
    const panel = page.locator("#project-panel");
    const toggle = page.getByRole("button", {
      name: "Skjul prosjektlisten",
      exact: true,
    });
    const mapWidth = async () =>
      Math.round(
        (await page.getByRole("region", { name: "Prosjektkart" }).first().boundingBox())!
          .width,
      );
    // The map runs on under the floating list, which stands as far in from
    // the window's top as from its side.
    expect(await mapWidth()).toBe(1280);
    const sheet = (await page.locator("[data-explorer-layer]").boundingBox())!;
    expect([sheet.x, sheet.y].map(Math.round)).toEqual([8, 8]);
    // The toggle stands first in the bar, before the search.
    const before = (await toggle.boundingBox())!;
    const beforeWash = (await toggle.locator("> span").boundingBox())!;
    expect(before.x).toBeLessThan(
      (await page.locator("[data-search-field]").boundingBox())!.x,
    );
    await toggle.click();
    await expect(panel).toHaveAttribute("data-sidebar-mode", "collapsed");
    await expect(listRegion(page)).toBeHidden();
    await expect(page.locator("[data-explorer-pill]")).toHaveCount(0);
    expect(await mapWidth()).toBe(1280);
    await shot(page, "sidebar-collapsed");
    // A card in the corner keeps the logo, the toggle left of it, and
    // takes the focus the toggle had.
    const expand = page.getByRole("button", {
      name: "Vis prosjektlisten",
      exact: true,
    });
    const card = page.locator("[data-sidebar-tab]");
    const logo = card.getByRole("link", { name: "Planfri hjem", exact: true });
    await expect(logo).toBeVisible();
    await expect(expand).toBeFocused();
    const [box, mark, corner] = [
      await expand.boundingBox(),
      await logo.boundingBox(),
      await card.boundingBox(),
    ];
    expect([corner!.x, corner!.y].map(Math.round)).toEqual([8, 8]);
    expect(box!.x + box!.width).toBeLessThanOrEqual(mark!.x);
    // The toggle stays put as the card takes over from the bar: its wash
    // and icon stand where they stood.
    const wash = (await expand.locator("> span").boundingBox())!;
    expect([wash.x, wash.y, wash.width, wash.height].map(Math.round)).toEqual(
      [beforeWash.x, beforeWash.y, beforeWash.width, beforeWash.height].map(Math.round),
    );
    // A project picked on the map opens as the usual sidebar panel...
    await pressOnMap(page, project.id);
    const layer = page.locator("[data-project-layer]");
    await expect(layer).toBeVisible();
    await expect
      .poll(async () => {
        const box = await layer.boundingBox();
        return box && [Math.round(box.x), Math.round(box.y), box.width < 700];
      })
      .toEqual([8, 8, true]);
    // ...and closing it returns to the collapsed list, also after a reload.
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(layer).toHaveCount(0);
    await expect(panel).toHaveAttribute("data-sidebar-mode", "collapsed");
    await expect(listRegion(page)).toBeHidden();
    await page.reload();
    await expect(panel).toHaveAttribute("data-sidebar-mode", "collapsed");
    await expect(expand).toBeVisible();
    await expand.click();
    await expect(listRegion(page)).toBeVisible();
    await expect(toggle).toBeFocused();
    expect(await mapWidth()).toBe(1280);
  });

  for (const motion of ["reduce", "no-preference"] as const)
    test(`collapsed, the list waits for the map to settle and takes what the sidebar will leave in sight (${motion})`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: motion });
      await page.goto(oslo);
      const map = page.locator("[data-map-view]");
      const panel = page.locator("#project-panel");
      // The map runs on under the list, which covers it up to its edge.
      const edge = (await panel.boundingBox())!;
      const sidebar = edge.x + edge.width;
      expect(sidebar).toBeGreaterThan(300);
      await page.getByRole("button", { name: "Skjul prosjektlisten", exact: true }).click();
      await expect(panel).toHaveAttribute("data-sidebar-mode", "collapsed");
      const listed = page.locator(`[data-card-id="${project.id}"]`);
      await expect(listed).not.toHaveAttribute("data-off-map");
      // Dragged until the shape lies where the sidebar will be when it's
      // back: still on the map, but not in the list once the map settles.
      const path = page.locator(`[data-project-id="${project.id}"]`);
      const shape = (await path.boundingBox())!;
      const view = (await map.boundingBox())!;
      const from = { x: view.x + view.width - 60, y: view.y + view.height / 2 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x - (shape.x + shape.width - (sidebar - 40)), from.y, {
        steps: 12,
      });
      await expect(path).toBeInViewport();
      // Held, the list hasn't moved.
      await page.waitForTimeout(300);
      await expect(listed).not.toHaveAttribute("data-off-map");
      await page.mouse.up();
      await expect(listed).toHaveAttribute("data-off-map", "true");
      // Expanding changes nothing in it, from the first frame on.
      await page.locator("[data-explorer-layer]").evaluate((layer) => {
        const changes: string[] = [];
        Object.assign(window, { changes });
        new MutationObserver((records) => {
          for (const record of records)
            if (record.attributeName === "data-off-map")
              changes.push((record.target as Element).getAttribute("data-card-id")!);
        }).observe(layer, { attributes: true, subtree: true });
      });
      const rows = () =>
        page
          .locator("[data-card-id]")
          .evaluateAll((items) =>
            items.map(
              (item) =>
                `${item.getAttribute("data-card-id")}:${item.hasAttribute("data-off-map")}`,
            ),
          );
      const before = await rows();
      await page.getByRole("button", { name: "Vis prosjektlisten", exact: true }).click();
      await expect(panel).toHaveAttribute("data-sidebar-mode", "normal");
      await page.waitForTimeout(300);
      expect(
        await page.evaluate(() => (window as unknown as { changes: string[] }).changes),
      ).toEqual([]);
      expect(await rows()).toEqual(before);
    });

  test("the OpenStreetMap map loads, and the overview again after it", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("planfri:basemap", "on"));
    await page.goto(oslo);
    const basemap = page.locator("[data-basemap]");
    await expect(basemap).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
    await page.getByRole("button", { name: "Kartlag", exact: true }).click();
    await page.getByRole("button", { name: "OpenStreetMap", exact: true }).click();
    await expect(basemap).toHaveAttribute("data-map-style", "osm");
    await expect(basemap).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
    // The menu stays open while layers are compared.
    await page.getByRole("button", { name: "Oversiktskart", exact: true }).click();
    await expect(basemap).toHaveAttribute("data-map-style", "standard");
    await expect(basemap).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
    await expect(page.getByText("Kartet kunne ikke lastes")).toHaveCount(0);
  });

  test("the list's header and filter controls hide with it as it collapses", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(oslo);
    // Read as the list is hidden, so none can linger visible after it.
    await page.locator("[data-explorer-layer]").evaluate((layer) => {
      const shown: string[] = [];
      Object.assign(window, { shown });
      new MutationObserver(() => {
        if (!layer.classList.contains("invisible")) return;
        for (const button of layer.querySelectorAll("button")) {
          const name = button.getAttribute("aria-label") ?? button.textContent?.trim();
          if (getComputedStyle(button).visibility === "visible") shown.push(name ?? "");
        }
      }).observe(layer, { attributeFilter: ["class"] });
    });
    await page.getByRole("button", { name: "Skjul prosjektlisten", exact: true }).click();
    await expect(page.locator("[data-explorer-layer]")).toHaveClass(/\binvisible\b/);
    expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual([]);
  });

  test("the map keeps its size as the list collapses and expands", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(oslo);
    const panel = page.locator("#project-panel");
    // The list floats over the map, so the map never lays out again.
    await page.locator("[data-map-view]").evaluate((element) => {
      const sizes: number[] = [];
      Object.assign(window, { sizes });
      new ResizeObserver(() =>
        sizes.push(Math.round(element.getBoundingClientRect().width)),
      ).observe(element);
    });
    await page.getByRole("button", { name: "Skjul prosjektlisten", exact: true }).click();
    await expect(panel).toHaveAttribute("data-sidebar-mode", "collapsed");
    await page.getByRole("button", { name: "Vis prosjektlisten", exact: true }).click();
    await expect(panel).toHaveAttribute("data-sidebar-mode", "normal");
    await page.waitForTimeout(500);
    // The first entry is from before.
    expect(
      await page.evaluate(() => (window as unknown as { sizes: number[] }).sizes),
    ).toEqual([1280]);
  });
});

test("a view is named for the place most of its projects are in; each city is its own place", () => {
  const oslo = projectPlaces("Oslo", [59.91, 10.75]);
  const baerum = projectPlaces("Bærum", [59.9, 10.53]);
  const bergen = projectPlaces("Bergen", [60.39, 5.32]);
  const vestland = projectPlaces("Vestland", [61.2, 6.0]);
  expect(placeInView([oslo, oslo, baerum], 12)).toBe("Oslo");
  expect(placeInView([baerum, baerum, oslo], 12)).toBe("Bærum");
  // None holding most of them: the one holding the most, a main city first.
  expect(placeInView([oslo, baerum], 12)).toBe("Oslo");
  expect(placeInView([oslo, baerum, baerum, bergen, bergen], 12)).toBe("Bergen");
  expect(placeInView([oslo, oslo], 12)).toBe("Oslo");
  // A city and its county is the city's, not both.
  expect(placeInView([bergen, bergen, vestland], 12)).toBe("Bergen");
  // Zoomed out, only the place named already stays named.
  expect(placeInView([oslo, baerum], 10, "", 11)).toBe("");
  expect(placeInView([oslo, baerum], 10, "Oslo", 10)).toBe("Oslo");
  // A view with no projects in it is in the place around it that has some.
  const withProjects = new Set(["Oslo", "Bergen", "Vestland"]);
  const around = (center: [number, number]) => ({ center, withProjects });
  expect(placeInView([], 16, "", 16, around([59.99, 10.86]))).toBe("Oslo");
  expect(placeInView([], 16, "", 16, around([60.37, 5.33]))).toBe("Bergen");
  expect(placeInView([], 16, "", 16, around([61.5, 6.5]))).toBe("Vestland");
  expect(placeInView([], 16, "", 16, around([63.41, 10.4]))).toBe("");
  expect(placeInView([], 10, "", 11, around([59.99, 10.86]))).toBe("");
  expect(placeInView([], 10, "Oslo", 10, around([59.99, 10.86]))).toBe("Oslo");
  expect(projectPlaces("Sandnes", [58.85, 5.74])).toEqual([
    "Sandnes",
    "Rogaland",
  ]);
  expect(projectPlaces("Stavanger", [58.97, 5.73])[0]).toBe("Stavanger");
});

test.describe("the place menu", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("goes near one or to Norway, then to cities and counties under their headings, none marked", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,12");
    const trigger = page
      .getByRole("region", { name: "Filtrer prosjekter", exact: true })
      .getByRole("button", { name: "Sted: Oslo", exact: true });
    const menu = page.getByRole("listbox", { name: "Sted", exact: true });
    // Zoomed out to all of Oslo, as its row at the top does.
    await trigger.click();
    await menu.getByRole("option", { name: "Oslo", exact: true }).click();
    await expect(menu).toBeHidden();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("kart")?.split(",")[2])
      .not.toBe("12");
    await trigger.click();
    const labels = await menu
      .getByRole("option")
      .evaluateAll((options) => options.map((option) => option.dataset.label));
    // "Nær meg" and Norway lead, under no heading.
    expect(labels.slice(0, 2)).toEqual(["Nær meg", "Norge"]);
    const section = (name: string) =>
      menu
        .getByRole("group", { name, exact: true })
        .getByRole("option")
        .evaluateAll((options) => options.map((option) => option.dataset.label));
    // The main cities, then other cities A–Å; no county among them.
    const cities = (await section("Byer")) as string[];
    expect(cities.slice(0, mainCities.length)).toEqual(mainCities);
    const otherCities = cities.slice(mainCities.length);
    expect(otherCities).toEqual([...otherCities].sort((a, b) => a.localeCompare(b, "nb")));
    // The counties with projects, A–Å.
    const counties = (await section("Fylker")) as string[];
    expect(counties.length).toBeGreaterThan(0);
    expect(counties).toEqual([...counties].sort((a, b) => a.localeCompare(b, "nb")));
    expect(counties.every((name) => findPlace(name)?.kind === "county")).toBe(true);
    expect(labels).toEqual(["Nær meg", "Norge", ...cities, ...counties]);
    // Oslo is where the map is, not a choice kept.
    await expect(menu.getByRole("option", { selected: true })).toHaveCount(0);
  });

  test("zoomed in, leads with the place the map is in, an arrow back out to all of it", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,14");
    const trigger = page
      .getByRole("region", { name: "Filtrer prosjekter", exact: true })
      .getByRole("button", { name: "Sted: Oslo", exact: true });
    await trigger.click();
    const menu = page.getByRole("listbox", { name: "Sted", exact: true });
    const here = menu.getByRole("option").first();
    await expect(here).toHaveAttribute("data-label", "Oslo");
    await expect(here).toHaveAttribute("aria-current", "true");
    await expect(here).toHaveAttribute("data-tooltip", "Vis hele Oslo");
    await expect(here.locator("[data-slot=choice-icon]")).toHaveCount(1);
    // Oslo stands only at the top.
    await expect(menu.locator('[data-label="Oslo"]')).toHaveCount(1);
    const zoom = () =>
      Number(new URL(page.url()).searchParams.get("kart")?.split(",")[2]);
    await here.click();
    await expect(menu).toBeHidden();
    await expect.poll(zoom).toBeLessThan(14);
    // All of Oslo in sight, it's back in its own spot, marked, and "Nær
    // meg" leads.
    await expect(trigger).toBeVisible();
    await trigger.click();
    await expect(menu.getByRole("option").first()).toHaveAttribute("data-label", "Nær meg");
    await expect(menu.locator('[data-label="Oslo"] [data-slot=choice-icon]')).toHaveCount(0);
    await expect(menu.locator('[data-label="Oslo"]')).toHaveAttribute("aria-current", "true");
  });
});

test.describe("the place follows the map", () => {
  const zoomOf = (page: Page) =>
    Number(new URL(page.url()).searchParams.get("kart")?.split(",")[2]);
  const latOf = (page: Page) =>
    Number(new URL(page.url()).searchParams.get("kart")?.split(",")[0]);
  const listed = (page: Page, title: string) =>
    page
      .getByRole("region", { name: "Prosjektliste", exact: true })
      .getByRole("link", { name: new RegExp(`^${title} · `) });

  test.describe("desktop", () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    const place = (page: Page, name: string) =>
      page
        .getByRole("region", { name: "Filtrer prosjekter", exact: true })
        .getByRole("button", { name: `Sted: ${name}`, exact: true });

    test("picking a place moves the map; zooming names the place; clearing shows Norway", async ({
      page,
    }) => {
      // A picked place holds for a while: the clock skips past it.
      await page.clock.install();
      // Finished projects left out, so the places named are as measured.
      await page.goto(
        "/?kart=59.9100,10.8500,9&status=proposed,planned,construction",
      );
      // Zoomed out over Oslo, the view names no place yet.
      await expect(place(page, "Norge")).toHaveText("Velg sted");
      const zoomIn = page.getByRole("button", { name: "Zoom inn", exact: true });
      await zoomIn.click();
      await expect.poll(() => zoomOf(page)).toBe(10);
      await zoomIn.click();
      await expect.poll(() => zoomOf(page)).toBe(11);
      await expect(place(page, "Oslo")).toBeVisible();
      // Picking moves the map, and the list follows it.
      await place(page, "Oslo").click();
      const options = page.getByRole("listbox", { name: "Sted", exact: true });
      await options.getByRole("option", { name: /^Bergen/ }).click();
      await expect.poll(() => latOf(page)).toBeCloseTo(60.37, 1);
      await expect(place(page, "Bergen")).toBeVisible();
      await expect(listed(page, "Bybanen til Åsane")).toBeVisible();
      await expect(listed(page, seedProjects[0].title)).toHaveCount(0);
      // Zooming out of Bergen clears it once the view is wide. A picked
      // place holds while the map moves to it.
      await page.clock.fastForward(1600);
      const zoomOut = page.getByRole("button", { name: "Zoom ut", exact: true });
      await expect(async () => {
        await zoomOut.click();
        await expect.poll(() => zoomOf(page), { timeout: 1500 }).toBeLessThan(11);
      }).toPass();
      await expect(place(page, "Norge")).toHaveText("Velg sted");
      // A picked county holds its wide framing until zoomed out of.
      await place(page, "Norge").click();
      await options.getByRole("option", { name: /^Vestland/ }).click();
      await expect(place(page, "Vestland")).toBeVisible();
      await expect.poll(() => zoomOf(page)).toBeLessThan(9);
      await page.clock.fastForward(1600);
      await expect(place(page, "Vestland")).toBeVisible();
      const framed = zoomOf(page);
      await expect(async () => {
        await zoomOut.click();
        await expect.poll(() => zoomOf(page), { timeout: 1500 }).toBeLessThan(framed);
      }).toPass();
      await expect(place(page, "Norge")).toHaveText("Norge");
      await expect(async () => {
        await zoomOut.click();
        await expect.poll(() => zoomOf(page), { timeout: 1500 }).toBeLessThan(6);
      }).toPass();
      await expect(place(page, "Norge")).toHaveText("Norge");
      // Clearing shows all of Norway.
      await place(page, "Norge").click();
      await options.getByRole("option", { name: /^Bergen/ }).click();
      await expect(place(page, "Bergen")).toBeVisible();
      await place(page, "Bergen").click();
      await options.getByRole("option", { name: /^Norge/ }).click();
      await expect(place(page, "Norge")).toHaveText("Norge");
      await expect.poll(() => zoomOf(page)).toBeLessThan(7);
      await expect(listed(page, "Nyhavna")).toBeVisible();
    });

    test("a longer place's name is uncovered as its pill grows, never ending in …", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto("/?sted=Oslo");
      // Framed on Oslo first, so the map doesn't name it over the pick.
      await expect.poll(() => latOf(page)).toBeCloseTo(59.91, 1);
      await place(page, "Oslo").click();
      type Frame = {
        text: string;
        fits: boolean;
        overflow: string;
        fading: boolean;
      };
      // Every frame from the pick until the pill rests: the words, whether
      // they fit, and how they'd be cut short if they don't.
      await place(page, "Oslo").evaluate((button) => {
        const label = button.querySelector<HTMLElement>(":scope > span")!;
        const frames: Frame[] = [];
        (window as unknown as { frames_: Frame[] }).frames_ = frames;
        const sample = () => {
          frames.push({
            text: label.textContent,
            fits: label.scrollWidth <= label.clientWidth,
            overflow: getComputedStyle(label).textOverflow,
            fading: label.getAnimations().length > 0,
          });
          if (frames.length < 40) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      await page
        .getByRole("listbox", { name: "Sted", exact: true })
        .getByRole("option", { name: /^Vestland/ })
        .click();
      await expect(place(page, "Vestland")).toHaveText("Vestland");
      const read = () =>
        page.evaluate(
          () => (window as unknown as { frames_: Frame[] }).frames_,
        );
      await expect.poll(async () => (await read()).length).toBe(40);
      const after = (await read()).filter(
        (frame) => frame.text === "Vestland",
      );
      // The new words show at once, without fading in. While the pill is
      // too narrow for them they're clipped at its edge, not ended in "…".
      expect(after.some((frame) => !frame.fits)).toBe(true);
      for (const frame of after) {
        expect(frame.fading).toBe(false);
        if (!frame.fits) expect(frame.overflow).toBe("clip");
      }
      expect(after.at(-1)).toMatchObject({ fits: true, overflow: "ellipsis" });
    });

    test("a place named late in a slow frame resizes its pill at once", async ({
      page,
    }) => {
      await page.goto("/?sted=Vestland");
      await expect.poll(() => latOf(page)).toBeCloseTo(60.9, 0);
      await place(page, "Vestland").click();
      const option = page
        .getByRole("listbox", { name: "Sted", exact: true })
        .getByRole("option", { name: /^Oslo/ });
      await expect(option).toBeVisible();
      // Picked at the end of a long frame, as a pan ending names a place: the
      // next frame drawn has the pill at its new width, nothing easing there.
      const resizing = await option.evaluate(
        (option) =>
          new Promise<boolean>((resolve) => {
            requestAnimationFrame(() => {
              const until = performance.now() + 200;
              while (performance.now() < until);
              (option as HTMLElement).click();
              requestAnimationFrame(() =>
                resolve(
                  document
                    .getAnimations()
                    .some((animation) => animation.id === "choice-width"),
                ),
              );
            });
          }),
      );
      expect(resizing).toBe(false);
      await expect(place(page, "Oslo")).toHaveText("Oslo");
    });

    test("a linked place frames the map", async ({ page }) => {
      await page.goto("/?sted=Trondheim");
      await expect(place(page, "Trondheim")).toBeVisible();
      await expect.poll(() => latOf(page)).toBeCloseTo(63.41, 1);
      await expect(listed(page, "Nyhavna")).toBeVisible();
    });
  });

  test.describe("mobile", () => {
    test.use({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      userAgent: devices["Pixel 7"].userAgent,
    });

    test("a picked place keeps the drawer's height, coming down from full, framed above it", async ({
      page,
    }) => {
      await page.goto("/?kart=64.0000,12.0000,4");
      const drawer = page.locator("[data-explorer-drawer]");
      const filters = drawer.getByRole("region", {
        name: "Filtrer prosjekter",
        exact: true,
      });
      const place = (name: string) =>
        filters.getByRole("button", { name: `Sted: ${name}`, exact: true });
      const options = page.getByRole("listbox", { name: "Sted", exact: true });
      const pick = async (from: string, to: string) => {
        await place(from).click();
        await options.getByRole("option", { name: new RegExp(`^${to}`) }).click();
        await expect(place(to)).toBeVisible();
      };
      // Bergen's projects lie in the map the drawer leaves open, framed
      // close.
      const framedAbove = async () => {
        await expect(listed(page, "Bybanen til Åsane")).toHaveCount(1);
        const top = await drawer.evaluate(
          (element) => element.getBoundingClientRect().top,
        );
        await expectMembersIn(page, ["bybanen"], {
          left: 0,
          top: 0,
          right: 390,
          bottom: top,
        });
        await expect.poll(() => zoomOf(page)).toBeGreaterThanOrEqual(9.5);
      };
      // At the middle height it stays there.
      await expect(place("Norge")).toHaveText("Norge");
      await pick("Norge", "Bergen");
      await expectDrawerHeight(page, 0.58);
      await framedAbove();
      // Folded, it stays folded.
      await foldList(page);
      await pick("Bergen", "Norge");
      await expectDrawerHeight(page, compact);
      await expect.poll(() => zoomOf(page)).toBeLessThan(7);
      // At the full height (a press on the grip unfolds it a step at a
      // time: folded to the middle, then up), it comes down to the middle one.
      const expand = page.getByRole("button", { name: "Utvid prosjektlisten", exact: true });
      await expand.click();
      await expectDrawerHeight(page, 0.58);
      await expand.click();
      await expectDrawerHeight(page, 1);
      await pick("Norge", "Bergen");
      await expectDrawerHeight(page, 0.58);
      await framedAbove();
    });

    test("the compact drawer names the place the map shows above it", async ({
      page,
    }) => {
      // Bergen's projects sit low on the map, just above the compact drawer.
      await page.goto("/?kart=60.4400,5.3200,12");
      const filters = page
        .locator("[data-explorer-drawer]")
        .getByRole("region", { name: "Filtrer prosjekter", exact: true });
      const place = (name: string) =>
        filters.getByRole("button", { name: `Sted: ${name}`, exact: true });
      await foldList(page);
      await expect(place("Bergen")).toBeVisible();
    });

    test("a picked place resizes its pill at once", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto("/?sted=Vestland");
      const filters = page
        .locator("[data-explorer-drawer]")
        .getByRole("region", { name: "Filtrer prosjekter", exact: true });
      const place = (name: string) =>
        filters.getByRole("button", { name: `Sted: ${name}`, exact: true });
      await expect(place("Vestland")).toHaveText("Vestland");
      await place("Vestland").click();
      await page
        .getByRole("listbox", { name: "Sted", exact: true })
        .getByRole("option", { name: /^Oslo/ })
        .click();
      await expect(place("Oslo")).toHaveText("Oslo");
      const resizing = await place("Oslo").evaluate((button) =>
        button
          .parentElement!.getAnimations()
          .some((animation) => animation.id === "choice-width"),
      );
      expect(resizing).toBe(false);
    });
  });
});

test.describe("desktop sidebar panels", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("header pages open as panels over the explorer", async ({
    page,
    context,
  }) => {
    const moderator = await member({
      username: uniqueName("panel"),
      email: "panel-moderator@example.test",
    });
    await signIn(context, moderator);
    await page.goto("/?kart=59.9100,10.7500,13");
    const list = page.getByRole("region", { name: "Prosjektliste", exact: true });
    await expect(list).toBeVisible();
    const sidebar = page.locator("#project-panel");
    const box = async (name: string) => {
      const found = await page
        .locator(`[data-sidebar-layer="${name}"]`)
        .boundingBox();
      return found && [found.x, found.y, Math.round(found.width), found.height];
    };
    // Covering the list's sheet: how far each edge stands from the sheet's,
    // read each time, as the sidebar settles its width as it hydrates.
    const besideMap = async (name: string) => {
      const found = await box(name);
      const sheet = (await page.locator("[data-sidebar-sheet]").boundingBox())!;
      return (
        found &&
        [
          found[0] - sheet.x,
          found[1] - sheet.y,
          found[2] - Math.round(sheet.width),
          found[3] - sheet.height,
        ].map(Math.round)
      );
    };

    // Forslag: a panel on its own URL, covering the whole sidebar.
    await page.locator("[data-explorer-pill] [data-moderator-menu]").click();
    await page.getByRole("menuitem", { name: /^Ettersyn og forslag/ }).click();
    const suggestions = page.locator('[data-sidebar-panel="suggestions"]');
    await expect(suggestions).toBeVisible();
    await expect(page).toHaveURL(/\/forslag\?kart=/);
    await expect(
      suggestions.getByRole("heading", { name: "Forslag", exact: true }),
    ).toBeVisible();
    await expect.poll(() => besideMap("suggestions")).toEqual([0, 0, 0, 0]);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // No full-page mode.
    await expect(
      suggestions.getByRole("button", { name: "Vis som helside" }),
    ).toHaveCount(0);
    // A direct link opens the explorer with the panel on it.
    await page.reload();
    await expect(suggestions).toBeVisible();
    await expect(list).toBeHidden();
    await suggestions.getByRole("button", { name: "Lukk", exact: true }).click();
    await expect(suggestions).toHaveCount(0);
    await expect(list).toBeVisible();
    await expect(page).toHaveURL(atList);

    // Lagret and the profile open the same way.
    await openSaved(page);
    const saved = page.locator('[data-sidebar-panel="saved"]');
    await expect(saved).toBeVisible();
    await expect.poll(() => besideMap("saved")).toEqual([0, 0, 0, 0]);
    await page.keyboard.press("Escape");
    await expect(saved).toHaveCount(0);
    await openOwnProfile(page);
    const account = page.locator('[data-sidebar-panel="account"]');
    await expect(account).toBeVisible();
    await expect(account.locator("[data-account-panel]")).toBeVisible();
    await expect.poll(() => besideMap("account")).toEqual([0, 0, 0, 0]);
    await account.getByRole("button", { name: "Lukk", exact: true }).click();
    await expect(account).toHaveCount(0);
    await expect(sidebar).toHaveAttribute("data-sidebar-mode", "normal");
    await expect(list).toBeVisible();
  });
});

test.describe("the list holds what the uncovered map shows", () => {
  // Listed as in view: the place's projects out of it follow.
  const listed = (page: Page, title: string) =>
    page
      .getByRole("region", { name: "Prosjektliste", exact: true })
      .locator("[data-card-id]:not([data-off-map])")
      .getByRole("link", { name: new RegExp(`^${title} · `) });
  const byId = (id: string) => seedProjects.find((item) => item.id === id)!;
  const zoom = 14;
  // Web Mercator pixels at `zoom`, as the map places them (256-pixel tiles).
  const scale = 256 * 2 ** zoom;
  const toPixel = ([lat, lng]: [number, number]) => [
    (scale * (lng + 180)) / 360,
    scale *
      (0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)),
  ];
  const toLatLng = ([x, y]: number[]) => [
    (Math.atan(Math.exp((0.5 - y / scale) * 2 * Math.PI)) * 360) / Math.PI - 90,
    (x / scale) * 360 - 180,
  ];
  /** A view placing `point` at `at` in the map's container. */
  async function viewWith(
    page: Page,
    point: [number, number],
    at: [number, number],
  ) {
    const box = (await page.locator("[data-map-view]").boundingBox())!;
    const [x, y] = toPixel(point);
    const [lat, lng] = toLatLng([
      x - at[0] + box.width / 2,
      y - at[1] + box.height / 2,
    ]);
    return `/?kart=${lat.toFixed(6)},${lng.toFixed(6)},${zoom}`;
  }
  async function show(page: Page, url: string) {
    await page.goto(url);
    await expect(page.locator("[data-map-stand-ins] [data-project-id]").first()).toBeAttached();
    // Far away, so this only passes once the map has narrowed the list.
    await expect(listed(page, "Nyhavna")).toHaveCount(0);
  }
  const area = byId("regjeringskvartalet");
  const east = area.geometry.reduce((a, b) => (b[1] > a[1] ? b : a));
  const north = area.geometry.reduce((a, b) => (b[0] > a[0] ? b : a));
  const line = byId("fornebubanen");

  test.describe("desktop", () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test("behind the sidebar is out; just past its edge is in", async ({
      page,
    }) => {
      await page.goto("/");
      const box = (await page.locator("[data-map-view]").boundingBox())!;
      const aside = (await page.locator("#project-panel").boundingBox())!;
      // The map runs on under the floating sidebar; the list takes what it
      // leaves in sight, from its edge on.
      expect(Math.round(box.x)).toBe(0);
      const edge = aside.x + aside.width - box.x;
      await show(page, await viewWith(page, east, [edge - 8, 300]));
      await expect(listed(page, area.title)).toHaveCount(0);
      await show(page, await viewWith(page, east, [edge + 8, 300]));
      await expect(listed(page, area.title)).toBeVisible();
      // Just past the right and bottom edges is out too.
      const west = area.geometry.reduce((a, b) => (b[1] < a[1] ? b : a));
      await show(page, await viewWith(page, west, [box.width + 8, 300]));
      await expect(listed(page, area.title)).toHaveCount(0);
      const south = area.geometry.reduce((a, b) => (b[0] < a[0] ? b : a));
      await show(page, await viewWith(page, south, [edge + 300, -8]));
      await expect(listed(page, area.title)).toHaveCount(0);
      await show(page, await viewWith(page, north, [edge + 300, box.height + 8]));
      await expect(listed(page, area.title)).toHaveCount(0);
      await show(page, await viewWith(page, north, [edge + 300, box.height - 8]));
      await expect(listed(page, area.title)).toBeVisible();
    });

    test("an alignment counts where it runs, not across its bounding box", async ({
      page,
    }) => {
      await page.goto("/");
      const box = (await page.locator("[data-map-view]").boundingBox())!;
      const aside = (await page.locator("#project-panel").boundingBox())!;
      // The middle of what the sidebar leaves in sight.
      const centre = (aside.x + aside.width + box.width) / 2;
      // Within the line's extent, but well clear of its bend.
      const [start, , , end] = line.geometry;
      const corner: [number, number] = [end[0] + 0.004, start[1] - 0.004];
      await show(page, await viewWith(page, corner, [centre, box.height / 2]));
      await expect(listed(page, line.title)).toHaveCount(0);
      // No corner in view, only the middle of a side passing through.
      const [a, b] = line.geometry;
      const middle: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      await show(page, await viewWith(page, middle, [centre, box.height / 2]));
      await expect(listed(page, line.title)).toBeVisible();
    });
  });

  test.describe("mobile", () => {
    test.use({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      userAgent: devices["Pixel 7"].userAgent,
    });

    test("a group zooms to frame its projects above the drawer", async ({
      page,
    }) => {
      await page.goto("/?kart=59.8000,10.7500,9.5");
      await foldList(page);
      const group = page.locator(`.project-cluster[data-cluster~="${area.id}"]`);
      const members = (await group.getAttribute("data-cluster"))!.split(" ");
      const before = new URL(page.url()).searchParams.get("kart");
      await group.tap();
      await expect
        .poll(() => new URL(page.url()).searchParams.get("kart"))
        .not.toBe(before);
      const top = await page
        .locator("[data-explorer-drawer]")
        .evaluate((element) => element.getBoundingClientRect().top);
      await expectMembersIn(page, members, {
        left: 0,
        top: 0,
        right: 390,
        bottom: top,
      });
    });

    test("under the folded drawer is out; just above it is in", async ({
      page,
    }) => {
      await page.goto("/");
      await expectDrawerHeight(page, 0.58);
      // The list holds what the folded drawer leaves in sight, at every height.
      const top = 844 - compactHeight;
      const south = area.geometry.reduce((a, b) => (b[0] < a[0] ? b : a));
      await show(page, await viewWith(page, north, [195, top + 8]));
      await expect(listed(page, area.title)).toHaveCount(0);
      await show(page, await viewWith(page, south, [195, top - 8]));
      await expect(listed(page, area.title)).toHaveCount(1);
    });

    test("the list keeps what the folded drawer leaves in sight as it rises", async ({
      page,
    }) => {
      await page.goto("/");
      const drawer = page.locator("[data-explorer-drawer]");
      await expectDrawerHeight(page, 0.58);
      const middle = await drawer.evaluate(
        (element) => element.getBoundingClientRect().top,
      );
      const expand = page.getByRole("button", {
        name: "Utvid prosjektlisten",
        exact: true,
      });
      // Under the list at the middle height, but in sight once folded: listed
      // from the start, and through the fold and back up to the top.
      await show(page, await viewWith(page, north, [195, middle + 40]));
      await expect(listed(page, area.title)).toHaveCount(1);
      await foldList(page);
      await expect(listed(page, area.title)).toHaveCount(1);
      await swipeUp(page, expand);
      await expectDrawerHeight(page, 0.58);
      await expect(listed(page, area.title)).toBeVisible();
      await swipeUp(page, expand);
      await expectDrawerHeight(page, 1);
      await expect(listed(page, area.title)).toBeVisible();
    });
  });
});

test("menus, the sidebar and projects open as the mouse goes down", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const sort = page.getByRole("button", { name: /^Sorter prosjekter:/ });
  await sort.click();
  await expect(sort).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(sort).toHaveAttribute("aria-expanded", "false");

  const press = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
  };
  // The release doesn't act again: the menu stays open, then a press shuts it.
  await press(sort);
  await expect(sort).toHaveAttribute("aria-expanded", "true");
  await page.mouse.up();
  await expect(
    page.getByRole("listbox", { name: "Sorter prosjekter" }),
  ).toBeVisible();
  await press(sort);
  await expect(sort).toHaveAttribute("aria-expanded", "false");
  await page.mouse.up();

  const panel = page.locator("#project-panel");
  await press(page.getByRole("button", { name: "Skjul prosjektlisten" }));
  await expect(panel).toHaveAttribute("data-sidebar-mode", "collapsed");
  await page.mouse.up();
  await press(page.getByRole("button", { name: "Vis prosjektlisten" }));
  await expect(panel).toHaveAttribute("data-sidebar-mode", "normal");
  await page.mouse.up();

  const card = page.locator("[data-card-id]").first();
  const id = await card.getAttribute("data-card-id");
  await press(card.locator("h2 a"));
  await expect(page.locator("[data-project-post]")).toBeVisible();
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(`${await addressOf(id!)}`));
});

test("search, filters, saving and menus act as the mouse goes down", async ({
  page,
  context,
}) => {
  await signIn(context, await member({ username: uniqueName() }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const filters = page.getByRole("region", {
    name: "Filtrer prosjekter",
    exact: true,
  });
  const sort = page.getByRole("button", { name: /^Sorter prosjekter:/ });
  await sort.click();
  await expect(sort).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  const press = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
  };

  // A press on the search's box focuses it and keeps it past the release.
  const field = page.getByLabel("Søk etter prosjekt eller sted");
  await press(page.locator("[data-search-field]"));
  await expect(field).toBeFocused();
  await page.mouse.up();
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).not.toBeFocused();

  // The filter button opens its popover, and its rows open.
  const filterButton = filters.getByRole("button", {
    name: "Filtre",
    exact: true,
  });
  const popover = page.locator("[data-filter-popover]");
  await press(filterButton);
  await expect(popover).toBeVisible();
  await page.mouse.up();
  await expect(popover).toBeVisible();
  const statusRow = popover.getByRole("button", { name: /^Status/ });
  await press(statusRow);
  await expect(statusRow).toHaveAttribute("aria-expanded", "true");
  await page.mouse.up();
  await expect(statusRow).toHaveAttribute("aria-expanded", "true");
  await press(filterButton);
  await expect(popover).toBeHidden();
  await page.mouse.up();
  await expect(popover).toBeHidden();

  // A card's save, in the expanded view, then the project's.
  await chooseView(page, "Utvidet");
  const card = page.locator("[data-card-id]").first();
  const cardSave = card.locator("[data-save]");
  await press(cardSave);
  await expect(cardSave).toHaveAttribute("aria-pressed", "true");
  await page.mouse.up();
  await expect(cardSave).toHaveAttribute("aria-pressed", "true");
  await press(cardSave);
  await expect(cardSave).toHaveAttribute("aria-pressed", "false");
  await page.mouse.up();

  // The project's menu opens as the mouse goes down.
  await card.locator("h2 a").click();
  const menu = page
    .locator("[data-project-actions]")
    .getByRole("button", { name: "Flere valg" });
  await press(menu);
  await expect(page.getByRole("menuitem", { name: "Kopier lenke" })).toBeVisible();
  await page.mouse.up();
  await expect(page.getByRole("menuitem", { name: "Kopier lenke" })).toBeVisible();
});

test.describe("the first visit", () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    storageState: { cookies: [], origins: [] },
  });

  test("welcomes at the top of the list until closed", async ({ page }) => {
    await page.goto("/");
    const welcome = page.locator("[data-welcome]");
    await expect(
      welcome.getByRole("heading", { name: "Velkommen til Planfri" }),
    ).toBeVisible();
    // Above the first project.
    const first = page.getByRole("region", { name: "Prosjektliste", exact: true }).locator("[data-card-id]").first();
    expect((await welcome.boundingBox())!.y).toBeLessThan(
      (await first.boundingBox())!.y,
    );
    await shot(page, "welcome");
    await welcome.getByRole("button", { name: "Lukk velkomsten" }).click();
    await expect(welcome).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("region", { name: "Prosjektliste", exact: true }).locator("[data-card-id]").first()).toBeVisible();
    await expect(page.locator("[data-welcome]")).toHaveCount(0);
  });
  for (const width of [390, 1280])
    test(`its note is drawn whole at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      const section = page.locator("[data-welcome] section");
      await expect(section).toBeVisible();
      // Flagged by its hatched band inside the list's gutter: whatever clips
      // the row (it folds away) leaves the whole note showing. Read once the
      // page has hydrated and laid out its own copy.
      const measure = () =>
        section.evaluate((element) => {
          const row = element.getBoundingClientRect();
          for (let node = element.parentElement; node; node = node.parentElement) {
            if (getComputedStyle(node).overflowX === "visible") continue;
            const box = node.getBoundingClientRect();
            return row.left >= box.left && row.right <= box.right && row.width > 0;
          }
          return true;
        });
      await expect.poll(measure).toBe(true);
      await shot(page, `welcome-${width}`);
    });
});

test("a press on the map finds what's drawn on top", () => {
  const seed = seedProjects[0];
  const at: [number, number] = [62, 9];
  const cross = (id: string, status: "planned" | "proposed", overrides: Partial<typeof seed> = {}) =>
    drawnOf({
      ...apart(seed, { id, status, geometryType: "line", categories: [], ...overrides }),
      geometry: [
        [at[0] - 0.01, at[1]],
        [at[0] + 0.01, at[1]],
      ],
    });
  const decided = cross("decided", "planned");
  const proposed = cross("proposed", "proposed");
  const other = cross("other", "proposed");
  const area = drawnOf(apart(seed, { id: "area", status: "planned", categories: [] }));
  const district = drawnOf(apart(seed, { id: "district", status: "planned", categories: [districtCategory] }));
  const point = worldOf(at);
  const zoom = 15;
  const entry = (drawn: ReturnType<typeof drawnOf>, shape: Tier, dot: Tier = Tier.Hidden, order = 0) => ({
    drawn,
    shape,
    dot,
    grown: false,
    order,
  });
  const hit = (...candidates: ReturnType<typeof entry>[]) => hitAt(point, zoom, candidates, 9);
  // A decided alignment over a proposal; a hovered proposal over the other
  // proposals, still under what's decided; an open one over all.
  expect(hit(entry(proposed, Tier.Base), entry(decided, Tier.Base))?.drawn.project.id).toBe("decided");
  expect(hit(entry(proposed, Tier.Raised), entry(other, Tier.Base, Tier.Hidden, 1))?.drawn.project.id).toBe(
    "proposed",
  );
  expect(hit(entry(decided, Tier.Base), entry(proposed, Tier.Raised))?.drawn.project.id).toBe("decided");
  expect(hit(entry(decided, Tier.Base), entry(proposed, Tier.Top))?.drawn.project.id).toBe("proposed");
  // An alignment over an area, an area over a district's inside.
  expect(hit(entry(area, Tier.Base), entry(decided, Tier.Base))?.drawn.project.id).toBe("decided");
  expect(hit(entry(district, Tier.Base), entry(area, Tier.Base))).toMatchObject({ part: "shape" });
  expect(hit(entry(district, Tier.Base))).toMatchObject({ part: "inside" });
  // A dot over every shape.
  const dotted = { ...decided, anchor: point };
  expect(hit(entry(area, Tier.Top), entry(dotted, Tier.Hidden, Tier.Base))).toMatchObject({ part: "dot" });
  // A pointer's reach: 9 pixels misses a line 12 away, a finger's 24 doesn't.
  const off: [number, number] = [point[0] + 12 / 2 ** zoom, point[1]];
  expect(hitAt(off, zoom, [entry(decided, Tier.Base)], 9)).toBeNull();
  expect(hitAt(off, zoom, [entry(decided, Tier.Base)], 24)?.drawn.project.id).toBe("decided");
});
