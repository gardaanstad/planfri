import Link from "next/link";
import type { ReactNode } from "react";
import { BrandMark } from "./brand-mark";
import { cx } from "../lib/cn";
import { norwayMapHref } from "../lib/explore-route";
import { mapButton, textLink } from "../lib/ui";
import SiteSearch from "./site-search";

const footer = [
  { href: "/", label: "Forsiden" },
  { href: norwayMapHref, label: "Kart" },
  { href: "/tall", label: "Tall" },
  { href: "/naer-meg", label: "Under bygging nær meg" },
  { href: "/planer", label: "Planer" },
  { href: "/utviklere", label: "Utviklere" },
  { href: "/apne-data", label: "Åpne data" },
  { href: "/personvern", label: "Personvern" },
];

/**
 * A page of its own to read (the front page, Tall, a place's, a
 * developer's), set on the page itself rather than on a card over the
 * canvas: a header with the mark, the search in its middle and the map at
 * its end, the page's column, and a quiet foot of links. `column` is the
 * column's width; `children` fill it. `wide`
 * gives the whole width to what's inside, which sets its own column (the
 * front page).
 */
export default function PageShell({
  children,
  column = "max-w-3xl",
  wide = false,
  mapHref = norwayMapHref,
}: {
  children: ReactNode;
  column?: string;
  wide?: boolean;
  /** Where the header's map button leads: the page's projects, when it has a view of them. */
  mapHref?: string;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-surface text-ink" data-page-shell="">
      <header className="border-b border-border" data-site-header="">
        {/* The mark at the start, the search in the very middle, the map at the end. */}
        <div className="mx-auto grid h-16 max-w-6xl grid-cols-[1fr_minmax(0,28rem)_1fr] items-center gap-6 px-6 max-sm:h-14 max-sm:grid-cols-[1fr_auto] max-sm:px-4">
          <Link
            href="/"
            aria-label="Planfri hjem"
            className="-ml-1 flex min-h-11 items-center gap-2 justify-self-start rounded-lg px-1 text-xl font-bold tracking-[-0.025em] whitespace-nowrap text-ink focus-visible:outline-2 focus-visible:outline-focus"
            data-site-brand=""
          >
            <BrandMark className="size-8 max-sm:size-7" />
            <span>Planfri</span>
          </Link>
          <SiteSearch className="w-full max-sm:hidden" />
          <Link href={mapHref} className={cx(mapButton, "justify-self-end")} data-header-map="">
            Åpne kartet
          </Link>
        </div>
        {/* Phones: the search on a row of its own under the header's. */}
        <div className="px-4 pb-3 sm:hidden">
          <SiteSearch mobile />
        </div>
      </header>
      <main className="flex-1" data-page-main="">
        {wide ? (
          children
        ) : (
          <div className={cx("mx-auto w-full px-6 pt-10 pb-16 max-sm:px-4 max-sm:pt-7", column)}>
            {children}
          </div>
        )}
      </main>
      <footer className="border-t border-border bg-canvas/60" data-site-footer="">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-6 py-6 text-xs text-muted max-sm:px-4">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink-soft">
            <BrandMark className="size-4" />
            Planfri
          </span>
          {footer.map((item) => (
            <Link key={item.href} href={item.href} className={textLink}>
              {item.label}
            </Link>
          ))}
        </div>
      </footer>
    </div>
  );
}
