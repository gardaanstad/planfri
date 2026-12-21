import { createHmac, randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { project, user, session } from "../app/lib/db/schema";
import { eq } from "drizzle-orm";
import { type Project, projectHref, slugify, type Status } from "../app/lib/data";
import { finishIndex, type LegacyTimeline, upgradeProject } from "../app/lib/timeline";
import type {
  APIRequestContext,
  Browser,
  BrowserContext,
  Locator,
  Page,
  TestInfo,
} from "@playwright/test";
import { expect, test as base } from "@playwright/test";
import { beginTest, cover, coverContext, endTest, mapping } from "./coverage";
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
  coverContext(context);
  for (const page of context.pages()) cover(page);
  context.on("page", cover);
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
  // scripts/spec-map.ts's runs alone: what each test ran (tests/coverage.ts).
  ...(mapping && {
    coverage: [
      async ({ context }: { context: BrowserContext }, use: () => Promise<void>, info: TestInfo) => {
        await beginTest();
        await use();
        await endTest(context, info);
      },
      { auto: true },
    ],
  }),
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
  // A moderator's address is one of a few set ones: a retry's takes the
  // place of the first try's, which would else fail here and hide why.
  if (options.email) await db.delete(user).where(eq(user.email, options.email));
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
 * menu), on phones from the avatar's sheet, or Innstillinger from the
 * settings' sheet beside it.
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
  if (name === "Innstillinger") {
    await page
      .locator("[data-map-bar]")
      .getByRole("button", { name: "Innstillinger", exact: true })
      .click();
    return page
      .getByRole("dialog", { name: "Innstillinger" })
      .getByRole("button", { name: "Innstillinger", exact: true })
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

/** A project's page: its address by the slug the server gave it. */
export async function addressOf(id: string) {
  const [row] = await db
    .select({ slug: project.slug })
    .from(project)
    .where(eq(project.id, id));
  return projectHref(id, row?.slug ?? undefined);
}

/**
 * A seed project's page, without asking the database: seeds come first,
 * so each has its title's slug as it is.
 */
export const seedPath = (seed: Pick<Project, "title">) => `/prosjekt/${slugify(seed.title)}`;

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

/** A project's paint as the map draws it in one layer, evaluated for it. */
export type DrawnPaint = { width?: number; opacity: number; color: string };

/**
 * How the map draws a project now: each layer that draws it, with its width
 * (a line's, a dot's radius), opacity and colour as MapLibre evaluates them
 * for it, with its feature state, at the map's zoom. Layers that leave it
 * out, or draw it at no width or opacity, are left out. Read off the map
 * itself (`mapForTests`, set only under automation), so a broken layer
 * expression shows here as it would on screen. The map's own renderer
 * (planfri-map.tsx) answers the same for the same layers (`ownMapForTests`).
 */
export async function drawnLayers(page: Page, id: string): Promise<Record<string, DrawnPaint>> {
  return page.evaluate((id) => {
    type OwnMap = { drawnLayers: (id: string) => Record<string, { width?: number; opacity: number; color: string }> };
    const own = (document.querySelector("[data-map-view]") as unknown as { ownMapForTests?: OwnMap } | null)?.ownMapForTests;
    if (own) return own.drawnLayers(id);
    type Evaluated = { evaluate: (feature: unknown, state: unknown) => unknown };
    type Map = {
      getStyle: () => { layers: { id: string; type: string; source?: string }[] };
      getLayer: (id: string) => { paint: { get: (name: string) => Evaluated } };
      getCanvas: () => HTMLCanvasElement;
      queryRenderedFeatures: (
        box: [[number, number], [number, number]],
        options: { layers: string[] },
      ) => { layer: { id: string }; properties: Record<string, unknown>; state: unknown; id?: unknown }[];
    };
    // Nothing yet while the map is still coming up.
    const map = (document.querySelector("[data-map-view]") as unknown as { mapForTests?: Map } | null)?.mapForTests;
    if (!map) return {};
    const layers = map
      .getStyle()
      .layers.filter((layer) => layer.source === "projects" || layer.source === "project-dots");
    const types = new Map(layers.map((layer) => [layer.id, layer.type]));
    const canvas = map.getCanvas();
    const found = map.queryRenderedFeatures(
      [
        [0, 0],
        [canvas.clientWidth, canvas.clientHeight],
      ],
      { layers: layers.map((layer) => layer.id) },
    );
    const hex = (color: unknown) => {
      const { r, g, b } = color as { r: number; g: number; b: number };
      return `#${[r, g, b].map((part) => Math.round(part * 255).toString(16).padStart(2, "0")).join("")}`;
    };
    const out: Record<string, { width?: number; opacity: number; color: string }> = {};
    for (const feature of found) {
      if (feature.properties.id !== id || out[feature.layer.id]) continue;
      const type = types.get(feature.layer.id)!;
      const paint = map.getLayer(feature.layer.id).paint;
      const read = (name: string) =>
        paint.get(`${type}-${name}`).evaluate({ type: 2, properties: feature.properties, id }, feature.state);
      const width = type === "line" ? Number(read("width")) : type === "circle" ? Number(read("radius")) : undefined;
      const opacity = Number(read("opacity"));
      if (width === 0 || opacity === 0) continue;
      out[feature.layer.id] = { ...(width !== undefined && { width }), opacity, color: hex(read("color")) };
    }
    return out;
  }, id);
}

/**
 * Presses a project on the map as a person would: with the mouse, or a tap
 * on a touch screen, at a point on its shape or dot where the map draws it
 * on top of every other project and nothing on the page lies over the map.
 * The point is found by asking the map what it draws there, so the press
 * goes through the map's own hit testing, as `dispatchEvent` on a stand-in
 * wouldn't.
 */
type OnMap = {
  /** An OpenStreetMap candidate's line rather than a project. */
  osm?: boolean;
  /** The map, or what holds it, when the page has more than one (a drawing map over the explorer's). */
  map?: Locator;
};
export async function pressOnMap(page: Page, id: string, options: OnMap = {}) {
  const at = await pointOnMap(page, id, options);
  const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  if (touch) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
}
/** Moves the mouse onto a project on the map, as `pressOnMap` finds it. */
export async function hoverOnMap(page: Page, id: string, options: OnMap = {}) {
  const at = await pointOnMap(page, id, options);
  await page.mouse.move(at.x, at.y);
}
/**
 * A point in the window on a project's shape or dot (or an OpenStreetMap
 * candidate's line) where the map draws it over every other, with nothing
 * on the page over the map there.
 */
async function pointOnMap(page: Page, id: string, { osm = false, map: within }: OnMap) {
  const sources = osm ? ["osm-lines"] : ["projects", "project-dots"];
  const holder = within ?? page.locator("[data-map-view]").first();
  // The map may still be moving, or drawing what it shows: asked again
  // until it draws the project in the open, for a few seconds.
  for (let attempt = 0; ; attempt++) {
    const at = await findOnMap(holder, id, sources);
    if (at) return at;
    if (attempt === 40) throw new Error(`No point on the map where ${id} is drawn on top and in the open`);
    await page.waitForTimeout(100);
  }
}
function findOnMap(holder: Locator, id: string, sources: string[]) {
  return holder.evaluate((element, [id, sources]) => {
    // The map's own renderer: points on the project, and what it takes a
    // press at each for (its own hit testing, as a press goes through).
    type OwnMap = {
      pointsOf: (id: string) => [number, number][];
      projectAt: (x: number, y: number) => string | null;
      candidatePointsOf: (id: string) => [number, number][];
      candidateAt: (x: number, y: number) => string | null;
      moving: () => boolean;
      canvas: HTMLCanvasElement;
    };
    const holder = element.matches("[data-map-view]") ? element : element.querySelector("[data-map-view]");
    // Nothing yet while the map is still coming up.
    if (!holder) return null;
    const own = (holder as unknown as { ownMapForTests?: OwnMap }).ownMapForTests;
    if (own) {
      if (own.moving()) return null;
      const osm = sources.includes("osm-lines");
      const canvas = own.canvas;
      const box = canvas.getBoundingClientRect();
      for (const [x, y] of osm ? own.candidatePointsOf(id) : own.pointsOf(id)) {
        if (x < 1 || y < 1 || x > canvas.clientWidth - 1 || y > canvas.clientHeight - 1) continue;
        const client = { x: box.left + x, y: box.top + y };
        if (document.elementFromPoint(client.x, client.y) !== canvas) continue;
        if ((osm ? own.candidateAt(x, y) : own.projectAt(x, y)) === id) return client;
      }
      return null;
    }
    type Geometry = { type: string; coordinates: unknown };
    type Map = {
      getStyle: () => { layers: { id: string; source?: string }[] };
      getCanvas: () => HTMLCanvasElement;
      loaded: () => boolean;
      isMoving: () => boolean;
      project: (lngLat: [number, number]) => { x: number; y: number };
      queryRenderedFeatures: (
        at: [number, number] | [[number, number], [number, number]],
        options: { layers: string[] },
      ) => { properties: Record<string, unknown>; geometry: Geometry }[];
    };
    const map = (holder as unknown as { mapForTests?: Map }).mapForTests;
    // Its style still coming in; or moving, or still making the tiles of a
    // new zoom, whose projects may stand elsewhere than the tiles drawn now.
    if (!map || !map.loaded() || map.isMoving()) return null;
    const layers = map
      .getStyle()
      .layers.filter((layer) => layer.source && sources.includes(layer.source))
      .map((layer) => layer.id);
    const canvas = map.getCanvas();
    const box = canvas.getBoundingClientRect();
    const mine = map
      .queryRenderedFeatures(
        [
          [0, 0],
          [canvas.clientWidth, canvas.clientHeight],
        ],
        { layers },
      )
      .filter((feature) => feature.properties.id === id);
    // Its points, and points along its lines and edges between them.
    const points: [number, number][] = [];
    const along = (line: [number, number][]) => {
      for (let index = 0; index < line.length; index++) {
        const a = map.project(line[index]);
        points.push([a.x, a.y]);
        const next = line[index + 1];
        if (!next) continue;
        const b = map.project(next);
        for (const t of [0.5, 0.25, 0.75]) points.push([a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t]);
      }
    };
    for (const { geometry } of mine) {
      const { type, coordinates } = geometry;
      if (type === "Point") along([coordinates as [number, number]]);
      else if (type === "LineString") along(coordinates as [number, number][]);
      else if (type === "MultiLineString" || type === "Polygon")
        for (const line of coordinates as [number, number][][]) along(line);
      else if (type === "MultiPolygon")
        for (const polygon of coordinates as [number, number][][][]) for (const line of polygon) along(line);
    }
    for (const [x, y] of points) {
      if (x < 1 || y < 1 || x > canvas.clientWidth - 1 || y > canvas.clientHeight - 1) continue;
      const client = { x: box.left + x, y: box.top + y };
      if (document.elementFromPoint(client.x, client.y) !== canvas) continue;
      const top = map.queryRenderedFeatures([x, y], { layers })[0];
      if (top?.properties.id === id) return client;
    }
    return null;
  }, [id, sources] as const);
}
