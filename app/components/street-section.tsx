/**
 * A street's cross-section drawn to scale (a tverrprofil): its strips side
 * by side as the ground they are (asphalt, the red cycle lane, paving,
 * grass), kerbs where they rise, and on each what uses it, seen along the
 * street (street-figures.tsx). Widths under it in metres, as a plan writes
 * them. Between today's layout and the planned one, each strip that stays
 * slides to its new width and place, those that go narrow away and new ones
 * open up, the ground where it was (at once with reduced motion). The other
 * layout's strips lie under it on the same scale, to compare without a press.
 *
 * Under them, how the street's width is shared out: walking, cycling, transit,
 * cars, parking and green, in metres, today and planned and what changes, or
 * a lone layout's as shares.
 */
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { reducedMotion } from "../lib/media";
import type { SectionSide } from "../lib/street-view";
import { type Lane, type LaneGroup, type SectionLayout, type Deck, allocation, allocationChange, changeText, compassName, deckInfo, deckSummary, groupLabel, groupsOf, kindLabel, laneGroups, lanesOff, layoutCaption, metres, percentages, totalWidth, unbroken, widthText } from "../lib/street";
import { cx } from "../lib/cn";
import { figureCell, figureCellFrame, figureHead, figureTable, longest, nameCell, nameHead, otherLayout, segmentedHeadLine, textRoom } from "../lib/ui";
import { type Slot, slotsOf } from "../lib/street-slots";
import { SegmentedChoice } from "./segmented-choice";
import { slideEase } from "./slide-ease";
import { useWidth } from "./use-width";
import { LevelsDrawing, type Lit, levelsFrame } from "./street-levels-drawing";
import { Changes, StripGround, StripRow, TotalLine, Widths, dimmed, groundDepth, layRow, skyOf, widthOfRow } from "./street-strips";

/** 0 for today's layout, 1 for the planned, sliding between them as `side` changes. */
function useMorph(side: SectionSide) {
  const target = side === "after" ? 1 : 0;
  const [t, setT] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    if (current.current === target) return;
    const from = current.current;
    const start = performance.now();
    const length = reducedMotion() ? 0 : 450;
    let frame = requestAnimationFrame(function step(now) {
      const k = length ? Math.min(1, Math.max(0, now - start) / length) : 1;
      current.current = from + (target - from) * slideEase(k);
      setT(k < 1 ? current.current : target);
      if (k < 1) frame = requestAnimationFrame(step);
      else current.current = target;
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return t;
}

/** A group's swatch: the ground it mostly is. */
const groupFill: Record<LaneGroup, string> = {
  walk: "bg-street-walk",
  cycle: "bg-street-cycle",
  transit: "bg-street-bus",
  car: "bg-street-asphalt",
  parking: "bg-street-parking",
  green: "bg-street-green",
  other: "bg-street-median",
};

/** The widths' room under the drawing, in pixels. */
const dims = 38;
/** A narrow street is drawn no larger than this many pixels to a metre. */
const largest = 28;

/** A strip of the layout shown, as laid out in the drawing: its index in the layout, and its place in pixels. */
export type Strip = { index: number; lane: Lane; x: number; width: number };
/** The drawing as laid out, for what's put over it: its strips, pixels to a metre, its sides and where the ground ends. */
export type Drawn = { strips: Strip[]; scale: number; left: number; right: number; base: number };
/** Its scale, where its ground ends and one side held where they are, while a strip is dragged wider or narrower; `middle` is how far in from that side the street's middle was, in metres. */
export type Hold = { scale: number; base?: number; left?: number; right?: number; middle?: number };
/** As much sky as a street with trees has, in metres. */
const treesSky = skyOf([{ key: "tree", after: { kind: "green", width: 2, trees: true } }], 1);
/** The line under the whole's width for today's, in pixels. */
const todayLine = 16;
/** How much wider than today a street is before it's told, in metres. */
const wider = 0.3;

/** One scale for both layouts, the wider filling the box, so the street stays put between them. */
const sharedScale = (slots: readonly Slot[], box: number, today = 0) => Math.min(largest, (box - 2) / Math.max(widthOfRow(slots, 0), widthOfRow(slots, 1), today, 1));
/** Where the ground ends under so much sky, in pixels. */
const baseUnder = (sky: number, scale: number) => sky * scale + groundDepth(scale);

/**
 * The drawing. `t` slides between the slots' widths (0 today's, 1 the
 * planned); `lit` is the slot picked out, the rest stepping back.
 */
function SectionDrawing({
  slots,
  side,
  t,
  box,
  hold,
  lit,
  uses,
  onLit,
  label,
  bearing,
  picked,
  over,
  today,
  changes = false,
}: {
  slots: Slot[];
  side: SectionSide;
  t: number;
  box: number;
  hold?: Hold;
  lit?: number;
  /** Those a row of the table under it tells of, picked out together. */
  uses?: (lane: Lane) => boolean;
  onLit?: (index: number | undefined) => void;
  label: string;
  bearing?: number;
  /** While it's edited: the strip picked, or none. Widths are then in pills, to be pressed as the strips are. */
  picked?: number | "none";
  over?: (drawn: Drawn) => ReactNode;
  /** How wide the street is today, in metres: marked under the whole's width, which says how much wider it is. */
  today?: number;
  /** What differs between the two ringed, in a review. */
  changes?: boolean;
}) {
  const total = widthOfRow(slots, t);
  // Held, it draws smaller only as the street outgrows the box, and stays in it.
  const scale = hold ? Math.min(hold.scale, (box - 2) / total) : sharedScale(slots, box, today);
  const held = hold?.left ?? (hold?.right ?? (box + total * scale) / 2) - total * scale;
  const left = Math.max(1, Math.min(box - 1 - total * scale, held));
  // As much sky as either layout's figures need, so the ground stays where it is between the two.
  const base = hold?.base ?? baseUnder(Math.max(skyOf(slots, 0), skyOf(slots, 1)), scale);
  const ground = base - groundDepth(scale);
  // The whole's width stands a little clear of the pills.
  const whole = picked === undefined ? 0 : 4;
  const height = base + dims + whole + (today ? todayLine : 0);
  const laid = layRow(slots, { t, left, scale, ground });
  const strips = laid.flatMap(({ slot, x, width }) => (slot[side] ? [{ lane: slot[side], x, width }] : [])).map((strip, index): Strip => ({ ...strip, index }));
  const seen = laid.filter(({ width }) => width >= 0.25);
  const right = left + total * scale;
  const estimated = strips.some(({ lane }) => lane.about);
  // The street's middle as it was when it was taken hold of: today's lies about it.
  const middle = hold?.middle === undefined ? (left + right) / 2 : hold.left !== undefined ? left + hold.middle * scale : right - hold.middle * scale;
  const outgrown = today !== undefined && total - today >= wider;
  const litSlots = lit !== undefined ? new Set([lit]) : uses && new Set(laid.filter(({ slot }) => slot[side] && uses(slot[side])).map(({ index }) => index));

  return (
    <div className="relative" style={{ height }}>
      <svg
        width={box}
        height={height}
        viewBox={`0 0 ${box} ${height}`}
        role="img"
        aria-label={label}
        className="block overflow-visible select-none"
        // A finger's leave comes as it lifts: what it tapped stays picked out.
        onPointerLeave={onLit && ((event) => event.pointerType === "mouse" && onLit(undefined))}
      >
        {changes && <Changes laid={laid} base={base} scale={scale} t={t} />}
        <StripRow laid={laid} ground={ground} base={base} scale={scale} t={t} lit={litSlots} />
        <Widths laid={laid} base={base} t={t} lit={litSlots} picked={picked} changes={changes} />
        {/* And the whole. */}
        <TotalLine left={left} right={right} y={base + whole + 29.5} total={total} about={estimated} grown={outgrown ? changeText(total - today, "m", 1) : undefined} bearing={bearing} />
        {today && <Today middle={middle} width={today * scale} y={base + whole + 45.5} text={`I dag ${metres(today, 1)} m`} />}
        {/* Each strip picked out under the pointer or by a tap, up to its figures' tops. */}
        {onLit &&
          seen.map(({ slot, index, x: at, width, lane }) => (
            <rect
              key={slot.key}
              x={at}
              y={0}
              width={width}
              height={base + 20}
              fill="transparent"
              onPointerEnter={(event) => event.pointerType === "mouse" && onLit(index)}
              onPointerDown={(event) => event.pointerType !== "mouse" && onLit(lit === index ? undefined : index)}
              data-strip={lane.kind}
            />
          ))}
      </svg>
      {over?.({ strips, scale, left, right, base })}
    </div>
  );
}

/** How wide the street is today, a bracket under the plan's own width. */
function Today({ middle, width, y, text }: { middle: number; width: number; y: number; text: string }) {
  const [half, gap] = [width / 2, text.length * 2.8 + 6];
  return (
    <g data-street-today>
      <path className="fill-none stroke-border-strong" strokeWidth={1} d={`M ${middle - half + 0.5} ${y - 5} V ${y} H ${middle - gap} M ${middle + gap} ${y} H ${middle + half - 0.5} V ${y - 5}`} />
      <text className="fill-muted text-2xs tabular-nums" textAnchor="middle" x={middle} y={y + 4}>
        {text}
      </text>
    </g>
  );
}

/** The way a lane runs, by the compass where the section's bearing is known. */
export function directionText(dir: Lane["dir"], bearing?: number) {
  if (!dir) return undefined;
  if (dir === "both") return "begge veier";
  if (bearing === undefined) return dir === "forward" ? "bort fra deg" : "mot deg";
  const heading = dir === "forward" ? bearing : bearing + 180;
  return `mot ${compassName(heading)}`;
}

/** What a row of the table tells of: a use of the ground, or what runs under it or over. */
type Use = LaneGroup | "under" | "over";
const usedFor = (use: Use) => (lane: Lane, deck?: Deck) => (use === "under" || use === "over" ? Boolean(deck) && (deck!.form === "bridge") === (use === "over") : !deck && groupsOf(lane).includes(use));
const offNames = { under: "Under bakken", over: "På bru" } as const;
const lanesCount = (count: number) => `${count} felt`;

/** What a use has in a layout, in words, over the drawing while its row's picked out: "Sykkel · 4 m · 27 %". */
function captionOf(use: Use, { lanes, decks }: SectionLayout) {
  if (use === "under" || use === "over") return `${offNames[use]} · ${lanesCount(lanesOff(decks, use))}`;
  const shares = allocation(lanes);
  return [groupLabel[use], `${metres(shares[use])} m`, `${percentages(shares)[use]} %`].join(" · ");
}

/**
 * How a street's width is shared out: today and planned side by side, in
 * metres, with what changes; or, where the two aren't to be compared or
 * there's one alone, the one shown with its shares. What a road has under
 * the ground or over it is told in lanes, last. A row pointed at or tapped
 * picks out its strips.
 */
function ShareTable({ heading, before, after, side, compared, lit, onLit }: { heading: string; before?: SectionLayout; after?: SectionLayout; side: SectionSide; compared: boolean; lit?: Use; onLit: (use: Use | undefined) => void }) {
  const both = [before, after].filter((layout) => layout !== undefined);
  const told = compared && both.length === 2 ? both : [(side === "after" ? after : before) ?? nothing];
  const shares = told.map(({ lanes }) => allocation(lanes));
  const change = told.length === 2 ? allocationChange(told[0].lanes, told[1].lanes) : undefined;
  const heads = told.length === 2 ? ["I dag", "Planlagt", "Endring"] : [side === "after" ? "Planlagt" : "I dag"];
  // The rows of either, so none come or go between the two.
  const groups = laneGroups.filter((group) => both.some(({ lanes }) => allocation(lanes)[group] > 0.05));
  const off = (["over", "under"] as const).filter((where) => both.some(({ decks }) => lanesOff(decks, where)));
  const none = <span className="text-muted">–</span>;
  /** Side by side, what changes is what's in ink. */
  const cell = told.length === 2 ? cx(figureCellFrame, "text-ink-soft") : figureCell;
  const row = (use: Use, name: string, swatch: string, values: ReactNode[]) => (
    <tr
      key={use}
      onPointerEnter={(event) => event.pointerType === "mouse" && onLit(use)}
      // A finger's tap, not the start of a scroll.
      onPointerUp={(event) => event.pointerType !== "mouse" && onLit(lit === use ? undefined : use)}
      data-share={use}
    >
      <th className={cx(nameCell, "font-normal", lit === use ? "text-ink" : "text-ink-soft")} scope="row">
        <span className="inline-flex items-start gap-2">
          <span className={cx("mt-1.25 size-2.5 shrink-0 rounded-sm ring-1 ring-ink/10 ring-inset", swatch)} aria-hidden="true" />
          {name}
        </span>
      </th>
      {values.map((value, i) => (
        <td key={heads[i]} className={i === 2 ? figureCell : cell}>
          {value}
        </td>
      ))}
    </tr>
  );
  return (
    <table className={cx(figureTable, "mt-3")} data-street-shares>
      <thead>
        <tr>
          <th className={nameHead} scope="col">
            {heading}
          </th>
          {heads.map((name) => (
            <th key={name} className={figureHead} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody onPointerLeave={(event) => event.pointerType === "mouse" && onLit(undefined)}>
        {groups.map((group) =>
          row(group, groupLabel[group], groupFill[group], [
            ...shares.map((share) =>
              share[group] <= 0.05 ? (
                none
              ) : change ? (
                `${metres(share[group])} m`
              ) : (
                <>
                  {metres(share[group])} m <span className="text-muted">· {percentages(share)[group]} %</span>
                </>
              ),
            ),
            ...(change ? [change[group] ? changeText(change[group]) : none] : []),
          ]),
        )}
        {off.map((where) => {
          const counts = told.map(({ decks }) => lanesOff(decks, where));
          const more = counts.length === 2 && counts[1] - counts[0];
          return row(where, offNames[where], where === "under" ? "bg-street-earth" : "bg-street-kerb", [...counts.map((count) => (count ? lanesCount(count) : none)), ...(more === false ? [] : [more ? changeText(more, "felt") : none])]);
        })}
      </tbody>
    </table>
  );
}

/** The layout that isn't drawn, its strips in a bar under the one that is, on the same scale: a press changes the two round, each sliding into the other. */
function OtherLayout({ slots, side, t, box, scale, middle, names, uses, onSide }: { slots: readonly Slot[]; side: SectionSide; t: number; box: number; scale: number; middle: number; names: Record<SectionSide, string>; uses?: (lane: Lane) => boolean; onSide: (side: SectionSide) => void }) {
  const other = side === "after" ? "before" : "after";
  const id = `bar-${useId().replace(/\W/g, "")}`;
  const width = widthOfRow(slots, 1 - t) * scale;
  const left = middle - width / 2;
  const laid = layRow(slots, { t: 1 - t, left, scale, ground: 0 }).filter(({ width }) => width >= 0.25);
  const lit = uses && new Set(laid.filter(({ slot }) => slot[other] && uses(slot[other])).map(({ index }) => index));
  return (
    <button type="button" className={otherLayout} aria-label={`Vis ${names[other].toLowerCase()}`} onClick={() => onSide(other)} data-other-layout={other}>
      <svg width={box} height={28} viewBox={`0 0 ${box} 28`} className="block overflow-visible" aria-hidden="true">
        {(["before", "after"] as const).map((one) => (
          <text key={one} className="fill-current text-2xs" x={left} y={11} opacity={Math.max(0, one === "before" ? 2 * t - 1 : 1 - 2 * t)}>
            {names[one]}
          </text>
        ))}
        <clipPath id={id}>
          <rect x={left} y={18} width={Math.max(0, width)} height={8} rx={4} />
        </clipPath>
        <g clipPath={`url(#${id})`}>
          {laid.map(({ slot, index, x, width }, i) => (
            <g key={slot.key} className={dimmed(lit, index)}>
              {/* A pixel of the surface between them. */}
              <StripGround slot={slot} t={1 - t} x={x + (i ? 0.5 : 0)} y={18} width={Math.max(0.25, width - (i && i < laid.length - 1 ? 1 : 0.5))} height={8} />
            </g>
          ))}
        </g>
      </svg>
    </button>
  );
}

export const sideNames: Record<SectionSide, string> = { before: "I dag", after: "Planlagt" };
const sides = ["before", "after"] as const;

/** "I dag" or "Planlagt": which layout shows. `empty` marks one with none, where the editor offers it. */
export function SideChoice({
  side,
  onSide,
  names = sideNames,
  empty = [],
}: {
  side: SectionSide;
  onSide: (side: SectionSide) => void;
  names?: Record<SectionSide, string>;
  empty?: readonly SectionSide[];
}) {
  return (
    <SegmentedChoice
      label="Vis gata"
      options={sides.map((option) => ({
        value: option,
        // One run of text: the option's gap is for icons.
        text: (
          <span>
            {names[option]}
            {empty.includes(option) && <span className="font-normal text-muted"> · tomt</span>}
          </span>
        ),
      }))}
      value={side}
      onChange={onSide}
    />
  );
}

const nothing: SectionLayout = { lanes: [], decks: [] };
const spokenLayout = ({ lanes, decks }: SectionLayout, bearing?: number) =>
  [spoken(lanes, bearing), ...decks.map((deck) => `${deckSummary(deck)}: ${deck.tubes.map((tube) => spoken(tube, bearing)).join("; ")}`)].filter(Boolean).join(". ");
const spoken = (lanes: readonly Lane[], bearing?: number) =>
  lanes.map((lane) => [kindLabel(lane), widthText(lane), directionText(lane.dir, bearing)].filter(Boolean).join(" ")).join(", ");

/**
 * One section: its heading with today's and the planned layout to choose
 * between where it has both, a line naming the strip picked out (or the
 * whole, by default), the drawing, and how the width is shared.
 */
export function CrossSectionView({
  id,
  before,
  after,
  bearing,
  heading,
  under,
  side: sideProp,
  onSide,
  names,
  shares = true,
  compared = true,
  changes = false,
  captions = [before, after].map((layout) => layout && layoutCaption(layout)),
  className,
}: {
  /** Which section it is, where several take turns: a strip picked out of one isn't of the next. */
  id?: string;
  before?: SectionLayout;
  after?: SectionLayout;
  bearing?: number;
  /** What it's headed, on the choice's line. */
  heading?: ReactNode;
  /** Under that line: the sections to choose between. */
  under?: ReactNode;
  /** Which layout shows, where the caller keeps it (the map follows). */
  side?: SectionSide;
  onSide?: (side: SectionSide) => void;
  /** What the two layouts are called, where they aren't today's and the planned: a change's old and new. */
  names?: Record<SectionSide, string>;
  /** How the width is shared, under the drawing. */
  shares?: boolean;
  /** Whether the two are measured alike, so their widths tell what changes. */
  compared?: boolean;
  /** A change's old and new: the strips that differ ringed. */
  changes?: boolean;
  /** Every caption it may take, others' in its place too, for the drawing to stay where it is. */
  captions?: readonly (string | undefined)[];
  className?: string;
}) {
  const both = Boolean(before && after);
  const [ownSide, setOwnSide] = useState<SectionSide>("after");
  const side = both ? (sideProp ?? ownSide) : after ? "after" : "before";
  const slots = useMemo(() => slotsOf(before?.lanes ?? [], after?.lanes ?? [], { cycling: true }), [before, after]);
  const levels = Boolean(before?.decks.length || after?.decks.length);
  const t = useMorph(side);
  const [ref, box] = useWidth();
  const [lit, setLit] = useState<number>();
  const [litLevel, setLitLevel] = useState<Lit>();
  // A row of the table picked out, and so what's used for it.
  const [use, setUse] = useState<Use>();
  const [of, setOf] = useState(id);
  if (of !== id) {
    setOf(id);
    setLit(undefined);
    setLitLevel(undefined);
    setUse(undefined);
  }
  const layout = (side === "after" ? after : before) ?? nothing;
  const deck = levels && litLevel?.deck ? layout.decks.find(({ id }) => id === litLevel.deck) : undefined;
  const picked = levels ? litLevel && (litLevel.deck ? deck?.tubes[litLevel.tube!] : layout.lanes)?.[litLevel.index] : lit === undefined ? undefined : slots[lit]?.[side];
  const uses = use && !picked ? usedFor(use) : undefined;
  const choose = (next: SectionSide) => {
    setOwnSide(next);
    onSide?.(next);
  };
  const frame = levels ? levelsFrame(before ?? nothing, after ?? nothing, box) : { scale: sharedScale(slots, box), middle: box / 2 };
  const label = `Gatesnitt ${side === "after" ? "som planlagt" : "i dag"}, fra venstre: ${spokenLayout(layout, bearing)}`;
  return (
    <div className={className} data-cross-section={side}>
      {(heading || both) && (
        <div className={segmentedHeadLine}>
          {heading}
          {both && (
            <SideChoice side={side} names={names} onSide={choose} />
          )}
        </div>
      )}
      {under}
      <p className={cx(textRoom, "mt-2 min-h-5 text-sm leading-5 text-muted")} data-room={unbroken(longest(captions))} data-section-caption>
        <span>
          {unbroken(
            picked
            ? [kindLabel(picked), widthText(picked), directionText(picked.dir, bearing), deck && (deck.name ?? deckInfo[deck.form].name)].filter(Boolean).join(" · ")
            : use
              ? captionOf(use, layout)
              : layoutCaption(layout),
          )}
        </span>
      </p>
      <div ref={ref} className="mt-2 w-full scroll-mt-4" data-section-drawing>
        {box > 0 &&
          (levels ? (
            <LevelsDrawing before={before} after={after} side={side} t={t} box={box} lit={picked && litLevel} uses={uses} onLit={setLitLevel} label={label} bearing={bearing} changes={changes} />
          ) : (
            <SectionDrawing slots={slots} side={side} t={t} box={box} lit={picked && lit} uses={uses} onLit={setLit} label={label} bearing={bearing} changes={changes} />
          ))}
        {box > 0 && before?.lanes.length && after?.lanes.length ? <OtherLayout slots={slots} side={side} t={t} box={box} {...frame} names={names ?? sideNames} uses={uses} onSide={choose} /> : null}
      </div>
      {shares && Boolean(before?.lanes.length || after?.lanes.length) && (
        <ShareTable heading={levels ? "På bakken" : "Gatebredden går til"} before={before} after={after} side={side} compared={compared} lit={picked ? undefined : use} onLit={setUse} />
      )}
    </div>
  );
}

/** One layout alone, for the editor, which puts its handles `over` the drawing. */
export function LayoutDrawing({
  lanes,
  bearing,
  hold,
  picked,
  today,
  roomFrom,
  like,
  over,
}: {
  lanes: Lane[];
  bearing?: number;
  hold?: Hold;
  picked?: number;
  today?: number;
  /** Strips are being added to a street this wide: trees have room from the start, so what's under the drawing stays put. */
  roomFrom?: number;
  /** Shown for a moment in place of these: no larger than they're drawn, on their ground. */
  like?: Lane[];
  over: (drawn: Drawn) => ReactNode;
}) {
  const [ref, box] = useWidth();
  const slots = useMemo(() => lanes.map((lane, index): Slot => ({ key: String(index), after: lane })), [lanes]);
  const scaleOf = (width: number) => Math.min(largest, (box - 2) / Math.max(width, today ?? 0, 1));
  const room = roomFrom !== undefined && baseUnder(treesSky, scaleOf(roomFrom)) + dims + 4 + (today ? todayLine : 0);
  const stead = like && { scale: scaleOf(totalWidth(like)), base: baseUnder(skyOf(like.map((lane): Slot => ({ key: "", after: lane })), 1), scaleOf(totalWidth(like))) };
  return (
    <div ref={ref} className="flex w-full flex-col justify-end" style={room ? { minHeight: room } : undefined}>
      {box > 0 && <SectionDrawing slots={slots} side="after" t={1} box={box} hold={hold ?? stead} label={`Gatesnitt fra venstre: ${spoken(lanes, bearing)}`} bearing={bearing} picked={picked ?? "none"} today={today} over={over} />}
    </div>
  );
}
