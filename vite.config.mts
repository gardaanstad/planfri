/**
 * The Vite build of the site (docs/vite-migration.md): the browser's code
 * (web/entry-client.tsx → dist/client) and the server's (server/ →
 * dist/server), built together by `vite build`. server/dev.ts runs the same
 * config as a dev server.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const root = import.meta.dirname;
/** Where builds go: `dist`, or the specs' own (`BUILD_DIR`), so a test build leaves yours alone. */
const out = process.env.BUILD_DIR || "dist";
const clientOut = resolve(root, out, "client");

/**
 * `next/image`'s optimizer: Vercel's own on Vercel (vercel.json), the
 * server's sharp endpoint elsewhere (server/image.ts).
 */
const imagePath = process.env.IMAGE_PATH ?? (process.env.VERCEL ? "/_vercel/image" : "/_image");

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
      if (id !== "server-only") return;
      // Server-only modules load on the server; in the browser, they fail the build.
      if (this.environment.name === "client")
        this.error(`${importer} imports server-only code into the browser's bundle.`);
      return "\0server-only";
    },
    load(id) {
      if (id === "\0server-only") return "export {};";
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

export default defineConfig(({ command }) => ({
  plugins: [planfri(), react(), tailwindcss()],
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
  define: { __IMAGE_PATH__: JSON.stringify(imagePath), ...publicEnv },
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
  },
  environments: {
    client: {
      build: {
        outDir: `${out}/client`,
        manifest: true,
        sourcemap: true,
        rollupOptions: { input: resolve(root, "web/entry-client.tsx") },
      },
    },
    ssr: {
      // The build bundles the server's dependencies: loading a thousand
      // files from node_modules took a cold start about a second
      // (docs/vite-migration.md, "One server bundle"). Left out: native
      // packages, which load their binaries by platform, and Leaflet, which
      // reads `window` as it loads (the server never runs it). The dev
      // server loads them from node_modules, as its module runner can't run
      // CommonJS. `server-only` goes through the plugin above, an empty
      // module here.
      resolve:
        command === "build"
          ? { noExternal: true, external: ["sharp", "@libsql/client", "libsql", "@resvg/resvg-js", "leaflet"] }
          : { noExternal: ["server-only"] },
      build: {
        outDir: `${out}/server`,
        copyPublicDir: false,
        rollupOptions: {
          input: { app: resolve(root, "server/production.ts"), start: resolve(root, "server/start.ts") },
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
