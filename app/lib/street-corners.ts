/**
 * What lies between two streets that leave a junction beside each other:
 * a corner rounded as its kerbs are, the nose between a road and a slip
 * road that parts from it, the outside of a bend, or a kerb that shifts.
 * Worked out on the kerbs as they're drawn (`KerbLine`), bends and swings
 * and all, so the corner lies flush with both. Used by street-net.ts. Pure.
 */
import type { Arm, Corner, Meeting } from "./street-net";
import { noseWidth } from "./street-ramps";
import { type W, heading, normals, rightOf } from "./street-line";

/** An arm's kerb on one side, outward from the junction, in world pixels. */
export type KerbLine = readonly W[];

const radians = Math.PI / 180;
/** The corner radius of a street's kerb, in metres; a driveway's is tighter, and where two drawn roads for traffic alone meet it's wider. */
export const cornerRadius = (a: Arm, b: Arm) => (a.line.minor || b.line.minor ? 3 : a.line.planned && b.line.planned && a.line.fast && b.line.fast ? 12 : 6);
/** How far short of each other two kerbs may be cut off and still have a corner between them, in metres. */
const short = 5;
/** How far a corner goes in under the streets it joins, in metres: no slit shows between. */
const under = 0.5;
/** How sharp two streets meet, at most, for a round corner between them whatever else, in degrees: straighter, one's kerb swings in to the other's. */
const squarish = 125;
/** How far a street's corner may stick out past the next one's kerb without being seen, in metres. */
const slight = 0.08;
/** How broad the nose between a road and one that parts from it is where the asphalt ends, in metres. */
const broad = 1;

/** Where along `p`–`q` (0–1) it crosses `a`–`b`, if it does. */
export function crossingShare(p: W, q: W, a: W, b: W) {
  const rx = q[0] - p[0];
  const ry = q[1] - p[1];
  const sx = b[0] - a[0];
  const sy = b[1] - a[1];
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-18) return undefined;
  const t = ((a[0] - p[0]) * sy - (a[1] - p[1]) * sx) / denominator;
  const u = ((a[0] - p[0]) * ry - (a[1] - p[1]) * rx) / denominator;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : undefined;
}

/** A line moved to its right, in the units it's in. */
const beside = (line: KerbLine, by: number): W[] => {
  const turns = normals(line);
  return line.map((point, i) => {
    const { n, scale } = turns[i];
    return [point[0] + n[0] * by * scale, point[1] + n[1] * by * scale];
  });
};
/** A kerb with its start drawn back the way it comes from, past the point it's cut off at. */
const further = (line: KerbLine, perMetre: number): W[] => {
  const dir = heading(line[0], line[1]);
  return [[line[0][0] - dir[0] * short * perMetre, line[0][1] - dir[1] * short * perMetre], ...line];
};
/** Where a line first crosses another. */
function meetingPlace(a: KerbLine, b: KerbLine): W | undefined {
  for (let i = 1; i < a.length; i++) {
    let first: number | undefined;
    for (let j = 1; j < b.length; j++) {
      const share = crossingShare(a[i - 1], a[i], b[j - 1], b[j]);
      if (share !== undefined && (first === undefined || share < first)) first = share;
    }
    if (first !== undefined) return [a[i - 1][0] + (a[i][0] - a[i - 1][0]) * first, a[i - 1][1] + (a[i][1] - a[i - 1][1]) * first];
  }
  return undefined;
}
/** The place on a line nearest another, and after which of its points it lies. */
function footOn(line: KerbLine, [x, y]: W): { at: W; after: number; distance: number } {
  let at = line[0];
  let after = 0;
  let distance = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const footX = a[0] + dx * t;
    const footY = a[1] + dy * t;
    const ex = x - footX;
    const ey = y - footY;
    const far = Math.sqrt(ex * ex + ey * ey);
    if (far >= distance) continue;
    at = [footX, footY];
    after = i - 1;
    distance = far;
  }
  return { at, after, distance };
}

/** Points round a middle from one angle to another, the reach going from one to the other too. */
const arcOf = ([x, y]: W, from: number, to: number, start: number, end: number): W[] =>
  Array.from({ length: 9 }, (_, k) => {
    const angle = from + ((to - from) * k) / 8;
    const reach = start + ((end - start) * k) / 8;
    return [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach];
  });

/**
 * The corner between one arm's right kerb and the next one's left: the
 * circle that touches both, and the asphalt from where they'd meet out to
 * it. The radius is the widest up to `radius` there's room for.
 */
function rounded(a: KerbLine, b: KerbLine, radius: number, perMetre: number): { asphalt: W[]; kerb: W[] } | undefined {
  const [inA, inB] = [beside(a, -under * perMetre), beside(b, under * perMetre)];
  const inside = meetingPlace(inA, inB);
  if (!inside) return undefined;
  for (let r = radius; r > 0.5; r *= 0.75) {
    const reach = r * perMetre;
    const middle = meetingPlace(beside(a, reach), beside(b, -reach));
    if (!middle) continue;
    // Where they'd meet lies right by it: further off, it's another place the two cross.
    if (Math.hypot(inside[0] - middle[0], inside[1] - middle[1]) > 6 * reach) continue;
    const [p, q] = [footOn(a, middle), footOn(b, middle)];
    // Round a bend sharper than it, it touches neither where it should.
    if (Math.abs(p.distance - reach) > 0.12 * reach || Math.abs(q.distance - reach) > 0.12 * reach) continue;
    const first = Math.atan2(p.at[1] - middle[1], p.at[0] - middle[0]);
    let sweep = Math.atan2(q.at[1] - middle[1], q.at[0] - middle[0]) - first;
    sweep -= Math.round(sweep / (2 * Math.PI)) * 2 * Math.PI;
    const kerb = arcOf(middle, first, first + sweep, p.distance, q.distance);
    // Along each kerb out to where the arc touches it, in under the street.
    const [start, startAt] = [footOn(inA, inside).after, footOn(inA, p.at)];
    const [end, endAt] = [footOn(inB, inside).after, footOn(inB, q.at)];
    return { asphalt: [inside, ...inA.slice(start + 1, startAt.after + 1), startAt.at, ...kerb, endAt.at, ...inB.slice(end + 1, endAt.after + 1).reverse()], kerb };
  }
  return undefined;
}

/** The same between two streets that leave junctions close by each other, whose kerbs meet before they reach the street between: none where that's further than `near` metres off. */
export function cornerBeyond(from: Arm, to: Arm, a: KerbLine, b: KerbLine, at: W, near: number): Omit<Corner, "kerb"> & { kerb: W[] } | undefined {
  const perMetre = from.line.perMetre;
  if (a.length < 2 || b.length < 2) return undefined;
  const met = meetingPlace(a, b);
  if (!met || Math.hypot(met[0] - at[0], met[1] - at[1]) > near * perMetre) return undefined;
  // Ground lies between them past where they meet, not before it, as in an island between a street's two ways.
  const way = (kerb: KerbLine) => {
    const { after } = footOn(kerb, met);
    return heading(kerb[after], kerb[after + 1]);
  };
  const [p, q] = [way(a), way(b)];
  if (p[0] * q[1] - p[1] * q[0] < 0.05) return undefined;
  const made = rounded(a, b, cornerRadius(from, to), perMetre);
  return made && { layer: Math.min(from.line.layer, to.line.layer), ...made, perMetre, minor: (from.line.minor || to.line.minor) && !from.line.layer && !to.line.layer };
}

/** The asphalt between a road's kerb and that of one that parts from it aslant, as far as it takes them to come a nose's breadth apart. */
function noseOf(a: KerbLine, b: KerbLine, perMetre: number, nose = broad): { asphalt: W[]; kerb: W[] } | undefined {
  const steps: { p: W; q: W; wide: number }[] = [];
  let along = 0;
  for (let i = 1; i < a.length; i++) {
    const length = Math.hypot(a[i][0] - a[i - 1][0], a[i][1] - a[i - 1][1]);
    const dir = heading(a[i - 1], a[i]);
    const right = rightOf(dir);
    for (; along < length; along += 2 * perMetre) {
      const p: W = [a[i - 1][0] + dir[0] * along, a[i - 1][1] + dir[1] * along];
      const { at: q } = footOn(b, p);
      const wide = ((q[0] - p[0]) * right[0] + (q[1] - p[1]) * right[1]) / perMetre;
      // Past the end of the other, they never came apart.
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) / perMetre > Math.abs(wide) + 2) return undefined;
      if (wide > -under * 2) steps.push({ p, q, wide });
      else steps.length = 0;
      if (wide < nose) continue;
      if (steps.length < 2) return undefined;
      const inward = (from: W, by: number): W => [from[0] + right[0] * by * perMetre, from[1] + right[1] * by * perMetre];
      // Rounded, as a nose's kerb is.
      const [m, reach]: [W, number] = [[(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], Math.hypot(q[0] - p[0], q[1] - p[1]) / 2];
      const turn = Math.atan2(p[1] - m[1], p[0] - m[0]);
      const kerb = arcOf(m, turn, turn - Math.PI, reach, reach);
      return { asphalt: [...steps.map((step) => inward(step.p, -under)), ...kerb, ...steps.map((step) => inward(step.q, under)).reverse()], kerb };
    }
    along -= length;
  }
  return undefined;
}

/** Whether a place lies out from a junction between two of its arms, or all but: `turn` on from the first's angle to the other's. */
function facing([x, y]: W, [ox, oy]: W, angle: number, turn: number) {
  const slack = 25 * radians;
  const by = (Math.atan2(y - oy, x - ox) - angle + 4 * Math.PI + slack) % (2 * Math.PI);
  return by < turn + 2 * slack;
}

/** How far a kerb takes to swing in to a narrower street's for each metre it's to move, at least and at most, in metres; along a fast road it takes longer. */
const [swing, fastSwing, shortest, longest] = [3.2, 7, 3, 40];
/** How far a place lies out past an arm's kerb, on the ground's side of it (`side`: 1 where that's to its left, going out), in metres. */
function past(kerb: KerbLine, [x, y]: W, side: 1 | -1, perMetre: number) {
  const right = rightOf(heading(kerb[0], kerb[1]));
  return (-((x - kerb[0][0]) * right[0] + (y - kerb[0][1]) * right[1]) * side) / perMetre;
}
/**
 * The kerb of a street that ends broader than the next one is there: from
 * its corner, which sticks out past the other's kerb, swung in to it over
 * some metres, as a kerb is laid, and the asphalt within.
 */
function swungIn(wide: KerbLine, narrow: KerbLine, by: number, at: W, perMetre: number, side: 1 | -1, fast: boolean): { asphalt: W[]; kerb: W[] } | undefined {
  const start = wide[0];
  const on = heading(wide[1], wide[0]);
  // Where along the narrow one's kerb the corner lies, and where the swing ends.
  const first = heading(narrow[0], narrow[1]);
  const from = Math.max(0, ((start[0] - narrow[0][0]) * first[0] + (start[1] - narrow[0][1]) * first[1]) / perMetre);
  const over = from + Math.min(longest, Math.max(shortest, by * (fast ? fastSwing : swing)));
  const back: W[] = [narrow[0]];
  let along = 0;
  let end: { at: W; dir: W } | undefined;
  for (let i = 1; i < narrow.length && !end; i++) {
    const length = Math.hypot(narrow[i][0] - narrow[i - 1][0], narrow[i][1] - narrow[i - 1][1]) / perMetre;
    const dir = heading(narrow[i - 1], narrow[i]);
    const left = over - along;
    if (length >= left || i === narrow.length - 1) {
      const far = Math.min(length, left) * perMetre;
      end = { at: [narrow[i - 1][0] + dir[0] * far, narrow[i - 1][1] + dir[1] * far], dir };
      back.push(end.at);
    } else back.push(narrow[i]);
    along += length;
  }
  if (!end) return undefined;
  const reach = Math.hypot(end.at[0] - start[0], end.at[1] - start[1]) * 0.4;
  const [c, d]: [W, W] = [[start[0] + on[0] * reach, start[1] + on[1] * reach], [end.at[0] - end.dir[0] * reach, end.at[1] - end.dir[1] * reach]];
  const kerb = Array.from({ length: 9 }, (_, k): W => {
    const t = k / 8;
    const [p, q, r, s] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t ** 2 * (1 - t), t ** 3];
    return [start[0] * p + c[0] * q + d[0] * r + end.at[0] * s, start[1] * p + c[1] * q + d[1] * r + end.at[1] * s];
  });
  // In under the narrow one, and out along the broad one a little.
  const inner = beside(back, under * side * perMetre);
  return { asphalt: [at, ...kerb, ...inner.reverse()], kerb };
}

/**
 * What's between each arm and the next one clockwise, whose left kerb meets
 * the first one's right. One street going on from way to way is drawn whole
 * as it is (`StreetNet.course`).
 */
export function* cornersOf({ arms, on: goesOn, halves, fan }: Meeting, kerbOf: (arm: Arm, side: "left" | "right", far?: "nose" | "swing") => KerbLine, isKerbed: (road: Arm["line"]) => boolean, at: W): Generator<Corner> {
  // One line's own bend is mitred as it's drawn.
  if (arms.length < 2 || (arms.length === 2 && (arms[0].line === arms[1].line || goesOn.size))) return;
  for (const [i, from] of arms.entries()) {
    const to = arms[(i + 1) % arms.length];
    if (goesOn.get(from) === to || halves.get(from)?.whole === to || halves.get(to)?.whole === from) continue;
    const turn = (to.angle - from.angle + 4 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
    const scale = from.line.perMetre;
    // Where a fast road parts, its nose may lie several ways out.
    const parting = Boolean(fan?.parts.includes(from) && fan.parts.includes(to)) && turn < 90 * radians;
    const [a, b] = [kerbOf(from, "right", parting ? "nose" : undefined), kerbOf(to, "left", parting ? "nose" : undefined)];
    if (a.length < 2 || b.length < 2) continue;
    const kerbed = isKerbed(from.line) || isKerbed(to.line);
    const corner = (asphalt: W[], kerb?: W[]): Corner => ({
      layer: Math.min(from.line.layer, to.line.layer),
      asphalt,
      kerb: kerbed ? kerb : undefined,
      perMetre: scale,
      minor: (from.line.minor || to.line.minor) && !from.line.layer && !to.line.layer,
    });
    const reach = (kerb: KerbLine) => Math.hypot(kerb[0][0] - at[0], kerb[0][1] - at[1]);

    // Between a street's two ways the ground comes to a tip, where its island ends, not to a corner.
    const ways = halves.has(from) && halves.get(from)!.whole === halves.get(to)?.whole && turn < 100 * radians;
    if (turn <= 20 * radians || parting || ways) {
      const made = noseOf(a, b, scale, parting ? noseWidth : broad);
      if (made) yield corner(made.asphalt, made.kerb);
      if (made || !ways) continue;
    }
    // At a tunnel's mouth there's nothing past the two but its wall.
    if (fan && !fan.whole) continue;
    // A corner, rounded as far as there's one between their kerbs.
    const broadest = cornerRadius(from, to);
    const radius = Math.min(broadest, (broadest > 6 ? 20 : 10) * Math.tan(turn / 2));
    // Where the two stop short of each other, each cut off at the point, as they'd meet were they to go on.
    const round = turn < 160 * radians ? (rounded(a, b, radius, scale) ?? (turn < squarish * radians ? rounded(further(a, scale), further(b, scale), radius, scale) : undefined)) : undefined;
    // The one's corner out past the other's kerb: that one's swung in to it.
    const [over, overTo] = turn > 80 * radians && turn < 205 * radians ? [past(b, a[0], 1, scale), past(a, b[0], -1, scale)] : [0, 0];
    if (round && !facing(round.kerb[4], at, from.angle, turn)) continue;
    if (round && (turn < squarish * radians || Math.max(over, overTo) <= slight)) yield corner(round.asphalt, round.kerb);
    else if (Math.max(over, overTo) > slight) {
      const fast = from.line.fast && to.line.fast;
      const made = over > overTo ? swungIn(a, kerbOf(to, "left", "swing"), over, at, scale, 1, fast) : swungIn(b, kerbOf(from, "right", "swing"), overTo, at, scale, -1, fast);
      if (made) yield corner(made.asphalt, made.kerb);
    } else if (turn < 50 * radians) {
      const made = noseOf(a, b, scale);
      if (made) yield corner(made.asphalt, made.kerb);
    } else if (turn > 200 * radians) {
      // The outside of a bend, round from one kerb to the other.
      const first = from.angle + Math.PI / 2;
      const arc = arcOf(at, first, first + turn - Math.PI, reach(a), reach(b));
      yield corner([at, ...arc], arc);
    }
  }
}
