/**
 * `next/link` without Next.js: a plain `<a>`. The explorer routes itself
 * (pushState/popstate) and its links' onClick handlers prevent the default
 * where they navigate in place; every other link loads its page, where
 * Next would have fetched it client-side.
 */
import type { AnchorHTMLAttributes, Ref } from "react";

type Url = string | { pathname?: string | null; query?: Record<string, string> | string | null; hash?: string | null };

function toHref(href: Url) {
  if (typeof href === "string") return href;
  const query =
    typeof href.query === "string" ? href.query : href.query ? new URLSearchParams(href.query).toString() : "";
  const hash = href.hash ? (href.hash.startsWith("#") ? href.hash : `#${href.hash}`) : "";
  return `${href.pathname ?? ""}${query ? `?${query}` : ""}${hash}`;
}

export type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: Url;
  as?: Url;
  prefetch?: boolean | "auto" | null;
  scroll?: boolean;
  replace?: boolean;
  shallow?: boolean;
  locale?: string | false;
  ref?: Ref<HTMLAnchorElement>;
};

/* eslint-disable @typescript-eslint/no-unused-vars -- Next's own props, dropped */
export default function Link({
  href,
  as,
  prefetch: _prefetch,
  scroll: _scroll,
  replace: _replace,
  shallow: _shallow,
  locale: _locale,
  ref,
  ...rest
}: LinkProps) {
  /* eslint-enable @typescript-eslint/no-unused-vars */
  return <a ref={ref} {...rest} href={toHref(as ?? href)} />;
}
