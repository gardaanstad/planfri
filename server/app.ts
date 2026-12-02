/**
 * The site on Hono: what next.config.ts, proxy.ts, the route handlers and
 * the pages did under Next.js. server/dev.ts runs it under Vite's dev
 * server, server/start.ts as a built server, api/server.ts on Vercel.
 *
 * In order: compression (locally), the request's context (server/context.ts),
 * trailing slashes, response headers, static files (where the host doesn't
 * serve them), the image optimizer, Markdown for agents, the route handlers,
 * then the pages.
 */
import { Hono, type MiddlewareHandler } from "hono";
import { compress } from "hono/compress";
import { NavigationSignal } from "../shims/next/navigation";
import { runWithRequest } from "./context";
import { optimizeImage } from "./image";
import { robotsResponse, sitemapResponse } from "./metadata-routes";
import { explorerPage, notFoundMetadata404, pageRoutes, type PageResult } from "./pages";
import { renderPage, type Assets } from "./render";
import { mountRoutes } from "./routes";

export type AppOptions = {
  assets: Assets;
  /** Serves the client's files and public/, where the host doesn't (local servers). */
  serveStatic?: MiddlewareHandler;
  /** Compresses responses, where the host doesn't (local servers; Vercel does). */
  compress?: boolean;
  /** Whether to send production's headers (the frame-ancestors policy). */
  production: boolean;
};

/**
 * Whether a request would rather have Markdown than HTML: an agent asking
 * with `Accept: text/markdown`, ranked above `text/html` or without it.
 */
function wantsMarkdown(accept: string | undefined) {
  if (!accept) return false;
  const rank = (type: string) => {
    for (const part of accept.split(",")) {
      const [name, ...params] = part.trim().split(";");
      if (name.trim().toLowerCase() !== type) continue;
      const q = params.find((param) => param.trim().startsWith("q="));
      return q ? Number(q.trim().slice(2)) || 0 : 1;
    }
    return -1;
  };
  const markdown = rank("text/markdown");
  return markdown > 0 && markdown > rank("text/html");
}

export function createApp({ assets, serveStatic, compress: compressed, production }: AppOptions) {
  const app = new Hono();

  if (compressed) {
    // Not responses with an ETag: compressing would weaken it, and the app
    // compares tags exactly (conditionalJson).
    const gzip = compress();
    app.use(async (c, next) => {
      await next();
      if (!c.res.headers.has("ETag")) await gzip(c, async () => {});
    });
  }

  app.use((c, next) =>
    runWithRequest(c.req.raw, async (context) => {
      await next();
      if (!context.setCookies.length) return;
      c.res = new Response(c.res.body, c.res);
      for (const cookie of context.setCookies) c.res.headers.append("Set-Cookie", cookie);
    }),
  );

  // `/personvern/` → `/personvern`, as Next redirects.
  app.use(async (c, next) => {
    const url = new URL(c.req.url);
    if (url.pathname.length > 1 && url.pathname.endsWith("/"))
      return c.redirect(url.pathname.replace(/\/+$/, "") + url.search, 308);
    return next();
  });

  // next.config.ts's headers; vercel.json sends the same for static files.
  app.use(async (c, next) => {
    await next();
    const path = new URL(c.req.url).pathname;
    // Other sites may frame the embeds (/embed) and nothing else. Left out
    // in development, whose pages the worktree preview may show in a frame.
    const embed = path === "/embed" || path.startsWith("/embed/");
    if (embed || production) {
      c.res = new Response(c.res.body, c.res);
      c.res.headers.set("Content-Security-Policy", embed ? "frame-ancestors *" : "frame-ancestors 'self'");
    }
    // The transit layer's network changes with the timetables, a few times
    // a year: browsers keep it a day, and use it while checking for a new one.
    if (path.startsWith("/transit/")) {
      c.res = new Response(c.res.body, c.res);
      c.res.headers.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
    }
  });

  if (serveStatic) app.use(serveStatic);

  app.get("/_image", (c) =>
    optimizeImage(c.req.raw, async (path) => app.fetch(new Request(new URL(path, c.req.url)))),
  );

  // A project's page as Markdown, at its address with `.md` or when asked
  // for by `Accept` (proxy.ts), is served by its own route.
  app.get("/prosjekt/:id", async (c, next) => {
    const value = new URL(c.req.url).pathname.split("/")[2];
    const markdown = value.endsWith(".md");
    if (!markdown && !wantsMarkdown(c.req.header("accept"))) return next();
    const url = new URL(c.req.url);
    url.pathname = `/api/markdown/prosjekt/${markdown ? value.slice(0, -3) : value}`;
    return app.fetch(new Request(url, c.req.raw));
  });

  mountRoutes(app);
  app.get("/robots.txt", robotsResponse);
  app.get("/sitemap.xml", sitemapResponse);

  /** A page, or what its loader's notFound() or redirect() asks for. */
  async function page(load: () => Promise<PageResult>, notFound: () => Promise<PageResult>) {
    let result: PageResult;
    try {
      result = await load();
    } catch (error) {
      if (!(error instanceof NavigationSignal)) throw error;
      if (error.status !== 404)
        return new Response(null, { status: error.status, headers: { Location: error.location! } });
      result = await notFound();
    }
    return renderPage(result, assets);
  }
  const alone = async (): Promise<PageResult> => ({
    page: "not-found",
    props: {},
    metadata: notFoundMetadata404,
    status: 404,
  });

  // Pages answer any method, as Next's do.
  for (const [path, load] of pageRoutes) app.all(path, (c) => page(() => load(c), alone));
  // Every other path is the explorer's: its views, or its not-found page.
  app.all("*", (c) => page(() => explorerPage(c), alone));

  return app;
}
