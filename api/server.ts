/**
 * The site on Vercel: one Node.js function running the Hono app as built by
 * `vite build` (server/production.ts). vercel.json rewrites every path that
 * isn't a file in dist/client here; the request keeps its own URL.
 */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- the build may or may not be there when this is typechecked
// @ts-ignore -- built before Vercel bundles this function; no types of its own.
import built from "../dist/server/app.mjs";
import type { Hono } from "hono";

const app = built as Hono;
const handler = (request: Request) => app.fetch(request);

export {
  handler as GET,
  handler as HEAD,
  handler as POST,
  handler as PUT,
  handler as PATCH,
  handler as DELETE,
  handler as OPTIONS,
};
