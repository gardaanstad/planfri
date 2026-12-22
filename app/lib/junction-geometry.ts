/**
 * An intersection drawn from above, to scale (lib/junction.ts): its arms'
 * lanes up to where they stop, its kerbs rounded from arm to arm or round a
 * roundabout, each arm's sidewalk, cycleway and green running round the
 * corner into the next one's, its crossings, stop lines and arrows, and
 * cycle lanes carried across. On the map as a mesh over the streets
 * (`junctionMesh`), on a page as paths (`junctionPaths`).
 *
 * Worked out in metres from the middle, y down and north up, and set down
 * where it's drawn. Pure, as street-draw.ts, which it's drawn with, is.
 */
import type { Point } from "./data";
import { interchangeMesh, interchangePaths, interchangeReach } from "./interchange-geometry";
import { type JunctionArm, type JunctionLayout, driven, incoming } from "./junction";
import { type Lane, laneOffsets } from "./street";
import { type Ground, MeshBuilder, PathBuilder, bar, dashes, disc, kerbWidth, layStreet, plant, raised, raisedPaintOf, shape } from "./street-draw";
import { type W, metresPerWorld, rightOf, worldOf } from "./street-line";
import { type StreetPhase, orderOf, planLayer } from "./street-look";
import { slotsOf } from "./street-slots";

const radians = Math.PI / 180;
/** The middle of the widest gap between arms, by the compass: where there's most room beside them. North with none. */
export function widestGap(arms: readonly Pick<JunctionArm, "bearing">[]) {
  const bearings = arms.map(({ bearing }) => bearing).sort((a, b) => a - b);
  const gaps = bearings.map((from, i) => ({ from, width: (bearings[(i + 1) % bearings.length] - from + 360) % 360 || 360 }));
  const widest = gaps.reduce((a, b) => (b.width > a.width + 1 ? b : a), { from: 0, width: 0 });
  return (widest.from + widest.width / 2) % 360;
}
/** The direction of a bearing, north up the page. */
export const directionOf = (bearing: number): W => [Math.sin(bearing * radians), -Math.cos(bearing * radians)];

/** An arm with traffic, as it leaves the middle. */
type Leg = {
  arm: JunctionArm;
  dir: W;
  /** Its carriageway's strips, from its left kerb, and where that lies: metres to the left and right of its middle. */
  carriage: Lane[];
  left: number;
  right: number;
  /** What lies past each kerb, outward from it. */
  beyond: { left: Lane[]; right: Lane[] };
};

function legOf(arm: JunctionArm): Leg {
  const first = arm.lanes.findIndex((lane) => !raised(lane));
  const last = arm.lanes.findLastIndex((lane) => !raised(lane));
  const carriage = arm.lanes.slice(first, last + 1);
  const half = carriage.reduce((sum, lane) => sum + lane.width, 0) / 2;
  return {
    arm,
    dir: directionOf(arm.bearing),
    carriage,
    left: half,
    right: half,
    beyond: { left: arm.lanes.slice(0, first).reverse(), right: arm.lanes.slice(last + 1) },
  };
}

/** A place `u` metres out along an arm and `v` to the right of its middle. */
const on = ({ dir }: Pick<Leg, "dir">, u: number, v: number): W => {
  const right = rightOf(dir);
  return [dir[0] * u + right[0] * v, dir[1] * u + right[1] * v];
};

/** A roundabout's ring is a lane wide, or two where an arm comes in with two. */
const ringOf = (legs: readonly Leg[]) => (legs.some((leg) => incoming(leg.carriage).length > 1) ? 9 : 6.5);

type Shaped = { layout: JunctionLayout; legs: Leg[]; /** The outside of a roundabout's ring; none for a plain junction. */ ring?: number };
function shapeOf(layout: JunctionLayout): Shaped {
  const legs = layout.arms
    .filter(driven)
    .map(legOf)
    .sort((a, b) => a.arm.bearing - b.arm.bearing);
  if (layout.form !== "roundabout") return { layout, legs };
  // Never so small that an arm is wider than what it runs into.
  const widest = Math.max(0, ...legs.map((leg) => Math.max(leg.left, leg.right)));
  return { layout, legs, ring: Math.max((layout.island ?? 8) + ringOf(legs), widest + 2) };
}

/** Points round a circle, by bearing; its reach may go from one to another on the way. */
const round = (middle: W, reach: number, from: number, to: number, count: number, end = reach): W[] =>
  Array.from({ length: count }, (_, k) => {
    const t = k / (count - 1);
    const [x, y] = directionOf(from + (to - from) * t);
    const out = reach + (end - reach) * t;
    return [middle[0] + x * out, middle[1] + y * out];
  });
const bearingFrom = ([x0, y0]: W, [x1, y1]: W) => Math.atan2(x1 - x0, y0 - y1) / radians;
/** A bearing's change, the short way round. */
const swing = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/**
 * The line `a` metres past the first arm's right kerb and `b` past the next
 * one's left, round the corner between them: in along the first from
 * `reach`, round, and out along the next. As many points whatever `a` and
 * `b`, so two of them have a strip between them: a sidewalk's inner edge
 * turns tighter than its kerb, as it's laid.
 */
function cornerLine({ layout, legs, ring }: Shaped, from: Leg, to: Leg, a: number, b: number, reach: number): W[] {
  const right = from.right + a;
  const left = to.left + b;
  const turn = legs.length === 1 ? 360 : (to.arm.bearing - from.arm.bearing + 360) % 360 || 360;
  const ends = (points: W[]): W[] => [on(from, reach, right), ...points, on(to, reach, -left)];
  const radiusPast = (past: number) => Math.max(0.05, layout.radius - past);

  if (ring) {
    // Off each kerb onto the ring, by a circle that touches both, then round it.
    const off = (leg: Leg, side: 1 | -1, beside: number, past: number) => {
      const radius = radiusPast(past);
      const u = Math.sqrt(Math.max(0, (ring + past + radius) ** 2 - (beside + radius) ** 2));
      const middle = on(leg, u, side * (beside + radius));
      return { middle, radius, bearing: bearingFrom([0, 0], middle) };
    };
    const first = off(from, 1, right, a);
    const second = off(to, -1, left, b);
    // Two arms so close that there's no ring between them turn straight into each other.
    let round0 = from.arm.bearing + swing(from.arm.bearing, first.bearing);
    let round1 = from.arm.bearing + turn + swing(to.arm.bearing, second.bearing);
    if (round0 > round1) round0 = round1 = (round0 + round1) / 2;
    const kerb = from.arm.bearing - 90;
    const other = to.arm.bearing + 90;
    return ends([
      ...round(first.middle, first.radius, kerb, kerb + swing(kerb, first.bearing + 180), 5),
      // Strips broader on one side than the other ease over on the way.
      ...round([0, 0], ring + a, round0, round1, 11, ring + b),
      ...round(second.middle, second.radius, other + swing(other, second.bearing + 180), other, 5),
    ]);
  }

  const angle = turn * radians;
  const radius = radiusPast((a + b) / 2);
  if (turn > 20 && turn < 160) {
    // Where the two would meet, along each arm; then the rounding, as wide as there's room for.
    const s = (left + right * Math.cos(angle)) / Math.sin(angle);
    const t = (right + left * Math.cos(angle)) / Math.sin(angle);
    const tangent = Math.max(0.02, Math.min(radius / Math.tan(angle / 2), reach - Math.max(s, t) - 0.5));
    const turned = tangent * Math.tan(angle / 2);
    const kerb = from.arm.bearing - 90;
    return ends(round(on(from, s + tangent, right + turned), turned, kerb, kerb - (180 - turn), 21));
  }
  if (turn >= 160 && turn <= 200) {
    // The street going on, its kerb drawn across to where the next one's lies.
    const [start, end] = [on(from, 7, right), on(to, 7, -left)];
    return ends(Array.from({ length: 21 }, (_, k): W => [start[0] + ((end[0] - start[0]) * k) / 20, start[1] + ((end[1] - start[1]) * k) / 20]));
  }
  // The outside of a bend, round from one kerb to the other; past a street's end, round that.
  return ends(
    Array.from({ length: 21 }, (_, k): W => {
      const [x, y] = directionOf(from.arm.bearing + 90 + ((turn - 180) * k) / 20);
      const out = right + ((left - right) * k) / 20;
      return [x * out, y * out];
    }),
  );
}

/** How far out along an arm its kerbs are round their corners. */
function mouthOf(shaped: Shaped, index: number, reach: number) {
  const { legs } = shaped;
  const leg = legs[index];
  const next = cornerLine(shaped, leg, legs[(index + 1) % legs.length], 0, 0, reach);
  const before = cornerLine(shaped, legs[(index + legs.length - 1) % legs.length], leg, 0, 0, reach);
  const along = ([x, y]: W) => x * leg.dir[0] + y * leg.dir[1];
  return Math.max(along(next[1]), along(before[before.length - 2]), 0);
}

export const zebraDepth = 3;
/** How far out from where an arm's corners end its crossing begins: at a roundabout, a car's length back from the ring. */
const crossingPast = ({ ring }: Shaped) => (ring ? 4.5 : 0.4);
/** Where across an arm its crossing lies, and where who comes in stops, in metres from the middle. */
function marksOf(shaped: Shaped, leg: Leg, mouth: number) {
  const crossing = leg.arm.crossing ? mouth + crossingPast(shaped) : undefined;
  return { crossing, stop: crossing === undefined ? mouth + 0.4 : crossing + zebraDepth + 1 };
}

const farthest = 80;
/** How far out from its middle a layout is drawn, to show its arms on their way. */
export function reachOf(layout: JunctionLayout) {
  if (layout.form === "interchange") return interchangeReach(layout);
  const shaped = shapeOf(layout);
  const stops = shaped.legs.map((leg, i) => marksOf(shaped, leg, mouthOf(shaped, i, farthest)).stop);
  return Math.min(farthest, Math.max(22, Math.ceil(Math.max(0, ...stops) + 12)));
}

/** Where a layout is drawn: its middle, how long a metre is there, and how far out. */
type Spot = { at: W; perMetre: number; reach: number; layer?: number; outline?: boolean };

export function drawJunction(ground: Ground, layout: JunctionLayout, { at, perMetre, reach, layer = 0, outline = false }: Spot) {
  const shaped = shapeOf(layout);
  const { legs, ring } = shaped;
  const order = (phase: StreetPhase) => orderOf(layer, phase);
  const set = ([x, y]: W): W => [at[0] + x * perMetre, at[1] + y * perMetre];
  const mouths = legs.map((_, i) => mouthOf(shaped, i, reach));
  const marks = legs.map((leg, i) => marksOf(shaped, leg, mouths[i]));
  const place = (leg: Leg, u: number, v: number) => set(on(leg, u, v));

  // Paths and pedestrian streets, in under the sidewalk they come to.
  for (const arm of layout.arms.filter((one) => !driven(one))) {
    const leg = { dir: directionOf(arm.bearing) };
    for (const { lane, from, to } of laneOffsets(arm.lanes)) {
      const paint = raisedPaintOf(lane);
      if (paint) ground.strip(order("ground"), [set(on(leg, 0, from)), set(on(leg, reach, from))], [set(on(leg, 0, to)), set(on(leg, reach, to))], paint);
    }
  }
  if (!legs.length) return;

  // Round each corner, from one arm's strips to the next one's: those alike
  // run on, the rest taper off as they turn.
  const corners = legs.map((from, i) => {
    const to = legs[(i + 1) % legs.length];
    const line = (a: number, b: number) => cornerLine(shaped, from, to, a, b, reach).map(set);
    const kerb = line(0, 0);
    let [a, b] = [0, 0];
    for (const { before, after } of slotsOf(from.beyond.right, to.beyond.left)) {
      const [wa, wb] = [before?.width ?? 0, after?.width ?? 0];
      const lane = (before ?? after)!;
      const paint = raisedPaintOf(lane);
      if (paint) ground.strip(order("ground"), line(a, b), line(a + wa, b + wb), paint);
      // Trees along what's straight of it.
      if (lane.kind === "green" && lane.trees)
        for (const [leg, side, width, out, start] of [
          [from, 1, wa, from.right + a, marks[i].stop],
          [to, -1, wb, to.left + b, marks[(i + 1) % legs.length].stop],
        ] as const)
          // One in a strip that's opening up, as a layout slides into another, grows with it.
          for (let k = 0; width && start + 2 + k * 9 < reach; k++)
            plant(ground, layer, place(leg, start + 2 + k * 9, side * (out + width / 2)), perMetre, k + side + 1, Math.min(1, width / 1.2));
      a += wa;
      b += wb;
    }
    if (a + b) ground.strip(order("kerb"), kerb, line(kerbWidth, kerbWidth), "kerb");
    if (outline) ground.strip(order("trees"), line(a, b), line(a + 0.3, b + 0.3), "outline");
    return kerb;
  });
  const middle = set([0, 0]);
  const edge = corners.flat();
  ground.fan(order("asphalt"), [middle, ...edge, edge[0]], "asphalt");
  // Raised, its own surface as far out each arm as its corners turn, its
  // crossing with it, and up to it a ramp, marked with teeth.
  if (layout.raised && !ring) {
    const tops = marks.map(({ crossing }, i) => (crossing === undefined ? mouths[i] : crossing + zebraDepth + 0.1));
    const core = corners.flatMap((kerb, i) => {
      const next = (i + 1) % legs.length;
      return [place(legs[i], tops[i], legs[i].right), ...kerb.slice(1, -1), place(legs[next], tops[next], -legs[next].left)];
    });
    ground.fan(order("paint"), [middle, ...core, core[0]], "raised");
    for (const [i, { arm, left, right }] of legs.entries()) {
      const wide = left + right;
      const count = Math.max(1, Math.floor(wide / 1.1));
      const step = wide / count;
      const teeth = Array.from({ length: count }, (_, k): [number, number][] => {
        const v = -left + (k + 0.5) * step;
        return [[tops[i] + 0.8, v - step * 0.3], [tops[i] + 0.8, v + step * 0.3], [tops[i], v]];
      });
      shape(ground, order("detail"), middle, directionOf(arm.bearing), perMetre, teeth, "line");
    }
  }

  for (const [i, leg] of legs.entries()) {
    const { crossing, stop } = marks[i];
    const strips = laneOffsets(leg.carriage, leg.left);
    layStreet(ground, {
      layer,
      run: { points: [middle, place(leg, reach, 0)], at: [0, reach] },
      perMetre,
      lanes: leg.carriage,
      centre: leg.left,
      gaps: { ground: [], paint: [[0, stop]], bays: [[0, stop + 5]] },
      kerbed: false,
      painted: true,
      turns: leg.arm.turns && { backward: leg.arm.turns },
      length: reach,
    });
    if (crossing !== undefined) {
      // From kerb to kerb, a refuge left clear.
      const u = crossing + zebraDepth / 2;
      const legs: { from: number; to: number }[] = [];
      for (const [i, { lane, from, to }] of strips.entries()) {
        if (raised(lane)) continue;
        if (i > 0 && !raised(strips[i - 1].lane)) legs[legs.length - 1].to = to;
        else legs.push({ from, to });
      }
      for (const { from, to } of legs) {
        const run = { points: [place(leg, u, from), place(leg, u, to)], at: [from + leg.left, to + leg.left] };
        dashes(ground, order("detail"), run, perMetre, [-zebraDepth / 2, zebraDepth / 2], [0.5, 0.5], "zebra");
      }
    }
    // Where who comes in stops: a line at a light, teeth where they give way.
    const comes = strips.filter(({ lane }) => !raised(lane) && lane.dir === "backward" && lane.kind !== "parking");
    if (!comes.length) continue;
    const [from, to] = [comes[0].from, comes[comes.length - 1].to];
    const givesWay = ring ? true : layout.control === "yield" && leg.arm.yields;
    // Round a roundabout they give way at the ring, past the crossing.
    const line = ring ? mouths[i] + 0.4 : stop;
    if (givesWay)
      for (let v = from + 0.45; v < to - 0.2; v += 0.8)
        shape(ground, order("detail"), middle, leg.dir, perMetre, [[[line, v - 0.27], [line, v + 0.27], [line + 0.7, v]]], "line");
    else if (layout.control === "signals") shape(ground, order("detail"), middle, leg.dir, perMetre, bar([line, from + 0.1], [line, to - 0.1], 0.2), "line");
  }
  if (!ring) for (const [i, leg] of legs.entries()) carryAcross(ground, order("paint"), shaped, i, leg, marks.map(({ stop }) => stop), mouths, set);

  if (ring) {
    // Its island: a kerb, planting, and a tree where there's room for one.
    const island = ring - ringOf(legs);
    const around = (reach: number) => round([0, 0], reach, 0, 360, 41).map(set);
    ground.strip(order("paint"), around(island), around(island - 0.3), "kerb");
    disc(ground, order("paint"), middle, perMetre, island - 0.3, 40, "green");
    if (island >= 4) plant(ground, layer, middle, perMetre, 2);
  }
}

/** The arm most nearly straight across from another, if any is. */
function across(legs: readonly Leg[], index: number) {
  const back = legs[index].arm.bearing + 180;
  const best = legs.map((leg, i) => ({ i, off: Math.abs(swing(back, leg.arm.bearing)) })).reduce((a, b) => (b.off < a.off ? b : a));
  return best.off <= 35 && best.i !== index ? best.i : undefined;
}

/** Cycle lanes and cycleways on over the junction, from where one comes in to where it goes on straight ahead. */
function carryAcross(ground: Ground, order: number, { legs }: Shaped, index: number, leg: Leg, stops: readonly number[], mouths: readonly number[], set: (at: W) => W) {
  const other = across(legs, index);
  if (other === undefined) return;
  const ahead = legs[other];
  const link = (u0: number, [a0, a1]: readonly [number, number], u1: number, [b0, b1]: readonly [number, number], paint: "cycle" | "cycleway") =>
    ground.strip(order, [set(on(leg, u0, a0)), set(on(ahead, u1, b0))], [set(on(leg, u0, a1)), set(on(ahead, u1, b1))], paint);
  // In the carriageway: in on this arm's left, out on the other's right, so its edges change over.
  const comes = laneOffsets(leg.carriage, leg.left).find(({ lane }) => lane.kind === "cycle" && lane.dir === "backward");
  const goes = laneOffsets(ahead.carriage, ahead.left).findLast(({ lane }) => lane.kind === "cycle" && lane.dir === "forward");
  if (comes && goes) link(stops[index], [comes.from, comes.to], stops[other], [goes.to, goes.from], "cycle");
  // Beside it: over the arms between, along this one's left kerb.
  const beside = (strips: readonly Lane[]) => {
    let out = 0;
    for (const strip of strips) {
      if (strip.kind === "cycleway") return [out, out + strip.width] as const;
      out += strip.width;
    }
    return undefined;
  };
  const [here, there] = [beside(leg.beyond.left), beside(ahead.beyond.right)];
  if (here && there)
    link(mouths[index], [-leg.left - here[0], -leg.left - here[1]], mouths[other], [ahead.right + there[0], ahead.right + there[1]], "cycleway");
}

/** A project's planned junction on the map, over its planned street, outlined as that is. */
export function junctionMesh(key: string, at: Point, layout: JunctionLayout) {
  if (layout.form === "interchange") return interchangeMesh(key, at, layout);
  const middle = worldOf(at);
  const mesh = new MeshBuilder(middle);
  drawJunction(mesh, layout, { at: middle, perMetre: 1 / metresPerWorld(at[0]), reach: reachOf(layout), layer: planLayer + 1, outline: true });
  return mesh.empty ? undefined : mesh.build(key);
}

/** A layout as paths in metres from its middle, lowest first, its arms drawn `reach` out. */
export function junctionPaths(layout: JunctionLayout, reach: number) {
  if (layout.form === "interchange") return interchangePaths(layout.roads ?? [], Math.max(1, reach / 70));
  const paths = new PathBuilder();
  drawJunction(paths, layout, { at: [0, 0], perMetre: 1, reach });
  return paths.paths();
}

/** What an arm takes up, in metres: from how far out it's a street of its own, and how far to each side of its middle its strips reach. */
export type Spread = { from: number; left: number; right: number };
/** Each arm's, by its id. */
export function spreadOf(layout: JunctionLayout): Map<string, Spread> {
  const shaped = shapeOf(layout);
  const mouths = new Map(shaped.legs.map((leg, i) => [leg.arm.id, mouthOf(shaped, i, farthest)]));
  return new Map(
    layout.arms.map((arm) => {
      const strips = laneOffsets(arm.lanes);
      return [arm.id, { from: mouths.get(arm.id) ?? 4, left: -(strips[0]?.from ?? 0), right: strips.at(-1)?.to ?? 0 }];
    }),
  );
}

/** What an editor takes hold of on a drawn layout (junction-tools.tsx), in metres from the middle. */
export type Handles = {
  /** Where each arm with traffic is crossed, or would be: how far out that begins, and how far the carriageway reaches to each side. */
  crossings: { arm: string; from: number; left: number; right: number }[];
  /** The corner its rounding is shown at: where its kerbs would meet, the way out from there, and how far out along it the rounding's centre lies for each metre of radius. */
  corner?: { at: W; dir: W; perRadius: number };
};
export function handlesOf(layout: JunctionLayout): Handles {
  const shaped = shapeOf(layout);
  const { legs, ring } = shaped;
  const crossings = legs.map((leg, i) => ({ arm: leg.arm.id, from: mouthOf(shaped, i, farthest) + crossingPast(shaped), left: leg.left, right: leg.right }));
  if (ring || legs.length < 2) return { crossings };
  // The squarest, and of those alike the one nearest the drawing's lower right.
  const [corner] = legs
    .map((leg, i) => ({ leg, next: legs[(i + 1) % legs.length] }))
    .map(({ leg, next }) => ({ leg, next, turn: (next.arm.bearing - leg.arm.bearing + 360) % 360 }))
    .filter(({ turn }) => turn > 35 && turn < 145)
    .map((one) => ({ ...one, bearing: one.leg.arm.bearing + one.turn / 2 }))
    .sort((a, b) => Math.round((Math.abs(a.turn - 90) - Math.abs(b.turn - 90)) / 15) || Math.abs(swing(135, a.bearing)) - Math.abs(swing(135, b.bearing)));
  if (!corner) return { crossings };
  const { leg, next, turn, bearing } = corner;
  const angle = turn * radians;
  return { crossings, corner: { at: on(leg, (next.left + leg.right * Math.cos(angle)) / Math.sin(angle), leg.right), dir: directionOf(bearing), perRadius: 1 / Math.sin(angle / 2) } };
}
