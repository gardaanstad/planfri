/**
 * A street's strips side by side in its cross-section, as the ground they
 * are and with what's on them (street-figures.tsx): on the ground
 * (street-section.tsx), and in each tunnel, under a lid and on a bridge
 * (street-levels-drawing.tsx). Between two layouts each strip slides to its
 * new width, those that go narrowing away and new ones opening up.
 */
import { cx } from "../lib/cn";
import { type Lane, type LaneKind, compassName, kindInfo, lineBetween, metres } from "../lib/street";
import { isChanged } from "../lib/street-changes";
import type { Slot } from "../lib/street-slots";
import { Occupant, figureHeight, wireHeight } from "./street-figures";

const groundFill: Record<LaneKind, string> = {
  walk: "fill-street-walk",
  plaza: "fill-street-plaza",
  platform: "fill-street-plaza",
  edge: "fill-street-edge",
  cycle: "fill-street-cycle",
  cycleway: "fill-street-cycleway",
  car: "fill-street-asphalt",
  bus: "fill-street-bus",
  tram: "fill-street-track",
  parking: "fill-street-parking",
  green: "fill-street-green",
  median: "fill-street-median",
  buffer: "fill-street-median",
  unknown: "fill-street-unknown",
  shoulder: "fill-street-asphalt",
  noise: "fill-street-wall",
};
export const groundOf = (lane: Lane) => (lane.kind === "cycleway" && lane.shared ? "fill-street-shared" : groundFill[lane.kind]);

/** The same as a swatch's. */
export const groundSwatch: Record<LaneKind, string> = {
  walk: "bg-street-walk",
  plaza: "bg-street-plaza",
  platform: "bg-street-plaza",
  edge: "bg-street-edge",
  cycle: "bg-street-cycle",
  cycleway: "bg-street-cycleway",
  car: "bg-street-asphalt",
  bus: "bg-street-bus",
  tram: "bg-street-track",
  parking: "bg-street-parking",
  green: "bg-street-green",
  median: "bg-street-median",
  buffer: "bg-street-median",
  unknown: "bg-street-unknown",
  shoulder: "bg-street-asphalt",
  noise: "bg-street-wall",
};

/** A raised strip's kerb and the ground's depth, in metres; and how deep that is drawn, in pixels, at least enough for a lane's arrow. */
const kerb = 0.15;
export const depth = 0.5;
export const groundDepth = (scale: number) => Math.max(8, depth * scale);

export const raised = (lane: Lane) => !kindInfo[lane.kind].carriageway;
const cycling = ({ kind }: Lane) => kind === "cycle" || kind === "cycleway";
const sameLook = (a: Lane, b: Lane) => (a.kind === b.kind || (cycling(a) && cycling(b) && !a.shared && !b.shared)) && a.dir === b.dir && Boolean(a.rails) === Boolean(b.rails) && Boolean(a.trees) === Boolean(b.trees);

/** A chevron on a lane's ground: up where it runs away, down where it comes, smaller where the lane is narrow or the ground shallow. */
function Chevron({ x, top, base, width, dir }: { x: number; top: number; base: number; width: number; dir: Lane["dir"] }) {
  if (!dir || width < 10 || base - top < 5) return null;
  const up = "M -4 2 L 0 -1.5 L 4 2";
  const down = "M -4 -1.5 L 0 2 L 4 -1.5";
  return (
    <path
      className="fill-none stroke-street-line [stroke-linecap:round] [stroke-linejoin:round]"
      strokeWidth={1.5}
      transform={`translate(${x} ${(top + base) / 2}) scale(${Math.min(1, width / 20, (base - top) / 8)})`}
      d={dir === "both" ? "M -7.5 1.5 L -4 -1.5 L -0.5 1.5 M 0.5 -1.5 L 4 1.5 L 7.5 -1.5" : dir === "forward" ? up : down}
    />
  );
}

/** A strip's width on the way from one layout to the other, in metres. */
export const widthOf = (slot: Slot, t: number) => (slot.before?.width ?? 0) * (1 - t) + (slot.after?.width ?? 0) * t;
export const widthOfRow = (slots: readonly Slot[], t: number) => slots.reduce((sum, slot) => sum + widthOf(slot, t), 0);
/** The sky a row's figures need over it, in metres. */
export function skyOf(slots: readonly Slot[], t: number) {
  const [before, after] = (["before", "after"] as const).map((one) => {
    const heights = slots.flatMap((slot) => (slot[one] ? [figureHeight(slot[one])] : []));
    return heights.length ? Math.max(2, ...heights) + 0.3 : undefined;
  });
  return (before ?? after ?? 0) * (1 - t) + (after ?? before ?? 0) * t;
}

export type LaidSlot = { slot: Slot; index: number; x: number; width: number; top: number; lane: Lane };
/** A row's strips where they stand in the drawing, in pixels: from `left`, on the ground at `ground`. */
export function layRow(slots: readonly Slot[], { t, left, scale, ground }: { t: number; left: number; scale: number; ground: number }): LaidSlot[] {
  const rise = (lane?: Lane) => (lane && raised(lane) ? kerb : 0);
  return slots.map((slot, index) => {
    const x = left + widthOfRow(slots.slice(0, index), t) * scale;
    const lift = slot.before && slot.after ? rise(slot.before) * (1 - t) + rise(slot.after) * t : rise(slot.before ?? slot.after);
    return { slot, index, x, width: widthOf(slot, t) * scale, top: ground - lift * scale, lane: (t < 0.5 ? (slot.before ?? slot.after) : (slot.after ?? slot.before))! };
  });
}

/** A lorry's lane, of several one way: the one by a broad shoulder on its driver's right. */
export function slowLane(lanes: readonly Lane[], i: number) {
  const lane = lanes[i];
  const beside = lanes[lane.dir === "backward" ? i - 1 : i + 1];
  return lane.kind === "car" && lane.width >= 3 && beside?.kind === "shoulder" && beside.width >= 1.5 && lanes.some((one, at) => at !== i && one.kind === "car" && one.dir === lane.dir);
}

/** Whether the carriageway nearest a strip is on its left: what stands on it turns that way. */
export function facesLeft(lanes: readonly Lane[], i: number) {
  for (let off = 1; off < lanes.length; off++) {
    const [left, right] = [lanes[i - off], lanes[i + off]];
    if (right && !raised(right)) return false;
    if (left && !raised(left)) return true;
  }
  return false;
}

/** A strip's ground, on its way from one to another where the two differ. Its edges on whole pixels, as its neighbours' are: no seam between them, dimmed or not. */
export function StripGround({ slot, t, ...box }: { slot: Slot; t: number; x: number; y: number; width: number; height: number }) {
  const [was, is] = [slot.before ?? slot.after!, slot.after ?? slot.before!].map(groundOf);
  return (
    <>
      <rect className={t < 1 ? was : is} shapeRendering="crispEdges" {...box} />
      {was !== is && t > 0 && t < 1 && <rect className={is} opacity={t} shapeRendering="crispEdges" {...box} />}
    </>
  );
}

/** The slots picked out of a row, the rest stepping back. */
export type LitSlots = ReadonlySet<number> | undefined;
export const dimmed = (lit: LitSlots, index: number) => cx("transition-opacity duration-150 motion-reduce:transition-none", lit && !lit.has(index) && "opacity-40");

/** The row drawn: its ground down to `base`, what's on it, and its kerbs and painted lines. */
export function StripRow({ laid, ground, base, scale, t, lit }: { laid: readonly LaidSlot[]; ground: number; base: number; scale: number; t: number; lit?: LitSlots }) {
  const seen = laid.filter(({ width }) => width >= 0.25);
  const wired = seen.filter(({ lane }) => lane.kind === "tram" || lane.rails);
  const strips = seen.map(({ lane }) => lane);
  return (
    <>
      {/* The tram's wire, over the strips it runs in. */}
      {wired.length > 0 && (
        <path
          className="fill-none stroke-street-figure"
          strokeWidth={1}
          d={`M ${wired[0].x} ${ground - wireHeight * scale} H ${wired[wired.length - 1].x + wired[wired.length - 1].width}`}
        />
      )}
      {seen.map(({ slot, index, x: at, width, top, lane }, i) => {
        const middle = at + width / 2;
        // What was on it and what will be, one fading for the other where they differ.
        const alike = slot.before && slot.after && sameLook(slot.before, slot.after);
        const on = [
          slot.before && { key: "before", lane: slot.before, opacity: alike ? 1 : 1 - t },
          slot.after && !alike && { key: "after", lane: slot.after, opacity: t },
        ].filter((one) => one !== undefined && one !== false);
        const next = seen[i + 1];
        const painted = next && !raised(lane) && !raised(next.lane) ? lineBetween(lane, next.lane) : undefined;
        return (
          <g key={slot.key} className={dimmed(lit, index)}>
            <StripGround slot={slot} t={t} x={at} y={top} width={width} height={base - top} />
            <Chevron x={middle} top={top} base={base} width={width} dir={lane.dir} />
            {on.map(
              (one) =>
                // What comes grows out of the ground, what goes sinks into it.
                one.opacity > 0.02 && (
                  <g key={one.key} opacity={one.opacity} transform={`translate(${middle} ${top}) scale(${slot.before && slot.after ? scale : scale * one.opacity})`}>
                    <Occupant lane={one.lane} width={width / scale} seed={index} heavy={slowLane(strips, i)} left={facesLeft(strips, i)} />
                  </g>
                ),
            )}
            {/* The kerb's face, where the ground steps. */}
            {next && Math.abs(next.top - top) > 0.5 && <path className="fill-none stroke-street-kerb" strokeWidth={1} d={`M ${at + width} ${top} V ${next.top}`} />}
            {/* A line painted between them, seen on its end. */}
            {painted && <rect className={painted === "yellow" ? "fill-street-centre" : "fill-street-line"} x={at + width - 1} y={top} width={2} height={1.5} />}
          </g>
        );
      })}
    </>
  );
}

/** Behind a row in a review, what a change makes of it: new strips and those that differ on green, those that go on red; and where one's gone, a red line. */
export function Changes({ laid, base, scale, t }: { laid: readonly LaidSlot[]; base: number; scale: number; t: number }) {
  return laid.map(({ slot, x, width, top }) => {
    if (slot.before && slot.after && !isChanged(slot)) return null;
    const high = (lane: Lane | undefined) => (lane ? Math.max(1.9, figureHeight(lane)) + 0.25 : 0) * scale;
    const tall = Math.max(high(slot.before), high(slot.after));
    if (!slot.after && width < 2) return <path key={slot.key} className="stroke-diff-remove-ink" strokeWidth={2} strokeDasharray="4 3" d={`M ${x} ${top - tall} V ${base}`} data-strip-gone />;
    const gone = !slot.after;
    return (
      <rect
        key={slot.key}
        className={gone ? "fill-diff-remove stroke-diff-remove-ink" : "fill-diff-add stroke-diff-add-ink"}
        strokeWidth={1.5}
        // As faint as it's near what it was.
        opacity={gone ? 1 - t : t}
        x={x + 0.75}
        y={top - tall}
        width={Math.max(0, width - 1.5)}
        height={tall + base - top}
        rx={Math.min(4, width / 2)}
        data-strip-changed
      />
    );
  });
}

/** Under a row, its strips' widths as a plan writes them, a tick at each edge. While it's edited they're in pills, the one `picked` in `ink`. */
export function Widths({ laid, base, t, lit, picked, small = false, changes = false }: { laid: readonly LaidSlot[]; base: number; t: number; lit?: LitSlots; picked?: number | "none"; /** In a level's own, between its walls. */ small?: boolean; /** What was and is, where a strip's width changed. */ changes?: boolean }) {
  const seen = laid.filter(({ width }) => width >= 0.25);
  const last = seen[seen.length - 1];
  if (!last) return null;
  // As exact as there's room for.
  const written = (width: number, room: number) => [2, 1].map((digits) => metres(width, digits)).find((text) => text.length * 5.5 + (small ? 1 : picked === undefined ? 2 : 4) <= room);
  return (
    <g className="fill-muted stroke-border-strong text-2xs tabular-nums">
      {[...seen.map(({ slot, x }) => ({ key: slot.key, x: x + 0.5 })), { key: "end", x: last.x + last.width - 0.5 }].map(({ key, x }) => (
        <line key={key} strokeWidth={1} x1={x} x2={x} y1={base + 3} y2={base + 8} />
      ))}
      <g className="stroke-none" textAnchor="middle">
        {seen.map(({ slot, index, x: at, width }, i) => {
          const { before, after } = slot;
          const about = (slot[t < 0.5 ? "before" : "after"] ?? before ?? after)?.about ? "~" : "";
          // Without pills, a narrow strip's reaches a little over broad ones beside it.
          const past = picked === undefined && [seen[i - 1], seen[i + 1]].every((beside) => !beside || beside.width >= 25) ? 8 : 0;
          const text = written(widthOf(slot, t), width + past - about.length * 5.5);
          // "3 → 2,2" where a change made it so, if that fits.
          const both = changes && t > 0.5 && before && after && before.width !== after.width ? `${metres(before.width)} → ${metres(after.width)}` : "";
          const told = both && both.length * 5.5 <= width ? both : text && `${about}${text}`;
          const differs = changes && t > 0.5 && (!before || both);
          return width >= 8 ? (
            <g key={slot.key}>
              {picked !== undefined && <rect className={picked === index ? "fill-ink" : "fill-surface-muted"} x={at + 2} y={base + 5} width={width - 4} height={17} rx={Math.min(5, width / 2 - 2)} />}
              {told && (
                <text className={picked === index ? "fill-surface font-medium" : picked !== undefined ? "fill-ink-soft" : lit?.has(index) ? "fill-ink font-medium" : differs ? "fill-diff-add-ink font-medium" : undefined} x={at + width / 2} y={base + 17}>
                  {told}
                </text>
              )}
            </g>
          ) : null;
        })}
      </g>
    </g>
  );
}

/** How wide a word in the drawing's small type is, in pixels, near enough. */
export const smallWord = (text: string) => text.length * 5.8;

/** The whole's width in its line, from edge to edge under the strips' own, and at its ends the side of the street each is, where the way it's looked along is known. */
export function TotalLine({ left, right, y, total, about, grown, bearing, opacity }: { left: number; right: number; y: number; total: number; about: boolean; /** What's told after it, of how much wider it is. */ grown?: string; bearing?: number; opacity?: number }) {
  const [middle, half] = [(left + right) / 2, (right - left) / 2];
  // Room for the whole's width in its line.
  const gap = (about ? 36 : 26) + (grown ? 20 : 0);
  const sides = bearing === undefined ? [] : [compassName(bearing - 90), compassName(bearing + 90)];
  const longest = Math.max(0, ...sides.map(smallWord));
  const within = half >= gap + longest + 14;
  // Beside a narrow one, where there's room for that.
  const words = within || left >= longest + 8 ? sides : [];
  const [from, to] = [0, 1].map((i) => (within && words[i] ? smallWord(words[i]) + 6 : 0));
  return (
    <g className="stroke-border-strong" opacity={opacity}>
      {half - from >= gap + 6 && <line strokeWidth={1} x1={left + from} x2={middle - gap} y1={y} y2={y} />}
      {half - to >= gap + 6 && <line strokeWidth={1} x1={middle + gap} x2={right - to} y1={y} y2={y} />}
      <text className="fill-ink-soft stroke-none text-xs tabular-nums" textAnchor="middle" x={middle} y={y + 4}>
        {about && "ca. "}
        {metres(total, 1)} m
        {grown && (
          <tspan className="fill-warning font-medium" dx={5}>
            {grown}
          </tspan>
        )}
      </text>
      {words.map((word, i) => (
        <text key={i} className="fill-muted stroke-none text-2xs" textAnchor={(i === 0) === within ? "start" : "end"} x={i === 0 ? left - (within ? 0 : 8) : right + (within ? 0 : 8)} y={y + 4}>
          {word}
        </text>
      ))}
    </g>
  );
}
