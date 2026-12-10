import Link from "next/link";
import type { CSSProperties } from "react";
import { cx } from "../lib/cn";
import { type Status, statuses } from "../lib/data";
import { statusBarSegment, statusTone } from "../lib/ui";

export type StatusShare = { status: Status; count: number; href: string };

/**
 * What's being built and what it costs, in one line, over every project
 * split by where it stands: a bar of the statuses' colours, each as wide as
 * its share, a 2px gap between, each pressed for those projects on the
 * map; under it each named with how many. The bar grows in from the left
 * as the page opens, its parts one after another (none with reduced
 * motion).
 */
export default function StatusBar({
  building,
  shares,
  opening,
}: {
  /** How many are being built, and what they're budgeted at ("211 mrd. kr"); none without any. */
  building: { count: number; budget?: string };
  shares: StatusShare[];
  /** How many open this year, and where they're listed. */
  opening?: { count: number; href: string };
}) {
  const total = shares.reduce((sum, share) => sum + share.count, 0) || 1;
  const shown = shares.filter((share) => share.count > 0);
  return (
    <div data-front-status="">
      <p className="text-title text-pretty text-ink-soft" data-front-building="">
        <span className="font-semibold text-ink tabular-nums">{building.count}</span>{" "}
        {building.count === 1 ? "prosjekt bygges" : "prosjekter bygges"}
        {building.budget && (
          <>
            {" "}
            for <span className="font-semibold whitespace-nowrap text-ink tabular-nums">{building.budget}</span>
          </>
        )}
        {opening && opening.count > 0 && (
          <>
            {", "}
            <Link
              href={opening.href}
              className="whitespace-nowrap underline decoration-ink/25 underline-offset-4 hover:decoration-current"
            >
              <span className="tabular-nums">{opening.count}</span> åpner i år
            </Link>
          </>
        )}
      </p>
      <div className="mt-5 flex h-2.5 gap-0.5" role="img" aria-label={shown.map((share) => `${share.count} ${statuses[share.status].label.toLocaleLowerCase("nb")}`).join(", ")}>
        {shown.map((share, index) => (
          <Link
            key={share.status}
            href={share.href}
            tabIndex={-1}
            aria-hidden="true"
            className={cx(statusBarSegment, statusTone[share.status].dot)}
            style={{ flexGrow: share.count, "--delay": `${index * 90}ms` } as CSSProperties}
            data-status-segment={share.status}
          />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-ink-soft">
        {shown.map((share) => (
          <li key={share.status}>
            <Link href={share.href} className="inline-flex min-h-8 items-center gap-1.5 hover:text-ink" data-status-share={share.status}>
              <i className={cx("size-2 shrink-0 rounded-full", statusTone[share.status].dot)} aria-hidden="true" />
              <span>
                <span className="font-medium text-ink tabular-nums">{share.count}</span>{" "}
                {statuses[share.status].label.toLocaleLowerCase("nb")}
              </span>
              <span className="sr-only">, {Math.round((share.count / total) * 100)} %</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
