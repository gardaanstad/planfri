/**
 * Draws the map's still (lib/map-still.ts): a picture of the map's first
 * view of Norway at each zoom it opens on, for phones and desktops, in both
 * tones, from the map itself on this worktree's dev server, without the
 * projects (the server draws those over it as they stand). Writes them to
 * public/map-still/ and their manifest to app/components/map-still.json.
 *
 *   bun scripts/map-still.ts           draw them all again
 *   bun scripts/map-still.ts --check   whether they're drawn from the map as it is
 *
 * Run it again whenever the overview's look changes (map-style.ts, its
 * styles in app/components/basemap/, its tiles, MapLibre): the manifest
 * keeps a hash of what they were drawn from (map-still-inputs.ts), and
 * tests/map-still.spec.ts fails until they're drawn from the map as it is.
 * Labels are kept clear of the projects' groups as local.db's stood.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StillVariant } from "../app/lib/map-still";
import { stillInputs } from "./map-still-inputs";

const worktree = join(import.meta.dirname, "..");
const manifestPath = join(worktree, "app/components/map-still.json");
const publicDir = join(worktree, "public/map-still");

/** What a picture is: the layout and zoom it's for, its size and Norway's centre in it. */
type Plan = Omit<StillVariant, "files">;

/**
 * Each picture's size: as much as the windows that open on its zoom show,
 * from Norway's centre, for windows up to a phone's 480px or a desktop's
 * 2048px across (twice that is the most MapLibre draws at once) and, on
 * desktops, framed by their height (wider still, a window frames by its
 * width at a lower zoom, with more above and below than the picture has).
 */
async function plans(): Promise<Plan[]> {
  const { stillFraming } = await import("../app/lib/map-still");
  const { boxOf } = await import("../app/components/map-view");
  const { norwayBounds } = await import("../app/lib/data");
  const { panelSizing: p } = await import("../app/components/panel-resizer");
  const box = boxOf(norwayBounds);
  const panelOf = (width: number) =>
    Math.round(
      Math.min(
        Math.max(Math.round(Math.min(Math.max(width * p.share, p.narrowest), p.widest)), p.min),
        Math.max(p.min, Math.min(p.max, width - p.minMap)),
      ),
    );
  const found = new Map<string, Plan & { left: number; right: number; up: number; down: number; windows: number }>();
  for (const phone of [true, false]) {
    const [w0, w1, h0, h1] = phone ? [320, 480, 560, 1000] : [1024, 2048, 540, 1500];
    for (let width = w0; width <= w1; width += 2)
      for (let height = h0; height <= h1; height += 2) {
        const panel = phone ? 0 : panelOf(width);
        const { zoom, x, y } = stillFraming(box, width, height, phone, panel);
        if (!phone) {
          // Framed by its height: as wide again would frame no closer.
          const wider = stillFraming(box, width * 4, height, phone, panel);
          if (wider.zoom !== zoom) continue;
        }
        const reach = phone ? Math.min(height, height - Math.round(height * 0.58) + 40) : height;
        const key = `${phone}-${zoom}`;
        const plan = found.get(key) ?? {
          layout: phone ? ("phone" as const) : ("desktop" as const),
          zoom,
          width: 0,
          height: 0,
          x: 0,
          y: 0,
          left: 0,
          right: 0,
          up: 0,
          down: 0,
          windows: 0,
        };
        plan.left = Math.max(plan.left, x);
        plan.right = Math.max(plan.right, width - x);
        plan.up = Math.max(plan.up, y);
        plan.down = Math.max(plan.down, reach - y);
        plan.windows++;
        found.set(key, plan);
      }
  }
  return [...found.values()]
    .filter((plan) => plan.windows > 200)
    .map(({ layout, zoom, left, right, up, down }) => {
      const x = Math.ceil(left);
      const y = Math.ceil(up);
      return { layout, zoom, x, y, width: x + Math.ceil(right), height: y + Math.ceil(down) };
    })
    .sort((a, b) => a.layout.localeCompare(b.layout) || a.zoom - b.zoom);
}

async function draw() {
  const sharp = (await import("sharp")).default;
  const { browse } = await import("./browse");
  const { boxOf, pointOf } = await import("../app/components/map-view");
  const { norwayBounds } = await import("../app/lib/data");
  const box = boxOf(norwayBounds);
  const centre = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const inputs = stillInputs();
  const all = await plans();
  console.log(`Drawing ${all.length} views in two tones:`);
  for (const plan of all) console.log(`  ${plan.layout} ${plan.zoom}: ${plan.width}×${plan.height}`);
  const b = await browse({});
  const files = new Map(all.map((plan) => [plan, { light: {}, dark: {} } as StillVariant["files"]]));
  const ground: Record<string, string> = {};
  const written = new Set<string>();
  mkdirSync(publicDir, { recursive: true });
  try {
    // One page for each tone, layout and pixel density, the window resized
    // for each zoom. Phones draw the map at twice their pixels at most
    // (project-map.tsx).
    for (const tone of ["light", "dark"] as const)
      for (const [layout, ratio] of [["phone", 2], ["desktop", 1], ["desktop", 2]] as const) {
        const plans = all.filter((plan) => plan.layout === layout);
        if (!plans.length) continue;
        const context = await b.browser.newContext({
          viewport: { width: plans[0].width, height: plans[0].height },
          deviceScaleFactor: ratio,
          colorScheme: tone,
          reducedMotion: "reduce",
          baseURL: b.base,
        });
        await context.addInitScript(() => {
          localStorage.setItem("planfri-welcome-dismissed", "1");
          localStorage.removeItem("planfri-map-view");
        });
        const page = await context.newPage();
        await page.goto("/", { timeout: 120_000 });
        await b.ready(page);
        for (const plan of plans) {
          await page.setViewportSize({ width: plan.width, height: plan.height });
          // Where the map's centre goes for Norway's to lie at (x, y).
          const scale = 2 ** plan.zoom;
          const [lat, lng] = pointOf([
            centre[0] + (plan.width / 2 - plan.x) / scale,
            centre[1] + (plan.height / 2 - plan.y) / scale,
          ]);
          const shot = await page.evaluate(
            async ({ lat, lng, zoom, width, height, ratio }) => {
              type GlMap = {
                jumpTo(options: object): void;
                loaded(): boolean;
                areTilesLoaded(): boolean;
                isMoving(): boolean;
                getStyle(): { layers: { id: string; type: string; source?: string; paint?: Record<string, unknown> }[] };
                setLayoutProperty(id: string, name: string, value: unknown): void;
                once(type: string, listener: () => void): void;
                triggerRepaint(): void;
                getCanvas(): HTMLCanvasElement;
              };
              const map = (document.querySelector("[data-map-view]") as unknown as { mapForTests: GlMap }).mapForTests;
              const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
              const settled = async () => {
                await wait(300);
                while (!(map.loaded() && map.areTilesLoaded() && !map.isMoving())) await wait(100);
              };
              // The map follows its container's new size.
              while (map.getCanvas().width !== width * ratio || map.getCanvas().height !== height * ratio) await wait(50);
              // MapLibre's zoom is ours less one (map-view.ts).
              map.jumpTo({ center: [lng, lat], zoom: zoom - 1 });
              await settled();
              // The projects grouped at this zoom, and the labels kept clear
              // of them; then the projects hidden, the labels left as placed.
              await wait(1500);
              const layers = map.getStyle().layers;
              for (const layer of layers)
                if (layer.source === "projects" || layer.source === "project-dots")
                  map.setLayoutProperty(layer.id, "visibility", "none");
              // Hidden, not taken out: the groups' marks keep the labels clear
              // of them by their size on the page, which a group out of the
              // layout doesn't have.
              if (!document.getElementById("still-hidden")) {
                const style = document.createElement("style");
                style.id = "still-hidden";
                style.textContent = ".maplibregl-marker{visibility:hidden!important}";
                document.head.append(style);
              }
              await wait(500);
              await settled();
              const background = layers.find((layer) => layer.type === "background")?.paint?.["background-color"];
              const url = await new Promise<string>((resolve) => {
                map.once("render", () => resolve(map.getCanvas().toDataURL("image/png")));
                map.triggerRepaint();
              });
              return { url, background: typeof background === "string" ? background : null };
            },
            { lat, lng, zoom: plan.zoom, width: plan.width, height: plan.height, ratio },
          );
          const png = Buffer.from(shot.url.split(",")[1], "base64");
          const meta = await sharp(png).metadata();
          if (meta.width !== plan.width * ratio || meta.height !== plan.height * ratio)
            throw new Error(`${plan.layout} ${plan.zoom}: drawn ${meta.width}×${meta.height}, wanted ${plan.width * ratio}×${plan.height * ratio}`);
          const avif = await sharp(png).avif({ quality: 45, effort: 6 }).toBuffer();
          const hash = createHash("sha256").update(avif).digest("hex").slice(0, 10);
          const name = `${plan.layout}-${plan.zoom}-${tone}@${ratio}x.${hash}.avif`;
          writeFileSync(join(publicDir, name), avif);
          written.add(name);
          files.get(plan)![tone][String(ratio)] = `/map-still/${name}`;
          if (shot.background) ground[tone] = shot.background;
          console.log(`  ${name}: ${Math.round(avif.length / 1024)} kB`);
        }
        await context.close();
      }
  } finally {
    await b.close();
  }
  const variants: StillVariant[] = all.map((plan) => ({ ...plan, files: files.get(plan)! }));
  for (const name of readdirSync(publicDir)) if (!written.has(name)) rmSync(join(publicDir, name));
  const manifest = { inputs, ground, variants };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${written.size} pictures and ${manifestPath}.`);
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const drawn = JSON.parse(readFileSync(manifestPath, "utf8")).inputs;
    const now = stillInputs();
    console.log(drawn === now ? "The still is drawn from the map as it is." : `Stale: drawn from ${drawn}, the map is ${now}.`);
    process.exit(drawn === now ? 0 : 1);
  }
  await draw();
}
