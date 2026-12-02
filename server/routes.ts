/**
 * Every Next.js route handler (`app/**\/route.ts`) on Hono, at the same path
 * and methods, found by glob: a new route.ts needs no wiring here.
 *
 * Folder names become the path as Next reads them: `(group)` folders drop
 * out, `[id]` is a parameter and `[...all]` the rest of the path. Handlers
 * get `(request, { params })` with `params` a Promise, as in Next, its
 * values still percent-encoded as Next leaves them.
 */
import type { Hono } from "hono";

type Handler = (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => Response | Promise<Response>;
type RouteModule = Partial<Record<(typeof methods)[number], Handler>>;

const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
const modules = {
  ...import.meta.glob("/app/**/route.{ts,tsx}"),
  // Folders starting with a dot are left out of the glob above.
  // @ts-expect-error -- `exhaustive` (Vite 6+) is missing from the ImportMeta types in use.
  ...import.meta.glob("/app/.well-known/**/route.ts", { exhaustive: true }),
} as Record<string, () => Promise<RouteModule>>;

type Segment = { literal: string } | { param: string; rest?: boolean };

export type Route = { path: string; segments: Segment[]; load: () => Promise<RouteModule> };

/** `/app/api/uploads/[id]/route.ts` → `/api/uploads/[id]`'s segments. */
export function routeSegments(file: string): Segment[] {
  return file
    .replace(/^\/app\//, "")
    .split("/")
    .slice(0, -1)
    .filter((part) => !/^\(.*\)$/.test(part))
    .map((part) => {
      const rest = part.match(/^\[\.\.\.(\w+)\]$/);
      if (rest) return { param: rest[1], rest: true };
      const param = part.match(/^\[(\w+)\]$/);
      return param ? { param: param[1] } : { literal: part };
    });
}

export const routes: Route[] = Object.entries(modules)
  .map(([file, load]) => {
    const segments = routeSegments(file);
    const path = `/${segments.map((s) => ("literal" in s ? s.literal : s.rest ? "*" : `:${s.param}`)).join("/")}`;
    return { path, segments, load };
  })
  // Literal paths before parameters, as Next matches them.
  .sort((a, b) => specificity(b) - specificity(a));

function specificity(route: Route) {
  return route.segments.reduce((sum, s, i) => sum + ("literal" in s ? 3 : s.rest ? 1 : 2) * 10 ** (8 - i), 0);
}

/** The route's params from the raw (still encoded) path, as Next passes them. */
function paramsOf(route: Route, pathname: string) {
  const parts = pathname.split("/").slice(1);
  const params: Record<string, string | string[]> = {};
  route.segments.forEach((segment, i) => {
    if ("literal" in segment) return;
    params[segment.param] = segment.rest ? parts.slice(i) : parts[i];
  });
  return params;
}

export function mountRoutes(app: Hono) {
  for (const route of routes) {
    app.all(route.path, async (c, next) => {
      const handlers = await route.load();
      const method = c.req.method as (typeof methods)[number];
      // HEAD falls back to GET, and OPTIONS answers with the methods, as in Next.
      const handler = handlers[method] ?? (method === "HEAD" ? handlers.GET : undefined);
      if (!handler) {
        if (method === "OPTIONS")
          return new Response(null, { status: 204, headers: { Allow: methods.filter((m) => handlers[m]).join(", ") } });
        if (!methods.some((m) => handlers[m])) return next();
        return new Response(null, { status: 405, headers: { Allow: methods.filter((m) => handlers[m]).join(", ") } });
      }
      const pathname = new URL(c.req.url).pathname;
      const response = await handler(c.req.raw, { params: Promise.resolve(paramsOf(route, pathname)) });
      return method === "HEAD" && !handlers.HEAD ? new Response(null, response) : response;
    });
  }
}
