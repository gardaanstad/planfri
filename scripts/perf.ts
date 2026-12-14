/**
 * Measures first load and scrolling/panning smoothness against a running
 * production server (`bun run build && bun run start`). Medians over N runs.
 *
 *   bun scripts/perf.ts http://localhost:3977 [--runs 5] [--profile desktop|mobile|both]
 *                       [--path /] [--no-interaction] [--json out.json] [--gpu]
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
 */
import { chromium, type Page } from "@playwright/test";

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith("http")) ?? "http://localhost:3977";
const opt = (name: string, d: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : d;
};
const runs = Number(opt("runs", "5"));
const profileArg = opt("profile", "both");
const path = opt("path", "/");
const interaction = !args.includes("--no-interaction");
const jsonOut = opt("json", "");
const gpu = args.includes("--gpu");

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

async function once(profile: Profile) {
  const browser = await chromium.launch({
    args: [
      "--font-render-hinting=none",
      ...(gpu
        ? ["--use-gl=angle", "--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist"]
        : ["--enable-unsafe-swiftshader"]),
    ],
  });
  const context = await browser.newContext({
    viewport: profile.viewport,
    isMobile: profile.mobile,
    hasTouch: profile.mobile,
    userAgent: profile.mobile ? phoneUA : undefined,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: base,
          localStorage: [
            { name: "planfri-welcome-dismissed", value: "1" },
            { name: "planfri-place-hint-dismissed", value: "1" },
          ],
        },
      ],
    },
  });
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

  const bytes = { js: 0, css: 0, html: 0, img: 0, font: 0, other: 0, firstParty: 0, total: 0 };
  let requests = 0;
  cdp.on("Network.loadingFinished", () => requests++);
  const types = new Map<string, { type: string; url: string }>();
  cdp.on("Network.responseReceived", (e) => types.set(e.requestId, { type: e.type, url: e.response.url }));
  cdp.on("Network.loadingFinished", (e) => {
    const t = types.get(e.requestId);
    const n = e.encodedDataLength;
    bytes.total += n;
    if (t?.url.startsWith(base)) bytes.firstParty += n;
    const k =
      t?.type === "Script" ? "js" : t?.type === "Stylesheet" ? "css" : t?.type === "Document" ? "html" : t?.type === "Image" ? "img" : t?.type === "Font" ? "font" : "other";
    bytes[k] += n;
  });

  await page.addInitScript(() => {
    const w = window as unknown as { __perf: Record<string, number> };
    w.__perf = { lcp: 0, tbt: 0, longTasks: 0, cls: 0 };
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__perf.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        w.__perf.longTasks++;
        w.__perf.tbt += Math.max(0, e.duration - 50);
      }
    }).observe({ type: "longtask", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[])
        if (!e.hadRecentInput) w.__perf.cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
    // Map drawn: the first project dot on the map. Base map shown: all its
    // tiles for the first view in (the map's own data-basemap, which both
    // the Leaflet and the MapLibre map set), not merely its canvas made.
    const mo = new MutationObserver(() => {
      if (!w.__perf.mapDots && document.querySelector("[data-project-map] .project-dot, [data-project-map] [data-project-dot]")) {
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

  const t0 = Date.now();
  await page.goto(base + path, { waitUntil: "load", timeout: 120_000 });
  await page.waitForFunction(
    () => (window as unknown as { __perf: Record<string, number> }).__perf.mapDots,
    null,
    { timeout: 120_000 },
  );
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
      tbt: p.tbt,
      longTasks: p.longTasks,
      cls: p.cls,
      domNodes: document.getElementsByTagName("*").length,
      heapMB: ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6,
    };
  });

  const result: Record<string, number> = { ...m, wall, requests, ...Object.fromEntries(Object.entries(bytes).map(([k, v]) => [`kb_${k}`, v / 1024])) };

  if (interaction) {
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
  await browser.close();
  return result;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const out: Record<string, Record<string, number>> = {};
for (const profile of profiles) {
  const all: Record<string, number>[] = [];
  // One warm-up so the server's own first-request costs don't skew run 1.
  await fetch(base + path).catch(() => {});
  for (let i = 0; i < runs; i++) {
    all.push(await once(profile));
    process.stderr.write(".");
  }
  process.stderr.write("\n");
  const keys = Object.keys(all[0]);
  out[profile.name] = Object.fromEntries(keys.map((k) => [k, Math.round(median(all.map((r) => r[k] ?? 0)) * 10) / 10]));
}
console.log(`perf ${base}${path} runs=${runs}`);
const keys = [...new Set(Object.values(out).flatMap((o) => Object.keys(o)))];
console.log(["metric".padEnd(22), ...profiles.map((p) => p.name.padStart(10))].join(" "));
for (const k of keys) console.log([k.padEnd(22), ...profiles.map((p) => String(out[p.name][k] ?? "").padStart(10))].join(" "));
if (jsonOut) await Bun.write(jsonOut, JSON.stringify(out, null, 2));
