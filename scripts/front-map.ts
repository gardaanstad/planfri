/**
 * Takes the front page's map picture, light and dark, of the map itself
 * with no projects on it (they're laid over it in the page) and no credits
 * (the page sets them, as `frontMapCredits`), at the view and
 * size `app/lib/front-map.ts` names, into `public/kartbilde/`. Run it again
 * when the base map's look or that view changes:
 *
 *   bun scripts/front-map.ts
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { frontMapFiles, frontMapView, frontMapWindow } from "../app/lib/front-map";
import { browse } from "./browse";

const root = join(import.meta.dir, "..", "public");
mkdirSync(join(root, "kartbilde"), { recursive: true });
const view = `${frontMapView.center.join(",")},${frontMapView.zoom}`;
for (const theme of ["light", "dark"] as const) {
  const b = await browse({
    viewport: { width: frontMapWindow.width, height: frontMapWindow.height },
    dark: theme === "dark",
  });
  // No projects (an id none has), only the map, at exactly that view.
  const page = await b.open(`/embed?ramme=0&id=-&kart=${view}&tema=${theme === "dark" ? "mork" : "lys"}`);
  // The credits are the front page's to set, where the picture leaves room.
  await page.addStyleTag({
    content: ".maplibregl-ctrl-attrib, .leaflet-control-attribution { display: none !important; }",
  });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await page.screenshot({ type: "png" });
  const file = join(root, frontMapFiles[theme]);
  await sharp(png).webp({ quality: 80 }).toFile(file);
  console.log(file);
  await b.close();
}
