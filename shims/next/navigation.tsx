/**
 * `next/navigation` without Next.js. The app reads Next's router once
 * (`usePathname`/`useSearchParams` in explorer-shell, for the first render)
 * and pushes once (`useRouter` in data-download); the explorer keeps the
 * address in step itself. On the server the URL comes from `UrlProvider`
 * (web/document.tsx); in the browser, from `location`.
 *
 * `notFound()` and `redirect()` throw what server/pages.tsx turns into the
 * same responses Next gives: the not-found page with 404, or a 307.
 */
import { createContext, use, type ReactNode } from "react";

const UrlContext = createContext<string | null>(null);

export function UrlProvider({ url, children }: { url: string; children: ReactNode }) {
  return <UrlContext value={url}>{children}</UrlContext>;
}

function useUrl() {
  const fromServer = use(UrlContext);
  return new URL(typeof window === "undefined" ? (fromServer ?? "/") : window.location.href, "http://localhost");
}

export function usePathname() {
  return useUrl().pathname;
}

export function useSearchParams() {
  return useUrl().searchParams as URLSearchParams & { readonly size: number };
}

export function useRouter() {
  return {
    push: (href: string) => window.location.assign(href),
    replace: (href: string) => window.location.replace(href),
    refresh: () => window.location.reload(),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    prefetch: () => {},
  };
}

/** What `notFound()` and `redirect()` throw. */
export class NavigationSignal extends Error {
  constructor(
    readonly status: 404 | 307 | 308,
    readonly location?: string,
  ) {
    super(status === 404 ? "NEXT_NOT_FOUND" : `NEXT_REDIRECT ${location}`);
  }
}

export function notFound(): never {
  throw new NavigationSignal(404);
}

export function redirect(href: string): never {
  throw new NavigationSignal(307, href);
}

export function permanentRedirect(href: string): never {
  throw new NavigationSignal(308, href);
}
