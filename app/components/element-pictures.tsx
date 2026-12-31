/**
 * What each kind of element looks like, small: drawn by the map's own drawing
 * of it (map-drawing/shapes.ts), so a hedge in the menu is the hedge on the
 * map; a road by its strips, a stamp by what it lays.
 */
import type { CSSProperties, ReactNode } from "react";
import type { Point } from "../lib/data";
import { type LineKind, type MapDrawing, type RoadKind, type Surface, type ThingKind, thingInfo, usualLanes } from "../lib/map-drawing/model";
import { type PlacedStamp, stamped } from "../lib/map-drawing/placing";
import { interchangeKinds } from "../lib/map-drawing/stamps";
import { layElements, placed } from "../lib/map-drawing/shapes";
import { laneOffsets, totalWidth } from "../lib/street";
import type { Ground } from "../lib/street-draw";
import { type W, metresPerWorld, worldOf } from "../lib/street-line";
import { type StreetPaint, streetPalette } from "../lib/street-look";
import { DrawingThumb } from "./drawing-thumb";
import { groundOf } from "./street-strips";

/** Somewhere: a picture is drawn round it. */
const spot: Point = [60, 10];
const perMetre = 1 / metresPerWorld(spot[0]);
const at = (east: number, north: number): Point => [spot[0] + north / 111_320, spot[1] + east / (111_320 * Math.cos((spot[0] * Math.PI) / 180))];

/** The map's ground as paths, those painted the same after one another as one. */
function pathsOf(drawing: MapDrawing) {
  const [x0, y0] = worldOf(spot);
  const laid: { order: number; paint: StreetPaint; d: string }[] = [];
  const put = (order: number, points: readonly W[], paint: StreetPaint) => laid.push({ order, paint, d: `M${points.map(([x, y]) => `${((x - x0) / perMetre).toFixed(2)} ${((y - y0) / perMetre).toFixed(2)}`).join("L")}Z` });
  const ground: Ground = { strip: (order, left, right, paint) => put(order, [...left, ...[...right].reverse()], paint), fan: put };
  layElements(ground, placed(drawing));
  return laid
    .sort((a, b) => a.order - b.order)
    .reduce<{ paint: StreetPaint; d: string }[]>((all, { paint, d }) => {
      const last = all.at(-1);
      if (last?.paint === paint) last.d += d;
      else all.push({ paint, d });
      return all;
    }, []);
}
const known = new Map<string, ReturnType<typeof pathsOf>>();
/** `reach`: metres from its middle to its edges. */
function Picture({ name, reach, make }: { name: string; reach: number; make: () => Partial<MapDrawing> }) {
  if (!known.has(name)) known.set(name, pathsOf({ roads: [], ...make() }));
  return (
    <svg className="size-full" viewBox={`${-reach} ${-reach} ${reach * 2} ${reach * 2}`} aria-hidden="true">
      {known.get(name)!.map(({ paint, d }, i) => (
        <path key={i} d={d} className="fill-(--light) dark:fill-(--dark)" style={{ "--light": streetPalette.light[paint], "--dark": streetPalette.dark[paint] } as CSSProperties} />
      ))}
    </svg>
  );
}

/** White paint is seen on asphalt alone. */
const onAsphalt = (drawing: Partial<MapDrawing>, reach: number): Partial<MapDrawing> => ({ ...drawing, areas: [{ id: "f-0", surface: "asphalt", ring: [at(-reach, -reach), at(-reach, reach), at(reach, reach), at(reach, -reach)] }] });

export const SurfacePicture = ({ surface }: { surface: Surface }) => (
  <Picture name={surface} reach={5} make={() => ({ areas: [{ id: "f-1", surface, ring: surface === "building" || surface === "island" || surface === "platform" ? [at(-3.6, -3.6), at(-3.6, 3.6), at(3.6, 3.6), at(3.6, -3.6)] : [at(-9, -9), at(-9, 9), at(9, 9), at(9, -9)] }] })} />
);
const painted: readonly LineKind[] = ["crossing", "cyclecrossing", "stop", "yield", "solid", "dashed", "yellow"];
export const LinePicture = ({ kind }: { kind: LineKind }) => {
  const reach = kind === "trees" ? 10 : painted.includes(kind) ? 4 : kind === "rails" ? 3.5 : 3;
  const across = kind === "crossing" || kind === "cyclecrossing" || kind === "stop" || kind === "yield";
  const line = across ? [at(-3.2, 0), at(3.2, 0)] : kind === "trees" ? [at(-6.6, -5), at(6.6, 5)] : [at(-reach * 1.4, -reach * 0.9), at(reach * 1.4, reach * 0.9)];
  return <Picture name={kind} reach={reach} make={() => (painted.includes(kind) ? onAsphalt({ lines: [{ id: "l-1", kind, line }] }, reach * 1.5) : { lines: [{ id: "l-1", kind, line }] })} />;
};
export const ThingPicture = ({ kind }: { kind: ThingKind }) => {
  const { size, group, turns } = thingInfo[kind];
  // A tram whole is a thread: the front of it.
  const reach = kind === "tram" ? 7 : kind === "signal" ? 1.1 : kind === "lamp" ? 0.6 : (size / 2) * 1.25;
  const things = [{ id: "t-1", kind, at: kind === "tram" ? at(0, -11.5) : spot, ...(turns && { bearing: group === "arrow" || group === "vehicle" ? 0 : 180 }) }];
  return <Picture name={kind} reach={reach} make={() => (group === "arrow" ? onAsphalt({ things }, reach * 1.5) : { things })} />;
};
/** Its usual strips, from above. */
export function RoadPicture({ kind }: { kind: RoadKind }) {
  const lanes = usualLanes(kind);
  const wide = Math.max(11, totalWidth(lanes));
  const edges = laneOffsets(lanes, totalWidth(lanes) / 2);
  return (
    <svg className="size-full" viewBox={`${-wide / 2} ${-wide / 2} ${wide} ${wide}`} aria-hidden="true">
      {edges.map(({ lane, from, to }, i) => (
        <g key={i}>
          <rect x={from} y={-wide} width={to - from + 0.02} height={wide * 2} className={groundOf(lane)} />
          {i > 0 && lane.kind === "car" && lanes[i - 1].kind === "car" && <path d={`M${from} ${-wide}V${wide}`} strokeWidth={0.35} strokeDasharray="2 1.6" className={lane.dir === lanes[i - 1].dir ? "stroke-street-line" : "stroke-street-centre"} />}
        </g>
      ))}
    </svg>
  );
}
const stamps = new Map<PlacedStamp, MapDrawing>();
export function StampPicture({ kind }: { kind: PlacedStamp }) {
  if (!stamps.has(kind)) {
    const { drawing } = stamped({ roads: [] }, kind, spot, []);
    // What lies along a street, with the street.
    const beside = { stop: -2, parking: -2, buildout: -1.5, trees: 0 }[kind as string];
    stamps.set(kind, beside === undefined ? drawing : { ...drawing, roads: [{ id: "r-0", kind: "street", line: [at(kind === "buildout" ? -9 : -22, -beside), at(kind === "buildout" ? 9 : 22, -beside)], lanes: [{ kind: "car", width: kind === "trees" ? 6 : 4, dir: "forward" }], level: 0 }] });
  }
  // An interchange's roads run on far past what's to be told it by.
  const long = (interchangeKinds as readonly string[]).includes(kind);
  return <DrawingThumb drawing={stamps.get(kind)!} width={80} height={56} className={long ? "scale-190" : undefined} />;
}
/** A picture as an icon in a menu's row. */
export const asIcon = (picture: ReactNode) => <span className="flex size-4.5 shrink-0 overflow-hidden rounded-sm bg-surface-subtle ring-1 ring-ink/10">{picture}</span>;
