/**
 * Where a fast road parts in two or two run together: a motorway and the
 * ramp that leaves it or comes in on it, a road and its slip road
 * (`Fan`). OpenStreetMap has them meet at a point in the road's middle; as
 * they're built and painted (N302), the ramp's lane is the road's outermost
 * one, bending out of it, and from where the two have parted the ground
 * between them is painted off with chevrons, out to a nose where the asphalt
 * ends (`Gore`). Used by street-net.ts, which leads their lanes so
 * (street-course.ts), and drawn by street-geometry.ts. Pure.
 */
import type { Ground } from "./street-draw";
import type { Arm } from "./street-net";
import { type Stretch, type W, heading, rightOf } from "./street-line";

/** Roads that part from one, or run together in it: `parts` from left to right, seen going out from the one they're `whole` in; none where that one's under the ground, in a tunnel they come out of. */
export type Fan = { whole?: Arm; parts: Arm[] };

const dot = (a: W, b: W) => a[0] * b[0] + a[1] * b[1];
const cross = (a: W, b: W) => a[0] * b[1] - a[1] * b[0];
/** How straight on a road goes out of the one it parts from, at least: some 37 degrees off it. */
const parting = 0.8;

/**
 * The fan at a point, if that's what meets there: roads driven fast, one of
 * them all the others' traffic comes from or goes on in, and nothing else
 * but driveways.
 */
export function fanOf(arms: readonly Arm[], oneWay: (line: Arm["line"]) => boolean, isRound: (line: Arm["line"]) => boolean): Fan | undefined {
  const roads = arms.filter(({ line }) => !line.minor);
  if (roads.length < 2 || !roads.some(({ line }) => line.fast) || roads.some(({ line }) => isRound(line))) return undefined;
  /** Whether the traffic of a one-way road's arm leaves the point. */
  const leaves = ({ line, ahead }: Arm) => (ahead === 1) === (line.tags.oneway !== "-1");
  if (roads.length === 2) {
    const [a, b] = roads;
    if (!a.ends || !b.ends || !oneWay(a.line) || !oneWay(b.line) || leaves(a) !== leaves(b) || dot(a.dir, b.dir) < parting) return undefined;
    return { parts: cross(a.dir, b.dir) > 0 ? [a, b] : [b, a] };
  }
  const fans = roads.flatMap((whole): Fan[] => {
    const into: W = [-whole.dir[0], -whole.dir[1]];
    const parts = roads.filter((arm) => arm !== whole);
    if (parts.some((arm) => dot(into, arm.dir) < parting) || !parts.some((arm) => arm.ends && oneWay(arm.line))) return [];
    const both = !oneWay(whole.line);
    // A road with both ways goes on as one: what comes to it does so on its own side.
    if (both ? parts.filter((arm) => !oneWay(arm.line)).length !== 1 : parts.some((arm) => !oneWay(arm.line) || leaves(arm) === leaves(whole))) return [];
    parts.sort((a, b) => cross(into, a.dir) - cross(into, b.dir));
    const main = parts.findIndex((arm) => !oneWay(arm.line));
    if (both && parts.some((arm, i) => oneWay(arm.line) && leaves(arm) !== i > main)) return [];
    return [{ whole, parts }];
  });
  return fans.length === 1 ? fans[0] : undefined;
}

/** A place out along a road's lane edge: which way it's on, how far along that, how far out from the point the roads part at, and how broad its shoulder is there. */
export type Out = { at: W; far: number; arm: Arm; along: number; shoulder: number };
/** The painted ground between two roads that part: the lane edges to each side of it at a few metres' step, from where they've parted to its nose. */
export type Gore = {
  layer: number;
  perMetre: number;
  /** The one to the left going out, and to the right, and how far out along each it reaches. */
  left: { arm: Arm; until: number };
  right: { arm: Arm; until: number };
  /** How far out the lanes have parted: before that the one's edge line is crossed by the other's traffic. */
  from: number;
  between: { p: W; q: W; wide: number; far: number }[];
};

/** How far apart the places looked at are, how far out it's looked, and how broad and long the painted ground is at most, in metres. */
const [step, farthest, broadest, longest] = [2, 170, 6.5, 90];
/** How broad the grass between the two shoulders is where the nose ends, in metres. */
export const noseWidth = 1.2;

/** How broad the ground between the lanes is for the two to be apart, in metres: less is one line. */
const parted = 0.15;

/** The place on a line of places nearest another, looked for from one of them on. */
export function footOn(line: readonly Out[], [x, y]: W, start: number) {
  let best = { at: line[start].at, far: line[start].far, index: start, distance: Infinity, shoulder: line[start].shoulder };
  for (let i = start + 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const [dx, dy] = [b.at[0] - a.at[0], b.at[1] - a.at[1]];
    const t = Math.max(0, Math.min(1, ((x - a.at[0]) * dx + (y - a.at[1]) * dy) / (dx * dx + dy * dy || 1)));
    const at: W = [a.at[0] + dx * t, a.at[1] + dy * t];
    const [ex, ey] = [x - at[0], y - at[1]];
    const distance = Math.sqrt(ex * ex + ey * ey);
    if (distance < best.distance) best = { at, far: a.far + (b.far - a.far) * t, index: i - 1, distance, shoulder: a.shoulder + (b.shoulder - a.shoulder) * t };
    // Well past it, it won't come nearer.
    else if (b.far - best.far > 40) break;
  }
  return best;
}

/** What lies between the right lane edge of one road and the left one of the next, out from where they part. */
export function goreOf(left: Arm, right: Arm, a: readonly Out[], b: readonly Out[], perMetre: number): Gore | undefined {
  if (a.length < 2 || b.length < 2) return undefined;
  const most = Math.min(farthest, a[a.length - 1].far);
  let [from, i, start, opened] = [0, 0, 0, 0];
  let between: Gore["between"] = [];
  let [aFar, bFar] = [0, 0];
  for (let far = 0; far <= most; far += step) {
    while (i < a.length - 2 && a[i + 1].far < far) i++;
    const [u, v] = [a[i], a[i + 1]];
    const t = Math.max(0, Math.min(1, (far - u.far) / (v.far - u.far || 1)));
    const p: W = [u.at[0] + (v.at[0] - u.at[0]) * t, u.at[1] + (v.at[1] - u.at[1]) * t];
    const foot = footOn(b, p, start);
    start = foot.index;
    const right = rightOf(heading(u.at, v.at));
    const wide = ((foot.at[0] - p[0]) * right[0] + (foot.at[1] - p[1]) * right[1]) / perMetre;
    [aFar, bFar] = [far, foot.far];
    // In the other's lanes still, not merely side by side with them.
    if (wide < -0.4) {
      from = far;
      between = [];
      continue;
    }
    if (wide < parted) opened = far;
    between.push({ p, q: foot.at, wide, far });
    // Past the end of the other, as far as it's known.
    if (Math.hypot(foot.at[0] - p[0], foot.at[1] - p[1]) / perMetre > Math.abs(wide) + 2) break;
    const shoulders = u.shoulder + (v.shoulder - u.shoulder) * t + foot.shoulder;
    if (wide >= broadest || wide - shoulders >= noseWidth || far - opened >= longest) break;
  }
  return { layer: Math.max(left.line.layer, right.line.layer), perMetre, left: { arm: left, until: aFar }, right: { arm: right, until: bFar }, from, between };
}

/** How far apart its chevrons are, how broad they're painted, how far in from its edges, and how broad it is where they begin, in metres; it's filled up to there. */
const [apart, stroke, inset, filled] = [4.5, 0.8, 0.35, 0.75];
/** The shortest that's painted: roads that part at once have a kerb between them, and no more. */
const shortestGore = 12;
/** The longest tip that's filled: one that takes longer to open is left as its two lines. */
const longestTip = 24;
/** Its paint: filled at its tip, then chevrons that point to it, and the line along the right one's lanes; the left's own edge line is its other side's. */
export function layGore(ground: Ground, order: number, { between, perMetre }: Gore, bold = 1) {
  if (between.length * step < shortestGore) return;
  const tip = between.findIndex(({ wide }) => wide >= filled);
  // Side by side at first, there's one line between them.
  const open = Math.max(0, between.findIndex(({ wide }) => wide >= parted) - 1);
  const solid = between.slice(open, tip < 0 ? undefined : tip + 1);
  if (solid.length > 1 && solid.length * step <= longestTip)
    ground.strip(
      order,
      solid.map(({ p }) => p),
      solid.map(({ q }) => q),
      "line",
    );
  const half = 0.09 * bold * perMetre;
  for (const side of ["p", "q"] as const) {
    const out = between.map((one, k) => rightOf(heading(between[Math.max(0, k - 1)][side], between[Math.min(between.length - 1, k + 1)][side])));
    ground.strip(
      order,
      between.map((one, k): W => [one[side][0] - out[k][0] * half, one[side][1] - out[k][1] * half]),
      between.map((one, k): W => [one[side][0] + out[k][0] * half, one[side][1] + out[k][1] * half]),
      "line",
    );
  }
  if (tip < 0) return;
  const [first, last] = [between[tip].far, between[between.length - 1].far];
  /** A place on it, some metres out: a share of the way over from the left one's lanes to the right one's. */
  const place = (far: number, side: -1 | 0 | 1): W => {
    const k = Math.max(0, Math.min(between.length - 2, Math.floor((far - between[0].far) / step)));
    const [a, b] = [between[k], between[k + 1]];
    const t = Math.max(0, Math.min(1, (far - a.far) / (b.far - a.far || 1)));
    const mix = (u: W, v: W): W => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
    const [p, q] = [mix(a.p, b.p), mix(a.q, b.q)];
    const wide = Math.hypot(q[0] - p[0], q[1] - p[1]) / perMetre || 1;
    const share = side ? 0.5 + side * Math.max(0, 0.5 - inset / wide) : 0.5;
    return [p[0] + (q[0] - p[0]) * share, p[1] + (q[1] - p[1]) * share];
  };
  const wideAt = (far: number) => between[Math.max(0, Math.min(between.length - 1, Math.round((far - between[0].far) / step)))].wide;
  for (let far = first + apart * 0.6; ; far += apart) {
    const back = wideAt(far) * 0.5;
    if (far + back + stroke > last - 0.5) break;
    for (const side of [-1, 1] as const) ground.fan(order, [place(far, 0), place(far + back, side), place(far + back + stroke, side), place(far + stroke, 0)], "line");
  }
}

/** A road's lane edges where roads part from it, on each of its own sides: where the edge line isn't its to draw, where it's crossed, and where there's no shoulder to see; and where all of it lies in another's lanes. */
export type EdgeCuts = Record<"left" | "right", { none: Stretch[]; dashed: Stretch[]; plain: Stretch[] }> & { merged: Stretch[] };
export const noCuts = (): EdgeCuts => ({ left: { none: [], dashed: [], plain: [] }, right: { none: [], dashed: [], plain: [] }, merged: [] });
