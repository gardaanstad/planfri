/**
 * The dev server: Vite in middleware mode, with the Hono app (server/app.ts)
 * rendering every page on the server as production does, and Vite's own
 * client and hot reloading over the same port.
 *
 *   bun server/dev.ts [--port 3000] [--hostname 127.0.0.1]
 *
 * Writes `.dev/lock` ({ pid, port }) while it runs, where scripts/preview.ts
 * finds it.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { getRequestListener } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createServer, isRunnableDevEnvironment, type RunnableDevEnvironment } from "vite";
import type { Hono } from "hono";
import type { Assets } from "./render";

const { values } = parseArgs({ options: { port: { type: "string" }, hostname: { type: "string" } } });
const port = Number(values.port ?? process.env.PORT ?? 3000);
const hostname = values.hostname ?? "127.0.0.1";

const http = createHttpServer();
const vite = await createServer({
  server: { middlewareMode: true, hmr: { server: http } },
  appType: "custom",
});
/** Vite's server environment, looked up each time: an edit to vite.config.mts restarts Vite with a new one. */
function ssr(): RunnableDevEnvironment {
  const environment = vite.environments.ssr;
  if (!isRunnableDevEnvironment(environment)) throw new Error("Vite's SSR environment can't run modules here.");
  return environment;
}

const assets: Assets = {
  bootstrap: ["/@vite/client", "/web/entry-client.tsx"],
  // The stylesheets the server's modules import, linked so the page paints
  // styled before its scripts run, as in production.
  styles: () =>
    [...ssr().moduleGraph.idToModuleMap.keys()]
      .filter((id) => /\.css$/.test(id) && !id.includes("node_modules"))
      .map((id) => `/${relative(vite.config.root, id)}`),
  modules: () => [],
};

let loaded: { exports: unknown; app: Hono } | undefined;
/** The app, made again when Vite has reloaded server/app.ts after an edit. */
async function currentApp() {
  const exports = await ssr().runner.import<typeof import("./app")>("/server/app.ts");
  if (loaded?.exports !== exports) {
    const app = exports.createApp({
      assets,
      production: false,
      // Vite serves public/ before the app; this is for the image optimizer, which reads through the app.
      serveStatic: serveStatic({ root: "public" }),
    });
    loaded = { exports, app };
    return app;
  }
  return loaded.app;
}

const listener = getRequestListener(async (request) => {
  try {
    return await (await currentApp()).fetch(request);
  } catch (error) {
    vite.ssrFixStacktrace(error as Error);
    console.error(error);
    return new Response(String((error as Error).stack ?? error), { status: 500 });
  }
});
http.on("request", (req, res) => vite.middlewares(req, res, () => listener(req, res)));
const lock = join(vite.config.root, ".dev", "lock");
http.listen(port, hostname, () => {
  mkdirSync(join(vite.config.root, ".dev"), { recursive: true });
  writeFileSync(lock, JSON.stringify({ pid: process.pid, port }));
  console.log(`Planfri on http://${hostname}:${port}`);
});
function release() {
  try {
    if (JSON.parse(readFileSync(lock, "utf8")).pid === process.pid) rmSync(lock);
  } catch {
    // Gone already.
  }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => {
    release();
    process.exit(0);
  });
process.on("exit", release);
