/**
 * The built site as a Node.js server, for `bun run start` and the specs:
 * the app (server/production.ts) and the files Vercel would serve itself,
 * the client build's and public/.
 *
 *   node dist/server/start.mjs   (PORT, HOSTNAME)
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";

// As `next start`: production mode, and .env files where the environment
// doesn't say. Set before the app loads: React picks its build on import.
(process.env as Record<string, string>).NODE_ENV ??= "production";
for (const file of [".env.production.local", ".env.local", ".env.production", ".env"])
  if (existsSync(file)) process.loadEnvFile(file);

const { createProductionApp } = await import("./production");
const client = resolve(import.meta.dirname, "../client");
const app = createProductionApp({
  compress: true,
  serveStatic: serveStatic({
    root: client,
    onFound: (path, c) => {
      // Vite names built files by their content: they never change.
      if (path.includes("/assets/")) c.header("Cache-Control", "public, max-age=31536000, immutable");
    },
  }),
});

const port = Number(process.env.PORT) || 3000;
const hostname = process.env.HOSTNAME || "0.0.0.0";
serve({ fetch: app.fetch, port, hostname }, () => console.log(`Planfri on http://${hostname}:${port}`));
