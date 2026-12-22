/**
 * Measures first load and scrolling/panning smoothness against a running
 * production server (`bun run build && bun run start`). Medians over N runs.
 *
 *   bun scripts/perf.ts http://localhost:3977 [--runs 5] [--profile desktop|mobile|both]
 *                       [--path /] [--no-interaction] [--json out.json] [--gpu]
 *
 * To compare: `--ab` builds this branch and its base (scripts/base.ts; another
 * commit with `--ref <rev>`), serves both on this worktree's local.db, and
 * measures them by turns (base, branch, branch, base, …), so the machine's
 * load, which other worktrees change by the minute, falls on both alike. Two
 * or more URLs are compared the same way. It prints each metric's medians,
 * the change, and how far the base's own runs spread (`noise`): a change
 * within it is no change. Builds of the base are kept for the next run.
 *
 *   bun scripts/perf.ts --ab [--ref <rev>] [--runs 7] [--profile mobile] [--open] …
 *   bun scripts/perf.ts http://localhost:3940 http://localhost:3941 …
 *
 * The map (MapLibre) always loads its base map unless the build had
 * NEXT_PUBLIC_BASEMAP=off; headless Chromium renders it with software WebGL
 * (SwiftShader), so map-pan frame times include that cost, all of it on the
 * CPU: compare builds A/B on the same machine. `--gpu` asks for the machine's
 * GPU instead (through ANGLE; under WSL, WSLg's D3D12), closer to a browser's.
 *
 * Profiles: desktop = 1440×900, CPU 4× slower, 20 Mbit/s 40 ms RTT;
 *           mobile  = 390×844 phone UA, CPU 6× slower, 1.6 Mbit/s 150 ms RTT (slow 4G).
 * Each run is a fresh context (cold HTTP cache, no localStorage) except
 * the welcome row and place hint dismissed, as in the specs.
 *
 * The map's times: `mapStill` its still's picture painted (lib/map-still.ts),
 * `mapShown` a map first in sight (that picture, or the map's first frame of
 * base tiles), `baseDrawn` that first frame, `basemap` the base map's first
 * view drawn in full (where the map takes over from its still).
 *
 * `--visit` picks which load is measured:
 *   first    (default) the first visit, as above;
 *   repeat   a second visit: a first load warms a profile on disk (its HTTP
 *            and code caches and the service worker, which registers under
 *            automation here as `planfri:service-worker` asks), then a new
 *            tab opens the page again, then reloads it (`reload_*`);
 *   evicted  the same, with the browser's HTTP cache emptied before the
 *            second visit, as after its eviction or a long time away: what
 *            the service worker's own caches keep is all that's left.
 * Throttling reaches workers' requests too, the service worker's and
 * MapLibre's (a page's emulation doesn't), and `net_*` counts what came
 * over the network, from the page or a worker, rather than from a cache
 * (`--net-log` lists it). `kb_*` and `requests` are the page's own, as
 * before: MapLibre's tiles are in `net_*` only. A page that raced the
 * network by the service worker's static route counts as a request of 0
 * bytes: Chromium reports none for it.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContext, chromium, type Page } from "@playwright/test";
import { bakedAt, bakeOut } from "./bake/build";
import { baseCheckout, baseCommit, dependenciesDiffer } from "./base";
import { freePort, refreshDevData, worktree } from "./dev-server";
import { inSlot } from "./slot";

// Measures in one of the machine's slots for heavy jobs (scripts/slot.ts), so
// other worktrees' spec runs don't skew it, nor it them.
if (!process.env.PLANFRI_SLOT)
  process.exit(await inSlot(["bun", ...process.argv.slice(1)], { cwd: process.cwd(), who: `perf ${process.argv.slice(2).join(" ")}` }));

/** Production servers this run started (`--ab`), stopped as it ends. */
const servers: ChildProcess[] = [];
const args = process.argv.slice(2);
const opt = (name: string, d: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : d;
};
const ab = args.includes("--ab");
/** What's measured: one URL, or several compared by turns. */
const targets: { label: string; url: string }[] = ab
  ? await abServers(opt("ref", ""))
  : (() => {
      const urls = args.filter((a) => a.startsWith("http"));
      if (!urls.length) urls.push("http://localhost:3977");
      return urls.map((url, i) => ({ label: urls.length > 1 ? String.fromCharCode(65 + i) : url, url }));
    })();
/** The server being measured right now (one run at a time). */
let base = targets[0].url;
const runs = Number(opt("runs", "5"));
const profileArg = opt("profile", "both");
const path = opt("path", "/");
const interaction = !args.includes("--no-interaction");
/** Opens the list's first project once the map is in, and measures what that costs (`open_*`). */
const openProject = args.includes("--open");
const jsonOut = opt("json", "");
const gpu = args.includes("--gpu");
const visit = opt("visit", "first");
/** Lists each request answered from the network, on stderr. */
const netLog = args.includes("--net-log");
if (!["first", "repeat", "evicted"].includes(visit)) throw new Error(`--visit ${visit}: first, repeat or evicted`);

type Profile = {
  name: string;
  viewport: { width: number; height: number };
  mobile: boolean;
  cpu: number;
  down: number; // bytes/s
  up: number;
  rtt: number;
};
const profiles: Profile[] = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, mobile: false, cpu: 4, down: 20e6 / 8, up: 5e6 / 8, rtt: 40 },
  { name: "mobile", viewport: { width: 390, height: 844 }, mobile: true, cpu: 6, down: 1.6e6 / 8, up: 750e3 / 8, rtt: 150 },
].filter((p) => profileArg === "both" || p.name === profileArg);

const phoneUA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

async function frameStats(page: Page, act: () => Promise<void>) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    let last = performance.now();
    const tick = (t: number) => {
      w.__frames.push(t - last);
      last = t;
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame((t) => {
      last = t;
      requestAnimationFrame(tick);
    });
  });
  await act();
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  });
  const sorted = [...frames].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  return {
    frames: frames.length,
    p50: q(0.5),
    p95: q(0.95),
    max: sorted.at(-1) ?? 0,
    // Frames over 1.5 vsyncs at 60 Hz.
    janky: frames.filter((f) => f > 25).length,
  };
}

/** What one load fetched: from anywhere, and what of it came over the network. */
type Tally = {
  requests: number;
  bytes: Record<"js" | "css" | "html" | "img" | "font" | "other" | "firstParty" | "total", number>;
  /** Requests answered from the network, by the page or a worker, not from a cache. */
  netRequests: number;
  netBytes: number;
  /** The page's requests the service worker answered. */
  fromWorker: number;
};
const newTally = (): Tally => ({
  requests: 0,
  bytes: { js: 0, css: 0, html: 0, img: 0, font: 0, other: 0, firstParty: 0, total: 0 },
  netRequests: 0,
  netBytes: 0,
  fromWorker: 0,
});

type ResponseEvent = {
  requestId: string;
  type: string;
  response: {
    url: string;
    fromDiskCache?: boolean;
    fromServiceWorker?: boolean;
    fromPrefetchCache?: boolean;
    /** Set when a static route answered: `network` when it went past the worker to the network. */
    serviceWorkerRouterInfo?: { actualSourceType?: string };
  };
};
/**
 * Counts a target's requests into `tally()`: the page's (all of them, as
 * before, and those from the network) or a worker's (only those from the
 * network).
 */
function counter(tally: () => Tally, worker: boolean) {
  const responses = new Map<string, ResponseEvent>();
  const cached = new Set<string>();
  return {
    response: (e: ResponseEvent) => responses.set(e.requestId, e),
    servedFromCache: (e: { requestId: string }) => cached.add(e.requestId),
    finished: (e: { requestId: string; encodedDataLength: number }) => {
      const t = tally();
      const r = responses.get(e.requestId);
      const n = e.encodedDataLength;
      const routedPast = r?.response.serviceWorkerRouterInfo?.actualSourceType === "network";
      const network =
        !cached.has(e.requestId) &&
        !r?.response.fromDiskCache &&
        !r?.response.fromPrefetchCache &&
        (!r?.response.fromServiceWorker || routedPast);
      if (network) {
        t.netRequests++;
        t.netBytes += n;
        if (netLog) console.error(`  net ${worker ? "worker" : "page  "} ${Math.round(n / 1024)} kB ${r?.response.url.slice(0, 110)}`);
      }
      if (worker) return;
      if (r?.response.fromServiceWorker && !routedPast) t.fromWorker++;
      t.requests++;
      t.bytes.total += n;
      if (r?.response.url.startsWith(base)) t.bytes.firstParty += n;
      const k =
        r?.type === "Script" ? "js" : r?.type === "Stylesheet" ? "css" : r?.type === "Document" ? "html" : r?.type === "Image" ? "img" : r?.type === "Font" ? "font" : "other";
      t.bytes[k] += n;
    },
  };
}

/**
 * Throttles and counts workers' own requests, which a page's CDP session
 * neither sees nor throttles: the service worker's, and MapLibre's (its
 * dedicated workers fetch the base map's tiles and glyphs). Attached from
 * the browser's session as each starts (legacy, unflattened sessions, as
 * Playwright's CDP session can't address flattened ones).
 */
async function tapWorkers(browser: Browser, profile: Profile, tally: () => Tally) {
  const session = await browser.newBrowserCDPSession();
  const sessions = new Map<string, ReturnType<typeof counter>>();
  let id = 0;
  const send = (sessionId: string, method: string, params: object = {}) =>
    session
      .send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id: ++id, method, params }) })
      .catch(() => {});
  session.on("Target.receivedMessageFromTarget", ({ sessionId, message }) => {
    const count = sessions.get(sessionId);
    const { method, params } = JSON.parse(message) as { method?: string; params: never };
    if (!count || !method) return;
    if (method === "Network.responseReceived") count.response(params);
    if (method === "Network.requestServedFromCache") count.servedFromCache(params);
    if (method === "Network.loadingFinished") count.finished(params);
  });
  const attached = new Set<string>();
  const attach = async (info: { targetId: string; type: string }) => {
    if ((info.type !== "service_worker" && info.type !== "worker") || attached.has(info.targetId)) return;
    attached.add(info.targetId);
    const { sessionId } = await session.send("Target.attachToTarget", { targetId: info.targetId, flatten: false });
    sessions.set(sessionId, counter(tally, true));
    await send(sessionId, "Network.enable");
    await send(sessionId, "Network.emulateNetworkConditions", {
      offline: false,
      latency: profile.rtt,
      downloadThroughput: profile.down,
      uploadThroughput: profile.up,
    });
  };
  session.on("Target.targetCreated", ({ targetInfo }) => void attach(targetInfo).catch(() => {}));
  session.on("Target.targetDestroyed", ({ targetId }) => attached.delete(targetId));
  await session.send("Target.setDiscoverTargets", { discover: true });
}


async function measure(page: Page, profile: Profile, tally: Tally, navigate: () => Promise<unknown>, interact: boolean) {
  const t0 = Date.now();
  await navigate();
  await page
    .waitForFunction(() => (window as unknown as { __perf: Record<string, number> }).__perf.mapDots, null, { timeout: 120_000 })
    .catch(async (error: unknown) => {
      // What the page had come to, to tell a hang from a slow load.
      const state = await page
        .evaluate(() => ({
          url: location.href,
          maps: [...document.querySelectorAll("[data-map-shell] > div > div")].map((element) =>
            [...element.attributes].map((attribute) => `${attribute.name}=${attribute.value}`).join(" "),
          ),
          dots: document.querySelectorAll("[data-project-dot]").length,
          groups: document.querySelectorAll("[data-cluster]").length,
          hydrated: document.documentElement.hasAttribute("data-hydrated"),
        }))
        .catch(() => null);
      console.error("No project dots on the map:", JSON.stringify(state));
      throw error;
    });
  await page
    .waitForFunction(() => (window as unknown as { __perf: Record<string, number> }).__perf.projectsDrawn, null, {
      timeout: 20_000,
    })
    .catch(() => {});
  // And the base map's first view in full, as far as a slow phone gets.
  await page
    .waitForFunction(() => (window as unknown as { __perf: Record<string, number> }).__perf.basemap, null, {
      timeout: profile.mobile ? 45_000 : 20_000,
    })
    .catch(() => {});
  // Let late long tasks (basemap, idle preloads) land.
  await page.waitForTimeout(3000);
  const wall = Date.now() - t0;
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
    const p = (window as unknown as { __perf: Record<string, number> }).__perf;
    return {
      ttfb: nav.responseStart,
      fcp,
      lcp: p.lcp,
      dcl: nav.domContentLoadedEventEnd,
      load: nav.loadEventEnd,
      hydrated: p.hydrated ?? 0,
      mapDots: p.mapDots ?? 0,
      projectsDrawn: p.projectsDrawn ?? 0,
      baseDrawn: p.baseDrawn ?? 0,
      basemap: p.basemap ?? 0,
      // A map in sight: the still's picture, or else the map's first base frame.
      mapStill: p.mapStill ?? 0,
      mapShown: p.mapStill ? Math.min(p.mapStill, p.baseDrawn || Infinity) : (p.baseDrawn ?? 0),
      tbt: p.tbt,
      longTasks: p.longTasks,
      cls: p.cls,
      domNodes: document.getElementsByTagName("*").length,
      heapMB: ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6,
    };
  });

  const result: Record<string, number> = {
    ...m,
    wall,
    requests: tally.requests,
    ...Object.fromEntries(Object.entries(tally.bytes).map(([k, v]) => [`kb_${k}`, v / 1024])),
    net_requests: tally.netRequests,
    net_kb: tally.netBytes / 1024,
    sw_served: tally.fromWorker,
  };

  if (openProject) {
    // A project opened from the list: the panel opens and the map frames it.
    // What it costs: blocking time and the longest task in the two seconds
    // after the press, and when the map has drawn the project's view.
    const card = page.locator("[data-card-link]").first();
    if (await card.count()) {
      const t0 = await page.evaluate(() => performance.now());
      await card.click();
      const moved = await page
        .waitForFunction(() => document.querySelector('[data-basemap="loading"]'), null, { timeout: 1500 })
        .then(() => true, () => false);
      if (moved) await page.waitForFunction(() => document.querySelector('[data-basemap="idle"]'), null, { timeout: 30_000 }).catch(() => {});
      const t1 = await page.evaluate(() => performance.now());
      await page.waitForTimeout(Math.max(0, 2000 - (t1 - t0)) + 200);
      const tasks = await page.evaluate(() => (window as unknown as { __tasks?: number[][] }).__tasks ?? []);
      const after = tasks.filter(([start]) => start >= t0 && start < t0 + 2000);
      result.open_settled = moved ? t1 - t0 : 0;
      result.open_tbt = after.reduce((sum, [, duration]) => sum + Math.max(0, duration - 50), 0);
      result.open_longest = Math.max(0, ...after.map(([, duration]) => duration));
    }
  }

  if (interact) {
    // The map is panned first: on phones the list scroll raises the drawer
    // over the map, so a pan after it would press a list card instead.
    const map = page.locator("[data-project-map]").first();
    const mb = await map.boundingBox();
    if (mb) {
      const cx = mb.x + mb.width * (profile.mobile ? 0.5 : 0.7);
      const cy = mb.y + mb.height * (profile.mobile ? 0.3 : 0.5);
      const s = await frameStats(page, async () => {
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        for (let i = 0; i < 40; i++) {
          await page.mouse.move(cx + Math.sin(i / 6) * 150, cy + Math.cos(i / 6) * 80);
          await page.waitForTimeout(16);
        }
        await page.mouse.up();
        // Zoom in and out with the wheel.
        for (let i = 0; i < 6; i++) {
          await page.mouse.wheel(0, i < 3 ? -200 : 200);
          await page.waitForTimeout(150);
        }
        await page.waitForTimeout(500);
      });
      for (const [k, v] of Object.entries(s)) result[`mapPan_${k}`] = v;
    }
    // Unthrottled network for interaction; CPU throttle stays.
    const list = page.locator("[data-drawer-scroll]").first();
    if (await list.count()) {
      const box = await list.boundingBox();
      if (box) {
        const s = await frameStats(page, async () => {
          await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 300));
          for (let i = 0; i < 40; i++) {
            await page.mouse.wheel(0, 120);
            await page.waitForTimeout(30);
          }
          await page.waitForTimeout(300);
        });
        for (const [k, v] of Object.entries(s)) result[`listScroll_${k}`] = v;
      }
    }
  }
  return result;
}

/** Waits for the service worker the page registered to be active, if it registers one. */
async function serviceWorkerReady(page: Page) {
  const registered = await page.evaluate(async () => {
    // The page registers it once loaded and idle, long before the base map is in.
    for (let i = 0; i < 20; i++) {
      if (await navigator.serviceWorker?.getRegistration()) return true;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return false;
  });
  if (!registered) return false;
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  // Its caches filling with what the page goes on fetching.
  await page.waitForTimeout(3000);
  return true;
}

/** The welcome row and place hint dismissed, as in the specs; the service worker asked for. */
const seeded = [
  { name: "planfri-welcome-dismissed", value: "1" },
  { name: "planfri-place-hint-dismissed", value: "1" },
  // The service worker registers under automation only when asked.
  { name: "planfri:service-worker", value: "on" },
];

async function once(profile: Profile) {
  const args = [
    "--font-render-hinting=none",
    ...(gpu
      ? ["--use-gl=angle", "--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist"]
      : ["--enable-unsafe-swiftshader"]),
  ];
  const device = {
    viewport: profile.viewport,
    isMobile: profile.mobile,
    hasTouch: profile.mobile,
    userAgent: profile.mobile ? phoneUA : undefined,
  };
  let context: BrowserContext;
  let browser: Browser;
  let profileDir = "";
  if (visit === "first") {
    browser = await chromium.launch({ args });
    context = await browser.newContext({
      ...device,
      storageState: { cookies: [], origins: [{ origin: base, localStorage: seeded }] },
    });
  } else {
    // A profile on disk, as a returning visitor's: off the record, as a
    // new context is, Chromium keeps no V8 code cache for the HTTP cache's
    // scripts, so a repeat visit without the worker would compile them all
    // again, as no real browser does. Its Browser comes from a second
    // connection, for the CDP session the worker's tap needs.
    profileDir = mkdtempSync(join(tmpdir(), "planfri-perf-"));
    const port = 9300 + Math.floor(Math.random() * 600);
    context = await chromium.launchPersistentContext(profileDir, { args: [...args, `--remote-debugging-port=${port}`], ...device });
    await context.addInitScript((items) => {
      for (const { name, value } of items) localStorage.setItem(name, value);
    }, seeded);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  }
  await context.addInitScript(() => {
    const w = window as unknown as { __perf: Record<string, number> };
    w.__perf = { lcp: 0, tbt: 0, longTasks: 0, cls: 0 };
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__perf.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    // The map's still painted (lib/map-still.ts): its picture's element timing.
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries() as unknown as { identifier: string; renderTime: number; loadTime: number }[])
          if (e.identifier === "map-still" && !w.__perf.mapStill) w.__perf.mapStill = e.renderTime || e.loadTime;
      }).observe({ type: "element", buffered: true });
    } catch {
      // No element timing: no still measured.
    }
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        w.__perf.longTasks++;
        w.__perf.tbt += Math.max(0, e.duration - 50);
        ((w as unknown as { __tasks: number[][] }).__tasks ??= []).push([e.startTime, e.duration]);
      }
    }).observe({ type: "longtask", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[])
        if (!e.hadRecentInput) w.__perf.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
    // Map drawn: the first project dot (or group) on the map. Base map shown: all its
    // tiles for the first view in (the map's own data-basemap, which both
    // the Leaflet and the MapLibre map set), not merely its canvas made.
    const mo = new MutationObserver(() => {
      // A view with every project in a group has no dot: its groups, made
      // as the dots are, count.
      if (!w.__perf.mapDots && document.querySelector("[data-project-map] .project-dot, [data-project-map] [data-project-dot], [data-project-map] [data-cluster]")) {
        w.__perf.mapDots = performance.now();
      }
      if (!w.__perf.hydrated && document.documentElement.hasAttribute("data-hydrated")) {
        w.__perf.hydrated = performance.now();
      }
      if (!w.__perf.basemap && document.querySelector('[data-basemap="idle"]')) {
        w.__perf.basemap = performance.now();
      }
      if (w.__perf.mapDots && w.__perf.basemap && w.__perf.hydrated) mo.disconnect();
    });
    document.addEventListener("DOMContentLoaded", () =>
      mo.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-basemap", "data-hydrated"],
      }),
    );
    // Projects drawn: the first frame the map draws a project in, shape or
    // dot (a feature of the projects' layers drawn in a tier, not hidden).
    // Base drawn: the first frame drawing any of the base map's tiles.
    // The map is `mapForTests` on its element (set under automation), or
    // found in React's state for builds from before it.
    type GlMap = {
      getStyle: () => { layers: { id: string; source?: string }[] };
      on: (type: string, listener: () => void) => void;
      off: (type: string, listener: () => void) => void;
      queryRenderedFeatures: (options: { layers: string[] }) => { state: Record<string, unknown> }[];
    };
    type GlMapLike = {
      on: (type: string, listener: (info?: { tiles: number; dots: number }) => void) => void;
      off: (type: string, listener: (info?: { tiles: number; dots: number }) => void) => void;
    };
    const findMap = (): GlMap | null => {
      const element = document.querySelector("[data-map-view]") as (Element & { mapForTests?: GlMap }) | null;
      if (!element) return null;
      if (element.mapForTests) return element.mapForTests;
      for (const node of [element, element.parentElement]) {
        const key = node && Object.keys(node).find((name) => name.startsWith("__reactFiber"));
        let fiber = key ? (node as unknown as Record<string, { memoizedState: unknown; return: unknown }>)[key] : null;
        while (fiber) {
          let state = fiber.memoizedState as { memoizedState?: { current?: { getStyle?: unknown } }; next?: unknown } | null;
          while (state) {
            const value = state.memoizedState?.current;
            if (value && typeof value.getStyle === "function") return value as unknown as GlMap;
            state = state.next as typeof state;
          }
          fiber = fiber.return as typeof fiber;
        }
      }
      return null;
    };
    const watch = () => {
      // The map's own renderer (planfri-map.tsx) says what each frame drew.
      const gl = (document.querySelector("[data-map-view]") as (Element & { glMapForTests?: GlMapLike }) | null)?.glMapForTests;
      if (gl) {
        const drawn = (info?: { tiles: number; dots: number }) => {
          if (!info) return;
          if (!w.__perf.baseDrawn && info.tiles > 0) w.__perf.baseDrawn = performance.now();
          if (!w.__perf.projectsDrawn && info.dots > 0) w.__perf.projectsDrawn = performance.now();
          if (w.__perf.baseDrawn && w.__perf.projectsDrawn) gl.off("render", drawn);
        };
        gl.on("render", drawn);
        return;
      }
      const map = findMap();
      if (!map) return requestAnimationFrame(watch);
      const drawn = () => {
        let layers: string[];
        let base: string[];
        try {
          const style = map.getStyle();
          layers = style.layers
            .filter((layer) => layer.source === "projects" || layer.source === "project-dots")
            .map((layer) => layer.id);
          base = style.layers.filter((layer) => layer.source === "openmaptiles").map((layer) => layer.id);
        } catch {
          return;
        }
        if (!w.__perf.baseDrawn && base.length && map.queryRenderedFeatures({ layers: base }).length)
          w.__perf.baseDrawn = performance.now();
        if (!w.__perf.projectsDrawn && layers.length && map.queryRenderedFeatures({ layers }).some((feature) => Number(feature.state.t ?? 0) > 0))
          w.__perf.projectsDrawn = performance.now();
        if (w.__perf.projectsDrawn && (w.__perf.baseDrawn || !base.length)) map.off("render", drawn);
      };
      map.on("render", drawn);
    };
    requestAnimationFrame(watch);
  });
  let tally = newTally();
  await tapWorkers(browser, profile, () => tally);
  const open = async () => {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: profile.rtt,
      downloadThroughput: profile.down,
      uploadThroughput: profile.up,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
    const count = counter(() => tally, false);
    cdp.on("Network.responseReceived", count.response);
    cdp.on("Network.requestServedFromCache", count.servedFromCache);
    cdp.on("Network.loadingFinished", count.finished);
    return { page, cdp };
  };

  let result: Record<string, number>;
  if (visit === "first") {
    const { page } = await open();
    result = await measure(page, profile, tally, () => page.goto(base + path, { waitUntil: "load", timeout: 120_000 }), interaction);
  } else {
    const warm = await open();
    await measure(warm.page, profile, tally, () => warm.page.goto(base + path, { waitUntil: "load", timeout: 120_000 }), false);
    // The base map's tiles in, to be found again.
    await warm.page
      .waitForFunction(() => (window as unknown as { __perf: Record<string, number> }).__perf.basemap, null, { timeout: 60_000 })
      .catch(() => {});
    const worker = await serviceWorkerReady(warm.page);
    await warm.page.close();
    const { page, cdp } = await open();
    if (visit === "evicted") await cdp.send("Network.clearBrowserCache");
    tally = newTally();
    const second = await measure(page, profile, tally, () => page.goto(base + path, { waitUntil: "load", timeout: 120_000 }), false);
    await page
      .waitForFunction(() => (window as unknown as { __perf: Record<string, number> }).__perf.basemap, null, { timeout: 30_000 })
      .catch(() => {});
    second.basemap = await page.evaluate(() => (window as unknown as { __perf: Record<string, number> }).__perf.basemap ?? 0);
    tally = newTally();
    const third = await measure(page, profile, tally, () => page.reload({ waitUntil: "load", timeout: 120_000 }), interaction);
    result = { ...second, worker: Number(worker), ...Object.fromEntries(Object.entries(third).map(([k, v]) => [`reload_${k}`, v])) };
  }
  await context.close();
  await browser.close();
  if (profileDir) rmSync(profileDir, { recursive: true, force: true });
  return result;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const round1 = (n: number) => Math.round(n * 10) / 10;
/** Each target's runs, by profile. */
const results = new Map(targets.map((t) => [t.label, {} as Record<string, Record<string, number>[]>]));
for (const profile of profiles) {
  // One warm-up so the server's own first-request costs don't skew run 1.
  for (const target of targets) await fetch(target.url + path).catch(() => {});
  for (let i = 0; i < runs; i++) {
    // By turns, the order flipped each round (A B, B A, …): what drifts
    // over the minutes falls on every target alike.
    const order = i % 2 ? [...targets].reverse() : targets;
    for (const target of order) {
      base = target.url;
      ((results.get(target.label)![profile.name] ??= [])).push(await once(profile));
    }
    process.stderr.write(".");
  }
  process.stderr.write("\n");
}
const medians = (runs: Record<string, number>[]) => {
  const keys = [...new Set(runs.flatMap((r) => Object.keys(r)))];
  return Object.fromEntries(keys.map((k) => [k, round1(median(runs.map((r) => r[k] ?? 0)))]));
};

if (targets.length === 1) {
  const out = Object.fromEntries(profiles.map((p) => [p.name, medians(results.get(targets[0].label)![p.name])]));
  console.log(`perf ${base}${path} runs=${runs}`);
  const keys = [...new Set(Object.values(out).flatMap((o) => Object.keys(o)))];
  console.log(["metric".padEnd(22), ...profiles.map((p) => p.name.padStart(10))].join(" "));
  for (const k of keys) console.log([k.padEnd(22), ...profiles.map((p) => String(out[p.name][k] ?? "").padStart(10))].join(" "));
  if (jsonOut) await Bun.write(jsonOut, JSON.stringify(out, null, 2));
} else {
  const [first, ...rest] = targets;
  console.log(`perf ${path} runs=${runs}, by turns: ${targets.map((t) => `${t.label} ${t.url}`).join(", ")}`);
  const out: Record<string, Record<string, Record<string, number>>> = {};
  for (const profile of profiles) {
    const runsOf = (label: string) => results.get(label)![profile.name];
    for (const t of targets) (out[t.label] ??= {})[profile.name] = medians(runsOf(t.label));
    const keys = Object.keys(out[first.label][profile.name]);
    console.log(
      `\n${profile.name.padEnd(22)} ${[first, ...rest].map((t) => t.label.padStart(10)).join(" ")} ${rest.map(() => "change".padStart(8)).join(" ")}    noise`,
    );
    for (const k of keys) {
      const a = out[first.label][profile.name][k];
      const values = runsOf(first.label).map((r) => r[k] ?? 0);
      // How far the first target's own runs spread around their median.
      const noise = a ? (Math.max(...values) - Math.min(...values)) / 2 / Math.abs(a) : 0;
      const changes = rest.map((t) => {
        const b = out[t.label][profile.name][k];
        if (a === b) return "";
        return a ? `${b > a ? "+" : ""}${Math.round(((b - a) / Math.abs(a)) * 100)}%` : "new";
      });
      console.log(
        [
          k.padEnd(22),
          ...targets.map((t) => String(out[t.label][profile.name][k] ?? "").padStart(10)),
          ...changes.map((c) => c.padStart(8)),
          noise ? `±${Math.round(noise * 100)}%`.padStart(8) : "",
        ].join(" "),
      );
    }
  }
  if (jsonOut) await Bun.write(jsonOut, JSON.stringify(out, null, 2));
}
stopServers();

function stopServers() {
  for (const server of servers) if (server.exitCode === null) server.kill("SIGTERM");
}

/**
 * Builds this worktree and its base (another commit with `ref`) and serves
 * both on free ports, on the worktree's local.db: `[base, branch]`.
 */
async function abServers(ref: string) {
  const dir = worktree();
  refreshDevData(dir);
  const commit = baseCommit(dir, ref || undefined);
  const checkout = baseCheckout(dir, commit);
  if (dependenciesDiffer(dir, commit))
    console.error("The base's dependencies (bun.lock) differ from this worktree's; it builds with this worktree's node_modules.");
  const vite = join(dir, "node_modules", ".bin", "vite");
  // Each draws an overview baked by its own code, as its renderer reads it:
  // a build without one, or with one it can't read, draws with MapLibre
  // (vite.config.mts), and the map measured would be another one. The
  // checkout has none, so it's baked there, from this worktree's source tiles.
  if (!bakedAt(bakeOut(dir))) console.error("No baked overview here (bun scripts/bake.ts): both draw the map with MapLibre alone.");
  else if (!existsSync(join(bakeOut(checkout.dir), "manifest.json"))) {
    const theirs = join(checkout.dir, ".dev", "bake");
    mkdirSync(theirs, { recursive: true });
    for (const kept of ["source", "glyphs"]) if (!existsSync(join(theirs, kept))) symlinkSync(join(dir, ".dev", "bake", kept), join(theirs, kept));
    const result = spawnSync("bun", ["scripts/bake.ts"], { cwd: checkout.dir, stdio: ["ignore", "ignore", "inherit"] });
    if (result.status !== 0) throw new Error("Baking the base's overview failed.");
    rmSync(join(checkout.dir, "dist-ab"), { recursive: true, force: true });
  }
  const build = (cwd: string, out: string, what: string) => {
    const started = Date.now();
    const result = spawnSync(vite, ["build", "--logLevel", "error"], {
      cwd,
      env: { ...process.env, BUILD_DIR: out },
      stdio: ["ignore", "inherit", "inherit"],
    });
    if (result.status !== 0) throw new Error(`Building ${what} failed.`);
    console.error(`built ${what} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  };
  // The base's build stays with its checkout, which is made again when the commit changes.
  const baseOut = join(checkout.dir, "dist-ab");
  if (!existsSync(join(baseOut, "server", "start.mjs"))) build(checkout.dir, "dist-ab", `the base (${commit.slice(0, 8)})`);
  const branchOut = join(dir, ".dev", "ab-branch");
  build(dir, branchOut, "this branch");
  process.on("exit", stopServers);
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => {
      stopServers();
      process.exit(1);
    });
  const serve = async (out: string, label: string) => {
    const port = freePort(4900);
    const log = openSync(join(dir, ".dev", `ab-${label}.log`), "w");
    // From the worktree, for its .env files; on its local.db, as the dev server.
    const server = spawn("bun", [join(out, "server", "start.mjs")], {
      cwd: dir,
      env: {
        ...process.env,
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        DATABASE_URL: `file:${join(dir, "local.db")}`,
        DATABASE_AUTH_TOKEN: "",
      },
      stdio: ["ignore", log, log],
    });
    servers.push(server);
    const url = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 300 && server.exitCode === null; i++) {
      if (await fetch(`${url}/favicon.ico`).then((r) => r.ok, () => false)) return { label, url };
      await Bun.sleep(50);
    }
    throw new Error(`The ${label} server didn't come up; see .dev/ab-${label}.log.`);
  };
  return [await serve(baseOut, "base"), await serve(branchOut, "branch")];
}
