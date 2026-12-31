/**
 * The site on Hono: its headers, the route handlers and the pages.
 * server/dev.ts runs it under Vite's dev server, server/start.ts as a
 * built server.
 *
 * In order: compression (locally), the request's context (server/context.ts),
 * trailing slashes, response headers, static files (where the host doesn't
 * serve them), the image optimizer, Markdown for agents, the route handlers,
 * then the pages.
 */
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { NavigationSignal } from "../shims/next/navigation";
import { compression } from "./compress";
import { runWithRequest } from "./context";
import { earlyPage, linkHeader } from "./early";
import { optimizeImage } from "./image";
import { robotsResponse, sitemapResponse } from "./metadata-routes";
import { isExplorerPath } from "../app/lib/explore-route";
import { explorerPage, loadRoot, notFoundMetadata404, pageRoutes, signedOutRoot, type PageResult } from "./pages";
import { loadPage } from "../web/pages";
import { pageHeaders, renderPage, type Assets, type PageContext } from "./render";
import { entryOf, readEntry } from "../app/lib/entries";
import { perList } from "../app/lib/memo";
import { heldSnapshot, type StoredProject } from "../app/lib/server/project-snapshot";
import { readingAsked, readingCookie } from "../app/components/reading-mode";
import { mountRoutes } from "./routes";
import { serveBaked } from "./baked";
import { written } from "../app/lib/server/changes";
import { rawClient } from "../app/lib/db/client";
import { pageIsPhone, sharedHeaders, sharedRequest } from "./shared-page";
import { keepPage, keptPage, sharedPageKey } from "./shared-cache";

export type AppOptions = {
  assets: Assets;
  /** Serves the client's files and public/, where the host doesn't (local servers). */
  serveStatic?: MiddlewareHandler;
  /** Keeps what's costly to make on the server's disk (server/origin-cache.ts): a persistent server's. */
  originCache?: MiddlewareHandler;
  /** Compresses responses (the built server; Cloudflare passes it on). */
  compress?: boolean;
  /** Whether to send production's headers (the frame-ancestors policy). */
  production: boolean;
  /**
   * Whether a built server keeps the pages everyone shares as last rendered
   * (server/shared-cache.ts). A worktree's preview build doesn't: its dev
   * server writes the same database, and a write there doesn't reach this
   * process's count of them.
   */
  keepShared?: boolean;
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

export function createApp({ assets, serveStatic, originCache, compress: compressed, production, keepShared = true }: AppOptions) {
  const app = new Hono();

  // For the host's health checks (fly.toml): the database answers. First,
  // so nothing else runs for it.
  app.get("/healthz", async (c) => {
    try {
      await rawClient().execute("select 1");
      return c.text("ok", 200, { "Cache-Control": "no-store" });
    } catch (error) {
      console.error("Health check:", error);
      return c.text("database unavailable", 503, { "Cache-Control": "no-store" });
    }
  });

  if (compressed) app.use(compression());

  // While the database moves between hosts or volumes (docs/hosting.md,
  // "Backups and restores"), nothing is written: what was would be left behind.
  if (process.env.READ_ONLY === "1")
    app.use(async (c, next) => {
      if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS") return next();
      return c.json({ error: "Planfri tar ikke imot endringer akkurat nå. Prøv igjen om noen minutter." }, 503, {
        "Cache-Control": "no-store",
        "Retry-After": "300",
      });
    });

  // A write may change what a shared page shows (server/shared-cache.ts),
  // whether or not it says what: all but those that never do, and those
  // refused. Writes are the API's: a page asked for by POST renders as by
  // GET, and anyone may send one, which mustn't empty what's kept.
  app.use(async (c, next) => {
    await next();
    const method = c.req.method;
    if (method === "GET" || method === "HEAD" || method === "OPTIONS" || c.res.status >= 400) return;
    if (c.req.path.startsWith("/api/") && !quietWrites.includes(c.req.path)) written();
  });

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
      // One slash at its start: `//example.org` would name another site.
      return c.redirect(`/${url.pathname.replace(/^\/+|\/+$/g, "")}${url.search}`, 308);
    return next();
  });

  // Response headers.
  app.use(async (c, next) => {
    await next();
    const path = new URL(c.req.url).pathname;
    // Other sites may frame the embeds (/embed) and nothing else. Left out
    // in development, whose pages the worktree preview may show in a frame.
    const embed = path === "/embed" || path.startsWith("/embed/");
    if (embed || production)
      c.header("Content-Security-Policy", embed ? "frame-ancestors *" : "frame-ancestors 'self'");
    // The transit layer's files and the map's still's pictures are named by
    // their content (scripts/transit.ts, scripts/map-still.ts), the base
    // map's own tiles by their version (scripts/basemap.ts): they never change.
    if (path.startsWith("/transit/") || path.startsWith("/basemap/") || path.startsWith("/map-still/"))
      c.header("Cache-Control", "public, max-age=31536000, immutable");
  });

  // The overview baked for the map's own renderer (scripts/bake.ts), where
  // this machine has one: tiles come gzipped and are unzipped by the map.
  app.get("/baked/*", async (c) => serveBaked(c.req.path.slice("/baked/".length)));

  if (serveStatic) app.use(serveStatic);
  if (originCache) app.use(originCache);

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
    const response = await app.fetch(new Request(url, c.req.raw));
    // Asked for by `Accept` at the page's own address: Cloudflare keys on
    // the address alone (its rules let such requests past the cache,
    // docs/hosting.md), so it must never keep this as the page.
    if (!markdown) response.headers.set("Cloudflare-CDN-Cache-Control", "no-store");
    return response;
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
  async function page(load: () => Promise<PageResult>, options?: { signedOut?: true; shared?: boolean }) {
    const [result, root] = await Promise.all([
      load().catch(navigation),
      options?.signedOut || options?.shared ? signedOutRoot() : loadRoot(),
    ]);
    if (result instanceof Response) return result;
    return renderPage(result, options?.shared ? { ...root, shared: true } : root, assets);
  }

  /**
   * A page whose headers go out first, naming what the browser can fetch
   * while the page is read (server/early.ts): built servers only, as in
   * development the stylesheets are known once the page's modules have
   * loaded; and GET and HEAD only, as other methods may be answered otherwise.
   */
  function early(c: Context, shown: EarlyPage | undefined, render: () => Promise<Response>) {
    if (!production || !shown || (c.req.method !== "GET" && c.req.method !== "HEAD")) return render();
    loadPage(shown.page).catch(() => {});
    return earlyPage(pageHeaders(shown, linkHeader(assets, shown.page, shown.context)), render);
  }

  // Pages answer any method, as Next.js's did.
  for (const [path, load, options] of pageRoutes)
    app.all(path, (c) => early(c, options?.early, () => page(() => load(c), options)));

  // An API that isn't there, or a file: a plain 404 (see notAPage).
  app.all("/api/*", (c) => c.json({ error: "Finnes ikke." }, 404));
  app.all("*", async (c, next) => {
    const segments = new URL(c.req.url).pathname.split("/").filter(Boolean);
    if (!notAPage(segments)) return next();
    return c.text("Not found", 404);
  });

  // Every other path is the explorer's: its views, or its not-found page.
  // Its code starts loading while its data is read: on a cold start, the
  // explorer's modules (a megabyte) compile while the database answers. A
  // view that can't be a 404 sends its headers first (earlyExplorer). One
  // asked for without a session or a cookie of one's own is the page
  // everyone shares, which Cloudflare keeps (app/lib/shared-page.ts), and
  // this server too, as last rendered (server/shared-cache.ts): built
  // servers only, as in development a page kept would be stale.
  app.all("*", async (c) => {
    loadPage("explore").catch(() => {});
    const shared = production && sharedRequest(c.req.raw);
    const render = () => page(() => explorerPage(c, shared), { shared });
    if (!shared) return early(c, earlyExplorer(c, false), render);
    if (!keepShared) return early(c, earlyExplorer(c, true), render);
    const key = sharedPageKey(new URL(c.req.url), pageIsPhone(c.req.raw.headers));
    const kept = await keptPage(c.req.raw, key);
    if (kept) {
      // As a page rendered now names them with its early headers: Cloudflare
      // sends early hints from what it last saw.
      const shown = earlyExplorer(c, true);
      if (shown) kept.headers.set("Link", linkHeader(assets, shown.page, shown.context));
      return kept;
    }
    return early(c, earlyExplorer(c, true), () => keepPage(c.req.raw, key, render));
  });

  return app;
}

/**
 * Writes that change nothing a shared page shows, and come often: a
 * member's views and alerts marked read, errors reported, and the agents'
 * MCP server, which only reads (JSON-RPC over POST, open to anyone).
 */
const quietWrites = ["/api/seen", "/api/alerts", "/api/client-errors", "/api/mcp"];

/** What an early page's headers say: its kind, Cache-Control and Vary, and what its stylesheets depend on. */
type EarlyPage = Pick<PageResult, "page" | "cacheControl" | "vary" | "edgeHeaders"> & { context?: PageContext };

/**
 * An explorer view whose status is known before its data is read: the
 * map, Forslag, a profile (one that isn't there is the map), a list of
 * entries, and a project or an entry the snapshot held names now (a project
 * by its slug now, not one it had before a rename), as it almost surely
 * still does once the page has asked the database. Others may be a 404.
 */
function earlyExplorer(c: Context, shared: boolean): EarlyPage | undefined {
  const segments = new URL(c.req.url).pathname.split("/").filter(Boolean);
  if (!isExplorerPath(segments)) return undefined;
  const [kind, value] = segments;
  const entry = entryOf(segments);
  const known = () => {
    if (kind === undefined || kind === "forslag" || kind === "profil" || entry?.slug === "") return true;
    const held = heldSnapshot();
    if (!held) return false;
    if (kind === "prosjekt") return currentSlugs(held.rows).has(decode(value));
    return !!entry && !!readEntry(entry, held.open());
  };
  if (!known()) return undefined;
  const phone = pageIsPhone(c.req.raw.headers);
  const projectId = kind === "prosjekt" ? heldSnapshot()?.rows.find((row) => row.slug === decode(value))?.data.id : undefined;
  return {
    page: "explore",
    ...(shared && sharedHeaders({ projectId, profile: kind === "profil" })),
    context: {
      project: kind === "prosjekt",
      entries: !!entry || readingAsked(getCookie(c, readingCookie)),
      phone,
      // A member's page draws them on phones too; whose it is isn't known yet.
      bars: !phone || !shared,
    },
  };
}

/** The slugs projects have now, once per snapshot. */
const currentSlugs = perList((rows: StoredProject[]) => new Set(rows.map((row) => row.slug)));

function decode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}
