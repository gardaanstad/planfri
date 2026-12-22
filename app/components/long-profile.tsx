/**
 * A road from end to end seen from its side, each section by its letter
 * where it's cut: where it runs on the ground, dips under a lid or into the
 * rock and lifts onto a bridge, how far, and what those are called. It's
 * the way to choose between a road's sections, and in the editor where each
 * takes over is pulled along it. Lengths are to scale, depths only told
 * apart. A street that stays on the ground is seen from above instead, each
 * stretch its strips (`Flat`), in the same room.
 */
import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useMemo, useRef, useState } from "react";
import { cx } from "../lib/cn";
import type { Point } from "../lib/data";
import { type CrossSection, type Deck, type Lane, deckInfo, layoutOf, mainDeck, sectionLetter, totalWidth, turned } from "../lib/street";
import { hasLevels } from "../lib/street-levels";
import { bearingOf, distinct, groundLine, lengthOf, sectionStretches, opposed } from "../lib/street-line";
import type { SectionSide } from "../lib/street-view";
import { profileEdge, profileLetter } from "../lib/ui";
import { groundOf } from "./street-strips";
import { useWidth } from "./use-width";

/** The drawing's measures, in pixels: the ground from the top, and how far under it the drawing goes. */
const sky = 44;
const earth = 42;
const names = 30;
/** How far over or under the ground a level is drawn. */
const drop = (deck: Deck | undefined) => (!deck ? 0 : deck.form === "bridge" ? -14 : deck.form === "box" ? 17 : 25);
/** How long, in pixels, the road takes from one level to the next. */
const ramp = 13;

/** So many places from one to another, as far apart: each in the middle of its part, or the first and last at the `ends`. */
const evenly = (count: number, from: number, to: number, ends = false) =>
  Array.from({ length: count }, (_, i) => from + ((to - from) * (ends ? i : i + 0.5)) / (ends ? count - 1 : count));

/** "500 m", "1,9 km". */
export const lengthText = (metres: number) => (metres >= 995 ? `${(Math.round(metres / 100) / 10).toString().replace(".", ",")} km` : `${Math.round(metres / 10) * 10} m`);

type Stretch = { index: number; section: CrossSection; /** Its strips on the ground, from the line's left. */ lanes: readonly Lane[]; along: number; from: number; to: number; /** The one the road runs in, and all it has. */ deck?: Deck; decks: Deck[]; trees: boolean };

export default function LongProfile({
  line,
  sections,
  side,
  current,
  onPick,
  onFrom,
}: {
  line: readonly Point[];
  sections: readonly CrossSection[];
  side: SectionSide;
  current: number;
  onPick: (index: number) => void;
  /** Where the editor lets a section take over somewhere else: how far along the line, 0–1, and whether it's let go. */
  onFrom?: (index: number, share: number, free: boolean) => void;
}) {
  const [ref, width] = useWidth();
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const [over, setOver] = useState<number>();
  const ground = useMemo(() => groundLine(distinct(line)), [line]);
  const length = lengthOf(ground);
  const stretches = useMemo(
    () =>
      sectionStretches(ground, sections).map(({ section, along, dir, from, to }): Stretch => {
        const layout = layoutOf(section, side) ?? layoutOf(section, side === "after" ? "before" : "after");
        const lanes = layout?.lanes ?? [];
        return { index: sections.indexOf(section), section, lanes: section.bearing !== undefined && opposed(section.bearing, bearingOf(dir)) ? turned(lanes) : lanes, along, from, to, deck: layout && mainDeck(layout), decks: layout?.decks ?? [], trees: Boolean(layout?.lanes.some((lane) => lane.trees)) };
      }),
    [ground, sections, side],
  );
  if (!stretches.length) return null;
  const flat = !hasLevels(sections);
  const x = (metres: number) => 1 + (metres / length) * (width - 2);
  const height = sky + earth + names;

  // Letters stand over their cuts, clear of each other.
  const letters = stretches.map(({ along }) => x(along));
  for (let i = 1; i < letters.length; i++) letters[i] = Math.max(letters[i], letters[i - 1] + 24);
  for (let i = letters.length - 1; i >= 0; i--) letters[i] = Math.min(letters[i], i === letters.length - 1 ? width - 11 : letters[i + 1] - 24);

  /** The road's height at a place, easing from one stretch's level to the next about where they meet. */
  const roadAt = (at: number) => {
    let y = drop(stretches[0].deck);
    for (let i = 1; i < stretches.length; i++) {
      const [before, after] = [drop(stretches[i - 1].deck), drop(stretches[i].deck)];
      if (before === after) continue;
      // The slope lies in the open: before a portal going down, after it coming up.
      const open = before < after ? -1 : 1;
      const from = x(stretches[i].from) + (open < 0 ? -ramp : 0);
      const t = Math.min(1, Math.max(0, (at - from) / ramp));
      y += (after - before) * (t * t * (3 - 2 * t));
    }
    return sky + y;
  };
  const places = evenly(Math.max(2, Math.ceil(width / 2)), 1, width - 1, true);
  const road = places.map((at) => `${at.toFixed(1)} ${roadAt(at).toFixed(1)}`).join(" L ");
  const under = ({ deck }: Stretch) => deck?.form === "bore" || deck?.form === "box";
  // Out in the open on its way down, there's no ground over it.
  const cuttings = stretches
    .filter((stretch) => !under(stretch))
    .map(({ from, to }) => {
      const [a, b] = [x(from), x(to)];
      const floor = [a, ...places.filter((at) => at > a && at < b), b].map((at) => `${at.toFixed(1)} ${Math.max(sky, roadAt(at)).toFixed(1)}`);
      return `M ${a} ${sky} L ${floor.join(" L ")} L ${b} ${sky} Z`;
    })
    .join(" ");

  const move = (event: ReactKeyboardEvent, i: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = stretches[(i + step + stretches.length) % stretches.length].index;
    onPick(next);
    buttons.current.get(next)?.focus();
  };
  return (
    <div ref={ref} className="relative mt-3 w-full select-none" style={{ height }} data-long-profile>
      {width > 0 && (
        <>
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block" aria-hidden="true" onPointerLeave={() => setOver(undefined)}>
            {!flat && (
              <>
                <path className="fill-street-earth" d={`M 0 ${sky} H ${width} V ${sky + earth - 8} Q ${width} ${sky + earth} ${width - 8} ${sky + earth} H 8 Q 0 ${sky + earth} 0 ${sky + earth - 8} Z`} />
                <rect className="fill-street-green" x={0} y={sky - 1} width={width} height={2} />
                <path className="fill-surface" d={cuttings} />
              </>
            )}
            {/* The stretch chosen, and the one pointed at, from the sky to the ground's foot. */}
            {stretches.map(({ index, from, to }) => (
              <rect
                key={index}
                className={cx(index === current ? "fill-ink/[0.07]" : index === over ? "fill-ink/[0.04]" : "fill-transparent", "cursor-pointer")}
                x={x(from)}
                y={24}
                width={Math.max(0, x(to) - x(from))}
                height={sky + earth - 24}
                onPointerEnter={(event) => event.pointerType === "mouse" && setOver(index)}
                onClick={() => onPick(index)}
              />
            ))}
            {flat ? (
              <Flat stretches={stretches} x={x} />
            ) : (
              <g className="pointer-events-none">
                {stretches.map(({ index, from, to, deck: main, decks, trees }) => {
                  const [a, b] = [x(from), x(to)];
                  return (
                    <g key={index}>
                      {trees && decks.length > 0 && evenly(Math.floor((b - a) / 14), a, b).map((at, i) => <circle key={i} className="fill-street-tree" cx={at} cy={sky - 4} r={3.2} />)}
                      {decks.map((deck) => (
                        <Level key={deck.id} deck={deck} from={a} to={b} main={deck === main} />
                      ))}
                    </g>
                  );
                })}
                <path className="fill-none stroke-street-asphalt" strokeWidth={3} strokeLinejoin="round" d={`M ${road}`} />
              </g>
            )}
            {/* From each letter down to where its section is cut. */}
            {stretches.map(({ index, along }, i) => (
              <path key={index} className={cx("fill-none", index === current ? "stroke-ink" : "stroke-border-strong")} strokeWidth={index === current ? 1.5 : 1} d={`M ${letters[i]} 21 L ${x(along)} 28 V ${flat ? flatTop : roadAt(x(along)) - 2}`} />
            ))}
            {stretches.map((stretch) => {
              const [a, b] = [x(stretch.from), x(stretch.to)];
              const called = stretch.deck ? (stretch.deck.name ?? deckInfo[stretch.deck.form].name) : stretch.section.name;
              const long = lengthText(stretch.to - stretch.from);
              // Named where there's room; the letter says the rest.
              const fits = called !== undefined && called.length * 5.6 < b - a - 4;
              return (
                <g key={stretch.index} className={cx("text-2xs", stretch.index === current ? "fill-ink font-medium" : "fill-muted")} textAnchor="middle">
                  {fits && (
                    <text x={(a + b) / 2} y={sky + earth + 13}>
                      {called}
                    </text>
                  )}
                  {b - a > 30 && (
                    <text className="font-normal tabular-nums" x={(a + b) / 2} y={sky + earth + (fits ? 25 : 13)}>
                      {long}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          <div role="radiogroup" aria-label="Snitt langs veien">
            {stretches.map(({ index, section }, i) => (
              <button
                key={index}
                ref={(element) => {
                  if (element) buttons.current.set(index, element);
                  else buttons.current.delete(index);
                }}
                type="button"
                role="radio"
                aria-checked={index === current}
                aria-label={`Snitt ${sectionLetter(index)}${section.name ? `: ${section.name}` : ""}`}
                data-tooltip={section.name}
                tabIndex={index === current ? 0 : -1}
                className={profileLetter}
                style={{ left: letters[i], top: 11 }}
                onClick={() => onPick(index)}
                onKeyDown={(event) => move(event, i)}
              >
                {sectionLetter(index)}
              </button>
            ))}
          </div>
          {onFrom &&
            stretches.slice(1).map((stretch, i) => (
              <Edge
                key={stretch.index}
                letter={sectionLetter(stretch.index)}
                at={stretch.from / length}
                range={[stretches[i].along / length, stretch.along / length]}
                left={x(stretch.from)}
                width={width}
                text={lengthText(stretch.from)}
                onMove={(share, free) => onFrom(stretch.index, share, free)}
              />
            ))}
        </>
      )}
    </div>
  );
}

/** How broad the widest stretch is from above, and where it starts, in pixels. */
const flatHeight = 28;
const flatTop = 42;
/** A street from above, its strips along each stretch as wide as they are to each other. */
function Flat({ stretches, x }: { stretches: readonly Stretch[]; x: (metres: number) => number }) {
  const scale = flatHeight / Math.max(1, ...stretches.map(({ lanes }) => totalWidth(lanes)));
  return (
    <g className="pointer-events-none" shapeRendering="crispEdges" data-flat-profile>
      {stretches.map(({ index, lanes, from, to }) => {
        const [left, width] = [x(from), x(to) - x(from)];
        const top = flatTop + (flatHeight - totalWidth(lanes) * scale) / 2;
        if (!lanes.length) return <rect key={index} className="fill-surface-muted" x={left} y={flatTop + flatHeight / 2 - 4} width={width} height={8} />;
        return lanes.map((lane, i) => <rect key={`${index} ${i}`} className={groundOf(lane)} x={left} y={top + totalWidth(lanes.slice(0, i)) * scale} width={width} height={lane.width * scale} />);
      })}
    </g>
  );
}

/** A level along a stretch: a lid's roof and walls or a tunnel, the road through it where it isn't the profile's own; a bridge on its piers. */
function Level({ deck, from, to, main }: { deck: Deck; from: number; to: number; main: boolean }) {
  const y = sky + drop(deck);
  const road = !main && <rect className="fill-street-asphalt" x={from} y={y - 1} width={to - from} height={2} />;
  if (deck.form === "bridge")
    return (
      <>
        {evenly(Math.max(1, Math.round((to - from) / 26)), from, to).map((at, i) => (
          <rect key={i} className="fill-street-kerb" x={at - 1.5} y={y} width={3} height={sky - y} />
        ))}
        {road}
      </>
    );
  const box = deck.form === "box";
  return (
    <>
      {box && <rect className="fill-street-kerb" x={from} y={y - 13} width={to - from} height={3.5} />}
      <rect className="fill-street-tube" x={from} y={y - (box ? 9.5 : 11)} width={to - from} height={box ? 10 : 11.5} />
      {/* Its portals. */}
      {[from, to].map((at, i) => (
        <rect key={i} className="fill-street-kerb" x={at - 1.5} y={y - 13} width={3} height={14} />
      ))}
      {road}
    </>
  );
}

/** Where a section takes over from the one before it, pulled along the road between their cuts. */
function Edge({ letter, at, range: [least, most], left, width, text, onMove }: { letter: string; at: number; range: [number, number]; left: number; width: number; text: string; /** `free` of the street's corners: by the arrows, or with Alt. */ onMove: (share: number, free: boolean) => void }) {
  const [held, setHeld] = useState(false);
  const to = (share: number, free: boolean) => onMove(Math.min(most, Math.max(least, share)), free);
  const follow = (event: ReactPointerEvent<HTMLElement>) => {
    if (!held) return;
    const box = event.currentTarget.parentElement!.getBoundingClientRect();
    to((event.clientX - box.left - 1) / (width - 2), event.altKey);
  };
  return (
    <span
      role="slider"
      tabIndex={0}
      aria-label={`Der snitt ${letter} overtar`}
      aria-valuemin={Math.round(least * 100)}
      aria-valuemax={Math.round(most * 100)}
      aria-valuenow={Math.round(at * 100)}
      aria-valuetext={text}
      className={profileEdge}
      style={{ left, top: 26, height: sky + earth - 26 }}
      data-profile-edge={letter}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setHeld(true);
      }}
      onPointerMove={follow}
      onPointerUp={() => setHeld(false)}
      onPointerCancel={() => setHeld(false)}
      onKeyDown={(event) => {
        const step = { ArrowRight: 0.005, ArrowUp: 0.005, ArrowLeft: -0.005, ArrowDown: -0.005 }[event.key];
        if (!step) return;
        event.preventDefault();
        to(at + step, true);
      }}
    />
  );
}
