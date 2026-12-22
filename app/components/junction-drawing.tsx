/**
 * An intersection from above, drawn to scale as the map draws it
 * (lib/junction-geometry.ts), north up, its arms running out of the
 * drawing with their streets' names beside them.
 */
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { cx } from "../lib/cn";
import { layoutBetween } from "../lib/junction-between";
import { roadEdges } from "../lib/interchange-geometry";
import { type JunctionArm, type JunctionLayout, type JunctionRoad, armSummary, junctionSummary } from "../lib/junction";
import { type Spread, directionOf, junctionPaths, reachOf, spreadOf } from "../lib/junction-geometry";
import { type W, rightOf } from "../lib/street-line";
import type { StreetPaint } from "../lib/street-look";
import { reducedMotion } from "../lib/media";
import { slideEase } from "./slide-ease";
import { useWidth } from "./use-width";

const paintFill: Record<StreetPaint, string> = {
  walk: "fill-street-walk",
  plaza: "fill-street-plaza",
  path: "fill-street-walk",
  edge: "fill-street-edge",
  green: "fill-street-green",
  median: "fill-street-median",
  track: "fill-street-track",
  cycleway: "fill-street-cycleway",
  shared: "fill-street-shared",
  unknown: "fill-street-unknown",
  asphalt: "fill-street-asphalt",
  verge: "fill-street-verge",
  shoulder: "fill-street-shoulder",
  raised: "fill-street-raised",
  drive: "fill-street-asphalt",
  driveover: "fill-street-asphalt/45",
  parking: "fill-street-parking",
  cycle: "fill-street-cycle",
  bus: "fill-street-bus",
  kerb: "fill-street-kerb",
  step: "fill-street-step",
  line: "fill-street-line",
  centre: "fill-street-centre",
  rail: "fill-street-rail",
  zebra: "fill-street-line",
  tree: "fill-street-tree opacity-90",
  leaf: "fill-street-leaf",
  shade: "fill-street-shade/18",
  wall: "fill-street-wall",
  tunnel: "fill-street-asphalt/15",
  portal: "fill-street-wall",
  guard: "fill-street-guard",
  cast: "fill-street-shade/8",
  mouth: "fill-street-shade/8",
  outline: "fill-accent",
};

/** What of a layout a drawing shows: how far up and down in metres, and about where, from the junction's middle (y down). */
export type View = { at: W; reach: number };
/** The drawing as laid out, for what's put over it: its size in pixels, what it shows, and where a place in metres from the middle lies. */
export type Laid = { width: number; height: number; scale: number; view: View; place: (at: W) => W };
const middle: W = [0, 0];

/** How far out a layout is shown: as the other one of its junction is, unless one's a street corner and the other an interchange. */
export function sharedReach(shown: JunctionLayout, other?: JunctionLayout) {
  const [own, others] = [reachOf(shown), other ? reachOf(other) : 0];
  return others > own && others < own * 2.5 ? others : own;
}

/** The same for a drawing as laid out; under nothing for an arm that runs out of what's shown. */
export const armEdge = (dir: W, { width, height, scale, view }: Laid) => edgeOf(dir, width / 2 / scale, height / 2 / scale, view.at);

/** How far out along an arm the drawing's edge is, in metres from the junction's middle, for one shown about a place. */
function edgeOf([dx, dy]: W, halfWidth: number, halfHeight: number, [x, y]: W = middle) {
  const side = (way: number, at: number, half: number) => (Math.abs(way) > 1e-6 ? (Math.sign(way) * at + half) / Math.abs(way) : Infinity);
  return Math.min(side(dx, x, halfWidth), side(dy, y, halfHeight));
}

/** An arm's street, named along it, clear of its strips, the right way up. */
function ArmName({ arm, spread: { left, right: beyond }, scale, halfWidth, halfHeight, at }: { arm: JunctionArm; spread: Spread; scale: number; halfWidth: number; halfHeight: number; at: W }) {
  if (!arm.name) return null;
  const size = 11 / scale;
  const dir = directionOf(arm.bearing);
  const right = rightOf(dir);
  const edge = edgeOf(dir, halfWidth, halfHeight, at);
  // Whole inside the edge, and not on the junction itself where the drawing shows little of the arm.
  const half = arm.name.length * size * 0.28;
  const out = Math.min(edge * 0.74, edge - half - size * 0.5);
  if (out - half < size * 1.5) return null;
  // On its right, unless there's no room for it there.
  const roomRight = edgeOf(right, halfWidth, halfHeight, at);
  const side = beyond + size * 1.6 < roomRight ? 1 : -1;
  const away = side === 1 ? beyond + size : -(left + size);
  const [x, y] = [dir[0] * out + right[0] * away, dir[1] * out + right[1] * away];
  // Read from below, or from the right up a street running north, a little past it too.
  const upright = ((arm.bearing + 10) % 180) - 100;
  return (
    <text className="fill-ink-soft font-medium" fontSize={size} textAnchor="middle" dominantBaseline="central" transform={`translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${upright.toFixed(1)})`}>
      {arm.name}
    </text>
  );
}

/** An interchange's streets, each named once along it, out where there's room. */
function RoadNames({ roads, scale, reach, halfWidth, at }: { roads: readonly JunctionRoad[]; scale: number; reach: number; halfWidth: number; at: W }) {
  const size = 11 / scale;
  const named = new Map<string, { x: number; y: number; turn: number; score: number }>();
  for (const road of roads) {
    if (!road.name) continue;
    const [, right] = roadEdges(road);
    for (let i = 0; i < road.line.length - 1; i++) {
      const [[ax, ay], [bx, by]] = [road.line[i], road.line[i + 1]];
      const length = Math.hypot(bx - ax, by - ay);
      const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
      const out = Math.hypot(mx - at[0], my + at[1]);
      // On a stretch long enough for it, some two thirds of the way out.
      const score = Math.min(length, road.name.length * size * 0.55) - Math.abs(out - reach * 0.62) * 0.7;
      if (out > reach * 0.88 || score <= (named.get(road.name)?.score ?? -reach * 0.3)) continue;
      const bearing = (Math.atan2(bx - ax, by - ay) * 180) / Math.PI;
      const upright = ((((bearing + 10) % 180) + 180) % 180) - 100;
      // Beside it, on the side that's up as it's read.
      const dir = [(bx - ax) / (length || 1), (by - ay) / (length || 1)];
      const away = right + size * 0.95;
      const [x, y] = [mx + dir[1] * away, -(my - dir[0] * away)];
      // All of it in the drawing, clear of its edge.
      const half = (road.name.length * size * 0.6) / 2;
      if (Math.abs(x - at[0]) + half * Math.abs(dir[0]) > halfWidth - size || Math.abs(y - at[1]) + half * Math.abs(dir[1]) > reach - size) continue;
      named.set(road.name, { x, y, turn: upright, score });
    }
  }
  // Those with most room first; one that would lie over another isn't there.
  const placed: { x: number; y: number }[] = [];
  const clear = [...named]
    .sort((a, b) => b[1].score - a[1].score)
    .filter(([name, { x, y, turn }]) => {
      const half = (name.length * size * 0.55) / 2;
      const along = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
      const spots = Array.from({ length: Math.ceil(half / size) * 2 + 1 }, (_, i) => i - Math.ceil(half / size)).map((k) => ({ x: x + along[0] * k * size, y: y + along[1] * k * size }));
      if (spots.some((spot) => placed.some((other) => Math.hypot(spot.x - other.x, spot.y - other.y) < size * 1.15))) return false;
      placed.push(...spots);
      return true;
    });
  return clear.map(([name, { x, y, turn }]) => (
    <text
      key={name}
      className="fill-ink-soft stroke-surface-subtle font-medium"
      strokeWidth={3 / scale}
      strokeLinejoin="round"
      paintOrder="stroke"
      fontSize={size}
      textAnchor="middle"
      dominantBaseline="central"
      transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)})`}
    >
      {name}
    </text>
  ));
}

/** An interchange in words: what it is, and the roads that meet there by name. */
function spokenRoads(layout: JunctionLayout, roads: readonly JunctionRoad[]) {
  const names = [...new Set(roads.flatMap(({ name }) => name ?? []))];
  return [junctionSummary(layout), names.length && new Intl.ListFormat("nb").format(names)].filter(Boolean).join(": ");
}

/** A road's line as a path in the drawing. */
export const roadPath = ({ line }: Pick<JunctionRoad, "line">) => `M ${line.map(([x, y]) => `${x} ${-y}`).join(" L ")}`;

/** A north arrow, as a plan has. */
const North = ({ scale, left, top }: { scale: number; left: number; top: number }) => (
  <g transform={`translate(${left + 16 / scale} ${top + 27 / scale}) scale(${1 / scale})`} aria-hidden="true">
    <path className="fill-muted" d="M 0 -17 L 4 -6 L 0 -8.5 L -4 -6 Z" />
    <text className="fill-muted font-semibold" fontSize={10} textAnchor="middle" y={5}>
      N
    </text>
  </g>
);

/** How long a layout takes to become another, in milliseconds. */
const slide = 380;
/** What a drawing shows, and how tall it is, in pixels. */
type Frame = View & { height: number };
/** On its way from one layout to another, and from one frame to another. */
type Way = { from: JunctionLayout; to: JunctionLayout; near: Frame; far: Frame; width: number; t: number };
/** What shows part way: the shape with the old marks and the new over it, fading in; or, where the one can't become the other, the one fading out as the other does. */
function shownOn({ from, to, t }: Way): { layout: JunctionLayout; opacity: number }[] {
  if (t >= 1) return [{ layout: to, opacity: 1 }];
  const between = layoutBetween(from, to, t);
  if (between) return between.flatMap((layout, i) => (layout ? [{ layout, opacity: i ? t : 1 }] : []));
  // Never both faint at once, which would show the paper through them.
  return [
    { layout: from, opacity: Math.min(1, 2 - 2 * t) },
    { layout: to, opacity: Math.min(1, 2 * t) },
  ];
}
function frameOn({ near, far, t }: Way): Frame {
  if (t >= 1) return far;
  const mix = (a: number, b: number) => a + (b - a) * t;
  return { at: [mix(near.at[0], far.at[0]), mix(near.at[1], far.at[1])], reach: mix(near.reach, far.reach), height: mix(near.height, far.height) };
}
const sameFrame = (a: Frame, b: Frame) => a.reach === b.reach && a.height === b.height && a.at[0] === b.at[0] && a.at[1] === b.at[1];

/** A layout as it's shown: sliding there from the one before it, or `still`, at once, as it is where the page gives it another width. */
function useSlide(layout: JunctionLayout, frame: Frame, width: number, still: boolean): Way {
  const [way, setWay] = useState<Way>({ from: layout, to: layout, near: frame, far: frame, width, t: 1 });
  if (way.to !== layout || !sameFrame(way.far, frame)) {
    const at = still || way.width !== width;
    // From wherever it is on its way.
    const from = shownOn(way).at(-1)!.layout;
    setWay({ from, to: layout, near: at ? frame : frameOn(way), far: frame, width, t: at ? 1 : 0 });
  }
  const { to, far } = way;
  const sliding = way.t < 1;
  useEffect(() => {
    if (!sliding) return;
    const length = reducedMotion() ? 0 : slide;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const k = length ? Math.min(1, Math.max(0, now - start) / length) : 1;
      setWay((at) => (at.to === to && at.far === far ? { ...at, t: k < 1 ? slideEase(k) : 1 } : at));
      if (k < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [sliding, to, far]);
  return way;
}

/** One layer of the drawing: a layout's paths, drawn as far out as shows. */
function Layer({ layout, opacity, reach }: { layout: JunctionLayout; opacity: number; reach: number }) {
  const paths = useMemo(() => junctionPaths(layout, reach), [layout, reach]);
  return (
    <g opacity={opacity}>
      {paths.map(({ key, paint, d }) => (
        <path key={key} className={paintFill[paint]} d={d} />
      ))}
    </g>
  );
}

/** How tall a drawing is in a column: a little wider than that, and on a broad page no taller than it reads at a glance. */
export const drawingHeight = (width: number) => Math.round(Math.min(width * 0.86, 440));

/**
 * A layout, sliding into the next one it's given: today's into the planned,
 * or as it's edited. `reach` is how far from the middle it shows up and
 * down, or `view`, given the drawing's width, what it shows and how tall;
 * `lit` the arm picked out.
 */
export function JunctionDrawing({
  layout: target,
  reach: farthest,
  view,
  still = false,
  lit,
  onLit,
  onPress,
  over,
}: {
  layout: JunctionLayout;
  reach: number;
  view?: (width: number) => Frame;
  /** Drawn as it is at once: while a hand holds a part of it. */
  still?: boolean;
  lit?: string;
  /** Picks an arm out as it's pointed at or tapped, to name it. */
  onLit?: (arm: string | undefined) => void;
  /** Pressed on an arm, or beside them all, where they're edited. */
  onPress?: (arm: string | undefined) => void;
  /** What an editor lays over it, for the layout as it shows. */
  over?: (laid: Laid, layout: JunctionLayout) => ReactNode;
}) {
  const [ref, width] = useWidth();
  const way = useSlide(target, view?.(width) ?? { at: middle, reach: farthest, height: drawingHeight(width) }, width, still);
  const shown = shownOn(way);
  const { layout } = shown[shown.length - 1];
  const { at, reach, height } = frameOn(way);
  const scale = height / 2 / reach;
  const [halfWidth, halfHeight] = [width / 2 / scale, reach];
  const [left, top] = [at[0] - halfWidth, at[1] - halfHeight];
  // Only as far as it shows, by whole steps, so a resize seldom draws it anew; an interchange, whole however close, its lines as broad as reads there.
  const drawnTo = layout.roads ? 1.2 ** Math.round(Math.log(reach) / Math.log(1.2)) : Math.ceil((Math.hypot(Math.abs(at[0]) + halfWidth, Math.abs(at[1]) + halfHeight) + 2) / 5) * 5;
  const spread = spreadOf(layout);
  return (
    <div ref={ref} className="relative w-full scroll-mt-4 overflow-hidden rounded-xl bg-surface-subtle ring-1 ring-border ring-inset" style={{ height: height || undefined }} data-junction-drawing>
      {width > 0 && (
        <>
          <svg
            width={width}
            height={height}
            viewBox={`${left} ${top} ${halfWidth * 2} ${halfHeight * 2}`}
            role="img"
            aria-label={target.roads ? spokenRoads(target, target.roads) : `${junctionSummary(target)}. Med klokka fra nord: ${target.arms.map(armSummary).join("; ")}`}
            className="block select-none"
            onPointerLeave={onLit && ((event) => event.pointerType === "mouse" && onLit(undefined))}
            onClick={onPress && ((event) => event.target === event.currentTarget && onPress(undefined))}
          >
            {shown.map((one, i) => (
              <Layer key={shown.length - i} {...one} reach={drawnTo} />
            ))}
            <North scale={scale} left={left} top={top} />
            {layout.arms.map((arm) => (
              <ArmName key={arm.id} arm={arm} spread={spread.get(arm.id)!} scale={scale} halfWidth={halfWidth} halfHeight={halfHeight} at={at} />
            ))}
            {layout.roads && <RoadNames roads={layout.roads} scale={scale} reach={reach} halfWidth={halfWidth} at={at} />}
            {(onLit || onPress) &&
              layout.roads?.map((road) => {
                const [left, right] = roadEdges(road);
                return (
                  <path
                    key={road.id}
                    className={cx("fill-none", road.id === lit ? "stroke-ink/25" : "stroke-transparent", onPress && "cursor-pointer")}
                    // Reached a little past its edges: one is a few pixels wide.
                    strokeWidth={Math.max(right - left, 12 / scale)}
                    d={roadPath(road)}
                    pointerEvents="stroke"
                    onPointerEnter={onLit && ((event) => event.pointerType === "mouse" && onLit(road.id))}
                    onPointerDown={onLit && ((event) => event.pointerType !== "mouse" && onLit(lit === road.id ? undefined : road.id))}
                    onClick={onPress && (() => onPress(road.id))}
                    data-road={road.ramp ? "ramp" : "road"}
                  />
                );
              })}
            {(onLit || onPress) &&
              layout.arms.map((arm) => {
                const { from, left, right } = spread.get(arm.id)!;
                return (
                  <rect
                    key={arm.id}
                    className={cx(arm.id === lit ? "fill-ink/10" : "fill-transparent", onPress && "cursor-pointer")}
                    x={-left}
                    y={-drawnTo}
                    width={left + right}
                    height={Math.max(0, drawnTo - from)}
                    transform={`rotate(${arm.bearing})`}
                    onPointerEnter={onLit && ((event) => event.pointerType === "mouse" && onLit(arm.id))}
                    onPointerDown={onLit && ((event) => event.pointerType !== "mouse" && onLit(lit === arm.id ? undefined : arm.id))}
                    onClick={onPress && (() => onPress(arm.id))}
                    data-arm={arm.id}
                  />
                );
              })}
          </svg>
          {over?.({ width, height, scale, view: { at, reach }, place: ([x, y]) => [width / 2 + (x - at[0]) * scale, height / 2 + (y - at[1]) * scale] }, layout)}
        </>
      )}
    </div>
  );
}

/** A layout in small, its middle filling a card, for choosing it by. */
export function JunctionThumb({ layout }: { layout: JunctionLayout }) {
  const paths = useMemo(() => junctionPaths(layout, 40), [layout]);
  const near = Math.max(14, reachOf(layout) * 0.72);
  return (
    <svg className="size-full" viewBox={`${-near} ${-near} ${near * 2} ${near * 2}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {paths.map(({ key, paint, d }) => (
        <path key={key} className={paintFill[paint]} d={d} />
      ))}
    </svg>
  );
}
