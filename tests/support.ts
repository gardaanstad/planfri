import { createHmac, randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { project, user, session } from "../app/lib/db/schema";
import { eq } from "drizzle-orm";
import { mapProjectHref, type Project, projectHref, slugify, type Status } from "../app/lib/data";
import { finishIndex, type LegacyTimeline, upgradeProject } from "../app/lib/timeline";
import type {
  APIRequestContext,
  Browser,
  BrowserContext,
  Locator,
  Page,
} from "@playwright/test";
import { expect, test as base } from "@playwright/test";
/**
 * Waits for the page to be live: the server renders it whole, so without
 * this a click or keystroke right after a navigation can land before React
 * has hydrated and be lost. A page without the page's data (JSON, Markdown,
 * an image) has nothing to hydrate. The sign is web/document.tsx's.
 */
export async function hydrated(page: Page) {
  await page.waitForFunction(
    () =>
      !document.getElementById("page-data") ||
      document.documentElement.hasAttribute("data-hydrated"),
  );
}

const navigations = ["goto", "reload", "goBack", "goForward"] as const;
const waiting = new WeakSet<Page>();
/**
 * Makes the page's navigations return once it has hydrated, unless asked to
 * return at `commit`. Idempotent.
 */
function waitsForHydration(page: Page) {
  if (waiting.has(page)) return;
  waiting.add(page);
  for (const name of navigations) {
    const navigate = page[name].bind(page) as (...args: unknown[]) => Promise<unknown>;
    // goto takes the URL first; the others only their options.
    const optionsAt = name === "goto" ? 1 : 0;
    (page as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      const response = await navigate(...args);
      const options = args[optionsAt] as { waitUntil?: string } | undefined;
      if (options?.waitUntil !== "commit") await hydrated(page);
      return response;
    };
  }
}
function contextWaitsForHydration(context: BrowserContext) {
  for (const page of context.pages()) waitsForHydration(page);
  context.on("page", waitsForHydration);
  return context;
}

/**
 * Playwright's `test`, with every page's `goto`, `reload`, `goBack` and
 * `goForward` returning once the page has hydrated (`hydrated`): the
 * fixture's page, others in its context, and pages and contexts a spec opens
 * itself from `browser`. Specs import `test` from here.
 */
export const test = base.extend({
  context: async ({ context }, provide) => {
    await provide(contextWaitsForHydration(context));
  },
  browser: [
    async ({ browser }, provide) => {
      const newContext = browser.newContext.bind(browser);
      const newPage = browser.newPage.bind(browser);
      browser.newContext = async (...args: Parameters<Browser["newContext"]>) =>
        contextWaitsForHydration(await newContext(...args));
      browser.newPage = async (...args: Parameters<Browser["newPage"]>) => {
        const page = await newPage(...args);
        waitsForHydration(page);
        return page;
      };
      await provide(browser);
    },
    { scope: "worker" },
  ],
});

export const origin = `http://127.0.0.1:${process.env.TEST_PORT}`;
export const secret = "test-only-secret-never-use-in-production-72f9d1";
export const db = drizzle(
  createClient({ url: "file:./test-auth.db", timeout: 5000, concurrency: 1 }),
);
export async function member(
  options: {
    username?: string;
    email?: string;
    verified?: boolean;
    expired?: boolean;
    stale?: boolean;
  } = {},
) {
  const id = randomUUID();
  const token = randomUUID();
  const now = new Date();
  await db.insert(user).values({
    id,
    name: "Private Google Name",
    email: options.email || `${id}@example.test`,
    emailVerified: options.verified ?? true,
    username: options.username,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(session).values({
    id: randomUUID(),
    userId: id,
    token,
    createdAt: new Date(Date.now() - (options.stale ? 20 * 60_000 : 0)),
    updatedAt: now,
    expiresAt: new Date(Date.now() + (options.expired ? -60_000 : 86_400_000)),
  });
  const value = encodeURIComponent(
    `${token}.${createHmac("sha256", secret).update(token).digest("base64")}`,
  );
  const cookie = {
    name: "better-auth.session_token",
    value,
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    secure: false,
    sameSite: "Lax" as const,
  };
  return { id, token, cookie, username: options.username };
}
export async function signIn(
  context: BrowserContext | APIRequestContext,
  account: Awaited<ReturnType<typeof member>>,
) {
  if ("addCookies" in context) await context.addCookies([account.cookie]);
}
export function mutation(
  request: APIRequestContext,
  path: string,
  data: unknown,
  account?: Awaited<ReturnType<typeof member>>,
  requestOrigin = origin,
) {
  return request.post(path, {
    data,
    headers: {
      Origin: requestOrigin,
      ...(account
        ? { Cookie: `${account.cookie.name}=${account.cookie.value}` }
        : {}),
    },
  });
}
export function cookieHeaders(account: Awaited<ReturnType<typeof member>>) {
  return { Cookie: `${account.cookie.name}=${account.cookie.value}` };
}
/** Saves a screenshot for review when TEST_SCREENSHOTS names a directory. */
export async function shot(page: Page, name: string) {
  const directory = process.env.TEST_SCREENSHOTS;
  if (directory)
    await page.screenshot({ path: `${directory}/${name}.png`, animations: "disabled" });
}

/** A real, decodable PNG of one solid colour. */
export function png(width = 40, height = 30) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.alloc(width * 3, Buffer.from([31, 90, 67])),
  ]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** The avatar's menu: a dropdown on desktop, a sheet on phones. */
export function accountMenuItem(page: Page, name: string | RegExp) {
  return page
    .getByRole("menuitem", { name })
    .or(page.getByRole("dialog", { name: "Konto" }).getByRole("button", { name }))
    .or(page.getByRole("menuitemcheckbox", { name }))
    .or(page.getByRole("dialog", { name: "Konto" }).getByRole("switch", { name }));
}
/**
 * Opens one of one's own places: on desktop from the account's pill
 * (Lagret and Varsler are buttons there, Innstillinger is in its settings
 * menu), on phones from the avatar's sheet.
 */
export async function openAccountPlace(
  page: Page,
  name: "Lagret" | "Varsler" | "Innstillinger",
) {
  const pill = page.locator("[data-explorer-pill]");
  if (await pill.isVisible()) {
    if (name !== "Innstillinger")
      return pill.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await pill.getByRole("button", { name: "Innstillinger", exact: true }).click();
    return page
      .getByRole("menu", { name: "Innstillinger" })
      .getByRole("menuitem", { name: "Innstillinger" })
      .click();
  }
  await page.getByRole("button", { name: /^Konto/ }).first().click();
  await accountMenuItem(page, name === "Varsler" ? /^Varsler/ : name).click();
}
/**
 * Desktop: one of a project's actions, from its "Flere valg" menu; saving
 * has its own cell beside it.
 */
export async function projectAction(page: Page, name: string) {
  const actions = page.locator("[data-project-actions]");
  if (name === "Lagre" || name === "Fjern fra lagrede")
    return actions.getByRole("button", { name, exact: true }).click();
  await actions.getByRole("button", { name: "Flere valg" }).click();
  await page
    .getByRole("menuitem", { name, exact: true })
    .or(page.getByRole("menuitemcheckbox", { name, exact: true }))
    .click();
}
/** Opens the saved projects from the avatar's menu. */
export async function openSaved(page: Page) {
  await openAccountPlace(page, "Lagret");
}
/**
 * Opens one's own profile from the avatar: its sheet on phones, its card
 * previewing the profile on desktop.
 */
export async function openOwnProfile(page: Page) {
  await page.getByRole("button", { name: "Konto", exact: true }).click();
  await accountMenuItem(page, /Din profil|Gå til profil/).click();
}

/** A name no other test uses, valid as a username. */
export const uniqueName = (prefix = "test") =>
  `${prefix}_${randomUUID().slice(0, 8)}`;

type Point = { x: number; y: number };
/** A point offset from the middle of an element, in its own coordinates. */
export async function offset(target: Locator, x: number, y: number) {
  const box = (await target.boundingBox())!;
  return { x: box.width / 2 + x, y: box.height / 2 + y };
}
/** The middle of a visible element, in page coordinates. */
export async function middleOf(target: Locator): Promise<Point> {
  const box = await target.boundingBox();
  if (!box) throw new Error("Touch target is not visible");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/**
 * Where a project's points lie on screen. The map draws its shapes itself;
 * the stand-in it keeps for one (`[data-project-id]`) covers the shape's
 * extent, so the points are placed in that box in the map's own (Mercator)
 * proportions.
 */
export async function onScreen(shape: Locator, points: [number, number][]): Promise<Point[]> {
  const box = (await shape.boundingBox())!;
  const x = ([, lng]: [number, number]) => lng;
  const y = ([lat]: [number, number]) => -Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const xs = points.map(x);
  const ys = points.map(y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return points.map((point) => ({
    x: box.x + (x1 > x0 ? ((x(point) - x0) / (x1 - x0)) * box.width : box.width / 2),
    y: box.y + (y1 > y0 ? ((y(point) - y0) / (y1 - y0)) * box.height : box.height / 2),
  }));
}
/**
 * Moves one finger in a straight line, `steps` moves `stepMs` apart, as real
 * touch input; `before` runs while the finger is still down.
 */
export async function touchMove(
  page: Page,
  from: Point,
  to: Point,
  {
    steps = 20,
    stepMs = 16,
    before,
  }: { steps?: number; stepMs?: number; before?: () => Promise<void> } = {},
) {
  const session = await page.context().newCDPSession(page);
  const send = (
    type: "touchStart" | "touchMove" | "touchEnd",
    touchPoints: Point[],
  ) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints });
  try {
    await send("touchStart", [from]);
    for (let step = 1; step <= steps; step++) {
      await send("touchMove", [
        {
          x: from.x + ((to.x - from.x) * step) / steps,
          y: from.y + ((to.y - from.y) * step) / steps,
        },
      ]);
      await page.waitForTimeout(stepMs);
    }
    await before?.();
    await send("touchEnd", []);
  } finally {
    await session.detach();
  }
}
/** Drags a finger from the middle of `target` to near the screen's bottom. */
export async function swipeDown(page: Page, target: Locator) {
  const from = await middleOf(target);
  await touchMove(page, from, {
    x: from.x,
    y: page.viewportSize()!.height - 20,
  });
}

/** Opens a project's comments: a project with updates opens on them. */
export async function openDiscussion(page: Page) {
  const tab = page
    .locator("#project-sections")
    .getByRole("button", { name: /^Kommentarer/ });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
}

/**
 * Desktop: what every dropdown does (see app/components/dropdown.tsx). From
 * `trigger`, `popup` opens as the mouse goes down, without motion; while
 * it's open `behind` takes no pointer and a press on it only closes the
 * dropdown, while the trigger stays in reach and closes it on a second
 * press. Specs calling it emulate `reducedMotion: "no-preference"`, so an
 * entrance would show.
 */
export async function expectDropdown(
  page: Page,
  trigger: Locator,
  popup: Locator,
  behind: Locator,
) {
  const centre = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  const under = (locator: Locator, [x, y]: readonly [number, number]) =>
    locator.evaluate(
      (element, [x, y]) => element.contains(document.elementFromPoint(x, y)),
      [x, y] as const,
    );
  await expect(behind).toBeVisible();
  // The server renders the trigger; React takes it over as it hydrates.
  await expect
    .poll(() =>
      trigger.evaluate((element) =>
        Object.keys(element).some((key) => key.startsWith("__reactProps")),
      ),
    )
    .toBe(true);
  const [tx, ty] = await centre(trigger);
  const back = await centre(behind);
  await page.mouse.move(tx, ty);
  await page.mouse.down();
  await expect(popup).toBeVisible();
  await page.mouse.up();
  expect(
    await popup.evaluate((element) =>
      element.getAnimations({ subtree: true }).map((animation) => animation.id || "motion"),
    ),
  ).toEqual([]);
  // Nothing behind it is under the pointer; the trigger is.
  expect(await under(behind, back)).toBe(false);
  expect(await under(trigger, [tx, ty])).toBe(true);
  // A second press on the trigger closes it, as the mouse goes down.
  await page.mouse.down();
  await expect(popup).toBeHidden();
  await page.mouse.up();
  await expect(popup).toBeHidden();
  // A press behind it only closes it: what's there never hears of it.
  await page.mouse.click(tx, ty);
  await expect(popup).toBeVisible();
  await behind.evaluate((element) => {
    element.dataset.pressed = "";
    for (const type of ["pointerdown", "mousedown", "click"])
      element.addEventListener(type, () => (element.dataset.pressed += type), {
        capture: true,
      });
  });
  await page.mouse.click(...back);
  await expect(popup).toBeHidden();
  await expect(behind).toHaveAttribute("data-pressed", "");
  expect(await under(behind, back)).toBe(true);
}

/** A project beside the map: its address by the slug the server gave it. */
export async function addressOf(id: string) {
  return mapProjectHref(id, await slugOf(id));
}

/** A project's own page (`/prosjekt/<slug>`), as pages and search engines link to it. */
export async function pageOf(id: string) {
  return projectHref(id, await slugOf(id));
}

async function slugOf(id: string) {
  const [row] = await db
    .select({ slug: project.slug })
    .from(project)
    .where(eq(project.id, id));
  return row?.slug ?? undefined;
}

/**
 * A seed project beside the map, without asking the database: seeds come
 * first, so each has its title's slug as it is.
 */
export const seedPath = (seed: Pick<Project, "title">) => `/kart/prosjekt/${slugify(seed.title)}`;

/**
 * A timeline in a line: the usual four phases with "Nå" on `status`,
 * Ferdig dated by `year`, the rest by `phaseDates`, those in
 * `skippedPhases` left out, `shelved` a proposal set aside after it was
 * made. With where it stands read off it, to spread over a project.
 */
export function phased(
  fields: { status: Status; year?: string; shelved?: boolean; updated?: string } & Pick<
    LegacyTimeline,
    "phaseDates" | "skippedPhases" | "phaseSources"
  >,
): Pick<Project, "timeline" | "status" | "shelved" | "year"> {
  const { timeline, status, shelved, year } = upgradeProject({ year: "", ...fields });
  return { timeline, status, shelved, year };
}

/** The project with the Ferdig ahead of it (or the one it's in) due in `year`. */
export function dueIn<P extends Project>(project: P, year: string): P {
  const index = finishIndex(project.timeline);
  if (index < 0) throw new Error(`${project.id} has no Ferdig to date`);
  return upgradeProject({
    ...project,
    timeline: project.timeline.map((step, other) =>
      other === index ? { ...step, date: year } : step,
    ),
  });
}

/**
 * A spec's own project, made from a seed (or another such project) and
 * moved out of the way of the specs that look at the map: to Dovre, where
 * no seed lies and no spec looks, so it neither sits on a seed's shape nor
 * counts in Oslo. `overrides` win, a spec's own geometry included.
 */
export function apart<T extends Project>(seed: T, overrides: Partial<Project> = {}): T {
  const [lat, lng] = [62.0, 9.0];
  return {
    ...seed,
    district: "",
    city: "Dovre",
    center: [lat, lng],
    geometryType: "area",
    geometry: [
      [lat - 0.001, lng - 0.002],
      [lat + 0.001, lng - 0.002],
      [lat + 0.001, lng + 0.002],
      [lat - 0.001, lng + 0.002],
    ],
    ...overrides,
  };
}
