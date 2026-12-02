/**
 * `next/link` without Next.js: a plain `<a>`. The explorer routes itself
 * (pushState/popstate) and its links' onClick handlers prevent the default
 * where they navigate in place; every other link loads its page, where
 * Next would have fetched it client-side. Hrefs are strings (no URL
 * objects); Next's own props are dropped.
 */
import type { AnchorHTMLAttributes, Ref } from "react";

export type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  prefetch?: boolean | "auto" | null;
  scroll?: boolean;
  replace?: boolean;
  ref?: Ref<HTMLAnchorElement>;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Next's own props, dropped
export default function Link({ prefetch, scroll, replace, href, ...rest }: LinkProps) {
  return <a {...rest} href={href} />;
}
