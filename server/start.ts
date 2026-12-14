/**
 * The built site as a Node.js server, for `bun run start` and the specs:
 * the app (server/production.ts) and the files Vercel would serve itself,
 * the client build's and public/.
 *
 *   node dist/server/start.mjs   (PORT, HOSTNAME)
 */
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { loadEnv } from "./load-env";

// Production mode, and .env files where the environment doesn't say. Set
// before the app loads: React picks its build on import.
(process.env as Record<string, string>).NODE_ENV ??= "production";
loadEnv();

const { createProductionApp } = await import("./production");
const client = resolve(import.meta.dirname, "../client");
const app = createProductionApp({
  compress: true,
  serveStatic: serveStatic({
    root: client,
    onFound: (path, c) => {
      // Vite names built files by their content: they never change.
      if (path.includes("/assets/")) c.header("Cache-Control", "public, max-age=31536000, immutable");
      // The icons browsers ask for by name (the pages link the built ones):
      // a day, then used while checking (vercel.json sends the same).
      else if (/\/(favicon\.ico|icon\.svg)$/.test(path))
        c.header("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
    },
  }),
});

const port = Number(process.env.PORT) || 3000;
const hostname = process.env.HOSTNAME || "0.0.0.0";
serve({ fetch: app.fetch, port, hostname }, () => console.log(`Planfri on http://${hostname}:${port}`));
