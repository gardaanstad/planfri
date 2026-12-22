/**
 * One intersection on a page: its heading with today's and the planned
 * layout to choose between where it has both, a line saying what it is or
 * the arm picked out, the drawing, and what the two compare by.
 */
import { type ReactNode, useState } from "react";
import { cx } from "../lib/cn";
import { type JunctionLayout, armSummary, junctionFigures, junctionSummary, roadSummary } from "../lib/junction";
import { unbroken } from "../lib/street";
import type { SectionSide } from "../lib/street-view";
import { figureCell, figureHead, figureTable, longest, nameCell, nameHead, segmentedHeadLine, textRoom } from "../lib/ui";
import { JunctionDrawing, sharedReach } from "./junction-drawing";
import { SideChoice, sideNames } from "./street-section";

/** What the layouts compare by, today and planned, where either has it; or only what differs. */
function FigureTable({ layouts, changed }: { layouts: { name: string; layout: JunctionLayout }[]; changed: boolean }) {
  const figures = layouts.map(({ layout }) => new Map(junctionFigures(layout).map(({ name, value }) => [name, value])));
  const names = [...new Set(figures.flatMap((each) => [...each.keys()]))].filter((name) => !changed || new Set(figures.map((each) => each.get(name))).size > 1);
  if (!names.length) return null;
  return (
    <table className={cx(figureTable, "mt-3")} data-junction-figures>
      <thead>
        <tr>
          <th className={nameHead} scope="col">
            I tall
          </th>
          {layouts.map(({ name }) => (
            <th key={name} className={figureHead} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {names.map((name) => (
          <tr key={name}>
            <th className={cx(nameCell, "font-normal text-ink-soft")} scope="row">
              {name}
            </th>
            {figures.map((each, i) => (
              <td key={layouts[i].name} className={figureCell}>
                {each.get(name) ?? <span className="text-muted">–</span>}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function JunctionView({
  id,
  before,
  after,
  heading,
  under,
  side: sideProp,
  onSide,
  names = sideNames,
  figures = "all",
  captions = [before, after].map((layout) => layout && junctionSummary(layout)),
  className,
}: {
  /** Which one it is, where several take turns: nothing slides from one to the next. */
  id?: string;
  before?: JunctionLayout;
  after?: JunctionLayout;
  heading?: ReactNode;
  under?: ReactNode;
  /** Which layout shows, where the caller keeps it (the map follows). */
  side?: SectionSide;
  onSide?: (side: SectionSide) => void;
  names?: Record<SectionSide, string>;
  /** The table under the drawing: all of it, or what differs between the two. */
  figures?: "all" | "changed";
  /** Every caption it may take, others' in its place too, for the drawing to stay where it is. */
  captions?: readonly (string | undefined)[];
  className?: string;
}) {
  const [ownSide, setOwnSide] = useState<SectionSide>("after");
  const both = before && after;
  const side: SectionSide = both ? (sideProp ?? ownSide) : after ? "after" : "before";
  const layout = side === "after" ? after : before;
  const [lit, setLit] = useState<string>();
  if (!layout) return null;
  const arm = layout.arms.find((one) => one.id === lit);
  const road = layout.roads?.find((one) => one.id === lit);
  return (
    <div className={className} data-junction={side}>
      {(heading || both) && (
        <div className={segmentedHeadLine}>
          {heading}
          {both && (
            <SideChoice
              side={side}
              names={names}
              onSide={(next) => {
                setOwnSide(next);
                onSide?.(next);
              }}
            />
          )}
        </div>
      )}
      {under}
      <p className={cx(textRoom, "mt-2 min-h-5 text-sm leading-5 text-muted")} data-room={unbroken(longest(captions))} data-junction-caption>
        <span>{unbroken(arm ? armSummary(arm) : road ? roadSummary(road) : junctionSummary(layout))}</span>
      </p>
      <div className="mt-2">
        <JunctionDrawing key={id} layout={layout} reach={sharedReach(layout, side === "after" ? before : after)} lit={arm?.id ?? road?.id} onLit={setLit} />
      </div>
      <FigureTable
        layouts={[before && { name: names.before, layout: before }, after && { name: names.after, layout: after }].filter((one) => one !== undefined)}
        changed={figures === "changed"}
      />
    </div>
  );
}
