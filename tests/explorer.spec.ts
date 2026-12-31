import { devices, type Locator, type Page } from "@playwright/test";
import { seedProjects } from "../scripts/seed-data";
import { findPlace, mainCities } from "../app/lib/places";
import {
  addressOf,
  apart,
  baseMapOn,
  createProject,
  dragMap,
  drawnLayers,
  expect,
  expectDropdown,
  hoverOnMap,
  isLitUp,
  litUp,
  member,
  middleOf,
  mutation,
  newModerator,
  onScreen,
  openOwnProfile,
  openSaved,
  pressOnMap,
  seedPath,
  settled,
  shot,
  signIn,
  swipeDown,
  wholeList,
  test,
  touchMove,
  uniqueName,
} from "./support";

const project = seedProjects[0];
// Phones: the project in the open above the list at its middle height.
const aboveDrawer = "/?kart=59.8915,10.7608,13";

const expectLitUp = (page: Page, id: string) => expect.poll(async () => litUp(await drawnLayers(page, id))).toEqual(isLitUp);
const projectPath = seedPath(project);
// Explorer URLs carry the filters and map position as a query string.
const atProject = new RegExp(`${projectPath}(\\?|$)`);
const atList = /:\d+\/(\?|$)/;

/** The explorer's drawer folded down to its dock. */
const compact = "compact";
/** Phones: the list's folded height, and the map left over its full one. */
const compactHeight = 74;
const overList = 14;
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
  // At full height the list leaves an edge of the map.
  else if (fraction === 1 && drawer === "explorer")
    fraction = (height - overList) / height;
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

/** What a panel's drawer is dragged by, at its top. */
const gripOf = (drawer: Locator) => drawer.locator("[data-drawer-grip]");
/** Swipes a panel's drawer down a step, by how far: how fast a finger goes here is the machine's (tests/logic/drawer-landing.test.ts has the rest). */
const swipeStep = (page: Page, drawer: Locator) => drag(page, gripOf(drawer), 200);
/** Drags a panel's drawer off the screen, past its header. */
async function dragOff(page: Page, drawer: Locator) {
  const from = await middleOf(gripOf(drawer));
  await touchMove(page, from, { x: from.x, y: page.viewportSize()!.height - 2 }, { steps: 40, stepMs: 4 });
}
/** The list's sheet, put away while a project's over it is lowered. */
const listSheet = (page: Page) =>
  page.locator("[data-slot=drawer-viewport]:has(> [data-explorer-drawer])");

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

// Desktop: the filter popover, open, and one of its groups.
async function openFilter(page: Page, section: "Kategori" | "Status") {
  await page
    .getByRole("button", { name: "Filtre", exact: true })
    .click();
  const popover = page.locator("[data-filter-popover]");
  await expect(popover).toBeVisible();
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

  test("the list's sheet floats over the map at its middle height, its grip at its top, folded to its dock", async ({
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
    // Folded, the dock is all of it: the list has faded out, its head out of reach.
    await foldList(page);
    const away = drawer.locator("[data-fold-away]");
    await expect(away).toHaveCSS("opacity", "0");
    await expect(drawer.locator("[data-list-head]")).toHaveAttribute("inert");
    const [folded, field] = await Promise.all([
      drawer.boundingBox(),
      page.locator("[data-dock-search]").boundingBox(),
    ]);
    expect(field!.y).toBeGreaterThan(folded!.y);
    expect(field!.y + field!.height).toBeLessThanOrEqual(viewport.height - 8);
    // A tap over the dock brings it back.
    await page.touchscreen.tap(viewport.width - 40, folded!.y + 8);
    await expectDrawerHeight(page, 0.58);
    await expect(away).toHaveCSS("opacity", "1");
  });

  test("the dock stands still on the screen as the list moves under it, and drags it", async ({
    page,
  }) => {
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await settled(page);
    const dock = page.locator("[data-drawer-dock]");
    const place = async () => {
      const box = (await dock.boundingBox())!;
      return [box.x, box.y, box.width, box.height].map((value) => Math.round(value));
    };
    const stood = await place();
    // Its ends turn with the card's corners: as far in from its sides as from
    // its foot, the corner's radius theirs and that gap.
    const ends = await dock.evaluate((element) => {
      const viewport = element.parentElement!;
      const card = viewport.getBoundingClientRect();
      const field = element.querySelector("[data-dock-fill]")!.getBoundingClientRect();
      const login = element.querySelector("[data-login-pill]")!.getBoundingClientRect();
      return {
        gaps: [field.left - card.left, card.bottom - field.bottom, card.right - login.right, card.bottom - login.bottom],
        radius: Number.parseFloat(getComputedStyle(viewport).borderBottomLeftRadius) - field.height / 2,
      };
    });
    for (const gap of ends.gaps) expect(gap).toBeCloseTo(ends.radius, 1);
    await expect(page.locator("[data-dock-blur]")).toBeVisible();
    await page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }).click();
    await expectDrawerHeight(page, 1);
    await expect.poll(place).toEqual(stood);
    await expect(page.locator("[data-dock-blur]")).toBeVisible();
    // The list's end scrolls clear of it.
    const list = page.getByRole("region", { name: "Prosjektliste", exact: true });
    await list.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
    const last = list.getByRole("button", { name: "Foreslå prosjekt" });
    await expect
      .poll(async () => {
        const box = (await last.boundingBox())!;
        return box.y + box.height;
      })
      .toBeLessThanOrEqual(stood[1]);
    await page.getByRole("button", { name: "Vis mer av kartet", exact: true }).click();
    await expectDrawerHeight(page, compact);
    await expect.poll(place).toEqual(stood);
    // Nothing to blur, and none drawn over the map's every frame.
    await expect(page.locator("[data-dock-blur]")).toBeHidden();
    // A finger up from its field raises the list, and presses nothing.
    const field = await middleOf(page.locator("[data-dock-search]"));
    await touchMove(page, field, { x: field.x, y: field.y - 160 });
    await expectDrawerHeight(page, 0.58);
    await expect(page.locator("[data-search-drawer]")).toHaveCount(0);
  });

  test("what scrolls under a sheet's head stays inside its round corners", async ({ page }) => {
    await page.goto("/");
    await settled(page);
    // How far a scroller's rows, from `gutter` in, reach out past the corner
    // where it cuts them.
    const past = (sheet: string) =>
      page.locator(sheet).evaluate((popup) => {
        const scroller = popup.querySelector<HTMLElement>("[data-drawer-scroll]")!;
        const radius = Number.parseFloat(getComputedStyle(popup).borderTopLeftRadius);
        const gutter = 18;
        const corner = radius - Math.sqrt(radius ** 2 - Math.max(0, radius - gutter) ** 2);
        return corner - (scroller.getBoundingClientRect().top - popup.getBoundingClientRect().top);
      });
    expect(await past("[data-explorer-drawer]")).toBeLessThan(-0.5);
    // The head stands where it did: its foot 53px down, with the border.
    const foot = await page.locator("[data-explorer-drawer]").evaluate(
      (popup) => popup.querySelector("[data-list-head]")!.getBoundingClientRect().bottom - popup.getBoundingClientRect().top,
    );
    expect(foot).toBeCloseTo(53, 0);
    await page.locator("[data-dock-search]").tap();
    await expect(page.locator("[data-search-drawer][data-settled]")).toBeVisible();
    expect(await past("[data-search-drawer]")).toBeLessThan(-0.5);
  });

  test("the search lifts off the dock on a sheet of its own, and goes back down onto it", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // Tall enough for the map to show over the search and a keyboard.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await settled(page);
    const dock = page.locator("[data-dock-search]");
    const from = (await dock.boundingBox())!;
    // Its field as the sheet is first drawn.
    await page.evaluate(() => {
      const seen = window as unknown as { first?: number[] };
      const look = () => {
        const field = document.querySelector("[data-search-field]");
        if (!field) return requestAnimationFrame(look);
        const box = field.getBoundingClientRect();
        seen.first = [box.left, box.top];
        document.documentElement.dataset.caretFirst = getComputedStyle(field.querySelector("input")!).caretColor;
      };
      requestAnimationFrame(look);
    });
    await dock.tap();
    const search = page.getByRole("combobox", { name: "Søk etter prosjekt eller sted" });
    // Within the tap, for the keyboard to come up.
    await expect(search).toBeFocused();
    const first = await page.evaluate(() => (window as unknown as { first: number[] }).first);
    expect(Math.round(first[0])).toBe(Math.round(from.x));
    expect(first[1]).toBeLessThanOrEqual(from.y + 1);
    // Up where no keyboard covers it, and no higher: the map in sight above it.
    await expect(page.locator("[data-search-drawer][data-settled]")).toBeVisible();
    const sheetTop = async () => (await page.locator("[data-search-drawer]").boundingBox())!.y;
    const screen = page.viewportSize()!.height;
    expect(await sheetTop()).toBeCloseTo(screen - 336 - 288, 0);
    // By the keyboard's own height once it's up, and there still as it goes down.
    const keyboard = (height: number) =>
      page.evaluate((height) => {
        const view = window.visualViewport!;
        Object.defineProperty(view, "height", { configurable: true, value: window.innerHeight - height });
        view.dispatchEvent(new Event("resize"));
      }, height);
    await keyboard(280);
    await expect.poll(sheetTop).toBeCloseTo(screen - 280 - 288, 0);
    await keyboard(0);
    await page.waitForTimeout(600);
    expect(await sheetTop()).toBeCloseTo(screen - 280 - 288, 0);
    // Its caret, which iOS draws apart from the page, waits for it to rest.
    const none = "rgba(0, 0, 0, 0)";
    await expect(page.locator("html")).toHaveAttribute("data-caret-first", none);
    await expect(search).not.toHaveCSS("caret-color", none);
    // Swiped down, it closes, the list where it was.
    const top = await middleOf(page.locator("[data-search-drawer] [data-sheet-grip]"));
    await touchMove(page, top, { x: top.x, y: top.y + 420 });
    await expect(page.locator("[data-search-drawer]")).toHaveCount(0);
    await expect(search).toHaveCount(0);
    await expectDrawerHeight(page, 0.58);
    await expect(dock).toBeVisible();
    // Opened again it goes there at once, and a tap above it closes it, opening nothing.
    await dock.tap();
    await expect(page.locator("[data-search-drawer][data-settled]")).toBeVisible();
    expect(await sheetTop()).toBeCloseTo(screen - 280 - 288, 0);
    await page.touchscreen.tap(195, 60);
    await expect(page.locator("[data-search-drawer]")).toHaveCount(0);
    await expect(page.locator("[data-panel-drawer]")).toHaveCount(0);
    await expectDrawerHeight(page, 0.58);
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
    // Dragged off the screen, it goes back to the folded list.
    await dragOff(page, projectDrawer);
    await expect(page).toHaveURL(atList);
    await expect(projectDrawer).toBeHidden();
    await expectDrawerHeight(page, compact);
    // Folded, it stays at its top rather than scrolling to the project.
    await settled(page);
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
      .locator("[data-drawer-dock]")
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
      .locator("[data-drawer-dock]")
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
    const bar = page.locator("[data-drawer-dock]");

    // The logo, then the place at the line's end; the filters and the
    // order end the quick filters' row under it, past the chips, the
    // rows under that; the search stands in the dock over the list's foot.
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
    expect(barBox!.y).toBeGreaterThan(rowBox!.y);
    expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(viewport.height);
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

  test("the map's page doesn't wait for a project's code or its stylesheet", async ({ page }) => {
    // Named by the chunks vite.config.mts makes: a module the phone's drawers
    // and a project's page share can bring all of `post` into the first load.
    const html = await (await page.goto("/", { waitUntil: "commit" }))!.text();
    const asked = [...html.matchAll(/<link rel="(?:modulepreload|stylesheet)"[^>]*href="\/assets\/([^"]+)"/g)].map(([, name]) => name);
    // The page's own come first, then what it loads later, from the map's.
    const later = asked.findIndex((name) => name.startsWith("map-shell-"));
    expect(later, asked.join(" ")).toBeGreaterThan(0);
    const first = asked.slice(0, later);
    expect(first.some((name) => name.startsWith("phone-drawers-")), first.join(" ")).toBe(true);
    expect(first.filter((name) => name.startsWith("post"))).toEqual([]);
  });

  test("the page is live with the projects it shows, and says the rest are on their way", async ({ page }) => {
    let send = () => {};
    const sent = new Promise<void>((resolve) => (send = resolve));
    await page.route("**/api/projects?*", async (route) => {
      await sent;
      await route.continue();
    });
    await page.goto("/");
    const list = page.getByRole("region", { name: "Prosjektliste" });
    const cards = list.locator("[data-card-id]");
    await expect(cards).toHaveCount(16);
    // The list has room for them all, at 99px each.
    const room = (await list.locator("[data-list-rest]").evaluate((rest) => (rest as HTMLElement).offsetHeight)) / 99;
    expect(room).toBeGreaterThan(1);
    await page.locator("[data-dock-search]").tap();
    const search = page.getByRole("combobox", { name: "Søk etter prosjekt eller sted" });
    await search.fill("qqqq");
    const waiting = page.getByText("Henter prosjektene …").filter({ visible: true });
    await expect(waiting.first()).toBeVisible();
    await expect(page.getByText("Ingen treff").filter({ visible: true })).toHaveCount(0);
    send();
    await expect(page.getByText("Ingen treff").filter({ visible: true }).first()).toBeVisible();
    await expect(waiting).toHaveCount(0);
    await search.fill("");
    await page.keyboard.press("Escape");
    await wholeList(page);
    await expect(cards).toHaveCount(16 + room);
  });

  test("Les mer is there once the whole description is, though its box is as tall", async ({ page, request }) => {
    const moderator = await newModerator();
    const id = `test-project-les-mer-${crypto.randomUUID().slice(0, 8)}`;
    await createProject(
      request,
      apart(seedProjects[0], {
        id,
        title: `Les mer ${id.slice(-8)}`,
        // Without photos, three lines of it show.
        image: "",
        imageCredit: undefined,
        imageSource: undefined,
        updates: [],
        // Its first paragraph, all the list has of it, fills the three lines shown and no more.
        description: `Banen går gjennom dalen og over elva, og skal kortere og raskere fram til byen ved fjorden.\n\n${"Den bygges i to deler. ".repeat(30).trim()}`,
      }),
      moderator,
    );
    let come = () => {};
    const waits = new Promise<void>((resolve) => (come = resolve));
    await page.route(`**/api/projects/${id}*`, async (route) => {
      await waits;
      await route.continue();
    });
    await page.goto(`/?q=${encodeURIComponent(id.slice(-8))}`);
    await settled(page);
    await page.locator(`[data-card-id="${id}"] [data-card-link]`).first().click();
    const drawer = page.locator("[data-project-drawer]");
    const lesMer = drawer.getByRole("button", { name: "Les mer", exact: true });
    const intro = page.locator(`[id="intro-${id}"]`);
    const text = () => intro.evaluate((element) => element.textContent!.length);
    const tall = () => intro.evaluate((element) => Math.round(element.getBoundingClientRect().height));
    await expect(drawer).toBeVisible();
    await expectDrawerHeight(page, 0.58, "project");
    const [length, height] = [await text(), await tall()];
    await expect(lesMer).toHaveCount(0);
    come();
    await expect.poll(text).toBeGreaterThan(length);
    await expect(lesMer).toBeVisible();
    // Or its own change of size would have told of it.
    expect(await tall()).toBe(height);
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
    await drag(page, gripOf(drawer), 220);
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
    // From the list at the middle height, which stays so under the project.
    await expectDrawerHeight(page, 0.58);
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    const drawer = page.locator("[data-project-drawer]");
    await expectDrawerHeight(page, 0.58, "project");
    await expectDrawerHeight(page, 0.58);
    // A finger across the map above it folds it down to its header, the
    // title and its buttons, what's under it out of sight below, and
    // puts the list away under it; the project stays open.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await expect(listSheet(page)).toHaveCSS("opacity", "0");
    await expect(drawer.locator("[data-project-close]")).toBeInViewport();
    await expect
      .poll(() =>
        drawer
          .locator("[data-project-header]")
          .evaluate((element) => window.innerHeight - element.getBoundingClientRect().bottom),
      )
      // The folded sheet floats 8px over the bottom, its header's room inside it.
      .toBe(16);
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
    // A tap on it unfolds it.
    await drawer.locator("[data-project-header]").tap({ position: { x: 24, y: 24 } });
    await expectDrawerHeight(page, 0.58, "project");
    // Folded again, a flick down closes it, short as it is, and the list
    // comes back up at the middle height.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    const grip = await middleOf(gripOf(drawer));
    await touchMove(page, grip, { x: grip.x, y: viewport.height - 2 }, { steps: 3 });
    await expect(page).toHaveURL(atList);
    await expect(drawer).toBeHidden();
    await expect(listSheet(page)).toHaveCSS("opacity", "1");
    await expectDrawerHeight(page, 0.58);
  });

  test("a tap that opens a project from the map presses nothing in its sheet", async ({ page }) => {
    // The project in the middle of the screen, where its sheet comes up under the finger.
    await page.goto("/?kart=59.9100,10.7500,13");
    await foldList(page);
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    await expectDrawerHeight(page, 0.58, "project");
    // The tap's click comes after what it opened.
    await page.waitForTimeout(200);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page).toHaveURL(atProject);
    // And the next press is one: its photo opens.
    await page.locator("[data-project-drawer] [data-lead-gallery] img").first().tap();
    await expect(page.locator("dialog[open]")).toHaveCount(1);
  });

  test("a project opened by its link folds down to its title over the map it's on, a step at a time", async ({
    page,
  }) => {
    await page.goto(projectPath);
    await settled(page);
    const drawer = page.locator("[data-project-drawer]");
    const grip = gripOf(drawer);
    await expectDrawerHeight(page, 1, "project");
    await expect(drawer).toHaveAttribute("data-settled", "true");
    // A step down, the map behind it is on the project, the list out of the way.
    await swipeStep(page, drawer);
    await expectDrawerHeight(page, 0.58, "project");
    await expect(listSheet(page)).toHaveCSS("opacity", "0");
    const shape = page.locator(`[data-project-id="${project.id}"]`);
    await expect
      .poll(() =>
        shape.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return box.top > 0 && box.bottom < window.innerHeight * 0.42;
        }),
      )
      .toBe(true);
    // Another, and it's its title and buttons, though a photo leads it.
    await swipeStep(page, drawer);
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    const face = drawer.locator("[data-folded-face]");
    await expect(face).toHaveText(project.title);
    await expect(face).toHaveCSS("opacity", "1");
    await expect(page.locator("[data-project-close]")).toBeInViewport();
    // Its grip is a button too: a step up at a time, and from the top all the way down.
    await grip.tap();
    await expectDrawerHeight(page, 0.58, "project");
    await expect(face).toBeHidden();
    await grip.tap();
    await expectDrawerHeight(page, 1, "project");
    await grip.tap();
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await grip.tap();
    await expectDrawerHeight(page, 0.58, "project");
    // Dragged on past its header, off the screen, it closes in one go.
    await expect(drawer).toHaveAttribute("data-settled", "true");
    await dragOff(page, drawer);
    await expect(page).toHaveURL(atList);
    await expect(drawer).toBeHidden();
    await expect(listSheet(page)).toHaveCSS("opacity", "1");
    await expectDrawerHeight(page, 0.58);
  });

  test("a project opened from Lagret folds over the map, and Lagret comes back as it closes", async ({
    page,
    context,
    request,
  }) => {
    const person = await member({ username: uniqueName("fold") });
    await signIn(context, person);
    await mutation(request, "/api/community", { action: "save", projectId: project.id, saved: true }, person);
    await page.goto("/");
    await openSaved(page);
    const saved = page.locator('[data-panel-drawer="saved"]');
    const card = saved.locator(`[data-card-id="${project.id}"] [data-card-link]`).first();
    await card.click();
    const drawer = page.locator("[data-project-drawer]");
    await expectDrawerHeight(page, 1, "project");
    await expect(drawer).toHaveAttribute("data-settled", "true");
    await swipeStep(page, drawer);
    await expectDrawerHeight(page, 0.58, "project");
    // The map is what's behind it: a tap there folds it, where closing it
    // would bring Lagret over the map tapped on; folded, it stays.
    const under = page.locator("[data-slot=drawer-viewport]:has(> [data-panel-drawer=saved])");
    await expect(under).toHaveCSS("opacity", "0");
    await page.touchscreen.tap(20, 60);
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await page.touchscreen.tap(20, 60);
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await expect(page).toHaveURL(atProject);
    await page.locator("[data-project-close]").click();
    await expect(drawer).toBeHidden();
    await expect(under).toHaveCSS("opacity", "1");
    await expectDrawerHeight(page, 1, "saved");
    await expect(card).toBeFocused();
  });

  test("a project edited on a phone folds from its full height, and asks about unsaved edits there", async ({
    page,
    context,
  }) => {
    await signIn(context, await member({ username: uniqueName("fold") }));
    await page.goto(aboveDrawer);
    await pressOnMap(page, project.id);
    await expectDrawerHeight(page, 0.58, "project");
    const drawer = page.locator("[data-project-drawer]");
    await expect(drawer).toHaveAttribute("data-settled", "true");
    await swipeStep(page, drawer);
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    // Up from its header, as the dock that sends it is at its foot.
    await page.locator("[data-project-menu]").click();
    await page
      .getByRole("dialog", { name: "Handlinger" })
      .getByRole("button", { name: "Foreslå endring", exact: true })
      .click();
    await expectDrawerHeight(page, 1, "project");
    const dock = drawer.locator("[data-edit-dock]");
    await expect(dock).toBeInViewport();
    const title = drawer.locator("[data-project-header] textarea");
    await title.fill(`${project.title} øst`);
    // Folded in a step, the title let go of, and the keyboard with it.
    await drag(page, gripOf(drawer), 300);
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await expect(title).not.toBeFocused();
    // Swiped away with edits, it comes back up to ask.
    const grip = await middleOf(gripOf(drawer));
    await touchMove(page, grip, { x: grip.x, y: viewport.height - 2 }, { steps: 3 });
    await expectDrawerHeight(page, 1, "project");
    await expect(dock).toHaveAttribute("data-stage", "discard");
    await dock.getByRole("button", { name: "Forkast" }).click();
    await expect(dock).toHaveCount(0);
    await expect(page).toHaveURL(atProject);
  });

  test("every other panel folds to its header too, over the map alone, and comes back up", async ({ page, context }) => {
    await signIn(context, await member({ username: uniqueName("fold") }));
    const drawerOf = (name: string) => page.locator(`[data-panel-drawer="${name}"]`);
    /** Down a step at a time to its header, then by its grip back up. */
    const folds = async (name: string, title: string, steps: number) => {
      const drawer = drawerOf(name);
      await expect(drawer).toHaveAttribute("data-settled", "true");
      for (let step = 1; step <= steps; step++) {
        await drag(page, gripOf(drawer), step === steps && steps === 1 ? 460 : 200);
        await expect(drawer).toHaveAttribute("data-snap", step === steps ? "folded" : "partial");
      }
      await expect(drawer.getByRole("heading", { name: title, exact: true })).toBeInViewport();
      await expect(listSheet(page)).toHaveCSS("opacity", "0");
      // The map's controls come down with it, and a tap on the map leaves it.
      await expect(page.locator("[data-map-controls]")).toBeVisible();
      await page.touchscreen.tap(20, 60);
      await expect(drawer).toHaveAttribute("data-snap", "folded");
      await gripOf(drawer).tap();
      await expect(drawer).not.toHaveAttribute("data-snap", "folded");
    };
    await page.goto("/");
    await openSaved(page);
    await folds("saved", "Lagret", 2);
    // The map moved, it folds as a project does; back, the list is as it was.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(drawerOf("saved")).toHaveAttribute("data-snap", "folded");
    await page.goBack();
    await expect(drawerOf("saved")).toHaveCount(0);
    await expect(listSheet(page)).toHaveCSS("opacity", "1");
    await expectDrawerHeight(page, 0.58);
    // Opened again, it is at its full height.
    await openSaved(page);
    await expectDrawerHeight(page, 1, "saved");
    await page.goto("/sted/oslo");
    await folds("entry", "Oslo", 2);
  });

  test("a new project folds from its full height, and what's pressed on the map leaves its draft be", async ({ page, context }) => {
    await signIn(context, await member({ username: uniqueName("fold") }));
    await page.goto(aboveDrawer);
    await settled(page);
    await page.getByRole("button", { name: "Foreslå prosjekt" }).first().click();
    const drawer = page.locator('[data-panel-drawer="editor"]');
    await expect(drawer).toHaveAttribute("data-settled", "true");
    const title = drawer.locator("textarea").first();
    await title.fill("En ny tunnel");
    await drag(page, gripOf(drawer), 460);
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    // A project on the map isn't opened over it.
    await pressOnMap(page, project.id);
    await expect(page.locator("[data-project-drawer]")).toHaveCount(0);
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    // Closed from there, it comes back up to ask.
    await drawer.getByRole("button", { name: "Lukk", exact: true }).click();
    await expect(drawer).not.toHaveAttribute("data-snap", "folded");
    await expect(drawer.getByRole("button", { name: "Forkast" })).toBeInViewport();
    await expect(title).toHaveValue("En ny tunnel");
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
    // Grouped at this zoom, with no stand-in on the map: opened from the list, once the map's up, to have a view to go back to.
    await settled(page);
    await page.locator(`[data-card-id="${project.id}"] [data-card-link]`).dispatchEvent("click");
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

  test("a project larger than the map in sight zooms out till all of it shows, and back in on closing", async ({
    page,
    request,
  }) => {
    // A line some 20 km long, off by itself: one end to the other of it is
    // several screens at the zoom it's tapped at.
    const [lat, lng] = [66.2, 15.4];
    const long = apart(seedProjects[0], {
      id: uniqueName(),
      geometryType: "line",
      geometry: [
        [lat - 0.09, lng - 0.05],
        [lat, lng],
        [lat + 0.09, lng + 0.05],
      ],
      center: [lat, lng],
    });
    await createProject(request, long, await newModerator());
    // Its middle above the list.
    await page.goto(`/?kart=${lat - 0.01},${lng},13`);
    await expectDrawerHeight(page, 0.58);
    await settled(page);
    const kart = () => new URL(page.url()).searchParams.get("kart")!.split(",").map(Number);
    await expect.poll(() => kart()[2]).toBe(13);
    const before = kart();
    // The ends of the line on screen, from the view the address keeps.
    const ends = async () => {
      await settled(page);
      const [midLat, midLng, zoom] = kart();
      const scale = 256 * 2 ** zoom;
      const y = (at: number) => (0.5 - Math.asinh(Math.tan((at * Math.PI) / 180)) / (2 * Math.PI)) * scale;
      return [long.geometry[0], long.geometry[2]].map(([at, along]) => ({
        x: viewport.width / 2 + ((along - midLng) / 360) * scale,
        y: viewport.height / 2 + y(at) - y(midLat),
      }));
    };
    await pressOnMap(page, long.id);
    await expect(page).toHaveURL(new RegExp(await addressOf(long.id)));
    await expectDrawerHeight(page, 0.58, "project");
    await expect.poll(() => kart()[2]).toBeLessThan(13);
    for (const { x, y } of await ends()) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(viewport.width);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(viewport.height * 0.42);
    }
    // No further out than that takes: a step in, and it would be cut.
    const [south, north] = await ends();
    expect(south.y - north.y).toBeGreaterThan(70);
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(page).toHaveURL(atList);
    await expectDrawerHeight(page, 0.58);
    await expect.poll(kart).toEqual([expect.closeTo(before[0], 2), expect.closeTo(before[1], 2), 13]);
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
    await settled(page);
    const moved = await at();
    await page
      .getByRole("button", { name: "Lukk prosjekt", exact: true })
      .click();
    await expect(page).toHaveURL(atList);
    await expectDrawerHeight(page, compact);
    await settled(page);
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
    await settled(page);
    // Rows further down may have been drawn since.
    expect((await order()).slice(0, before.order.length)).toEqual(before.order);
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
      page.locator("[data-slot=drawer-viewport]:has([data-explorer-drawer]) > [data-dock-blur]"),
    ).toBeVisible();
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

  test("panning the map folds the list down from the middle height, and the credits back behind their button", async ({
    page,
  }) => {
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    // The page hydrates before the map's code has come.
    await expect(page.locator("[data-map-view]")).toBeVisible();
    const credits = page.locator("#map-credits");
    const toggle = page.getByRole("button", { name: "Kartkilder" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(credits).toBeHidden();
    await toggle.click();
    await expect(credits).toContainText("OpenStreetMap");
    // A finger across the map above the list, not on the list itself.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expectDrawerHeight(page, compact);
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

  test("a tap, then a press held and dragged down, zooms in; dragged up, out, around the map's middle", async ({
    page,
  }) => {
    // Out at sea, so the taps land on no project.
    await page.goto("/?kart=62.0000,3.0000,8");
    await expect(page.locator("[data-map-view]")).toBeVisible();
    const kart = () => new URL(page.url()).searchParams.get("kart")?.split(",") ?? [];
    const zoom = () => Number(kart()[2]);
    const session = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y = 0) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: 160, y, id: 0 }],
      });
    // Not waiting for each: a second press late is no double tap.
    const tapAndDrag = (from: number, to: number) =>
      Promise.all([
        touch("touchStart", from),
        touch("touchEnd"),
        touch("touchStart", from),
        ...Array.from({ length: 8 }, (_, step) => touch("touchMove", from + ((to - from) * (step + 1)) / 8)),
        touch("touchEnd"),
      ]);
    // A zoom step for every 128 pixels.
    await tapAndDrag(60, 188);
    await expect.poll(zoom).toBe(9);
    await tapAndDrag(200, 8);
    await expect.poll(zoom).toBe(7.5);
    // Pressed above the middle, it zoomed around the middle: the centre stayed put.
    expect(kart().slice(0, 2).map(Number)).toEqual([62, 3]);
    await session.detach();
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
    const completed = status.getByRole("option", { name: "Ferdigstilt", exact: true });
    await completed.tap();
    await expect(completed).toHaveAttribute("aria-selected", "true");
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
    // Scrolled down, a drag first scrolls the list back to its top
    // (past the picture of Norway, so a row is under the finger).
    await filters.getByRole("button", { name: /^Sted/ }).click();
    await expect(place).toBeVisible();
    await place.evaluate((element) => (element.scrollTop = 320));
    await drag(page, place.getByRole("option").nth(4), 60, {
      steps: 10,
      stepMs: 30,
    });
    await expect(place).toBeVisible();
    await expect.poll(() => place.evaluate((element) => element.scrollTop)).toBeLessThan(320);
    // Its handle drags it wherever the list is.
    await place.evaluate((element) => (element.scrollTop = 120));
    await drag(page, place.locator("[data-swipe-handle]"), 220, { steps: 8 });
    await expect(place).toBeHidden();
    await expect(
      filters.getByRole("button", { name: "Sted: Norge", exact: true }),
    ).toBeVisible();
  });

  test("a sheet sets off with everything where it stood, and slides on curves every compositor takes", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await settled(page);
    const drawer = page.locator("[data-explorer-drawer]");
    // Where the rows' titles, their rules and the place stand, from the card's sides.
    const stand = () =>
      drawer.evaluate((element) => {
        const card = element.parentElement!.getBoundingClientRect();
        const box = (at: Element | Range) => {
          const { left, right } = at.getBoundingClientRect();
          return [left - card.left, card.right - right];
        };
        // As it moves, the list's rules are drawn as lines in one box.
        const ruling = element.querySelector("[data-sheet-ruling]");
        const rows = [...element.querySelectorAll("[data-card-id]")].slice(0, 3);
        return rows.flatMap((row, index) => {
          const title = document.createRange();
          title.selectNodeContents(row.querySelector("[data-card-link]")!);
          const own = row.querySelector("[data-sheet-rule]")!;
          if (ruling && getComputedStyle(own).visibility !== "hidden") throw new Error("a rule drawn twice");
          const rule = ruling ? ruling.children[index] : own;
          // Under its row, whichever draws it.
          const under = rule.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom;
          return [box(title)[0], ...box(rule), under];
        }).concat(box(element.querySelector("[data-list-head] [aria-haspopup=listbox]")!)[1]);
      });
    const moving = () =>
      drawer.evaluate((element) =>
        element.parentElement!
          .getAnimations({ subtree: true })
          .filter((animation) => !(animation instanceof CSSTransition || animation instanceof CSSAnimation))
          .map((animation) => String(animation.effect!.getTiming().easing)),
      );
    const rest = await stand();
    const from = await middleOf(drawer.locator("[data-list-head]"));
    let held: number[] = [];
    let moved: string[] = [];
    await touchMove(page, from, { x: from.x, y: from.y - 150 }, {
      before: async () => {
        held = await stand();
        moved = await moving();
      },
    });
    // Its gutters hold all the way, but for what a pixel's fractions make.
    held.forEach((place, index) => expect(Math.abs(place - rest[index])).toBeLessThan(1));
    // What moves alike moves as one: the rows aren't each moved apart.
    expect(moved.length).toBeGreaterThan(1);
    expect(moved.length).toBeLessThan(45);
    // Let go, on a cubic curve: Safari's compositor runs no `linear()`.
    for (const easing of await moving()) expect(easing).toMatch(/^(linear|cubic-bezier\(.*\))$/);
    await expectDrawerHeight(page, 1);
    await expect.poll(moving).toEqual([]);
    await expect(drawer.locator("[data-sheet-ruling]")).toHaveCount(0);
  });

  test("a sheet's bottom blur keeps to its edge and off its head, on every frame", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await settled(page);
    /** The worst of each frame while `run` moves the sheet, in px. */
    const worst = async (drawer: "explorer" | "project", run: () => Promise<void>) => {
      await page.evaluate((selector) => {
        const seen = { off: 0, over: 0, jump: 0, frames: 0, shown: 0, on: true };
        let before: { blur: number; sheet: number } | null = null;
        Object.assign(window, { blurSeen: seen });
        const look = () => {
          const popup = document.querySelector(selector);
          const viewport = popup?.parentElement;
          const blur = viewport?.querySelector("[data-edge-blur=bottom]");
          if (popup && viewport && blur?.checkVisibility({ visibilityProperty: true })) {
            const box = blur.getBoundingClientRect();
            const edge = Math.min(window.innerHeight, viewport.getBoundingClientRect().bottom);
            const head = popup.querySelector("[data-list-header], [data-project-header]")!.getBoundingClientRect();
            if (box.top < edge - 1) {
              seen.shown++;
              seen.off = Math.max(seen.off, edge - box.bottom);
              seen.over = Math.max(seen.over, Math.min(head.bottom, edge) - box.top);
              // Moved from one frame to the next, though its sheet stood still.
              const sheet = popup.getBoundingClientRect().top;
              if (before && Math.abs(sheet - before.sheet) < 0.5) seen.jump = Math.max(seen.jump, Math.abs(box.top - before.blur));
              before = { blur: box.top, sheet };
            }
          }
          seen.frames++;
          if (seen.on) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }, `[data-${drawer}-drawer]`);
      await run();
      return page.evaluate(() => {
        const { blurSeen } = window as unknown as { blurSeen: Record<"off" | "over" | "jump" | "frames" | "shown", number> & { on: boolean } };
        blurSeen.on = false;
        return blurSeen;
      });
    };
    const check = async (drawer: "explorer" | "project", dy: number, height: number | typeof compact) => {
      const grip = page.locator(`[data-${drawer}-drawer] > :is([aria-hidden], button, div):has(.cursor-grab)`).first();
      const { off, over, jump, shown } = await worst(drawer, async () => {
        await drag(page, grip, dy);
        await expectDrawerHeight(page, height, drawer);
        // At rest: a touch on a grip still sliding away would miss it.
        await expect
          .poll(() => page.locator(`[data-${drawer}-drawer]`).evaluate((popup) => popup.getAnimations().length))
          .toBe(0);
        // Settled, laid out as it rests; and its next change of shape measured from there.
        await page.waitForTimeout(700);
      });
      expect(jump, "moved as its sheet settled").toBeLessThanOrEqual(1.5);
      expect(shown, "it shows on the way").toBeGreaterThan(0);
      expect(off, "off the sheet's edge").toBeLessThanOrEqual(1);
      expect(over, "over the sheet's head").toBeLessThanOrEqual(1);
    };
    const blur = page.locator("[data-slot=drawer-viewport]:has(> [data-explorer-drawer]) [data-edge-blur=bottom]");
    // The list's stays under its dock, but for folded to it.
    await check("explorer", -200, 1);
    await expect(blur).toBeVisible();
    await check("explorer", 200, 0.58);
    await expect(blur).toBeVisible();
    await check("explorer", 200, compact);
    await expect(blur).toBeHidden();
    await check("explorer", -200, 0.58);
    // A project's rides on its sheet, which goes at another pace let go.
    await page.locator("[data-explorer-drawer] [data-card-link]").first().click();
    await expectDrawerHeight(page, 0.58, "project");
    await settled(page);
    await check("project", -200, 1);
    await check("project", 200, 0.58);
  });

  test("what a scrolled sheet shows stands still once the sheet has settled", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await settled(page);
    /** The most anything read moves in its sheet from the frame that stops till it is left be, in px. */
    const moved = async (drawer: "explorer" | "project", dy: number, height: number) => {
      await page.evaluate((selector) => {
        const seen: { top: number; places: Map<Element, number> }[] = [];
        Object.assign(window, { sheetSeen: seen, sheetWatched: true });
        const look = () => {
          const popup = document.querySelector(selector)!;
          const top = popup.getBoundingClientRect().top;
          const places = new Map<Element, number>();
          for (const element of popup.querySelectorAll("[data-drawer-scroll] :is(h2, h3, p, time, li a)")) {
            const box = element.getBoundingClientRect();
            if (box.height && box.top > top + 70 && box.top < window.innerHeight) places.set(element, box.top - top);
          }
          seen.push({ top, places });
          if ((window as unknown as { sheetWatched: boolean }).sheetWatched) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }, `[data-${drawer}-drawer]`);
      const grip = page.locator(`[data-${drawer}-drawer] > :is([aria-hidden], button, div):has(.cursor-grab)`).first();
      await drag(page, grip, dy);
      await expectDrawerHeight(page, height, drawer);
      await page.waitForTimeout(900);
      return page.evaluate(() => {
        const held = window as unknown as { sheetWatched: boolean; sheetSeen: { top: number; places: Map<Element, number> }[] };
        held.sheetWatched = false;
        const last = held.sheetSeen.at(-1)!;
        const stopped = held.sheetSeen.find(({ top }, index) => index > 3 && held.sheetSeen.slice(index).every((later) => Math.abs(later.top - top) < 0.3))!;
        return Math.max(0, ...[...stopped.places].map(([element, place]) => Math.abs((last.places.get(element) ?? place) - place)));
      });
    };
    const scrollTo = async (drawer: "explorer" | "project", share: number) => {
      await page
        .locator(`[data-${drawer}-drawer] [data-drawer-scroll]`)
        .evaluate((element, share) => element.scrollTo({ top: share * (element.scrollHeight - element.clientHeight) }), share);
      // Left be, as after reading.
      await page.waitForTimeout(700);
    };
    // Scrolled at its full height to text that wasn't in sight in the card.
    await page.locator("[data-explorer-drawer] [data-card-link]").filter({ hasText: project.title }).or(page.locator("[data-explorer-drawer]").getByRole("link", { name: new RegExp(project.title) })).first().click();
    await expectDrawerHeight(page, 0.58, "project");
    await settled(page);
    await moved("project", -200, 1);
    for (const share of [0.5, 1]) {
      await scrollTo("project", share);
      expect(await moved("project", 200, 0.58), `a project ${share} down, to the middle`).toBeLessThanOrEqual(1);
      expect(await moved("project", -200, 1), `a project ${share} down, to the top`).toBeLessThanOrEqual(1);
    }
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(page.locator("[data-project-drawer]")).toHaveCount(0);
    await expectDrawerHeight(page, 0.58);
    await scrollTo("explorer", 1);
    expect(await moved("explorer", -200, 1), "the list's end, to the top").toBeLessThanOrEqual(1);
    expect(await moved("explorer", 200, 0.58), "the list's end, to the middle").toBeLessThanOrEqual(1);
  });

  test("on its way up to full height, a sheet scrolls by a swipe on up, is caught by one down, and presses nothing", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await settled(page);
    const cdp = await context.newCDPSession(page);
    // Its slides at a fifth of their pace, for the next touch to come well within one.
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.2 });
    const drawer = page.locator("[data-explorer-drawer]");
    const list = drawer.locator("[data-drawer-scroll]");
    const x = viewport.width / 2;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x, y }] });
    const swipe = async (from: number, to: number) => {
      await touch("touchStart", from);
      for (let step = 1; step <= 8; step++) await touch("touchMove", from + ((to - from) * step) / 8);
      await touch("touchEnd");
    };
    const top = () => drawer.evaluate((sheet) => sheet.getBoundingClientRect().top);
    const rising = async () => {
      await swipe(480, 300);
      const at = await top();
      expect(at).toBeGreaterThan(overList + 20);
    };

    await rising();
    await touch("touchStart", 420);
    await touch("touchEnd");
    await expectDrawerHeight(page, 1);
    await expect(page.locator("[data-project-drawer]")).toHaveCount(0);
    await page.getByRole("button", { name: "Vis mer av kartet", exact: true }).click();
    await page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }).click();
    await expectDrawerHeight(page, 0.58);

    await rising();
    await swipe(330, 540);
    await expectDrawerHeight(page, 0.58);
    expect(await list.evaluate((element) => element.scrollTop)).toBe(0);
    await page.waitForTimeout(1500);

    await rising();
    await swipe(480, 300);
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
    await expectDrawerHeight(page, 1);
  });

  test("nothing over a sheet's scroll takes a layer for its slide alone", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await settled(page);
    const cdp = await context.newCDPSession(page);
    const x = viewport.width / 2;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x, y }] });
    await touch("touchStart", 480);
    for (const y of [460, 430, 400, 370, 340]) await touch("touchMove", y);
    const drawer = page.locator("[data-explorer-drawer]");
    await expect(drawer.locator("..")).toHaveAttribute("data-sheet-moving");
    // Dropped as it lands, Safari moves the scroll in it to another, and a flick
    // still going stops. (The drawer's viewport is fixed: a layer always.)
    const over = await drawer.evaluate((sheet) => {
      const list = sheet.querySelector("[data-drawer-scroll]")!;
      return sheet
        .getAnimations({ subtree: true })
        .map((animation) => (animation.effect as KeyframeEffect).target!)
        .filter((element) => element.contains(list))
        .map((element) => [element.getAttributeNames().find((name) => name.startsWith("data-")), getComputedStyle(element).willChange]);
    });
    await touch("touchEnd");
    expect(over.length).toBeGreaterThan(0);
    for (const [name, willChange] of over) expect(willChange, name).toContain("transform");
  });

  test("a flick through the list isn't cut short by its sheet measuring itself", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await settled(page);
    await page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }).click();
    await expectDrawerHeight(page, 1);
    // Scrolled on for longer than it waits to measure, the page hearing
    // nothing of it, as one kept busy doesn't: laid out only once it is still.
    const laidOut = await page.locator("[data-explorer-drawer]").evaluate(async (sheet) => {
      const list = sheet.querySelector("[data-drawer-scroll]")!;
      const deaf = (event: Event) => event.stopImmediatePropagation();
      window.addEventListener("scroll", deaf, { capture: true });
      let times = 0;
      new MutationObserver((records) => (times += records.length)).observe(sheet.parentElement!, {
        attributes: true,
        attributeFilter: ["data-sheet-shape"],
      });
      const frame = () => new Promise(requestAnimationFrame);
      while (sheet.parentElement!.hasAttribute("data-sheet-moving")) await frame();
      times = 0;
      const start = performance.now();
      while (performance.now() - start < 1600) {
        list.scrollTop += 6;
        await frame();
      }
      const during = times;
      window.removeEventListener("scroll", deaf, { capture: true });
      while (times === during && performance.now() - start < 6000) await frame();
      return { during, after: times - during };
    });
    expect(laidOut.during).toBe(0);
    // And it does measure, for this to say anything.
    expect(laidOut.after).toBeGreaterThan(0);
  });

  test("a pull goes from the list's scroll on to its sheet, and a quick one after a scroll waits for nothing", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }).click();
    await expectDrawerHeight(page, 1);
    await settled(page);
    const cdp = await context.newCDPSession(page);
    const drawer = page.locator("[data-explorer-drawer]");
    const list = drawer.locator("[data-drawer-scroll]");
    const x = viewport.width / 2;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x, y }] });
    /** A pull down, each step drawn before the next, held at its end: where the sheet's top and the list's scroll were. */
    const pull = async (from: number, to: number) => {
      const steps: { top: number; scroll: number }[] = [];
      await touch("touchStart", from);
      for (let y = from + 20; y <= to; y += 20) {
        await touch("touchMove", y);
        steps.push(
          await drawer.evaluate(
            (sheet) =>
              new Promise<{ top: number; scroll: number }>((resolve) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() =>
                    resolve({
                      top: sheet.getBoundingClientRect().top,
                      scroll: sheet.querySelector("[data-drawer-scroll]")!.scrollTop,
                    }),
                  ),
                ),
              ),
          ),
        );
      }
      return steps;
    };
    const scrollTo = (top: number) => list.evaluate((element, top) => element.scrollTo({ top }), top);
    // Measured at its top, as it rests.
    await page.waitForTimeout(800);
    // Scrolled away and back, and swiped before it has rested: laid out again by nothing.
    await scrollTo(700);
    await page.waitForTimeout(100);
    await scrollTo(0);
    await page.evaluate(() => {
      const viewport = document.querySelector("[data-explorer-drawer]")!.parentElement!;
      const root = document.documentElement;
      root.dataset.laidOut = "0";
      new MutationObserver((records) => {
        root.dataset.laidOut = String(Number(root.dataset.laidOut) + records.length);
      }).observe(viewport, { attributes: true, attributeFilter: ["data-sheet-shape"] });
    });
    const quick = await pull(160, 260);
    expect(quick.at(-1)!.top).toBeGreaterThan(overList + 50);
    expect(await page.locator("html").getAttribute("data-laid-out")).toBe("0");
    for (let y = 240; y >= 160; y -= 20) await touch("touchMove", y);
    await touch("touchEnd");
    await expectDrawerHeight(page, 1);

    // A little scrolled: the same pull scrolls it to its top, then moves the sheet by what is left of it.
    await page.waitForTimeout(800);
    await scrollTo(60);
    await page.waitForTimeout(200);
    const on = await pull(160, 460);
    expect(on.at(-1)!.scroll).toBe(0);
    expect(on.at(-1)!.top).toBeGreaterThan(overList + 100);
    const jump = Math.max(...on.slice(1).map(({ top }, index) => Math.abs(top - on[index].top)));
    expect(jump, "never past the finger").toBeLessThanOrEqual(21);
    await touch("touchEnd");
    await expectDrawerHeight(page, 0.58);

    // From farther down it only scrolls.
    await page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }).click();
    await expectDrawerHeight(page, 1);
    await page.waitForTimeout(800);
    await scrollTo(250);
    await page.waitForTimeout(200);
    const far = await pull(120, 480);
    await touch("touchEnd");
    expect(far.at(-1)!.scroll).toBe(0);
    expect(Math.max(...far.map(({ top }) => top))).toBeLessThanOrEqual(overList + 1);
    await expectDrawerHeight(page, 1);
  });

  test("a sheet swiped away slides off from under the finger", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await settled(page);
    await page.locator("[data-dock-search]").tap();
    await expect(page.locator("[data-search-drawer]")).toHaveAttribute("data-settled", "true");
    // Where it is drawn as it's let go: still where the finger left it, not gone.
    await page.evaluate(() => {
      const sheet = document.querySelector<HTMLElement>("[data-search-drawer]")!;
      new MutationObserver((_, observer) => {
        if (!sheet.hasAttribute("data-ending-style")) return;
        observer.disconnect();
        requestAnimationFrame(() => {
          document.documentElement.dataset.leftFrom = String(sheet.getBoundingClientRect().top / window.innerHeight);
        });
      }).observe(sheet, { attributes: true, attributeFilter: ["data-ending-style"] });
    });
    const top = await middleOf(page.locator("[data-search-drawer] [data-sheet-grip]"));
    await touchMove(page, top, { x: top.x, y: top.y + 380 });
    await expect(page.locator("[data-search-drawer]")).toHaveCount(0);
    const left = Number(await page.locator("html").getAttribute("data-left-from"));
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(0.95);
  });

  test("a menu closed as it opens turns back from where it is", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    await page.getByRole("button", { name: "Innstillinger", exact: true }).click();
    const panel = page.locator("[data-action-sheet] > div");
    // Held a little way in.
    const drawn = await panel.evaluate((element) => {
      const animate = element.animate.bind(element);
      element.animate = (frames, options) => {
        document.documentElement.dataset.leaves = String((frames as Keyframe[])[0].transform);
        return animate(frames, options);
      };
      const [coming] = element.getAnimations();
      coming.pause();
      coming.currentTime = 60;
      return new DOMMatrixReadOnly(getComputedStyle(element).transform).m42;
    });
    expect(drawn).toBeGreaterThan(20);
    await page.keyboard.press("Escape");
    const leaves = page.locator("html");
    await expect(leaves).toHaveAttribute("data-leaves", /^translateY/);
    const from = (await leaves.getAttribute("data-leaves"))!.replace("translateY(", "");
    expect(Number.parseFloat(from)).toBeCloseTo(drawn, 0);
    await expect(panel).toHaveCount(0);
  });

  test("a category opens in the filters' sheet without laying it out on the way", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await filtersButton(page).click();
    const sheet = page.locator("[data-fold-sheet]");
    await expect(sheet).toBeVisible();
    await sheet.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    const group = sheet.locator("[data-category-group]").first();
    /** Presses the category, and how tall the sheet is laid out at once, by what it moves. */
    const press = () =>
      group.evaluate(async (element) => {
        element.querySelector<HTMLElement>("[role=option]")!.click();
        // React commits a scripted press once it's over, before the next frame.
        await null;
        const box = element.closest<HTMLElement>("[data-fold-sheet]")!;
        const moves = box.getAnimations({ subtree: true }).filter((animation) => animation.id === "category-fold");
        const properties = moves.flatMap((animation) =>
          (animation.effect as KeyframeEffect).getKeyframes().flatMap((frame) => Object.keys(frame)),
        );
        return { height: box.offsetHeight, properties: [...new Set(properties)] };
      });
    const rest = await sheet.evaluate((element: HTMLElement) => element.offsetHeight);
    const moved = ["computedOffset", "composite", "easing", "offset", "opacity", "transform"];
    const opened = await press();
    expect(opened.height).toBeGreaterThan(rest + 40);
    expect(moved).toEqual(expect.arrayContaining(opened.properties));
    expect(opened.properties).toContain("transform");
    await expect(group.getByRole("option", { name: "Alle", exact: true })).toBeVisible();
    // Closed again midway, and nothing of the motion left once it's over.
    const closed = await press();
    expect(closed.height).toBe(rest);
    await expect(sheet.locator("[style*=position]")).toHaveCount(0);
    await expect(group.getByRole("option", { name: "Alle", exact: true })).toBeHidden();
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
    // Norway on a row of its own, then side by side, Oslo and Bergen.
    expect((await box("Norge")).width).toBeGreaterThan(300);
    for (const [left, right] of [["Oslo", "Bergen"], ["Trondheim", "Stavanger"]]) {
      const [a, b] = [await box(left), await box(right)];
      expect(Math.round(a.y)).toBe(Math.round(b.y));
      expect(b.x).toBeGreaterThan(a.x + a.width - 1);
    }
    await expect(place.getByRole("group", { name: "Byer", exact: true })).toBeVisible();
    await expect(place.getByRole("group", { name: "Fylker", exact: true })).toBeAttached();
    // Atop them Norway drawn small: a tap on a county goes there.
    await place.locator('[data-county="Vestland"]').tap();
    await expect(place).toBeHidden();
    await expect(page.getByRole("button", { name: "Sted: Vestland", exact: true })).toBeVisible();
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
    // Titled as the sort sheet is, it opens on every choice: a chip for
    // each status, a row for each main category.
    await expect(sheet.locator("[data-slot=filter-title]")).toHaveText(
      "Filtrer prosjekter",
    );
    // The filters' sheet holds no search: that's the bar's, over the map.
    await expect(sheet.getByRole("textbox")).toHaveCount(0);
    const status = sheet.getByRole("listbox", {
      name: "Prosjektstatus",
      exact: true,
    });
    const categories = sheet.getByRole("listbox", { name: "Kategori", exact: true });
    await expectMenuFits(status);
    await expectMenuFits(categories);
    await expect(status.getByRole("option")).toHaveText([
      "Alle",
      "Foreslått",
      "Planlegges",
      "Under bygging",
      "Ferdigstilt",
    ].map((label) => new RegExp(`^${label}`)));
    await expect(status.getByRole("option", { selected: true })).toHaveAccessibleName("Alle");
    await shot(page, "mobile-status-sheet");
    // As the quick filters: pressed, a status shows alone.
    const completed = status.getByRole("option", { name: "Ferdigstilt", exact: true });
    await completed.click();
    await expect(status.getByRole("option", { selected: true })).toHaveCount(1);
    await expect(completed).toHaveAttribute("aria-selected", "true");
    await sheet
      .getByRole("option", { name: project.categories[0], exact: true })
      .click();
    await expect(
      sheet.getByRole("option", { name: project.categories[0], exact: true }),
    ).toHaveAttribute("aria-selected", "true");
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
    await expect(categories.getByRole("option", { selected: true })).toHaveCount(0);
    await expect(status.getByRole("option", { selected: true })).toHaveAccessibleName("Alle");
    await expect(sheet).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(filterButton).not.toHaveAttribute("data-active");
    await swipeDown(
      page,
      page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }),
    );
    await expectDrawerHeight(page, compactHeight / viewport.height);
    const dock = page.locator("[data-dock-search]");
    const search = page.getByRole("combobox", { name: "Søk etter prosjekt eller sted" });
    const results = page.getByRole("listbox", { name: "Søkeforslag", exact: true });
    // It opens over the list, which stays folded: empty, the places to go to.
    await dock.click();
    await expect(search).toBeFocused();
    await expectDrawerHeight(page, compactHeight / viewport.height);
    await expect(results.getByRole("option", { name: /^Nær meg/ })).toBeVisible();
    await expect(results.getByRole("option", { name: /^Oslo/ })).toBeVisible();
    await shot(page, "mobile-search-open");
    // More than fits scrolls under the field.
    await search.fill("os");
    await expect
      .poll(() =>
        page
          .locator("[data-search-drawer] [data-drawer-scroll]")
          .evaluate((element) => element.scrollHeight - element.clientHeight),
      )
      .toBeGreaterThan(0);
    await search.fill("Ingen slike prosjekter");
    await expect(results.getByRole("option")).toHaveCount(0);
    await expect(results).toContainText("Ingen treff");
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
    await dock.click();
    await search.fill(project.title);
    await expect(results.locator("[data-search-project]").first()).toHaveAttribute(
      "data-search-project",
      project.id,
    );
    await search.press("Enter");
    await expect(search).toHaveCount(0);
    await expect(page).not.toHaveURL(atProject);
    // The dock says what the list shows.
    await expect(dock).toHaveText(project.title);
    await expect(filterButton).not.toHaveAttribute("data-active");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue(project.title);
    // ✕ empties the field, which stays; "Avbryt" closes it.
    const searchSheet = page.locator("[data-search-drawer]");
    await searchSheet.getByRole("button", { name: "Tøm søk", exact: true }).click();
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect(results).toBeVisible();
    await searchSheet.getByRole("button", { name: "Avbryt", exact: true }).click();
    await expect(results).toBeHidden();
    await expect(dock).toHaveText(/^Søk/);
    // And the dock's ✕ empties a search without opening it.
    await dock.click();
    await search.fill("bybanen");
    await search.press("Enter");
    await expect(dock).toHaveText("bybanen");
    await page.locator("[data-drawer-dock]").getByRole("button", { name: "Tøm søk", exact: true }).click();
    await expect(dock).toHaveText(/^Søk/);
    await expect(search).toHaveCount(0);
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
    await settled(page);
    // Its rows still, too, as they move to what the map shows.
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
    // Off at first; its button brings the rail up along the map's foot, and puts it away.
    const mode = page.getByRole("button", { name: "Tidsreise", exact: true });
    const rail = page.locator("[data-time-rail] [data-time-travel-bar]");
    await expect(mode).toHaveAttribute("aria-pressed", "false");
    await expect(rail).toHaveCount(0);
    await mode.click();
    await expect(rail).toBeVisible();
    await mode.click();
    await expect(rail).toHaveCount(0);
    await mode.click();
    await expect(mode).toHaveAttribute("aria-pressed", "true");
    const transit = page.getByRole("button", { name: "Kollektivtransport", exact: true });
    const bar = page.getByRole("group", { name: "Tidsreise" });
    const slider = bar.getByRole("slider", { name: "År" });
    // It stands at today, with every project as it is, and says nothing of it.
    await expect(bar.locator("[data-year]")).toHaveText("I dag");
    await expect(slider).toHaveAttribute("aria-valuetext", String(now));
    await expect(page.locator("[data-year-count]")).toHaveCount(0);
    expect(year()).toBeNull();
    const park = page.locator('[data-card-id="middelalderparken"]');
    await expect(park).toContainText("Ferdigstilt");

    // Rewound past when it was there, the park leaves the list and the map.
    await slider.focus();
    await page.keyboard.press("Home");
    await expect(bar.locator("[data-year]")).toHaveText("1854");
    await expect.poll(year).toBe("1854");
    // The count says how many there were then, the year said once.
    await expect(page.locator("[data-year-count]")).toHaveAttribute("aria-label", / i 1854$/);
    await expect(page.locator("[data-year-count]")).not.toContainText("1854");
    // What there was: the first railway, opened that year.
    const network = page.getByRole("region", { name: "Banenettet i 1854" });
    await expect(network.getByRole("button", { name: /^Hovedbanen\s*Åpnet/ })).toBeVisible();
    // A year at a time by the arrows, ten by the page keys.
    await page.keyboard.press("PageUp");
    await page.keyboard.press("ArrowLeft");
    await expect(bar.locator("[data-year]")).toHaveText("1863");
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

    // "I dag" on the rail goes back to it, each project as it stands.
    await bar.locator("[data-year-back]").click();
    await expect(bar.locator("[data-year]")).toHaveText("I dag");
    await expect.poll(year).toBeNull();
    await expect(quay).toContainText("Planlegges");

    // Bringing the network forward puts the rail away, and the map back at today: another year has no timetable.
    await slider.focus();
    await page.keyboard.press("End");
    await expect(page.locator("[data-year-count]")).toHaveCount(1);
    await transit.click();
    await expect(transit).toHaveAttribute("aria-pressed", "true");
    await expect(rail).toHaveCount(0);
    await expect(mode).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("[data-year-count]")).toHaveCount(0);
    await expect.poll(year).toBeNull();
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
    // Its ✕ puts it away, and its button brings it back at today.
    await bar.getByRole("button", { name: "Slå av tidsreise", exact: true }).tap();
    await expect(bar).toHaveCount(0);
    await page.getByRole("button", { name: "Tidsreise", exact: true }).tap();
    await expect(row.locator("[data-year]")).toHaveText("I dag");
    await context.close();
  });

  test("the list holds the place the map is in, whatever of it is in view, and stays as the map moves", async ({
    page,
  }) => {
    const ids = () =>
      listRegion(page)
        .locator("[data-card-id]")
        .evaluateAll((cards) => cards.map((card) => card.getAttribute("data-card-id")));
    const place = page
      .getByRole("region", { name: "Filtrer prosjekter", exact: true })
      .getByRole("button", { name: "Sted: Oslo", exact: true });
    // Zoomed in on central Oslo: all of Oslo's projects, not those in view.
    await page.goto("/?kart=59.9100,10.7500,14");
    await expect(place).toBeVisible();
    await expect.poll(async () => (await ids()).length).toBeGreaterThan(1);
    await settled(page);
    const oslo = await ids();
    // In words, to a screen reader alone: so many in the place. No row shows
    // it, nor a way out to the place.
    const count = page.getByRole("status", { name: /^\d+ prosjekter?$/ });
    await expect(count).toHaveText(/^\d+ prosjekter?$/);
    await expect(
      count.locator("xpath=ancestor::div[contains(@class, 'sr-only')]"),
    ).toHaveCount(1);
    await expect(page.locator("[data-list-count]")).toHaveCount(0);
    await expect(page.locator("[data-in-place]")).toHaveCount(0);
    // Panned within Oslo: the same rows, in the same order.
    const before = mapParam(page);
    const view = (await page.locator("[data-map-view]").boundingBox())!;
    await dragMap(page, { x: view.x + view.width - 200, y: view.y + 300 }, { x: -200, y: 150 });
    await expect.poll(() => mapParam(page)).not.toBe(before);
    await settled(page);
    expect(await ids()).toEqual(oslo);
    // Zoomed in where no project is, still in Oslo: the same again.
    await page.goto("/?kart=59.9900,10.8600,16");
    await expect(place).toBeVisible();
    await expect.poll(ids).toEqual(oslo);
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
    // The search takes the bar's free width, from the logo to the place.
    const [logo, field, place] = await Promise.all([
      bar.getByRole("link", { name: "Planfri hjem", exact: true }).boundingBox(),
      page.locator("[data-search-field]").boundingBox(),
      bar.getByRole("button", { name: /^Sted: / }).boundingBox(),
    ]);
    expect(field!.x - (logo!.x + logo!.width)).toBeLessThanOrEqual(1);
    expect(place!.x - (field!.x + field!.width)).toBeLessThanOrEqual(12);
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
        .locator("[data-card-id]")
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

  // Skipped out of sight, a row clips what it draws to its own box, and Safari
  // has no `overflow-clip-margin` to let any of it past.
  test("a card holds its wash, rule and focus ring within its row", async ({ page }) => {
    await page.goto(oslo);
    await settled(page);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const row = page.locator(`[data-card-id="${project.id}"]`);
      await expect(row).toBeVisible();
      const room = await row.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const rule = element.querySelector("[data-sheet-rule]")!.getBoundingClientRect();
        // The insets of the wash and the link's reach, which carries the ring.
        const insets = [
          getComputedStyle(element, "::before"),
          getComputedStyle(element.querySelector("[data-card-link]")!, "::after"),
        ].flatMap(({ left, right, top, bottom }) => [left, right, top, bottom].map(Number.parseFloat));
        return {
          rule: Math.min(rule.left - box.left, box.right - rule.right, box.bottom - rule.bottom),
          reach: Math.min(...insets),
        };
      });
      expect(room.rule).toBeGreaterThanOrEqual(0);
      expect(room.reach).toBeGreaterThanOrEqual(2);
    }
  });

  test("the strip between two cards opens the card it hovers", async ({
    page,
  }) => {
    await page.goto(oslo);
    await settled(page);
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
    // Every status shows by default: "Alle", then a chip for each, led by
    // its dot, all there as the popover opens.
    const menu = await openFilter(page, "Status");
    const chip = (name: string) => menu.getByRole("option", { name, exact: true });
    await expect(menu).toHaveAttribute("aria-multiselectable", "true");
    await expect(menu.getByRole("option")).toHaveCount(5);
    await expect(menu.getByRole("option", { selected: true })).toHaveAccessibleName("Alle");
    await shot(page, "desktop-status-menu");
    // As the quick filters: pressed, a status shows alone; more add to it.
    await chip("Planlegges").click();
    await expect(page).toHaveURL(/status=planned/);
    await chip("Under bygging").click();
    await expect(menu.getByRole("option", { selected: true })).toHaveCount(2);
    await chip("Planlegges").click();
    await expect(menu.getByRole("option", { selected: true })).toHaveAccessibleName("Under bygging");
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
    // The last one shown, pressed, shows all again: no filter, the default.
    await chip("Under bygging").click();
    await expect(menu.getByRole("option", { selected: true })).toHaveAccessibleName("Alle");
    await expect(page).not.toHaveURL(/status=/);
    await expect(popoverReset).toHaveCount(0);
    // So does "Alle", and so does each of them pressed.
    await chip("Planlegges").click();
    await expect(page).toHaveURL(/status=/);
    await chip("Alle").click();
    await expect(page).not.toHaveURL(/status=/);
    for (const name of ["Foreslått", "Planlegges", "Under bygging", "Ferdigstilt"])
      await chip(name).click();
    await expect(menu.getByRole("option", { selected: true })).toHaveAccessibleName("Alle");
    await expect(page).not.toHaveURL(/status=/);
    // The reset undoes the filters and leaves the popover open.
    await chip("Planlegges").click();
    await expect(page).toHaveURL(/status=/);
    await popoverReset.click();
    await expect(menu.getByRole("option", { selected: true })).toHaveAccessibleName("Alle");
    await expect(page).not.toHaveURL(/status=/);
    await expect(popover).toBeVisible();
    await expect(popoverReset).toHaveCount(0);
    await expect(chip("Alle")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Nullstill filtre", exact: true }),
    ).toBeHidden();
  });

  test("status and category filters combine, sort, and survive a reload", async ({
    page,
  }) => {
    await page.goto("/");
    // No place filter: the map is the place.
    const filterButton = page.getByRole("button", {
      name: "Filtre",
      exact: true,
    });
    await expect(filterButton).not.toHaveAttribute("data-active");
    const status = await openFilter(page, "Status");
    await status.getByRole("option", { name: "Under bygging", exact: true }).click();
    await page.keyboard.press("Escape");
    // One filter set reads as set on the filter button.
    await expect(filterButton).toHaveAttribute("data-active", "true");
    // Main categories first; a chosen one opens its subcategories.
    const [main, sub] = project.categories;
    // Opened again, it offers the reset.
    await filterButton.click();
    await expect(
      page.locator("[data-filter-popover]").getByRole("button", {
        name: "Nullstill filtre",
        exact: true,
      }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    // The whole name: Byutvikling, not Byutviklingsområde.
    const optionName = (name: string) => new RegExp(`^${name}(?![\\p{L}])`, "u");
    const categoryMenu = await openFilter(page, "Kategori");
    // Every main category shows.
    for (const name of ["Samferdsel", "Byutvikling", "Annet"])
      await expect(
        categoryMenu.getByRole("option", { name: optionName(name) }),
      ).toBeVisible();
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
    const moderator = await newModerator();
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
      await createProject(request, project, moderator);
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

  test("the list follows the place the map is in, and search can frame matches outside it", async ({
    page,
  }) => {
    // A first visit opens on southern Norway, framed in what the sidebar
    // leaves in sight: the map's centre stands west of it.
    await page.goto("/");
    await expect.poll(() => mapParam(page)).toMatch(/^60\.\d+,\d+\.\d+,[56](\.5)?$/);
    await wholeList(page);
    await expect(card(page, "Nyhavna")).toBeVisible();
    await expect(card(page, project.title)).toBeVisible();
    // A shared view opens where it was shared, and narrows the list to its place.
    await page.goto(oslo);
    await wholeList(page);
    await expect(card(page, project.title)).toBeVisible();
    await expect(card(page, "Nyhavna")).toHaveCount(0);
    await page.getByRole("button", { name: "Zoom ut", exact: true }).click();
    // Around the middle of the map beside the list, so its own middle, further west, moves that way.
    await expect.poll(() => mapParam(page)).toMatch(/^59\.9\d*,10\.71\d*,12$/);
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
    await settled(page);
    await page.goto("/");
    await expect
      .poll(() => mapParam(page))
      .toMatch(/^59\.9\d+,10\.7[45]\d+,13$/);
  });

  test("hovering a card highlights its shape, with its tooltip over its middle while most of it is in sight; hovering a shape leaves the list be", async ({
    page,
  }) => {
    await page.goto(oslo);
    await settled(page);
    const tooltip = page.locator(".project-tooltip");
    const path = page.locator(`[data-project-id="${project.id}"]`);
    await card(page, project.title).hover();
    // An area fills deeper and its thin outline firms up, as a district's does.
    await expectLitUp(page, project.id);
    await expect(tooltip).toHaveCount(1);
    await expect(tooltip).toContainText(project.title);
    const shape = (await path.boundingBox())!;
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

    // The list stays put when a shape is hovered.
    const list = listRegion(page);
    const top = await list.evaluate((element) => element.scrollTop);
    await hoverOnMap(page, "regjeringskvartalet");
    await expect(page.locator(".project-tooltip", { hasText: "Nytt regjeringskvartal" })).toBeVisible();
    expect(await list.evaluate((element) => element.scrollTop)).toBe(top);

    // Dragged until only a sliver of the shape is left by the sidebar, its
    // card lights it up without a tooltip.
    const view = (await page.locator("[data-map-view]").boundingBox())!;
    await dragMap(
      page,
      { x: view.x + view.width - 60, y: view.y + view.height / 2 },
      { x: -(shape.x - view.x) - shape.width * 0.8, y: 0 },
    );
    await expect(tooltip).toHaveCount(0);
    await card(page, project.title).hover();
    await expectLitUp(page, project.id);
    await expect(tooltip).toHaveCount(0);
  });

  test("a project opened from the map closes back to the list scrolled as it was", async ({
    page,
  }) => {
    await page.goto(oslo);
    const list = listRegion(page);
    await settled(page);
    await list.evaluate((element) => (element.scrollTop = element.scrollHeight));
    const top = await list.evaluate((element) => element.scrollTop);
    // Its card is out of sight above.
    await expect(card(page, project.title)).not.toBeInViewport();
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(page).toHaveURL(atList);
    await settled(page);
    expect(await list.evaluate((element) => element.scrollTop)).toBe(top);
  });

  test("a shape's tooltip goes away while the map is dragged, and stays at the pointer as it's pressed", async ({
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
    await page.waitForTimeout(180);
    await page.mouse.up();
    await page.mouse.move(x - 58, y - 38);
    await expect(tooltip).toContainText(project.title);

    // Off the shape's middle, where a tooltip opened by focus would sit.
    await settled(page);
    const moved = (await shape.boundingBox())!;
    await page.mouse.move(moved.x + moved.width * 0.3, moved.y + moved.height * 0.6, { steps: 2 });
    await expect(tooltip).toContainText(project.title);
    const at = (await tooltip.boundingBox())!;
    await page.mouse.down();
    await expect(shape).toBeFocused();
    expect(await tooltip.boundingBox()).toEqual(at);
    await page.mouse.up();
    await expect(page).toHaveURL(atProject);
  });

  test("filtering draws only the shapes that come and go", async ({ page }) => {
    await page.goto(oslo);
    const kept = page.locator(`[data-project-id="${project.id}"]`);
    await expect(kept).toBeVisible();
    await kept.evaluate((element) => element.setAttribute("data-test-kept", ""));
    const shapes = page.locator("[data-map-stand-ins] [data-project-id]");
    const before = await shapes.count();
    await (await openFilter(page, "Status"))
      .getByRole("option", { name: /^Under bygging/ })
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
    await settled(page);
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
    const by = { x: -120, y: 80 };
    await dragMap(page, { x: view.x + view.width - 200, y: view.y + 200 }, by);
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

  test("a project closed after the map was moved leaves the map there", async ({
    page,
  }) => {
    await page.goto(oslo);
    await pressOnMap(page, project.id);
    await expect(page).toHaveURL(atProject);
    const map = page.locator("[data-map-view]");
    // Framed on the project, then dragged by hand.
    await settled(page);
    const framed = mapParam(page);
    const box = (await map.boundingBox())!;
    await page.mouse.move(box.x + box.width - 120, box.y + 120);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 320, box.y + 260, { steps: 10 });
    await page.mouse.up();
    await expect.poll(() => mapParam(page)).not.toBe(framed);
    await settled(page);
    const moved = mapParam(page);
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(page).toHaveURL(atList);
    // The URL takes the view back from the history entry once the step lands.
    await expect.poll(() => mapParam(page)).toBe(moved);
    await settled(page);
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

  test("however far out, an alignment is a line that opens it, never a dot", async ({
    page,
  }) => {
    const line = page.locator('[data-project-id="rogfast"]');
    const dot = page.locator('[data-project-dot="rogfast"]');
    await page.goto("/?kart=59.1200,5.5000,8");
    await expect(line).toBeVisible();
    await expect(dot).toHaveCount(0);
    await page.goto("/?kart=59.1200,5.5000,6");
    await expect(line).toBeVisible();
    await expect(dot).toHaveCount(0);
    // The map takes the pointer: its stand-in only says where the line is.
    await hoverOnMap(page, "rogfast");
    await expect(page.locator(".project-tooltip")).toContainText("E39 Rogfast");
    await pressOnMap(page, "rogfast");
    await expect(page).toHaveURL(/\/prosjekt\/e39-rogfast\?/);
  });

  test("zoomed out, an area shows as its dot alone, a smaller project sooner than a larger", async ({
    page,
  }) => {
    const shape = (id: string) => page.locator(`[data-project-id="${id}"]`);
    const dot = (id: string) => page.locator(`[data-project-dot="${id}"]`);
    await page.goto("/?kart=59.9100,10.7500,12.5");
    await expect(shape("bispevika-sor")).toBeVisible();
    await expect(dot("bispevika-sor")).toHaveCount(0);
    await expect(dot("oslo-horisont")).toBeVisible();
    await page.goto("/?kart=59.9100,10.7500,11");
    await expect(dot("bispevika-sor")).toBeVisible();
    await expect(shape("bispevika-sor")).toBeHidden();
    // A line is itself, however short.
    await expect(shape("akerselva")).toBeVisible();
    await expect(shape("fornebubanen")).toBeVisible();
    await dot("bispevika-sor").focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/prosjekt\/bispevika-sor\?/);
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
    const filterButton = page.getByRole("button", {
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
    await popover
      .getByRole("listbox", { name: "Prosjektstatus" })
      .getByRole("option", { name: "Ferdigstilt", exact: true })
      .click();
    await expect(page).toHaveURL(/status=completed(&|$)/);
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
    await page.goto(oslo);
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
    // The expanded view's photos come in a part of their own: once they're
    // in, the cards stay put under the pointer.
    await expect(listRegion(page).getByRole("group", { name: /^Bilder av / }).first()).toBeVisible();
    await settled(page);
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
    await settled(page);
    await wholeList(page);
    await expect(card(page, "Nyhavna")).toHaveCount(0);
    const id = await list.locator("[data-card-id]").last().getAttribute("data-card-id");
    const target = list.locator(`[data-card-id="${id}"]`);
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
    // Scrolled as it was: within a row, as a comment made meanwhile can add
    // a line to one, or take it off.
    await expect
      .poll(async () => Math.abs((await list.evaluate((element) => element.scrollTop)) - scrolled))
      .toBeLessThan(60);
    await expect(target).toBeInViewport();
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

  test("the map draws its own overview and streets, OpenStreetMap's map, and its own again", async ({ page }) => {
    const asked = await baseMapOn(page);
    await page.goto(oslo);
    const basemap = page.locator("[data-basemap]");
    await expect(basemap).toHaveAttribute("data-basemap", "idle");
    // A view in a link opens at the scale it always did: the address's zoom
    // is 256-pixel tiles' (as when the map was Leaflet), not MapLibre's.
    await expect(page.locator("[data-map-scale]")).toHaveText("500 m");
    expect(mapParam(page)).toMatch(/,13$/);
    // By its own renderer, not MapLibre, which stands in for it where it can't draw.
    expect(
      await page.locator("[data-map-view]").evaluate((element) => "ownMapForTests" in element),
    ).toBe(true);
    expect(asked.streets).toBeGreaterThan(0);
    expect(asked.osm).toBe(0);
    await page.getByRole("button", { name: "Kartlag", exact: true }).click();
    await page.getByRole("button", { name: "OpenStreetMap", exact: true }).click();
    await expect(basemap).toHaveAttribute("data-map-style", "osm");
    // It says so before the tiles are asked for: idle till then as it was.
    await expect.poll(() => asked.osm).toBeGreaterThan(0);
    await expect(basemap).toHaveAttribute("data-basemap", "idle");
    // The menu stays open while layers are compared.
    await page.getByRole("button", { name: "Oversiktskart", exact: true }).click();
    await expect(basemap).toHaveAttribute("data-map-style", "standard");
    await expect(basemap).toHaveAttribute("data-basemap", "idle");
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
    // Its slide over.
    await expect
      .poll(() => panel.evaluate((element) => element.getAnimations({ subtree: true }).length))
      .toBe(0);
    await settled(page);
    // The first entry is from before.
    expect(
      await page.evaluate(() => (window as unknown as { sizes: number[] }).sizes),
    ).toEqual([1280]);
  });
});

test.describe("the place menu", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("goes to Norway, then to cities and counties under their headings, none marked", async ({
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
    // Norway leads, under no heading.
    expect(labels[0]).toBe("Norge");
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
    expect(labels).toEqual(["Norge", ...cities, ...counties]);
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
    // All of Oslo in sight, it's back in its own spot, marked, and Norway
    // leads.
    await expect(trigger).toBeVisible();
    await trigger.click();
    await expect(menu.getByRole("option").first()).toHaveAttribute("data-label", "Norge");
    await expect(menu.locator('[data-label="Oslo"] [data-slot=choice-icon]')).toHaveCount(0);
    await expect(menu.locator('[data-label="Oslo"]')).toHaveAttribute("aria-current", "true");
  });

  test("draws Norway beside its list: each lights what the other points at, and a county pressed is gone to", async ({
    page,
  }) => {
    await page.goto("/?sted=Oslo");
    await settled(page);
    await page
      .getByRole("region", { name: "Filtrer prosjekter", exact: true })
      .getByRole("button", { name: "Sted: Oslo", exact: true })
      .click();
    const menu = page.getByRole("listbox", { name: "Sted", exact: true });
    const picture = page.locator("[data-place-picture]");
    // The place the map is in, until another is pointed at.
    await expect(picture.locator("[data-place-lit]")).toHaveAttribute("data-place-lit", "Oslo");
    await menu.getByRole("option", { name: "Bergen", exact: true }).hover();
    await expect(picture.locator("[data-place-lit]")).toHaveAttribute("data-place-lit", "Bergen");
    await expect(picture.locator("[data-city-lit]")).toHaveAttribute("data-city-lit", "Bergen");
    // A heading points at nothing, all the way between the rows on either side.
    const norway = (await menu.getByRole("option", { name: "Norge", exact: true }).boundingBox())!;
    const first = (await menu.getByRole("group", { name: "Byer", exact: true }).getByRole("option").first().boundingBox())!;
    for (const y of [norway.y + norway.height + 2, (norway.y + norway.height + first.y) / 2, first.y - 2]) {
      await menu.getByRole("option", { name: "Norge", exact: true }).hover();
      await expect(picture.locator("[data-place-lit]")).toHaveAttribute("data-place-lit", "Norge");
      await page.mouse.move(norway.x + 80, y);
      await expect(picture.locator("[data-place-lit]")).toHaveAttribute("data-place-lit", "Oslo");
      await expect(menu.locator("[role=option]:hover")).toHaveCount(0);
    }
    const vestland = picture.locator('[data-county="Vestland"]');
    await vestland.hover();
    await expect(vestland).toHaveAttribute("data-lit", "true");
    await expect(picture.locator("[data-status-count]").first()).toBeVisible();
    await vestland.click();
    await expect(menu).toBeHidden();
    await expect(page.getByRole("button", { name: "Sted: Vestland", exact: true })).toBeVisible();
  });

  test("the location arrow goes to where one is, filled there, closer in when pressed again, and says so when it can't", async ({
    page,
    context,
  }) => {
    await page.goto("/?sted=Bergen");
    await settled(page);
    const arrow = page.getByRole("button", { name: "Nær meg", exact: true });
    const at = () => (new URL(page.url()).searchParams.get("kart") ?? "").split(",").map(Number);
    await arrow.click();
    await expect(page.getByText("Fikk ikke tilgang til posisjonen din.")).toBeVisible();
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 59.913, longitude: 10.75 });
    await expect(arrow).not.toHaveAttribute("data-here");
    await arrow.click();
    await expect(page.locator("[data-position]")).toBeVisible();
    await expect(arrow).toHaveAttribute("data-here", "true");
    await expect.poll(() => at()[0]).toBeCloseTo(59.91, 1);
    const [, , zoom] = at();
    await arrow.click();
    await expect.poll(() => at()[2]).toBeGreaterThan(zoom);
    // Dragged away, it's an outline again.
    await page.mouse.move(900, 400);
    await page.mouse.down();
    await page.mouse.move(700, 300, { steps: 5 });
    await page.mouse.up();
    await expect(arrow).not.toHaveAttribute("data-here");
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
      // Oslo in the middle of the map beside the list, where the buttons zoom.
      await page.goto(
        "/?kart=59.9100,10.1900,9&status=proposed,planned,construction",
      );
      await wholeList(page);
      // Zoomed out over Oslo, the view names no place yet.
      await expect(place(page, "Norge")).toHaveText("Norge");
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
      await expect(place(page, "Norge")).toHaveText("Norge");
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
          const text = label.textContent;
          if (text === "Vestland")
            frames.push({
              text,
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
      const after = await read();
      // The new words show at once, without fading in. While the pill is
      // too narrow for them they're clipped at its edge, not ended in "…".
      expect(after.some((frame) => !frame.fits)).toBe(true);
      for (const frame of after) {
        expect(frame.fading).toBe(false);
        if (!frame.fits) expect(frame.overflow).toBe("clip");
      }
      expect(after.at(-1)).toMatchObject({ fits: true, overflow: "ellipsis" });
    });

    test("a linked place frames the map; another named late in a slow frame resizes its pill at once", async ({
      page,
    }) => {
      await page.goto("/?sted=Vestland");
      await expect.poll(() => latOf(page)).toBeCloseTo(60.9, 0);
      await expect(listed(page, "Bybanen til Åsane")).toBeVisible();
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
      // Folded, it stays folded: its head is out of reach there, but the
      // search goes to places too.
      await foldList(page);
      await page.locator("[data-dock-search]").click();
      await page.getByRole("combobox", { name: "Søk etter prosjekt eller sted" }).fill("Norge");
      await page.getByRole("listbox", { name: "Søkeforslag" }).getByRole("option", { name: /^Norge/ }).first().click();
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

    test("a map that comes while a sheet is open is as large as the screen, not as the page pushed back behind it", async ({
      page,
    }) => {
      let come = () => {};
      const opened = new Promise<void>((resolve) => (come = resolve));
      await page.route("**/assets/map-shell-*.js", async (route) => {
        await opened;
        await route.continue();
      });
      await page.goto("/");
      await page
        .locator("[data-explorer-drawer]")
        .getByRole("button", { name: "Sted: Norge", exact: true })
        .click();
      await expect(page.getByRole("listbox", { name: "Sted", exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-pushed");
      come();
      const map = page.locator("[data-map-canvas]");
      await expect(map).toBeAttached();
      await page.keyboard.press("Escape");
      await expect(page.locator("html")).not.toHaveAttribute("data-pushed");
      await expect
        .poll(() => map.evaluate((canvas) => [canvas.getBoundingClientRect().width, canvas.getBoundingClientRect().height].map(Math.round)))
        .toEqual([390, 844]);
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
    const moderator = await newModerator();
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

test.describe("map groups", () => {
  const area = seedProjects.find((item) => item.id === "regjeringskvartalet")!;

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

  // The filter button opens its popover.
  const filterButton = page.getByRole("button", {
    name: "Filtre",
    exact: true,
  });
  const popover = page.locator("[data-filter-popover]");
  await press(filterButton);
  await expect(popover).toBeVisible();
  await page.mouse.up();
  await expect(popover).toBeVisible();
  await press(filterButton);
  await expect(popover).toBeHidden();
  await page.mouse.up();
  await expect(popover).toBeHidden();

  // A card's save, in the expanded view, then the project's.
  await chooseView(page, "Utvidet");
  const card = page.locator(`[data-card-id="${project.id}"]`);
  // Its photos come in a part of their own, and push what's under them down.
  await expect(card.getByRole("group", { name: /^Bilder av / })).toBeVisible();
  await card.locator("[data-save]").scrollIntoViewIfNeeded();
  await settled(page);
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
    firstVisit: true,
  });

  test("welcomes at the top of the list until closed", async ({ page }) => {
    await page.goto("/");
    const welcome = page.locator("[data-welcome]");
    await expect(
      welcome.getByRole("heading", { name: "Hva som planlegges og bygges i Norge" }),
    ).toBeVisible();
    // It's the key to the map's colours.
    await expect(welcome.getByRole("listitem")).toHaveText([
      "Foreslått",
      "Planlegges",
      "Under bygging",
      "Ferdigstilt",
    ]);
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

test("what's pressed for the first time is there at once, its code having come ahead", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await settled(page);
  await page.locator("html[data-code-ahead]").waitFor();
  const fetched: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") fetched.push(request.url());
  });
  // No timer runs from here on. Suspended for its code, though that's in, it
  // would be shown 0.3 s after what stood in for it, by React's.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await page.getByRole("button", { name: "Logg inn", exact: true }).click();
  await expect(page.locator("[data-login-prompt]")).toBeVisible();
  expect(fetched).toEqual([]);
});

test("a letter typed in the search draws neither the map's controls nor the menus and filters again", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await settled(page);
  // What React last drew each with: new props each time it's drawn.
  const drawnWith = () =>
    page.evaluate(() => {
      const held = window as unknown as { drawn?: unknown[] };
      const now = ["[data-map-controls]", "[data-settings-menu]", "[data-status=construction]", "[data-list-explore]"].map((selector) => {
        const element = document.querySelector(selector) as unknown as Record<string, unknown>;
        return element[Object.keys(element).find((key) => key.startsWith("__reactProps$"))!];
      });
      const again = now.map((props, index) => props !== held.drawn?.[index]);
      held.drawn = now;
      return again;
    });
  await page.getByRole("combobox", { name: "Søk etter prosjekt eller sted" }).click();
  await expect(page.locator("[data-search-results]")).toBeVisible();
  await drawnWith();
  await page.keyboard.type("bane");
  await expect(page.locator("[data-search-results] [data-search-project]").first()).toBeVisible();
  expect(await drawnWith()).toEqual([false, false, false, false]);
});

test("the search is a key away over any panel, and knows where projects stand", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const built = seedProjects.find((project) => project.status === "construction")!;
  await page.goto(await addressOf(built.id));
  const search = page.getByRole("combobox", { name: "Søk etter prosjekt eller sted" });
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  // Out of it, the project is there as it was.
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-search-over]")).toHaveCount(0);
  await expect(page.locator("#project-card-title")).toHaveText(built.title);

  await page.keyboard.press("Control+k");
  await search.fill("under bygging");
  const results = page.locator("[data-search-results]");
  await expect(results.locator("[data-search-facts]")).toHaveText("Prosjekter · Under bygging");
  const found = results.locator("[data-search-project]");
  await expect(found.first()).toBeVisible();
  for (const row of await found.all()) await expect(row).toContainText("Under bygging");
  await shot(page, "search-facts");
});
