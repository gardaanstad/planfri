import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";

import { BrandMark } from "./brand-mark";
import { cx } from "../lib/cn";

/**
 * A short form of its own (Logg inn, Innstillinger), a card on the canvas.
 * Back and the mark stand on a card in the top left corner, bordered and
 * shadowed as the map's controls are, as the explorer's are with its list
 * collapsed. Pages to read are set in `PageShell`.
 */
export default function AuthShell({
  children,
  back = "/",
}: {
  children: ReactNode;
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
      <main className="flex flex-1 px-4 pt-16 pb-8 sm:px-10 sm:py-16">
        <div className="mx-auto my-auto w-full max-w-110">
          <div className="rounded-panel border border-border bg-surface p-6 shadow-card sm:p-8">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
