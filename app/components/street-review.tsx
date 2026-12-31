/**
 * A street's cross-sections and its drawn roads in a review (Forslag, a
 * project's history): those changed, each layout drawn as it was and as it
 * would be, one giving over to the other with the strips that differ
 * picked out and told in a line, and what else of it changed in words; and a suggested project's as its page would show them.
 */
import { type ReactNode, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Crosshair } from "lucide-react";
import { cx } from "../lib/cn";
import type { Point, Status } from "../lib/data";
import { distance, formatDistance } from "../lib/diff";
import { type CrossSection, type SectionLayout, hasLayout, layoutOf, sectionChanges, sectionLetter, unbroken } from "../lib/street";
import { type MapDrawing, changedElements, cleanDrawing, drawingChange, drawingSummary, viewBox } from "../lib/map-drawing/model";
import { drawingCaption, viewsOf } from "../lib/map-drawing/views";
import { opposed } from "../lib/street-line";
import { layoutChanges } from "../lib/street-changes";
import { type SectionSide, showOnMap } from "../lib/street-view";
import { edgeTool, smallTool } from "../lib/ui";
import { DrawingThumb } from "./drawing-thumb";
import { CrossSectionView, SideChoice, sideNames } from "./street-section";

/** Old → new in words, as the review shows any value's change. */
type Value = (before: string, after: string) => ReactNode;
const nameOf = (letter: string, name?: string) => `Snitt ${letter}${name ? ` · ${name}` : ""}`;
/** What the two drawings are called: a change's old and new, not today's and the planned. */
const changeNames = { before: "Før", after: "Etter" };

/** One changed: its name, its other changes in words, each layout it touches, and its source. */
function Changed({
  name,
  was,
  is,
  parts,
  places,
  told = [],
  value,
  layout,
}: {
  name: string;
  was?: CrossSection;
  is?: CrossSection;
  parts: readonly string[];
  /** Where on the map it is. */
  places?: Point[];
  told?: string[];
  value: Value;
  layout: (side: SectionSide, heading: ReactNode) => ReactNode;
}) {
  const moved = was?.at && is?.at ? distance(was.at, is.at) : 0;
  const words = [...(moved >= 1 ? [`Flyttet ${formatDistance(moved)}.`] : []), ...told];
  return (
    <li className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-ui font-medium text-ink">
          {name}
          {!(was && is) && <span className="font-normal text-muted"> · {is ? "nytt" : "fjernes"}</span>}
        </p>
        {/* On phones the review lies over the map. */}
        {places && (
          <button type="button" className={cx(smallTool, edgeTool, "-my-1.5 max-md:hidden")} onClick={() => showOnMap(places)} aria-label="Vis i kartet" data-tooltip="Vis i kartet" data-show-on-map>
            <Crosshair size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      {parts.includes("name") && value(was?.name ?? "–", is?.name ?? "–")}
      {words.length > 0 && <p className="text-ui text-ink-soft">{words.join(" ")}</p>}
      {/* One new or gone, whole; else the layouts it touches. */}
      {(["before", "after"] as const).map((side) => (was && is ? parts.includes(side) : layoutOf((is ?? was)!, side)) && layout(side, <p className="text-xs text-muted">{sideNames[side]}</p>))}
      {(parts.includes("source") || (!was && is?.source)) && value(was?.source ?? "–", is?.source ?? "–")}
    </li>
  );
}
/** Nothing of any one differs: they've changed places, or the project has none by now. */
const alike = (before: readonly unknown[] = [], after: readonly unknown[] = []) => <p className="text-ui text-ink-soft">{before.length || after.length ? "Rekkefølgen er endret." : "Ikke lenger i prosjektet."}</p>;
/** What a side's change does, strip by strip. */
const stripsTold = (was: SectionLayout | undefined, is: SectionLayout | undefined) => {
  const text = was && is && layoutChanges(was, is);
  return text ? <p className="mt-1.5 text-ui text-ink-soft" data-strips-told>{text}</p> : undefined;
};

export function SectionsDiff({ before, after, value }: { before?: CrossSection[]; after?: CrossSection[]; value: Value }) {
  const changes = sectionChanges(before, after);
  if (!changes.length) return alike(before, after);
  return (
    <ul className="space-y-5" data-sections-diff>
      {changes.map(({ id, was, is, letter, parts }) => {
        const turned = was?.bearing !== undefined && is?.bearing !== undefined && opposed(was.bearing, is.bearing);
        return (
          <Changed
            key={id}
            name={nameOf(letter, (is ?? was)?.name)}
            was={was}
            is={is}
            parts={parts}
            places={is?.at ? [is.at] : was?.at && [was.at]}
            told={turned ? ["Sett fra den andre veien."] : []}
            value={value}
            layout={(side, heading) => (
              <CrossSectionView key={side} heading={heading} under={stripsTold(was && layoutOf(was, side), is && layoutOf(is, side))} changes before={was && layoutOf(was, side)} after={is && layoutOf(is, side)} bearing={(is ?? was)?.bearing} names={changeNames} shares={false} />
            )}
          />
        );
      })}
    </ul>
  );
}

/** What a drawing lies among: the project's own, for its sections to be laid as the map lays them. */
export type DrawnFor = { title: string; status?: Status; line: Point[]; sections: CrossSection[] };

/** A project's map drawing as it was and as it would be: the place that changes from above, the one giving over to the other, with what differs picked out. */
export function DrawingDiff({ before, after, was: whereWas, is: whereIs, value }: { before?: MapDrawing; after?: MapDrawing; was: DrawnFor; is: DrawnFor; value: Value }) {
  const [was, is] = useMemo(() => [before && cleanDrawing(before), after && cleanDrawing(after)], [before, after]);
  return (
    <div className="space-y-2" data-drawing-diff>
      <p className="text-ui text-ink-soft">{drawingChange(was, is) || "Ikke lenger i prosjektet."}</p>
      {(was || is) && <DrawingShown was={was} is={is} whereWas={whereWas} whereIs={whereIs} />}
      {was?.source !== is?.source && value(was?.source ?? "–", is?.source ?? "–")}
    </div>
  );
}
const StreetPicture = dynamic(() => import("./street-picture"), { ssr: false });
/** From above where it changes most, or a new one's first place; as a sketch of its lines where the streets can't be had. */
function DrawingShown({ was, is, whereWas, whereIs }: { was?: MapDrawing; is?: MapDrawing; whereWas?: DrawnFor; whereIs: DrawnFor }) {
  const [side, setSide] = useState<SectionSide>("after");
  const [none, setNone] = useState(false);
  const lit = useMemo(() => (was && is ? changedElements(was, is) : undefined), [was, is]);
  const place = useMemo(() => {
    const changed = lit?.size ? [was, is].flatMap((drawing) => (drawing ? [picked(drawing, lit)] : [])) : [];
    return placeOfMost(changed) ?? viewsOf(is ?? was)[0];
  }, [was, is, lit]);
  const planOf = (drawing: MapDrawing | undefined, where: DrawnFor | undefined) => drawing && where && { ...where, drawing };
  const [planWas, planIs] = [useMemo(() => planOf(was, whereWas), [was, whereWas]), useMemo(() => planOf(is, whereIs), [is, whereIs])];
  const shown = side === "after" ? is : was;
  if (!place) return null;
  const show = () => showOnMap(viewBox(place));
  if (none)
    return (
      <div className={cx("grid gap-2", was && is && "grid-cols-2")}>
        {([[changeNames.before, was], [changeNames.after, is]] as const).map(
          ([name, drawing]) =>
            drawing && (
              <figure key={name}>
                <button type="button" className="block w-full cursor-pointer overflow-hidden rounded-xl border border-border bg-surface-subtle hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus max-md:pointer-events-none" onClick={show} aria-label={`Vis i kartet: ${drawingSummary(drawing)}`} data-show-on-map>
                  <DrawingThumb drawing={drawing} lit={lit} width={280} height={160} />
                </button>
                {was && is && <figcaption className="mt-1 text-xs text-muted">{name}</figcaption>}
              </figure>
            ),
        )}
      </div>
    );
  // One that comes or goes is seen beside today's streets.
  const names = was && is ? changeNames : is ? sideNames : { before: changeNames.before, after: "Uten tegningen" };
  return (
    <figure className="space-y-2">
      <SideChoice side={side} names={names} onSide={setSide} />
      <div className="rounded-xl bg-surface-subtle max-md:pointer-events-none">
        <StreetPicture
          place={place}
          before={planWas}
          after={planIs}
          side={side}
          label={`Karttegningen sett ovenfra, ${names[side].toLocaleLowerCase("nb")}. Vis i kartet`}
          lit={lit && shown && { drawing: shown, ids: lit, tone: side === "after" ? "add" : "remove" }}
          onPress={show}
          onNone={() => setNone(true)}
        />
      </div>
    </figure>
  );
}
/** Those of a drawing's elements with some ids. */
const picked = ({ roads, areas = [], lines = [], things = [] }: MapDrawing, ids: ReadonlySet<string>) => {
  const those = <T extends { id: string }>(all: readonly T[]) => all.filter(({ id }) => ids.has(id));
  return { roads: those(roads), areas: those(areas), lines: those(lines), things: those(things) };
};
/** Round what of some elements lies closest together. */
function placeOfMost(all: ReturnType<typeof picked>[]) {
  const drawing = { roads: all.flatMap(({ roads }) => roads), areas: all.flatMap(({ areas }) => areas), lines: all.flatMap(({ lines }) => lines), things: all.flatMap(({ things }) => things) };
  return viewsOf(drawing)[0];
}

const shownHeading = (name: string) => <h3 className="text-ui font-medium text-ink">{name}</h3>;
/** Every section of a suggested project, as its page would draw them, and its roads. */
export function StreetShown({ sections = [], drawing, where }: { sections?: CrossSection[]; drawing?: MapDrawing; where: DrawnFor }) {
  return (
    <>
      {sections.filter(hasLayout).map((section, index) => (
        <CrossSectionView
          key={section.id}
          heading={shownHeading(nameOf(sectionLetter(index), section.name))}
          before={layoutOf(section, "before")}
          after={layoutOf(section, "after")}
          bearing={section.bearing}
        />
      ))}
      {drawing && (
        <div className="space-y-1.5">
          {shownHeading("Karttegning")}
          <p className="text-ui text-ink-soft">{unbroken(drawingCaption(drawing))}</p>
          <DrawingShown is={drawing} whereIs={where} />
        </div>
      )}
    </>
  );
}
