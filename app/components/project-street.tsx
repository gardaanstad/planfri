/**
 * A street project's street on its page, under its description: its
 * cross-sections ("Gatesnitt") and its intersections ("Kryss"), each drawn
 * as today and as planned, one choice between the two for both; the ones to
 * choose between where it has several, where they're from, and "Vis i
 * kartet", which brings the map in close over the one shown. While they
 * show, the map lays the street out as chosen here (lib/street-view.ts),
 * and the address says what's chosen.
 */
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { ArrowUpRight, Map as MapIcon } from "lucide-react";
import type { Point, Project } from "../lib/data";
import { formatDay } from "../lib/consultations";
import { interchangeReach } from "../lib/interchange-geometry";
import { hasLevels } from "../lib/street-levels";
import { sourceHost } from "../lib/drift";
import { type Junction, hasJunctionLayout, junctionSummary } from "../lib/junction";
import { type CrossSection, hasLayout, layoutCaption, layoutOf, sectionLetter } from "../lib/street";
import { mobileQuery, reducedMotion } from "../lib/media";
import { type SectionSide, chooseStreet, setOpenStreet, showOnMap, useMarkPressed, useStreetChoice } from "../lib/street-view";
import { cx } from "../lib/cn";
import { distinct, groundLine, sectionStretches } from "../lib/street-line";
import { hostLink, longest, textButton, textRoom } from "../lib/ui";
import { JunctionView } from "./junction-view";
import LongProfile, { lengthText } from "./long-profile";
import { SegmentedChoice } from "./segmented-choice";
import { CrossSectionView, sideNames } from "./street-section";

const nothing: { sections: CrossSection[]; junctions: Junction[] } = { sections: [], junctions: [] };

/** A project's sections or intersections to choose between, by their marks, each named in a tooltip. */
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
const number = (index: number) => String(index + 1);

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

/** Where a drawing is from, and a way to it on the map. */
function PartFoot({ what, osm, nvdb, source, at }: { what: string; osm?: string; /** Today's widths are Statens vegvesen's measurements. */ nvdb?: boolean; source?: string; /** What of the map shows it: a place, or the corners of a big one. */ at?: Point[] }) {
  return (
    <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4">
      <p className="flex flex-wrap items-center gap-x-3 text-xs leading-5 text-muted">
        {osm && <span>I dag etter OpenStreetMap{nvdb && " og NVDB (Statens vegvesen)"}, {formatDay(osm)}</span>}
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
          onClick={(event) => {
            // On a phone the sheet steps down to half the screen: the drawing under its header is what's left to see.
            if (window.matchMedia(mobileQuery).matches) event.currentTarget.closest("[data-street-part]")?.querySelector("[data-section-drawing], [data-junction-drawing]")?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
            showOnMap(at);
          }}
          data-show-on-map
        >
          <MapIcon size={16} aria-hidden="true" />
          Vis i kartet
        </button>
      )}
    </div>
  );
}

/** An interchange's corners; a street corner's middle alone. */
export function cornersOf({ at, before, after }: Junction): Point[] {
  const shown = [before, after].flatMap((layout) => (layout?.form === "interchange" ? [interchangeReach(layout)] : []));
  if (!shown.length) return [at];
  const reach = Math.max(...shown);
  const [north, east] = [reach / 111_320, reach / (111_320 * Math.cos((at[0] * Math.PI) / 180))];
  return [
    [at[0] - north, at[1] - east],
    [at[0] + north, at[1] + east],
  ];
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

export default function ProjectStreet({ project }: { project: Project }) {
  const sections = useMemo(() => (project.crossSections ?? nothing.sections).filter(hasLayout), [project.crossSections]);
  const junctions = useMemo(() => (project.junctions ?? nothing.junctions).filter(hasJunctionLayout), [project.junctions]);
  const choice = useStreetChoice(project.id);
  const [atSection, atJunction] = [choice.section ?? 0, choice.junction ?? 0];
  const setAtSection = (index: number) => chooseStreet(project.id, { section: index });
  const setAtJunction = (index: number) => chooseStreet(project.id, { junction: index });
  const setSide = (next: SectionSide) => chooseStreet(project.id, { side: next === "before" ? next : undefined });
  const section: CrossSection | undefined = sections[Math.min(atSection, sections.length - 1)];
  const junction: Junction | undefined = junctions[Math.min(atJunction, junctions.length - 1)];
  const layouts = useMemo(() => section && { before: layoutOf(section, "before"), after: layoutOf(section, "after") }, [section]);
  // What each says of itself, for the drawing to stay put as another's chosen.
  const sectionCaptions = useMemo(() => sections.flatMap((one) => (["before", "after"] as const).map((side) => layoutOf(one, side)).map((layout) => layout && layoutCaption(layout))), [sections]);
  const junctionCaptions = useMemo(() => junctions.flatMap(({ before, after }) => [before, after].map((layout) => layout && junctionSummary(layout))), [junctions]);
  // One choice for the whole street, as the map shows it: planned, unless nothing is.
  const planned = sections.some((one) => layoutOf(one, "after")) || junctions.some((one) => one.after);
  const side: SectionSide = planned ? (choice.side ?? "after") : "before";
  const line = useMemo(() => (project.geometryType === "line" ? project.geometry : []), [project.geometryType, project.geometry]);
  const current = section ? sections.indexOf(section) : 0;
  // A road that leaves the ground is chosen from along its profile.
  const profiled = line.length > 1 && sections.length > 1 && hasLevels(sections);
  const stretch = useMemo(() => (profiled ? sectionStretches(groundLine(distinct(line)), sections).find((one) => one.section === section) : undefined), [profiled, line, sections, section]);

  // The map follows: the street as planned, or as it is.
  const shown = junction ? junctions.indexOf(junction) : 0;
  useEffect(() => setOpenStreet(project.id, { title: project.title, line, sections, current, junctions, junction: shown, side }), [project.id, project.title, line, sections, current, junctions, shown, side]);
  useEffect(() => () => setOpenStreet(project.id, nothing), [project.id]);

  // Pressed on the map, a section or an intersection shows here too.
  const page = useRef<HTMLDivElement>(null);
  useMarkPressed(project.id, ({ kind, id }) => {
    const at = (kind === "section" ? sections : kind === "junction" ? junctions : []).findIndex((one) => one.id === id);
    if (at < 0) return;
    if (kind === "section") setAtSection(at);
    else setAtJunction(at);
    page.current?.querySelector(`[data-street-part="${kind === "section" ? "Gatesnitt" : "Kryss"}"]`)?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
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
      {junction && (
        <Part label="Kryss">
          <JunctionView
            id={junction.id}
            heading={<PartHeading name="Kryss" lone={loneSide(junction.before, junction.after)} />}
            captions={junctionCaptions}
            under={<PartLine label="Kryss" names={junctions.map(({ name }) => name)} mark={number} current={shown} onChange={setAtJunction} />}
            before={junction.before}
            after={junction.after}
            side={side}
            onSide={setSide}
          />
          <PartFoot what="Tegning" osm={junction.osm} source={junction.source} at={cornersOf(junction)} />
        </Part>
      )}
    </div>
  );
}
