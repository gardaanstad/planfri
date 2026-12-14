/**
 * A page's HTML: the whole document (web/document.tsx) with the page in
 * it, its head tags from its metadata, the scripts and styles the browser
 * needs to hydrate it, and the data it hydrates with.
 */
import { renderToReadableStream } from "react-dom/server";
import { Document, type PageData, type RootProps } from "../web/document";
import { fontPreloadHeader } from "../web/head";
import { loadPage, type PageName } from "../web/pages";
import { entryOfPath } from "../app/lib/entries";
import { jsonLdText } from "../app/lib/structured-data";
import { requestContext } from "./context";
import { metadataTags } from "./metadata";
import { rootMetadata, type PageResult } from "./pages";

/**
 * What decides a page's code besides its kind: whether it opens on a
 * project, or draws entries (on an entry's address, or in Lesemodus).
 */
export type PageContext = { project?: boolean; entries?: boolean };

/** Where the browser finds the client's code: the build's manifest, or Vite's dev server. */
export type Assets = {
  /** Module scripts to run, in order. */
  bootstrap: string[];
  /**
   * Stylesheets the page needs before it paints: on a project's address, the
   * project's post too, which the server draws open.
   */
  styles: (page: PageName, context: PageContext) => string[];
  /**
   * The page's own modules, the entry first; on a project's address the
   * project's post too, which the explorer waits for before it hydrates.
   */
  modules: (page: PageName, context: PageContext) => string[];
  /** Code the page loads once it runs (the map): its scripts and stylesheets, fetched early. */
  later: (page: PageName, context: PageContext) => { scripts: string[]; styles: string[]; fetches?: string[] };
};

/**
 * The page's data as JSON for a `<script type="application/json">`: no `<`
 * (so no `</script>`), nor U+2028/2029. Dates go as ISO strings; the client
 * makes the few it knows of dates again (web/entry-client.tsx).
 */
export function serializeData(data: unknown) {
  return JSON.stringify(data).replace(
    /[<\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/**
 * Pages are the viewer's own: browsers check before showing one again, and
 * no shared cache keeps one (not `no-store`, which kept pages out of the
 * back/forward cache).
 */
const pageCacheControl = "private, no-cache";

export async function renderPage(result: PageResult, root: RootProps, assets: Assets) {
  const url = new URL(requestContext().request.url);
  // The page's code first: in development, loading it finds its stylesheets.
  const Page = await loadPage(result.page);
  // The explorer opened on a project (`/prosjekt/<slug>`) loads its post first.
  const explore = result.page === "explore";
  const context = {
    project: explore && !!result.props.routeProject,
    entries: explore && (!!entryOfPath(url.pathname) || !!result.props.reading),
  };
  // Props read from their own address are rendered with, not sent.
  const external = result.external;
  const props = { ...result.props };
  for (const key in external) delete props[key];
  const data: PageData = {
    url: url.pathname + url.search,
    page: result.page,
    props,
    head: metadataTags({ ...rootMetadata(), ...result.metadata }),
    root,
    ...(external && { external }),
  };
  let failed: unknown;
  const stream = await renderToReadableStream(
    <Document
      data={data}
      resources={{
        styles: assets.styles(result.page, context),
        modules: assets.modules(result.page, context),
        later: assets.later(result.page, context),
        data: external && Object.values(external),
      }}
    >
      <Page {...result.props} />
    </Document>,
    {
      onError(error) {
        failed = error;
        console.error(error);
      },
      // Suspense boundaries stay where they are in the HTML, however large:
      // the page goes out whole (below), so React's outlining (a large
      // boundary sent after the rest, moved in by script) gains nothing, and
      // the list's rows (a boundary of their own, see `ListRows`) would be
      // parsed last and moved into place before they could paint.
      progressiveChunkSize: Infinity,
    },
  );
  // The whole page at once, as link previewers and search engines want it.
  await stream.allReady;
  if (failed && !result.status) console.error(`Rendered ${url.pathname} with errors.`);
  // The data, then the scripts, at the end of <body>, as React's
  // `bootstrapModules` writes them (`async`): the data must come first, and
  // React writes its scripts before anything added here. The parser has the
  // data by the time it finds the script. Before them, what machines read
  // of the page (`PageResult.structuredData`), outside its tree.
  const html = await new Response(stream).text();
  const end = html.lastIndexOf("</body>");
  const scripts =
    (result.structuredData === undefined
      ? ""
      : `<script type="application/ld+json">${jsonLdText(result.structuredData)}</script>`) +
    `<script type="application/json" id="page-data">${serializeData(data)}</script>` +
    assets.bootstrap.map((src) => `<script type="module" src="${src}" async=""></script>`).join("");
  return new Response(html.slice(0, end) + scripts + html.slice(end), {
    status: result.status ?? 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": result.cacheControl ?? pageCacheControl,
      Link: fontPreloadHeader,
    },
  });
}
