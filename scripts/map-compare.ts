/**
 * The map's own renderer against MapLibre, picture by picture: each view
 * opened in both (the explorer on this worktree's dev server, MapLibre alone
 * by its localStorage flag, lib/renderer-choice.ts), screenshotted once the
 * map is idle, and compared pixel by pixel. Writes each pair and its
 * difference to .dev/compare/ and prints how much differs.
 *
 *   bun scripts/map-compare.ts [--views overview,oslo,…] [--tones light,dark]
 *
 * Needs the baked overview (bun scripts/bake.ts).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { devices } from "@playwright/test";
import { browse } from "./browse";

const { values } = parseArgs({ options: { views: { type: "string" }, tones: { type: "string" } } });

/** The views compared: the map's first view of Norway on a phone and a desktop, and closer ones. */
const views = [
  { name: "overview-desktop", phone: false, path: "/" },
  { name: "overview-phone", phone: true, path: "/" },
  { name: "south-desktop", phone: false, path: "/?kart=59.5,9.5,7" },
  { name: "oslo-desktop", phone: false, path: "/?kart=59.91,10.75,8" },
  { name: "bergen-phone", phone: true, path: "/?kart=60.39,5.32,7" },
  { name: "trondelag-desktop", phone: false, path: "/?kart=63.6,11,6.5" },
  { name: "north-desktop", phone: false, path: "/?kart=68.5,17,5.5" },
  // The street map, past the baked overview, and the plates on its roads.
  { name: "oslo-streets-desktop", phone: false, path: "/?kart=59.91,10.75,12" },
  { name: "oslo-centre-desktop", phone: false, path: "/?kart=59.913,10.74,15" },
  { name: "oslo-centre-phone", phone: true, path: "/?kart=59.913,10.74,14" },
  // OpenStreetMap's own map.
  { name: "osm-oslo-desktop", phone: false, path: "/?kart=59.91,10.75,12", layer: { name: "OpenStreetMap", style: "osm" } },
  { name: "osm-centre-desktop", phone: false, path: "/?kart=59.913,10.74,15", layer: { name: "OpenStreetMap", style: "osm" } },
].filter((view) => !values.views || values.views.split(",").includes(view.name));
const tones = (values.tones ?? "light,dark").split(",") as ("light" | "dark")[];

const out = join(import.meta.dir, "..", ".dev", "compare");
mkdirSync(out, { recursive: true });
const b = await browse({});
const rows: string[] = [];
try {
  for (const view of views)
    for (const tone of tones) {
      const shots: Buffer[] = [];
      for (const renderer of ["maplibre", "gl"] as const) {
        const context = await b.browser.newContext({
          viewport: view.phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
          deviceScaleFactor: 2,
          colorScheme: tone,
          reducedMotion: "reduce",
          baseURL: b.base,
          ...(view.phone && { userAgent: devices["iPhone 13"].userAgent, isMobile: true, hasTouch: true }),
        });
        await context.addInitScript((maplibre) => {
          localStorage.setItem("planfri-welcome-dismissed", "1");
          localStorage.setItem("planfri-place-hint-dismissed", "1");
          if (maplibre) localStorage.setItem("planfri:renderer", "maplibre");
        }, renderer === "maplibre");
        const page = await context.newPage();
        await page.goto(view.path, { timeout: 120_000 });
        await page.waitForFunction(() => document.documentElement.hasAttribute("data-hydrated"), null, { timeout: 120_000 });
        await page.waitForFunction(
          () => document.querySelector('[data-basemap="idle"]') && !document.documentElement.hasAttribute("data-still"),
          null,
          { timeout: 60_000 },
        );
        // Another layer, from the layer menu, closed again once it has drawn.
        if (view.layer) {
          await page.getByRole("button", { name: "Kartlag", exact: true }).click();
          await page.getByRole("button", { name: view.layer.name, exact: true }).click();
          await page.keyboard.press("Escape");
          await page.waitForTimeout(300);
          await page.waitForFunction(
            (style) => document.querySelector(`[data-project-map][data-map-style="${style}"][data-basemap="idle"]`),
            view.layer.style,
            { timeout: 60_000 },
          );
        }
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.waitForTimeout(1200);
        shots.push(await page.screenshot());
        await context.close();
      }
      const [a, c] = await Promise.all(shots.map((shot) => sharp(shot).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
      const { width, height } = a.info;
      const diff = Buffer.alloc(width * height * 4);
      let off = 0;
      for (let i = 0; i < width * height; i++) {
        const d = Math.max(
          Math.abs(a.data[i * 4] - c.data[i * 4]),
          Math.abs(a.data[i * 4 + 1] - c.data[i * 4 + 1]),
          Math.abs(a.data[i * 4 + 2] - c.data[i * 4 + 2]),
        );
        if (d > 32) off++;
        diff[i * 4] = Math.min(255, d * 4);
        diff[i * 4 + 3] = 255;
      }
      const name = `${view.name}-${tone}`;
      writeFileSync(join(out, `${name}-maplibre.png`), shots[0]);
      writeFileSync(join(out, `${name}-gl.png`), shots[1]);
      await sharp(diff, { raw: { width, height, channels: 4 } }).png().toFile(join(out, `${name}-diff.png`));
      const row = `${name.padEnd(28)} ${((100 * off) / (width * height)).toFixed(2)}% of pixels off by more than 32`;
      rows.push(row);
      console.log(row);
    }
} finally {
  await b.close();
}
writeFileSync(join(out, "summary.txt"), `${rows.join("\n")}\n`);
console.log(`Pictures in ${out}`);
