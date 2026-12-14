/**
 * The site on Hono: its headers, the route handlers and the pages.
 * server/dev.ts runs it under Vite's dev
 * server, server/start.ts as a built server, api/server.ts on Vercel.
 *
 * In order: compression (locally), the request's context (server/context.ts),
 * trailing slashes, response headers, static files (where the host doesn't
 * serve them), the image optimizer, Markdown for agents, the route handlers,
 * then the pages.
 */
import { Hono, type MiddlewareHandler } from "hono";
import { NavigationSignal } from "../shims/next/navigation";
import { compression } from "./compress";
import { runWithRequest } from "./context";
import { earlyPage, linkHeader } from "./early";
import { optimizeImage } from "./image";
import { robotsResponse, sitemapResponse } from "./metadata-routes";
import { isExplorerPath } from "../app/lib/explore-route";
import { explorerPage, loadRoot, notFoundMetadata404, pageRoutes, signedOutRoot, type PageResult } from "./pages";
import { loadPage } from "../web/pages";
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

/**
 * Whether a path no route took is a file or a probe for one (`/wp-login.php`,
 * `/.env`, `/.git/config`), not a page: those get a plain 404, rather than
 * the explorer's not-found page, which reads every project. The explorer's
 * own paths keep theirs.
 */
function notAPage(segments: string[]) {
  if (isExplorerPath(segments)) return false;
  return segments.some((segment) => segment.startsWith(".")) || /\.[a-z0-9]+$/i.test(segments.at(-1) ?? "");
}

/** A loader's notFound() as the not-found page, alone; its redirect() as a redirect. */
function navigation(error: unknown): PageResult | Response {
  if (!(error instanceof NavigationSignal)) throw error;
  if (error.status === 404) return { page: "not-found", props: {}, metadata: notFoundMetadata404, status: 404 };
  return new Response(null, { status: error.status, headers: { Location: error.location! } });
}

export function createApp({ assets, serveStatic, compress: compressed, production }: AppOptions) {
  const app = new Hono();

  if (compressed) app.use(compression());

  app.use((c, next) =>
    runWithRequest(c.req.raw, async (context) => {
      await next();
      for (const cookie of context.setCookies) c.header("Set-Cookie", cookie, { append: true });
    }),
  );

  // `/personvern/` → `/personvern`, as Next.js redirected.
  app.use(async (c, next) => {
    const url = new URL(c.req.url);
    if (url.pathname.length > 1 && url.pathname.endsWith("/"))
      return c.redirect(url.pathname.replace(/\/+$/, "") + url.search, 308);
    return next();
  });

  // Response headers; vercel.json sends the same for static files.
  app.use(async (c, next) => {
    await next();
    const path = new URL(c.req.url).pathname;
    // Other sites may frame the embeds (/embed) and nothing else. Left out
    // in development, whose pages the worktree preview may show in a frame.
    const embed = path === "/embed" || path.startsWith("/embed/");
    if (embed || production)
      c.header("Content-Security-Policy", embed ? "frame-ancestors *" : "frame-ancestors 'self'");
    // The transit layer's files are named by their content (scripts/transit.ts),
    // the base map's own tiles by their version (scripts/basemap.ts): they never change.
    if (path.startsWith("/transit/") || path.startsWith("/basemap/"))
      c.header("Cache-Control", "public, max-age=31536000, immutable");
  });

  if (serveStatic) app.use(serveStatic);

  app.get("/_image", (c) =>
    optimizeImage(c.req.raw, async (path) => app.fetch(new Request(new URL(path, c.req.url)))),
  );

  // A project's page as Markdown, at its address with `.md` or when asked
  // for by `Accept`, is served by its own route.
  app.get("/prosjekt/:id", async (c, next) => {
    const value = new URL(c.req.url).pathname.split("/")[2];
    const markdown = value.endsWith(".md");
    if (!markdown && !wantsMarkdown(c.req.header("accept"))) return next();
    const url = new URL(c.req.url);
    url.pathname = `/api/markdown/prosjekt/${markdown ? value.slice(0, -3) : value}`;
    return app.fetch(new Request(url, c.req.raw));
  });

  // For a few days in December 2026 the map was at `/kart`, a project
  // beside it at `/kart/prosjekt/<slug>`, under a front page, with lists
  // and Under bygging nær meg of their own: links shared then go on to the
  // map, as it is again at `/`.
  app.get("/kart", (c) => c.redirect(`/${new URL(c.req.url).search}`, 308));
  app.get("/kart/prosjekt/:slug", (c) => {
    const url = new URL(c.req.url);
    return c.redirect(`${url.pathname.slice("/kart".length)}${url.search}`, 308);
  });
  for (const path of ["/naer-meg", "/horinger", "/sist-endret", "/byggestart", "/apner-i-ar", "/overskridelser"])
    app.get(path, (c) => c.redirect("/", 308));

  mountRoutes(app);
  app.get("/robots.txt", robotsResponse);
  app.get("/sitemap.xml", sitemapResponse);

  /**
   * A page, or what its loader's notFound() or redirect() asks for. The
   * root's props (the session, theme) load alongside the page's own; a
   * signed-out page's are anyone's.
   */
  async function page(load: () => Promise<PageResult>, options?: { signedOut: true }) {
    const [result, root] = await Promise.all([
      load().catch(navigation),
      options?.signedOut ? signedOutRoot() : loadRoot(),
    ]);
    return result instanceof Response ? result : renderPage(result, root, assets);
  }

  // Pages answer any method, as Next.js's did.
  for (const [path, load, options] of pageRoutes) app.all(path, (c) => page(() => load(c), options));

  // An API that isn't there, or a file: a plain 404 (see notAPage).
  app.all("/api/*", (c) => c.json({ error: "Finnes ikke." }, 404));
  app.all("*", async (c, next) => {
    const segments = new URL(c.req.url).pathname.split("/").filter(Boolean);
    if (!notAPage(segments)) return next();
    return c.text("Not found", 404);
  });

  // The map, at `/`, is always there: its headers go out first, naming
  // what the browser can fetch while the page is read (server/early.ts).
  // Built servers only: in development the stylesheets are known once the
  // page's modules have loaded.
  if (production) {
    const mapLinks = linkHeader(assets, "explore");
    app.get("/", (c) => {
      loadPage("explore").catch(() => {});
      return earlyPage(
        { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-cache", Link: mapLinks },
        () => page(() => explorerPage(c)),
      );
    });
  }

  // Every other path is the explorer's: its views, or its not-found page.
  // Its code starts loading while its data is read: on a cold start, the
  // explorer's modules (a megabyte) compile while the database answers.
  app.all("*", (c) => {
    loadPage("explore").catch(() => {});
    return page(() => explorerPage(c));
  });

  return app;
}
