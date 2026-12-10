/**
 * A project's own page (`/prosjekt/<slug>`): what it is, where it stands,
 * its facts and where they're from, its way so far, its photo and text, and
 * what's happened, as a page to read. "Se på kartet" opens it beside the
 * map (`/kart/prosjekt/<slug>`), its title and column moving into the
 * sidebar as the map comes in (a view transition; see globals.css).
 */
import Link from "next/link";
import { ArrowUpRight, Map as MapIcon, MessageCircle } from "lucide-react";
import { JsonLd } from "../../app/components/json-ld";
import PageShell from "../../app/components/page-shell";
import PhaseTimeline from "../../app/components/phase-timeline";
import ProjectPlate from "../../app/components/project-plate";
import SourceMark from "../../app/components/source-mark";
import {
  formatDateYear,
  formatEventDate,
  type Project,
  type ProjectImage,
  projectPlace,
} from "../../app/lib/data";
import { cx } from "../../app/lib/cn";
import { mapProjectButton, textLink } from "../../app/lib/ui";

type PageLink = { name: string; href: string };

export type ProjectPageProps = {
  /** The project, its updates and timeline in full; its drawing left out. */
  project: Project;
  /** Beside the map: `/kart/prosjekt/<slug>`. */
  mapHref: string;
  /** Its place's pages and its categories', smallest first. */
  places: PageLink[];
  categories: PageLink[];
  developer?: PageLink;
  plans: PageLink[];
  /** Its programme, its sections, or the projects it hangs together with. */
  partOf?: PageLink;
  sections: PageLink[];
  related: PageLink[];
  photos: ProjectImage[];
  /** How far its budget has moved: "+86 % siden 2022". */
  budgetDrift?: string;
  /** Its posts and events, newest first: what's happened. */
  entries: { id: string; date: string; title: string; body?: string; source?: string }[];
  comments: number;
  structuredData: unknown;
};

function LinkList({ links }: { links: PageLink[] }) {
  return (
    <>
      {links.map((link, index) => (
        <span key={link.href}>
          {index > 0 && ", "}
          <Link href={link.href} className={cx("text-ink-soft", textLink)}>
            {link.name}
          </Link>
        </span>
      ))}
    </>
  );
}

function Section({ title, id, children }: { title: string; id: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-12">
      <h2 id={id} className="border-b border-border pb-2.5 text-heading text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function ProjectPage({
  project,
  mapHref,
  places,
  categories,
  developer,
  plans,
  partOf,
  sections,
  related,
  photos,
  budgetDrift,
  entries,
  comments,
  structuredData,
}: ProjectPageProps) {
  // Where its facts are from, numbered as they come.
  let n = 0;
  const developerMark = developer && project.developerSource ? ++n : 0;
  const plansMark = plans.length && project.plansSource ? ++n : 0;
  const budgetMark = project.budget && project.budgetSource ? ++n : 0;
  const [cover] = photos;
  const paragraphs = project.description.split(/\n\s*\n/).filter((text) => text.trim());
  return (
    <PageShell mapHref={mapHref} column="max-w-3xl">
      <JsonLd data={structuredData} />
      <article data-project-page="">
        <p className="text-sm text-muted" data-project-page-where="">
          <LinkList links={places} />
          {categories.length > 0 && <span aria-hidden="true"> · </span>}
          <LinkList links={categories} />
        </p>
        <h1 className="mt-2 text-display text-balance text-ink" data-project-page-title="">
          {project.title}
        </h1>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted" data-project-page-facts="">
          {developer && (
            <span>
              Utvikler <LinkList links={[developer]} />
              {developerMark > 0 && (
                <SourceMark href={project.developerSource!} n={developerMark} fact="Utvikler" />
              )}
            </span>
          )}
          {plans.length > 0 && (
            <span>
              {plans.length === 1 ? "Plan" : "Planer"} <LinkList links={plans} />
              {plansMark > 0 && <SourceMark href={project.plansSource!} n={plansMark} fact="Planer" />}
            </span>
          )}
          {project.website && (
            <a
              href={project.website}
              target="_blank"
              rel="noreferrer"
              className={cx("inline-flex items-center gap-0.5 font-medium text-ink", textLink)}
            >
              Nettside
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          )}
        </p>
        <ProjectPlate
          project={project}
          className="mt-4"
          budgetMark={
            budgetMark > 0 && <SourceMark href={project.budgetSource!} n={budgetMark} fact="Budsjett" />
          }
          budgetNote={budgetDrift && <span className="text-xs text-muted">{budgetDrift}</span>}
        />
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link href={mapHref} className={mapProjectButton} data-project-map-button="">
            <MapIcon size={18} aria-hidden="true" />
            Se på kartet
          </Link>
          {comments > 0 && (
            <Link href={mapHref} className={cx("inline-flex min-h-11 items-center gap-1.5 text-sm text-muted", textLink)}>
              <MessageCircle size={16} aria-hidden="true" />
              {comments} {comments === 1 ? "kommentar" : "kommentarer"}
            </Link>
          )}
        </div>
        {!project.programme && project.timeline.length > 1 && (
          <PhaseTimeline project={{ ...project, updates: [] }} className="mt-9 text-2xs" />
        )}
        {cover && (
          <figure className="mt-9" data-project-page-photo="">
            <img
              src={cover.src}
              alt={cover.alt ?? project.title}
              className="aspect-[3/2] w-full rounded-xl bg-surface-muted object-cover"
            />
            {(cover.credit || cover.source) && (
              <figcaption className="mt-1.5 text-xs text-muted">
                {cover.source ? (
                  <a href={cover.source} target="_blank" rel="noreferrer" className={textLink}>
                    {cover.credit ?? "Kilde"}
                  </a>
                ) : (
                  cover.credit
                )}
                {cover.date && ` · ${cover.date}`}
              </figcaption>
            )}
          </figure>
        )}
        {paragraphs.length > 0 && (
          <div className="mt-8 space-y-4 text-body leading-[1.7] text-pretty text-ink-soft" data-project-page-text="">
            {paragraphs.map((text, index) => (
              <p key={index}>{text}</p>
            ))}
            {project.descriptionSource && (
              <p className="text-xs text-muted">
                Kilde:{" "}
                <a href={project.descriptionSource} target="_blank" rel="noreferrer" className={textLink}>
                  {new URL(project.descriptionSource).hostname.replace(/^www\./, "")}
                </a>
              </p>
            )}
          </div>
        )}
        {(partOf || sections.length > 0 || related.length > 0) && (
          <Section title="Henger sammen med" id="henger-sammen-title">
            <ul className="mt-1">
              {[
                ...(partOf ? [{ ...partOf, note: "Del av" }] : []),
                ...sections.map((link) => ({ ...link, note: "Delstrekning" })),
                ...related.map((link) => ({ ...link, note: "" })),
              ].map((link) => (
                <li key={link.href} className="flex items-baseline gap-3 border-b border-border py-2.5 text-sm last:border-b-0">
                  <Link href={link.href} className={cx("min-w-0 flex-1 text-ink", textLink)}>
                    {link.name}
                  </Link>
                  {link.note && <span className="text-xs text-muted">{link.note}</span>}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {entries.length > 0 && (
          <Section title="Oppdateringer" id="oppdateringer-title">
            <ol className="mt-1" data-project-page-updates="">
              {entries.map((entry) => (
                <li key={entry.id} className="border-b border-border py-4 last:border-b-0">
                  <p className="text-xs text-muted tabular-nums">
                    {entry.date.length > 7 ? formatDateYear(entry.date) : formatEventDate(entry.date)}
                  </p>
                  <h3 className="mt-1 text-item text-ink">{entry.title}</h3>
                  {entry.body && (
                    <p className="mt-1.5 text-sm leading-6 whitespace-pre-line text-ink-soft">{entry.body}</p>
                  )}
                  {entry.source && (
                    <a
                      href={entry.source}
                      target="_blank"
                      rel="noreferrer"
                      className={cx("mt-1.5 inline-block text-xs text-muted", textLink)}
                    >
                      {new URL(entry.source).hostname.replace(/^www\./, "")}
                    </a>
                  )}
                </li>
              ))}
            </ol>
          </Section>
        )}
        <p className="mt-12 border-t border-border pt-4 text-xs text-muted">
          {projectPlace(project)} ·{" "}
          <Link href={mapHref} className={textLink}>
            Se på kartet
          </Link>
          {comments > 0 && (
            <>
              {" · "}
              <Link href={mapHref} className={textLink}>
                Les {comments === 1 ? "kommentaren" : `de ${comments} kommentarene`}
              </Link>
            </>
          )}
        </p>
      </article>
    </PageShell>
  );
}
