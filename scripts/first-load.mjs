/**
 * The app's files a page fetches before it's live: what its entry, each kind
 * of page and the parts loaded with one (lazy-part.tsx) import, not what they
 * load later. React Compiler leaves these as written (vite.config.mts): its
 * code is up to twice as large, and a phone's first visit waited 0.15 s for
 * what it saved nothing by.
 */
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const starts = [
  "web/entry-client.tsx",
  "web/pages/*.tsx",
  // Loaded with the page, on some address or some device.
  "app/components/{project-post,phone-drawers,map-shell,planfri-map}.tsx",
  "app/components/{entry-parts,explorer-bars}.ts",
  // What vite.config.mts puts in place of `next/*` and lucide's icons.
  "shims/next/*.tsx",
  "app/components/icon.tsx",
];
const endings = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
/** `import … from "./x"`, `export … from "./x"` and `import "./x"`, but not `import type` or `import()`. */
const imports = /^\s*(?:import|export)\s+(?!type\b)(?:([^"';]*?)\s*from\s*)?["'](\.[^"']+)["']/gm;
/** `{ type A, type B }`: gone once compiled. */
const onlyTypes = (names) => /^\{[^}]*\}$/.test(names) && names.slice(1, -1).split(",").every((name) => !name.trim() || /^type\s/.test(name.trim()));

/** Their absolute paths. */
export function firstLoad(root) {
  const found = new Set();
  const left = starts.flatMap((start) => globSync(start, { cwd: root })).map((file) => join(root, file));
  while (left.length) {
    const file = left.pop();
    if (found.has(file)) continue;
    found.add(file);
    for (const [, names, from] of readFileSync(file, "utf8").matchAll(imports)) {
      if (names && onlyTypes(names.trim())) continue;
      const path = resolve(dirname(file), from);
      const target = endings.map((ending) => path + ending).find((name) => /\.tsx?$/.test(name) && existsSync(name));
      if (target) left.push(target);
    }
  }
  return found;
}
