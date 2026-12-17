/**
 * The whole HTML document: <html>, the head
 * (web/head.ts and the page's own tags) and the providers every page sits
 * in. Rendered on the server (server/render.tsx) and hydrated as a whole in
 * the browser (web/entry-client.tsx).
 */
import { useEffect, type ComponentProps, type ReactNode } from "react";
import { preinit, preload, preloadModule } from "react-dom";
import { AuthProvider } from "../app/components/auth-provider";
import TooltipLayer from "../app/components/tooltip-layer";
import { Toaster } from "../app/components/toast";
import PressLayer from "../app/components/press-layer";
import { ThemeColorSync } from "../app/components/theme-toggle";
import type { Theme } from "../app/lib/theme";
import { UrlProvider } from "../shims/next/navigation";
import { DevErrorBoundary } from "./dev-error-boundary";
import { PageErrorBoundary } from "./page-error-boundary";
import { fontCss, headScripts, icons, viewportMeta } from "./head";
import type { PageName } from "./pages";
import "../app/globals.css";

/** A tag in the page's head: its title, a meta or a link. */
export type HeadTag =
  | { tag: "title"; text: string }
  | { tag: "meta"; attrs: Record<string, string> }
  | { tag: "link"; attrs: Record<string, string> };

/** What the root layout reads per request: the session, theme and member view. */
export type RootProps = {
  user: ComponentProps<typeof AuthProvider>["initialUser"];
  isModerator: boolean;
  memberView: boolean;
  googleEnabled: boolean;
  devLogin: boolean;
  theme: Theme | undefined;
  /** The page everyone shares, kept by the CDN (app/lib/shared-page.ts). */
  shared?: boolean;
};

/** Everything a page renders from, sent along as JSON to hydrate with. */
export type PageData = {
  url: string;
  page: PageName;
  props: Record<string, unknown>;
  head: HeadTag[];
  root: RootProps;
  /**
   * Props read from addresses of their own, by name, before the page
   * hydrates: left out of `props` (server/render.tsx), preloaded from the head.
   */
  external?: Record<string, string>;
};

/** What the server's HTML asks the browser to fetch early (server/render.tsx). */
export type Resources = {
  /** The page's stylesheets, before it paints. */
  styles: string[];
  /** Its own modules, the entry first. */
  modules: string[];
  /** Code it loads once it runs, that code's stylesheets, and data it fetches first. */
  later: { scripts: string[]; styles: string[]; fetches?: string[] };
  /** Data it hydrates with, from addresses of its own (`PageData.external`). */
  data?: string[];
};

/**
 * Asks for the page's styles and code early, in the head (React hoists
 * them). On the server only: the tags are in the HTML by the time the page
 * hydrates, and they render nothing in the tree itself.
 */
function Preloads({ styles, modules, later, data = [] }: Resources) {
  for (const href of styles) preinit(href, { as: "style", precedence: "default" });
  for (const href of modules) preloadModule(href);
  // Fetched as the entry fetches it (web/entry-client.tsx), with its code.
  for (const href of data) preload(href, { as: "fetch", crossOrigin: "anonymous", fetchPriority: "high" });
  // What it loads later is fetched, not compiled: a modulepreload is
  // compiled as it comes in, which held up hydration (the map's MapLibre
  // is large), so the page wasn't live by its load event. Anonymous, as
  // modules and Vite's stylesheet loader ask for them: a preload that
  // differs is fetched again. Stylesheets as preloads, not preinit, so
  // they don't hold up the paint. At low priority: the page's own code
  // comes first.
  const options = { crossOrigin: "anonymous", fetchPriority: "low" } as const;
  for (const href of later.scripts) preload(href, { as: "script", ...options });
  for (const href of later.styles) preload(href, { as: "style", ...options });
  // Data the map reads first. Its own (the baked overview's manifest and
  // glyphs) at low priority: it's read once the map's code runs, and at
  // the usual priority it would go before the map's still's picture
  // (lib/map-still.ts), asked for only once the head's script runs, after
  // every preload here. From another site (MapLibre's tile index), at the
  // usual priority, so the connection is open by the time the map asks
  // for more there.
  for (const href of later.fetches ?? [])
    preload(href, { as: "fetch", crossOrigin: "anonymous", fetchPriority: href.startsWith("/") ? "low" : undefined });
  return null;
}

// An error while rendering shows itself (development) or a way back
// (production) instead of unmounting the whole document.
const ErrorBoundary = import.meta.env.DEV ? DevErrorBoundary : PageErrorBoundary;

export function Document({
  data,
  resources,
  children,
}: {
  data: PageData;
  /** On the server: what the page fetches early. */
  resources?: Resources;
  children: ReactNode;
}) {
  const { root } = data;
  // The ready sign: the page has hydrated and is live, so input from here
  // on reaches React. The document's own effect runs after every other
  // effect in it (an ancestor's after its descendants'). Specs wait for it
  // after a navigation (tests/support.ts).
  useEffect(() => {
    document.documentElement.dataset.hydrated = "";
  }, []);
  return (
    <html
      lang="nb"
      data-theme={root.theme}
      // The page everyone shares: its first script leaves it for the
      // browser's own if the browser's cookies say it has one (web/head.ts).
      data-shared={root.shared ? "" : undefined}
      className="h-full bg-canvas font-sans text-ink antialiased"
      // The scripts in the head set a variable and an attribute on it before
      // hydration; `data-hydrated` comes after.
      suppressHydrationWarning
    >
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style dangerouslySetInnerHTML={{ __html: fontCss }} />
        {viewportMeta.map((attrs, i) => (
          <meta key={`viewport${i}`} {...attrs} />
        ))}
        {data.head.map((tag, i) =>
          tag.tag === "title" ? (
            <title key={i}>{tag.text}</title>
          ) : tag.tag === "meta" ? (
            <meta key={i} {...tag.attrs} />
          ) : (
            <link key={i} {...tag.attrs} />
          ),
        )}
        {icons.map((attrs) => (
          <link key={attrs.href} {...attrs} />
        ))}
        {headScripts.map((script, i) => (
          <script key={`script${i}`} dangerouslySetInnerHTML={{ __html: script }} />
        ))}
      </head>
      <body className="flex min-h-full flex-col bg-canvas text-ink">
        <ErrorBoundary>
          <UrlProvider url={data.url}>
            <AuthProvider
              initialUser={root.user}
              isModerator={root.isModerator}
              initialMemberView={root.memberView}
              googleEnabled={root.googleEnabled}
              devLogin={root.devLogin}
            >
              <ErrorBoundary>{children}</ErrorBoundary>
            </AuthProvider>
            {resources && <Preloads {...resources} />}
            <TooltipLayer />
            <Toaster />
            <PressLayer />
            <ThemeColorSync />
          </UrlProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}
