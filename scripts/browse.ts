/**
 * A browser on this worktree's dev server, for agents to look at their work
 * and to probe the page by script: Preview's on port 3000 when it serves this
 * worktree, else one started for the browse and stopped by `close()`. Screenshots come out as the user sees the
 * site: fonts unhinted, at twice the pixels, after the page has hydrated and
 * its fonts have loaded.
 *
 * From the shell, one screenshot per path:
 *
 *   bun scripts/browse.ts / /prosjekt/fornebubanen [--phone] [--dark]
 *     [--as moderator|member] [--full] [--motion] [--webkit] [--out <dir>]
 *
 * `--webkit` draws them with the engine iPhones have (scripts/webkit.ts).
 *
 * It prints each file it wrote (by default under .dev/shots/) and the page's
 * console errors.
 *
 * From a script of your own, anywhere (in your scratchpad too: import this
 * file by its absolute path, and Playwright resolves from the worktree):
 *
 *   import { browse } from "/abs/path/to/worktree/scripts/browse.ts";
 *   const b = await browse({ phone: true, as: "moderator" });
 *   const page = await b.open("/prosjekt/fornebubanen");
 *   await page.getByRole("button", { name: "Del" }).click();
 *   console.log(await b.shot("shared"));
 *   await b.close();
 *
 * `open` and `b.goto` wait for hydration, as the specs' pages do; after a
 * navigation the page makes itself (a link clicked), call `b.ready()`.
 * A finger on the page, and what stands where on each frame: scripts/finger.ts.
 * Motion is reduced unless `motion: true`. Signing in uses the dev accounts
 * (scripts' own requests from the page work too: the dev server takes its own
 * origin).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type Browser, type BrowserContext, chromium, devices, type Locator, type Page } from "@playwright/test";
import { devServer } from "./dev-server";
import { launchWebKit } from "./webkit";

export type BrowseOptions = {
  /** A phone (390×844, touch) instead of a 1440×900 desktop. */
  phone?: boolean;
  /** Any other viewport; wins over `phone`'s size. */
  viewport?: { width: number; height: number };
  dark?: boolean;
  /** Signed in as the dev moderator or member; signed out otherwise. */
  as?: "moderator" | "member";
  /** Keep animations and transitions (they're reduced by default). */
  motion?: boolean;
  /** Where `shot` writes; `.dev/shots` in the worktree by default. */
  out?: string;
  /** The server to open; this worktree's dev server by default. */
  base?: string;
  /** In WebKit, an iPhone's engine, rather than Chromium (scripts/webkit.ts). */
  webkit?: boolean;
};

export type Browse = {
  base: string;
  browser: Browser;
  context: BrowserContext;
  /** The page `open` opened last. */
  page: Page;
  /** The page's console errors and failed requests so far. */
  errors: string[];
  /** A new page at `path`, once it has hydrated and its fonts have loaded. */
  open(path?: string): Promise<Page>;
  /** Navigates the current page, waiting as `open` does. */
  goto(path: string): Promise<Page>;
  /** Waits for hydration and fonts after a navigation the page made. */
  ready(page?: Page): Promise<void>;
  /** A PNG of the viewport, the whole page (`full`) or one element; returns its path. */
  shot(name: string, target?: Locator | { full: true }): Promise<string>;
  close(): Promise<void>;
};

const worktree = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: import.meta.dir, encoding: "utf8" }).stdout.trim();

export async function browse(options: BrowseOptions = {}): Promise<Browse> {
  // Preview's server when it serves this worktree, else one of its own for this browse.
  const server = options.base ? { url: options.base, stop: () => {} } : await devServer(worktree);
  const base = server.url.replace(/\/$/, "");
  const out = resolve(options.out ?? join(worktree, ".dev", "shots"));
  mkdirSync(out, { recursive: true });
  // The machine's GPU where WSL has one (as the specs, playwright.config.ts):
  // the map draws on it rather than in software on the CPU.
  const gpu = existsSync("/dev/dxg") ? ["--use-gl=angle", "--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist"] : [];
  const browser = options.webkit ? await launchWebKit() : await chromium.launch({ args: ["--font-render-hinting=none", ...gpu] });
  const phone = options.phone ? devices["iPhone 13"] : undefined;
  const context = await browser.newContext({
    ...(phone && { userAgent: phone.userAgent, isMobile: true, hasTouch: true }),
    viewport: options.viewport ?? (phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }),
    deviceScaleFactor: 2,
    colorScheme: options.dark ? "dark" : "light",
    reducedMotion: options.motion ? "no-preference" : "reduce",
    baseURL: base,
  });
  if (options.as) {
    const response = await context.request.post("/api/dev-login", {
      data: { role: options.as },
      headers: { Origin: base },
    });
    if (!response.ok()) throw new Error(`Signing in as ${options.as} failed: ${response.status()} ${await response.text()}`);
  }
  const errors: string[] = [];
  const watch = (page: Page) => {
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(String(error)));
  };
  context.on("page", watch);

  const ready = async (page = b.page) => {
    await page.waitForFunction(
      () => !document.getElementById("page-data") || document.documentElement.hasAttribute("data-hydrated"),
      undefined,
      { timeout: 120_000 },
    );
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    // A map's base map has drawn its tiles (project-map.tsx's sign). A page
    // without a map gets two seconds for one to show; a slow one, thirty.
    const since = Date.now();
    await page
      .waitForFunction(
        (since) => {
          const map = document.querySelector("[data-basemap]");
          return map ? map.getAttribute("data-basemap") === "idle" : Date.now() - since > 2000;
        },
        since,
        { timeout: 30_000, polling: 100 },
      )
      .catch(() => {});
  };
  const b: Browse = {
    base,
    browser,
    context,
    page: undefined as unknown as Page,
    errors,
    async open(path = "/") {
      b.page = await context.newPage();
      return b.goto(path);
    },
    async goto(path) {
      // The first visit compiles what changed, which can take a while.
      await b.page.goto(path, { timeout: 120_000 });
      await ready(b.page);
      return b.page;
    },
    ready,
    async shot(name, target) {
      const path = join(out, name.endsWith(".png") ? name : `${name}.png`);
      if (target && "full" in target) await b.page.screenshot({ path, fullPage: true });
      else if (target) await target.screenshot({ path });
      else await b.page.screenshot({ path });
      return path;
    },
    async close() {
      await browser.close();
      server.stop();
    },
  };
  return b;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      phone: { type: "boolean" },
      dark: { type: "boolean" },
      as: { type: "string" },
      full: { type: "boolean" },
      motion: { type: "boolean" },
      out: { type: "string" },
      base: { type: "string" },
      webkit: { type: "boolean" },
    },
  });
  if (values.as && values.as !== "moderator" && values.as !== "member") {
    console.error('--as takes "moderator" or "member".');
    process.exit(1);
  }
  const b = await browse({ ...values, as: values.as as BrowseOptions["as"] });
  try {
    for (const path of positionals.length ? positionals : ["/"]) {
      await b.open(path);
      const name = [path.replace(/^\/|\/$/g, "").replace(/[^\w.-]+/g, "-") || "home", values.phone ? "phone" : "desktop", values.dark && "dark", values.webkit && "webkit"]
        .filter(Boolean)
        .join("-");
      console.log(await b.shot(name, values.full ? { full: true } : undefined));
      await b.page.close();
    }
    for (const error of b.errors) console.log(`console error: ${error}`);
  } finally {
    await b.close();
  }
}
