/**
 * Early headers for pages whose status can't change: the response's
 * headers go out as the request comes in, with a `Link` header naming the
 * page's stylesheets and the font, and the page follows once
 * its data is read and rendered. The browser fetches what the header names
 * while the server works (Chromium acts on a `Link` header as the headers
 * arrive, before the body), rather than after the whole page has come.
 *
 * Cloudflare (Early Hints on, docs/hosting.md) also keeps the `Link`
 * header of the pages it sees and sends it as a 103 to later requests for
 * the same address, before the server has answered: what matters for the
 * pages it doesn't keep (members', and the first after a purge). It takes
 * `rel=preload` and `rel=preconnect` only, which is what this names.
 *
 * Only where the status is known before the data: a page that may be a 404
 * or a redirect can't say 200 first (server/app.ts's `earlyExplorer` says
 * which explorer views can't). A page that fails to render once its
 * headers are out ends cut short, where it would have been a 500.
 */
import { fontPreloadHeader } from "../web/head";
import type { PageName } from "../web/pages";
import type { Assets, PageContext } from "./render";

/**
 * The page's `Link` header: what its first paint waits for, its stylesheets
 * and the font render.tsx names. Not its modules: on a slow phone half a
 * megabyte of them, asked for before the page, took the line from the page
 * itself and put its first paint back by half a second. The page's head
 * names them, as soon as it comes.
 */
export function linkHeader(assets: Assets, page: PageName, context: PageContext = {}) {
  return [...assets.styles(page, context).map((href) => `<${href}>; rel=preload; as=style`), fontPreloadHeader].join(
    ", ",
  );
}

/**
 * A 200 whose headers are sent now and whose body is `render`'s, when it
 * comes. `headers` must be the page's own (`pageHeaders` in render.tsx):
 * only the body is taken from what `render` returns. Should the page turn
 * out not to be there after all (a project deleted elsewhere a moment
 * before), its not-found page follows as a 200; a redirect, which has no
 * page, ends it cut short.
 */
export function earlyPage(headers: Record<string, string>, render: () => Promise<Response>) {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  void (async () => {
    const response = await render();
    if (response.status !== 200) console.warn(`An early page rendered ${response.status}.`);
    if (response.status >= 300 && response.status < 400) throw new Error("An early page redirected.");
    if (response.body) await response.body.pipeTo(writable);
    else await writable.close();
  })().catch((error) => {
    console.error(error);
    writable.abort(error).catch(() => {});
  });
  return new Response(readable, { status: 200, headers });
}
