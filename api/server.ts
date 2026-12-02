/**
 * The site on Vercel: one Node.js function running the Hono app as built by
 * `vite build` (server/production.ts). vercel.json rewrites every path that
 * isn't a file in dist/client here; the request keeps its own URL.
 *
 * api/package.json makes this folder ES modules. Without it Vercel compiles
 * this file to ESM syntax but loads it as CommonJS (the repo's package.json
 * has no "type"), which fails on Vercel with FUNCTION_INVOCATION_FAILED.
 *
 * The app loads on the first request, so a failure to load it is logged,
 * and shown on previews (which sit behind Vercel's login), rather than
 * crashing the function with nothing to go on.
 */
import type { Hono } from "hono";

let app: Promise<Hono> | undefined;

function load() {
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- the build may or may not be there when this is typechecked
  // @ts-ignore -- built before Vercel bundles this function; no types of its own.
  app ??= import("../dist/server/app.mjs").then((module) => module.default as Hono);
  return app;
}

async function handler(request: Request) {
  try {
    return await (await load()).fetch(request);
  } catch (error) {
    console.error(error);
    const detail =
      process.env.VERCEL_ENV === "production"
        ? ""
        : `\n\n${error instanceof Error ? error.stack : String(error)}`;
    return new Response(`Internal Server Error${detail}`, {
      status: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

export {
  handler as GET,
  handler as HEAD,
  handler as POST,
  handler as PUT,
  handler as PATCH,
  handler as DELETE,
  handler as OPTIONS,
};
