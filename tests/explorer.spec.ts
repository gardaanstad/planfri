import {
  devices,
  expect,
  test,
  type Locator,
  type Page,
} from "@playwright/test";
import { seedProjects } from "../scripts/seed-data";
import { projectPosts } from "../app/lib/data";
import { mainCities, placeInView, projectPlaces } from "../app/lib/places";
import {
  accountMenuItem,
  expectDropdown,
  member,
  mutation,
  openOwnProfile,
  openSaved,
  middleOf,
  shot,
  signIn,
  swipeDown,
  touchMove,
  uniqueName,
  addressOf,
  seedPath,
} from "./support";

const project = seedProjects[0];
const projectPath = seedPath(project);
// Explorer URLs carry the filters and map position as a query string.
const atProject = new RegExp(`${projectPath}(\\?|$)`);
const atList = /:\d+\/(\?|$)/;

/** The explorer's drawer folded down to its filters. */
const compact = "compact";

async function expectDrawerHeight(
  page: Page,
  fraction: number | typeof compact,
  drawer: "explorer" | "project" | "saved" = "explorer",
) {
  if (fraction === compact)
    fraction = 107 / (await page.evaluate(() => window.innerHeight));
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
              `path[data-project-id="${id}"]`,
              `path[data-project-dot="${id}"]`,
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
  const y = Math.min(box.y + box.height - 20, page.viewportSize()!.height - 60);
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

  test("the list's sheet is paper laid on the map: framed while it floats, its grip a tab hung from its edge, folded to its title block", async ({
    page,
  }) => {
    await page.goto("/");
    await expectDrawerHeight(page, 0.58);
    const drawer = page.locator("[data-explorer-drawer]");
    // Floating, it's ruled in ink at its sides as along its top.
    expect(
      await drawer.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.borderLeftWidth, style.borderLeftColor === style.borderTopColor];
      }),
    ).toEqual(["1px", true]);
    // The grip hangs from the top edge.
    const [edge, grip] = await Promise.all([
      drawer.boundingBox(),
      drawer.locator("[data-sheet-grip]").first().boundingBox(),
    ]);
    expect(Math.abs(grip!.y - (edge!.y + 1))).toBeLessThanOrEqual(1);
    // Folded, the title block and tabs are all of it, closed by a rule on
    // the tabs' own.
    await foldList(page);
    const [rule, tabs] = await Promise.all([
      drawer.locator("[data-sheet-rule] > span").boundingBox(),
      drawer.getByRole("navigation", { name: "Liste" }).locator("..").boundingBox(),
    ]);
    expect(Math.abs(rule!.y + rule!.height - (tabs!.y + tabs!.height))).toBeLessThanOrEqual(1);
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
    await page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }).click();
    // On its way, it passes between the heights.
    await expect
      .poll(() =>
        drawer.evaluate((element) =>
          element.getAnimations().some((animation) => animation instanceof CSSTransition),
        ),
      )
      .toBe(true);
    await expectDrawerHeight(page, 1);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(
      await drawer.evaluate((element) => getComputedStyle(element).transitionProperty),
    ).toBe("none");
  });

  test("a tap beside an alignment still opens it", async ({ page }) => {
    await page.goto("/?kart=59.1200,5.5000,8");
    await foldList(page);
    const line = page.locator('path[data-project-id="rogfast"]');
    await expect(line).toBeVisible();
    // A point midway along the line, and the way across it there.
    const { x, y, nx, ny } = await line.evaluate((element) => {
      const path = element as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const screen = (length: number) =>
        new DOMPoint(
          path.getPointAtLength(length).x,
          path.getPointAtLength(length).y,
        ).matrixTransform(matrix);
      const middle = path.getTotalLength() / 2;
      const at = screen(middle);
      const ahead = screen(middle + 1);
      const length = Math.hypot(ahead.x - at.x, ahead.y - at.y);
      return {
        x: at.x,
        y: at.y,
        nx: -(ahead.y - at.y) / length,
        ny: (ahead.x - at.x) / length,
      };
    });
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
      page.locator(`path[data-project-id="${project.id}"]`),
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
    await page.getByRole("button", { name: /^Visning/ }).click();
    await page.getByRole("option", { name: "Utvidet" }).click();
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
    await page.getByRole("button", { name: /^Visning/ }).click();
    await page.getByRole("option", { name: "Utvidet" }).click();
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
    // The gallery scrolls on to its next photo, but not back past its first.
    expect(await firstMoveCancelled(gallery, -12, 2)).toBe(false);
    expect(await firstMoveCancelled(gallery, 12, 2)).toBe(true);
  });

  test("the tabs share a line with the filters and place, the count with the order and views; views come from a sheet", async ({
    page,
  }) => {
    // Zoomed in on central Oslo: the count names the view and Oslo.
    await page.goto("/?kart=59.9100,10.7500,14");
    await page
      .getByRole("button", { name: "Utvid prosjektlisten", exact: true })
      .click();
    const list = page.getByRole("region", { name: "Prosjektliste", exact: true });
    const inOslo = list.getByRole("button", {
      name: /^\d+ prosjekte?r? i Oslo$/,
    });
    await expect(inOslo).toBeVisible();
    await expect(inOslo).toHaveText(/^\d+ i Oslo$/);
    await expect(page.getByRole("group", { name: "Visning" })).toHaveCount(0);
    const views = page.getByRole("button", { name: /^Visning/ });
    await expect(views).toHaveText("Kompakt");
    const sort = page.getByRole("button", { name: /^Sorter prosjekter:/ });
    const tabs = page.getByRole("navigation", { name: "Liste" });
    const nytt = tabs.getByRole("button", { name: /^Nytt/ });
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    const filterButton = filters.getByRole("button", {
      name: "Søk og filtre",
      exact: true,
    });
    const placeButton = filters.getByRole("button", { name: /^Sted/ });

    // The tabs, then the filters and the place at the line's end; the
    // count below, the order and the views at its end.
    const [viewsBox, sortBox, nyttBox, countBox, filterBox, placeBox, listBox] =
      await Promise.all(
        [views, sort, nytt, inOslo, filterButton, placeButton, list].map(
          (locator) => locator.boundingBox(),
        ),
      );
    const middle = (box: { y: number; height: number } | null) =>
      box!.y + box!.height / 2;
    const right = (box: { x: number; width: number } | null) =>
      box!.x + box!.width;
    expect(Math.abs(middle(filterBox) - middle(nyttBox))).toBeLessThan(2);
    expect(Math.abs(middle(placeBox) - middle(nyttBox))).toBeLessThan(2);
    expect(right(nyttBox)).toBeLessThanOrEqual(filterBox!.x);
    expect(right(filterBox)).toBeLessThanOrEqual(placeBox!.x + 1);
    expect(right(listBox) - right(placeBox)).toBeLessThan(18);
    expect(Math.abs(middle(viewsBox) - middle(sortBox))).toBeLessThan(1);
    expect(Math.abs(middle(countBox) - middle(sortBox))).toBeLessThan(2);
    expect(right(countBox)).toBeLessThanOrEqual(sortBox!.x);
    expect(sortBox!.y).toBeGreaterThan(nyttBox!.y + nyttBox!.height - 1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await shot(page, "mobile-list-rows");

    // The sheet lists the card layouts.
    await expect(async () => {
      await views.click();
      await expect(
        page.getByRole("listbox", { name: "Visning", exact: true }),
      ).toBeVisible({ timeout: 1000 });
    }).toPass();
    const sheet = page.getByRole("listbox", { name: "Visning", exact: true });
    await expect(sheet.getByRole("option")).toHaveText(["Kompakt", "Utvidet"]);
    await expect(sheet.getByRole("option", { name: "Kompakt" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await shot(page, "mobile-views-sheet");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    // "Nytt" is a tab: the order and the views step aside.
    await nytt.click();
    await expect(nytt).toHaveAttribute("aria-pressed", "true");
    await expect(list.locator("[data-feed-id]").first()).toBeVisible();
    await expect(sort).toHaveCount(0);
    await expect(views).toHaveCount(0);
    await shot(page, "mobile-views-feed");
  });

  test("Les mer takes a project at the middle height to the full height", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,13");
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
    await shape.dispatchEvent("pointerdown");
    await shape.dispatchEvent("click");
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
    await page.goto("/?kart=59.9100,10.7500,13");
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
    // Other tests' projects can lie on top of it, so the press is dispatched.
    await shape.dispatchEvent("pointerdown");
    await shape.dispatchEvent("click");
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
    // A break line along the sheet's bottom edge, above its floating gap,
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
      .toMatch(/^59\.\d+,10\.7500,13$/);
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
    await page.goto("/?kart=59.9100,10.7500,13");
    // From the list at the middle height, which folds under the project.
    await expectDrawerHeight(page, 0.58);
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
    await shape.dispatchEvent("pointerdown");
    await shape.dispatchEvent("click");
    await expect(page).toHaveURL(atProject);
    const drawer = page.locator("[data-project-drawer]");
    await expectDrawerHeight(page, 0.58, "project");
    await expectDrawerHeight(page, 0.58);
    // A finger across the map above it folds it down to its header and
    // phase timeline, labels and all, and folds the list down under it; the
    // project stays open.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await expectDrawerHeight(page, compact);
    const phases = drawer.locator("[data-phase-strip]");
    await expect
      .poll(() =>
        phases.evaluate(
          (element) =>
            window.innerHeight - element.getBoundingClientRect().bottom,
        ),
      )
      .toBeGreaterThanOrEqual(8 + 10);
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
    // Folded again, a swipe down closes it, and the list comes back up to
    // the middle height.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await swipeDown(page, drawer.locator(":scope > [aria-hidden]"));
    await expect(page).toHaveURL(atList);
    await expect(drawer).toBeHidden();
    await expectDrawerHeight(page, 0.58);
  });

  test("a tap on the map closes a project opened from it", async ({ page }) => {
    await page.goto("/?kart=59.9100,10.7500,13");
    await foldList(page);
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
    await shape.dispatchEvent("pointerdown");
    await shape.dispatchEvent("click");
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
    const dot = page.locator(`[data-project-id="${project.id}"]`);
    await dot.dispatchEvent("pointerdown");
    await dot.dispatchEvent("click");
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
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
    await shape.dispatchEvent("pointerdown");
    await shape.dispatchEvent("click");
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
    await expect(
      page.locator("[data-explorer-drawer] [data-scroll-fade]"),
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
    const y = box.y + 40;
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
    // A finger across the map above the list, not on the list itself.
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expectDrawerHeight(page, compact);
  });

  test("the map credits fold behind a button once the map is moved", async ({
    page,
  }) => {
    await page.goto("/");
    const credits = page.locator("#map-credits");
    const toggle = page.getByRole("button", { name: "Kartkilder" });
    await expect(credits).toContainText("OpenStreetMap");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await touchMove(page, { x: 160, y: 100 }, { x: 100, y: 140 }, { steps: 10 });
    await expect(credits).toBeHidden();
    await toggle.click();
    await expect(credits).toBeVisible();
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
    const map = page.locator("[data-project-map] .leaflet-container");
    await expect(map).toBeVisible();
    // A move within Leaflet's click tolerance is left to the browser by
    // Leaflet; that first move is when a browser with swipe navigation takes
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
    const pane = page.locator("[data-project-map] .leaflet-map-pane");
    const before = await pane.evaluate((element) => element.style.transform);
    const box = (await map.boundingBox())!;
    const x = box.x + 40;
    const y = box.y + Math.min(box.height / 2, 120);
    await touchMove(page, { x, y }, { x: x + 180, y }, { steps: 12 });
    await expect
      .poll(() => pane.evaluate((element) => element.style.transform))
      .not.toBe(before);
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
    await page
      .getByRole("region", { name: "Filtrer prosjekter", exact: true })
      .getByRole("button", { name: "Søk og filtre", exact: true })
      .click();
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
    await filters.getByRole("button", { name: "Søk og filtre", exact: true }).click();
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
    await expect(
      filters.getByRole("button", { name: "Søk og filtre", exact: true }),
    ).toHaveAttribute("data-active");
    // A list that scrolls closes from its top.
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
    // More below: a whole blur at the end, part of it near the end, none there.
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
    await sheet.getByRole("button", { name: "Gatekart", exact: true }).tap();
    await expect(map).toHaveAttribute("data-map-style", "streets");
    // It stays open as layers are chosen, so they can be compared.
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("button", { name: "Gatekart", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await sheet.getByRole("button", { name: "Oversiktskart", exact: true }).tap();
    await expect(map).toHaveAttribute("data-map-style", "standard");
    await expect(sheet).toBeVisible();
  });

  test("filters and keyboard search work at full and compact map heights", async ({
    page,
  }) => {
    await page.goto("/");
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    // Category and status share one sheet, behind one button.
    const filterButton = filters.getByRole("button", {
      name: "Søk og filtre",
      exact: true,
    });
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
    await expect(categoryRow).toHaveAttribute("aria-expanded", "false");
    await expect(
      sheet.getByRole("listbox", { name: "Kategori", exact: true }),
    ).toBeHidden();
    await expect(categoryRow).toHaveText("Kategori");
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
    await expect(categoryRow).toHaveText("Kategori");
    await expect(sheet).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(filterButton).not.toHaveAttribute("data-active");
    await swipeDown(
      page,
      page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }),
    );
    await expectDrawerHeight(page, 107 / viewport.height);
    // The search sits in the same sheet, over the sections.
    await filterButton.click();
    const search = sheet.getByRole("textbox", {
      name: "Søk etter prosjekt eller sted",
    });
    await expect(search).toBeVisible();
    const searchBox = await search.boundingBox();
    expect(searchBox!.y).toBeLessThan((await categoryRow.boundingBox())!.y);
    await shot(page, "mobile-search-open");
    await search.fill("Ingen slike prosjekter");
    await expect(
      page
        .getByRole("region", { name: "Prosjektliste", exact: true })
        .getByRole("heading", { name: "Ingen treff", exact: true }),
    ).toBeVisible();
    // Enter only closes the sheet, even with one hit.
    await search.fill(project.title);
    await search.press("Enter");
    await expect(sheet).toBeHidden();
    await expect(page).not.toHaveURL(atProject);
    // The filters' button marks the search kept behind it.
    await expect(filterButton).toHaveAttribute("data-active");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue(project.title);
    await sheet.getByRole("button", { name: "Tøm søk", exact: true }).click();
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await search.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(filterButton).not.toHaveAttribute("data-active");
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
    const first = listRegion(page).locator("[data-card-id] a").first();
    await expectDropdown(
      page,
      page.getByRole("button", { name: /^Sorter prosjekter:/ }),
      page.getByRole("listbox", { name: "Sorter prosjekter", exact: true }),
      first,
    );
    await expectDropdown(
      page,
      page.getByRole("button", { name: "Filtre", exact: true }),
      page.locator("[data-filter-popover]"),
      // Clear of the popover, which covers the list's first rows.
      page.getByRole("link", { name: "Planfri hjem" }),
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
    const streets = popup.getByRole("button", { name: "Gatekart", exact: true });
    await streets.click();
    await expect(streets).toHaveAttribute("aria-pressed", "true");
    await expect(popup).toBeVisible();
  });

  test("Tidsreise shows the map and list as they stand in a year, and keeps it in the URL", async ({
    page,
  }) => {
    const now = new Date().getFullYear();
    const year = () => new URL(page.url()).searchParams.get("ar");
    await page.goto(oslo);
    await page.getByRole("button", { name: "Kartlag", exact: true }).click();
    const toggle = page.getByRole("switch", { name: "Tidsreise" });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.keyboard.press("Escape");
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

    // Off in the layer menu, the row is gone, the year leaves the URL and
    // each project is as it stands.
    await page.getByRole("button", { name: "Kartlag", exact: true }).click();
    await page.getByRole("switch", { name: "Tidsreise" }).click();
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);
    await expect.poll(year).toBeNull();
    await expect(quay).toContainText("Planlegges");
  });

  test("Tidsreise's row stays in sight with the phone's list folded down", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      ...devices["iPhone 13"],
      viewport: { width: 360, height: 740 },
    });
    const page = await context.newPage();
    await page.goto(`${oslo}&ar=2035`);
    const row = page.getByRole("group", { name: "Tidsreise" });
    await expect(row).toBeVisible();
    await expectDrawerHeight(page, 0.58);
    await swipeDown(
      page,
      page.getByRole("button", { name: "Utvid prosjektlisten", exact: true }),
    );
    // Folded a row taller than without it.
    await expect
      .poll(() =>
        page
          .locator("[data-explorer-drawer]")
          .evaluate((element) => window.innerHeight - element.getBoundingClientRect().top),
      )
      .toBeGreaterThan(140);
    await expect
      .poll(() =>
        page
          .locator("[data-explorer-drawer]")
          .evaluate((element) => window.innerHeight - element.getBoundingClientRect().top),
      )
      .toBeLessThan(170);
    // The whole row, down to its rule, above the screen's bottom.
    const box = (await row.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(740);
    // Dragging the slider sets the year, not the sheet.
    const slider = row.getByRole("slider", { name: "År" });
    const track = (await slider.boundingBox())!;
    await page.mouse.move(track.x + 10, track.y + track.height / 2);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2 - 30, { steps: 6 });
    await page.mouse.up();
    await expect(row.locator("[data-year]")).not.toHaveText("2035");
    const after = (await row.boundingBox())!;
    expect(Math.abs(after.y - box.y)).toBeLessThan(2);
    await context.close();
  });

  test("Nytt in two places the map shows lists the news of both", async ({
    page,
  }) => {
    // Between Oslo and Bærum, the view names both.
    await page.goto("/?kart=59.9050,10.5900,12");
    await expect(
      page
        .getByRole("region", { name: "Filtrer prosjekter", exact: true })
        .getByRole("button", { name: "Sted", exact: true }),
    ).toHaveText("Oslo og Bærum");
    const nytt = page
      .getByRole("navigation", { name: "Liste" })
      .getByRole("button", { name: /^Nytt/ });
    await expect(async () => {
      await nytt.click();
      await expect(nytt).toHaveAttribute("aria-pressed", "true", {
        timeout: 1000,
      });
    }).toPass();
    const rows = listRegion(page).locator("[data-feed-id]");
    for (const title of ["Sandvika sentrum", "Fornebubanen"])
      await expect(rows.filter({ hasText: title }).first()).toBeVisible();
  });

  test("Nytt lists what last happened on each project, and opens at it", async ({
    page,
  }) => {
    await page.goto("/");
    const nytt = page
      .getByRole("navigation", { name: "Liste" })
      .getByRole("button", { name: /^Nytt/ });
    // The server renders the tabs, so a click can land before hydration.
    await expect(async () => {
      await nytt.click();
      await expect(nytt).toHaveAttribute("aria-pressed", "true", {
        timeout: 1000,
      });
    }).toPass();
    // Its order is what happened last, so the sort and the views go.
    await expect(
      page.getByRole("button", { name: /^Sorter prosjekter:/ }),
    ).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Visning" })).toHaveCount(0);
    // The rows speak for themselves; no count above them.
    await expect(page.locator("[data-list-count]")).toHaveCount(0);
    const rows = listRegion(page).locator("[data-feed-id]");
    await expect(rows.first()).toBeVisible();
    await expect(listRegion(page).locator("[data-card-id]")).toHaveCount(0);
    // Ordered by each row's newest happening, whose time comes first.
    const dates = await rows.evaluateAll((items) =>
      items.map((item) =>
        Date.parse(item.querySelector("time")!.getAttribute("datetime")!),
      ),
    );
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    await shot(page, "list-feed");
    // Comments close together gather under their project, each its own
    // press, opening at itself.
    const group = rows.filter({ has: page.locator("[data-feed-comment]") }).first();
    await expect(group.locator("[data-feed-comment]")).not.toHaveCount(1);
    const second = group.locator("[data-feed-comment]").nth(1);
    const commentId = await second.getAttribute("data-feed-comment");
    await second.click();
    await expect(
      page.locator(`[data-comment-id="${commentId}"]`).first(),
    ).toBeInViewport();
    await page.goBack();
    // What happened leads; the project is quietly above it. Other specs add
    // updates, so the newest may be an update or a seeded comment.
    const row = listRegion(page)
      .locator("[data-event=update], [data-event=comment]")
      .first();
    const id = await row.getAttribute("data-feed-id");
    const kind = await row.getAttribute("data-event");
    const seed = seedProjects.find((item) => item.id === id);
    if (seed)
      await expect(row.locator("[data-feed-context]")).toHaveText(seed.title);
    if (seed && kind === "update")
      await expect(row).toContainText(projectPosts(seed)[0].title);
    await row.getByRole("button").first().click();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id!)}`));
    const pressed = page
      .locator("#project-sections")
      .getByRole("button", { pressed: true });
    if (kind === "update") await expect(pressed).toHaveText(/^Oppdateringer/);
    else {
      // A comment opens where it lives: in the discussion, or under the
      // update it answers, in Oppdateringer.
      await expect(pressed).toHaveText(/^(Kommentarer|Oppdateringer)/);
      await expect(
        page.locator("[data-comment-id]").filter({ visible: true }).first(),
      ).toBeInViewport();
    }
  });

  test("matches outside the map are counted beside the list's own", async ({
    page,
  }) => {
    // Zoomed in on central Oslo: fewer in view than in Oslo.
    await page.goto("/?kart=59.9100,10.7500,14");
    const visible = page.getByRole("status", { name: /^\d+ på kartet$/ });
    const inOslo = page.getByRole("button", {
      name: /^\d+ prosjekte?r? i Oslo$/,
    });
    // In words: so many on the map, so many in the place.
    await expect(visible).toHaveText(/^\d+ på kartet$/);
    await expect(inOslo).toHaveText(/^\d+ i Oslo$/);
    await expect(page.getByText(/totalt/)).toHaveCount(0);
    await shot(page, "list-count-place");
    const count = Number(
      (await inOslo.getAttribute("aria-label"))!.match(/^\d+/)![0],
    );
    // "Nytt" shows every project in the place, not just those in view.
    const nytt = page
      .getByRole("navigation", { name: "Liste" })
      .getByRole("button", { name: /^Nytt/ });
    await expect(async () => {
      await nytt.click();
      await expect(nytt).toHaveAttribute("aria-pressed", "true", {
        timeout: 1000,
      });
    }).toPass();
    await expect(listRegion(page).locator("[data-feed-id]")).toHaveCount(
      count,
    );
    await expect(inOslo).toHaveCount(0);
    await page
      .getByRole("navigation", { name: "Liste" })
      .getByRole("button", { name: "Prosjekter" })
      .click();
    // A press on the place scrolls to those out of view, their heading
    // kept clear of the list's top; the map stays put.
    const list = page.getByRole("region", { name: "Prosjektliste" });
    const heading = list.getByText("Ikke synlige på kartet", { exact: true });
    await expect(
      list.getByRole("list", { name: "Utenfor kartet i Oslo" }),
    ).toBeVisible();
    const url = page.url();
    await inOslo.click();
    await expect(async () => {
      const [region, box] = await Promise.all([
        list.boundingBox(),
        heading.boundingBox(),
      ]);
      expect(box!.y - region!.y).toBeGreaterThan(80);
      // Unless the list runs out first: then it ends at the bottom.
      const atEnd = await heading.evaluate((el) => {
        let scroller = el.parentElement!;
        while (!/auto|scroll/.test(getComputedStyle(scroller).overflowY))
          scroller = scroller.parentElement!;
        return (
          scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <
          2
        );
      });
      if (!atEnd) expect(box!.y - region!.y).toBeLessThan(110);
    }).toPass();
    expect(page.url()).toBe(url);
  });

  test("the place's projects out of view follow the list's, under their own heading, at full strength", async ({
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
    await expect(
      list.getByText("Ikke synlige på kartet", { exact: true }),
    ).toBeVisible();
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
    await page.getByRole("button", { name: "Søk", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Søk etter prosjekt eller sted" })
      .fill("zzzzqqq");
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
    await expect(async () => {
      await missing.click();
      await expect(page.locator(".toast")).toContainText("foreslå prosjekter", {
        timeout: 1000,
      });
    }).toPass();
  });

  test("the list starts under its ruled header, and marks its end while there is more", async ({
    page,
  }) => {
    await page.goto("/");
    const list = listRegion(page);
    await expect(list.getByRole("link", { name: / · / }).first()).toBeVisible();
    // Whether the bottom's break line is drawn (see `EdgeBlur`).
    const cut = () =>
      page
        .locator("[data-list-fade=bottom]")
        .evaluate((element) =>
          Number(getComputedStyle(element).getPropertyValue("--edge-in")),
        );
    // At the top: more below, and the list starts below the header.
    await expect.poll(cut).toBe(1);
    const header = await page.locator("[data-explorer-header]").boundingBox();
    const tabs = await list.getByRole("navigation", { name: "Liste" }).boundingBox();
    expect(tabs!.y).toBeGreaterThanOrEqual(header!.y + header!.height - 1);
    await shot(page, "desktop-list-break-line");
    // At the end, nothing more: no break line.
    await list.evaluate((element) => (element.scrollTop = element.scrollHeight));
    await expect.poll(cut).toBe(0);
  });

  test("the search opens out of its button over the right 60% of the tabs' line", async ({
    page,
  }) => {
    // It moves as it opens, and still takes focus at once.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    const search = filters.getByRole("textbox", {
      name: "Søk etter prosjekt eller sted",
    });
    const button = filters.getByRole("button", { name: "Søk", exact: true });
    const place = filters.getByRole("button", { name: /^Sted/ });
    const tabs = page.getByRole("navigation", { name: "Liste" });
    // A button between the tabs and the filters, the place after them.
    await expect(search).toBeHidden();
    await expect(button).toBeVisible();
    const [buttonBox, placeBox, tabsBox] = await Promise.all([
      button.boundingBox(),
      place.boundingBox(),
      tabs.boundingBox(),
    ]);
    expect(buttonBox!.x).toBeGreaterThan(tabsBox!.x + tabsBox!.width);
    expect(buttonBox!.x).toBeLessThan(placeBox!.x);
    // Opened, it takes focus and covers the line's right 60%, the filters
    // and place with it, the tabs still in sight.
    await button.click();
    await expect(search).toBeFocused();
    const field = page.locator("[data-search-field]");
    const [fieldBox, lineBox] = await Promise.all([
      field.boundingBox(),
      tabs.locator("..").boundingBox(),
    ]);
    const start = lineBox!.x + lineBox!.width * 0.4;
    expect(Math.abs(fieldBox!.x - start)).toBeLessThanOrEqual(1);
    expect(fieldBox!.x + fieldBox!.width).toBeGreaterThanOrEqual(
      placeBox!.x + placeBox!.width,
    );
    await expect(tabs.getByRole("button", { name: /^Nytt/ })).toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await search.fill("Bergen");
    await expect(page.getByRole("status", { name: /^\d+ treff$/ })).toBeVisible();
    await shot(page, "desktop-search-active");
    // A press outside closes it, focused or not, and keeps the search,
    // which the button marks.
    await page.locator("[data-list-count]").click({ position: { x: 4, y: 4 } });
    await expect(search).toBeHidden();
    await expect(button).toHaveAttribute("data-active", "true");
    await button.click();
    await expect(search).toHaveValue("Bergen");
    await field.click({ position: { x: 200, y: 4 } });
    await expect(search).toBeFocused();
    await page.locator("[data-list-count]").click({ position: { x: 4, y: 4 } });
    await expect(search).toBeHidden();
    // Enter closes it too, keeping the search, even with one hit.
    await button.click();
    await search.fill(project.title);
    await search.press("Enter");
    await expect(search).toBeHidden();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("data-active", "true");
    await expect(page).not.toHaveURL(atProject);
    await button.click();
    await expect(search).toHaveValue(project.title);
    await page.locator("[data-list-count]").click({ position: { x: 4, y: 4 } });
    await expect(search).toBeHidden();
    // "/" opens it too; its ✕ empties it, then closes it.
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await filters.getByRole("button", { name: "Tøm søk", exact: true }).click();
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect(page.getByRole("status", { name: /^\d+ treff$/ })).toBeHidden();
    await filters.getByRole("button", { name: "Lukk søk", exact: true }).click();
    await expect(search).toBeHidden();
    await expect(button).toBeFocused();
    // Escape empties it and closes it, back on its button.
    await button.click();
    await search.fill("Oslo");
    await search.press("Escape");
    await expect(search).toBeHidden();
    await expect(page.locator("#project-search")).toHaveValue("");
    await expect(button).toBeFocused();
    await expect(button).not.toHaveAttribute("data-active");
  });

  test("no strip between neighbouring tabs or views is dead to the pointer", async ({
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
      expect(hits.length).toBeGreaterThan(1);
      expect(hits.filter((hit) => hit.startsWith("none"))).toEqual([]);
    }
    async function probe(first: Locator, second: Locator) {
      await first.evaluate((element) => (element.dataset.gapProbe = "first"));
      await second.evaluate((element) => (element.dataset.gapProbe = "second"));
      await noDeadGap(first, second);
    }
    await page.goto("/");
    await probe(
      page.locator("[data-explorer-layer] [data-list-tab=projects]"),
      page.locator("[data-explorer-layer] [data-list-tab=feed]"),
    );
    const views = page.getByRole("group", { name: "Visning" });
    await probe(
      views.getByRole("button", { name: "Kompakt" }),
      views.getByRole("button", { name: "Utvidet" }),
    );
    // The reach is the tab's own: hovering the gap inks it as the chosen one.
    const projects = page.locator("[data-explorer-layer] [data-list-tab=projects]");
    const feed = page.locator("[data-explorer-layer] [data-list-tab=feed]");
    const ink = await projects.evaluate((element) => getComputedStyle(element).color);
    const box = (await feed.boundingBox())!;
    await expect(feed).not.toHaveCSS("color", ink);
    await page.mouse.move(box.x - 2, box.y + box.height / 2);
    await expect(feed).toHaveCSS("color", ink);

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
    await page.goto("/");
    const list = page.getByRole("region", { name: "Prosjektliste", exact: true });
    const views = page.getByRole("group", { name: "Visning" });
    const expanded = views.getByRole("button", { name: "Utvidet" });
    const compact = views.getByRole("button", { name: "Kompakt" });
    // Compact rows are the default, and come first.
    await expect(compact).toHaveAttribute("aria-pressed", "true");
    const [expandedBox, compactBox] = await Promise.all([
      expanded.boundingBox(),
      compact.boundingBox(),
    ]);
    expect(compactBox!.x).toBeLessThan(expandedBox!.x);
    // The server renders the switch, so a click can land before hydration.
    await expect(async () => {
      await expanded.click();
      await expect(expanded).toHaveAttribute("aria-pressed", "true", {
        timeout: 1000,
      });
    }).toPass();

    // Expanded cards add the description and a carousel of every photo.
    const cards = list.locator("[data-card-id]");
    await expect(cards.first()).toHaveAttribute("data-density", "expanded");
    const first = cards.first();
    const gallery = first.getByRole("group", { name: /^Bilder av / });
    await expect(gallery).toBeVisible();
    await expect(first.locator("img").first()).toHaveJSProperty("complete", true);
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

    // The switch acts as the mouse button goes down, and shows it at once.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    expect(
      await compact.evaluate((button) => getComputedStyle(button).transitionDuration),
    ).toBe("0s");
    await compact.hover();
    await page.mouse.down();
    await expect(compact).toHaveAttribute("aria-pressed", "true");
    await page.mouse.up();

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
    // The thumbnail is part of the card link: it shows a pointer and opens
    // the project.
    const thumb = first.locator("img").last();
    const thumbBox = (await thumb.boundingBox())!;
    const [tx, ty] = [
      thumbBox.x + thumbBox.width / 2,
      thumbBox.y + thumbBox.height / 2,
    ];
    expect(
      await page.evaluate(([x, y]) => {
        const hit = document.elementFromPoint(x, y)!;
        return hit.hasAttribute("data-card-link") && getComputedStyle(hit).cursor;
      }, [tx, ty]),
    ).toBe("pointer");
    await page.mouse.click(tx, ty);
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id!)}`));
    await page.goBack();
    await expect(cards.first()).toHaveAttribute("data-density", "compact");

    // Back to expanded, the photos are the ones already shown, not loaded
    // anew with a blank frame.
    await expanded.click();
    await expect(cards.first()).toHaveAttribute("data-density", "expanded");
    await expect(
      first.getByRole("group", { name: /^Bilder av / }).locator("img[data-kept]"),
    ).toBeVisible();
    await compact.click();

    // The choice is kept in this browser.
    await page.reload();
    await expect(
      page.getByRole("group", { name: "Visning" }).getByRole("button", { name: "Kompakt" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("the strip between two cards opens the card it hovers", async ({
    page,
  }) => {
    await page.goto(oslo);
    const row = listRegion(page).locator(`[data-card-id="${project.id}"]`);
    const box = (await row.boundingBox())!;
    // Above the card link's reach, just under the border of the card before.
    const x = box.x + box.width / 2;
    const y = box.y + 3;
    await page.mouse.move(x, y);
    // Its shape lights up once the page is hydrated.
    await expect(
      page.locator(`path[data-project-id="${project.id}"]`),
    ).toHaveAttribute("fill-opacity", "0.85");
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

  test("the sort sits beside the count, under the tabs, and status shows what it hides", async ({
    page,
  }) => {
    await page.goto("/");
    const count = page.getByRole("status", { name: /prosjekter?$/ });
    const sort = page.getByRole("button", { name: /^Sorter prosjekter:/ });
    const tab = page
      .getByRole("navigation", { name: "Liste" })
      .getByRole("button", { name: /^Nytt/ });
    const [countBox, sortBox, tabBox] = await Promise.all([
      count.boundingBox(),
      sort.boundingBox(),
      tab.boundingBox(),
    ]);
    expect(
      Math.abs(
        countBox!.y + countBox!.height / 2 - (sortBox!.y + sortBox!.height / 2),
      ),
    ).toBeLessThanOrEqual(2);
    expect(sortBox!.x).toBeGreaterThan(countBox!.x + countBox!.width);
    expect(countBox!.y).toBeGreaterThan(tabBox!.y + tabBox!.height);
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
    // The reset is in the popover's first line; the list has none of its own.
    const popover = page.locator("[data-filter-popover]");
    const popoverReset = popover.getByRole("button", {
      name: "Nullstill filtre",
      exact: true,
    });
    await expect(popoverReset).toBeVisible();
    await expect(
      page
        .locator("[data-list-count]")
        .getByRole("button", { name: "Nullstill filtre", exact: true }),
    ).toHaveCount(0);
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
    const reset = page.getByRole("button", {
      name: "Nullstill filtre",
      exact: true,
    });
    // No place filter: the map is the place.
    await expect(reset).toBeHidden();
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
    // One filter set reads as set on the filter button, and the reset is in
    // the popover alone.
    await expect(filterButton).toHaveAttribute("data-active", "true");
    await expect(reset).toBeHidden();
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
    const ids = await cards.evaluateAll((items) =>
      items.map((item) => item.getAttribute("data-card-id")),
    );
    const listed = seedProjects.filter((seed) => ids.includes(seed.id));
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

  test("the list follows the map, and search can frame matches outside it", async ({
    page,
  }) => {
    // A first visit opens on all of Norway.
    await page.goto("/");
    await expect.poll(() => mapParam(page)).toMatch(/,[45](\.5)?$/);
    await expect(card(page, "Nyhavna")).toBeVisible();
    await expect(card(page, project.title)).toBeVisible();
    // A shared view opens where it was shared, and narrows the list.
    await page.goto(oslo);
    await expect(card(page, project.title)).toBeVisible();
    await expect(card(page, "Nyhavna")).toHaveCount(0);
    await page.getByRole("button", { name: "Zoom ut", exact: true }).click();
    await expect.poll(() => mapParam(page)).toMatch(/^59\.9\d*,10\.75\d*,12$/);
    // Searching lists every hit, wherever it is, and the map frames them.
    const search = page.getByRole("textbox", {
      name: "Søk etter prosjekt eller sted",
    });
    await page.getByRole("button", { name: "Søk", exact: true }).click();
    await search.fill("Bergen");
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

  test("the list follows the map while it pans, before it settles", async ({
    page,
  }) => {
    await page.goto(oslo);
    await expect(card(page, project.title)).toBeVisible();
    const view = (await page.locator(".leaflet-container").boundingBox())!;
    const y = view.y + view.height / 2;
    await page.mouse.move(view.x + view.width - 40, y);
    await page.mouse.down();
    await page.mouse.move(view.x + view.width - 760, y - 300, { steps: 12 });
    // Still held, and the list has already moved it out of view. The view
    // is still in Oslo, so it follows the rows in view.
    const muted = listRegion(page)
      .locator("[data-off-map]")
      .filter({
        has: page.getByRole("link", {
          name: new RegExp(`^${project.title} · `),
        }),
      });
    await expect(muted).toBeVisible();
    await page.mouse.up();
    await expect(muted).toBeVisible();
  });

  test("hovering a card highlights its shape, not the other way round", async ({
    page,
  }) => {
    await page.goto(oslo);
    await card(page, project.title).hover();
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
    await expect(shape).toHaveAttribute("fill-opacity", "0.85");
    // An area fills deeper but keeps its outline.
    await expect(shape).toHaveAttribute("stroke-width", "3");
    // The list stays put when a shape is hovered.
    const list = listRegion(page);
    const top = await list.evaluate((element) => element.scrollTop);
    await page.locator('path[data-project-id="regjeringskvartalet"]').hover();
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
      .locator(`path[data-project-id="${project.id}"]`)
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
    const tooltip = page.locator(".project-tooltip");
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
    const box = (await shape.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await expect(tooltip).toContainText(project.title);
    await page.mouse.down();
    await page.mouse.move(x - 60, y - 40, { steps: 6 });
    await expect(tooltip).toHaveCount(0);
    // Released over the shape, which rode along with the pointer, it's back.
    await page.mouse.up();
    await page.mouse.move(x - 58, y - 38);
    await expect(tooltip).toContainText(project.title);
  });

  test("pressing a shape keeps its tooltip at the pointer", async ({ page }) => {
    await page.goto(oslo);
    const tooltip = page.locator(".project-tooltip");
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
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
    const path = page.locator(`path[data-project-id="${project.id}"]`);
    await card(page, project.title).hover();
    await expect(tooltip).toHaveCount(1);
    await page.mouse.move(1000, 790);
    await expect(tooltip).toHaveCount(0);
    // Dragged until only a sliver of the shape is left by the sidebar.
    const view = (await page.locator(".leaflet-container").boundingBox())!;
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
    await expect(path).toHaveAttribute("fill-opacity", "0.85");
    await page.waitForTimeout(300);
    await expect(tooltip).toHaveCount(0);
  });

  test("shapes are drawn over the whole map while it pans, not just once it settles", async ({
    page,
  }) => {
    await page.goto(oslo);
    const map = page.locator(".leaflet-container");
    const drawing = page.locator(".leaflet-projectShapes-pane > canvas");
    await expect(drawing).toBeVisible();
    const view = (await map.boundingBox())!;
    const covers = async () => {
      const box = (await drawing.boundingBox())!;
      return (
        box.x <= view.x + 1 &&
        box.y <= view.y + 1 &&
        box.x + box.width >= view.x + view.width - 1 &&
        box.y + box.height >= view.y + view.height - 1
      );
    };
    expect(await covers()).toBe(true);
    // Held down, so the map hasn't settled: far past the drawn margin.
    await page.mouse.move(view.x + view.width - 100, view.y + view.height / 2);
    await page.mouse.down();
    await page.mouse.move(view.x + 100, view.y + view.height / 2 - 200, {
      steps: 12,
    });
    expect(await covers()).toBe(true);
    await page.mouse.up();
  });

  test("filtering draws only the shapes that come and go", async ({ page }) => {
    await page.goto(oslo);
    const kept = page.locator(`path[data-project-id="${project.id}"]`);
    await expect(kept).toBeVisible();
    await kept.evaluate((element) => element.setAttribute("data-test-kept", ""));
    const shapes = page.locator("path[data-project-id]");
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
    // Hovering touches the existing markers; nothing is redrawn.
    await page.locator(".leaflet-marker-pane").evaluate((pane) => {
      const changes = { count: 0 };
      Object.assign(window, { markerChanges: changes });
      new MutationObserver((records) => {
        for (const record of records)
          changes.count += record.addedNodes.length + record.removedNodes.length;
      }).observe(pane, { childList: true, subtree: true });
    });
    await card(page, project.title).hover();
    await expect(group).toHaveClass(/is-highlighted/);
    // The project stays in its group instead of being pulled out of it.
    await expect(page.locator(`path[data-project-id="${project.id}"]`)).toBeHidden();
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
    const map = (await page.locator(".leaflet-container").boundingBox())!;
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
    // While a zoom animates, groups glide with the map like its shapes do.
    expect(
      await page.locator(".project-cluster").first().evaluate((element) => {
        element.closest(".leaflet-map-pane")!.classList.add("leaflet-zoom-anim");
        const property = getComputedStyle(element).transitionProperty;
        element.closest(".leaflet-map-pane")!.classList.remove("leaflet-zoom-anim");
        return property;
      }),
    ).toContain("transform");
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

  test("a project closed after the map was moved leaves the map there", async ({
    page,
  }) => {
    await page.goto(oslo);
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
    await shape.dispatchEvent("pointerdown");
    await shape.dispatchEvent("click");
    await expect(page).toHaveURL(atProject);
    const map = page.locator(".leaflet-container");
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
      const shape = page.locator(`path[data-project-id="${id}"]`);
      await shape.dispatchEvent("pointerdown");
      await shape.dispatchEvent("click");
      await expect(page).toHaveURL(new RegExp(`${await addressOf(id!)}(\\?|$)`));
    };
    await open(project.id);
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
    const shape = page.locator(`path[data-project-id="${project.id}"]`);
    const stroke = () =>
      shape.evaluate((element) => [
        getComputedStyle(element).outlineStyle,
        getComputedStyle(element).stroke,
      ]);
    const drawn = await stroke();
    expect(drawn[0]).toBe("none");
    // Opened and closed by pointer, focus comes back to it without a ring.
    // Other tests' projects can lie on top of it, so the press is dispatched.
    await shape.dispatchEvent("pointerdown");
    await shape.dispatchEvent("click");
    await page.getByRole("button", { name: "Lukk prosjekt", exact: true }).click();
    await expect(shape).toBeFocused();
    expect(await stroke()).toEqual(drawn);
    // Closed with Escape, too: Escape isn't taken for keyboard navigation.
    await shape.dispatchEvent("pointerdown");
    await shape.dispatchEvent("click");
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
    await expect.poll(async () => (await stroke())[1]).toBe("rgb(31, 90, 67)");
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
    const line = page.locator('path[data-project-id="rogfast"]');
    const dot = page.locator('path[data-project-dot="rogfast"]');
    await page.goto("/?kart=59.1200,5.5000,8");
    await expect(line).toBeVisible();
    await expect(dot).toHaveCount(0);
    await page.goto("/?kart=59.1200,5.5000,7.5");
    await expect(dot).toBeVisible();
    await expect(line).toBeHidden();
    await dot.hover();
    await expect(page.locator(".project-tooltip")).toContainText("E39 Rogfast");
    await dot.click();
    await expect(page).toHaveURL(/\/prosjekt\/e39-rogfast\?/);
  });

  test("zoomed out, an area shows as its dot alone", async ({ page }) => {
    const area = page.locator('path[data-project-id="bispevika-sor"]');
    const dot = page.locator('path[data-project-dot="bispevika-sor"]');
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
    const small = page.locator('path[data-project-dot="oslo-horisont"]');
    const large = page.locator('path[data-project-id="bispevika-sor"]');
    await page.goto("/?kart=59.9100,10.7500,12.5");
    await expect(small).toBeVisible();
    await expect(large).toBeVisible();
    const short = page.locator('path[data-project-dot="akerselva"]');
    const long = page.locator('path[data-project-id="fornebubanen"]');
    await page.goto("/?kart=59.9100,10.7500,11");
    await expect(short).toBeVisible();
    await expect(long).toBeVisible();
  });

  test("dots slide with the map while it zooms", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/?kart=59.9035,10.7608,11.5");
    const dot = page.locator('path[data-project-dot="bispevika-sor"]');
    await expect(dot).toBeVisible();
    // Mid-zoom, the dot takes Leaflet's transform transition, like the
    // shapes and the base map, instead of jumping to where it lands.
    const during = await dot.evaluate((element) => {
      element.closest(".leaflet-map-pane")!.classList.add("leaflet-zoom-anim");
      const { transitionProperty } = getComputedStyle(element);
      element.closest(".leaflet-map-pane")!.classList.remove("leaflet-zoom-anim");
      return transitionProperty;
    });
    expect(during.split(", ")).toContain("transform");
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
    // The views are symbols alone; a tooltip names them.
    const tooltip = page.locator("[role=tooltip][popover]");
    await page
      .getByRole("group", { name: "Visning" })
      .getByRole("button", { name: "Kompakt" })
      .hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText("Kompakt");
    await page.mouse.move(0, 0);
    await expect(tooltip).toBeHidden();
    // At its narrowest, the header still fits, the toggle in its place.
    const right = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element) => element.getBoundingClientRect().right);
    expect(await right("[data-explorer-nav]")).toBeLessThanOrEqual(min);
    await expect
      .poll(async () =>
        Math.abs(
          (await right("[data-explorer-toggle]")) -
            (await right("[data-toggle-slot]")),
        ),
      )
      .toBeLessThanOrEqual(1);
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
    const header = page.locator("[data-explorer-header]");
    const filters = page.getByRole("region", {
      name: "Filtrer prosjekter",
      exact: true,
    });
    const handle = page.getByRole("separator", {
      name: "Bredde på prosjektlisten",
    });
    const login = header.getByRole("button", { name: "Logg inn", exact: true });
    // The tabs close up as the sidebar turns narrow.
    const narrow = () =>
      page
        .getByRole("navigation", { name: "Liste", exact: true })
        .evaluate((nav) => getComputedStyle(nav).columnGap === "16px");
    const filterButton = filters.getByRole("button", {
      name: "Filtre",
      exact: true,
    });
    const search = filters.getByRole("textbox", {
      name: "Søk etter prosjekt eller sted",
    });
    const place = filters.getByRole("button", { name: /^Sted: / });
    const searchButton = filters.getByRole("button", { name: "Søk", exact: true });
    // No menu of extras: signed out, the theme is one button beside
    // logging in (signed in, it's in the account menu).
    await expect(header.getByRole("button", { name: "Flere valg" })).toHaveCount(0);
    await expect(header.getByRole("switch", { name: "Mørk modus" })).toHaveCount(0);
    await expect(header.getByRole("button", { name: "Mørk modus", exact: true })).toBeVisible();
    // The filter and search buttons show at every width.
    await expect(filterButton).toBeVisible();
    await expect(searchButton).toBeVisible();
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
    await expect(searchButton).toBeVisible();
    // One step back, it is full again.
    await page.keyboard.press("ArrowRight");
    await expect.poll(narrow).toBe(false);
    // At its narrowest, nothing wraps, the place keeps its name, the search
    // keeps room to type, and the toggle stands in its place.
    await page.keyboard.press("Home");
    const min = Number(await handle.getAttribute("aria-valuemin"));
    const right = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element) => element.getBoundingClientRect().right);
    expect(await right("[data-explorer-nav]")).toBeLessThanOrEqual(min);
    await expect
      .poll(async () =>
        Math.abs(
          (await right("[data-explorer-toggle]")) -
            (await right("[data-toggle-slot]")),
        ),
      )
      .toBeLessThanOrEqual(1);
    expect(await right("[data-explorer-layer] [data-list-tab=feed]")).toBeLessThan(
      (await searchButton.boundingBox())!.x,
    );
    await expect(place).not.toHaveText("");
    await shot(page, "sidebar-narrow");
    // The search opens with room to type, over the end of the tabs if it
    // must; Escape closes it, back on its button.
    await searchButton.click();
    await expect(search).toBeVisible();
    await expect(search).toBeFocused();
    expect((await search.boundingBox())!.width).toBeGreaterThan(100);
    await shot(page, "sidebar-narrow-search");
    await search.press("Escape");
    await expect(search).toBeHidden();
    await expect(searchButton).toBeFocused();
    // "/" opens it too.
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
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
    for (const density of ["Kompakt", "Utvidet"]) {
      await page
        .getByRole("group", { name: "Visning" })
        .getByRole("button", { name: density })
        .click();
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
    // It takes the sidebar's whole height, header included.
    await expect
      .poll(async () => {
        const box = await layer.boundingBox();
        return box && [Math.round(box.y), Math.round(box.height)];
      })
      .toEqual([0, 800]);
    await expect(
      page.getByRole("link", { name: "Planfri hjem", exact: true }),
    ).toHaveCount(0);
    const inner = await page
      .locator("#project-panel")
      .evaluate((element) => element.clientWidth);
    await expect
      .poll(async () => {
        const box = await layer.boundingBox();
        return box && [Math.round(box.x), Math.round(box.width)];
      })
      .toEqual([0, inner]);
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
    const before = await toggle.boundingBox();
    const brandBefore = await page
      .locator("[data-explorer-brand]")
      .getByRole("link", { name: "Planfri hjem", exact: true })
      .boundingBox();
    const mapWidth = async () =>
      Math.round(
        (await page.getByRole("region", { name: "Prosjektkart" }).first().boundingBox())!
          .width,
      );
    const narrow = await mapWidth();
    await toggle.click();
    await expect(panel).toHaveAttribute("data-sidebar-mode", "collapsed");
    // The list slides away over a map already at its new size.
    await expect.poll(mapWidth).toBe(1280);
    await expect(listRegion(page)).toBeHidden();
    expect(narrow).toBeLessThan(1280);
    await shot(page, "sidebar-collapsed");
    // The toggle stays put, left of the logo, which stays put too.
    const expand = page.getByRole("button", {
      name: "Vis prosjektlisten",
      exact: true,
    });
    const logo = page.locator("[data-explorer-brand]").getByRole("link", {
      name: "Planfri hjem",
      exact: true,
    });
    await expect(logo).toBeVisible();
    await expect
      .poll(async () => {
        const [box, mark] = [await expand.boundingBox(), await logo.boundingBox()];
        return (
          box &&
          mark && [
            Math.round(box.x) === Math.round(before!.x),
            Math.round(box.y) === Math.round(before!.y),
            box.x + box.width <= mark.x,
            Math.round(mark.x) === Math.round(brandBefore!.x),
          ]
        );
      })
      .toEqual([true, true, true, true]);
    // A project picked on the map opens as the usual sidebar panel...
    // Other tests' projects can lie on top of it, so no pointer here.
    await page
      .locator(`path[data-project-id="${project.id}"]`)
      .first()
      .dispatchEvent("click");
    const layer = page.locator("[data-project-layer]");
    await expect(layer).toBeVisible();
    await expect
      .poll(async () => {
        const box = await layer.boundingBox();
        return box && [Math.round(box.x), Math.round(box.y), box.width < 700];
      })
      .toEqual([0, 0, true]);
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
    await expect.poll(mapWidth).toBe(narrow);
  });

  for (const motion of ["reduce", "no-preference"] as const)
    test(`collapsed, the list waits for the map to settle and takes what the sidebar will leave in sight (${motion})`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: motion });
      await page.goto(oslo);
      const map = page.locator(".leaflet-container");
      // Beside the list, the map starts where the sidebar ends.
      const sidebar = (await map.boundingBox())!.x;
      expect(sidebar).toBeGreaterThan(300);
      await page.getByRole("button", { name: "Skjul prosjektlisten", exact: true }).click();
      const panel = page.locator("#project-panel");
      await expect(panel).toHaveAttribute("data-sidebar-mode", "collapsed");
      await expect.poll(async () => (await map.boundingBox())!.x).toBe(0);
      const listed = page.locator(`[data-card-id="${project.id}"]`);
      await expect(listed).not.toHaveAttribute("data-off-map");
      // Dragged until the shape lies where the sidebar will be when it's
      // back: still on the map, but not in the list once the map settles.
      const path = page.locator(`path[data-project-id="${project.id}"]`);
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
      await expect.poll(async () => (await map.boundingBox())!.x).toBe(sidebar);
      await page.waitForTimeout(300);
      expect(
        await page.evaluate(() => (window as unknown as { changes: string[] }).changes),
      ).toEqual([]);
      expect(await rows()).toEqual(before);
    });

  test("the street and OpenStreetMap maps load", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("planfri:basemap", "on"));
    await page.goto(oslo);
    const basemap = page.locator("[data-basemap]");
    await expect(basemap).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
    await page.getByRole("button", { name: "Kartlag", exact: true }).click();
    await page.getByRole("button", { name: "Gatekart", exact: true }).click();
    await expect(basemap).toHaveAttribute("data-map-style", "streets");
    await expect(basemap).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
    // The menu stays open while layers are compared.
    await page.getByRole("button", { name: "OpenStreetMap", exact: true }).click();
    await expect(basemap).toHaveAttribute("data-map-style", "osm");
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

  test("the base map moves with the list's edge, in the same frame", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // Specs run without the base map unless they ask for it.
    await page.addInitScript(() => localStorage.setItem("planfri:basemap", "on"));
    await page.goto(oslo);
    const basemap = page.locator("[data-basemap]");
    await expect(page.locator(".leaflet-gl-layer")).toBeAttached();
    await page.getByRole("button", { name: "Skjul prosjektlisten", exact: true }).click();
    const panel = page.locator("#project-panel");
    await expect(panel).toHaveAttribute("data-sidebar-mode", "collapsed");
    await expect(basemap).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
    // Checked as the map takes its new size, before that frame is painted:
    // the base map's canvas already has the size and place to match.
    await page.locator(".leaflet-container").evaluate((element) => {
      const misfits: number[][] = [];
      Object.assign(window, { misfits });
      new ResizeObserver(() => {
        const map = element.getBoundingClientRect();
        const layer = element.querySelector(".leaflet-gl-layer")!;
        const gl = layer.getBoundingClientRect();
        const canvas = layer.querySelector("canvas")!;
        const width = canvas.width / devicePixelRatio;
        misfits.push(
          [
            gl.left - (map.left - map.width * 0.15),
            gl.width - map.width * 1.3,
            width - map.width * 1.3,
          ].map(Math.round),
        );
      }).observe(element);
    });
    await page.getByRole("button", { name: "Vis prosjektlisten", exact: true }).click();
    await expect(panel).toHaveAttribute("data-sidebar-mode", "normal");
    // The first entry is from before; the second, the map taking its size.
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { misfits: number[][] }).misfits.length,
        ),
      )
      .toBeGreaterThan(1);
    const misfits = await page.evaluate(
      () => (window as unknown as { misfits: number[][] }).misfits,
    );
    for (const misfit of misfits)
      for (const value of misfit) expect(Math.abs(value)).toBeLessThanOrEqual(1);
  });
});

test("a view of two places names both; each city is its own place", () => {
  const oslo = projectPlaces("Oslo", [59.91, 10.75]);
  const baerum = projectPlaces("Bærum", [59.9, 10.53]);
  const bergen = projectPlaces("Bergen", [60.39, 5.32]);
  const vestland = projectPlaces("Vestland", [61.2, 6.0]);
  expect(placeInView([oslo, oslo, baerum], 12)).toBe("Oslo og Bærum");
  expect(placeInView([baerum, baerum, oslo], 12)).toBe("Bærum og Oslo");
  expect(placeInView([oslo, oslo], 12)).toBe("Oslo");
  // A city and its county is the city's, not both.
  expect(placeInView([bergen, bergen, vestland], 12)).toBe("Bergen");
  // Zoomed out, only the two named already stay named.
  expect(placeInView([oslo, baerum], 10, "", 11)).toBe("");
  expect(placeInView([oslo, baerum], 10, "Oslo og Bærum", 10)).toBe(
    "Oslo og Bærum",
  );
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
  test("goes to the main cities first, then the rest A–Å, none marked", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,12");
    const trigger = page
      .getByRole("region", { name: "Filtrer prosjekter", exact: true })
      .getByRole("button", { name: "Sted: Oslo", exact: true });
    await trigger.click();
    const menu = page.getByRole("listbox", { name: "Sted", exact: true });
    const labels = await menu
      .getByRole("option")
      .evaluateAll((options) => options.map((option) => option.dataset.label));
    const main = 1 + mainCities.length;
    expect(labels.slice(0, main)).toEqual(["Norge", ...mainCities]);
    const rest = labels.slice(main) as string[];
    expect(rest.length).toBeGreaterThan(0);
    expect(rest).toEqual([...rest].sort((a, b) => a.localeCompare(b, "nb")));
    expect(rest).not.toContain("Stavanger");
    // A line sets the rest apart.
    await expect(menu.getByRole("separator")).toHaveCount(1);
    await expect(
      menu.locator('[data-label="Stavanger"] + [role="separator"]'),
    ).toHaveCount(1);
    // Oslo is where the map is, not a choice kept.
    await expect(menu.getByRole("option", { selected: true })).toHaveCount(0);
  });

  test("pins up to five places to its top, apart from the rest", async ({
    page,
  }) => {
    await page.goto("/?kart=59.9100,10.7500,12");
    const trigger = page
      .getByRole("region", { name: "Filtrer prosjekter", exact: true })
      .getByRole("button", { name: "Sted: Oslo", exact: true });
    await trigger.click();
    const menu = page.getByRole("listbox", { name: "Sted", exact: true });
    const labels = () =>
      menu
        .getByRole("option")
        .evaluateAll((options) => options.map((o) => o.dataset.label));
    const pin = (name: string) =>
      menu.getByRole("button", { name: `Fest ${name}`, exact: true });
    const unpin = (name: string) =>
      menu.getByRole("button", { name: `Løsne ${name}`, exact: true });
    const tooltip = page.locator('[role="tooltip"]:popover-open');
    // No counts, and no edit switch: the pin shows on hover.
    await expect(
      menu.locator('[data-slot="choice-option"] .tabular-nums'),
    ).toHaveCount(0);
    await expect(menu.getByRole("switch")).toHaveCount(0);
    await expect(pin("Bergen")).toHaveCSS("opacity", "0");
    await menu.getByRole("option", { name: "Bergen", exact: true }).hover();
    await expect(pin("Bergen")).toHaveCSS("opacity", "1");
    // Its tooltip says what it does.
    await pin("Bergen").hover();
    await expect(tooltip).toHaveText("Fest Bergen");
    await pin("Bergen").click();
    // Pinned, it moves up, and its tooltip says it unpins.
    await unpin("Bergen").hover();
    await expect(tooltip).toHaveText("Løsne Bergen");
    expect((await labels()).slice(0, 2)).toEqual(["Bergen", "Norge"]);
    await expect(
      menu.locator('[data-label="Bergen"] + [role="separator"]'),
    ).toHaveCount(1);
    // Pinned, it shows on hover too, filled.
    await page.mouse.move(0, 0);
    await expect(unpin("Bergen")).toHaveCSS("opacity", "0");
    await pin("Trondheim").click();
    await pin("Narvik").click();
    await pin("Bærum").click();
    await pin("Stavanger").click();
    expect((await labels()).slice(0, 6)).toEqual([
      "Bergen",
      "Trondheim",
      "Narvik",
      "Bærum",
      "Stavanger",
      "Norge",
    ]);
    await menu.getByRole("option", { name: "Oslo", exact: true }).hover();
    await shot(page, "place-menu-pins");
    // Five is the most; a sixth can't be pinned.
    await expect(pin("Oslo")).toHaveAttribute("aria-disabled", "true");
    await pin("Oslo").hover();
    await expect(tooltip).toHaveText("Du kan feste opptil 5");
    await pin("Oslo").click({ force: true });
    await expect(pin("Oslo")).toHaveCount(1);
    expect((await labels())[0]).toBe("Bergen");
    // The menu stays open throughout, and the pins stay after a reload.
    await expect(menu).toBeVisible();
    await page.reload();
    await trigger.click();
    expect((await labels()).slice(0, 6)).toEqual([
      "Bergen",
      "Trondheim",
      "Narvik",
      "Bærum",
      "Stavanger",
      "Norge",
    ]);
    // Unpinned, a place goes back among the rest.
    await unpin("Trondheim").click();
    const after = await labels();
    expect(after.slice(0, 5)).toEqual(["Bergen", "Narvik", "Bærum", "Stavanger", "Norge"]);
    expect(after.indexOf("Trondheim")).toBeGreaterThan(5);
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
      await page.waitForTimeout(1600);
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
      await page.waitForTimeout(1600);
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

    test("a longer place's name shows whole at once, its pill as wide as it from the start", async ({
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
      // The new words show at once, without fading in, and the pill is as
      // wide as they need from the first frame: it doesn't grow to them.
      expect(after.length).toBeGreaterThan(0);
      for (const frame of after) {
        expect(frame.fading).toBe(false);
        expect(frame.fits).toBe(true);
      }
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

    test("the count says what's in view in words; the place's scrolls to the rest", async ({
      page,
    }) => {
      await page.goto("/?kart=59.9100,10.7500,14");
      const drawer = page.locator("[data-explorer-drawer]");
      const visible = drawer.getByRole("status", {
        name: /^\d+ på kartet$/,
      });
      await expect(visible).toHaveText(/^\d+ på kartet$/);
      // The place's count scrolls to those out of view, as on desktop, and
      // takes the drawer from the middle height to the full one for them.
      await expectDrawerHeight(page, 0.58);
      const inPlace = drawer.getByRole("button", {
        name: /^\d+ prosjekte?r? i Oslo$/,
      });
      await inPlace.tap();
      await expectDrawerHeight(page, 1);
      await expect(
        drawer
          .getByRole("list", { name: "Utenfor kartet i Oslo" })
          .locator("[data-card-id]")
          .first(),
      ).toBeInViewport({ ratio: 1 });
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
      // At the full height, it comes down to the middle one.
      await page
        .getByRole("button", { name: "Utvid prosjektlisten", exact: true })
        .click();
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

    test("the switch at the sheet's bottom edits the pinned places", async ({
      page,
    }) => {
      await page.goto("/?kart=60.4400,5.3200,12");
      const trigger = page
        .locator("[data-explorer-drawer]")
        .getByRole("region", { name: "Filtrer prosjekter", exact: true })
        .getByRole("button", { name: /^Sted/ });
      await trigger.click();
      const sheet = page.getByRole("listbox", { name: "Sted", exact: true });
      const option = (name: string) =>
        sheet.getByRole("option", { name, exact: true });
      const pin = (name: string) =>
        sheet.getByRole("button", { name: `Fest ${name}`, exact: true });
      const edit = sheet.getByRole("switch", { name: "Rediger listen" });
      const labels = () =>
        sheet
          .getByRole("option")
          .evaluateAll((options) => options.map((o) => o.dataset.label));
      await expect(sheet).toBeVisible();
      // Until switched on, no pins; the switch stays in view at the bottom.
      await expect(sheet.locator("[data-slot=choice-pin]")).toHaveCount(0);
      await expect(edit).toBeInViewport();
      await edit.tap();
      // Editing, every place shows its pin, and nothing is pinned or chosen.
      await expect(edit).toHaveAttribute("aria-checked", "true");
      await expect(pin("Trondheim")).toBeVisible();
      await expect(pin("Bergen")).toBeVisible();
      // Norge can't be pinned: a tap on it neither pins nor chooses.
      await option("Norge").tap();
      await expect(sheet).toBeVisible();
      await expect(trigger).toHaveText("Bergen");
      // A pin, or the row itself, pins; pinned, its pin unpins.
      await pin("Trondheim").tap();
      await option("Oslo").tap();
      await expect(sheet).toBeVisible();
      expect((await labels()).slice(0, 2)).toEqual(["Trondheim", "Oslo"]);
      await expect(
        sheet.getByRole("button", { name: "Løsne Oslo", exact: true }),
      ).toBeVisible();
      await shot(page, "place-sheet-editing");
      // Switched off, the pins stay as they are, and taps choose again.
      await edit.tap();
      await expect(sheet.locator("[data-slot=choice-pin]")).toHaveCount(0);
      await option("Trondheim").tap();
      await expect(sheet).toBeHidden();
      await expect(trigger).toHaveText("Trondheim");
      // The pins stay; closing the sheet while editing ends it too.
      await trigger.click();
      expect((await labels()).slice(0, 2)).toEqual(["Trondheim", "Oslo"]);
      await expect(edit).toHaveAttribute("aria-checked", "false");
      await edit.tap();
      await page.keyboard.press("Escape");
      await expect(edit).toHaveAttribute("aria-checked", "false");
      await expect(sheet).toBeVisible();
    });

    test("the compact drawer names the place while the map is still moving", async ({
      page,
    }) => {
      // Near Bergen's edge, so the drag takes the view out of it.
      await page.goto("/?kart=60.4400,5.3600,11");
      const filters = page
        .locator("[data-explorer-drawer]")
        .getByRole("region", { name: "Filtrer prosjekter", exact: true });
      await foldList(page);
      const trigger = filters.getByRole("button", { name: /^Sted: / });
      await expect(trigger).toHaveText("Bergen");
      const start = page.url();
      // Renaming the pill mid-pan leaves the rest of the list as it is.
      const list = page.getByRole("region", { name: "Prosjektliste", exact: true });
      await list.evaluate((element) => {
        const win = window as unknown as { listChanges: number };
        win.listChanges = 0;
        new MutationObserver((records) => {
          win.listChanges += records.filter(
            (record) =>
              !(record.target as Element).closest?.("[data-slot=choice-select]") &&
              !record.target.parentElement?.closest("[data-slot=choice-select]"),
          ).length;
        }).observe(element, { childList: true, subtree: true, attributes: true });
      });
      // Bergen dragged off the screen: the finger still down, the map not
      // yet settled, the name has already let go of it.
      await touchMove(
        page,
        { x: 370, y: 200 },
        { x: 20, y: 200 },
        {
          before: async () => {
            await expect(trigger).not.toHaveText("Bergen");
            expect(page.url()).toBe(start);
            expect(
              await page.evaluate(
                () => (window as unknown as { listChanges: number }).listChanges,
              ),
            ).toBe(0);
          },
        },
      );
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
    // Covering the sidebar: the width is relative to the sidebar's, read
    // each time, since the sidebar widens to fit its header as it hydrates.
    const besideMap = async (name: string) => {
      const found = await box(name);
      const inner = await sidebar.evaluate((element) => element.clientWidth);
      return found && [found[0], found[1], found[2] - inner, found[3]];
    };

    // Forslag: a panel on its own URL, covering the whole sidebar.
    await page.getByRole("button", { name: "Konto", exact: true }).click();
    await accountMenuItem(page, /^Forslag/).click();
    const suggestions = page.locator('[data-sidebar-panel="suggestions"]');
    await expect(suggestions).toBeVisible();
    await expect(page).toHaveURL(/\/forslag\?kart=/);
    await expect(
      suggestions.getByRole("heading", { name: "Forslag", exact: true }),
    ).toBeVisible();
    await expect.poll(() => besideMap("suggestions")).toEqual([0, 0, 0, 800]);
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
    await expect.poll(() => besideMap("saved")).toEqual([0, 0, 0, 800]);
    await page.keyboard.press("Escape");
    await expect(saved).toHaveCount(0);
    await openOwnProfile(page);
    const account = page.locator('[data-sidebar-panel="account"]');
    await expect(account).toBeVisible();
    await expect(account.locator("[data-account-panel]")).toBeVisible();
    await expect.poll(() => besideMap("account")).toEqual([0, 0, 0, 800]);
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
  // Web Mercator pixels at `zoom`, as Leaflet places them.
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
    const box = (await page.locator(".leaflet-container").boundingBox())!;
    const [x, y] = toPixel(point);
    const [lat, lng] = toLatLng([
      x - at[0] + box.width / 2,
      y - at[1] + box.height / 2,
    ]);
    return `/?kart=${lat.toFixed(6)},${lng.toFixed(6)},${zoom}`;
  }
  async function show(page: Page, url: string) {
    await page.goto(url);
    await expect(page.locator("path[data-project-id]").first()).toBeAttached();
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
      const box = (await page.locator(".leaflet-container").boundingBox())!;
      const aside = (await page.locator("#project-panel").boundingBox())!;
      // The map starts where the sidebar ends: none of it lies behind.
      expect(Math.round(box.x)).toBe(Math.round(aside.x + aside.width));
      await show(page, await viewWith(page, east, [-8, 300]));
      await expect(listed(page, area.title)).toHaveCount(0);
      await show(page, await viewWith(page, east, [8, 300]));
      await expect(listed(page, area.title)).toBeVisible();
      // Just past the right and bottom edges is out too.
      const west = area.geometry.reduce((a, b) => (b[1] < a[1] ? b : a));
      await show(page, await viewWith(page, west, [box.width + 8, 300]));
      await expect(listed(page, area.title)).toHaveCount(0);
      const south = area.geometry.reduce((a, b) => (b[0] < a[0] ? b : a));
      await show(page, await viewWith(page, south, [300, -8]));
      await expect(listed(page, area.title)).toHaveCount(0);
      await show(page, await viewWith(page, north, [300, box.height + 8]));
      await expect(listed(page, area.title)).toHaveCount(0);
      await show(page, await viewWith(page, north, [300, box.height - 8]));
      await expect(listed(page, area.title)).toBeVisible();
    });

    test("an alignment counts where it runs, not across its bounding box", async ({
      page,
    }) => {
      await page.goto("/");
      const box = (await page.locator(".leaflet-container").boundingBox())!;
      // Within the line's extent, but well clear of its bend.
      const [start, , , end] = line.geometry;
      const corner: [number, number] = [end[0] + 0.004, start[1] - 0.004];
      await show(page, await viewWith(page, corner, [box.width / 2, box.height / 2]));
      await expect(listed(page, line.title)).toHaveCount(0);
      // No corner in view, only the middle of a side passing through.
      const [a, b] = line.geometry;
      const middle: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      await show(page, await viewWith(page, middle, [box.width / 2, box.height / 2]));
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
      const top = 844 - 107;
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
  // The server renders the menu, so a click can land before hydration.
  await expect(async () => {
    await sort.click();
    await expect(sort).toHaveAttribute("aria-expanded", "true", {
      timeout: 1000,
    });
  }).toPass();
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
  await expect(async () => {
    await sort.click();
    await expect(sort).toHaveAttribute("aria-expanded", "true", {
      timeout: 1000,
    });
  }).toPass();
  await page.keyboard.press("Escape");
  const press = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
  };

  // The search button opens the field, which takes focus and keeps it past
  // the release.
  const field = page.getByLabel("Søk etter prosjekt eller sted");
  await press(filters.getByRole("button", { name: "Søk", exact: true }));
  await expect(field).toBeFocused();
  await page.mouse.up();
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();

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
  await page
    .getByRole("group", { name: "Visning" })
    .getByRole("button", { name: "Utvidet" })
    .click();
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
  await expect(page.getByRole("menuitemcheckbox", { name: "Lagre" })).toBeVisible();
  await page.mouse.up();
  await expect(page.getByRole("menuitemcheckbox", { name: "Lagre" })).toBeVisible();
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
    test(`its frame is drawn whole at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      const section = page.locator("[data-welcome] section");
      await expect(section).toBeVisible();
      // Framed in ink inside the list's gutter: whatever clips the row (it
      // folds away) leaves the whole frame showing. Read once the page has
      // hydrated and laid out its own copy.
      const measure = () =>
        section.evaluate((element) => {
          const style = getComputedStyle(element);
          if (style.borderLeftWidth !== "1px" || style.borderRightWidth !== "1px") return false;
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
