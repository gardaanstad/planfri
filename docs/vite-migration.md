# Off Next.js: Vite, React 19 and Hono

Planfri moved from Next.js to **Vite + React 19**, with a small **Hono**
server for server rendering and the API, hosted on **Vercel** as one Node.js
function. Pages, URLs, markup, metadata, headers, auth and API responses
stayed the same; the 303 Playwright specs were the acceptance suite (they
are black-box and never touched `_next`). The work happened on the
long-lived branch `vite-migration`, merged into `main` once Next.js was gone
from the code. What is left is the sweep now that `industrial-redesign`'s UX is in
(below). This file says where things live and why; keep it current.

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
| `vite.config.mts` | The build: client (`dist/client`) and server (`dist/server`, its dependencies bundled), aliases for `next/*`, `NEXT_PUBLIC_*` defines, the `server-only` guard, the icons. |
| `server/app.ts` | The Hono app: request context, trailing slashes, headers, Markdown negotiation, route handlers, image optimizer, pages. |
| `server/routes.ts` | Mounts every `app/**/route.ts` by glob at the path its folders name: new route handlers need no wiring. |
| `server/pages.tsx` | Each page's loader, by path: what it reads, as props, metadata and status. A new page is a loader here and a component in `web/pages/`. |
| `server/render.tsx` | Renders a page's document to HTML with its data, scripts and styles, and its Cache-Control. |
| `server/metadata.ts` | The `Metadata` type pages give (Next's, cut to the fields this site sets) and the head tags it renders to. |
| `server/metadata-routes.ts` | `robots.txt` and `sitemap.xml` from app/robots.ts and app/sitemap.ts, and their types. |
| `server/load-env.ts` | The `.env` files, for `server/start.ts`, `drizzle.config.ts` and the db scripts (as `@next/env` read them). |
| `server/context.ts` | The current request (AsyncLocalStorage, one per process on `globalThis` so a dev reload can't split it) behind `headers()`, `cookies()`, `after()`. |
| `server/image.ts` | `/_image`, the sharp image optimizer used outside Vercel (sharp loads on its first image). |
| `server/dev.ts` | Dev server: Vite middleware mode + the Hono app, server rendering like production; its error page (see "Errors in the page"). |
| `web/dev-error-boundary.tsx`, `web/page-error-boundary.tsx` | Catch render errors so the page doesn't blank: in development with the stack, in production with a way back (see "Errors in the page"). |
| `server/start.ts`, `server/production.ts` | The built server (Node), and the app built for production (manifest → assets: each page's styles and the modules it preloads). |
| `web/document.tsx` | The whole HTML document: `<html>`, head, providers. Hydrated as a whole. |
| `web/head.ts` | **Fonts, icons, theme-color and inline head scripts, as data** (see "Fonts"). |
| `web/pages/` | One component per page kind, rendered from its loader's props on both sides; the metadata of pages without a loader of their own (`personvern`, `apne-data`, `not-found`) is in `server/pages.tsx`, so each page module exports only its component and stays a Fast Refresh boundary. |
| `web/entry-client.tsx` | Hydrates the document with the data the server sent. |
| `shims/next/` | Stand-ins for the `next/*` modules app/ imports (`link`, `image`, `dynamic`, `navigation`, `headers`, `server`, `og`); `resolve.alias` in vite.config.mts and `paths` in tsconfig.json point `next/*` here. |
| `scripts/compare-stacks.ts` | Diffs two running servers path by path: status, headers, head tags, bodies (production, still on Next until this branch lands, against a local build). |

## Decisions

- **No component diffs while `industrial-redesign` is open.** `app/components/**`
  and `app/lib/**` keep their `next/link`, `next/image`, `next/dynamic` and
  `next/navigation` imports; Vite resolves them to `shims/next/` through
  `resolve.alias`. The redesign branch restyles 15 of those components, and
  whichever branch reaches `main` second absorbs the other: keep the overlap
  tiny. Rewriting the imports is the sweep after both meet (below).
- **tsconfig `paths` maps `next/*` to the shims** (since stage 5; while Next
  still built, its bundler would have followed them too). TypeScript reads
  the shims' own types, so a prop the shim doesn't take fails typecheck.
  New code outside app/ imports the shims by path.
- **Linting without eslint-config-next**: eslint.config.mjs sets what its
  core-web-vitals and typescript configs set (typescript-eslint, react,
  react-hooks, the jsx-a11y rules it turned on) without Next's own rules.
  `image-gallery.tsx` and `share-image.tsx` still name
  `@next/next/no-img-element` in comments, so a rule of that name stands in,
  doing nothing, for those two files until the sweep.
- **Route handlers export methods only.** Next's segment config (`dynamic`,
  `runtime`, `maxDuration`) is gone: every response is dynamic, the
  function runs on Node, and vercel.json gives it 300 s (for
  `/api/osm-candidates`, which reads Overpass).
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
  covers `htmlLimitedBots`' intent). The page's data goes along as plain
  JSON in `<script type="application/json" id="page-data">` (parsed faster
  than an object literal; `<` and U+2028/2029 escaped), then the entry as a
  module script, both added before `</body>` once the page has rendered.
  JSON has no dates: the only ones a page sends are the user's `createdAt`
  and `updatedAt` (better-auth's, in `root.user` and `/konto`'s props), and
  web/entry-client.tsx makes those dates again. The explorer's data holds
  every project in its list form, and on `/prosjekt/<slug>` that project's
  full record too (`records`; see `app/lib/list-project.ts`). A loader that adds another
  Date sends a string. The data leaves out the page's assets: `Preloads`
  (web/document.tsx) runs on the server only, as the tags are in the HTML
  by the time the page hydrates.
- **Phones' drawers render on the server too.** The drawers (drawer.tsx,
  in-house since Base UI's left) render in place in `SheetLayer`, not
  through a portal, so the server renders the list's drawer and an open
  panel's and the browser hydrates them; one open as it mounts stands where
  it is. A drawer is placed at its snap point by measuring it, so until it
  has, the list's sits at the offset its first snap point gives
  (`--drawer-initial-offset`).
- **Preloads**: the page's stylesheets as `preinit` (they block its paint);
  its modules as `modulepreload`; the code it loads once it runs (`later`
  in server/production.ts: the map on the explorer and embeds, MapLibre
  and all) as plain `preload`s, script and style, anonymous as
  modules and Vite's stylesheet loader ask for them. Not `modulepreload`
  for those: Chrome compiles a modulepreload as it arrives, which held up
  hydration; and not `preinit` for the stylesheets, which would hold up the
  paint. On a project's address `project-post` counts as the page's own
  (`keysOf`): the server draws the project open, so its stylesheet is
  `preinit` with the others (a preload alone left the server's panel
  unstyled until the scripts ran), and the explorer waits for its code
  before hydrating, so it's a `modulepreload`. The entry comes first among
  the modulepreloads, at the usual priority, not the low one React's
  `bootstrapModules` would give it (render.tsx writes the script tag itself,
  at the end of the body, which finds the preloaded module rather than
  fetching it again). Left to its script tag, it came in after the page's
  other chunks and held up hydration; the load event waited on it, which
  had hidden that specs typed and clicked before the page was live. They
  now wait for the ready sign: the document's own effect sets
  `data-hydrated` on `<html>` once it has hydrated (web/document.tsx), and
  `test` from tests/support.ts makes `goto`, `reload`, `goBack` and
  `goForward` return once it's there.
- **Caching.** Pages are `private, no-cache`: browsers check before showing
  one again, shared caches keep none, and the back/forward cache still
  works (`no-store` turned it off). Vercel's CDN keeps a function's
  response only with `s-maxage`: share images (a year when versioned, five
  minutes otherwise), the site's share image (a day), sitemap and robots
  (an hour, then stale while revalidating), public uploads (a year), OSM
  lines (an hour), the open data and Markdown (five minutes), and the
  embeds (five minutes, an hour stale; a loader's `cacheControl`). Embeds
  render signed out (`signedOut` in `pageRoutes`, `signedOutRoot()`): other
  sites' frames get no cookies of Planfri's, so reading the session or the
  theme cookie would only make the shared copy depend on who asked first.
- **Not found, cheaply**: `/api/*` paths no handler took answer a JSON 404,
  and paths that name a file or a dot-folder (`/wp-login.php`, `/.env`)
  outside the explorer's own a plain one, before the explorer's not-found
  page, which reads every project.
- **One server bundle.** The server build bundles its dependencies
  (`ssr.resolve.noExternal: true`), except native packages, which load
  their binaries by platform (`sharp`, `@libsql/client`, `libsql`,
  `@resvg/resvg-js`). (Leaflet, which read `window` as it loaded, was
  left out too while the map used it.)
  Loading `dist/server/app.mjs` went from 1,007 files in about 1 s to
  under 200 in about 0.3 s, a cold start's worth; the build takes 2 s more.
  Only the build: the dev server's module runner can't run CommonJS, so it
  loads dependencies from node_modules. On Vercel the function's file trace
  finds the external packages' JS; vercel.json's `includeFiles` adds the
  linux-x64-gnu binaries their loaders pick by name at run time (Vercel's
  runtime is glibc), and `excludeFiles` drops the musl ones the trace finds
  through literal requires (resvg's, sharp's): 73 MB of files → 50 MB.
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
  `get-img-props.js` writes, with the widths main's next.config.ts gave
  (96 and 256, 640, 1080 and 1920) and quality 75 only, as Next 16, for the props the app passes: a string `src`, numeric `width` and
  `height`, `fill`, `sizes`, `loading`, `unoptimized` (no `priority`,
  `placeholder` or imported images).
- **After a deploy**: a page left open asks for chunks that are gone (and a
  phone's network can drop as it asks). The part that needed one throws as
  it renders, and the page's error boundary (`web/page-error-boundary.tsx`)
  loads the page again, once a minute at most and only online
  (`app/lib/page-errors.ts`); a press that waited on one (a project, an
  entry) loads where it was headed. Not from `vite:preloadError`: kept
  from its default, Vite's loader resolves the part as `undefined`, which
  React failed on as it rendered, with no boundary to catch it, so the
  whole document went blank before the reload came; and the idle preloads
  reloaded the page under the reader. A failed load is forgotten
  (`lazyPart`, `loadPost`), so the next asks again. Vercel Skew Protection
  is not used: outside Next it needs the deployment id sent by hand on
  every asset request, and a reload is enough for this site.

## Next → replacement

| Next.js | Replacement |
| --- | --- |
| `app/**/route.ts` handlers | Mounted as they are by `server/routes.ts` (`params` a Promise, values still percent-encoded as Next leaves them; HEAD falls back to GET; 405 with `Allow`). |
| Pages, layouts, `generateMetadata` | A loader in `server/pages.tsx` + a component in `web/pages/`; metadata as `Metadata` objects (`server/metadata.ts`, Next's type cut to the fields used), merged over the root's key by key, as Next. |
| `PageProps`, `RouteContext` (typed-route globals), `next typegen` | Gone; route handlers type `params` themselves. `bun run typecheck` is TypeScript 7 (`typescript-7`, the native compiler) with `--noEmit`; `typescript` (5) stays for typescript-eslint, which needs its JS API. |
| eslint-config-next | Its plugins, configured in eslint.config.mjs (see Decisions). |
| postcss.config.mjs (`@tailwindcss/postcss`) | `@tailwindcss/vite`; the CSS is byte for byte the same without it. |
| `not-found.tsx`, `notFound()`, `redirect()` | `shims/next/navigation.tsx` throws a `NavigationSignal`; `server/app.ts` answers 404 with the not-found page (in the explorer's layout on its paths) or 307. |
| `proxy.ts` | Hono: Markdown negotiation for `/prosjekt/:id`; the comment list comes from the path in the explorer's loader (`commentListHeader` and `parseCommentList` are gone). |
| `next.config.ts` headers | Hono middleware (frame-ancestors, `/embed`, `/transit`); vercel.json for static files. Trailing slashes redirect (308). |
| `next start` compression | Vercel compresses; `server/start.ts` gzips locally, but not responses with an ETag (it would weaken them, and `conditionalJson` and `taggedJson` compare exactly). |
| `next/font` | `web/head.ts`: @font-face from data, preloads in the `Link` header; the woff2 files Next downloaded are in `web/fonts/`. |
| `next/image` | `shims/next/image.tsx` (`data-nimg`, srcset, sizes, preload as Next). |
| `next/link` | A plain `<a>` with a string `href` (links that navigate in place already prevent the default). |
| `next/dynamic` | `React.lazy` + Suspense; `ssr: false` renders `loading` until mounted. |
| `next/navigation` hooks | `usePathname`/`useSearchParams` from the server's URL, then `location`; `useRouter` navigates the document. |
| `next/headers` | `headers()`/`cookies()` on the request context; `cookies().set()` adds Set-Cookie. |
| `next/server` `after()` | `waitUntil` from `@vercel/functions` (keeps the function alive on Vercel; runs on its own elsewhere). |
| `next/server` `userAgent` | `server/user-agent.ts`: phones, not tablets, for `mobileHint`. |
| `react` `cache()` | Outside React Server Components it's a passthrough. server/pages.tsx reads the session through `perRequest()` (server/context.ts), once per request for the root and the page; loaders otherwise read what they need once. The root's reads run alongside the page's loader. |
| `next/og` | `shims/next/og.ts` (Satori + resvg, rendering off the main thread; `renderPixels` gives the RGBA pixels, which share-image.tsx encodes as JPEG). |
| `app/favicon.ico`, `app/icon.svg` | Emitted to the client root by the Vite plugin, linked from `web/head.ts`. |
| `robots.ts`, `sitemap.ts` | Serialized as Next does in `server/metadata-routes.ts`, which types them. |
| `NEXT_PUBLIC_*` | Vite `define`, from the build's environment. |
| `.env*`, `@next/env` | Bun loads them in dev; `server/load-env.ts` reads them as `@next/env` did, for `server/start.ts`, drizzle.config.ts and the db scripts. |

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
- [x] **4. Vercel.** `api/server.ts` and `vercel.json` (images, headers,
  rewrites, region, function files) are in, and the preview of 7d96d63
  built and deployed, but every request failed with
  `FUNCTION_INVOCATION_FAILED` (the function loaded as CommonJS; fixed with
  `api/package.json`, checked by building it with Vercel's own `@vercel/node`
  builder and serving pages from it on Node 22.11 and 24). The preview of
  aa2536e checked out. Sign-in can't be tried on a preview (previews are
  browse-only, docs/google-auth.md): check it on production after the
  merge.
- [x] **5. Remove Next.** `next`, `@next/env`, `eslint-config-next`,
  `@tailwindcss/postcss` and postcss.config.mjs, next.config.ts, proxy.ts,
  app/layout.tsx and the page files (the not-found, privacy and open-data
  pages moved to `web/pages/` with their metadata), the typed-route globals,
  `next typegen`, the route handlers' segment config, `STACK=next`, the
  AGENTS.md block `next dev` wrote; tsconfig `paths` for `next/*`;
  `Metadata` from `server/metadata.ts`.

## Running it

```sh
bun dev                           # dev server (server/dev.ts), server-rendered, on :3000
bun run build                     # dist/client + dist/server, about 4 s
bun run start                     # node dist/server/start.mjs (PORT, HOSTNAME)
bun run test …                    # the specs against the Vite build (dist-test/)
bun scripts/compare-stacks.ts https://<production> http://127.0.0.1:<port>
```

## Merging branches from before the move

`main` ran Next.js until `vite-migration` merged. A branch made before then
(`industrial-redesign`) conflicts where it changed files deleted here:
resolve each by deleting the file, after carrying the change to where the
table says (`git log <merge-base>..<branch> -- <file>` shows what changed).

| Deleted | Its change goes to |
| --- | --- |
| `next.config.ts` (headers, `images`) | `server/app.ts` and `vercel.json`; image widths and cache time to `shims/next/image.tsx` (`deviceSizes`, `imageSizes`, `imageMaxAge`) and `vercel.json` (`images.sizes`, `minimumCacheTTL`). |
| `app/layout.tsx` (fonts, head scripts, viewport, providers) | `web/head.ts`, `web/document.tsx`, `loadRoot`/`rootMetadata` in `server/pages.tsx` |
| `app/(explore)/layout.tsx`, `[[...path]]/page.tsx`, `proxy.ts` | `server/pages.tsx` (`explorerPage`), `web/pages/explore.tsx`, `server/app.ts` |
| `app/sted/[slug]`, `app/kategori/[slug]` | `server/pages.tsx` (`place`, `category`), `web/pages/collection.tsx` |
| `app/logg-inn`, `app/konto`, `app/velkommen` | `server/pages.tsx`, `web/pages/logg-inn.tsx`, `web/pages/konto.tsx` |
| `app/embed`, `app/embed/prosjekt/[id]` | `server/pages.tsx`, `web/pages/embed.tsx` |
| `app/apne-data/page.tsx`, `app/personvern/page.tsx`, `app/not-found.tsx` | `web/pages/apne-data.tsx`, `web/pages/personvern.tsx`, `web/pages/not-found.tsx` |
| a new `page.tsx` or `layout.tsx` | a loader in `server/pages.tsx` and a component in `web/pages/` (`web/pages/index.ts` names it) |
| a route handler's `dynamic`, `runtime` or `maxDuration` | nothing, or vercel.json's `functions` |

## Fonts

`web/head.ts` holds the fonts as data: each family's files (in `web/fonts/`)
and unicode ranges, its CSS variable, its fallback metrics and which file is
preloaded. The @font-face rules, the variables Tailwind reads
(`--font-plex-sans`, `--font-geist-mono`) and the `Link` header's preloads
all come from it. A file may name its own weight and leave out a unicode
range.

Only the weights the site sets are shipped: Plex Sans 400 to 600. Its files
are variable, Google's subsets cut to 400–600 by `bun scripts/fonts.ts`
(fontTools' instancer, in place; the Latin subset 40 → 30 KB); a weight
outside that range would be faked by the browser. Taking a new weight in
means the full files from Google and the script rerun with a wider range,
and its entry in `head.ts`. Geist Mono (raw input and suggestion diffs) is
variable and loads only where it's used.

## Errors in the page

An error thrown while rendering, or in an effect, past every error
boundary unmounts the whole document, as it is one React root: the page
goes blank until it is reloaded. In production `web/page-error-boundary.tsx`
stands around the page and around everything in `<body>`: it loads the
page again for code that failed to load, and otherwise says something went
wrong, with a button to reload. React's errors (caught, uncaught and
hydration mismatches it rendered over) go to `/api/client-errors`, which
logs them (`Client error` in the function's log), a few per page at most.

Next's dev server kept a page up through a passing error; without help, a
Vite page goes blank. Three things keep it up while an edit is half done:

- **Error boundaries** (`web/dev-error-boundary.tsx`, development only)
  around the page and around everything in `<body>`. Without one, an error
  thrown while rendering, or in an effect, unmounts the whole document,
  which only a reload brings back. Hot updates that cascade through modules
  exporting more than components (a context with its hooks, as
  community-provider) re-render between batches, and a half-updated tree
  can throw for a moment ("useCommunity requires CommunityProvider"). Fast
  Refresh retries a boundary that caught an error on the next update, so
  the page comes back by itself.
- **The server's error page** (`server/dev.ts`): a page that fails on the
  server (a module that doesn't parse, a render that throws) shows its
  stack, and loads again after the next edit to a code file
  (`planfri:edit` over Vite's socket). Other requests get the stack as text.
- Vite's own overlay for modules the browser can't load; it closes when they
  load again.

ProjectMap's controller measures whichever map is current, as Fast Refresh
remakes the map and the explorer still holds the old controller until
onReady.

## Known gaps

- Links outside the explorer load their page instead of Next's client-side
  fetch; going back reloads the explorer from its URL.
- In dev, stylesheets of components loaded later (`dynamic()`) arrive with
  their code, as in production.
- The 404 page is rendered on the server; Next sent an error shell and drew
  it on the client. Same title and tags, same page once loaded.
- Under Next, the URL kept the view an entry was opened on for up to 2 s
  after a step (`whenNextSettled`); specs polling the URL could pass on
  that before the map settled. Without it they see where the map lands:
  explorer.spec.ts's "flies back out on closing" found the map coming back
  a fraction of a pixel off on both stacks (`boundsAbove` read Leaflet's
  rounded pixel grid; fixed in stage 5).
- suggestions.spec.ts's Ettersyn spec asked for any button named
  /Ettersyn/, which its own project's row ("Ettersynsprosjekt …") matches
  once the list has loaded; under Next it hadn't yet. It asks for the tab
  (/^Ettersyn/) now.
- Specs that fail in a full run but pass alone (shared test data and load;
  the Next baseline had 11 such failures, the Vite build 7):
  explorer.spec.ts 733, 1733, 2492, 2512, 3115 and 3751 (line numbers as of
  stage 3); open-data.spec.ts 21 and transit.spec.ts 984 also, now and then.
  transit.spec.ts 824 fails at some times of day, under Next too.
- The client build's first load is a few chunks, named in vite.config.mts
  (`chunkGroups`) by what statically reaches each module: `react`, `core`
  (the entry's), `shared` (the explorer's and another page's), `explore`,
  and for the lazy parts the server may draw at once, `post`, `entries`
  and `post-entries`; what only other lazy code reaches is left to
  Rolldown. The explorer's first load went from 84 files (291 KB gzipped)
  to 7 (235 KB). Rolldown's own split had left a chunk for each set of
  lazy modules sharing a module, down to single icons. Two things it
  needs: lucide-react imported icon by icon (`lucideIcons`), as its index
  imports every icon and would put all of them in the first load; and
  explorer.tsx and what imports it out of `explore`, as explorer.tsx waits
  for a lazy part at its top level and the part imports `explore`, which
  would deadlock. Tried and dropped: `entriesAware` on `shared` (17 files
  and more bytes on `/`, 6 KB less on the small pages). An open project
  (project-post, with the discussion, relations and project-edit) loads
  apart, as do the editor's fields (project-fields, with image-picker),
  Better Auth's client, entries and Lesemodus (entry-parts.ts), the
  search's results, the alerts' inbox, a gallery's lightbox, the
  username prompt, the user list and the map's menu. On a project's URL,
  an entry's or in Lesemodus the server links the part's stylesheet and
  modulepreloads its code as the page's own (`keysOf`), and explorer.tsx
  waits for it at the top level (a top-level `await`, in the browser on
  those pages only; `lazyPart` in lazy-part.tsx), so the page hydrates
  what the server drew in place rather than rendering it again.

## After both branches meet (the sweep)

`industrial-redesign`'s UX is on `main` now (ported without its look), so:

1. Replace `next/link` with `<a>`, `next/image` with a local `Image`
   (`shims/next/image.tsx` moved to `app/components/image.tsx`),
   `next/dynamic` with `React.lazy`, `next/navigation` with the local
   module, in `app/components/**` and `app/lib/**`.
2. Delete the aliases from `vite.config.mts` and the `next/*` tsconfig paths.
3. Drop the `@next/next/no-img-element` comments in `image-gallery.tsx` and
   `share-image.tsx`, and the rule standing in for it in eslint.config.mjs.
4. Retire what only Next needed: `whenNextSettled` (app/lib/explore-history.ts)
   and its `__NA` handling, and the comments in app/ that still speak of
   Next (explorer.tsx, use-document-title.ts, transit-style.ts,
   theme-toggle.tsx, globals.css, db/client.ts, server/dev-login.ts).
