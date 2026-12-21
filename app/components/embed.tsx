"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowUpRight } from "lucide-react";
import {
  finishYear,
  formatBudget,
  type Point,
  type Project,
  projectHref,
  projectPlace,
} from "../lib/data";
import { cx } from "../lib/cn";
import { shareStatus } from "../lib/share";
import { statusTone, textLink, wrapTitle } from "../lib/ui";
import { BrandMark } from "./brand-mark";
import PhaseTimeline from "./phase-timeline";

// The map's own renderer, MapLibre where it can't draw (map-shell.tsx).
const ProjectMap = dynamic(() => import("./map-shell"), { ssr: false });

/** A project opens on Planfri itself, in a new tab, never inside the frame. */
function openOnPlanfri(site: string, projects: Project[], id: string | null) {
  const project = projects.find((item) => item.id === id);
  if (project)
    window.open(
      new URL(projectHref(project.id, project.slug), site).href,
      "_blank",
      "noopener",
    );
}

/** "Se på Planfri", at the end of an embed. */
function PlanfriLink({ href, label = "Se på Planfri" }: { href: string; label?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className={cx(textLink, "inline-flex items-center gap-1 text-ui font-medium")}
      data-embed-link=""
    >
      {label}
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
}

/**
 * Says how the map zooms as the wheel turns over it and the map leaves the
 * turn to the page it's framed in (gl-map.ts, `cooperative`): in the map's
 * middle, gone shortly after the last turn.
 */
function ZoomHint() {
  const ref = useRef<HTMLDivElement>(null);
  const [key, setKey] = useState("Ctrl");
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const map = ref.current?.parentElement;
    if (!map || window.parent === window) return;
    let timer = 0;
    const turned = (event: WheelEvent) => {
      window.clearTimeout(timer);
      // Taken by the map: it zooms.
      if (event.defaultPrevented) return setShown(false);
      if (/Mac|iP/.test(navigator.platform)) setKey("⌘");
      setShown(true);
      timer = window.setTimeout(() => setShown(false), 1200);
    };
    map.addEventListener("wheel", turned, { passive: true });
    return () => {
      window.clearTimeout(timer);
      map.removeEventListener("wheel", turned);
    };
  }, []);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={cx(
        "pointer-events-none absolute inset-0 z-700 grid place-items-center p-4 transition-opacity duration-150 motion-reduce:transition-none",
        !shown && "opacity-0",
      )}
      data-zoom-hint={shown}
    >
      <span className="rounded-xl bg-surface/95 px-3 py-1.5 text-ui text-ink shadow-control">
        Hold {key} og rull for å zoome
      </span>
    </div>
  );
}

/**
 * `/embed/prosjekt/<id>`: the map framed on the project, drawn in its
 * status's colour, over its place, title, status, year and budget, and
 * phase timeline.
 */
export function EmbedProject({ project, site }: { project: Project; site: string }) {
  const href = new URL(projectHref(project.id, project.slug), site).href;
  const year = finishYear(project);
  return (
    <main className="flex h-dvh min-h-72 flex-col overflow-hidden bg-surface text-ink" data-embed="project">
      <div className="relative min-h-32 flex-1">
        <ProjectMap
          projects={[project]}
          compact
          frame
          onSelect={(id) => openOnPlanfri(site, [project], id)}
        />
        <ZoomHint />
      </div>
      <div className="shrink-0 border-t border-border px-4 pt-3 pb-3">
        <p className="text-xs text-muted">{projectPlace(project)}</p>
        <h1 className={cx("-mt-0.5 line-clamp-2 pt-1 text-item text-pretty", wrapTitle)}>
          <a href={href} target="_blank" rel="noopener" className="hover:underline">
            {project.title}
          </a>
        </h1>
        <p className="mt-1 inline-flex items-center gap-1.5 text-ui text-muted">
          <i className={cx("size-2 shrink-0 rounded-full", statusTone[project.status].dot)} />
          {shareStatus(project)}
          {year && <span>· {year}</span>}
          {project.budget ? <span>· {formatBudget(project.budget)}</span> : null}
        </p>
        <PhaseTimeline project={project} className="mt-2 text-2xs" />
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
            <BrandMark className="size-5" />
            Planfri
          </span>
          <PlanfriLink href={href} />
        </div>
      </div>
    </main>
  );
}

/**
 * `/embed`: a map of the projects the filters leave, framed on the place or
 * box asked for, each opening on Planfri.
 */
export function EmbedMap({
  projects,
  framePoints,
  explorerHref,
  site,
}: {
  projects: Project[];
  framePoints?: Point[];
  explorerHref: string;
  site: string;
}) {
  const count = projects.length;
  return (
    <main className="relative h-dvh overflow-hidden bg-canvas text-ink" data-embed="map">
      <ProjectMap
        projects={projects}
        compact
        frame
        framePoints={framePoints}
        onSelect={(id) => openOnPlanfri(site, projects, id)}
      />
      <ZoomHint />
      <div className="absolute top-2 left-2 z-700 flex max-w-[calc(100%-16px)] items-center gap-2 rounded-xl bg-surface/95 py-1.5 pr-3 pl-2 shadow-control">
        <BrandMark className="size-5" />
        <span className="truncate text-ui text-muted tabular-nums">
          {count === 1 ? "1 prosjekt" : `${count} prosjekter`}
        </span>
        <PlanfriLink href={new URL(explorerHref, site).href} />
      </div>
    </main>
  );
}
