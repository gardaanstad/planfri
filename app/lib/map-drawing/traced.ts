/**
 * The outline of a street a project's about, where no plan of it is told
 * (`tracing` in street-replaced.ts): one line to each side of it, past its
 * sidewalks and cycleways, however many ways OpenStreetMap has them in, open
 * where other streets come in; a tunnel's is in dashes, over all it runs under. Where the map has no street along the
 * project's line, it lies round the line itself. Pure.
 */
import type { Box, Ground } from "../street-draw";
import { clip, type StreetLine } from "../street-geometry";
import { type GroundLine, type Stretch, type W, lengthOf, normals, placeAt, smoothed } from "../street-line";
import { type StreetPaint, orderOf, outlineOver } from "../street-look";
import type { StreetNet } from "../street-net";

/** How far apart it's measured, and how far to each side of a place what's out of the ordinary there is evened out: a bus bay, a gap in a sidewalk. In metres. */
const [step, around] = [2, 24];
/** How far to each side of the project's line it lies where there's no street, how far past the street's edge, and how broad it is, in metres. */
const [alone, past, edged] = [4.5, 0.2, 0.4];
/** The shortest piece of it: less, between two streets that come in, is a stray stroke. In metres. */
const shortest = 7;
/** How far off the project's line anything of the street lies, in metres. */
const farthest = 34;

const middleOf = (all: number[]) => all.sort((a, b) => a - b)[all.length >> 1];

export function layTraced(mesh: Ground, box: Box, { line, traced, under, net, paint }: { line: GroundLine; /** It's about the tunnels there, not the streets over them. */ under: boolean; traced: ReadonlyMap<StreetLine, readonly Stretch[]>; net: StreetNet; paint: StreetPaint }) {
  const { perMetre } = line;
  const length = lengthOf(line);
  const axis = smoothed(line, 5, undefined, [], undefined, 24, 0.05);
  const all = [...traced].map(([street, along]) => ({ street, along, width: street.lanes.reduce((sum, { width }) => sum + width, 0) }));
  const [open, tunnelled] = [all.filter(({ street }) => !street.tunnel), all.filter(({ street }) => street.tunnel)];
  const by = farthest * perMetre;
  /** How far to each side the street reaches at a place. */
  const across = (strips: typeof all, at: number): [left: number, right: number] | undefined => {
    const { at: here, dir } = placeAt(axis, at);
    const right: W = [-dir[1], dir[0]];
    let found: [number, number] | undefined;
    for (const { street, along, width } of strips) {
      const { extent: [west, north, east, south], points } = street;
      if (here[0] < west - by || here[0] > east + by || here[1] < north - by || here[1] > south + by) continue;
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]];
        // Where it crosses the line square to the way there.
        const [before, after] = [(a[0] - here[0]) * dir[0] + (a[1] - here[1]) * dir[1], (b[0] - here[0]) * dir[0] + (b[1] - here[1]) * dir[1]];
        if (before > 0 === after > 0) continue;
        const share = before / (before - after);
        const offset = ((a[0] + (b[0] - a[0]) * share - here[0]) * right[0] + (a[1] + (b[1] - a[1]) * share - here[1]) * right[1]) / perMetre;
        const spot = street.at[i - 1] + (street.at[i] - street.at[i - 1]) * share;
        if (Math.abs(offset) > farthest || !along.some(([from, to]) => spot >= from - 1 && spot <= to + 1)) continue;
        // The same way as the line, or against it.
        const [from, to] = after > before ? [offset - street.centre, offset - street.centre + width] : [offset + street.centre - width, offset + street.centre];
        found = found ? [Math.min(found[0], from), Math.max(found[1], to)] : [from, to];
      }
    }
    return found;
  };

  const reach = 60 * perMetre;
  for (const piece of clip(axis, [box[0] - reach, box[1] - reach, box[2] + reach, box[3] + reach])) {
    // By the whole line's own metres, so that two tiles have it alike.
    const [first, last] = [Math.ceil(piece.at[0] / step), Math.floor(lengthOf(piece) / step)];
    const places = [...(piece.at[0] < 0.01 ? [0] : []), ...Array.from({ length: Math.max(0, last - first + 1) }, (_, k) => (first + k) * step).filter((at) => at > 0.5 && at < length - 0.5), ...(lengthOf(piece) > length - 0.01 ? [length] : [])];
    if (places.length < 2) continue;
    /** Whether a place is in a tunnel: all of one's that's about it, though the map may not have it while it's closed; else where there's one with no street of the project's over it. */
    const deep: boolean[] = [];
    const told = places.map((at, i) => {
      const [over, below] = [across(open, at), across(tunnelled, at)];
      deep[i] = under || Boolean(below && !over);
      return deep[i] ? below : over;
    });
    const window = around / step;
    const points = places.map((at) => placeAt(axis, at).at);
    const turns = normals(points);
    for (const side of [0, 1] as const) {
      const sign = side ? 1 : -1;
      const usual = told.map((_, i) => {
        const near = told.slice(Math.max(0, i - window), i + window + 1).flatMap((one, k) => (one && deep[Math.max(0, i - window) + k] === deep[i] ? [one[side]] : []));
        return near.length ? middleOf(near) : sign * alone;
      });
      const even = usual.map((_, i) => {
        const near = usual.slice(Math.max(0, i - 5), i + 6);
        return near.reduce((sum, one) => sum + one, 0) / near.length + sign * past;
      });
      const place = (i: number, out: number): W => [points[i][0] + turns[i].n[0] * (even[i] + sign * out) * perMetre, points[i][1] + turns[i].n[1] * (even[i] + sign * out) * perMetre];
      const met = points.map((_, i) => !deep[i] && net.inStreet(place(i, 0.4), traced));
      // What comes in is broader than two places: less is where a corner only just touches it.
      const clear = met.map((is, i) => !is || !((met[i - 1] && (met[i - 2] || met[i + 1])) || (met[i + 1] && met[i + 2])));
      for (let from = 0, to; from < points.length; from = to + 1) {
        for (to = from; clear[to]; to++);
        if ((to - 1 - from) * step < shortest) continue;
        for (let i = from + 1; i < to; i++) if (!deep[i] || Math.floor(places[i] / step) % 5 < 3) mesh.strip(deep[i] ? orderOf(0, "outline") : outlineOver, [place(i - 1, 0), place(i, 0)], [place(i - 1, edged), place(i, edged)], paint);
      }
    }
  }
}
