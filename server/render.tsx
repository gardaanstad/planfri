/**
 * A page's HTML: the whole document (web/document.tsx) with the page in
 * it, its head tags from its metadata, the scripts and styles the browser
 * needs to hydrate it, and the data it hydrates with.
 */
import { renderToReadableStream } from "react-dom/server";
import { Document, type PageData } from "../web/document";
import { fontPreloadHeader } from "../web/head";
import { pages, type PageName } from "../web/pages";
import { requestContext } from "./context";
import { mergeMetadata, metadataTags } from "./metadata";
import { loadRoot, rootMetadata, type PageResult } from "./pages";

/** Where the browser finds the client's code: the build's manifest, or Vite's dev server. */
export type Assets = {
  /** Module scripts to run, in order. */
  bootstrap: string[];
  /** Stylesheets the page needs before it paints. */
  styles: (page: PageName) => string[];
  /** Modules worth fetching early, the page's own among them. */
  modules: (page: PageName) => string[];
};

/** JSON for a <script>: no `</script>`, and dates kept as dates. */
export function serializeData(data: unknown) {
  return JSON.stringify(data, function (key, value) {
    return this[key] instanceof Date ? { $date: value } : value;
  }).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export async function renderPage(result: PageResult, assets: Assets) {
  const { request } = requestContext();
  const url = new URL(request.url);
  // The page's code first: in development, loading it finds its stylesheets.
  const { default: Page } = (await pages[result.page]()) as unknown as {
    default: (props: Record<string, unknown>) => React.ReactNode;
  };
  const root = await loadRoot();
  const data: PageData = {
    url: url.pathname + url.search,
    page: result.page,
    props: result.props,
    head: metadataTags(mergeMetadata(rootMetadata(), result.metadata)),
    root,
    assets: { styles: assets.styles(result.page), modules: assets.modules(result.page) },
  };
  let failed: unknown;
  const stream = await renderToReadableStream(
    <Document data={data}>
      <Page {...result.props} />
    </Document>,
    {
      bootstrapScriptContent: `self.__PAGE__=${serializeData(data)}`,
      bootstrapModules: assets.bootstrap,
      onError(error) {
        failed = error;
        console.error(error);
      },
    },
  );
  // The whole page at once, as link previewers and search engines want it.
  await stream.allReady;
  if (failed && !result.status) console.error(`Rendered ${url.pathname} with errors.`);
  return new Response(stream, {
    status: result.status ?? 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
      Link: fontPreloadHeader,
    },
  });
}
