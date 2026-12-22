"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import Image from "next/image";
import { cx } from "../lib/cn";
import { formatBudget, formatPhaseDate, hasPhoto, type ListProject, projectHref } from "../lib/data";
import { projectLede } from "../lib/list-project";
import { secondaryButton, statusTone } from "../lib/ui";
import { useProjectRecord } from "./community-provider";
import { openInPlace } from "./project-card";

/** "22,8 km", "850 m". */
const lengthText = (metres: number) =>
  metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toLocaleString("nb-NO", { maximumFractionDigits: metres < 99_500 ? 1 : 0 })} km`;

/** When it was built, "2015–2022"; none unless the start is known. */
function builtYears({ timeline }: ListProject) {
  const done = timeline.findIndex((step) => step.now);
  const start = timeline.slice(0, done).findLast((step) => step.phase === "construction")?.date?.slice(0, 4);
  const end = timeline[done]?.date?.slice(0, 4);
  return start && end ? (start === end ? end : `${start}–${end}`) : "";
}

/** A few lines of a text, then the rest on request; one that fits has nothing to ask for. */
function Story({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = body.current;
    if (!element || open) return;
    const measure = () => setMore(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, text]);
  return (
    <div className="mt-3.5 text-body leading-relaxed text-ink-soft">
      <div ref={body} className={cx("[&>p+p]:mt-2.5", !open && "line-clamp-7")}>
        {text.split("\n\n").filter(Boolean).map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>
      {(more || open) && (
        <button type="button" className="mt-1 flex min-h-8 items-center text-ui font-medium text-ink hover:underline" aria-expanded={open} onClick={() => setOpen(!open)} data-press="">
          {open ? "Vis mindre" : "Les mer"}
        </button>
      )}
    </div>
  );
}

/**
 * The finished project that made the stretch of track pressed, under its
 * title in the panel's header: when it was done and who built it, its photo,
 * what it was, and what it cost, how long it is and when it was built; and
 * a way on to its page.
 */
export function MadeBy({ project, length, onProject }: { project: ListProject; length: number | null; onProject: (id: string) => void }) {
  const record = useProjectRecord(project);
  const open = () => onProject(project.id);
  const href = projectHref(project.id, project.slug);
  const opened = project.timeline.find((step) => step.now)?.date;
  const facts = [
    { label: "kostnad", value: project.budget ? formatBudget(project.budget) : "" },
    { label: "bane", value: length ? lengthText(length) : "" },
    { label: "bygd", value: builtYears(project) },
  ].filter(({ value }) => value);
  const text = record?.description ?? projectLede(project);
  return (
    <section aria-label={`Bygd av prosjektet ${project.title}`} data-made-by={project.id}>
      {/* As the plate on its page: where it stands in ink, the rest muted. */}
      <p className="flex min-w-0 items-center gap-1.5 text-sm leading-5 text-muted max-md:text-[13px]">
        <i className={statusTone[project.status].mark} aria-hidden="true" />
        <span className="shrink-0 font-medium text-ink">{["Ferdigstilt", opened ? formatPhaseDate(opened) : project.year].filter(Boolean).join(" ")}</span>
        {project.developer && <span className="min-w-0 truncate before:pr-1.5 before:content-['·']">{project.developer}</span>}
      </p>
      {hasPhoto(project) && (
        <a href={href} tabIndex={-1} aria-hidden="true" className="relative mt-3.5 block aspect-2/1 overflow-hidden rounded-xl bg-surface-muted" onClick={(event) => openInPlace(event, open)}>
          <Image src={project.image} alt="" fill sizes="440px" className="object-cover" />
        </a>
      )}
      {text && <Story text={text} />}
      {facts.length > 0 && (
        <dl className="mt-3.5 flex rounded-xl bg-surface-muted py-3 text-ui">
          {facts.map(({ label, value }, index) => (
            <div key={label} className={cx("flex min-w-0 flex-1 flex-col px-3", index > 0 && "border-l border-border-strong/70")}>
              <dt className="truncate text-xs text-muted">{label}</dt>
              <dd className="order-first text-item leading-tight whitespace-nowrap text-ink tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <a href={href} className={cx(secondaryButton, "mt-3 w-full no-underline")} onClick={(event) => openInPlace(event, open)}>
        Åpne prosjektet
        <ArrowRight size={16} aria-hidden="true" />
      </a>
    </section>
  );
}
