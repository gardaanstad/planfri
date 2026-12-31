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
import { earlyScript } from "../app/lib/early";
import { requestContext } from "./context";
import { metadataTags } from "./metadata";
import { rootMetadata, type PageResult } from "./pages";

/**
 * What decides a page's code besides its kind: whether it opens on a
 * project, or draws entries (on an entry's address, or in Lesemodus), a
 * phone's drawers, or the bars and menus about the map (bars-part.tsx).
 */
export type PageContext = { project?: boolean; entries?: boolean; phone?: boolean; bars?: boolean };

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
  /** Code the page loads once it runs (the map): its scripts and stylesheets, fetched early, and what it reads first (`fetches`, app/lib/early.ts; from another site, `preloads`). */
  later: (page: PageName, context: PageContext) => { scripts: string[]; styles: string[]; fetches?: string[]; preloads?: string[] };
  /** Code for what's pressed first, which the page asks for a turn at a time once its map is up (`fetchCode` in explorer.tsx). */
  ahead?: (page: PageName, context: PageContext) => string[][];
};

/**
 * The page's data as JSON for a `<script type="application/json">`: no `<`
 * (so no `</script>`), nor U+2028/2029. Dates go as ISO strings; the client
 * makes the few it knows of dates again (web/entry-client.tsx).
 */
export function serializeData(data: unknown) {
  let json = JSON.stringify(data);
  // Plain replaces, each skipped where there's nothing to replace: a regex
  // with a callback was a tenth of a page's time.
  if (json.includes("<")) json = json.replaceAll("<", "\\u003c");
  if (json.includes("\u2028")) json = json.replaceAll("\u2028", "\\u2028");
  if (json.includes("\u2029")) json = json.replaceAll("\u2029", "\\u2029");
  return json;
}

/**
 * Pages are the viewer's own: browsers check before showing one again, and
 * no shared cache keeps one (not `no-store`, which kept pages out of the
 * back/forward cache).
 */
const pageCacheControl = "private, no-cache";

/**
 * A page's response headers, as `renderPage` sends them: also what
 * server/early.ts sends before the page is read.
 */
export function pageHeaders(
  result: Pick<PageResult, "cacheControl" | "vary" | "edgeHeaders"> = {},
  link = fontPreloadHeader,
) {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": result.cacheControl ?? pageCacheControl,
    ...(result.vary && { Vary: result.vary }),
    ...result.edgeHeaders,
    Link: link,
  };
}

/** How React's document ends, whatever the page: `</body></html>`. */
const tail = new TextEncoder().encode("</body></html>");

/**
 * React's bytes as they come, with `extra` written before the document's
 * closing tags: the last few bytes are held back until the stream ends, and
 * nothing is decoded or encoded again.
 */
function beforeTail(extra: Uint8Array) {
  let held = new Uint8Array(0);
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (chunk.length >= tail.length) {
        if (held.length) controller.enqueue(held);
        controller.enqueue(chunk.subarray(0, chunk.length - tail.length));
        held = chunk.slice(chunk.length - tail.length);
      } else {
        const joined = new Uint8Array(held.length + chunk.length);
        joined.set(held);
        joined.set(chunk, held.length);
        const cut = Math.max(0, joined.length - tail.length);
        if (cut) controller.enqueue(joined.subarray(0, cut));
        held = joined.slice(cut);
      }
    },
    flush(controller) {
      const ends = held.length === tail.length && held.every((byte, i) => byte === tail[i]);
      // Should React's tail ever differ, the scripts go after the document.
      if (!ends) controller.enqueue(held);
      controller.enqueue(extra);
      if (ends) controller.enqueue(held);
    },
  });
}

/** Where a page's head script goes: after the viewport, before anything React writes. */
const viewportTag = new TextEncoder().encode('<meta name="viewport" content="width=device-width, initial-scale=1"/>');

/** Where `part` first starts in `bytes`, or -1. */
function indexOf(bytes: Uint8Array, part: Uint8Array) {
  search: for (let at = 0; at <= bytes.length - part.length; at++) {
    for (let i = 0; i < part.length; i++) if (bytes[at + i] !== part[i]) continue search;
    return at;
  }
  return -1;
}

/**
 * React's bytes with `extra` written right after the head's viewport tag,
 * before the stylesheets React writes next: a script there runs as soon as
 * it comes, where one after a stylesheet waits for it. The head is in
 * React's first bytes; should the tag not be there, nothing is added.
 */
function afterViewport(extra: Uint8Array) {
  let seen = new Uint8Array(0);
  let done = false;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (done) return controller.enqueue(chunk);
      const joined = new Uint8Array(seen.length + chunk.length);
      joined.set(seen);
      joined.set(chunk, seen.length);
      seen = joined;
      const at = indexOf(seen, viewportTag);
      if (at < 0 && seen.length < 4096) return;
      done = true;
      if (at < 0) {
        console.warn("No viewport tag in the head: its script is left out.");
        return controller.enqueue(seen);
      }
      const end = at + viewportTag.length;
      controller.enqueue(seen.subarray(0, end));
      controller.enqueue(extra);
      controller.enqueue(seen.subarray(end));
    },
    flush(controller) {
      if (!done && seen.length) controller.enqueue(seen);
    },
  });
}

export async function renderPage(result: PageResult, root: RootProps, assets: Assets) {
  const url = new URL(requestContext().request.url);
  // The page's code first: in development, loading it finds its stylesheets.
  const Page = await loadPage(result.page);
  // The explorer opened on a project (`/prosjekt/<slug>`) loads its post first.
  const explore = result.page === "explore";
  const context = {
    project: explore && !!result.props.routeProject,
    entries: explore && (!!entryOfPath(url.pathname) || !!result.props.reading),
    // A phone's drawers, drawn by the server for its user agent.
    phone: explore && !!result.props.mobileHint,
    // A desktop's, and a member's menu.
    bars: explore && (!result.props.mobileHint || !!result.props.member),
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
    ...(result.next && { next: result.next }),
  };
  const later = assets.later(result.page, context);
  const ahead = assets.ahead?.(result.page, context);
  let failed: unknown;
  const stream = await renderToReadableStream(
    <Document
      data={data}
      resources={{
        styles: assets.styles(result.page, context),
        modules: assets.modules(result.page, context),
        later,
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
  const scripts =
    (result.structuredData === undefined
      ? ""
      : `<script type="application/ld+json">${jsonLdText(result.structuredData)}</script>`) +
    `<script type="application/json" id="page-data">${serializeData(data)}</script>` +
    (ahead?.some((turn) => turn.length) ? `<script type="application/json" id="page-ahead">${JSON.stringify(ahead)}</script>` : "") +
    assets.bootstrap.map((src) => `<script type="module" src="${src}" async=""></script>`).join("");
  const body = stream.pipeThrough(beforeTail(new TextEncoder().encode(scripts)));
  const [now, after] = [Object.values(external ?? {}), later.fetches ?? []];
  const head = now.length + after.length > 0 ? `<script>${earlyScript(now, after)}</script>` : "";
  return new Response(head ? body.pipeThrough(afterViewport(new TextEncoder().encode(head))) : body, {
    status: result.status ?? 200,
    headers: pageHeaders(result),
  });
}
