import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

import { BrandMark } from "./brand-mark";
import { cn } from "../lib/cn";

/**
 * A page of its own (Logg inn, Åpne data, a place's or a category's page),
 * drawn as a sheet: the explorer's title block across the top, ruled off in
 * ink, back in a cell of its own, then the mark and name; the page itself a
 * sheet of paper framed in ink on the canvas.
 */
export default function AuthShell({
  children,
  back = "/",
  wide = false,
}: {
  children: ReactNode;
  /** A page to read, such as Åpne data, rather than a short form. */
  wide?: boolean;
  /** Where the back link leads; `null` leaves it out. */
  back?: string | null;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="sticky top-0 z-10 flex h-16 shrink-0 items-stretch border-b border-ink bg-surface max-md:h-14">
        {back !== null && (
          <Link
            href={back}
            aria-label="Tilbake"
            className={cn(
              "flex shrink-0 items-center gap-2 border-r border-ink px-4.5 text-ui font-medium text-ink",
              "hover:bg-surface-muted pointer-coarse:active:bg-surface-muted",
              "max-sm:w-14 max-sm:justify-center max-sm:px-0",
            )}
          >
            <ArrowLeft size={20} aria-hidden="true" />
            <span className="max-sm:hidden">Tilbake</span>
          </Link>
        )}
        {/* The mark and name as the explorer's header sets them. */}
        <Link
          href="/"
          aria-label="Planfri hjem"
          className="group flex min-h-11 items-center gap-2 px-6 font-condensed text-xl font-semibold tracking-[0.04em] whitespace-nowrap uppercase text-ink max-md:gap-1.5 max-md:px-4.5"
        >
          <BrandMark className="size-8 max-md:size-6" />
          <span>Planfri</span>
        </Link>
      </header>
      <main className="flex flex-1 px-4 py-8 sm:px-10 sm:py-14">
        <div className={cn("mx-auto w-full", wide ? "max-w-2xl" : "my-auto max-w-110")}>
          <div className="border border-ink bg-surface p-6 shadow-card sm:p-8">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
