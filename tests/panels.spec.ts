import { devices, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import { seedProjects } from "../scripts/seed-data";
import { projectPhotos, type Project } from "../app/lib/data";
import { type LegacyTimeline, upgradeProject } from "../app/lib/timeline";
import {
  accountMenuItem,
  addressOf,
  apart,
  createProject,
  drawnLayers,
  expect,
  expectDropdown,
  isLitUp,
  litUp,
  member,
  middleOf,
  mutation,
  newModerator,
  openAccountPlace,
  openDiscussion,
  openSaved,
  origin,
  projectAction,
  seedPath,
  shot,
  signIn,
  test,
  touchMove,
  uniqueName,
} from "./support";

const project = seedProjects[0];
const projectPath = seedPath(project);
/** A project without photos, its title in the bar. */
const photoless = seedProjects.find(
  (item) => projectPhotos(item).length === 0,
)!;
const photolessPath = seedPath(photoless);
/** How tall the area is that takes a press for `target`, through its middle. */
const pressHeight = async (target: Locator) => {
  await target.scrollIntoViewIfNeeded();
  return target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const middle = box.top + box.height / 2;
    // On it, or on a label that hands it the press.
    const takes = (y: number) => {
      const hit = document.elementFromPoint(x, y);
      return element.contains(hit) || Boolean(hit?.closest("label")?.contains(element));
    };
    let [top, bottom] = [middle, middle];
    while (takes(top - 1)) top--;
    while (takes(bottom + 1)) bottom++;
    return bottom - top + 1;
  });
};
/** Where a heading's capitals and first letter are on the page. */
const capitals = (heading: Locator) =>
  heading.evaluate((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const context = document.createElement("canvas").getContext("2d")!;
    // Measured at ten times the size: a glyph's ink box comes back in whole
    // pixels, which at the real size is up to a pixel off.
    const scale = 10;
    context.font = `${style.fontWeight} ${parseFloat(style.fontSize) * scale}px ${style.fontFamily}`;
    const metrics = context.measureText("H");
    // The ink of the first letter, past its side bearing.
    const first = context.measureText(element.textContent!.trim()[0]);
    const ascent = metrics.fontBoundingBoxAscent / scale;
    const content = ascent + metrics.fontBoundingBoxDescent / scale;
    const baseline =
      rect.top +
      parseFloat(style.paddingTop) +
      (parseFloat(style.lineHeight) - content) / 2 +
      ascent;
    const top = baseline - metrics.actualBoundingBoxAscent / scale;
    return {
      top,
      bottom: baseline,
      left:
        rect.left +
        parseFloat(style.paddingLeft) -
        first.actualBoundingBoxLeft / scale,
    };
  });

/**
 * The room between the project's title and its meta row, with the title as
 * it is and run long enough to wrap past the buttons beside it. Measured in
 * one pass from the top of its scroll, so nothing moves in between.
 */
const titleGaps = async (post: Locator) => {
  await expect(post.locator("[data-project-meta]")).toBeVisible();
  return post.evaluate(async (element) => {
    const title = element.querySelector<HTMLElement>("#project-card-title")!;
    const meta = element.querySelector("[data-meta-row]")!;
    element.querySelector("[data-project-scroll]")!.scrollTop = 0;
    const measure = () => {
      const range = document.createRange();
      range.selectNodeContents(title);
      const lines = new Set(
        [...range.getClientRects()].map((rect) => Math.round(rect.top)),
      ).size;
      const gap =
        meta.getBoundingClientRect().top - title.getBoundingClientRect().bottom;
      return { lines, gap: Math.round(gap) };
    };
    const short = measure();
    title.textContent =
      "Et prosjekt med et navn langt nok til å gå over flere linjer";
    // The header floats over the scroll, which makes room for it as it
    // grows (`useFloatingHeader` measures it as it resizes).
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    return { short, long: measure() };
  });
};

test("a wrapped project title keeps its room above the meta row", async ({
  page,
}) => {
  await page.goto(projectPath);
  const { short, long } = await titleGaps(page.locator("[data-project-post]"));
  expect(short.lines).toBe(1);
  expect(long.lines).toBeGreaterThan(1);
  expect(long.gap).toBe(short.gap);
});

test("a project shows its phase and its facts, and opens on its updates", async ({
  page,
}) => {
  await page.goto(projectPath);
  const post = page.locator("[data-project-post]");
  const phases = post.getByRole("list", { name: "Fase" });
  // Each step with its date, where it has one; "Ferdig" has the year.
  await expect(phases.getByRole("listitem")).toHaveText([
    "Foreslått",
    "Planstart, 2019",
    "Byggestart, apr. 2023",
    `Ferdig, ${project.year}`,
  ]);
  await expect(phases.locator("[aria-current=step]")).toHaveCount(1);
  await expect(phases).toHaveAttribute("data-phase-strip", project.status);
  // Under way with a start and a year it's due, the stretch to Ferdig fills
  // as far as time has come. Dated stretches are as long as the time they
  // span, so Byggestart (apr. 2023) sits between Planstart (2019) and Ferdig
  // by both: mid-2019 to mid-April 2023, then on to mid-2028.
  await expect(phases).toHaveAttribute("data-phase-active", "construction");
  const width = (phase: string) =>
    phases
      .locator(`[data-phase=${phase}]`)
      .evaluate((element) => element.getBoundingClientRect().width);
  const mid = (year: number, month = 7) => Date.UTC(year, month - 1, 1);
  const spans =
    (mid(Number(project.year)) - Date.UTC(2023, 3, 16)) /
    (Date.UTC(2023, 3, 16) - mid(2019));
  expect((await width("construction")) / (await width("planned"))).toBeCloseTo(
    spans,
    1,
  );
  // The page knows the time once it has hydrated; the server renders none.
  const fill = () =>
    phases
      .locator("[data-phase-progress]")
      .getAttribute("data-phase-progress")
      .then(Number);
  await expect.poll(fill).toBeGreaterThan(0);
  expect(await fill()).toBeLessThanOrEqual(1);
  await expect(post.locator("[data-project-meta]")).toContainText(
    project.developer,
  );
  const tabs = post.locator("#project-sections").getByRole("button");
  await expect(tabs.first()).toHaveText(/^Oppdateringer/);
  await expect(tabs.first()).toHaveAttribute("aria-pressed", "true");
  // Every point across the gap between two tabs presses one of them.
  await tabs.first().scrollIntoViewIfNeeded();
  const [left, right] = [(await tabs.nth(0).boundingBox())!, (await tabs.nth(1).boundingBox())!];
  const dead = await page.evaluate(
    ({ from, to, y }) => {
      const missed: number[] = [];
      for (let x = from; x <= to; x++)
        if (!document.elementFromPoint(x, y)?.closest("#project-sections button")) missed.push(x);
      return missed;
    },
    { from: Math.ceil(left.x + left.width), to: Math.floor(right.x), y: Math.round(left.y + left.height / 2) },
  );
  expect(dead).toEqual([]);
  // Guests get a quiet line between the tabs and the comments, and the
  // comments' order sits on the tabs' line, with no count.
  await openDiscussion(page);
  const discussion = post.getByRole("region", { name: "Kommentarer", exact: true });
  const line = discussion.locator("[data-login-to-comment]");
  await expect(line).toBeVisible();
  const comment = discussion.locator("[data-comment-id]").first();
  expect((await line.boundingBox())!.y).toBeLessThan(
    (await comment.boundingBox())!.y,
  );
  const sort = post
    .locator("#project-sections")
    .getByRole("button", { name: /^Sorter kommentarer:/ });
  await expect(sort).toBeVisible();
  expect(
    Math.abs(
      (await sort.boundingBox())!.y +
        (await sort.boundingBox())!.height / 2 -
        ((await tabs.first().boundingBox())!.y +
          (await tabs.first().boundingBox())!.height / 2),
    ),
  ).toBeLessThan(3);
  // No count of its own; the notice of the newest update's comments aside.
  await expect(discussion.getByText(/^\d+ kommentar(er)?$/)).toHaveCount(0);
});

test.describe("login prompt", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("signed out, the header offers a labelled log-in button and no suggesting", async ({
    page,
  }) => {
    await page.goto("/");
    const header = page.locator("[data-explorer-pill]");
    const login = header.getByRole("button", { name: "Logg inn", exact: true });
    await expect(login).toBeVisible();
    await expect(login).toHaveText("Logg inn");
    await expect(header.getByRole("button", { name: /prosjekt$/ })).toHaveCount(0);
    // As tall as it is clear, on the line its icon neighbours share.
    const middle = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return Math.round(rect.top + rect.height / 2);
    };
    expect(await login.evaluate(middle)).toBe(
      await header.getByRole("button", { name: "Innstillinger", exact: true }).evaluate(middle),
    );
    await shot(page, "header-logged-out");
    await login.click();
    const prompt = page.getByRole("dialog", { name: "Logg inn" });
    await expect(prompt).toBeVisible();
    await expect(
      prompt.getByRole("button", { name: "Logg inn med Google" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(prompt).toHaveCount(0);
    await expect(login).toBeFocused();
  });

  test("signed out, the theme switches from the pill's settings menu and stays", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    const header = page.locator("[data-explorer-pill]");
    const root = page.locator("html");
    // Signed out too, the settings menu holds dark mode (and the views),
    // not a button of its own.
    await expect(header.locator("[data-theme-toggle]")).toHaveCount(0);
    const settings = header.getByRole("button", { name: "Innstillinger", exact: true });
    const dark = page
      .getByRole("menu", { name: "Innstillinger" })
      .getByRole("menuitemcheckbox", { name: "Mørk modus" });
    await settings.click();
    // Nothing but the views and dark mode.
    const menu = page.getByRole("menu", { name: "Innstillinger" });
    await expect(
      menu.locator('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'),
    ).toHaveText(["Kompakt", "Utvidet", "Tegnforklaring", "Mørk modus", "Lesemodus"]);
    await expect(menu.getByRole("menuitem")).toHaveCount(0);
    await expect(dark).toHaveAttribute("aria-checked", "false");
    await dark.click();
    await expect(root).toHaveAttribute("data-theme", "dark");
    await expect(dark).toHaveAttribute("aria-checked", "true");
    // Kept: the server renders it on the next visit.
    await page.reload();
    await expect(root).toHaveAttribute("data-theme", "dark");
    await settings.click();
    await expect(dark).toHaveAttribute("aria-checked", "true");
    await dark.click();
    // Back to what the system shows, it follows the system again.
    await expect(root).not.toHaveAttribute("data-theme", /.+/);
    await expect(dark).toHaveAttribute("aria-checked", "false");
  });

  test("actions that need an account say why in a toast", async ({ page }) => {
    const prompt = page.getByRole("dialog", { name: "Logg inn" });
    await page.goto(projectPath);
    const post = page.locator("[data-project-post]");
    await expect(post).toBeVisible();
    await projectAction(page, "Lagre");
    const toast = page
      .locator(".toast")
      .filter({ hasText: "Du må være logget inn for å lagre prosjekter." });
    await expect(toast).toBeVisible();
    await expect(prompt).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(projectPath));
    await shot(page, "desktop-login-toast");
    // The toast offers to log in.
    await toast.getByRole("button", { name: "Logg inn", exact: true }).click();
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Lukk", exact: true }).click();
    await expect(prompt).toHaveCount(0);

    // A link that says "Logg inn" logs in.
    await openDiscussion(page);
    await post
      .getByRole("button", { name: "Logg inn", exact: true })
      .first()
      .click();
    await expect(prompt).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(prompt).toHaveCount(0);
  });
});

test.describe("desktop panels", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("moderators fill a new project, or an edit, from pasted research", async ({
    page,
    context,
  }) => {
    await signIn(
      context,
      await newModerator(),
    );
    await page.goto("/");
    await page
      .getByRole("region", { name: "Prosjektliste" })
      .getByRole("button", { name: "Legg til prosjekt", exact: true })
      .click();
    const editor = page.locator("[data-project-editor]");
    await shot(page, "raw-input-button");
    await editor.getByRole("button", { name: "Lim inn rådata" }).click();
    const research = {
      planfri: 1,
      title: "Dobbeltspor Testby",
      categories: ["Jernbane", "Bane"],
      city: "Østfold",
      district: "Testby",
      status: "construction",
      timeline: { planned: "2014", construction: "2019-06", completed: "2029" },
      skip: ["proposed"],
      events: [
        {
          date: "2019-03",
          title: "Reguleringsplan vedtatt",
          body: "Bystyret vedtok planen.",
          source: "https://www.testby.kommune.no/vedtak",
        },
      ],
      sources: {
        construction: "https://www.banenor.no/testby/byggestart",
        description: "https://www.banenor.no/testby",
      },
      description: "Nytt dobbeltspor gjennom Testby.\n\n(Fra Bane NOR)",
      developer: "Bane NOR",
      website: "https://www.banenor.no/testby",
    };
    // Pasting it, code fence and all, fills the form at once.
    await editor.getByLabel("Rådata").evaluate((field, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      field.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, `\`\`\`json\n${JSON.stringify(research, null, 2)}\n\`\`\``);
    await expect(editor.getByLabel("Rådata")).toHaveCount(0);
    await expect(editor.getByLabel("Prosjektnavn")).toHaveValue("Dobbeltspor Testby");
    await expect(editor.locator('[data-field="categories"]')).toContainText("Jernbane");
    await expect(editor.getByLabel("Sted", { exact: true })).toHaveValue("Østfold");
    await expect(editor.getByLabel("Område / bydel")).toHaveValue("Testby");
    const timeline = editor.locator('[data-field="timeline"]');
    await expect(timeline.getByRole("radio", { name: "Under bygging" })).toBeChecked();
    await expect(timeline.getByRole("textbox", { name: "Foreslått dato" })).toHaveCount(0);
    await expect(
      timeline.getByRole("textbox", { name: "Planstart", exact: true }),
    ).toHaveValue("2014");
    await expect(
      timeline.getByRole("textbox", { name: "Byggestart", exact: true }),
    ).toHaveValue("06.2019");
    await expect(
      timeline.getByRole("textbox", { name: "Ferdigår", exact: true }),
    ).toHaveValue("2029");
    await expect(
      timeline.getByRole("textbox", { name: "Hendelse", exact: true }),
    ).toHaveValue("Reguleringsplan vedtatt");
    // Each event's text and source, and each phase's, under the timeline.
    const details = timeline.getByRole("list", { name: "Kilder og detaljer" });
    await expect(
      details.getByRole("textbox", { name: "Tekst om Reguleringsplan vedtatt" }),
    ).toHaveValue("Bystyret vedtok planen.");
    await expect(
      details.getByRole("textbox", { name: "Kilde for Reguleringsplan vedtatt" }),
    ).toHaveValue("https://www.testby.kommune.no/vedtak");
    await expect(
      details.getByRole("textbox", { name: "Kilde for byggestart" }),
    ).toHaveValue("https://www.banenor.no/testby/byggestart");
    await expect(editor.getByLabel("Beskrivelse")).toHaveValue(/\(Fra Bane NOR\)$/);
    await expect(editor.getByLabel("Tekstens kilde")).toHaveValue(
      "https://www.banenor.no/testby",
    );
    await expect(editor.getByLabel("Utvikler", { exact: true })).toHaveValue("Bane NOR");
    await expect(editor.getByLabel("Prosjektlenke")).toHaveValue("https://www.banenor.no/testby");
    // It says what it filled, what's left to do, and what it couldn't use.
    const summary = editor.locator("[data-raw-input]");
    await expect(summary).toContainText(
      "Fylte ut prosjektnavn, kategori, sted, tidslinje, beskrivelse, utvikler og prosjektlenke. Gjenstår: kart.",
    );
    await expect(summary).toContainText("Kjenner ikke kategorien «Bane»");
    await shot(page, "raw-input-filled");

    // Text that isn't research says so, and fills nothing.
    await editor.getByRole("button", { name: "Lim inn rådata" }).click();
    await editor.getByLabel("Rådata").fill("Dobbeltspor Moss");
    await editor.getByRole("button", { name: "Fyll ut" }).click();
    await expect(editor.getByText("Fant ingen prosjektdata i teksten")).toBeVisible();
    await editor.getByRole("button", { name: "Avbryt", exact: true }).first().click();
    await expect(editor.getByLabel("Rådata")).toHaveCount(0);

    // Editing a project, it fills what it names, each change marked.
    await page.goto(projectPath);
    await projectAction(page, "Rediger prosjekt");
    await page.getByRole("button", { name: "Lim inn rådata" }).click();
    await page
      .getByLabel("Rådata")
      .fill(JSON.stringify({ planfri: 1, developer: "Testbyggeren AS" }));
    await page.getByRole("button", { name: "Fyll ut" }).click();
    const developer = page.locator('[data-field="developer"]');
    await expect(developer.getByRole("textbox", { name: "Utvikler", exact: true })).toHaveValue(
      "Testbyggeren AS",
    );
    // Research pasted anywhere in the editor fills it as well; other JSON
    // doesn't.
    await developer.getByRole("textbox", { name: "Utvikler", exact: true }).evaluate((field, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      field.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, JSON.stringify({ planfri: 1, budget: "4,2 mrd." }));
    await expect(developer.getByRole("textbox", { name: "Utvikler", exact: true })).toHaveValue("Testbyggeren AS");
    await expect(page.locator("[data-raw-input]")).toContainText("Fylte ut budsjett");
    await developer.getByRole("textbox", { name: "Utvikler", exact: true }).evaluate((field, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      field.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, JSON.stringify({ developer: "Ikke research" }));
    await expect(developer.getByRole("textbox", { name: "Utvikler", exact: true })).toHaveValue("Testbyggeren AS");
    await expect(developer).toHaveAttribute("data-changed", "true");
    await expect(page.locator("[data-field][data-changed]")).toHaveCount(2);

    // With research on the clipboard, the button fills from it at once.
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(() =>
      navigator.clipboard.writeText(JSON.stringify({ planfri: 1, developer: "Utklippstavla AS" })),
    );
    await page.getByRole("button", { name: "Lim inn rådata" }).click();
    await expect(developer.getByRole("textbox", { name: "Utvikler", exact: true })).toHaveValue("Utklippstavla AS");
    await expect(page.getByLabel("Rådata")).toHaveCount(0);
  });
});

test.describe("map menu", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("right-clicking the map starts a project there, zoomed in", async ({
    browser,
  }) => {
    const moderator = await newModerator();
    const person = await member({ username: uniqueName("map_menu") });
    const open = async (account: typeof person) => {
      const context = await browser.newContext({
        baseURL: origin,
        viewport: { width: 1280, height: 800 },
      });
      await signIn(context, account);
      const page = await context.newPage();
      await page.goto("/?kart=60.3913,5.3221,13");
      const map = page.locator("[data-project-map] [data-map-view]");
      await expect(map).toBeVisible();
      const box = (await map.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      // It opens as the button goes down, and stays open on release.
      await page.mouse.down({ button: "right" });
      await expect(page.locator("[data-map-menu]")).toBeVisible();
      await page.mouse.up({ button: "right" });
      return page;
    };

    const page = await open(moderator);
    const menu = page.locator("[data-map-menu]");
    await expect(menu).toBeVisible();
    await shot(page, "map-menu");
    const google = menu.getByRole("menuitem", { name: "Åpne Google Maps her" });
    await expect(google).toHaveAttribute("target", "_blank");
    await expect(google).toHaveAttribute(
      "href",
      /^https:\/\/www\.google\.com\/maps\/@\?api=1&map_action=map&center=60\.39\d*,5\.32\d*&zoom=13$/,
    );
    await menu.getByRole("menuitem", { name: "Legg til prosjekt her" }).click();
    await expect(menu).toHaveCount(0);
    const editor = page.locator("[data-project-editor]");
    await expect(editor.getByLabel("Sted", { exact: true })).toHaveValue("Bergen");
    // Close enough in to draw at: tens of metres, not the city.
    await expect(
      page.locator("[data-draw-surface-map] [data-map-scale]"),
    ).toHaveText("50 m");
    await page.context().close();

    const memberPage = await open(person);
    await memberPage
      .locator("[data-map-menu]")
      .getByRole("menuitem", { name: "Foreslå prosjekt her" })
      .click();
    await expect(
      memberPage.getByRole("heading", { name: "Foreslå prosjekt" }),
    ).toBeVisible();
    await expect(
      memberPage
        .locator("[data-project-editor]")
        .getByLabel("Sted", { exact: true }),
    ).toHaveValue("Bergen");
    await memberPage.context().close();
  });
});

test.describe("mobile panels", () => {
  test.use({
    viewport: devices["iPhone 13"].viewport,
    userAgent: devices["iPhone 13"].userAgent,
    hasTouch: true,
    isMobile: true,
  });

  test("a wrapped project title keeps its room above the meta row", async ({ page }) => {
    await page.goto(projectPath);
    const { short, long } = await titleGaps(
      page.locator('[data-panel-drawer="project"] [data-project-post]'),
    );
    expect(short.lines).toBe(1);
    expect(long.lines).toBeGreaterThan(1);
    expect(long.gap).toBe(short.gap);
  });

  test("names, links and dates in small type take a press 44px tall", async ({
    page,
    context,
  }) => {
    await page.goto("/apne-data");
    for (const format of ["GeoJSON", "CSV"])
      expect(
        await pressHeight(page.getByRole("link", { name: `Last ned alt som ${format}` })),
      ).toBeGreaterThanOrEqual(43);
    // A comment's author and their reply's, and a date in the editor.
    await signIn(context, await member({ username: uniqueName("finger") }));
    await page.goto(projectPath);
    await openDiscussion(page);
    for (const id of ["c1", "c2"])
      expect(
        await pressHeight(
          page.locator(`[data-comment-id="${id}"] [data-identity-row] > a`).first(),
        ),
      ).toBeGreaterThanOrEqual(43);
    await page.getByRole("button", { name: "Handlinger" }).click();
    await page
      .getByRole("dialog", { name: "Handlinger" })
      .getByRole("button", { name: "Foreslå endring", exact: true })
      .click();
    const timeline = page.locator('[data-field="timeline"]');
    const date = timeline.getByRole("textbox", { name: "Foreslått dato" });
    expect(await pressHeight(date)).toBeGreaterThanOrEqual(43);
    // Its name takes the press too, past the dot that removes the step.
    const box = (await date.boundingBox())!;
    await page.touchscreen.tap(box.x + 10, box.y - 6);
    await expect(date).toBeFocused();
  });

  test("a project's header floats over its sheet, under its grip, as every panel's", async ({
    page,
  }) => {
    await page.goto(photolessPath);
    const drawer = page.locator('[data-panel-drawer="project"]');
    await expect(drawer.locator("[data-project-post]")).toBeVisible();
    const header = (await drawer.locator("[data-project-header]").boundingBox())!;
    const title = (await drawer.locator("#project-card-title").boundingBox())!;
    const close = (await drawer.locator("[data-project-close]").boundingBox())!;
    // The title's first line and close stand level at the header's top.
    expect(Math.abs(title.y + 16 - (close.y + close.height / 2))).toBeLessThanOrEqual(3);
    expect(close.y - header.y).toBeLessThanOrEqual(10);
    // Its content scrolls under it, through the header's blur: no sheet
    // of its own below it.
    await expect(drawer.locator("[data-project-header] > [data-edge-blur=top]")).toHaveCount(1);
    const scroll = (await drawer.locator("[data-project-scroll]").boundingBox())!;
    // Cut 2px down (`--sheet-lip`), where the sheet's corners are clear of it.
    expect(Math.round(scroll.y - header.y)).toBe(2);
  });

  test("Vis mindre sticks to the bottom at once, as a paper bar", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 340 });
    await page.goto(projectPath);
    const drawer = page.locator('[data-panel-drawer="project"]');
    const toggle = drawer.locator('[aria-controls^="intro-"]');
    await toggle.evaluate((element) => element.scrollIntoView({ block: "end" }));
    await toggle.click();
    // Stuck at once: nothing slides there.
    await expect(toggle).toHaveAttribute("data-stuck", "true");
    await expect(toggle).not.toHaveAttribute("data-moving");
    await toggle.click();
    await expect(toggle).toHaveAttribute("data-stuck", "false");
    await expect(toggle).toHaveAccessibleName("Les mer");
  });
});

test.describe("desktop headers", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a project's actions wait in its menu, beside the close button", async ({
    page,
  }) => {
    await page.goto(photolessPath);
    const post = page.locator("[data-project-post]");
    await expect(post).toBeVisible();
    const actions = post.locator("[data-project-actions]");
    const menu = actions.getByRole("button", { name: "Flere valg" });
    await expect(menu).toBeVisible();
    // Saving stands there by its name; nothing else shares the bar.
    await expect(actions.getByRole("button")).toHaveCount(3);
    await expect(actions.locator("[data-project-save]")).toContainText("Lagre");
    const box = (selector: string) =>
      post.locator(selector).first().evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, middle: rect.top + rect.height / 2 };
      });
    // The menu sits level with the close button.
    const close = await box("[data-project-close]");
    expect(Math.round((await box("[data-overflow-menu]")).middle)).toBe(
      Math.round(close.middle),
    );
    // The buttons stand at the header's top, level with the title's
    // first line.
    const bar = await box("[data-project-header]");
    const title = await box("#project-card-title");
    expect(close.top - bar.top).toBeLessThanOrEqual(12);
    expect(Math.abs(title.top + 16 - close.middle)).toBeLessThanOrEqual(3);
    await shot(page, "desktop-project-header");

    // The menu's button has no tooltip: straight from one that has, which
    // is when the next shows at once.
    const tooltip = page.locator('[role="tooltip"]:popover-open');
    await actions.getByRole("button", { name: "Lagre", exact: true }).hover();
    await expect(tooltip).toHaveText("Lagre, og få varsel når noe endrer seg");
    await menu.hover();
    await expect(tooltip).toHaveCount(0);

    await menu.click();
    const items = page.getByRole("menu").locator("[data-overflow-action]");
    // Saving has its own cell beside it, so the menu holds the rest.
    await expect(items).toHaveText([
      "Foreslå endring",
      "Kopier lenke",
      "Lesemodus",
      "Bygg inn",
      "Historikk",
    ]);
    await shot(page, "desktop-project-header-menu");
    await page.keyboard.press("Escape");
    // Signed out, saving asks to log in.
    await actions.getByRole("button", { name: "Lagre", exact: true }).click();
    await expect(page.locator(".toast")).toContainText("lagre prosjekter");
  });

  test("a project's menu keeps the panel from hovering, its button aside", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(photolessPath);
    const post = page.locator("[data-project-post]");
    await expectDropdown(
      page,
      post
        .locator("[data-project-actions]")
        .getByRole("button", { name: "Flere valg" }),
      page.getByRole("menu"),
      post.locator("#project-card-title"),
    );
  });

  test("a project's menu works from the keyboard and gives focus back to its button", async ({
    page,
  }) => {
    await page.goto(photolessPath);
    const trigger = page
      .locator("[data-project-actions]")
      .getByRole("button", { name: "Flere valg" });
    const menu = page.getByRole("menu");
    const rows = menu.locator("[data-overflow-action]");
    // Enter opens it on its first row; the arrows, Home and End move and
    // wrap, and a letter goes to the row it begins.
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(rows.first()).toBeFocused();
    await expect(rows.first()).toHaveAttribute("data-highlighted", "");
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("b");
    await expect(menu.getByRole("menuitem", { name: "Bygg inn" })).toBeFocused();
    // Escape closes it, back on the button; ArrowUp opens it on its last row.
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("ArrowUp");
    await expect(rows.last()).toBeFocused();
    // The pointer highlights what it is over; leaving the rows, nothing.
    await rows.nth(1).hover();
    await expect(rows.nth(1)).toHaveAttribute("data-highlighted", "");
    await expect(rows.last()).not.toHaveAttribute("data-highlighted", "");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });

  test("a project's photo follows its place, figures and phases on desktop", async ({
    page,
  }) => {
    await page.goto(projectPath);
    const post = page.locator("[data-project-post]");
    const top = (locator: Locator) =>
      locator.evaluate((element) => element.getBoundingClientRect().top);
    const gallery = post.getByRole("group", { name: `Bilder av ${project.title}` });
    await expect(gallery).toBeVisible();
    // The title in the bar, beside its buttons.
    expect(await post.locator("header #project-card-title").count()).toBe(1);
    expect(await top(post.locator("[data-project-plate]"))).toBeGreaterThan(
      await top(post.locator("[data-meta-row]").first()),
    );
    expect(await top(post.locator("[data-phase-strip]"))).toBeGreaterThan(
      await top(post.locator("[data-project-plate]")),
    );
    expect(await top(gallery)).toBeGreaterThan(
      await top(post.locator("[data-phase-strip]")),
    );
    // Asked for what the project lacks, a guest is asked to log in.
    await post
      .locator("[data-suggest-change]")
      .getByRole("button", { name: "Foreslå budsjett" })
      .click();
    await expect(page.locator(".toast")).toContainText("foreslå endringer");
  });

  test("members suggest the figures a project lacks from under the intro", async ({
    page,
    context,
  }) => {
    await signIn(context, await member({ username: uniqueName("corrector") }));
    await page.goto(projectPath);
    const post = page.locator("[data-project-post]");
    // The seed's projects have no budget.
    const line = post.locator("[data-suggest-change]");
    await expect(line.getByRole("button")).toHaveText(["Budsjett"]);
    // Nothing missing is left out of the figures, not shown as a dash.
    await expect(post.locator("[data-project-plate]")).not.toContainText("–");
    await expect(post.locator('[data-figure="budget"]')).toHaveCount(0);
    // Pressed, the editor opens on it.
    await line.getByRole("button", { name: "Foreslå budsjett" }).click();
    await expect(post.getByRole("textbox", { name: "Prosjektnavn" })).toBeVisible();
    await expect(post.getByRole("textbox", { name: "Budsjett", exact: true })).toBeFocused();
  });

  test("a project loaded on its own page stands out on the map", async ({
    page,
  }) => {
    await page.goto(projectPath);
    await expect(page.locator("[data-project-post]")).toBeVisible();
    const shape = page.locator(`[data-project-id="${project.id}"]`).first();
    await expect(shape).toHaveClass(/is-selected/);
    // Over the rest, at full strength, while the others step back.
    await expect
      .poll(async () => litUp(await drawnLayers(page, project.id)))
      .toEqual(isLitUp);
    // Another project in sight, drawn faint.
    const others = await page.evaluate(() =>
      [...document.querySelectorAll("[data-map-stand-ins] [data-project-id]:not([hidden]):not(.is-selected)")]
        .filter((element) => {
          const box = element.getBoundingClientRect();
          return box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight;
        })
        .map((element) => element.getAttribute("data-project-id")!),
    );
    let faint = 0;
    for (const id of others) {
      const drawn = Object.values(await drawnLayers(page, id));
      if (!drawn.length) continue;
      for (const { opacity } of drawn) expect(opacity).toBeLessThanOrEqual(0.4);
      faint++;
    }
    expect(faint).toBeGreaterThan(0);
  });

  test("moderators delete a project from its edit menu, after asking", async ({
    page,
    context,
    request,
  }) => {
    const moderator = await newModerator();
    const someone = await member({ username: uniqueName("delete_member") });
    const id = `test-project-${randomUUID()}`;
    const title = `Slettes ${id.slice(-6)}`;
    const fresh = { ...apart(project), id, title, updates: [] };
    const post = (data: unknown, account = moderator) =>
      mutation(request, "/api/community", data, account);
    expect((await post({ action: "project", project: fresh, create: true })).ok()).toBe(true);
    expect(
      (await post({ action: "comment", projectId: id, text: "Hei" }, someone)).ok(),
    ).toBe(true);
    expect((await post({ action: "save", projectId: id, saved: true }, someone)).ok()).toBe(true);
    // Only moderators may delete.
    expect(
      (await post({ action: "delete-project", projectId: id }, someone)).status(),
    ).toBe(403);

    await signIn(context, moderator);
    await page.goto(`${await addressOf(id)}`);
    const panel = page.locator("[data-project-post]");
    await expect(panel.locator("#project-card-title")).toHaveText(title);
    // Deleting waits in edit mode's menu, not the project's own.
    await panel
      .locator("[data-project-actions]")
      .getByRole("button", { name: "Flere valg" })
      .click();
    await expect(
      page.getByRole("menuitem", { name: "Slett prosjekt" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await projectAction(page, "Rediger prosjekt");
    await projectAction(page, "Slett prosjekt");
    const confirm = page.getByRole("dialog", { name: "Slette prosjektet?" });
    await expect(confirm).toContainText(title);
    await shot(page, "delete-project-confirm");
    // Cancelling keeps it.
    await confirm.getByRole("button", { name: "Avbryt" }).click();
    await expect(confirm).toHaveCount(0);
    await projectAction(page, "Slett prosjekt");
    await confirm.getByRole("button", { name: "Slett prosjekt" }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByText("Prosjektet er slettet")).toBeVisible();
    await expect(page).not.toHaveURL(/prosjekt/);
    await expect(page.getByText(title)).toHaveCount(0);

    // Gone for everyone, with its discussion and saves.
    const data = await (
      await request.get("/api/community", {
        headers: { Cookie: `${someone.cookie.name}=${someone.cookie.value}` },
      })
    ).json();
    expect(data.projects.some((item: { id: string }) => item.id === id)).toBe(false);
    expect(data.saved).not.toContain(id);
    expect(data.activity[id]).toBeUndefined();
    expect((await request.get(`/api/comments?project=${id}`)).ok()).toBe(true);
    expect(
      (await (await request.get(`/api/comments?project=${id}`)).json()).comments,
    ).toEqual([]);
    expect((await post({ action: "delete-project", projectId: id })).status()).toBe(404);
  });

  test("Lagret and Forslag carry their title in the same place", async ({
    page,
    context,
  }) => {
    // Forslag is the moderators'.
    await signIn(
      context,
      await newModerator(),
    );
    let reference: Awaited<ReturnType<typeof capitals>> | undefined;
    let closeReference: number | undefined;
    const level = async (name: string) => {
      const panel = page.locator(`[data-sidebar-panel="${name}"]`);
      const title = await capitals(panel.getByRole("heading", { level: 1 }));
      const close = await panel
        .locator("[data-sidebar-close]")
        .evaluate((element) => element.getBoundingClientRect().top);
      const top = await panel.evaluate((element) => element.getBoundingClientRect().top);
      reference ??= title;
      expect(Math.abs(title.top - reference.top)).toBeLessThanOrEqual(1);
      expect(Math.abs(title.left - reference.left)).toBeLessThanOrEqual(1);
      // Close stands in the same place in both, within the header's top.
      closeReference ??= close - top;
      expect(Math.abs(close - top - closeReference)).toBeLessThanOrEqual(1);
      expect(close - top).toBeLessThan(title.bottom - top);
    };
    await page.goto("/forslag");
    await expect(page.locator('[data-sidebar-panel="suggestions"]')).toBeVisible();
    await level("suggestions");
    await page.goto("/");
    await openSaved(page);
    await expect(page.locator('[data-sidebar-panel="saved"]')).toBeVisible();
    await level("saved");
    await shot(page, "desktop-saved-header");
  });
});

test.describe("flows stay in the explorer", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("Forslag's link, signed out, says to log in over the list", async ({
    page,
  }) => {
    await page.goto("/forslag");
    await expect(page.locator(".toast")).toContainText("se forslag");
    await expect(page).toHaveURL(/:\d+\/(\?|$)/);
    await expect(
      page.getByRole("region", { name: "Prosjektliste", exact: true }),
    ).toBeVisible();
  });

  test("signing out and own settings stay where they are", async ({
    page,
    context,
  }) => {
    const person = await member({ username: uniqueName("flow") });
    await signIn(context, person);
    // Settings open from the menu in a dialog over the map, in place.
    await page.goto("/?kart=59.9100,10.7500,13");
    await openAccountPlace(page, "Innstillinger");
    const account = page.getByRole("dialog", { name: "Innstillinger" });
    await expect(
      account.getByRole("heading", { name: "Innstillinger" }),
    ).toBeVisible();
    await expect(page).not.toHaveURL(/\/konto/);
    await account.getByRole("button", { name: "Logg ut", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Logg ut?" })
      .getByRole("button", { name: "Logg ut", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Logg inn", exact: true }).first(),
    ).toBeVisible();
    await expect(account).toHaveCount(0);
    await expect(page.getByText("Du er logget ut")).toBeVisible();
    await expect(page).toHaveURL(/:\d+\/\?kart=59\.91/);
  });
});

test.describe("account menu", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the account's pill opens one's own places, and logs out", async ({
    page,
    context,
  }) => {
    const person = await member({ username: uniqueName("menu") });
    await signIn(context, person);
    await page.goto("/?kart=59.9100,10.7500,13");
    const pill = page.locator("[data-explorer-pill]");
    const trigger = page.getByRole("button", { name: "Konto", exact: true });
    await trigger.click();
    // The avatar's card previews the profile, with the way to all of it,
    // and logging out last.
    const menu = page.getByRole("menu", { name: "Konto" });
    await expect(menu.locator("[data-profile-card]")).toContainText(person.username!);
    await expect(menu.locator("[data-profile-card]")).toContainText("Medlem siden");
    await expect(menu.getByRole("menuitem")).toHaveText(["Gå til profil", "Logg ut"]);
    await shot(page, "account-menu");
    await menu.getByRole("menuitem", { name: "Gå til profil" }).click();
    const account = page.locator('[data-sidebar-panel="account"]');
    await expect(account.locator("[data-public-profile]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();

    // Settings: the list's views, the legend, dark mode and the way to every setting,
    // in that order. Members have no suggestions page, nor a moderator's
    // view to leave.
    const settingsButton = pill.getByRole("button", { name: "Innstillinger", exact: true });
    const settingsMenu = page.getByRole("menu", { name: "Innstillinger" });
    await settingsButton.click();
    await expect(
      settingsMenu.locator('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'),
    ).toHaveText(["Kompakt", "Utvidet", "Tegnforklaring", "Mørk modus", "Lesemodus", "Innstillinger"]);
    await expect(settingsMenu.getByRole("menuitem")).toHaveText(["Innstillinger"]);
    await expect(settingsMenu.getByRole("menuitemcheckbox")).toHaveText(["Tegnforklaring", "Mørk modus", "Lesemodus"]);
    await expect(
      settingsMenu.getByRole("group", { name: "Visning" }).getByRole("menuitemradio"),
    ).toHaveText(["Kompakt", "Utvidet"]);
    await expect(settingsMenu.getByText(/forslag|Ettersyn/i)).toHaveCount(0);
    await expect(pill.locator("[data-moderator-menu]")).toHaveCount(0);
    await settingsMenu.getByRole("menuitem", { name: "Innstillinger" }).click();
    // A dialog over the map, not a panel in the sidebar.
    const settingsDialog = page.getByRole("dialog", { name: "Innstillinger" });
    await expect(
      settingsDialog.getByRole("heading", { name: "Innstillinger" }),
    ).toBeVisible();
    await expect(account).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(settingsDialog).toHaveCount(0);
    await expect(settingsButton).toBeFocused();
    await settingsButton.click();
    const dark = settingsMenu.getByRole("menuitemcheckbox", { name: "Mørk modus" });
    await expect(dark).toHaveAttribute("aria-checked", "false");
    await dark.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    // A switch leaves the menu open, to be flipped back.
    await expect(dark).toHaveAttribute("aria-checked", "true");
    await dark.click();
    await expect(dark).toHaveAttribute("aria-checked", "false");
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
    await page.keyboard.press("Escape");

    // What they saved is a button of its own, pressed while it shows, and
    // a second press leaves it.
    const savedButton = pill.getByRole("button", { name: "Lagret", exact: true });
    await savedButton.click();
    const saved = page.locator('[data-sidebar-panel="saved"]');
    await expect(saved).toBeVisible();
    await expect(savedButton).toHaveAttribute("aria-pressed", "true");
    await savedButton.click();
    await expect(saved).toHaveCount(0);
    await expect(savedButton).toHaveAttribute("aria-pressed", "false");
    // Their alerts open as an inbox up from the bell.
    await pill.getByRole("button", { name: /^Varsler/ }).click();
    const inbox = page.locator("[data-alerts-popup]");
    await expect(inbox.getByRole("heading", { name: "Varsler", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(inbox).toHaveCount(0);

    // Logging out, from the avatar's card, asks first, and can log out
    // every other device too.
    await trigger.click();
    await menu.getByRole("menuitem", { name: "Logg ut" }).click();
    const prompt = page.getByRole("dialog", { name: "Logg ut?" });
    await expect(
      prompt.getByRole("button", { name: "Logg ut", exact: true }),
    ).toBeFocused();
    await shot(page, "sign-out-prompt");
    await prompt
      .getByRole("checkbox", { name: /Logg ut på alle enheter/ })
      .check();
    await prompt.getByRole("button", { name: "Logg ut", exact: true }).click();
    await expect(prompt).toHaveCount(0);
    await expect(
      page.getByText("Du er logget ut på alle enheter"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Logg inn", exact: true }).first(),
    ).toBeVisible();
    await expect(page).toHaveURL(/:\d+\/\?kart=59\.91/);
  });

  test("moderators can view the app, and its rights, as a member", async ({
    page,
    context,
  }) => {
    const moderator = await newModerator();
    await signIn(context, moderator);
    // Wide enough that every header action fits beside the others.
    await page.setViewportSize({ width: 1680, height: 900 });
    await page.goto("/");
    const list = page.getByRole("region", { name: "Prosjektliste" });
    const add = list.getByRole("button", { name: "Legg til prosjekt", exact: true });
    const suggest = list.getByRole("button", { name: "Foreslå prosjekt", exact: true });
    // The pill keeps no adding of its own: the list's end adds. A
    // moderator's shield, left of Lagret, holds Moderatormodus, the queue
    // with Ettersyn, and Brukere.
    const header = page.locator("[data-explorer-pill]");
    await expect(add).toBeVisible();
    await expect(header.getByRole("button", { name: "Legg til prosjekt" })).toHaveCount(0);
    const shield = header.locator("[data-moderator-menu]");
    await expect(shield).toHaveAccessibleName(/^Moderator( \(\d+\))?$/);
    await expect(shield).toHaveAttribute("data-tooltip", "Moderator");
    const saved = header.getByRole("button", { name: "Lagret", exact: true });
    expect((await shield.boundingBox())!.x).toBeLessThan((await saved.boundingBox())!.x);
    const osm = () => page.request.get("/api/osm-candidates");
    expect((await osm()).status()).not.toBe(403);

    // The settings' menu no longer holds Moderatormodus.
    await page.getByRole("button", { name: "Innstillinger", exact: true }).click();
    await expect(
      page
        .getByRole("menu", { name: "Innstillinger" })
        .locator('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'),
    ).toHaveText(["Kompakt", "Utvidet", "Tegnforklaring", "Mørk modus", "Lesemodus", "Innstillinger"]);
    await page.keyboard.press("Escape");

    await shield.click();
    const moderatorMenu = page.getByRole("menu", { name: "Moderator" });
    const items = moderatorMenu.locator('[role="menuitem"], [role="menuitemcheckbox"]');
    await expect(items).toHaveText(["Moderatormodus", /^Ettersyn og forslag/, "Brukere"]);
    const toggle = accountMenuItem(page, "Moderatormodus");
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(add).toHaveCount(0);
    await expect(suggest).toBeVisible();
    // Viewing as a member, the shield holds only the switch back.
    await expect(items).toHaveText(["Moderatormodus"]);
    // The server gives a member's rights too, and keeps them over reloads.
    expect((await osm()).status()).toBe(403);
    expect((await page.request.get("/api/users")).status()).toBe(403);
    await page.reload();
    await expect(suggest).toBeVisible();
    await shield.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");

    await toggle.click();
    await expect(add).toBeVisible();
    expect((await osm()).status()).not.toBe(403);
    // The menu stays open, with the queue back in it.
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(items).toHaveText(["Moderatormodus", /^Ettersyn og forslag/, "Brukere"]);
    // Ettersyn og forslag opens the queue, the shield held washed while it
    // shows.
    await moderatorMenu.getByRole("menuitem", { name: /^Ettersyn og forslag/ }).click();
    await expect(page.locator('[data-sidebar-layer="suggestions"]')).toBeVisible();
    await shield.click();
    await moderatorMenu.getByRole("menuitem", { name: /^Ettersyn og forslag/ }).click();
    await expect(page.locator('[data-sidebar-layer="suggestions"]')).toHaveCount(0);

    // Brukere is a panel of every registered user; a row opens their
    // profile over it.
    await shield.click();
    await moderatorMenu.getByRole("menuitem", { name: "Brukere" }).click();
    const users = page.locator('[data-sidebar-panel="users"]');
    await expect(users.getByRole("heading", { name: "Brukere", exact: true })).toBeVisible();
    await users.getByRole("button", { name: moderator.username, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/profil/${moderator.username}`));
  });
});

test.describe("mobile project actions, signed in", () => {
  test.use({
    viewport: devices["iPhone 13"].viewport,
    userAgent: devices["iPhone 13"].userAgent,
    hasTouch: true,
    isMobile: true,
  });

  test("nothing is locked, and saving works from the sheet", async ({
    page,
    context,
  }) => {
    await signIn(context, await member({ username: uniqueName("sheet") }));
    await page.goto(projectPath);
    const drawer = page.locator('[data-panel-drawer="project"]');
    await expect(drawer.locator("[data-project-post]")).toBeVisible();
    const menu = drawer.getByRole("button", { name: "Handlinger" });
    await menu.click();
    const actions = page.getByRole("dialog", { name: "Handlinger" });
    await expect(actions.locator("[data-locked]")).toHaveCount(0);
    await expect(drawer.locator("[data-project-save]")).toHaveCount(0);
    await actions.getByRole("button", { name: "Lagre", exact: true }).click();
    await expect(actions).toHaveCount(0);
    await expect(menu).toBeFocused();
    await menu.click();
    await expect(
      actions.getByRole("button", { name: "Fjern fra lagrede", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(actions).toHaveCount(0);
    await expect(drawer.locator("[data-project-post]")).toBeVisible();
  });

  test("the avatar's sheet keeps to the account, the gear beside it to how things look", async ({
    page,
    context,
  }) => {
    await signIn(context, await member({ username: uniqueName("split") }));
    await page.goto("/");
    const bar = page.locator("[data-drawer-dock]");
    // The first: its drawer, with a row of the same name, opens inside the dock.
    const gear = bar.getByRole("button", { name: "Innstillinger", exact: true }).first();
    const avatar = bar.getByRole("button", { name: "Konto", exact: true });
    // The gear before the avatar, at the dock's end.
    expect((await gear.boundingBox())!.x).toBeLessThan((await avatar.boundingBox())!.x);

    await avatar.click();
    const account = page.getByRole("dialog", { name: "Konto" });
    await expect(account.locator("[data-sheet-action]")).toHaveText([
      /Din profil/,
      "Lagret",
      "Varsler",
      "Logg ut",
    ]);
    await page.keyboard.press("Escape");
    await expect(account).toHaveCount(0);
    await expect(avatar).toBeFocused();

    await gear.click();
    await expect(gear).toHaveAttribute("aria-expanded", "true");
    const settings = page.getByRole("dialog", { name: "Innstillinger" });
    await expect(settings.locator("[data-sheet-action]")).toHaveText([
      "Kompakt",
      "Utvidet",
      "Tegnforklaring",
      "Mørk modus",
      "Lesemodus",
      "Innstillinger",
    ]);
    // A switch flips in place; the way to every setting opens its sheet.
    const dark = settings.getByRole("switch", { name: "Mørk modus" });
    await dark.click();
    await expect(dark).toHaveAttribute("aria-checked", "true");
    await dark.click();
    await settings.getByRole("button", { name: "Innstillinger", exact: true }).click();
    // The drawer gives way to the page of them, a sheet of the same name.
    await expect(page.locator("[data-sheet-action]")).toHaveCount(0);
    await expect(
      page.locator('[data-panel-drawer="account"]').getByRole("heading", { name: "Innstillinger" }),
    ).toBeVisible();
  });

  test("the account sheet swipes away by itself, not the drawer behind it", async ({
    page,
    context,
  }) => {
    await signIn(context, await member({ username: uniqueName("swipe") }));
    await page.goto("/");
    const drawer = page.locator("[data-explorer-drawer]");
    await expect(drawer).toBeVisible();
    const top = () => drawer.evaluate((e) => e.getBoundingClientRect().top);
    const before = await top();
    const trigger = page.getByRole("button", { name: "Konto", exact: true });
    await trigger.click();
    const sheet = page.getByRole("dialog", { name: "Konto" });
    // From the top row, so the swipe runs the sheet's full height. Its scrim
    // fades with it, rather than going all at once as it closes.
    const from = await middleOf(sheet.getByRole("button", { name: /Din profil/ }));
    await touchMove(
      page,
      from,
      { x: from.x, y: page.viewportSize()!.height - 20 },
      {
        before: async () => {
          const scrim = await sheet.evaluate(
            (e) => +getComputedStyle(e, "::backdrop").opacity,
          );
          expect(scrim).toBeLessThan(0.5);
        },
      },
    );
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(await top()).toBeCloseTo(before, 0);
  });
});

/**
 * Opens an update's three photos in the viewer and checks its controls stand
 * in a bar below the photo, never over it.
 */
async function viewPhotos(page: Page, name: string) {
  await page.goto(projectPath);
  await page.getByRole("button", { name: /^Oppdateringer/ }).click();
  const gallery = page.getByRole("group", {
    name: "Bilder til Nye byrom tar form",
  });
  await gallery.getByRole("button").first().click();
  const viewer = page.getByRole("dialog", {
    name: "Bilder til Nye byrom tar form",
  });
  await expect(viewer).toBeVisible();
  const previous = viewer.getByRole("button", { name: "Forrige bilde" });
  const next = viewer.getByRole("button", { name: "Neste bilde" });
  await expect(viewer.getByText("1 / 3")).toBeVisible();
  await expect(previous).toBeEnabled();
  // The photo itself, not its copy past the last that the strip runs round on.
  const photo = viewer.locator(
    '[data-slide] img[alt="Nye sitteplasser og grønt mot fjorden"]',
  );
  await expect(photo).toBeVisible();
  const bottom = (await photo.boundingBox())!;
  for (const control of [previous, next])
    expect((await control.boundingBox())!.y).toBeGreaterThanOrEqual(
      bottom.y + bottom.height,
    );
  const bar = viewer.locator("[data-lightbox-bar]").first();
  // A one-line caption stands level with the close button.
  const middle = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return box.y + box.height / 2;
  };
  expect(
    Math.abs(
      (await middle(
        viewer.getByText("Nye sitteplasser og grønt mot fjorden"),
      )) - (await middle(viewer.getByRole("button", { name: "Lukk" }))),
    ),
  ).toBeLessThan(1.5);
  const height = (await bar.boundingBox())!.height;
  await shot(page, `${name}-photo-viewer`);
  await next.click();
  await expect(viewer.getByText("2 / 3")).toBeVisible();
  await expect(viewer.getByText("Havnepromenaden i Bispevika")).toBeVisible();
  // The longest caption sizes the bar above, so the photo stays put.
  expect((await bar.boundingBox())!.height).toBe(height);
  await shot(page, `${name}-photo-viewer-credit`);
  await next.click();
  await expect(viewer.getByText("3 / 3")).toBeVisible();
  // Past the last, on round to the first.
  await next.click();
  await expect(viewer.getByText("1 / 3")).toBeVisible();
  await viewer.getByRole("button", { name: "Lukk" }).click();
  await expect(viewer).toHaveCount(0);
}

test.describe("photo viewer", () => {
  test("on desktop, its controls sit in a bar below the photo", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await viewPhotos(page, "desktop");
  });

  test.describe("on phones", () => {
    test.use({
      viewport: devices["iPhone 13"].viewport,
      userAgent: devices["iPhone 13"].userAgent,
      hasTouch: true,
      isMobile: true,
    });

    test("its controls sit in a bar below the photo", async ({ page }) => {
      await viewPhotos(page, "mobile");
    });

    test("a drag down closes it, and the sheet under it stays", async ({
      page,
    }) => {
      await page.goto(projectPath);
      const sheet = page.locator('[data-panel-drawer="project"]');
      await page.getByRole("button", { name: /^Oppdateringer/ }).click();
      await page
        .getByRole("group", { name: "Bilder til Nye byrom tar form" })
        .getByRole("button")
        .first()
        .click();
      const viewer = page.getByRole("dialog", {
        name: "Bilder til Nye byrom tar form",
      });
      await expect(viewer).toBeVisible();
      const before = (await sheet.boundingBox())!;
      const photo = viewer.locator(
        '[data-slide] img[alt="Nye sitteplasser og grønt mot fjorden"]',
      );
      const box = (await photo.boundingBox())!;
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      // A short drag springs back.
      await touchMove(
        page,
        middle,
        { x: middle.x, y: middle.y + 40 },
        {
          steps: 10,
          stepMs: 40,
        },
      );
      await expect(viewer).toBeVisible();
      expect((await sheet.boundingBox())!.y).toBe(before.y);
      // Photos pass with a gap between them.
      const strip = viewer.locator("img").nth(1);
      const next = (await strip.boundingBox())!;
      expect(next.x - (box.x + box.width)).toBeGreaterThanOrEqual(20);
      await touchMove(page, middle, { x: middle.x, y: middle.y + 260 });
      await expect(viewer).toHaveCount(0);
      expect((await sheet.boundingBox())!.y).toBe(before.y);
    });
  });
});

test.describe("programmes", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  /** A line in Finnmark, clear of the seed's projects. */
  const stretch = (index: number): Project["geometry"] => [
    [70.0 + index * 0.05, 24.0],
    [70.05 + index * 0.05, 24.05],
  ];
  /** A programme, three sections at different phases and a related project. */
  async function createProgramme(request: APIRequestContext) {
    const moderator = await newModerator();
    // Begins with a letter: a digit would match the number in a search for a section.
    const tag = `p${randomUUID().slice(0, 5)}`;
    const id = (name: string) => `test-${name}-${tag}`;
    // Its timeline the usual four phases, from its status and dates.
    const section = (
      index: number,
      overrides: Partial<Project> & Pick<LegacyTimeline, "phaseDates">,
    ): Project => upgradeProject({
      ...apart(project),
      id: id(`section-${index}`),
      title: `Strekning ${index} ${tag}`,
      geometry: stretch(index),
      geometryType: "line",
      center: stretch(index)[0],
      budget: undefined,
      related: undefined,
      updates: [],
      ...overrides,
      timeline: undefined,
    });
    const projects: Project[] = [
      section(1, {
        status: "completed",
        phaseDates: { planned: "2010", construction: "2014" },
        year: "2018",
        budget: 2_000_000_000,
      }),
      section(2, {
        status: "construction",
        phaseDates: { planned: "2015", construction: "2021" },
        year: "2027",
        budget: 3_500_000_000,
      }),
      section(3, {
        status: "planned",
        phaseDates: { planned: "2019" },
        year: "2032",
      }),
      // Related from its own side; the section shows it too.
      {
        ...apart(project),
        id: id("station"),
        title: `Stasjonen ${tag}`,
        geometry: stretch(4),
        geometryType: "line",
        center: stretch(4)[0],
        related: [id("section-1")],
        budget: undefined,
        updates: [],
      },
      // In no programme yet.
      section(4, { status: "proposed", year: "", phaseDates: { proposed: "2020" } }),
      // It lists its sections in its own order, not by when each began.
      {
        ...apart(project),
        id: id("programme"),
        title: `Programmet ${tag}`,
        description: "Et program i flere delstrekninger.",
        programme: true,
        sections: [id("section-1"), id("section-3"), id("section-2")],
        // A line made a programme keeps its type but no drawing; opening it
        // must not try to draw it.
        geometry: [],
        geometryType: "line",
        center: [70.05, 24.05],
        budget: undefined,
        updates: [],
      },
    ];
    for (const item of projects)
      await createProject(request, item, moderator);
    return { moderator, tag, id };
  }

  test("a programme lists its sections over one time axis under its title, adds up their budgets, and opens each", async ({
    page,
    request,
  }) => {
    const { tag, id } = await createProgramme(request);
    await page.goto(`${await addressOf(id("programme"))}`);
    const post = page.locator("[data-project-post]");
    const sections = post.locator("[data-programme-sections]");
    // In the programme's order.
    await expect(
      sections.getByRole("list", { name: "Delstrekninger" }).getByRole("link"),
    ).toHaveText([
      new RegExp(`Strekning 1 ${tag}.*Ferdigstilt.*2018`),
      new RegExp(`Strekning 3 ${tag}.*Planlegges.*ferdig 2032`),
      new RegExp(`Strekning 2 ${tag}.*Under bygging.*ferdig 2027`),
    ]);
    // What they add up to and when the last is done, on its plate.
    const plate = post.locator("[data-project-meta] [data-project-plate]");
    await expect(plate).toContainText("Sum budsjett5,5 mrd. kr");
    await expect(plate).toContainText("Planlagt ferdig2032");
    // Each phase a bar on the shared axis; the finished section ends in a dot.
    await expect(
      sections.locator(`[data-project-link="${id("section-2")}"] [data-phase="construction"]`).first(),
    ).toBeVisible();
    // Where it stands, from its sections: under construction until 2032.
    await expect(post.locator("[data-project-meta]")).toBeVisible();
    // Opened, its sections are selected on the map, the rest step back.
    const map = page.locator("[data-project-map]");
    await expect(map).toHaveAttribute("data-selection", "");
    await expect
      .poll(() => map.locator("[data-map-stand-ins] .is-selected").count())
      .toBeGreaterThanOrEqual(3);
    await shot(page, "programme");
    // A section opens in its place.
    await sections.getByRole("link", { name: new RegExp(`Strekning 2 ${tag}`) }).click();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id("section-2"))}`));
    await expect(
      page.getByRole("heading", { level: 1, name: `Strekning 2 ${tag}` }),
    ).toBeVisible();

    // The list shows the programme in its sections' place, they listed in
    // its row in its order; a search for a section finds the programme.
    await page.goto(`/?q=${encodeURIComponent(`Strekning 2 ${tag}`)}`);
    const card = page.locator(`[data-card-id="${id("programme")}"]`);
    await expect(page.locator("[data-card-id]")).toHaveCount(1);
    await expect(
      card.getByRole("list", { name: `Delstrekninger i Programmet ${tag}` }).getByRole("link"),
    ).toHaveText([
      new RegExp(`Strekning 1 ${tag}.*2018`),
      new RegExp(`Strekning 3 ${tag}.*2032`),
      new RegExp(`Strekning 2 ${tag}.*2027`),
    ]);
    // Each opens in its place.
    await card.getByRole("link", { name: new RegExp(`Strekning 3 ${tag}`) }).click();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id("section-3"))}`));
  });

  test("a section names its programme and leads to it, and related projects show on both sides", async ({
    page,
    request,
  }) => {
    const { tag, id } = await createProgramme(request);
    await page.goto(`${await addressOf(id("section-1"))}`);
    const post = page.locator("[data-project-post]");
    await expect(post.locator("[data-part-of]").getByRole("link")).toHaveText(
      `Dette prosjektet er en del av Programmet ${tag}`,
    );
    // Named on the station's side, shown on the section's.
    await expect(
      post.locator("[data-related-projects]").getByRole("link"),
    ).toHaveText([new RegExp(`Stasjonen ${tag}`)]);
    await post.locator("[data-related-projects]").getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id("station"))}`));
    await expect(
      post.locator("[data-related-projects]").getByRole("link"),
    ).toHaveText([new RegExp(`Strekning 1 ${tag}`)]);
    // "Del av" leads to the programme.
    await page.goto(`${await addressOf(id("section-3"))}`);
    await post.locator("[data-part-of]").getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`${await addressOf(id("programme"))}`));
    await expect(post.locator("[data-programme-sections]")).toBeVisible();
  });

  test("moderators add several sections from the programme's form, reorder them and take one out, and its page follows", async ({
    page,
    context,
    request,
  }) => {
    const { moderator, tag, id } = await createProgramme(request);
    await signIn(context, moderator);
    await page.goto(`${await addressOf(id("programme"))}`);
    await projectAction(page, "Rediger prosjekt");
    const field = page.locator('[data-field="sections"]');
    const rows = field.getByRole("list", { name: "Delstrekninger" }).getByRole("listitem");
    await expect(rows).toHaveText([
      new RegExp(`Strekning 1 ${tag}`),
      new RegExp(`Strekning 3 ${tag}`),
      new RegExp(`Strekning 2 ${tag}`),
    ]);
    // Several at once: the list stays open while they're picked.
    await field.getByRole("combobox", { name: "Legg til delstrekninger" }).fill(tag);
    const options = page.getByRole("listbox", { name: "Legg til delstrekninger" });
    await options.getByRole("option", { name: new RegExp(`Strekning 4 ${tag}`) }).click();
    await options.getByRole("option", { name: new RegExp(`Stasjonen ${tag}`) }).click();
    await expect(rows).toHaveCount(5);
    await page.keyboard.press("Escape");
    // The keyboard moves a section a step at a time from its grip.
    await field.getByRole("button", { name: `Flytt Stasjonen ${tag}` }).focus();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(
      field.getByRole("button", { name: `Flytt Stasjonen ${tag}` }),
    ).toBeFocused();
    await expect(rows).toHaveText([
      new RegExp(`Strekning 1 ${tag}`),
      new RegExp(`Strekning 3 ${tag}`),
      new RegExp(`Stasjonen ${tag}`),
      new RegExp(`Strekning 2 ${tag}`),
      new RegExp(`Strekning 4 ${tag}`),
    ]);
    // Dragged by its grip to the top.
    const grip = field.getByRole("button", { name: `Flytt Strekning 4 ${tag}` });
    // Clear of the dock floating over the form's foot.
    await grip.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const from = (await grip.boundingBox())!;
    const top = (await rows.first().boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, top.y + 4, { steps: 12 });
    await page.mouse.up();
    await expect(rows).toHaveText([
      new RegExp(`Strekning 4 ${tag}`),
      new RegExp(`Strekning 1 ${tag}`),
      new RegExp(`Strekning 3 ${tag}`),
      new RegExp(`Stasjonen ${tag}`),
      new RegExp(`Strekning 2 ${tag}`),
    ]);
    await field.getByRole("button", { name: `Fjern Strekning 3 ${tag}` }).click();
    await expect(rows).toHaveCount(4);
    await page.locator("[data-edit-dock]").getByRole("button", { name: "Lagre" }).click();
    await expect(page.getByText("Endringen er lagret")).toBeVisible();
    // The page, and a section's siblings, follow the order.
    const post = page.locator("[data-project-post]");
    await expect(
      post.locator("[data-programme-sections]").getByRole("list").getByRole("link"),
    ).toHaveText([
      new RegExp(`Strekning 4 ${tag}`),
      new RegExp(`Strekning 1 ${tag}`),
      new RegExp(`Stasjonen ${tag}`),
      new RegExp(`Strekning 2 ${tag}`),
    ]);
    await post.locator("[data-programme-sections]").getByRole("link", { name: new RegExp(`Strekning 2 ${tag}`) }).click();
    await expect(post.locator("[data-part-of]").getByRole("link")).toHaveText(
      `Dette prosjektet er en del av Programmet ${tag}`,
    );
    // The one taken out is in no programme now.
    await page.goto(`${await addressOf(id("section-3"))}`);
    await expect(post.getByRole("heading", { level: 1 })).toHaveText(`Strekning 3 ${tag}`);
    await expect(post.locator("[data-part-of]")).toHaveCount(0);
  });

  test("moderators put a project in a programme and link related ones in the form, and create a programme", async ({
    page,
    context,
    request,
  }) => {
    const { moderator, tag, id } = await createProgramme(request);
    // The station joins the programme, and hangs together with section 3.
    await signIn(context, moderator);
    await page.goto(`${await addressOf(id("station"))}`);
    await projectAction(page, "Rediger prosjekt");
    const partOf = page.locator('[data-field="partOf"]');
    await partOf.getByRole("combobox", { name: "Del av" }).fill(`Programmet ${tag}`);
    await page
      .getByRole("listbox", { name: "Del av" })
      .getByRole("option", { name: new RegExp(`Programmet ${tag}`) })
      .click();
    await expect(partOf.locator(`[data-picked="${id("programme")}"]`)).toBeVisible();
    const related = page.locator('[data-field="related"]');
    await related
      .getByRole("combobox", { name: "Henger sammen med" })
      .fill(`Strekning 3 ${tag}`);
    await page.keyboard.press("Enter");
    await expect(related.locator(`[data-picked="${id("section-3")}"]`)).toBeVisible();
    await page.locator("[data-edit-dock]").getByRole("button", { name: "Lagre" }).click();
    await expect(page.getByText("2 endringer er lagret")).toBeVisible();
    const post = page.locator("[data-project-post]");
    await expect(post.locator("[data-part-of]").getByRole("link")).toHaveText(
      new RegExp(`Programmet ${tag}$`),
    );
    await expect(
      post.locator("[data-related-projects]").getByRole("link"),
    ).toHaveText([new RegExp(`Strekning 1 ${tag}`), new RegExp(`Strekning 3 ${tag}`)]);
    // It joins the programme's list at the end.
    await post.locator("[data-part-of]").getByRole("link").click();
    await expect(
      post.locator("[data-programme-sections]").getByRole("list").getByRole("link"),
    ).toHaveText([
      new RegExp(`Strekning 1 ${tag}`),
      new RegExp(`Strekning 3 ${tag}`),
      new RegExp(`Strekning 2 ${tag}`),
      new RegExp(`Stasjonen ${tag}`),
    ]);

    // A new programme has no drawing or timeline of its own.
    await page.goto("/");
    await page
      .getByRole("region", { name: "Prosjektliste" })
      .getByRole("button", { name: "Legg til prosjekt", exact: true })
      .click();
    const form = page.locator("[data-project-editor]");
    await form.getByRole("radio", { name: "Program" }).click();
    await expect(form.locator("[data-programme-note]")).toBeVisible();
    await expect(form.locator('[data-field="timeline"]')).toHaveCount(0);
    await expect(form.locator('[data-field="partOf"]')).toHaveCount(0);
    await expect(page.locator("[data-draw-tools]")).toHaveCount(0);
    const title = `Nytt program ${tag}`;
    await form.getByLabel("Prosjektnavn").fill(title);
    await form.getByRole("button", { name: "Kategori", exact: true }).click();
    const categoryMenu = page.getByRole("listbox", { name: "Kategori", exact: true });
    await categoryMenu.getByRole("option", { name: "Samferdsel", exact: true }).click();
    await page.keyboard.press("Escape");
    await form.getByRole("combobox", { name: "Sted" }).fill("Finnmark");
    await page.keyboard.press("Escape");
    await form.getByRole("button", { name: "Legg til prosjekt" }).click();
    await expect(page.getByText("Prosjektet er lagt til")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: title }),
    ).toBeVisible();
    await expect(page.locator("[data-project-relations]")).toContainText(
      "Ingen delstrekninger ennå",
    );
  });
});
