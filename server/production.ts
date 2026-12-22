/**
 * The built server's app: pages point at the client build's files, as its
 * manifest names them. server/start.ts serves it, with those files.
 */
import chunks from "virtual:client-manifest";
import { atlasFile } from "../app/lib/baked-tiles";
import { bakedBase, basemapBuilt, tileIndexUrl } from "../app/lib/basemap";
import { maplibreBuild } from "../app/lib/renderer-choice";
import { previewBuild } from "../app/lib/server/preview-build";
import type { PageName } from "../web/pages";
import { createApp, type AppOptions } from "./app";
import type { Assets, PageContext } from "./render";

const entry = "web/entry-client.tsx";

/** A chunk and everything it imports statically; nothing for a key the build doesn't have. */
function closure(key: string, seen = new Set<string>()) {
  if (seen.has(key) || !chunks[key]) return seen;
  seen.add(key);
  for (const next of chunks[key].imports ?? []) closure(next, seen);
  return seen;
}

/**
 * Code a page loads once it runs, worth fetching alongside its own: the
 * map, MapLibre and all.
 */
const later: Partial<Record<PageName, string[]>> = {
  // The map's own renderer, unless the build chose MapLibre alone
  // (lib/renderer-choice.ts); MapLibre's code comes once a view needs it.
  explore: [maplibreBuild ? "app/components/project-map.tsx" : "app/components/map-shell.tsx"],
  embed: [maplibreBuild ? "app/components/project-map.tsx" : "app/components/map-shell.tsx"],
};
/**
 * What the map asks for first, from another site, fetched as the page
 * loads: the base map's tile index, which names its tiles' addresses.
 * Asking early also opens the connection the map's tiles and fonts come
 * through.
 */
const laterFetches: Partial<Record<PageName, string[]>> = !basemapBuilt
  ? {}
  : maplibreBuild
    ? { explore: [tileIndexUrl], embed: [tileIndexUrl] }
    : {
        explore: [`${bakedBase}manifest.json`, `${bakedBase}${atlasFile}`],
        embed: [`${bakedBase}manifest.json`, `${bakedBase}${atlasFile}`],
      };
/**
 * On a project's address the explorer opens on its post, a chunk of its own
 * elsewhere: the server draws it open, so its stylesheet is the page's, and
 * the explorer waits for its code before hydrating (explorer.tsx), so it's
 * fetched as the page's own modules are.
 */
const projectPost = "app/components/project-post.tsx";
/** Entries and Lesemodus, which the explorer waits for in the same way. */
const entryParts = "app/components/entry-parts.ts";
/** Phones' drawers, likewise, on a phone. */
const phoneDrawers = "app/components/phone-drawers.tsx";

const urls = (files: Iterable<string>) => [...new Set(files)].map((file) => `/${file}`);
function keysOf(page: PageName, { project, entries, phone }: PageContext) {
  const keys = new Set([...closure(entry), ...closure(`web/pages/${page}.tsx`)]);
  if (page === "explore" && project) closure(projectPost, keys);
  if (page === "explore" && entries) closure(entryParts, keys);
  if (page === "explore" && phone) closure(phoneDrawers, keys);
  return keys;
}
function laterKeys(page: PageName) {
  const seen = new Set<string>();
  for (const key of later[page] ?? []) closure(key, seen);
  return seen;
}
const cssOf = (keys: Iterable<string>) => [...keys].flatMap((key) => chunks[key].css ?? []);

export const assets: Assets = {
  bootstrap: [`/${chunks[entry].file}`],
  styles: (page, context) => urls(cssOf(keysOf(page, context))),
  // The entry first, at the usual priority: its script tag is at the end of
  // the body, and the page hydrates once it has run (docs/vite-migration.md,
  // "Preloads"). The script finds the preloaded module, not fetching it again.
  modules: (page, context) =>
    urls([entry, ...keysOf(page, context)].map((key) => chunks[key].file)),
  // Not the explorer's map's code, which its module asks for as it runs,
  // stylesheets and all (`loadMap` in explorer.tsx). From the head it went
  // before the map's still's picture (lib/map-still.ts), which the head's
  // script asks for after every preload there: a stylesheet's preload stays
  // at high priority whatever it asks, and the scripts' low priority still
  // shared the line. The picture came in after the last paint before the
  // page hydrated, and showed only after that, a third of a second later on
  // a desktop. There the code is in long before the page has hydrated, when
  // the map can be made. A phone's scripts are preloaded still: its map's
  // drawing starts as their code runs (planfri-map.tsx), before the page
  // hydrates, which waits there for the projects' data.
  later: (page, context) => {
    const now = keysOf(page, context);
    const keys = [...laterKeys(page)].filter((key) => !now.has(key));
    const styles = new Set(cssOf(now));
    const explorer = page === "explore";
    return {
      scripts: explorer && !context.phone ? [] : urls(keys.map((key) => chunks[key].file)),
      styles: explorer ? [] : urls(cssOf(keys).filter((file) => !styles.has(file))),
      fetches: laterFetches[page] ?? [],
    };
  },
};

export function createProductionApp(options: Omit<AppOptions, "assets" | "production"> = {}) {
  return createApp({ assets, production: true, keepShared: !previewBuild, ...options });
}
