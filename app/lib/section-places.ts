/**
 * Where a street's sections are put along its line in the editor: a new one
 * where the street has none, and where one takes over from the one before
 * at a street corner, rather than anywhere between. In metres along the
 * line. Pure.
 */
import type { Point } from "./data";
import type { CrossSection } from "./street";
import { type GroundLine, lengthOf, nearest, placeAt, pointOf, sectionStretches, worldOf } from "./street-line";

/** As many as the server takes (community-rules.ts). */
export const mostSections = 12;

/** As near a corner as a place is drawn to it, and as far from one as a street is cut. */
const reach = 12;
const clear = 15;

const alongOf = (line: GroundLine, places: readonly Point[]) => places.map((at) => nearest(line, worldOf(at)).along);

/** How far along a new section is cut: the middle of the longest part without one, clear of the corners there. */
export function placeForNew(line: GroundLine, sections: readonly CrossSection[], corners: readonly Point[]) {
  const length = lengthOf(line);
  const cuts = alongOf(line, sections.flatMap(({ at }) => (at ? [at] : []))).sort((a, b) => a - b);
  const ends = [0, ...cuts, length];
  const [from, to] = ends.slice(1).map((end, i) => [ends[i], end]).reduce((best, part) => (part[1] - part[0] >= best[1] - best[0] ? part : best));
  const middle = (from + to) / 2;
  const near = alongOf(line, corners);
  const free = (at: number) => at >= from && at <= to && near.every((one) => Math.abs(one - at) >= clear - 0.01);
  if (free(middle)) return middle;
  return near.flatMap((one) => [one - clear, one + clear]).filter(free).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0] ?? middle;
}

/** A place along the line, or the street corner it's near. */
export function toCorner(line: GroundLine, corners: readonly Point[], along: number) {
  const [corner] = alongOf(line, corners).sort((a, b) => Math.abs(a - along) - Math.abs(b - along));
  return corner !== undefined && Math.abs(corner - along) <= reach ? corner : along;
}

/** Those sections given that take over nowhere said, each from the corner nearest half way from the one before, where there's one between them. */
export function withTakeovers<S extends CrossSection>(line: GroundLine, sections: readonly S[], corners: readonly Point[], ids: ReadonlySet<string>): S[] {
  const places = alongOf(line, corners);
  const stretches = sectionStretches(line, sections);
  return sections.map((section) => {
    const i = stretches.findIndex((one) => one.section === section);
    if (i < 1 || section.from || !ids.has(section.id)) return section;
    const [before, own] = [stretches[i - 1], stretches[i]];
    const half = (before.along + own.along) / 2;
    const corner = places.filter((at) => at > before.along + 1 && at < own.along - 1).sort((a, b) => Math.abs(a - half) - Math.abs(b - half))[0];
    if (corner === undefined) return section;
    const [lat, lng] = pointOf(placeAt(line, corner).at);
    return { ...section, from: [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6] };
  });
}
/** The section given and the one after it along the line: whose beginnings one put there moves. */
export function neighboursOf(line: GroundLine, sections: readonly CrossSection[], id: string) {
  const ids = sectionStretches(line, sections).map(({ section }) => section.id);
  const at = ids.indexOf(id);
  return new Set(at < 0 ? [] : ids.slice(at, at + 2));
}
