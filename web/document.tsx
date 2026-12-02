/**
 * The whole HTML document: <html>, the head
 * (web/head.ts and the page's own tags) and the providers every page sits
 * in. Rendered on the server (server/render.tsx) and hydrated as a whole in
 * the browser (web/entry-client.tsx).
 */
import type { ComponentProps, ReactNode } from "react";
import { preinit, preloadModule } from "react-dom";
import { AuthProvider } from "../app/components/auth-provider";
import TooltipLayer from "../app/components/tooltip-layer";
import { Toaster } from "../app/components/toast";
import PressLayer from "../app/components/press-layer";
import { ThemeColorSync } from "../app/components/theme-toggle";
import type { Theme } from "../app/lib/theme";
import { UrlProvider } from "../shims/next/navigation";
import { DevErrorBoundary } from "./dev-error-boundary";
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
};

/** Everything a page renders from, sent along as JSON to hydrate with. */
export type PageData = {
  url: string;
  page: PageName;
  props: Record<string, unknown>;
  head: HeadTag[];
  root: RootProps;
  /** The page's stylesheets and the modules worth fetching early. */
  assets: { styles: string[]; modules: string[] };
};

/** Asks for the page's styles and code early, in the head (React hoists them). */
function Resources({ styles, modules }: PageData["assets"]) {
  for (const href of styles) preinit(href, { as: "style", precedence: "default" });
  for (const href of modules) preloadModule(href);
  return null;
}

export function Document({ data, children }: { data: PageData; children: ReactNode }) {
  const { root } = data;
  return (
    <html
      lang="nb"
      data-theme={root.theme}
      className="h-full bg-canvas font-sans text-ink antialiased"
      // The scripts in the head set a variable and an attribute on it before hydration.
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
        <DevErrorBoundary>
          <UrlProvider url={data.url}>
            <AuthProvider
              initialUser={root.user}
              isModerator={root.isModerator}
              initialMemberView={root.memberView}
              googleEnabled={root.googleEnabled}
              devLogin={root.devLogin}
            >
              <DevErrorBoundary>{children}</DevErrorBoundary>
            </AuthProvider>
            <Resources {...data.assets} />
            <TooltipLayer />
            <Toaster />
            <PressLayer />
            <ThemeColorSync />
          </UrlProvider>
        </DevErrorBoundary>
      </body>
    </html>
  );
}
