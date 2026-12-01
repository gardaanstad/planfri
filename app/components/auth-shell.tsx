import Link from "next/link";
import type { ReactNode } from "react";

import BackLink from "./back-link";
import { BrandMark } from "./brand-mark";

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
    <main className="flex min-h-dvh flex-col bg-canvas px-5 py-5 sm:px-10 sm:py-8">
      {back !== null && <BackLink href={back} />}
      <div className={wide ? "m-auto w-full max-w-2xl py-8" : "m-auto w-full max-w-110 py-8"}>
        {/* The mark and name as the explorer's header sets them. */}
        <Link
          href="/"
          aria-label="Planfri hjem"
          className="group mx-auto mb-6 flex min-h-11 w-fit items-center gap-2 rounded-lg font-condensed text-xl font-semibold tracking-[0.04em] whitespace-nowrap uppercase text-ink"
        >
          <BrandMark className="size-8" />
          <span>Planfri</span>
        </Link>
        <div className="rounded-panel border border-ink bg-surface p-6 shadow-card sm:p-8">
          {children}
        </div>
      </div>
    </main>
  );
}
