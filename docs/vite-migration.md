# Moving off Next.js: Vite, React 19 and Hono

Planfri is moving from Next.js to **Vite + React 19**, with a small **Hono**
server for server rendering and the API, hosted on **Vercel** as one Node.js
function. Pages, URLs, markup, metadata, headers, auth and API responses
stay the same; the 303 Playwright specs are the acceptance suite (they are
black-box and never touch `_next`).

The work happens on the long-lived branch `vite-migration` (branches made
from it carry a `.land-branch` naming it, so `scripts/land.sh` lands them
there). This file is how agents join in: read it first, and keep it current
when you land.

## Why

The app barely uses Next. The explorer is one React app that routes itself
with pushState/popstate; Next's router is read once (`usePathname`/
`useSearchParams` in explorer-shell) and pushed once (data-download). There
are no server actions, ISR or `use cache`. Measured against the production
Next build, the Vite build paints first at parity, draws project shapes on the
map 0.45–0.85 s sooner on desktop (0.9–1.2 s on slow mobile), ships 620 KB of
JS gzipped instead of 760 KB, builds in about 2 s instead of 15 s or more,
and the dev server draws the map in about 2 s instead of about 10 s.

## Where things live

| Path | What |
| --- | --- |
| `vite.config.mts` | The build: client (`dist/client`) and server (`dist/server`), aliases for `next/*`, `NEXT_PUBLIC_*` defines, the `server-only` guard, the icons. |
| `server/app.ts` | The Hono app: request context, trailing slashes, headers (next.config.ts), Markdown negotiation (proxy.ts), route handlers, image optimizer, pages. |
| `server/routes.ts` | Mounts every `app/**/route.ts` by glob at its Next path: new route handlers need no wiring. |
| `server/pages.tsx` | Each page's loader: what its Next layout and page read, as props, metadata and status. |
| `server/render.tsx` | Renders a page's document to HTML with its data, scripts and styles. |
| `server/metadata.ts` | Next's `Metadata` objects as the head tags Next renders. |
| `server/metadata-routes.ts` | `robots.txt` and `sitemap.xml` from app/robots.ts and app/sitemap.ts. |
| `server/context.ts` | The current request (AsyncLocalStorage) behind `headers()`, `cookies()`, `after()`. |
| `server/image.ts` | `/_image`, the sharp image optimizer used outside Vercel. |
| `server/dev.ts` | Dev server: Vite middleware mode + the Hono app, server rendering like production. |
| `server/start.ts`, `server/production.ts` | The built server (Node), and the app built for production (manifest → assets). |
| `web/document.tsx` | The whole HTML document (app/layout.tsx): `<html>`, head, providers. Hydrated as a whole. |
| `web/head.ts` | **Fonts, icons, theme-color and inline head scripts, as data** (see "Fonts"). |
| `web/pages/` | One component per page kind, rendered from its loader's props on both sides. |
| `web/entry-client.tsx` | Hydrates the document with the data the server sent. |
| `shims/next/` | Stand-ins for the `next/*` modules the app imports (`link`, `image`, `dynamic`, `navigation`, `headers`, `server`, `og`). |
| `scripts/compare-stacks.ts` | Diffs two running servers path by path: status, headers, head tags, bodies. |

## Decisions

- **No component diffs while `industrial-redesign` is open.** `app/components/**`
  and `app/lib/**` keep their `next/link`, `next/image`, `next/dynamic` and
  `next/navigation` imports; Vite resolves them to `shims/next/` through
  `resolve.alias`. The redesign branch restyles 15 of those components, and
  whichever branch reaches `main` second absorbs the other: keep the overlap
  tiny. Rewriting the imports is the sweep after both meet (below).
- **tsconfig `paths` for `next/*` only once Next is gone.** Next's bundler
  follows tsconfig `paths`, so mapping `next/link` to the shim while Next
  still builds would swap Next's own component out from under it. Until
  stage 5, TypeScript reads Next's types for the app's imports; the shims
  accept the same props. New server code imports the shims directly.
- **One Vercel Function** (`api/server.ts`, `handle(app)` from `hono/vercel`,
  Node.js runtime) runs the Hono app; a catch-all rewrite sends everything
  else to it. Vercel serves files before rewrites, so `/assets/*` and
  `public/` never reach it. Not Vercel's zero-config Hono (it serves statics
  from `public/` only) and not Nitro: the plain function plus `vercel.json`
  is smaller and clearer. `api/package.json` (`"type": "module"`) must stay:
  without it Vercel compiles the function to ESM syntax but loads it as
  CommonJS, and every request fails with `FUNCTION_INVOCATION_FAILED`. The
  function imports the app on its first request and, on previews, answers a
  failure to load it with the error rather than crashing.
- **The whole document renders and hydrates as one React tree**, as Next does,
  with `renderToReadableStream`, awaiting `allReady` so the HTML is complete
  (link previewers and search engines see every tag in the head; this
  covers `htmlLimitedBots`' intent). The page's data goes along as JSON in
  `self.__PAGE__`, escaped for `<` and U+2028/2029, with dates kept as dates.
- **Pages split per kind**: `web/pages/index.ts` loads the page's component
  when it hydrates, so the account and place pages don't load the explorer.
- **Dev renders on the server like production** (Vite middleware mode inside
  the same HTTP server as the Hono app), so hydration behaves as in specs.
- **React, not Preact.** preact/compat ignores `getServerSnapshot`, lacks
  `use`/`useEffectEvent`, and React 19 passes `ref` as a plain prop in 52
  files.
- **React 19.3**, not 19.2. Next ran its own React (a 19.3 canary), not the
  one in package.json. React 19.2 never updates a `useEffectEvent` inside a
  `memo` component (Explorer is one), which left the explorer's profile and
  project events reading their first render; 19.3 fixes it.
- **Explorer history without Next's router.** `whenNextSettled`
  (app/lib/explore-history.ts) waited up to two seconds after back/forward
  for Next to write its history state; without Next (no `window.next`) it
  runs on the next frame. Gone with the sweep.
- **`next/og` → Satori + resvg (`@resvg/resvg-js`).** `@vercel/og` 1.0.3
  crashes under Node ESM ("Dynamic require of fs"). The share images are the
  same pictures.
- **Images**: on Vercel, `/_vercel/image` (an `images` block in vercel.json);
  elsewhere `/_image` (sharp). The shim writes the `<img>` Next's
  `get-img-props.js` writes, with its default sizes and quality 75 only, as
  Next 16, for the props the app passes: a string `src`, numeric `width` and
  `height`, `fill`, `sizes`, `loading`, `unoptimized` (no `priority`,
  `placeholder` or imported images).
- **After a deploy**: a page left open asks for chunks that are gone; a
  `vite:preloadError` listener reloads it. Vercel Skew Protection is not
  used: outside Next it needs the deployment id sent by hand on every asset
  request, and a reload is enough for this site.

## Next → replacement

| Next.js | Replacement |
| --- | --- |
| `app/**/route.ts` handlers | Mounted as they are by `server/routes.ts` (`params` a Promise, values still percent-encoded as Next leaves them; HEAD falls back to GET; 405 with `Allow`). |
| Pages, layouts, `generateMetadata` | A loader in `server/pages.tsx` + a component in `web/pages/`; metadata as Next `Metadata` objects, rendered by `server/metadata.ts` (merged over the root's key by key, as Next). |
| `not-found.tsx`, `notFound()`, `redirect()` | `shims/next/navigation.tsx` throws a `NavigationSignal`; `server/app.ts` answers 404 with the not-found page (in the explorer's layout on its paths) or 307. |
| `proxy.ts` | Hono: Markdown negotiation for `/prosjekt/:id`; the comment list comes from the path in the explorer's loader. |
| `next.config.ts` headers | Hono middleware (frame-ancestors, `/embed`, `/transit`); vercel.json for static files. Trailing slashes redirect (308). |
| `next start` compression | Vercel compresses; `server/start.ts` gzips locally, but not responses with an ETag (it would weaken them, and `conditionalJson` compares exactly). |
| `next/font` | `web/head.ts`: @font-face from data, preloads in the `Link` header; the woff2 files Next downloaded are in `web/fonts/`. |
| `next/image` | `shims/next/image.tsx` (`data-nimg`, srcset, sizes, preload as Next). |
| `next/link` | A plain `<a>` with a string `href` (links that navigate in place already prevent the default). |
| `next/dynamic` | `React.lazy` + Suspense; `ssr: false` renders `loading` until mounted. |
| `next/navigation` hooks | `usePathname`/`useSearchParams` from the server's URL, then `location`; `useRouter` navigates the document. |
| `next/headers` | `headers()`/`cookies()` on the request context; `cookies().set()` adds Set-Cookie. |
| `next/server` `after()` | `waitUntil` from `@vercel/functions` (keeps the function alive on Vercel; runs on its own elsewhere). |
| `next/server` `userAgent` | `server/user-agent.ts`: phones, not tablets, for `mobileHint`. |
| `react` `cache()` | Outside React Server Components it's a passthrough. server/pages.tsx reads the session through `perRequest()` (server/context.ts), once per request for the root and the page; loaders otherwise read what they need once. The root's reads run alongside the page's loader. |
| `next/og` | `shims/next/og.ts` (Satori + resvg). |
| `app/favicon.ico`, `app/icon.svg` | Emitted to the client root by the Vite plugin, linked from `web/head.ts`. |
| `robots.ts`, `sitemap.ts` | Serialized as Next does in `server/metadata-routes.ts`. |
| `NEXT_PUBLIC_*` | Vite `define`, from the build's environment. |
| `.env*` | Bun loads them in dev; `server/start.ts` loads them as `next start` did. |

## Stages

- [x] **0. Plan.** This file; a pointer in AGENTS.md.
- [x] **1. Side by side.** Shims, entries, the route adapter, the explorer
  rendered on the server, then the other pages, all runnable next to Next.
- [x] **2. Metadata and the remaining pages.** Every page, its metadata and
  structured data, OG images, embeds, 404, sitemap, robots, Markdown.
  `scripts/compare-stacks.ts` finds no differences but JPEG bytes.
- [x] **3. Switch the tooling.** `bun dev`, `build`, `start`, Preview
  (`scripts/preview.ts`, `.dev/lock`), check and the Playwright web server
  run the new stack; `scripts/seed-dev-cache.ts` is gone. Specs pass against
  the Vite production build. Lint and typecheck still run Next's config and
  `next typegen` until stage 5 (the page files still need them).
- [ ] **4. Vercel.** `api/server.ts` and `vercel.json` (images, headers,
  rewrites, region, function files) are in, and the preview of 7d96d63
  built and deployed, but every request failed with
  `FUNCTION_INVOCATION_FAILED` (the function loaded as CommonJS; fixed with
  `api/package.json`, checked by building it with Vercel's own `@vercel/node`
  builder and serving pages from it on Node 22.11 and 24). Still to check,
  signed in to the preview: that the
  function serves pages, the API, sign-in, images (`/_vercel/image`) and
  share images, that a rewritten request keeps its own URL, and the
  frame-ancestors headers on `/embed` and elsewhere. Previews sit behind Vercel's login;
  the build's result shows as the commit's "Vercel" status on GitHub.
- [ ] **5. Remove Next.** next, eslint-config-next, next.config.ts,
  proxy.ts, app/layout.tsx and the page files, next-env.d.ts, typed-route
  globals (`PageProps`, `RouteContext`), the AGENTS.md block `next dev`
  writes; tsconfig `paths` for `next/*`; `Metadata` types from a local module.

## Running old and new side by side

The `bun run` scripts run the new stack; Next stays runnable until stage 5:

```sh
bun dev                           # dev server (server/dev.ts), server-rendered, on :3000
bun run build                     # dist/client + dist/server, about 2 s
bun run start                     # node dist/server/start.mjs (PORT, HOSTNAME)
bun run test …                    # the specs against the Vite build (dist-test/)

bun run next:dev | next:build | next:start   # the Next.js app
STACK=next bun run test …                    # the specs against it
bun scripts/compare-stacks.ts http://127.0.0.1:<next> http://127.0.0.1:<vite>
```

## Keeping in step until Next is removed

Some Next files have a twin on the new stack. A change to one belongs in the
other, until stage 5 deletes the Next side:

| Next | New |
| --- | --- |
| `app/layout.tsx` (fonts, head scripts, viewport, providers) | `web/head.ts`, `web/document.tsx`, `loadRoot`/`rootMetadata` in `server/pages.tsx` |
| `app/(explore)/layout.tsx`, `[[...path]]/page.tsx`, `proxy.ts` | `server/pages.tsx` (`explore`), `web/pages/explore.tsx`, `server/app.ts` |
| `app/sted/[slug]`, `app/kategori/[slug]` | `server/pages.tsx` (`place`, `category`), `web/pages/collection.tsx` |
| `app/logg-inn`, `app/konto`, `app/velkommen` | `server/pages.tsx`, `web/pages/logg-inn.tsx`, `web/pages/konto.tsx` |
| `app/embed`, `app/embed/prosjekt/[id]` | `server/pages.tsx`, `web/pages/embed.tsx` |
| `app/apne-data/page.tsx` (its JSX) | `web/pages/apne-data.tsx` |
| `next.config.ts` headers | `server/app.ts` and `vercel.json` |

`app/personvern/page.tsx`, `app/not-found.tsx` and the metadata objects that
pages export are imported as they are.

## Fonts

`web/head.ts` holds the fonts as data: each family's files (in `web/fonts/`)
and unicode ranges, its CSS variable, its fallback metrics and which file is
preloaded. The @font-face rules, the variables Tailwind reads
(`--font-plex-sans`, `--font-geist-mono`) and the `Link` header's preloads
all come from it. The industrial redesign's fonts (IBM Plex Mono and Plex
Sans Condensed under `app/fonts/`) go in by changing that one file: list its
files, point `variable` at the names its globals.css reads, and mark the
first-paint file `preload`.

## Known gaps

- Links outside the explorer load their page instead of Next's client-side
  fetch; going back reloads the explorer from its URL.
- In dev, stylesheets of components loaded later (`dynamic()`) arrive with
  their code, as in production.
- The 404 page is rendered on the server; Next sent an error shell and drew
  it on the client. Same title and tags, same page once loaded.
- `/embed` throws in Leaflet (`reading 'lat'`) in headless Chromium on both
  stacks; not from the migration.
- Specs that fail in a full run but pass alone, on both stacks (shared test
  data and load; the Next baseline had 11 such failures, the Vite build 7):
  explorer.spec.ts 733, 1733, 2492, 2512, 3115, 3751 and suggestions.spec.ts
  645 on Vite; on Next also 854, 3063, suggestions 323, panels 1553 and
  uploads 68 and 134.
- The client build splits into many small chunks: the explorer's first load
  is 87 files (328 KB gzipped). Rolldown's `codeSplitting` was tried without
  a clear win: an `icons` group (lucide-react) brings it to 65 files but adds
  about 10 KB to every other page; inlining common chunks under 1–2 KB brings
  it to 52–59 files but duplicates 10 KB; `entriesAware` groups grow the
  other pages. What the explorer loads first is decided by its static
  imports (project-post pulls in the editor's project-fields and
  project-edit, about 30 KB), which is the redesign's ground.

## After both branches meet (the sweep)

Once `vite-migration` and `industrial-redesign` are both on `main`:

1. Replace `next/link` with `<a>`, `next/image` with a local `Image`
   (`shims/next/image.tsx` moved to `app/components/image.tsx`),
   `next/dynamic` with `React.lazy`, `next/navigation` with the local
   module, in `app/components/**` and `app/lib/**`.
2. Delete the aliases from `vite.config.mts` and the `next/*` tsconfig paths.
3. Fold `web/head.ts`'s fonts into the redesign's.
