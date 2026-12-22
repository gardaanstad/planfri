/**
 * What stands and moves on a street's strips in its cross-section
 * (street-section.tsx), seen along the street: people, cyclists, cars, buses
 * and trams from behind or ahead by the way they go, trees and the rest.
 * Quiet silhouettes in one tone, their lights the only colour. Drawn in
 * metres, standing at y 0 with up negative, about the middle of their strip.
 */
import { type ReactNode, useId } from "react";
import type { Lane } from "../lib/street";

/** The heights figures reach, in metres, for the sky a drawing leaves over them. */
const treeTop = 6.1;
export const wireHeight = 5.4;
const screenHeight = 4;
export function figureHeight(lane: Lane) {
  if (lane.kind === "green") return lane.trees ? treeTop : 0.8;
  if (lane.kind === "tram" || lane.rails) return wireHeight + 0.2;
  if (lane.kind === "bus") return 3.1;
  if (lane.kind === "edge") return 4.4;
  if (lane.kind === "platform") return 2.7;
  if (lane.kind === "noise") return screenHeight;
  // A lorry runs beside it.
  if (lane.kind === "shoulder") return lane.width >= 1.5 ? 4 : 0;
  return 1.9;
}

const solid = "fill-street-figure";
const soft = "fill-street-figure-soft";
const glass = "fill-street-glass";
/** A limb: a line of the figure's tone, its joints round. */
const limb = "fill-none stroke-street-figure [stroke-linecap:round] [stroke-linejoin:round]";

function At({ x, scale = 1, children }: { x: number; scale?: number; children: ReactNode }) {
  return <g transform={`translate(${x.toFixed(3)} 0)${scale === 1 ? "" : ` scale(${scale})`}`}>{children}</g>;
}

/** A person, 1.75 m tall, walking or standing, facing either way. */
function Person({ x = 0, scale = 1, walking = true, flip = false }: { x?: number; scale?: number; walking?: boolean; flip?: boolean }) {
  return (
    <At x={x} scale={scale}>
      <g transform={flip ? "scale(-1 1)" : undefined}>
        <circle className={solid} cx={walking ? 0.04 : 0} cy={-1.63} r={0.12} />
        {walking ? (
          <>
            <path className={limb} strokeWidth={0.13} d="M -0.01 -0.86 L -0.12 -0.47 L -0.3 -0.09 M 0.02 -0.86 L 0.14 -0.47 L 0.16 -0.07" />
            <path className={limb} strokeWidth={0.075} d="M -0.07 -1.35 L -0.19 -1.09 L -0.13 -0.87 M 0.08 -1.35 L 0.19 -1.11 L 0.32 -0.98" />
            <path className={solid} d="M -0.13 -1.4 Q -0.1 -1.47 0.02 -1.47 Q 0.14 -1.47 0.15 -1.38 L 0.11 -0.83 Q 0 -0.77 -0.1 -0.83 Z" />
          </>
        ) : (
          <>
            <path className={limb} strokeWidth={0.13} d="M -0.07 -0.86 L -0.08 -0.07 M 0.07 -0.86 L 0.09 -0.07" />
            <path className={limb} strokeWidth={0.075} d="M -0.17 -1.36 L -0.22 -1.08 L -0.2 -0.84 M 0.17 -1.36 L 0.22 -1.08 L 0.2 -0.84" />
            <path className={solid} d="M -0.2 -1.38 Q -0.19 -1.46 -0.08 -1.47 L 0.08 -1.47 Q 0.19 -1.46 0.2 -1.38 L 0.14 -0.83 Q 0 -0.77 -0.14 -0.83 Z" />
          </>
        )}
      </g>
    </At>
  );
}

/** Red at the back of what drives away, pale at the front of what comes; none on what goes both ways. */
const lightOf = (dir: Lane["dir"]) => (dir === "backward" ? "fill-street-head" : dir === "forward" ? "fill-street-tail" : undefined);

/** A cyclist, from behind or ahead. */
function Cyclist({ x = 0, dir }: { x?: number; dir?: Lane["dir"] }) {
  const light = lightOf(dir);
  return (
    <At x={x}>
      <rect className={solid} x={-0.035} y={-0.68} width={0.07} height={0.68} rx={0.035} />
      <path className={limb} strokeWidth={0.11} d="M -0.08 -0.98 L -0.16 -0.66 L -0.12 -0.3 M 0.08 -0.98 L 0.16 -0.76 L 0.12 -0.46" />
      <path className={limb} strokeWidth={0.07} d="M -0.17 -1.46 L -0.29 -1.2 L -0.24 -1.04 M 0.17 -1.46 L 0.29 -1.2 L 0.24 -1.04 M -0.3 -1.04 L 0.3 -1.04" />
      <path className={solid} d="M -0.2 -1.47 Q -0.18 -1.57 -0.07 -1.58 L 0.07 -1.58 Q 0.18 -1.57 0.2 -1.47 L 0.14 -0.96 Q 0 -0.88 -0.14 -0.96 Z" />
      {/* The head, a helmet's brim on it. */}
      <circle className={solid} cx={0} cy={-1.72} r={0.115} />
      <path className={solid} d="M -0.15 -1.74 Q -0.14 -1.88 0 -1.88 Q 0.14 -1.88 0.15 -1.74 Z" />
      {light && <circle className={light} cx={0} cy={dir === "backward" ? -1.02 : -0.78} r={0.05} />}
    </At>
  );
}

/** A pair of lights, alike on both sides. */
const Lights = ({ dir, x, y, width, height = 0.12 }: { dir: Lane["dir"]; x: number; y: number; width: number; height?: number }) => {
  const light = lightOf(dir);
  if (!light) return null;
  return (
    <>
      <rect className={light} x={-x - width} y={y} width={width} height={height} rx={0.04} />
      <rect className={light} x={x} y={y} width={width} height={height} rx={0.04} />
    </>
  );
};
const Wheels = ({ x, width, height = 0.34, className = solid }: { x: number; width: number; height?: number; className?: string }) => (
  <>
    <rect className={className} x={-x - width} y={-height} width={width} height={height} rx={0.06} />
    <rect className={className} x={x} y={-height} width={width} height={height} rx={0.06} />
  </>
);

/** A car, 1.8 m wide, from behind or ahead; parked, fainter and without lights. */
function Car({ dir, parked = false }: { dir?: Lane["dir"]; parked?: boolean }) {
  const tone = parked ? soft : solid;
  return (
    <g>
      <Wheels x={0.6} width={0.24} className={tone} />
      <path
        className={tone}
        d="M -0.89 -0.3 C -0.92 -0.55 -0.92 -0.8 -0.87 -0.94 L -0.79 -1.03 C -0.74 -1.2 -0.68 -1.35 -0.6 -1.43 C -0.42 -1.51 0.42 -1.51 0.6 -1.43 C 0.68 -1.35 0.74 -1.2 0.79 -1.03 L 0.87 -0.94 C 0.92 -0.8 0.92 -0.55 0.89 -0.3 Q 0.87 -0.2 0.76 -0.2 L -0.76 -0.2 Q -0.87 -0.2 -0.89 -0.3 Z M -0.84 -1 Q -0.98 -1.1 -0.99 -1 Q -0.98 -0.94 -0.84 -0.94 Z M 0.84 -1 Q 0.98 -1.1 0.99 -1 Q 0.98 -0.94 0.84 -0.94 Z"
      />
      <path className={glass} d="M -0.67 -1.02 C -0.62 -1.17 -0.57 -1.29 -0.52 -1.34 C -0.35 -1.4 0.35 -1.4 0.52 -1.34 C 0.57 -1.29 0.62 -1.17 0.67 -1.02 C 0.35 -0.98 -0.35 -0.98 -0.67 -1.02 Z" />
      <rect className={glass} x={-0.2} y={-0.56} width={0.4} height={0.1} rx={0.02} opacity={0.7} />
      {!parked && <Lights dir={dir} x={0.58} y={-0.86} width={0.25} />}
    </g>
  );
}

/** A car across the street, as those in bays at an angle to it stand. */
function CarAcross() {
  return (
    <g>
      <path
        className={soft}
        d="M -2.12 -0.42 C -2.16 -0.7 -2.05 -0.83 -1.72 -0.88 L -1.16 -0.96 C -0.82 -1.24 -0.45 -1.44 0.1 -1.45 C 0.74 -1.46 1.15 -1.28 1.5 -0.98 C 1.86 -0.94 2.08 -0.85 2.12 -0.58 L 2.12 -0.36 Q 2.1 -0.26 1.96 -0.26 L -1.96 -0.26 Q -2.1 -0.26 -2.12 -0.42 Z"
      />
      <path className={glass} d="M -0.92 -0.97 C -0.64 -1.2 -0.4 -1.32 -0.06 -1.34 L -0.06 -0.97 Z M 0.08 -1.34 C 0.6 -1.35 0.93 -1.22 1.22 -0.97 L 0.08 -0.97 Z" />
      {[-1.3, 1.32].map((x) => (
        <g key={x}>
          <circle className={soft} cx={x} cy={-0.33} r={0.33} />
          <circle className={glass} cx={x} cy={-0.33} r={0.15} opacity={0.6} />
        </g>
      ))}
    </g>
  );
}

function Bus({ dir }: { dir?: Lane["dir"] }) {
  const ahead = dir === "backward";
  return (
    <g>
      <Wheels x={0.84} width={0.3} />
      <path className={solid} d="M -1.27 -0.36 L -1.27 -2.72 Q -1.26 -3 -0.98 -3.02 L 0.98 -3.02 Q 1.26 -3 1.27 -2.72 L 1.27 -0.36 Q 1.26 -0.24 1.14 -0.24 L -1.14 -0.24 Q -1.26 -0.24 -1.27 -0.36 Z" />
      {/* Its mirrors, and its windscreen down low; behind, a smaller window. */}
      <path className={limb} strokeWidth={0.1} d="M -1.3 -2.5 L -1.42 -2.42 L -1.42 -2.12 M 1.3 -2.5 L 1.42 -2.42 L 1.42 -2.12" />
      <rect className={glass} x={-1.1} y={ahead ? -2.52 : -2.5} width={2.2} height={ahead ? 1.42 : 0.9} rx={0.12} />
      <rect className={glass} x={-0.78} y={-2.87} width={1.56} height={0.2} rx={0.05} />
      <Lights dir={dir} x={0.9} y={-0.84} width={0.26} height={0.14} />
    </g>
  );
}

/** A lorry, 2.55 m wide and 4 m high: its cab ahead, its load behind. */
function Lorry({ dir }: { dir?: Lane["dir"] }) {
  const ahead = dir === "backward";
  return (
    <g>
      {/* Up behind the body, which ends well over the ground. */}
      <Wheels x={0.72} width={0.42} height={0.95} />
      <path className={solid} d="M -1.27 -0.62 L -1.27 -3.84 Q -1.27 -3.96 -1.15 -3.96 L 1.15 -3.96 Q 1.27 -3.96 1.27 -3.84 L 1.27 -0.62 Z" />
      {ahead ? (
        <>
          <path className={limb} strokeWidth={0.12} d="M -1.3 -2.5 L -1.46 -2.42 L -1.46 -1.95 M 1.3 -2.5 L 1.46 -2.42 L 1.46 -1.95" />
          <rect className={glass} x={-1.05} y={-2.72} width={2.1} height={0.98} rx={0.1} />
          <rect className={glass} x={-0.85} y={-1.32} width={1.7} height={0.42} rx={0.06} opacity={0.6} />
        </>
      ) : (
        <>
          <path className="fill-none stroke-street-glass" strokeWidth={0.05} opacity={0.8} d="M 0 -3.78 L 0 -0.98 M -0.32 -1.6 L -0.32 -1.2 M 0.32 -1.6 L 0.32 -1.2" />
          <rect className={soft} x={-1.14} y={-0.62} width={2.28} height={0.12} />
        </>
      )}
      <Lights dir={dir} x={0.88} y={ahead ? -0.92 : -0.86} width={0.3} height={0.14} />
    </g>
  );
}

/** A guard rail with a beam to each side, or on a narrow strip a concrete one. */
function Rail({ width }: { width: number }) {
  if (width < 0.9) return <path className={soft} d="M -0.3 0 L -0.27 -0.09 L -0.13 -0.32 L -0.09 -0.86 L 0.09 -0.86 L 0.13 -0.32 L 0.27 -0.09 L 0.3 0 Z" />;
  return (
    <g>
      <rect className={solid} x={-0.05} y={-0.78} width={0.1} height={0.78} />
      <path className={solid} d="M -0.05 -0.74 L -0.17 -0.7 L -0.12 -0.62 L -0.17 -0.54 L -0.05 -0.5 Z M 0.05 -0.74 L 0.17 -0.7 L 0.12 -0.62 L 0.17 -0.54 L 0.05 -0.5 Z" />
    </g>
  );
}

/** A noise screen: a solid foot, glass over it, its top leaning. */
const Screen = () => (
  <g>
    <rect className={solid} x={-0.1} y={-1.5} width={0.2} height={1.5} />
    <rect className={soft} x={-0.05} y={-3.5} width={0.1} height={2.1} />
    <path className={limb} strokeWidth={0.1} d="M 0 -1.5 L 0 -3.3 Q 0 -3.8 0.42 -3.95" />
  </g>
);

/** A tram, its pantograph up to the wire. */
function Tram({ dir }: { dir?: Lane["dir"] }) {
  return (
    <g>
      <path className={limb} strokeWidth={0.055} d={`M -0.4 -3.45 L 0.02 -${wireHeight - 0.75} L -0.24 -${wireHeight - 0.04} M 0.4 -3.45 L 0.02 -${wireHeight - 0.75} L 0.24 -${wireHeight - 0.04} M -0.55 -${wireHeight - 0.03} L 0.55 -${wireHeight - 0.03}`} />
      <Wheels x={0.62} width={0.16} />
      <path className={solid} d="M -1.32 -0.42 L -1.32 -2.6 C -1.3 -3.1 -1.1 -3.4 -0.8 -3.5 L 0.8 -3.5 C 1.1 -3.4 1.3 -3.1 1.32 -2.6 L 1.32 -0.42 Q 1.3 -0.2 1.08 -0.2 L -1.08 -0.2 Q -1.3 -0.2 -1.32 -0.42 Z" />
      <path className={glass} d="M -1.12 -1.5 L -1.12 -2.55 C -1.1 -2.85 -1 -2.95 -0.85 -2.97 L 0.85 -2.97 C 1 -2.95 1.1 -2.85 1.12 -2.55 L 1.12 -1.5 Q 1.1 -1.36 0.96 -1.36 L -0.96 -1.36 Q -1.1 -1.36 -1.12 -1.5 Z" />
      <rect className={glass} x={-0.62} y={-3.28} width={1.24} height={0.18} rx={0.05} />
      <Lights dir={dir} x={0.84} y={-0.92} width={0.28} height={0.14} />
    </g>
  );
}

/** A crown's boughs, each a round: about where, and how wide. */
const boughs: [x: number, y: number, r: number][] = [
  [0, -4.35, 1.3],
  [-0.95, -3.85, 0.85],
  [0.98, -3.95, 0.82],
  [-0.62, -4.95, 0.85],
  [0.6, -5.05, 0.82],
  [-0.05, -5.3, 0.78],
  [0.35, -3.35, 0.75],
  [-0.45, -3.3, 0.7],
];
function Tree({ seed }: { seed: number }) {
  const shade = `crown-${useId().replace(/\W/g, "")}`;
  return (
    <g transform={seed % 2 ? "scale(-1 1)" : undefined}>
      <path className={solid} d="M -0.13 0 L -0.09 -2.4 L -0.42 -3.4 L -0.32 -3.45 L 0 -2.75 L 0.36 -3.5 L 0.46 -3.44 L 0.1 -2.4 L 0.13 0 Z" />
      <clipPath id={shade}>
        {boughs.map(([x, y, r], i) => (
          <circle key={i} cx={x} cy={y} r={r} />
        ))}
      </clipPath>
      <g clipPath={`url(#${shade})`}>
        <rect className="fill-street-tree" x={-2} y={-6.2} width={4} height={3.8} />
        {/* The side away from the light, a tone deeper. */}
        <path className="fill-street-trunk" opacity={0.28} d="M 0.9 -6.2 C 0.5 -5.6 1 -5 0.6 -4.5 C 0.2 -4 -0.3 -4.1 -0.7 -3.6 C -1 -3.2 -1.6 -3.3 -2 -3.1 L -2 -2.4 L 2 -2.4 L 2 -6.2 Z" />
      </g>
    </g>
  );
}

/** A row of trees along a strip, seen on its end; across a broad one, several. */
function Trees({ width, seed }: { width: number; seed: number }) {
  const count = Math.max(1, Math.min(6, Math.floor(width / 5.5)));
  return Array.from({ length: count }, (_, i) => (
    <At key={i} x={-width / 2 + (width / count) * (i + 0.5) + (count > 1 ? ((i % 3) - 1) * 0.35 : 0)} scale={count > 1 ? [1, 0.86, 0.94][(seed + i) % 3] : 1}>
      <Tree seed={seed + i} />
    </At>
  ));
}

/** Low planting across a strip. */
function Shrubs({ width, seed }: { width: number; seed: number }) {
  const count = Math.max(1, Math.round(width / 0.42));
  const step = width / count;
  return (
    <g>
      {Array.from({ length: count }, (_, i) => {
        const height = 0.34 + (((seed + i) * 7) % 5) * 0.06;
        return <ellipse key={i} className={(seed + i) % 3 ? "fill-street-tree" : "fill-street-trunk"} opacity={(seed + i) % 3 ? 1 : 0.7} cx={-width / 2 + step * (i + 0.5)} cy={-0.02} rx={step * 0.62} ry={height} />;
      })}
    </g>
  );
}

/** The kerbside: a lamp, and a bench where there's room beside it. */
function Furniture({ width }: { width: number }) {
  const bench = width >= 1.8;
  return (
    <g>
      <At x={bench ? -width / 2 + 0.35 : 0}>
        <path className={limb} strokeWidth={0.08} d="M 0 -0.04 L 0 -4.05 Q 0 -4.3 0.25 -4.3 L 0.45 -4.3" />
        <path className={solid} d="M 0.32 -4.38 L 0.82 -4.34 Q 0.84 -4.22 0.32 -4.22 Z" />
      </At>
      {bench && (
        <At x={width / 2 - 0.62}>
          <path className={limb} strokeWidth={0.07} d="M -0.4 -0.03 L -0.36 -0.42 M 0.32 -0.03 L 0.3 -0.42 M -0.42 -0.45 L 0.36 -0.45 M 0.36 -0.45 L 0.46 -0.9" />
        </At>
      )}
    </g>
  );
}

/** A stop's platform: a shelter, and someone waiting in it. */
function Shelter({ width }: { width: number }) {
  const half = Math.min(width * 0.42, 1.1);
  return (
    <g>
      <rect className={glass} x={-half + 0.06} y={-2.2} width={0.07} height={1.9} />
      <path className={limb} strokeWidth={0.08} d={`M ${-half + 0.1} -0.02 L ${-half + 0.1} -2.36`} />
      <path className={solid} d={`M ${-half - 0.08} -2.52 L ${half} -2.42 L ${half} -2.32 L ${-half - 0.08} -2.38 Z`} />
      <Person x={half * 0.3} walking={false} />
    </g>
  );
}

/** What keeps two streams apart: bollards, a second one where it's broad. */
function Bollards({ width }: { width: number }) {
  return (width > 1.2 ? [-width / 4, width / 4] : [0]).map((x) => (
    <g key={x}>
      <rect className={solid} x={x - 0.06} y={-0.88} width={0.12} height={0.88} rx={0.06} />
      <rect className={glass} x={x - 0.06} y={-0.74} width={0.12} height={0.09} />
    </g>
  ));
}

/** People across a sidewalk or a square, no two beside each other alike. */
function People({ width, seed, most }: { width: number; seed: number; most: number }) {
  const count = Math.max(1, Math.min(most, Math.floor(width / 1.6)));
  const step = width / count;
  return Array.from({ length: count }, (_, i) => {
    const which = (seed * 3 + i * 2) % 5;
    const x = -width / 2 + step * (i + 0.5) + (count > 1 ? ((which % 3) - 1) * 0.12 : 0);
    // Now and then someone with a child by the hand.
    if (which === 3 && step >= 1.5)
      return (
        <g key={i}>
          <Person x={x - 0.22} walking={false} />
          <Person x={x + 0.3} scale={0.66} flip />
        </g>
      );
    return <Person key={i} x={x} scale={[1, 0.96, 1.02, 1, 0.98][which]} walking={which !== 1} flip={which % 2 === 0} />;
  });
}

/** Turned to the carriageway where that's on its left: drawn, it looks to the right. */
const Facing = ({ left, children }: { left: boolean; children: ReactNode }) => (left ? <g transform="scale(-1 1)">{children}</g> : children);

/** What's on a strip, about its middle, `width` metres wide; `heavy` in a motorway's slow lane, `left` with the carriageway on its left. */
export function Occupant({ lane, width, seed, heavy = false, left = false }: { lane: Lane; width: number; seed: number; heavy?: boolean; left?: boolean }) {
  switch (lane.kind) {
    case "walk":
      return <People width={width} seed={seed} most={3} />;
    case "plaza":
      return <People width={width} seed={seed} most={5} />;
    case "edge":
      return (
        <Facing left={left}>
          <Furniture width={width} />
        </Facing>
      );
    case "platform":
      return width >= 1.4 ? (
        <Facing left={left}>
          <Shelter width={width} />
        </Facing>
      ) : (
        <Person walking={false} />
      );
    case "cycle":
    case "cycleway":
      if (width < 2 || (!lane.shared && lane.dir !== "both")) return <Cyclist dir={lane.dir} />;
      return (
        <>
          <Cyclist x={-width / 4} dir="backward" />
          {lane.shared ? <Person x={width / 4} /> : <Cyclist x={width / 4} dir="forward" />}
        </>
      );
    case "car":
      return lane.rails ? <Tram dir={lane.dir} /> : heavy ? <Lorry dir={lane.dir} /> : <Car dir={lane.dir} />;
    case "bus":
      return lane.rails ? <Tram dir={lane.dir} /> : <Bus dir={lane.dir} />;
    case "tram":
      return <Tram dir={lane.dir} />;
    case "parking":
      return width >= 4.2 ? <CarAcross /> : <Car parked />;
    case "green":
      return lane.trees ? <Trees width={width} seed={seed} /> : <Shrubs width={width * 0.86} seed={seed} />;
    case "median":
    case "buffer":
      return lane.barrier ? <Rail width={width} /> : <Bollards width={width} />;
    case "noise":
      return (
        <Facing left={left}>
          <Screen />
        </Facing>
      );
    default:
      return null;
  }
}
