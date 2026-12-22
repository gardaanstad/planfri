/**
 * A section with levels over and under its ground, drawn to scale: a road
 * under a lid with what's on the lid, a tunnel's tubes in the rock as N500
 * shapes them, a bridge over (lib/street-levels.ts). The ground it all lies
 * in is drawn as deep as it is, but for rock no one needs to see, left out
 * at a wavy break. Between today's and the planned, levels alike go to their
 * new place and the rest come and go, never past the ground they lie in.
 */
import { type ReactNode, useId } from "react";
import { cx } from "../lib/cn";
import { type Deck, type Lane, type SectionLayout, compassName, deckInfo, levelText, totalWidth } from "../lib/street";
import { boxInside, boxRoof, boxWall, bridgeSlab, deckReach, lining, profileName, stackOf, tubesOf, tunnelOutline, tunnelProfile, under } from "../lib/street-levels";
import { type Slot, slotsOf } from "../lib/street-slots";
import type { SectionSide } from "../lib/street-view";
import { Occupant } from "./street-figures";
import { Changes, type LitSlots, StripRow, TotalLine, Widths, depth, facesLeft, groundDepth, groundOf, layRow, raised, skyOf, slowLane, smallWord, widthOfRow } from "./street-strips";

/** Room under a level for its widths and its name, in pixels, under the ground's own strips, there with the whole's width too, and under it all for which side is which. */
const foot = 42;
const groundFoot = 24;
const totalFoot = 38;
const sidesFoot = 16;
/** A name's second line. */
const lineHeight = 12;
const largest = 28;

/** A level in both layouts, or in one. */
type Pair = { key: string; before?: Deck; after?: Deck };
function pairsOf(before: readonly Deck[], after: readonly Deck[]): Pair[] {
  const left = [...before];
  const take = (deck: Deck) => {
    const at = [left.findIndex(({ id }) => id === deck.id), left.findIndex(({ form }) => form === deck.form)].find((one) => one >= 0) ?? -1;
    return at >= 0 && left[at].form === deck.form ? left.splice(at, 1)[0] : undefined;
  };
  const pairs = after.map((deck): Pair => ({ key: deck.id, before: take(deck), after: deck }));
  return [...pairs, ...left.map((deck): Pair => ({ key: `gone ${deck.id}`, before: deck }))];
}
/** How much of what's only in one of the two shows on the way: gone, or not yet there, by half way. */
const coming = (t: number) => Math.max(0, 2 * t - 1);
const mix = (a: number | undefined, b: number | undefined, t: number) => (a ?? b ?? 0) * (1 - t) + (b ?? a ?? 0) * t;

/** What of the drawing is a level's, or one of its tubes', in pixels, for an editor to put its holds on. */
export type LevelBox = { deck?: string; tube?: number; /** A bored tunnel's, round over. */ arched?: boolean; x: number; y: number; width: number; height: number };
export type LaidLevels = { scale: number; boxes: LevelBox[]; /** Where the ground is, its middle, and how far down the earth's drawn. */ ground: number; middle: number; earth: number; /** Where each level's drawn, in metres under the ground. */ at: ReadonlyMap<string, number> };
/** A level in a hand, `at` where it's pulled: the rest of the drawing stands as it was then, no rock left out. Let go, it settles as `share` goes from 1 to 0. */
export type LevelsHold = Pick<LaidLevels, "scale" | "ground" | "middle" | "earth" | "at"> & { share: number };

export type Lit = { deck?: string; tube?: number; index: number };
const sameLit = (a: Lit | undefined, b: Lit) => a?.deck === b.deck && a?.tube === b.tube && a?.index === b.index;

/** One scale for both layouts, wide enough for all in either, and where the ground's middle lies in the box, in pixels. */
export function levelsFrame(was: SectionLayout, is: SectionLayout, box: number) {
  const halves = [was, is].map(({ lanes }) => totalWidth(lanes) / 2);
  const decks = [...was.decks, ...is.decks].map((deck) => ({ at: deck.offset ?? 0, reach: deckReach(deck) }));
  const west = Math.min(...halves.map((half) => -half), ...decks.map(({ at, reach }) => at - reach), -4);
  const east = Math.max(...halves, ...decks.map(({ at, reach }) => at + reach), 4);
  const scale = Math.min(largest, (box - 2) / (east - west));
  return { scale, middle: box / 2 - ((west + east) / 2) * scale };
}

export function LevelsDrawing({
  before,
  after,
  side,
  t,
  box,
  lit,
  uses,
  onLit,
  label,
  bearing,
  hold,
  changes = false,
  over,
}: {
  before?: SectionLayout;
  after?: SectionLayout;
  side: SectionSide;
  t: number;
  box: number;
  /** A strip picked out, or those a row of the table under it tells of: the rest step back. */
  lit?: Lit;
  uses?: (lane: Lane, deck?: Deck) => boolean;
  onLit?: (lit: Lit | undefined) => void;
  label: string;
  /** The way it's looked along, for which side is which. */
  bearing?: number;
  hold?: LevelsHold;
  /** What differs between the two picked out, in a review. */
  changes?: boolean;
  over?: (laid: LaidLevels) => ReactNode;
}) {
  const none: SectionLayout = { lanes: [], decks: [] };
  const [was, is] = [before ?? after ?? none, after ?? before ?? none];
  const surface = slotsOf(was.lanes, is.lanes, { cycling: true });
  const pairs = pairsOf(was.decks, is.decks);
  const middleOf = (deck: Deck) => deck.offset ?? 0;

  const kept = (own: number, held: number | undefined) => mix(own, held, hold?.share ?? 0);
  const frame = levelsFrame(was, is, box);
  const [scale, middle] = [kept(frame.scale, hold?.scale), kept(frame.middle, hold?.middle)];
  const decks = [...was.decks, ...is.decks];
  const deep = groundDepth(scale);
  // A name too long for the box takes two lines, wherever one does.
  const broken = decks.some((deck) => titleOf(deck, box).length > 1) ? lineHeight : 0;

  const stacks = [was, is].map((layout) => stackOf(layout.decks, layout.lanes.length ? (groundFoot + deep) / scale : 1.6, (foot + broken + deep) / scale - depth));
  const levelOf = ({ before, after }: Pair) => kept(mix(before && stacks[0].at.get(before.id), after && stacks[1].at.get(after.id), t), after && hold?.at.get(after.id));
  /** Whether each has a level under its ground, and how much of the ground's own look shows on the way. */
  const dug = [was, is].map((layout) => layout.decks.some(under));
  const buried = dug[0] || dug[1];
  const earthy = dug[0] === dug[1] ? Number(dug[0]) : dug[1] ? t : 1 - t;
  const open = dug[0] === dug[1] ? Number(!dug[0]) : coming(1 - earthy);
  const skies = [was, is].map((layout, i) => {
    const bridges = layout.decks.filter((deck) => !under(deck)).map((deck) => -stacks[i].at.get(deck.id)! + Math.max(...deck.tubes.map((lanes) => skyOf(slotsOf([], lanes), 1))) + (16 + broken) / scale);
    return Math.max(1.4, skyOf(slotsOf([], layout.lanes), 1), ...bridges);
  });
  // The ground stays where it is between the two, under the taller of their skies.
  const ground = kept(Math.max(...skies) * scale, hold?.ground);
  const below = (i: number) => (dug[i] ? stacks[i].down * scale + 6 : deep + groundFoot);
  // Under a level pulled further down it goes on.
  const pulledTo = hold && Math.max(hold.earth, ...is.decks.filter(under).map((deck) => ground + (hold.at.get(deck.id) ?? 0) * scale + deep + foot + broken + 6));
  const earth = kept(ground + mix(below(0), below(1), t), pulledTo);
  const footOf = (i: number) => (!dug[i] ? totalFoot - groundFoot : bearing === undefined ? 0 : sidesFoot);
  const bottom = earth + mix(footOf(0), footOf(1), t);
  const earthPath = `M 0 ${ground} H ${box} V ${earth - 10} Q ${box} ${earth} ${box - 10} ${earth} H 10 Q 0 ${earth} 0 ${earth - 10} Z`;
  const clip = `earth-${useId().replace(/\W/g, "")}`;

  const wide = widthOfRow(surface, t) * scale;
  const surfaceRow = layRow(surface, { t, left: middle - wide / 2, scale, ground });
  const laid = pairs.map((pair) => {
    const deck = (pair.after ?? pair.before)!;
    const opacity = pair.before && pair.after ? 1 : coming(pair.after ? t : 1 - t);
    const floor = ground + levelOf(pair) * scale;
    const centre = middle + mix(pair.before && middleOf(pair.before), pair.after && middleOf(pair.after), t) * scale;
    const [from, to] = [pair.before ?? deck, pair.after ?? deck].map(tubesOf);
    const tubes = Array.from({ length: Math.max(from.length, to.length) }, (_, i) => {
      const [a, b] = [from[i], to[i]];
      const slots: Slot[] = slotsOf(a?.lanes ?? b.lanes, b?.lanes ?? a.lanes, { cycling: true });
      const width = widthOfRow(slots, t);
      const left = centre + (mix(a?.from, b?.from, t) + (mix(a?.width, b?.width, t) - width) / 2) * scale;
      return { index: i, slots, width, left, opacity: a && b ? 1 : coming(b ? t : 1 - t), row: layRow(slots, { t, left, scale, ground: floor }), lanes: (b ?? a).lanes };
    });
    return { key: pair.key, deck, opacity, floor, centre, tubes, base: floor + (under(deck) ? deep : depth * scale) };
  });
  const shown = laid.filter(({ opacity }) => opacity > 0.02);
  const cuts = [...stacks[0].cuts.map((at) => ({ at, opacity: coming(1 - t) })), ...stacks[1].cuts.map((at) => ({ at, opacity: coming(t) }))].map((cut) => ({ ...cut, opacity: cut.opacity * (1 - (hold?.share ?? 0)) })).filter(({ opacity }) => opacity > 0.02);

  const boxes: LevelBox[] = [
    ...(is.lanes.length || was.lanes.length ? [{ x: middle - wide / 2, y: Math.max(0, ground - skyOf(surface, t) * scale), width: wide, height: skyOf(surface, t) * scale + deep }] : []),
    ...shown.flatMap(({ deck, floor, base, tubes }) =>
      tubes.map(({ index, left, width }) => {
        const high = deck.form === "bridge" ? 3.4 : deck.form === "box" ? boxInside : tunnelProfile(Math.max(3, width)).height;
        return { deck: deck.id, tube: index, arched: deck.form === "bore", x: left, y: floor - high * scale, width: width * scale, height: high * scale + base - floor };
      }),
    ),
  ];
  /** A strip pointed at, in any level. */
  const spots = (row: typeof surfaceRow, top: number, base: number, of: Omit<Lit, "index">) =>
    onLit &&
    row
      .filter(({ slot, width }) => slot[side] && width >= 0.25)
      .map(({ slot, x, width }, index) => {
        const one: Lit = { ...of, index };
        return (
          <rect
            key={slot.key}
            x={x}
            y={top}
            width={width}
            height={Math.max(0, base - top)}
            fill="transparent"
            onPointerEnter={(event) => event.pointerType === "mouse" && onLit(one)}
            onPointerDown={(event) => event.pointerType !== "mouse" && onLit(sameLit(lit, one) ? undefined : one)}
            data-strip={slot[side]!.kind}
          />
        );
      });
  /** The slots of a row that are lit: a strip's by its place among those of the side shown, or every one so used. */
  const litIn = (row: typeof surfaceRow, of: Omit<Lit, "index">, deck?: Deck): LitSlots => {
    if (!lit && !uses) return undefined;
    const strips = row.filter(({ slot, width }) => slot[side] && width >= 0.25);
    const found = lit ? (lit.deck === of.deck && lit.tube === of.tube ? strips.slice(lit.index, lit.index + 1) : []) : strips.filter(({ slot }) => uses!(slot[side]!, deck));
    return new Set(found.map(({ index }) => index));
  };
  const surfaceLit = litIn(surfaceRow, {});
  const surfaceNow = side === "after" ? is : was;
  /** A level: what holds it, what runs in it with its widths, and its name. */
  const level = ({ key, deck, opacity, floor, base, tubes, centre }: (typeof laid)[number]) => {
    const sole = Math.max(boxWall * scale, deep + 1);
    const wide = deck.form === "box" ? floor + sole : base + 1;
    const lines = titleOf(deck, box);
    const half = Math.max(...lines.map(smallWord)) / 2;
    return (
      <g key={key} opacity={opacity}>
        <Shell deck={deck} tubes={tubes} floor={floor} scale={scale} sole={sole} />
        {tubes.map(({ index, row, opacity: own }) => {
          const lit = litIn(row, { deck: deck.id, tube: index }, deck);
          return (
            <g key={index} opacity={own}>
              {changes && <Changes laid={row} base={base} scale={scale} t={t} />}
              <StripRow laid={row} ground={floor} base={base} scale={scale} t={t} lit={lit} />
              {under(deck) && <Widths small laid={row} base={wide} t={t} lit={lit} changes={changes} />}
            </g>
          );
        })}
        {lines.map((line, i) => (
          <text
            key={i}
            className="fill-ink-soft text-2xs font-medium"
            textAnchor="middle"
            x={Math.min(box - half - 4, Math.max(half + 4, centre))}
            y={under(deck) ? wide + 36 + i * lineHeight : floor - Math.max(...tubes.map(({ slots }) => skyOf(slots, t))) * scale - 3 - (lines.length - 1 - i) * lineHeight}
          >
            {line}
          </text>
        ))}
      </g>
    );
  };

  return (
    <div className="relative" style={{ height: bottom }}>
      <svg
        width={box}
        height={bottom}
        viewBox={`0 0 ${box} ${bottom}`}
        role="img"
        aria-label={label}
        className="block overflow-visible select-none"
        onPointerLeave={onLit && ((event) => event.pointerType === "mouse" && onLit(undefined))}
      >
        {buried && (
          <clipPath id={clip}>
            <path d={earthPath} />
          </clipPath>
        )}
        {buried && earthy > 0 && (
          <g opacity={earthy}>
            <path className="fill-street-earth" d={earthPath} />
            {/* Where the ground goes on beside what's drawn on it. */}
            <rect className="fill-street-green" shapeRendering="crispEdges" x={0} y={ground - 1} width={box} height={3} />
          </g>
        )}
        <g clipPath={buried ? `url(#${clip})` : undefined}>
          {cuts.map(({ at, opacity }) => (
            <Break key={at} y={ground + at * scale} width={box} opacity={opacity} />
          ))}
          {shown.filter(({ deck }) => under(deck)).map(level)}
        </g>
        {/* What stands on the ground, before the ground's own strips. */}
        {shown
          .filter(({ deck }) => !under(deck))
          .map(({ key, opacity, floor, tubes }) =>
            tubes.map(({ index, left, width }) => (
              <rect key={`${key} ${index}`} className="fill-street-kerb" opacity={opacity} x={left + (width * scale) / 2 - 0.55 * scale} y={floor} width={1.1 * scale} height={Math.max(0, ground - floor)} />
            )),
          )}
        <StripRow laid={surfaceRow} ground={ground} base={ground + deep} scale={scale} t={t} lit={surfaceLit} />
        <Widths laid={surfaceRow} base={ground + deep} t={t} lit={surfaceLit} />
        {open > 0 && surfaceNow.lanes.length > 0 && (
          <TotalLine left={middle - wide / 2} right={middle + wide / 2} y={ground + deep + 29.5} total={wide / scale} about={surfaceNow.lanes.some(({ about }) => about)} bearing={bearing} opacity={open} />
        )}
        {buried && bearing !== undefined && open < 1 && (
          <g className="fill-muted text-2xs" opacity={coming(earthy)}>
            <text x={2} y={bottom - 2}>
              {compassName(bearing - 90)}
            </text>
            <text x={box - 2} y={bottom - 2} textAnchor="end">
              {compassName(bearing + 90)}
            </text>
          </g>
        )}
        {shown.filter(({ deck }) => !under(deck)).map(level)}
        {spots(surfaceRow, 0, ground + deep + 18, {})}
        {shown.map(({ deck, floor, base, tubes }) => tubes.map(({ index, row }) => <g key={`${deck.id} ${index}`}>{spots(row, floor - (under(deck) ? 5 : 3.4) * scale, base + (under(deck) ? 18 : 0), { deck: deck.id, tube: index })}</g>))}
      </svg>
      {over?.({ scale, boxes, ground, middle, earth, at: new Map(laid.map(({ deck, floor }) => [deck.id, (floor - ground) / scale])) })}
    </div>
  );
}

/** "Høviktunnelen · T14 · 22 m ned", its name on a line of its own where the box is too narrow for it all. */
function titleOf(deck: Deck, box: number) {
  const name = deck.name ?? deckInfo[deck.form].name;
  const rest = [deck.form === "bore" && [...new Set(deck.tubes.map(profileName))].join(" + "), levelText(deck)].filter(Boolean).join(" · ");
  const whole = [name, rest].filter(Boolean).join(" · ");
  return rest && smallWord(whole) > box - 8 ? [name, rest] : [whole];
}

/** A layout in small, filling a card, for choosing it by: its ground and what's on it, and its levels. */
export function SectionThumb({ layout: { lanes, decks } }: { layout: SectionLayout }) {
  const half = totalWidth(lanes) / 2;
  const reach = Math.max(6, half, ...decks.map((deck) => Math.abs(deck.offset ?? 0) + deckReach(deck))) * 1.08;
  const { at } = stackOf(decks, 2);
  const [low, high] = [Math.max(0, ...at.values()), Math.max(0, ...[...at.values()].map((level) => -level))];
  // The card's shape, in metres: as wide as the widest, or as tall as it all needs.
  const sky = high + 5.4;
  const deep = low ? low + 2 : 2.4;
  const wide = Math.max(reach * 2, (sky + deep) / 0.75);
  const tall = wide * 0.75;
  const ground = low || high ? sky + (tall - sky - deep) / 2 : tall * 0.72;
  return (
    <svg className="size-full" viewBox={`${-wide / 2} ${-ground} ${wide} ${tall}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {low > 0 && <rect className="fill-street-earth" x={-wide / 2} y={0} width={wide} height={tall} />}
      {low > 0 && <rect className="fill-street-green" x={-wide / 2} y={-0.1} width={wide} height={0.4} />}
      <LayoutShape layout={{ lanes, decks }} at={at} />
    </svg>
  );
}

/** How much a layout takes, in metres, from its ground's middle: to each side, up and down. */
export function sectionExtent({ lanes, decks }: SectionLayout) {
  const { at } = stackOf(decks, 2);
  const levels = decks.map((deck) => ({ deck, level: at.get(deck.id)! }));
  const deepest = Math.max(0, ...levels.map(({ level }) => level));
  return {
    reach: Math.max(totalWidth(lanes) / 2, ...decks.map((deck) => Math.abs(deck.offset ?? 0) + deckReach(deck))),
    up: Math.max(skyOf(slotsOf([], lanes), 1), ...levels.map(({ deck, level }) => (under(deck) ? 0 : 3.4 - level))),
    down: deepest ? deepest + 1.6 : 0.8,
  };
}
/** A layout as a picture of its own, without a word, `reach` metres to each side of its ground's middle (the share image's, lib/server/share-street.tsx). */
export function SectionPicture({ layout, reach }: { layout: SectionLayout; reach: number }) {
  const { up, down } = sectionExtent(layout);
  const { at } = stackOf(layout.decks, 2);
  const buried = layout.decks.some(under);
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`${-reach} ${-up} ${reach * 2} ${up + down}`}>
      {buried && <rect className="fill-street-earth" x={-reach} y={-2} width={reach * 2} height={down + 2} rx={0.8} />}
      {/* Its corners are round at its foot alone. */}
      {buried && <rect className="fill-canvas" x={-reach} y={-2.1} width={reach * 2} height={2.1} />}
      {buried && <rect className="fill-street-green" x={-reach} y={-0.1} width={reach * 2} height={0.4} />}
      <LayoutShape layout={layout} at={at} />
    </svg>
  );
}

/** A layout's strips and levels in metres, about its ground's middle, each level where it's `at`. */
function LayoutShape({ layout: { lanes, decks }, at }: { layout: SectionLayout; at: ReadonlyMap<string, number> }) {
  const row = (strips: readonly Lane[], left: number, floor: number, key: string) => {
    let x = left;
    return strips.map((lane, i) => {
      const from = x;
      x += lane.width;
      const top = floor - (raised(lane) ? 0.3 : 0);
      return (
        <g key={`${key} ${i}`}>
          <rect className={groundOf(lane)} x={from} y={top} width={lane.width + 0.03} height={floor + 0.8 - top} />
          <g transform={`translate(${from + lane.width / 2} ${top})`}>
            <Occupant lane={lane} width={lane.width} seed={i} heavy={slowLane(strips, i)} left={facesLeft(strips, i)} />
          </g>
        </g>
      );
    });
  };
  return (
    <>
      {row(lanes, -totalWidth(lanes) / 2, 0, "ground")}
      {decks.map((deck) => {
        const floor = at.get(deck.id)!;
        const tubes = tubesOf(deck).map(({ lanes: strips, from, width }, index) => ({ index, lanes: strips, width, opacity: 1, left: (deck.offset ?? 0) + from }));
        return (
          <g key={deck.id}>
            {!under(deck) && tubes.map(({ index, left, width }) => <rect key={index} className="fill-street-kerb" x={left + width / 2 - 0.5} y={floor} width={1} height={-floor} />)}
            <Shell deck={deck} tubes={tubes} floor={floor} scale={1} />
            {tubes.map(({ index, lanes: strips, left }) => row(strips, left, floor, `${deck.id} ${index}`))}
          </g>
        );
      })}
    </>
  );
}

/** What holds a level: a tunnel's lining round each tube, a lid's walls and roof, down to its `sole`, a bridge's slab and rails. */
function Shell({ deck: { form }, tubes, floor, scale, sole = boxWall * scale }: { deck: Deck; tubes: { index: number; left: number; width: number; opacity: number; lanes: Lane[] }[]; floor: number; scale: number; sole?: number }) {
  if (form === "bore")
    return tubes.map(({ index, left, width, opacity }) => {
      const centre = left + (width * scale) / 2;
      const path = (more: number) => `M ${tunnelOutline(Math.max(3, width), more).map(([x, up]) => `${(centre + x * scale).toFixed(1)} ${(floor - up * scale).toFixed(1)}`).join(" L ")} Z`;
      return (
        <g key={index} opacity={opacity}>
          <path className="fill-street-kerb" d={path(lining)} />
          <path className="fill-street-tube" d={path(0)} />
        </g>
      );
    });
  const first = tubes[0];
  const last = tubes[tubes.length - 1];
  const [left, right] = [first.left, last.left + last.width * scale];
  if (form === "box")
    return (
      <>
        <rect className="fill-street-kerb" x={left - boxWall * scale} y={floor - (boxInside + boxRoof) * scale} width={right - left + boxWall * 2 * scale} height={(boxInside + boxRoof) * scale + sole} rx={2} />
        {tubes.map(({ index, left, width }) => (
          <rect key={index} className="fill-street-tube" x={left} y={floor - boxInside * scale} width={width * scale} height={boxInside * scale} />
        ))}
      </>
    );
  // Its slab, thinner toward its edges, and a rail along each.
  return tubes.map(({ index, left, width, opacity }) => {
    const [a, b] = [left - 0.3 * scale, left + (width + 0.3) * scale];
    const lean = Math.min(1.6, width / 4) * scale;
    return (
      <g key={index} opacity={opacity} className="fill-street-kerb">
        <path d={`M ${a} ${floor} H ${b} V ${floor + 0.45 * scale} L ${b - lean} ${floor + bridgeSlab * scale} H ${a + lean} L ${a} ${floor + 0.45 * scale} Z`} />
        <rect x={a} y={floor - 1.1 * scale} width={Math.max(1, 0.12 * scale)} height={1.1 * scale} />
        <rect x={b - Math.max(1, 0.12 * scale)} y={floor - 1.1 * scale} width={Math.max(1, 0.12 * scale)} height={1.1 * scale} />
      </g>
    );
  });
}

/** Where rock is left out: the two edges of a tear across the drawing. */
function Break({ y, width, opacity }: { y: number; width: number; opacity: number }) {
  const waves = Math.max(4, Math.round(width / 46));
  const step = width / waves;
  const wave = (at: number, back = false) => {
    const from = back ? width : 0;
    const way = back ? -1 : 1;
    return Array.from({ length: waves }, (_, i) => `Q ${from + way * step * (i + 0.5)} ${at + (i % 2 === (back && waves % 2 === 0 ? 1 : 0) ? -5 : 5)} ${from + way * step * (i + 1)} ${at}`).join(" ");
  };
  return (
    <g opacity={opacity}>
      <path className="fill-surface" d={`M 0 ${y - 3} ${wave(y - 3)} L ${width} ${y + 3} ${wave(y + 3, true)} Z`} />
      <path className={cx("fill-none stroke-border-strong")} strokeWidth={1} d={`M 0 ${y - 3} ${wave(y - 3)} M ${width} ${y + 3} ${wave(y + 3, true)}`} />
    </g>
  );
}
