/**
 * The Vite build of the site (docs/vite-migration.md): the browser's code
 * (web/entry-client.tsx → dist/client) and the server's (server/ →
 * dist/server), built together by `vite build`. server/dev.ts runs the same
 * config as a dev server.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin, type Rolldown } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { bakedAt, bakedBuild, bakeOut } from "./scripts/bake/build";
import { firstLoad } from "./scripts/first-load.mjs";

const root = import.meta.dirname;
/** Where builds go: `dist`, or the specs' own (`BUILD_DIR`), so a test build leaves yours alone. */
const out = process.env.BUILD_DIR || "dist";
const clientOut = resolve(root, out, "client");

/**
 * The map's own renderer draws where the baked overview is served: a
 * build carries its own copy, from the machine's .dev/bake/out/ or
 * BAKED_DIR (scripts/bake/build.ts; production's image bakes as it builds),
 * and the dev server serves it from there (server/baked.ts). Without one
 * (a worktree that hasn't baked; an image whose bake failed), the build
 * draws with MapLibre alone, as before, rather than asking for the
 * overview on every visit and loading MapLibre once it's found missing.
 * Builds for the specs, without a base map, keep the own renderer;
 * NEXT_PUBLIC_RENDERER chooses otherwise (lib/renderer-choice.ts).
 */
const bakedHere = bakedAt(bakeOut(root));
if (!process.env.NEXT_PUBLIC_RENDERER && process.env.NEXT_PUBLIC_BASEMAP !== "off" && !bakedHere)
  process.env.NEXT_PUBLIC_RENDERER = "maplibre";

/** `NEXT_PUBLIC_*` variables, inlined where the browser's code reads them. */
const publicEnv = Object.fromEntries(
  [
    "NEXT_PUBLIC_BASEMAP",
    ...Object.keys(process.env).filter((key) => key.startsWith("NEXT_PUBLIC_")),
  ].map((key) => [`process.env.${key}`, JSON.stringify(process.env[key] ?? "")]),
);

function planfri(): Plugin {
  const icons = { "favicon.ico": "app/favicon.ico", "icon.svg": "app/icon.svg" };
  return {
    name: "planfri",
    enforce: "pre",
    resolveId(id, importer) {
      if (id === "virtual:client-manifest") return "\0client-manifest";
      // The built server's React renderer alone: `react-dom/server` bundles
      // the legacy one (renderToString) beside it, which nothing here calls.
      if (id === "react-dom/server" && this.environment.name === "ssr" && this.environment.mode === "build")
        return resolve(root, "node_modules/react-dom/cjs/react-dom-server.node.production.js");
      // The map draws in the browser alone (its components load with
      // `ssr: false`): MapLibre stays out of the server's bundle, a stand-in
      // that fails if anything there ever reaches for it.
      if (id === "maplibre-gl" && this.environment.name === "ssr" && this.environment.mode === "build")
        return "\0maplibre-stand-in";
      if (id !== "server-only") return;
      // Server-only modules load on the server; in the browser, they fail the build.
      if (this.environment.name === "client")
        this.error(`${importer} imports server-only code into the browser's bundle.`);
      return "\0server-only";
    },
    load(id) {
      if (id === "\0server-only") return "export {};";
      if (id === "\0maplibre-stand-in")
        return `export default new Proxy({}, { get(_, key) { if (typeof key === "symbol" || key === "__esModule" || key === "then" || key === "default") return undefined; throw new Error(\`MapLibre isn't on the server (maplibregl.\${key}).\`); } });`;
      // The client build's manifest, for the server's <script> and <link> tags (server/production.ts).
      if (id === "\0client-manifest") {
        const file = resolve(clientOut, ".vite/manifest.json");
        return `export default ${existsSync(file) ? readFileSync(file, "utf8") : "{}"};`;
      }
    },
    // The site's icons, served at the root from app/.
    generateBundle() {
      if (this.environment.name !== "client") return;
      for (const [fileName, source] of Object.entries(icons))
        this.emitFile({ type: "asset", fileName, source: readFileSync(resolve(root, source)) });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const source = icons[req.url?.split("?")[0].slice(1) as keyof typeof icons];
        if (!source) return next();
        res.setHeader("Content-Type", source.endsWith(".svg") ? "image/svg+xml" : "image/x-icon");
        res.end(readFileSync(resolve(root, source)));
      });
    },
  };
}

/**
 * `import { X } from "lucide-react"` as an import of X's own module. The
 * package's index re-exports every icon, so to the chunk groups below
 * (which follow imports) each module importing one icon would reach all
 * of them, and the icons only lazy code draws would load with the page.
 * Types, and anything not an icon, still come from the index. Each icon's
 * module is then made anew, smaller (see `load`).
 */
function lucideIcons(): Plugin {
  const index = resolve(root, "node_modules/lucide-react/dist/esm/lucide-react.mjs");
  let icons: Map<string, string> | null = null;
  const iconsOf = () => {
    icons = new Map();
    const exports = /export \{ ([^}]+) \} from '\.\/icons\/([\w-]+\.mjs)';/g;
    for (const [, names, file] of readFileSync(index, "utf8").matchAll(exports))
      for (const name of names.split(", ")) icons.set(name.replace("default as ", ""), file);
    return icons;
  };
  const imports = /import\s*\{([^}]*)\}\s*from\s*"lucide-react";?/g;
  return {
    name: "lucide-icons",
    enforce: "pre",
    apply: "build",
    transform: {
      filter: { id: /\/(app|web)\/.*\.tsx?$/, code: '"lucide-react"' },
      handler(code) {
        const known = icons ?? iconsOf();
        // Line for line, so the source map the next transform makes still holds.
        const rewritten = code.replace(imports, (statement: string, specifiers: string) => {
          const rest: string[] = [];
          const own: string[] = [];
          for (const specifier of specifiers.split(",").map((part) => part.trim()).filter(Boolean)) {
            const [name, local = name] = specifier.split(/\s+as\s+/);
            const file = known.get(name);
            if (file && !specifier.startsWith("type "))
              own.push(`import ${local} from "lucide-react/dist/esm/icons/${file}";`);
            else rest.push(specifier);
          }
          const lines = "\n".repeat(statement.split("\n").length - 1);
          return [rest.length ? `import { ${rest.join(", ")} } from "lucide-react";` : "", ...own].join(" ") + lines;
        });
        return { code: rewritten, map: null };
      },
    },
    // Each icon's module, as a call of app/components/icon.tsx with its
    // shapes alone: lucide's runtime, and a React key on every shape,
    // were a third of the icons' bytes on the first load.
    load: {
      filter: { id: /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/][\w-]+\.mjs$/ },
      handler(id) {
        const source = readFileSync(id, "utf8");
        const literal = source.match(/const __iconData = (\{[\s\S]*?\n\});/)?.[1];
        if (!literal) return null;
        const data = new Function(`return ${literal}`)() as {
          name: string;
          size: number;
          node: [string, Record<string, string>][];
          aliases?: string[];
        };
        if (data.size !== 24) return null;
        const shapes = data.node.map(([tag, attributes]) => {
          const own = Object.fromEntries(Object.entries(attributes).filter(([name]) => name !== "key"));
          return tag === "path" && Object.keys(own).length === 1 && own.d ? own.d : [tag, own];
        });
        const names = [data.name, ...(data.aliases ?? [])].join(" ");
        return `import { icon } from ${JSON.stringify(resolve(root, "app/components/icon.tsx"))};\nexport default icon(${JSON.stringify(names)}, ${JSON.stringify(shapes)});\n`;
      },
    },
  };
}

/**
 * The browser's first load as a few chunks rather than eighty: the
 * bundler's own split leaves a chunk for each set of lazy modules that
 * share a module, down to single icons, all of them fetched on every
 * page. Named by what statically reaches a module, in this order (a group
 * takes the modules it captures along with their imports, so each comes
 * before those that would take its modules):
 *
 * - `react`: React and React DOM, as they change least often;
 * - `core`: the rest of what the entry imports (the document, its head);
 * - `shared`: what the explorer and another page both use (the pages'
 *   own, in web/pages/index.ts, load as the page hydrates);
 * - `explore`: the explorer's own, and what phones' drawers (phone-drawers.tsx),
 *   there from the start too, use that a project's page or an entry's does: in
 *   `post`, two small modules had every phone fetch all of a project's page,
 *   and wait for its stylesheet, before it painted the map;
 * - `bars`: what stands about a desktop's map and list, and a member's menu
 *   (explorer-bars.ts): a phone's signed-out map has none;
 * - `menus`: what those or the map use that the lazy parts below, or each
 *   other, do too, such as the sheet a phone's menu opens in: left in `post`,
 *   it had every page fetch all of that;
 * - `post` and `entries`: a project's page (project-post.tsx), and
 *   entries' and Lesemodus' (entry-parts.ts), which the explorer fetches
 *   ahead, or loads with the page on their addresses; what both use is a
 *   chunk of its own, `post-entries`;
 * - `map`: what the map's shell and its own renderer's page side use, which
 *   the transit layer, the drawing editor or MapLibre's map use some of too:
 *   eleven files, one of two hundred bytes, each a request and packed alone.
 *
 * What only other lazy code reaches is left to the bundler. The entry,
 * the explorer's page and the lazy parts' own modules stay chunks of their
 * own, the code their imports name, rather than stubs re-exporting a
 * group's. So do explorer.tsx and what imports it: it waits for a lazy
 * part before it finishes (a top-level await), and the part imports
 * `explore`, which would then wait on it in turn, and the page never run.
 */
function chunkGroups(): Rolldown.CodeSplittingGroup[] {
  const file = (path: string) => resolve(root, path);
  const entry = file("web/entry-client.tsx");
  const explore = file("web/pages/explore.tsx");
  const parts = { post: file("app/components/project-post.tsx"), entries: file("app/components/entry-parts.ts"), bars: file("app/components/explorer-bars.ts") };
  // Its own renderer starts as planfri-map.tsx runs: a chunk of its own, so MapLibre's map can load without.
  const map = { shell: file("app/components/map-shell.tsx"), own: file("app/components/planfri-map.tsx") };
  const drawers = file("app/components/phone-drawers.tsx");
  const waits = file("app/components/explorer.tsx");
  const pages = ["not-found", "personvern", "apne-data", "logg-inn", "konto", "embed"];
  type Name = "core" | "shared" | "explore" | "menus" | "bars" | "post" | "entries" | "post-entries" | "map";
  type Reach = Record<Name, Set<string>>;
  // Worked out once, on the first module named: a build splits once.
  let reach: Reach | null = null;
  const reachOf = (ctx: Rolldown.ChunkingContext): Reach => {
    const closure = (start: string, into = new Set<string>()) => {
      const stack = [start];
      while (stack.length) {
        const next = stack.pop()!;
        if (into.has(next)) continue;
        const info = ctx.getModuleInfo(next);
        if (!info) continue;
        into.add(next);
        stack.push(...info.importedIds);
      }
      return into;
    };
    const others = new Set<string>();
    for (const page of pages) closure(file(`web/pages/${page}.tsx`), others);
    const explored = closure(explore);
    // explorer.tsx and its importers, up to the page.
    const waiting = [waits];
    for (const id of waiting)
      for (const importer of ctx.getModuleInfo(id)?.importers ?? [])
        if (explored.has(importer) && !waiting.includes(importer)) waiting.push(importer);
    for (const id of waiting) explored.delete(id);
    const post = closure(parts.post);
    const entries = closure(parts.entries);
    const bars = closure(parts.bars);
    for (const id of closure(drawers)) if ((post.has(id) || entries.has(id)) && !waiting.includes(id)) explored.add(id);
    const shell = closure(map.shell);
    const users = [shell, bars, post, entries];
    return {
      core: closure(entry),
      shared: new Set([...explored].filter((id) => others.has(id))),
      explore: explored,
      menus: new Set([...shell, ...bars].filter((id) => users.filter((used) => used.has(id)).length > 1)),
      bars,
      "post-entries": new Set([...post].filter((id) => entries.has(id))),
      post,
      entries,
      map: shell,
    };
  };
  const roots = new Set([entry, explore, parts.post, parts.entries, parts.bars, map.shell, map.own]);
  const group = (name: Name, priority: number): Rolldown.CodeSplittingGroup => ({
    // Named for the bundler's timing report, which otherwise warns on every build.
    debugName: name,
    name: (id, ctx) => {
      reach ??= reachOf(ctx);
      return !roots.has(id) && reach[name].has(id) ? name : null;
    },
    priority,
  });
  return [
    { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 10 },
    group("core", 9),
    group("shared", 8),
    group("explore", 7),
    group("menus", 6),
    group("bars", 5),
    group("post-entries", 4),
    group("post", 3),
    group("entries", 2),
    group("map", 1),
  ];
}

/**
 * The chunks a page hydrates with, by name: those `chunkGroups` names, and
 * the modules that stay chunks of their own.
 */
const firstChunks = new Set(["entry-client", "react", "core", "shared", "explore", "phone-drawers", "explorer-bars", "bars", "menus", "post", "post-entries", "project-post", "map-shell", "planfri-map", "map"]);
/**
 * And those pressed first (`ahead` in server/production.ts), fetched before
 * they're asked for: compiled as they come in, not under the press.
 */
const pressedFirst = ["choice-menu", "place-picture", "action-sheet", "filter-sheet", "menu-popup", "login-prompt", "account-rules", "google-sign-in", "search-results", "lightbox", "transit-bar", "toast-view", "entry-parts", "map-context-menu", "project-history", "embed-code"];
for (const name of pressedFirst) firstChunks.add(name);
/**
 * Tells V8 that what's in them runs as the page loads (Chrome's explicit
 * compile hints): each function is then compiled as its file comes in, off
 * the main thread, rather than on it as it's first called. Hydrating calls
 * thousands, and half of its time on a phone went to compiling them.
 * Other engines read it as the comment it is.
 */
function compileHints(): Plugin {
  return {
    name: "compile-hints",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    // After Vite's own, which puts the list of what each chunk loads first in
    // it: V8 reads the hint at a file's very start.
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        for (const file of Object.values(bundle)) {
          if (file.type !== "chunk" || !firstChunks.has(file.name)) continue;
          file.code = `//# allFunctionsCalledOnLoad\n${file.code}`;
          // A line further down, for the source map.
          const map = bundle[`${file.fileName}.map`];
          if (map?.type === "asset") map.source = String(map.source).replace('"mappings":"', '"mappings":";');
        }
      },
    },
  };
}

/**
 * What a worker loads later (`import()`) brings its own copy of the code the
 * two share, rather than importing it from the worker's file. Safari doesn't
 * know that file for one it has: imported, it's run again, and the second
 * run's `onmessage` hears the page in place of the first's. The map stood
 * still in Safari from the moment its transit layer was turned on, and in
 * Chromium, which the specs run in, nothing was wrong. So the build fails if
 * a worker's file is ever imported again.
 */
function workerParts(): Plugin {
  const own = "?own";
  return {
    name: "worker-parts",
    enforce: "pre",
    apply: "build",
    async resolveId(source, importer, options) {
      const kind = (options as { kind?: string }).kind;
      if (kind !== "dynamic-import" && !importer?.endsWith(own)) return;
      const found = await this.resolve(source, importer, { ...options, skipSelf: true });
      return found?.id.endsWith(".ts") ? { ...found, id: found.id + own } : found;
    },
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((file) => file.type === "chunk");
      const entries = new Set(chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
      for (const { fileName, imports } of chunks)
        for (const file of imports) if (entries.has(file)) this.error(`${fileName} imports its worker's own file, ${file}, which Safari then runs again.`);
    },
  };
}

/**
 * React Compiler (Oxc's, oxc-transform-react), for what a page loads once
 * it's live; what it waits for is told to be left as written
 * (scripts/first-load.mjs). The server's components run once, so all of
 * them are.
 */
function reactCompiler(): Plugin[] {
  const asWritten = firstLoad(root);
  return [
    {
      name: "first-load-as-written",
      enforce: "pre",
      applyToEnvironment: (environment) => environment.name === "client",
      // On the first line, so the source map holds.
      transform: (code, id) => (asWritten.has(id.split("?")[0]) ? { code: `"use no memo";${code}`, map: null } : null),
    },
    ...react({ compiler: true }),
  ];
}

export default defineConfig(({ command }) => ({
  plugins: [planfri(), bakedBuild(root), lucideIcons(), reactCompiler(), tailwindcss(), compileHints()],
  resolve: {
    alias: [
      // The `next/*` modules app/ still imports, until the sweep after
      // industrial-redesign rewrites them (docs/vite-migration.md); tsconfig's
      // `paths` maps them for TypeScript.
      { find: /^next\/(link|image|dynamic|navigation|headers|server|og)$/, replacement: `${root}/shims/next/$1` },
      { find: /^@\//, replacement: `${root}/` },
    ],
    dedupe: ["react", "react-dom"],
  },
  define: publicEnv,
  // Workers are modules, so what one draws only once asked (the map's streets
  // and its transit layer) is a file of its own there too.
  worker: { format: "es", plugins: () => [workerParts()] },
  // Dev: find the browser's dependencies from its entry up front, rather
  // than on the first visit, which would then reload.
  optimizeDeps: { entries: ["web/entry-client.tsx", "web/pages/*.tsx"] },
  // Dev: compile the browser's side of the explorer as the server starts.
  // Preview's first fetch only renders on the server, so without this the
  // first visit still waited on the client's transforms (0.4–0.8 s).
  server: {
    warmup: {
      clientFiles: ["web/entry-client.tsx", "web/pages/explore.tsx", "app/components/project-map.tsx"],
    },
  },
  build: {
    // Fonts and icons stay files.
    assetsInlineLimit: 0,
    target: "es2022",
    // The map's chunk (MapLibre) is about a megabyte and loads apart from
    // the page; warn only past it, so a build's output stays quiet.
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      // Tailwind's generated stylesheet has no source map to break.
      onLog(level, log, handler) {
        if (log.code === "SOURCEMAP_BROKEN" && log.plugin?.startsWith("@tailwindcss/vite")) return;
        // Read by the compiler, before anything is bundled.
        if (log.code === "MODULE_LEVEL_DIRECTIVE" && log.message.includes('"use no memo"')) return;
        handler(level, log);
      },
    },
  },
  environments: {
    client: {
      build: {
        outDir: `${out}/client`,
        manifest: true,
        sourcemap: true,
        rollupOptions: {
          input: resolve(root, "web/entry-client.tsx"),
          output: { codeSplitting: { groups: chunkGroups() } },
        },
      },
    },
    ssr: {
      // The build bundles the server's dependencies: loading a thousand
      // files from node_modules took a cold start about a second
      // (docs/vite-migration.md, "One server bundle"). Left out: native
      // packages, which load their binaries by platform. The dev server
      // loads them from node_modules, as its module runner can't run
      // CommonJS. `server-only` goes through the plugin above, an empty
      // module here.
      resolve:
        command === "build"
          ? { noExternal: true, external: ["sharp", "@libsql/client", "libsql", "@resvg/resvg-js"] }
          : { noExternal: ["server-only"] },
      // A production build is production's, as Next.js inlined it: React's
      // development builds drop out of the bundle (a megabyte the cold start
      // read), and the dev sign-in can't be reached (dev-login.ts), but in
      // a worktree's preview build (app/lib/server/preview-build.ts).
      define:
        command === "build"
          ? {
              "process.env.NODE_ENV": JSON.stringify("production"),
              "process.env.PLANFRI_PREVIEW_BUILD": JSON.stringify(process.env.PLANFRI_PREVIEW_BUILD === "1" ? "1" : ""),
            }
          : {},
      build: {
        outDir: `${out}/server`,
        copyPublicDir: false,
        // For scripts/spec-map.ts, which maps what the server ran back to its sources.
        sourcemap: Boolean(process.env.PLANFRI_SOURCEMAP),
        rollupOptions: {
          input: { start: resolve(root, "server/start.ts") },
        },
      },
    },
  },
  builder: {
    // The client first: the server's build reads its manifest.
    async buildApp(builder) {
      await builder.build(builder.environments.client);
      await builder.build(builder.environments.ssr);
    },
  },
}));
