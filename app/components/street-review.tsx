/**
 * A street's cross-sections and intersections in a review (Forslag, a
 * project's history): those changed, each layout drawn as it was and as it
 * would be, one giving over to the other with the strips that differ
 * picked out and told in a line, and what else of it changed in words; and a suggested project's as its page would show them.
 */
import type { ReactNode } from "react";
import { Crosshair } from "lucide-react";
import { cx } from "../lib/cn";
import type { Point } from "../lib/data";
import { distance, formatDistance } from "../lib/diff";
import { type Junction, hasJunctionLayout, junctionChanges, junctionName } from "../lib/junction";
import { type CrossSection, type SectionLayout, hasLayout, layoutOf, sectionChanges, sectionLetter } from "../lib/street";
import { opposed } from "../lib/street-line";
import { layoutChanges } from "../lib/street-changes";
import { type SectionSide, showOnMap } from "../lib/street-view";
import { edgeTool, smallTool } from "../lib/ui";
import { JunctionView } from "./junction-view";
import { CrossSectionView, sideNames } from "./street-section";

/** Old → new in words, as the review shows any value's change. */
type Value = (before: string, after: string) => ReactNode;
const nameOf = (letter: string, name?: string) => `Snitt ${letter}${name ? ` · ${name}` : ""}`;
/** What the two drawings are called: a change's old and new, not today's and the planned. */
const changeNames = { before: "Før", after: "Etter" };

/** One changed: its name, its other changes in words, each layout it touches, and its source. */
function Changed<T extends { name?: string; at?: Point; source?: string }>({
  name,
  was,
  is,
  parts,
  places,
  told = [],
  value,
  layout,
  has,
}: {
  name: string;
  was?: T;
  is?: T;
  parts: readonly string[];
  /** Where on the map it is. */
  places?: Point[];
  told?: string[];
  value: Value;
  layout: (side: SectionSide, heading: ReactNode) => ReactNode;
  /** Whether one has a layout on a side. */
  has: (one: T, side: SectionSide) => boolean;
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
      {(["before", "after"] as const).map((side) => (was && is ? parts.includes(side) : has((is ?? was)!, side)) && layout(side, <p className="text-xs text-muted">{sideNames[side]}</p>))}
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
            has={(one, side) => Boolean(layoutOf(one, side))}
            layout={(side, heading) => (
              <CrossSectionView key={side} heading={heading} under={stripsTold(was && layoutOf(was, side), is && layoutOf(is, side))} changes before={was && layoutOf(was, side)} after={is && layoutOf(is, side)} bearing={(is ?? was)?.bearing} names={changeNames} shares={false} />
            )}
          />
        );
      })}
    </ul>
  );
}

export function JunctionsDiff({ before, after, value }: { before?: Junction[]; after?: Junction[]; value: Value }) {
  const changes = junctionChanges(before, after);
  if (!changes.length) return alike(before, after);
  return (
    <ul className="space-y-5" data-junctions-diff>
      {changes.map(({ id, was, is, index, parts }) => (
        <Changed
          key={id}
          name={junctionName((is ?? was)!, index)}
          was={was}
          is={is}
          parts={parts}
          places={[(is ?? was)!.at]}
          value={value}
          has={(one, side) => Boolean(one[side])}
          layout={(side, heading) => (
            <JunctionView key={side} heading={heading} before={was?.[side]} after={is?.[side]} names={changeNames} figures={was && is ? "changed" : "all"} />
          )}
        />
      ))}
    </ul>
  );
}

const shownHeading = (name: string) => <h3 className="text-ui font-medium text-ink">{name}</h3>;
/** Every section and intersection of a suggested project, as its page would draw them. */
export function StreetShown({ sections = [], junctions = [] }: { sections?: CrossSection[]; junctions?: Junction[] }) {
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
      {junctions.filter(hasJunctionLayout).map((junction, index) => (
        <JunctionView key={junction.id} heading={shownHeading(junctionName(junction, index))} before={junction.before} after={junction.after} />
      ))}
    </>
  );
}
