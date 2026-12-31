/**
 * A project's road drawing started from its sections (map-drawing/model.ts):
 * each planned layout taken apart into its carriageways, tubes and paths,
 * each of them a line beside the project's own along the stretch the section
 * holds, led over to where it goes on in the next. What the map stretches
 * out of the sections by itself (street-plan.ts), as roads to pull where
 * they're to lie. Pure.
 */
import type { Point } from "../data";
import { type DrawnRoad, type MapDrawing, type RoadKind, cleanDrawing, drawnRoadId, mostPoints, mostRoads, motor, oneWayOf, placeOf } from "./model";
import { lineWithin } from "./lines";
import { thinned } from "./from-osm";
import type { CrossSection, Lane } from "../street";
import { type Row, type Strip, isFast, partsOf } from "../street-joint";
import { denser, groundLine, lengthOf, normals, pointOf } from "../street-line";
import { planStretches } from "../street-plan";

/** What lies between two roads, no part of either. */
const parting = new Set<Lane["kind"]>(["median", "green", "noise", "unknown"]);
const walked = new Set<Lane["kind"]>(["walk", "cycleway", "plaza"]);

/** One of a layout's roads: its strips, and how far right of the project's line its own runs. */
type Part = { lanes: Lane[]; offset: number; level: number; tunnel?: "bore" | "box"; kind: RoadKind };
function partsIn({ strips, edges }: Row, fast: boolean, at: Pick<Part, "level" | "tunnel">): Part[] {
  const runs: Strip[][] = [];
  const starts: number[] = [];
  for (const [i, strip] of strips.entries()) {
    if (parting.has(strip.kind) || strip.apart) continue;
    if (i && runs.length && strips[i - 1] === runs[runs.length - 1].at(-1)) runs[runs.length - 1].push(strip);
    else {
      runs.push([strip]);
      starts.push(edges[i]);
    }
  }
  return runs.flatMap((lanes, i): Part[] => {
    const cars = lanes.filter(motor);
    if (!cars.length && !lanes.some(({ kind }) => walked.has(kind))) return [];
    const kind: RoadKind = !cars.length ? "path" : !fast || lanes.some((lane) => walked.has(lane.kind)) ? "street" : cars.length > 1 && oneWayOf(lanes) ? "motorway" : "main";
    return [{ lanes, offset: starts[i] + lineWithin(lanes), kind, ...at }];
  });
}

/** How far aside a road may lie in the next section and still be the same, and over how many metres it's led there for each. */
const [near, lead] = [14, 12];
/** How close its points are where it's led aside, in metres. */
const apart = 8;
const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const alike = (a: Part, b: Part) => a.kind === b.kind && a.level === b.level && a.tunnel === b.tunnel && JSON.stringify(a.lanes) === JSON.stringify(b.lanes);

/** The roads a project's sections say it'll have; none where nothing planned is laid along its line. */
export function drawingFrom(line: readonly Point[], sections: readonly CrossSection[]): MapDrawing | undefined {
  const stretches = planStretches(line, sections).map(({ layout, line }) => {
    const { ground, road, on, others } = partsOf(layout);
    const fast = isFast(layout);
    const levelOf = (form: "bore" | "box" | "bridge") => (form === "bridge" ? { level: 1 } : { level: -1, tunnel: form });
    return {
      line: groundLine(line),
      parts: [
        ...partsIn(ground, fast, { level: 0 }),
        ...("form" in on ? partsIn(road, fast, levelOf(on.form)) : []),
        ...others.flatMap(({ deck, row }) => partsIn(row, fast, levelOf(deck.form))),
      ],
    };
  });
  /** Which of the next stretch's each goes on in, nearest first, each once, and the other way. */
  const [on, back] = [new Map<Part, Part>(), new Map<Part, Part>()];
  for (const [i, { parts }] of stretches.entries()) {
    const next = stretches[i + 1];
    // Only where the one begins as the other ends.
    if (!next || next.line.points[0].some((value, k) => Math.abs(value - stretches[i].line.points[stretches[i].line.points.length - 1][k]) > next.line.perMetre)) continue;
    const pairs = parts.flatMap((a) =>
      next.parts.flatMap((b) => (Math.abs(a.offset - b.offset) < near && (a.kind === "path") === (b.kind === "path") && oneWayOf(a.lanes) === oneWayOf(b.lanes) ? [{ a, b, away: Math.abs(a.offset - b.offset) + (a.level === b.level ? 0 : 3) }] : [])),
    );
    for (const { a, b } of pairs.sort((x, y) => x.away - y.away)) {
      if (on.has(a) || back.has(b)) continue;
      on.set(a, b);
      back.set(b, a);
    }
  }
  const lineOf = (part: Part, ground: (typeof stretches)[number]["line"]): Point[] => {
    const length = lengthOf(ground);
    const [before, after] = [back.get(part), on.get(part)];
    const starts = before ? (before.offset + part.offset) / 2 : part.offset;
    const ends = after ? (after.offset + part.offset) / 2 : part.offset;
    const over = (there: number) => Math.min(length / 2, Math.max(20, Math.abs(there - part.offset) * lead));
    const steps = [...Array(Math.floor(over(starts) / apart)).keys()].flatMap((k) => [(k + 1) * apart, length - (k + 1) * apart]);
    const run = denser(ground, steps.filter((at) => at > 0 && at < length).sort((a, b) => a - b));
    const out = normals(run.points);
    return run.points.map(([x, y], i) => {
      const [first, last] = [1 - ease(run.at[i] / over(starts)), 1 - ease((length - run.at[i]) / over(ends))];
      const by = (part.offset + (starts - part.offset) * first + (ends - part.offset) * last) * ground.perMetre * out[i].scale;
      return placeOf(pointOf([x + out[i].n[0] * by, y + out[i].n[1] * by]));
    });
  };
  const roads: DrawnRoad[] = [];
  const made = new Map<Part, DrawnRoad>();
  for (const { line, parts } of stretches)
    for (const part of parts) {
      const points = lineOf(part, line);
      const before = back.get(part);
      const last = before && made.get(before);
      // To the point the one before it ends in.
      if (last) points[0] = last.line[last.line.length - 1];
      if (before && last && alike(before, part)) {
        last.line.push(...points.slice(1));
        made.set(part, last);
        continue;
      }
      const { lanes, level, tunnel, kind } = part;
      const road: DrawnRoad = { id: drawnRoadId(), kind, line: points, lanes: lanes.map((lane) => ({ ...lane })), level, ...(tunnel && { tunnel }) };
      roads.push(road);
      made.set(part, road);
    }
  return cleanDrawing({ roads: roads.slice(0, mostRoads).map((road) => ({ ...road, line: thinned(road.line, () => false).slice(0, mostPoints) })) });
}
