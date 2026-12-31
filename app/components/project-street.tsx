/**
 * A street project's street on its page, under its description: its
 * cross-sections ("Gatesnitt"), each drawn as today and as planned, and the
 * places its map drawing has, from above ("Sett ovenfra"), the same two
 * ways; the ones to choose between where it has several, where they're
 * from, and "Vis i kartet", which brings the map in close over the one
 * shown. While they
 * show, the map lays the street out as chosen here (lib/street-view.ts),
 * and the address says what's chosen.
 */
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowUpRight, Map as MapIcon } from "lucide-react";
import type { Point, Project } from "../lib/data";
import { formatDay } from "../lib/consultations";
import { hasLevels } from "../lib/street-levels";
import { type MapDrawing, viewBox } from "../lib/map-drawing/model";
import { drawingCaption, viewsOf } from "../lib/map-drawing/views";
import { sourceHost } from "../lib/drift";
import { type CrossSection, hasLayout, layoutCaption, layoutOf, sectionLetter, unbroken } from "../lib/street";
import { mobileQuery, reducedMotion } from "../lib/media";
import { type SectionSide, chooseStreet, setOpenStreet, showOnMap, useMarkPressed, useStreetChoice } from "../lib/street-view";
import { cx } from "../lib/cn";
import { distinct, groundLine, sectionStretches } from "../lib/street-line";
import { hostLink, longest, segmentedHeadLine, textButton, textRoom } from "../lib/ui";
import LongProfile, { lengthText } from "./long-profile";
import { SegmentedChoice } from "./segmented-choice";
import { CrossSectionView, SideChoice, sideNames } from "./street-section";

/** Loaded as it comes near: it draws streets, and lays out plans. */
const StreetPicture = dynamic(() => import("./street-picture"), { ssr: false });

const nothing: { sections: CrossSection[]; drawing: undefined } = { sections: [], drawing: undefined };

/** A project's sections to choose between, by their marks, each named in a tooltip. */
export function PartChoice({ label, names, mark, current, onChange }: { label: string; names: readonly (string | undefined)[]; mark: (index: number) => string; current: number; onChange: (index: number) => void }) {
  return (
    <div className="-m-0.5 max-w-3/5 shrink-0 overflow-x-auto p-0.5 [scrollbar-width:none]">
      <SegmentedChoice
        label={label}
        options={names.map((name, i) => ({ value: i, text: mark(i), name: `${label} ${mark(i)}${name ? `: ${name}` : ""}`, tooltip: name }))}
        value={current}
        onChange={onChange}
        className="min-w-9"
      />
    </div>
  );
}

/** Under a heading: the ones to choose between, and the chosen one's name, or a lone one's with its mark, and how long a stretch it's of. */
function PartLine({ label, names, mark, current, length, onChange = () => {} }: { label: string; names: readonly (string | undefined)[]; mark: (index: number) => string; current: number; length?: string; onChange?: (index: number) => void }) {
  const several = names.length > 1;
  const name = names[current];
  if (!several && !name && !length) return null;
  return (
    <div className="mt-2 flex items-center gap-2.5">
      {several && <PartChoice label={label} names={names} mark={mark} current={current} onChange={onChange} />}
      <p className={cx(textRoom, "min-w-0 text-sm leading-5 text-ink-soft")} data-room={several ? longest(names) : ""} data-part-name>
        <span>{several ? name : [`${label} ${mark(current)}`, name, length].filter(Boolean).join(" · ")}</span>
      </p>
    </div>
  );
}

/** The map comes in over a place; on a phone the sheet steps down to half the screen, and the drawing under its header is what's left to see. */
function bringOnMap(from: Element, at: Point[]) {
  if (window.matchMedia(mobileQuery).matches) from.closest("[data-street-part]")?.querySelector("[data-section-drawing], [data-from-above]")?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
  showOnMap(at);
}

/** Where a drawing is from, and a way to it on the map. */
function PartFoot({ what, osm, nvdb, planned = false, source, at }: { what: string; osm?: string; /** What's read off OpenStreetMap is the plan, not today's. */ planned?: boolean; /** Today's widths are Statens vegvesen's measurements. */ nvdb?: boolean; source?: string; /** What of the map shows it: a place, or the corners of a big one. */ at?: Point[] }) {
  return (
    <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4">
      <p className="flex flex-wrap items-center gap-x-3 text-xs leading-5 text-muted">
        {osm && <span>{planned ? "Etter" : "I dag etter"} OpenStreetMap{nvdb && " og NVDB (Statens vegvesen)"}, {formatDay(osm)}</span>}
        {source && (
          <a className={hostLink} href={source} target="_blank" rel="noreferrer">
            {what} fra {sourceHost(source)}
            <ArrowUpRight size={12} className="shrink-0" aria-hidden="true" />
          </a>
        )}
      </p>
      {at && (
        <button
          type="button"
          className={cx(textButton, "-mr-2 ml-auto gap-1.5")}
          onClick={(event) => bringOnMap(event.currentTarget, at)}
          data-show-on-map
        >
          <MapIcon size={16} aria-hidden="true" />
          Vis i kartet
        </button>
      )}
    </div>
  );
}

const Part = ({ label, children }: { label: string; children: ReactNode }) => (
  <section className="mt-6" aria-label={label} data-street-part={label}>
    {children}
  </section>
);

/** The side of a part that has no other to choose. */
const loneSide = (before: unknown, after: unknown): SectionSide | undefined => (before && after ? undefined : after ? "after" : "before");
/** A part's heading, and where there's no choice at its end, which layout it shows. */
const PartHeading = ({ name, lone }: { name: string; lone?: SectionSide }) => (
  <>
    <h2 className="text-item">{name}</h2>
    {lone && (
      <p className="text-ui text-muted" data-lone-side>
        {sideNames[lone]}
      </p>
    )}
  </>
);

/** Whether something has come near what's seen of what it scrolls in; it stays so. */
function useNear(ref: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || near) return;
    let root = element.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), { root: root === document.body || root === document.documentElement ? null : root, rootMargin: "400px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, near]);
  return near;
}

/** Its map drawing's places from above, one at a time. */
function FromAbove({ project, drawing, line, sections, side, onSide }: { project: Project; drawing: MapDrawing; line: Point[]; sections: CrossSection[]; side: SectionSide; onSide: (side: SectionSide) => void }) {
  const views = useMemo(() => viewsOf(drawing), [drawing]);
  const [chosen, setChosen] = useState(0);
  const view = views[Math.min(chosen, views.length - 1)];
  const frame = useRef<HTMLDivElement>(null);
  const near = useNear(frame);
  /** The one there was no picture of to be had; another may have come better. */
  const [none, setNone] = useState<string>();
  const { title, status } = project;
  const plan = useMemo(() => ({ title, status, line, sections, drawing }), [title, status, line, sections, drawing]);
  const at = view && viewBox(view);
  return (
    <Part label="Sett ovenfra">
      <div className={segmentedHeadLine}>
        <PartHeading name="Sett ovenfra" />
        <SideChoice side={side} onSide={onSide} />
      </div>
      {views.length > 1 ? (
        <div className="-mx-0.5 mt-2 overflow-x-auto p-0.5 [scrollbar-width:none]" data-view-choice>
          <SegmentedChoice label="Sted" options={views.map(({ name }, i) => ({ value: i, text: name }))} value={chosen} onChange={setChosen} className="whitespace-nowrap" />
        </div>
      ) : (
        view?.name && <p className="mt-2 text-sm leading-5 text-ink-soft">{view.name}</p>
      )}
      <p className="mt-2 text-sm leading-5 text-muted" data-drawing-summary>
        {unbroken(drawingCaption(drawing))}
      </p>
      {view && none !== view.id && (
        <div ref={frame} className="mt-2.5 aspect-4/3 w-full scroll-mt-4 rounded-xl bg-surface-subtle md:aspect-3/2" data-from-above>
          {near && (
            <StreetPicture
              place={view}
              name={view.name}
              after={plan}
              side={side}
              label={`${view.name ?? title} sett ovenfra, ${side === "after" ? "som planlagt" : "i dag"}. Vis i kartet`}
              onPress={() => frame.current && bringOnMap(frame.current, viewBox(view))}
              onNone={() => setNone(view.id)}
            />
          )}
        </div>
      )}
      <PartFoot what="Tegning" osm={drawing.osm} planned source={drawing.source} at={at} />
    </Part>
  );
}

export default function ProjectStreet({ project }: { project: Project }) {
  const sections = useMemo(() => (project.crossSections ?? nothing.sections).filter(hasLayout), [project.crossSections]);
  const drawing = project.mapDrawing;
  const choice = useStreetChoice(project.id);
  const atSection = choice.section ?? 0;
  const setAtSection = (index: number) => chooseStreet(project.id, { section: index });
  const setSide = (next: SectionSide) => chooseStreet(project.id, { side: next === "before" ? next : undefined });
  const section: CrossSection | undefined = sections[Math.min(atSection, sections.length - 1)];
  const layouts = useMemo(() => section && { before: layoutOf(section, "before"), after: layoutOf(section, "after") }, [section]);
  // What each says of itself, for the drawing to stay put as another's chosen.
  const sectionCaptions = useMemo(() => sections.flatMap((one) => (["before", "after"] as const).map((side) => layoutOf(one, side)).map((layout) => layout && layoutCaption(layout))), [sections]);
  // One choice for the whole street, as the map shows it: planned, unless nothing is.
  const planned = Boolean(drawing) || sections.some((one) => layoutOf(one, "after"));
  const side: SectionSide = planned ? (choice.side ?? "after") : "before";
  const line = useMemo(() => (project.geometryType === "line" ? project.geometry : []), [project.geometryType, project.geometry]);
  const current = section ? sections.indexOf(section) : 0;
  // A road that leaves the ground is chosen from along its profile.
  const profiled = line.length > 1 && sections.length > 1 && hasLevels(sections);
  const stretch = useMemo(() => (profiled ? sectionStretches(groundLine(distinct(line)), sections).find((one) => one.section === section) : undefined), [profiled, line, sections, section]);

  // The map follows: the street as planned, or as it is.
  useEffect(() => setOpenStreet(project.id, { title: project.title, line, sections, current, drawing, side }), [project.id, project.title, line, sections, current, drawing, side]);
  useEffect(() => () => setOpenStreet(project.id, nothing), [project.id]);

  // Pressed on the map, a section shows here too.
  const page = useRef<HTMLDivElement>(null);
  useMarkPressed(project.id, ({ kind, id }) => {
    const at = kind === "section" ? sections.findIndex((one) => one.id === id) : -1;
    if (at < 0) return;
    setAtSection(at);
    page.current?.querySelector('[data-street-part="Gatesnitt"]')?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  });

  return (
    <div ref={page} className="contents">
      {section && (
        <Part label="Gatesnitt">
          <CrossSectionView
            id={section.id}
            heading={<PartHeading name="Gatesnitt" lone={loneSide(layouts?.before, layouts?.after)} />}
            captions={sectionCaptions}
            under={
              profiled ? (
                <>
                  <LongProfile line={line} sections={sections} side={side} current={current} onPick={setAtSection} />
                  <PartLine label="Snitt" names={[section.name]} mark={() => sectionLetter(current)} current={0} length={stretch && lengthText(stretch.to - stretch.from)} />
                </>
              ) : (
                <PartLine label="Snitt" names={sections.map(({ name }) => name)} mark={sectionLetter} current={current} onChange={setAtSection} />
              )
            }
            before={layouts?.before}
            after={layouts?.after}
            bearing={section.bearing}
            side={side}
            onSide={setSide}
          />
          <PartFoot what="Snitt" osm={section.osm} nvdb={section.nvdb} source={section.source} at={line.length > 1 && section.at ? [section.at] : undefined} />
        </Part>
      )}
      {drawing && <FromAbove project={project} drawing={drawing} line={line} sections={sections} side={side} onSide={setSide} />}
    </div>
  );
}
