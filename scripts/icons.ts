/**
 * Writes app/components/icons.tsx and icons-shared.tsx: the Carbon icons the
 * app uses, copied out of the pinned @carbon/icons package as components.
 *
 *   bun scripts/icons.ts
 *
 * The package is fetched with `npm pack` into a temporary folder, so its
 * install scripts (IBM's telemetry) never run, and it isn't a dependency.
 * To add an icon, add its Carbon name to `names`; see docs/icons.md.
 *
 * The icons the pages outside the explorer use (`shared`) go in
 * icons-shared.tsx, which those pages import from; icons.tsx re-exports
 * them beside the rest. A module ships whole in one chunk, so this keeps
 * the explorer's hundred icons off the light pages.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const version = "11.93.0";

/** Carbon's names, as in its library, in the order they're written out. */
const names = [
  // Actions
  "add",
  "checkmark",
  "close",
  "copy",
  "download",
  "edit",
  "launch",
  "link",
  "login",
  "logout",
  "maximize",
  "minimize",
  "overflow-menu--horizontal",
  "paste",
  "pause",
  "play",
  "renew",
  "reply",
  "reset",
  "search",
  "settings",
  "settings--adjust",
  "share",
  "subtract",
  "trash-can",
  "undo",
  "view",
  "view--off",
  // Arrows and chevrons
  "arrow--down",
  "arrow--left",
  "arrow--right",
  "arrow--up",
  "arrow--up-right",
  "arrows--horizontal",
  "arrows--vertical",
  "chevron--down",
  "chevron--left",
  "chevron--right",
  "chevron--up",
  "draggable",
  // Things and states
  "archive",
  "asleep",
  "book",
  "bookmark",
  "bookmark--filled",
  "bullhorn",
  "camera",
  "carousel--vertical",
  "chat",
  "circle-dash",
  "cloud--offline",
  "code",
  "color-palette",
  "CSV",
  "devices",
  "direction--curve",
  "document",
  "error",
  "event--schedule",
  "flow",
  "forum",
  "idea",
  "image",
  "information",
  "JSON",
  "layers",
  "list",
  "list--boxes",
  "location",
  "map",
  "map-boundary",
  "money",
  "notification",
  "pentagon--outline",
  "pin",
  "pin--filled",
  "recently-viewed",
  "screen",
  "security",
  "shapes",
  "star",
  "sun",
  "task--complete",
  "user",
  "warning",
  "warning--alt",
  // Categories
  "anchor",
  "bicycle",
  "building",
  "bus",
  "car",
  "education",
  "finance",
  "fire",
  "helmet",
  "home",
  "hospital",
  "industry",
  "lightning",
  "pipelines",
  "plane",
  "grid",
  "rain",
  "rain-drop",
  "train--speed",
  "store",
  "theater",
  "train",
  "train--profile",
  "tram",
  "tree",
  "wind-power",
];

/**
 * The icons used outside the explorer: the collection pages, Konto, the
 * embed and its map, sign-in and the plain pages. A light page's component
 * imports them from `./icons-shared`; add a name here when one needs
 * another.
 */
const shared = new Set([
  "add",
  "arrow--up-right",
  "arrows--vertical",
  "asleep",
  "building",
  "carousel--vertical",
  "checkmark",
  "chevron--down",
  "chevron--left",
  "chevron--right",
  "close",
  "color-palette",
  "devices",
  "edit",
  "information",
  "layers",
  "list",
  "list--boxes",
  "login",
  "logout",
  "pin",
  "pin--filled",
  "screen",
  "subtract",
  "sun",
  "trash-can",
  "user",
]);
for (const name of shared) if (!names.includes(name)) throw new Error(`"${name}" is shared but not in names`);

const root = join(tmpdir(), `carbon-icons-${version}`);
const svgRoot = join(root, "package", "svg", "32");
if (!existsSync(svgRoot)) {
  mkdirSync(root, { recursive: true });
  run(["npm", "pack", `@carbon/icons@${version}`, "--pack-destination", root, "--silent"]);
  run(["tar", "xzf", join(root, `carbon-icons-${version}.tgz`), "-C", root]);
}

function run(cmd: string[]) {
  const result = Bun.spawnSync(cmd, { stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${cmd.join(" ")} failed`);
}

// Carbon keeps some icons in subfolders (watson-health/, …).
const files = new Map<string, string>();
(function walk(dir: string) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else if (entry.endsWith(".svg") && !files.has(entry.slice(0, -4))) files.set(entry.slice(0, -4), path);
  }
})(svgRoot);

/** `overflow-menu--horizontal` → `OverflowMenuHorizontalIcon`. */
function componentName(name: string) {
  return (
    name
      .split(/-+/)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join("") + "Icon"
  );
}

const attributeNames: Record<string, string> = {
  "fill-rule": "fillRule",
  "clip-rule": "clipRule",
  "fill-opacity": "fillOpacity",
};

/** The SVG's shapes as JSX: no styles, ids, titles or the invisible frame. */
function body(name: string) {
  const path = files.get(name);
  if (!path) throw new Error(`No Carbon icon named "${name}"`);
  const svg = readFileSync(path, "utf8")
    .replace(/<\?xml[^>]*>|<!--[\s\S]*?-->/g, "")
    .replace(/<defs>[\s\S]*?<\/defs>|<style>[\s\S]*?<\/style>|<title>[\s\S]*?<\/title>/g, "");
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  const shapes: string[] = [];
  for (const [, tag, attrs, rest] of inner.matchAll(/<(\w+)([^>]*?)\s*(\/>|>)/g)) {
    if (rest === ">" && tag !== "g") throw new Error(`${name}: unexpected <${tag}> with content`);
    if (tag === "g") throw new Error(`${name}: groups aren't handled`);
    // Carbon marks its transparent 32×32 frame with `cls-1` (fill: none).
    if (/data-name="&lt;Transparent Rectangle&gt;"|class="cls-1"/.test(attrs)) continue;
    const kept = [...attrs.matchAll(/([\w:-]+)="([^"]*)"/g)]
      .filter(([, key, value]) => !["id", "class", "data-name", "style"].includes(key) && !(key === "stroke-width" && value === "0"))
      .map(([, key, value]) => `${attributeNames[key] ?? key}="${value}"`);
    if (kept.some((attr) => /^[\w]+-/.test(attr))) throw new Error(`${name}: attribute to convert: ${kept.join(" ")}`);
    shapes.push(`<${tag} ${kept.join(" ")} />`);
  }
  return shapes.length === 1 ? shapes[0] : `<>${shapes.join("")}</>`;
}

const header = [
  `// Written by scripts/icons.ts from @carbon/icons ${version} (Apache-2.0,`,
  "// © IBM Corp.). Don't edit it by hand; see docs/icons.md.",
  "",
  'import { carbonIcon } from "./icon";',
  "",
];
/** Pure, so an icon nothing imports is dropped from the build. */
const line = (name: string) => `export const ${componentName(name)} = /*#__PURE__*/ carbonIcon("${name}", ${body(name)});`;
const dir = join(import.meta.dir, "..", "app", "components");
writeFileSync(join(dir, "icons-shared.tsx"), [...header, ...names.filter((name) => shared.has(name)).map(line), ""].join("\n"));
writeFileSync(
  join(dir, "icons.tsx"),
  [...header, 'export * from "./icons-shared";', "", ...names.filter((name) => !shared.has(name)).map(line), ""].join("\n"),
);
console.log(`Wrote ${shared.size} icons to icons-shared.tsx and ${names.length - shared.size} more to icons.tsx in app/components`);
