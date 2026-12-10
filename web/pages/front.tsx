/**
 * The front page (`/`): what Planfri is, with its figures and the map in
 * sight (the whole of it opens it); then single projects (what opens next
 * and this year, what starts soon, overruns), leaving out what's empty, in
 * two thirds, the places, categories and developers with most in the last. The search and the map's button are the header's.
 * server/pages.tsx works it out.
 */
import Link from "next/link";
import type { ComponentProps } from "react";
import { ArrowRight, Map as MapIcon } from "lucide-react";
import { BriefRows, SectionHead } from "../../app/components/brief-list";
import CategoryIcon from "../../app/components/category-icon";
import DeveloperMark from "../../app/components/developer-mark";
import { type FrontMapMark, frontMapCredits, frontMapFiles, frontMapSize } from "../../app/lib/front-map";
import { JsonLd } from "../../app/components/json-ld";
import StatusBar, { type StatusShare } from "../../app/components/status-bar";
import PageShell from "../../app/components/page-shell";
import type { Category, Status } from "../../app/lib/data";
import { type BriefList, type BriefRow, briefLists } from "../../app/lib/front-page";
import { norwayMapHref } from "../../app/lib/explore-route";
import { cx } from "../../app/lib/cn";
import { browseRow, rowWash, statusTone, wrapTitle } from "../../app/lib/ui";

type Tile = { name: string; href: string; count: number };

/** A project's dot on the map's picture, in its status's colour. */
const markFill: Record<Status, string> = {
  proposed: "fill-status-proposed",
  planned: "fill-status-planned",
  construction: "fill-status-construction",
  completed: "fill-status-completed",
};

export type FrontProps = {
  headline: string;
  /** What's being built, with what it costs; every project by where it stands; what opens this year. */
  building: ComponentProps<typeof StatusBar>["building"];
  shares: StatusShare[];
  opening?: { count: number; href: string };
  /** All the projects there are, for the map's way in. */
  count: number;
  /** The projects on the map's picture, clustered. */
  marks: FrontMapMark[];
  /** The next to open: what's being built that's due soonest. */
  spotlight?: BriefRow & { when: string; budget?: string };
  /** Each list's first rows and how many it has in all; only lists with any, most current first. */
  lists: { list: BriefList; rows: BriefRow[]; count: number }[];
  places: Tile[];
  categories: (Tile & { name: Category })[];
  developers: (Tile & { slug: string })[];
  structuredData: unknown;
};

/** A short list of pages of one kind, each with how many projects it has. */
function Browse({
  title,
  href,
  tiles,
  mark,
}: {
  title: string;
  href?: string;
  tiles: Tile[];
  mark: (tile: Tile) => React.ReactNode;
}) {
  const id = `${title.toLocaleLowerCase("nb")}-title`;
  return (
    <section aria-labelledby={id} data-front-browse={title}>
      <SectionHead id={id} title={title} href={href} hrefLabel="Alle" />
      {/* Four on phones, where the three lists stand one under another. */}
      <ul className="mt-1 max-md:[&>li:nth-child(n+5)]:hidden">
        {tiles.map((tile) => (
          <li key={tile.href}>
            <Link href={tile.href} className={cx(browseRow, rowWash, "before:inset-y-0.5")} data-explore-tile={tile.name}>
              <span className="grid size-6 shrink-0 place-items-center text-muted" aria-hidden="true">
                {mark(tile)}
              </span>
              <span className="min-w-0 flex-1 truncate">{tile.name}</span>
              <span className="text-xs text-muted tabular-nums">{tile.count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function FrontPage({
  headline,
  building,
  shares,
  opening,
  count,
  marks,
  spotlight,
  lists,
  places,
  categories,
  developers,
  structuredData,
}: FrontProps) {
  return (
    <PageShell wide>
      <JsonLd data={structuredData} />
      <section className="border-b border-border bg-canvas/60" data-front-hero="">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-6 py-12 max-lg:gap-8 max-sm:px-4 max-sm:py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
          <div className="min-w-0">
            <h1 className="text-hero text-balance text-ink max-sm:text-stat">{headline}</h1>
            <div className="mt-8 max-w-xl">
              <StatusBar building={building} shares={shares} opening={opening} />
            </div>
          </div>
          {/* The map in sight, only to look at: the whole of it opens it. */}
          <Link
            href={norwayMapHref}
            aria-label={`Åpne kartet med ${count} prosjekter`}
            className="group relative block aspect-[4/3] overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            data-front-map=""
          >
            {/* A picture of the map itself, the same for everyone, a static
                file (scripts/front-map.ts); the projects over it as the live
                map clusters them. Its credits are in the picture. */}
            <img
              src={frontMapFiles.light}
              alt=""
              width={frontMapSize.width}
              height={frontMapSize.height}
              className="absolute inset-0 size-full object-cover dark:hidden"
            />
            <img
              src={frontMapFiles.dark}
              alt=""
              width={frontMapSize.width}
              height={frontMapSize.height}
              loading="lazy"
              className="absolute inset-0 hidden size-full object-cover dark:block"
            />
            <svg
              viewBox={`0 0 ${frontMapSize.width} ${frontMapSize.height}`}
              preserveAspectRatio="xMidYMid slice"
              className="absolute inset-0 size-full"
              aria-hidden="true"
              data-front-map-marks=""
            >
              {marks.map((mark) =>
                mark.count === 1 && mark.status ? (
                  <circle
                    key={`${mark.x},${mark.y}`}
                    cx={mark.x}
                    cy={mark.y}
                    r={14}
                    strokeWidth={5}
                    className={cx("stroke-surface", markFill[mark.status])}
                  />
                ) : (
                  <g key={`${mark.x},${mark.y}`}>
                    <circle
                      cx={mark.x}
                      cy={mark.y}
                      r={30 + Math.min(Math.sqrt(mark.count) * 3, 26)}
                      strokeWidth={3}
                      className="fill-surface stroke-border-strong"
                    />
                    <text
                      x={mark.x}
                      y={mark.y}
                      dy="0.35em"
                      textAnchor="middle"
                      className="fill-ink text-[30px] font-semibold"
                    >
                      {mark.count}
                    </text>
                  </g>
                ),
              )}
            </svg>
            {/* The map's credits, over the open sea in the top corner. */}
            <span className="absolute top-2 left-2 max-w-36 rounded-sm bg-surface/70 px-1 text-[9px] leading-3.5 text-muted">
              {frontMapCredits}
            </span>
            <span className="absolute right-3 bottom-3 inline-flex items-center gap-2 rounded-xl border border-border bg-surface/95 px-3.5 py-2 text-sm font-medium text-ink shadow-control group-hover:border-border-strong">
              <MapIcon size={16} aria-hidden="true" className="text-ink-soft" />
              {count} prosjekter på kartet
              <ArrowRight size={16} aria-hidden="true" className="text-ink-soft" />
            </span>
          </Link>
        </div>
      </section>

      {/* Projects in the wider two thirds, the ways into places, categories
          and developers stacked in the last third; one under the other on
          phones, the projects first. */}
      <div
        className="mx-auto grid max-w-6xl gap-x-16 gap-y-14 px-6 pt-12 pb-20 max-sm:px-4 max-sm:pt-8 max-sm:pb-14 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
        data-front-body=""
      >
        <div className="grid content-start gap-x-10 gap-y-12 md:grid-cols-2" data-front-projects="">
              {spotlight && (
                <section aria-labelledby="neste-title" data-front-spotlight="">
                  <SectionHead id="neste-title" title="Neste som åpner" />
                  <Link
                    href={spotlight.href}
                    className={cx("group relative isolate mt-2 block py-3", rowWash, "before:inset-y-0.5")}
                  >
                    <span className="flex items-center gap-2 text-xs text-muted">
                      {spotlight.status && (
                        <i className={cx("size-2 rounded-full", statusTone[spotlight.status].dot)} aria-hidden="true" />
                      )}
                      {spotlight.place}
                    </span>
                    <span className={cx("mt-1 block text-title text-balance text-ink", wrapTitle)}>{spotlight.title}</span>
                    <span className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-2">
                      <span>
                        <span className="block text-xs text-muted">Åpner</span>
                        <span className="text-title text-ink tabular-nums">{spotlight.when}</span>
                      </span>
                      {spotlight.budget && (
                        <span>
                          <span className="block text-xs text-muted">Budsjett</span>
                          <span className="text-title text-ink tabular-nums">{spotlight.budget}</span>
                        </span>
                      )}
                    </span>
                  </Link>
                </section>
              )}
          {lists.map(({ list, rows, count }) => (
            <section key={list} aria-labelledby={`${list}-title`} data-front-list={list}>
              <SectionHead id={`${list}-title`} title={briefLists[list].title} href={briefLists[list].href} count={count} />
              <BriefRows rows={rows} empty={briefLists[list].empty} />
            </section>
          ))}
        </div>
        <div className="grid content-start gap-y-10 max-lg:md:grid-cols-3 max-lg:md:gap-x-10" data-front-browse-column="">
          <Browse title="Steder" tiles={places} mark={() => <MapIcon size={16} />} />
          <Browse
            title="Kategorier"
            tiles={categories}
            mark={(tile) => <CategoryIcon category={tile.name as Category} size={16} />}
          />
          <Browse
            title="Utviklere"
            href="/utviklere"
            tiles={developers}
            mark={(tile) => {
              const developer = developers.find((item) => item.href === tile.href)!;
              return <DeveloperMark slug={developer.slug} name={developer.name} size="xs" />;
            }}
          />
        </div>
      </div>
    </PageShell>
  );
}
