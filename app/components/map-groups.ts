/**
 * Projects too close to tell apart on the map, grouped by the town, the
 * county or the part of the country they're in: its name, as the map writes
 * it, and their count. Pure: in world pixels at zoom 0, distances at zoom z
 * scaled by 2^z.
 */
import { byPlaceName, mapGroupKind, mapGroups, placeCenter } from "../lib/places";
import { reachOf } from "../lib/data";
import type { Drawn } from "./map-projects";
import { type Box, boxContains, worldOf, type XY } from "./map-view";

// At or below this zoom, groups may merge into a whole part of the country.
const partZoom = 6.5;
/** Below this zoom nearby projects group together. */
export const clusterZoom = 11;
// Alignments only group once they're this short on screen, where the map doesn't draw them however short.
const clusterLineExtent = 64;

/** About as wide as a place's label is drawn: its name, and its count. */
const pillWidth = (place: string, count: number) => 14 + place.length * 7.6 + String(count).length * 7.4;
/** A pill's height. */
export const pillHeight = 32;

/** A place's group: its projects, where its name stands, and the names on the base map it stands for. */
export type Group = { members: Drawn[]; at: XY; city: string; hides: string[] };

export type Grouping = {
  /** What can be grouped, in the order the projects come in. */
  drawn: Iterable<Drawn>;
  /** The open project, and those drawn open with it, stand on their own. */
  apart: (drawn: Drawn) => boolean;
  /** The zoom steps groups are built on. */
  step: number;
  /** The open project's extent, padded: groups keep clear of it. */
  keepClear: Box | null;
};

/**
 * The groups each project can join, smallest first (see mapGroups): kept
 * while the project is drawn as it is, as the map groups again at each
 * zoom step.
 */
const chains = new WeakMap<Drawn, string[]>();
function chainOf(entry: Drawn) {
  let chain = chains.get(entry);
  if (!chain) chains.set(entry, (chain = mapGroups(entry.project.center)));
  return chain;
}
/** Whether a project groups at a zoom: an alignment long enough on screen shows as itself. One that does goes on to farther out. */
const groupsBy = (entry: Drawn, zoom: number) => entry.kind !== "line" || reachOf(entry.project) * 2 ** zoom <= clusterLineExtent || entry.isDotAt(zoom);

/**
 * Groups at a zoom, on the zoom steps. Each city's projects gather at its
 * centre, in a pill carrying its name. Where pills would meet, they merge
 * into the smallest place holding both (an area, a county, a part of the
 * country), named for it and holding every project in it. The merging is
 * built level by level from the first grouped zoom down, so zooming out
 * only merges pills and zooming in only splits them. The others are dots of
 * their own; one that would lie under a pill joins it if in its place.
 */
export function groupsAt(zoom: number, { drawn, apart, step, keepClear }: Grouping): Group[] {
  if (zoom >= clusterZoom) return [];
  // The open project stands on its own; a hovered one lights up its group
  // instead.
  const live: Drawn[] = [];
  for (const entry of drawn) if (groupsBy(entry, zoom) && !apart(entry)) live.push(entry);

  /** Those in each place, and those of them whose smallest it is: Oslo is an area too, Bærum's among others. */
  const inPlace = new Map<string, Drawn[]>();
  const nearest = new Map<string, Drawn[]>();
  const put = (into: Map<string, Drawn[]>, place: string, entry: Drawn) => {
    const there = into.get(place);
    if (there) there.push(entry);
    else into.set(place, [entry]);
  };
  for (const entry of live) {
    const chain = chainOf(entry);
    if (chain.length) put(nearest, chain[0], entry);
    for (const place of chain) put(inPlace, place, entry);
  }

  type Pill = {
    place: string;
    /** The places it can grow into, from its own up. */
    chain: string[];
    members: Drawn[];
    at: XY;
    /** Half as wide as with a two-digit count, whatever it holds. */
    half: number;
    /** The cities it was built from, and where: their labels may go. */
    seeds: { city: string; at: XY }[];
  };
  const pillOf = (place: string, members: Drawn[], at: XY, seeds: Pill["seeds"]): Pill => {
    const chain = chainOf(members[0]);
    return { place, chain: chain.slice(chain.indexOf(place)), members, at, half: pillWidth(place, 10) / 2, seeds };
  };
  let pills: Pill[] = [];
  for (const [city, members] of nearest) {
    const center = mapGroupKind(city) === "city" ? placeCenter(city) : undefined;
    if (!center) continue;
    const at = worldOf(center);
    if (keepClear && boxContains(keepClear, at)) continue;
    pills.push(pillOf(city, members, at, [{ city, at }]));
  }
  /** Pills merged into a place, holding every project in it. */
  const merge = (place: string, merged: Pill[]) => {
    let x = 0;
    let y = 0;
    let total = 0;
    for (const { at, members } of merged) {
      x += at[0] * members.length;
      y += at[1] * members.length;
      total += members.length;
    }
    return pillOf(place, [...inPlace.get(place)!], [x / total, y / total], merged.flatMap((pill) => pill.seeds));
  };
  /** Two pills that meet at a level, and the smallest place in both's reach they merge into. */
  const meeting = (level: number) => {
    const scale = 2 ** level;
    for (let i = 0; i < pills.length; i++)
      for (let j = i + 1; j < pills.length; j++) {
        const a = pills[i];
        const b = pills[j];
        if (Math.abs(a.at[0] - b.at[0]) * scale >= a.half + b.half + 6 || Math.abs(a.at[1] - b.at[1]) * scale >= pillHeight + 6) continue;
        const place = a.chain.find((place) => b.chain.includes(place));
        // A whole part of the country only once most of it is in view.
        if (place && (level <= partZoom || mapGroupKind(place) !== "part")) return place;
      }
  };
  for (let level = clusterZoom - step; level >= zoom - 1e-9; level -= step)
    for (;;) {
      pills.sort((a, b) => b.members.length - a.members.length || byPlaceName(a.place, b.place));
      const place = meeting(level);
      if (!place) break;
      const inside = pills.filter((pill) => pill.chain.includes(place));
      pills = [...pills.filter((pill) => !inside.includes(pill)), merge(place, inside)];
    }
  const scale = 2 ** zoom;
  const under = (pill: Pill, at: XY, size: number) => {
    const dx = (at[0] - pill.at[0]) * scale;
    const dy = (at[1] - pill.at[1]) * scale;
    return (
      Math.abs(dx) < pillWidth(pill.place, pill.members.length) / 2 + size / 2 + 4 &&
      Math.abs(dy) < pillHeight / 2 + size / 2 + 4
    );
  };
  // A dot under a pill joins it, if it's in its place: a pill is renamed by
  // meeting pills alone, level by level, never by what lies under it at one
  // zoom. One that joins widens the pill, so they're looked through again.
  const taken = new Set(pills.flatMap((pill) => pill.members));
  let loose = live.filter((entry) => !taken.has(entry) && entry.isDotAt(zoom));
  for (let before = Infinity; loose.length < before; ) {
    before = loose.length;
    loose = loose.filter((entry) => {
      // With its rim.
      const pill = pills.find((pill) => under(pill, entry.anchor, 10) && chainOf(entry).includes(pill.place));
      pill?.members.push(entry);
      return !pill;
    });
  }
  // Pills that would still meet, with no place in common short of a part
  // of the country, stand apart: the smaller steps up or down, clear of
  // the larger, as labels do. In pixels at this zoom.
  type Shown = { pill: Pill; x: number; y: number; half: number };
  const shown: Shown[] = [];
  for (const pill of [...pills].sort((a, b) => b.members.length - a.members.length)) {
    const own: Shown = { pill, x: pill.at[0] * scale, y: pill.at[1] * scale, half: pillWidth(pill.place, pill.members.length) / 2 };
    for (const other of shown) {
      const dy = own.y - other.y;
      if (Math.abs(own.x - other.x) >= own.half + other.half + 4 || Math.abs(dy) >= pillHeight + 4) continue;
      const down = dy > 0 || (dy === 0 && pill.place > other.pill.place) ? 1 : -1;
      own.y = other.y + down * (pillHeight + 4);
    }
    shown.push(own);
  }
  const shownAt = new Map(shown.map(({ pill, y }): [Pill, XY] => [pill, [pill.at[0], y / scale]]));
  // A project alone is no group: it shows as its dot, and the city's
  // name as the base map's label beside it.
  return pills
    .filter((pill) => pill.members.length > 1)
    .map((pill) => ({
      members: pill.members,
      at: shownAt.get(pill)!,
      city: pill.place,
      // The labels of the cities under it go; others it holds stay.
      hides: pill.seeds
        .filter(({ at }) => {
          const dx = (at[0] - pill.at[0]) * scale;
          const dy = (at[1] - pill.at[1]) * scale;
          return Math.abs(dx) < pillWidth(pill.place, pill.members.length) / 2 + 24 && Math.abs(dy) < 28;
        })
        .map(({ city }) => city),
    }));
}
