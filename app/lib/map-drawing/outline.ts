/**
 * One outline round all a project lays on the ground: its drawn roads' own
 * is drawn lowest of all (street-geometry.ts), so it shows only outside of
 * them; so is its drawn areas', and a gap less than some three metres
 * between any two of its things is ground of theirs too, for no outline to
 * run up one side of it and down the other. The same between two bridges
 * side by side, which stand as one. Pure.
 */
import { type Box, type Ground } from "../street-draw";
import { clip, holds, type StreetLine } from "../street-geometry";
import { type GroundLine, type Run, type W, heading, lengthOf, nearest, normals, rightOf } from "../street-line";
import { type StreetPaint, orderOf, outlineOver, plannedEdge, plannedGround } from "../street-look";
import type { StreetNet } from "../street-net";
import { type Placed, layRim } from "./shapes";

/** The broadest gap that's closed, how finely it's looked across, and how far apart the places along an edge are, in metres. */
export const closes = 3.2;
const [across, along] = [0.4, 1.5];
/** How far past what it's round an outline lies, in metres (`edged` in street-geometry.ts). */
const edged = 0.4;
/** The shortest piece of a road's drawn over the houses, in metres: less, between two streets that come in, is a stray stroke. */
const shortest = 6;
type Area = Extract<Placed, { ring: W[] }>;
/** The sections laid there, over the tiles. */
type Laid = { ground: GroundLine; reach?: readonly [number, number] };
type Edge = { /** On the ground, where it's outlined over the houses too: the shortest piece of that, in metres. */ outlined?: number; points: W[]; out: W[]; perMetre: number; order: number; paint: StreetPaint; inPlan: (at: W) => boolean };

export function layOutline(mesh: Ground, box: Box, { lines, net, areas, laid, grass, paint }: { lines: readonly StreetLine[]; net: StreetNet; areas: readonly Area[]; laid: readonly Laid[]; /** How far out the grass along a road reaches at a place along it. */ grass: (line: StreetLine, at: number) => number; paint: StreetPaint }) {
  const roads = lines.filter((line) => line.planned && !line.tunnel);
  for (const { ring, perMetre } of areas) layRim(mesh, plannedEdge, ring, perMetre, -edged, paint);

  const sides = new Map(roads.map((line) => {
    const { run, course } = net.course(line);
    const width = line.lanes.reduce((sum, lane) => sum + lane.width, 0);
    const shift = course?.shift ?? ((_: number, offset: number) => offset);
    const past = (at: number) => (line.layer === 0 ? grass(line, at) : 0);
    return [line, { run, at: (at: number): [number, number] => [shift(at, -line.centre) - past(at), shift(at, width - line.centre) + past(at)] }] as const;
  }));
  /** Whether a road is another's going straight on from one of its ends: their edges are one, with nothing of the one in the other's way. */
  const goesOn = (line: StreetLine, other: StreetLine) => {
    const endsOf = ({ points }: StreetLine) => [[points[0], points[1]], [points[points.length - 1], points[points.length - 2]]] as const;
    return endsOf(line).some(([at, inward]) =>
      endsOf(other).some(([end, on]) => {
        if (Math.hypot(at[0] - end[0], at[1] - end[1]) > 0.3 * line.perMetre) return false;
        const [a, b] = [heading(at, inward), heading(end, on)];
        return a[0] * b[0] + a[1] * b[1] < -0.9;
      }),
    );
  };
  /** Whether a place is on what a project has on a plane there. */
  const coversOf = (layer: number, but?: StreetLine | Area) => {
    const those = roads.filter((line) => line !== but && line.layer === layer && !(but && "lanes" in but && goesOn(but, line)));
    return ([x, y]: W) =>
      (layer === 0 && (areas.some((area) => area !== but && x >= area.box[0] && x <= area.box[2] && y >= area.box[1] && y <= area.box[3] && holds(area.ring, [x, y])) || laid.some(({ ground, reach }) => reach && on(ground, reach, [x, y])))) ||
      those.some((line) => {
        const by = 22 * line.perMetre;
        if (x < line.extent[0] - by || x > line.extent[2] + by || y < line.extent[1] - by || y > line.extent[3] + by) return false;
        const foot = nearest(line, [x, y]);
        if (foot.beyond) return false;
        const [left, right] = sides.get(line)!.at(foot.along);
        return foot.offset > left && foot.offset < right;
      });
  };
  const margin = 4;
  for (const line of roads) {
    const { run, at } = sides.get(line)!;
    const reach = margin * line.perMetre * 6;
    const inPlan = coversOf(line.layer, line);
    for (const piece of clip(run, [box[0] - reach, box[1] - reach, box[2] + reach, box[3] + reach])) {
      const even = evenly(piece, line.perMetre);
      const turns = normals(even.points);
      for (const side of [0, 1] as const) {
        const sign = side ? 1 : -1;
        const points = even.points.map(([x, y], i): W => { const by = at(even.at[i])[side] * line.perMetre; return [x + turns[i].n[0] * by, y + turns[i].n[1] * by]; });
        close({ outlined: line.layer === 0 ? shortest : undefined, points, out: turns.map(({ n }): W => [n[0] * sign, n[1] * sign]), perMetre: line.perMetre, order: line.layer ? orderOf(line.layer, "ground") : plannedGround, paint: line.layer ? "shoulder" : !line.kerbed && (!line.road || grass(line, lengthOf(line) / 2) > 0) ? "verge" : "walk", inPlan });
      }
    }
  }
  for (const area of areas) {
    const ring = [...area.ring, area.ring[0]];
    const inPlan = coversOf(0, area);
    const inwards = signed(area.ring);
    for (let i = 1; i < ring.length; i++) {
      const [a, b] = [ring[i - 1], ring[i]];
      const right = rightOf(heading(a, b));
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) / area.perMetre;
      const { points } = evenly({ points: [a, b], at: [0, length] }, area.perMetre);
      close({ outlined: 0, points, out: points.map(() => [-right[0] * inwards, -right[1] * inwards]), perMetre: area.perMetre, order: plannedGround, paint: area.area.surface === "grass" || area.area.surface === "planting" ? "green" : "walk", inPlan });
    }
  }
  for (const { ground, reach } of laid) {
    if (!reach) continue;
    const by = 12 * ground.perMetre;
    for (const piece of clip(ground, [box[0] - by, box[1] - by, box[2] + by, box[3] + by])) {
      const even = evenly(piece, ground.perMetre);
      const turns = normals(even.points);
      for (const side of [0, 1] as const) {
        const sign = side ? 1 : -1;
        const inPlan = (at: W) => areas.some((area) => holds(area.ring, at)) || (on(ground, reach, at));
        close({ points: even.points.map(([x, y], i): W => [x + turns[i].n[0] * reach[side] * ground.perMetre, y + turns[i].n[1] * reach[side] * ground.perMetre]), out: turns.map(({ n }): W => [n[0] * sign, n[1] * sign]), perMetre: ground.perMetre, order: plannedGround, paint: "walk", inPlan });
      }
    }
  }

  /** Fills what lies between an edge and the next thing out from it, where that's near. */
  function close({ outlined, points, out, perMetre, order, paint: fill, inPlan }: Edge) {
    const reach = closes * perMetre;
    const far = points.map((point, i) => {
      if (point[0] < box[0] - reach * 2 || point[0] > box[2] + reach * 2 || point[1] < box[1] - reach * 2 || point[1] > box[3] + reach * 2) return undefined;
      const place = (by: number): W => [point[0] + out[i][0] * by * perMetre, point[1] + out[i][1] * by * perMetre];
      for (let by = 0.1; by <= closes; by += across) if (inPlan(place(by))) return by < 0.2 ? 0 : by + 0.3;
      return undefined;
    });
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [far[i - 1], far[i]];
      if (a === undefined || b === undefined || (!a && !b)) continue;
      const back = 0.3;
      const place = (k: number, by: number): W => [points[k][0] + out[k][0] * by * perMetre, points[k][1] + out[k][1] * by * perMetre];
      mesh.strip(order, [place(i - 1, -back), place(i, -back)], [place(i - 1, a), place(i, b)], fill);
    }
    if (outlined === undefined) return;
    // Where neither the plan goes on nor a street comes in, its sidewalk with it.
    const open = points.map((point, i) => far[i] === undefined && !net.inStreet([point[0] + out[i][0] * 0.4 * perMetre, point[1] + out[i][1] * 0.4 * perMetre]));
    const inBox = ([x, y]: W) => x > box[0] - reach && x < box[2] + reach && y > box[1] - reach && y < box[3] + reach;
    const place = (k: number, by: number): W => [points[k][0] + out[k][0] * by * perMetre, points[k][1] + out[k][1] * by * perMetre];
    for (let from = 0, to; from < points.length; from = to + 1) {
      for (to = from; open[to]; to++);
      const length = points.slice(from + 1, to).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[from + i][0], y - points[from + i][1]), 0);
      if (length < outlined * perMetre) continue;
      for (let i = from + 1; i < to; i++) if (inBox(points[i - 1]) && inBox(points[i])) mesh.strip(outlineOver, [place(i - 1, 0), place(i, 0)], [place(i - 1, edged), place(i, edged)], paint);
    }
  }
}
const signed = (ring: readonly W[]) => Math.sign(ring.reduce((sum, [x, y], i) => { const [nx, ny] = ring[(i + 1) % ring.length]; return sum + (x - ring[0][0]) * (ny - ring[0][1]) - (nx - ring[0][0]) * (y - ring[0][1]); }, 0)) || 1;
const on = (ground: GroundLine, [left, right]: readonly [number, number], at: W) => {
  const { beyond, offset } = nearest(ground, at);
  return !beyond && offset > left && offset < right;
};
/** A run with a place every so many metres. */
function evenly(run: Run, perMetre: number): Run {
  const out: Run = { points: [run.points[0]], at: [run.at[0]] };
  for (let i = 1; i < run.points.length; i++) {
    const [a, b] = [run.points[i - 1], run.points[i]];
    const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / perMetre / along));
    for (let k = 1; k <= count; k++) {
      out.points.push([a[0] + ((b[0] - a[0]) * k) / count, a[1] + ((b[1] - a[1]) * k) / count]);
      out.at.push(run.at[i - 1] + ((run.at[i] - run.at[i - 1]) * k) / count);
    }
  }
  return out;
}
