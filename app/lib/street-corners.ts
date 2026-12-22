/**
 * What lies between two streets that leave a junction beside each other:
 * a corner rounded as its kerbs are, the nose between a road and a slip
 * road that parts from it, the outside of a bend, or a kerb that shifts.
 * Worked out on the kerbs as they're drawn (`KerbLine`), bends and swings
 * and all, so the corner lies flush with both. Used by street-net.ts. Pure.
 */
import type { Arm, Corner, Meeting } from "./street-net";
import { type W, heading, normals, rightOf } from "./street-line";

/** An arm's kerb on one side, outward from the junction, in world pixels. */
export type KerbLine = readonly W[];

const radians = Math.PI / 180;
/** The corner radius of a street's kerb, in metres; a driveway's is tighter. */
export const cornerRadius = (a: Arm, b: Arm) => (a.line.minor || b.line.minor ? 3 : 6);
/** How far a corner goes in under the streets it joins, in metres: no slit shows between. */
const under = 0.5;
/** How broad the nose between a road and one that parts from it is where the asphalt ends, in metres. */
const nose = 1;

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
  return line.map(([x, y], i) => [x + turns[i].n[0] * by * turns[i].scale, y + turns[i].n[1] * by * turns[i].scale]);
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
  let best = { at: line[0], after: 0, distance: Infinity };
  for (let i = 1; i < line.length; i++) {
    const [[ax, ay], [bx, by]] = [line[i - 1], line[i]];
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const at: W = [ax + dx * t, ay + dy * t];
    const distance = Math.hypot(x - at[0], y - at[1]);
    if (distance < best.distance) best = { at, after: i - 1, distance };
  }
  return best;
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

/** The asphalt between a road's kerb and that of one that parts from it aslant, as far as it takes them to come a nose's breadth apart. */
function noseOf(a: KerbLine, b: KerbLine, perMetre: number): { asphalt: W[]; kerb: W[] } | undefined {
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

/**
 * What's between each arm and the next one clockwise, whose left kerb meets
 * the first one's right. One street going on from way to way is drawn whole
 * as it is (`StreetNet.course`).
 */
export function* cornersOf({ arms, on: goesOn, halves }: Meeting, kerbOf: (arm: Arm, side: "left" | "right") => KerbLine, isKerbed: (road: Arm["line"]) => boolean, at: W): Generator<Corner> {
  // One line's own bend is mitred as it's drawn.
  if (arms.length < 2 || (arms.length === 2 && (arms[0].line === arms[1].line || goesOn.size))) return;
  for (const [i, from] of arms.entries()) {
    const to = arms[(i + 1) % arms.length];
    if (goesOn.get(from) === to || halves.get(from)?.whole === to || halves.get(to)?.whole === from) continue;
    const turn = (to.angle - from.angle + 4 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
    const scale = from.line.perMetre;
    const [a, b] = [kerbOf(from, "right"), kerbOf(to, "left")];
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

    if (turn <= 20 * radians) {
      const made = noseOf(a, b, scale);
      if (made) yield corner(made.asphalt, made.kerb);
    } else if (turn < 160 * radians) {
      const made = rounded(a, b, Math.min(cornerRadius(from, to), 10 * Math.tan(turn / 2)), scale);
      if (made) yield corner(made.asphalt, made.kerb);
    } else if (turn <= 200 * radians) {
      // The street going on: a kerb that shifts is drawn across to the next.
      const step = (reach(a) - reach(b)) / scale;
      if (Math.abs(step) < 0.25) continue;
      const [wide, edge, narrow, kerb] = step > 0 ? [a[0], b[0], to, b] : [b[0], a[0], from, a];
      const length = Math.min(narrow.straight, Math.max(2, Math.min(12, Math.abs(step) * 3))) * scale;
      const dir = heading(kerb[0], kerb[1]);
      const far: W = [edge[0] + dir[0] * length, edge[1] + dir[1] * length];
      yield corner([edge, wide, far], [wide, far]);
    } else {
      // The outside of a bend, round from one kerb to the other.
      const first = from.angle + Math.PI / 2;
      const arc = arcOf(at, first, first + turn - Math.PI, reach(a), reach(b));
      yield corner([at, ...arc], arc);
    }
  }
}
