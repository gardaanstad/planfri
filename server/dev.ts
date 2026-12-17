/**
 * The dev server: Vite in middleware mode, with the Hono app (server/app.ts)
 * rendering every page on the server as production does, and Vite's own
 * client and hot reloading over the same port.
 *
 *   bun server/dev.ts [--port 3000] [--hostname 127.0.0.1]
 *
 * Writes `.dev/lock` ({ pid, port }) while it runs, where scripts/dev-server.ts
 * finds it. With PLANFRI_DEV_IDLE_MINUTES set (as the preview router and
 * scripts start it), it stops after that long without a request.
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
  // Vite takes localhost and its subdomains (the preview router's
  // <branch>.localhost); a phone comes in through Tailscale's name.
  server: { middlewareMode: true, hmr: { server: http }, allowedHosts: [".ts.net"] },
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
  later: () => ({ scripts: [], styles: [] }),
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
    app.onError((error, c) => errorResponse(error, c.req.raw));
    loaded = { exports, app };
    return app;
  }
  return loaded.app;
}

/**
 * A server error. A page shows it with Vite's client, and loads again after
 * the next edit, so a page reloaded while an edit is half done comes back by
 * itself once the server can render it.
 */
function errorResponse(error: unknown, request: Request) {
  if (error instanceof Error) vite.ssrFixStacktrace(error);
  console.error(error);
  const text = error instanceof Error ? (error.stack ?? String(error)) : String(error);
  if (!request.headers.get("accept")?.includes("text/html")) return new Response(text, { status: 500 });
  const escape = (value: string) => value.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Server error</title>
<body style="margin:0;padding:16px;background:#fff;color:#3b0d0c;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace">
<div style="max-width:880px;padding:16px;border:1px solid #e5484d;border-radius:8px;background:#fff5f5">
<div style="color:#6b4645;margin-bottom:8px">The server couldn't render this page. It loads again after the next edit.</div>
<pre style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere">${escape(text)}</pre></div>
<script type="module">
import { createHotContext } from "/@vite/client";
createHotContext("/__server-error").on("planfri:edit", () => location.reload());
</script>`,
    { status: 500, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

// Tells error pages (above) that a file changed, once a burst of saves settles.
let editTimer: ReturnType<typeof setTimeout> | undefined;
vite.watcher.on("all", (_event, file) => {
  if (!/\.(tsx?|mts|css|json)$/.test(file)) return;
  clearTimeout(editTimer);
  editTimer = setTimeout(() => vite.environments.client.hot.send("planfri:edit"), 150);
});

const listener = getRequestListener(async (request) => {
  try {
    return await (await currentApp()).fetch(request);
  } catch (error) {
    return errorResponse(error, request);
  }
});
let lastRequest = Date.now();
http.on("request", (req, res) => {
  lastRequest = Date.now();
  vite.middlewares(req, res, () => listener(req, res));
});
const idleMinutes = Number(process.env.PLANFRI_DEV_IDLE_MINUTES);
if (idleMinutes > 0)
  setInterval(() => {
    if (Date.now() - lastRequest < idleMinutes * 60_000) return;
    console.log(`No requests for ${idleMinutes} minutes; stopping.`);
    release();
    process.exit(0);
  }, 30_000).unref();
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
