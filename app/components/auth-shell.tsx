import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";

import { BrandMark } from "./brand-mark";
import { cx } from "../lib/cn";

/**
 * A page of its own (Logg inn, Åpne data, a place's or a category's page),
 * a card on the canvas. Back and the mark stand on a card in the top left
 * corner, bordered and shadowed as the map's controls are, as the
 * explorer's are with its list collapsed. Where
 * there's room beside a page to read, the card stays put as the page
 * scrolls; elsewhere it scrolls away with the page, over the canvas above
 * the sheet, so it never covers what sticks to the top.
 */
export default function AuthShell({
  children,
  back = "/",
  wide = false,
  column = "max-w-2xl",
}: {
  children: ReactNode;
  /** A page to read, such as Åpne data, rather than a short form. */
  wide?: boolean;
  /** A page to read's width. */
  column?: string;
  /** Where the back link leads; `null` leaves it out. */
  back?: string | null;
}) {
  return (
    <div className="relative flex min-h-dvh flex-col bg-canvas">
      {/* The collapsed explorer's card: its 8px inset and 48px height. */}
      <nav
        aria-label="Planfri"
        className={cx(
          "absolute top-2 left-2 z-30 flex h-12 items-center gap-1.5 rounded-[14px] border border-border bg-surface pr-4 shadow-control",
          back === null ? "pl-[15px]" : "pl-[3px]",
          wide && "xl:fixed",
        )}
        data-shell-card=""
      >
        {back !== null && (
          // Its 44px hit area holds a wash the logo's size, as the
          // explorer's sidebar toggle does.
          <Link
            href={back}
            aria-label="Tilbake"
            data-tooltip="Tilbake"
            className="group/back inline-flex size-11 shrink-0 items-center justify-center text-muted hover:text-ink"
          >
            <span className="inline-flex size-8 items-center justify-center rounded-[calc(2rem*0.23)] group-hover/back:bg-ink/[0.05]">
              <ChevronLeft size={20} aria-hidden="true" />
            </span>
          </Link>
        )}
        {/* The mark and name as the explorer's header sets them. */}
        <Link
          href="/"
          aria-label="Planfri hjem"
          className="group flex min-h-11 items-center gap-2 text-xl font-bold tracking-[-0.025em] whitespace-nowrap text-ink"
        >
          <BrandMark className="size-8" />
          <span>Planfri</span>
        </Link>
      </nav>
      {wide ? (
        // Below the card where it scrolls away; level with it where it
        // stays.
        <main className="flex flex-1 justify-center px-10 pt-16 pb-14 xl:pt-2 max-sm:px-0 max-sm:pb-0">
          <div
            className={cx(
              "w-full rounded-panel border border-border bg-surface px-8 pt-10 pb-10 shadow-card",
              "max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:px-4.5 max-sm:pt-7",
              column,
            )}
          >
            {children}
          </div>
        </main>
      ) : (
        <main className="flex flex-1 px-4 pt-16 pb-8 sm:px-10 sm:py-16">
          <div className="mx-auto my-auto w-full max-w-110">
            <div className="rounded-panel border border-border bg-surface p-6 shadow-card sm:p-8">
              {children}
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
