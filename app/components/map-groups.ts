/**
 * Projects too close to tell apart on the map, grouped: a count in a ring,
 * or a place's name, as the map writes it, with its count in a ring beside it. Pure: in world pixels at
 * zoom 0, distances at zoom z scaled by 2^z.
 */
import { byPlaceName, mapGroupKind, mapGroups, placeCenter } from "../lib/places";
import { reachOf, type Status, statuses } from "../lib/data";
import type { Drawn } from "./map-projects";
import { type Box, boxContains, worldOf, type XY } from "./map-view";

// At or below this zoom, groups may merge into a whole part of the country.
const partZoom = 6.5;
/** Below this zoom nearby projects group together. */
export const clusterZoom = 11;
// Screen distance within which projects join a group.
const clusterRadius = 44;
// Alignments only group once they're this short on screen.
const clusterLineExtent = 64;

/** A circle's width, by how many it holds. */
export const circleSize = (count: number) => (count < 10 ? 26 : count < 50 ? 30 : 34);
/** About as wide as a place's label is drawn: name, gap and count in its ring. */
const pillWidth = (place: string, count: number) => 26 + place.length * 8.2 + String(count).length * 7;
/** A pill's height. */
export const pillHeight = 32;

/** The statuses round a group's ring, clockwise from the top: what's being built leads. */
const roundRing: Status[] = ["construction", "planned", "completed", "proposed"];
/** A group's ring as a CSS image: an outline as its projects' are, each status's share of them its own arc. */
export function ringOf(statusesIn: Iterable<Status>) {
  const counts = new Map<Status, number>();
  let all = 0;
  for (const status of statusesIn) {
    counts.set(status, (counts.get(status) ?? 0) + 1);
    all++;
  }
  let from = 0;
  const arcs = roundRing.flatMap((status) => {
    const count = counts.get(status);
    if (!count) return [];
    const to = from + (count / all) * 100;
    const arc = `${statuses[status].color} ${from.toFixed(1)}% ${to.toFixed(1)}%`;
    from = to;
    return [arc];
  });
  return `conic-gradient(${arcs.join(",")})`;
}

/** A group; one named for a place (`city`) is drawn as a pill. */
export type Group = { members: Drawn[]; at: XY; city?: string; hides?: string[] };

const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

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

/** Projects grouped by distance; `order`: which came first. */
type Near = { members: Drawn[]; at: XY; order: number };
const byOrder = (a: Near, b: Near) => a.order - b.order;
const byX = (a: Near, b: Near) => a.at[0] - b.at[0];

/**
 * Projects grouped by how near they are, zoom step by zoom step from the
 * first grouped one down to `zoom`, each merging the groups of the one
 * above. Zooming out only merges groups and zooming in only splits them,
 * and a group sits at the mean of its members, so the same group is always
 * in the same place.
 */
function byDistance(entries: readonly Drawn[], zoom: number, step: number): Near[] {
  // West to east, so each need only be held against the next few.
  const nodes: Near[] = [];
  let waiting = entries;
  let count = 0;
  const stepTo = (level: number) => {
    waiting = waiting.filter((entry) => {
      if (!groupsBy(entry, level)) return true;
      nodes.push({ members: [entry], at: entry.anchor, order: count++ });
      return false;
    });
    nodes.sort(byX);
    const radius = clusterRadius / 2 ** level;
    const near = new Map<Near, Near[]>();
    const meet = (a: Near, b: Near) => {
      const others = near.get(a);
      if (others) others.push(b);
      else near.set(a, [b]);
    };
    for (let i = 0; i < nodes.length; i++)
      for (let j = i + 1; j < nodes.length && nodes[j].at[0] - nodes[i].at[0] <= radius; j++)
        if (distance(nodes[i].at, nodes[j].at) <= radius) {
          meet(nodes[i], nodes[j]);
          meet(nodes[j], nodes[i]);
        }
    if (!near.size) return;
    // The first takes those near it, then the next of those left.
    const taken = new Set<Near>();
    const gone = new Set<Near>();
    for (const seed of [...near.keys()].sort(byOrder)) {
      if (taken.has(seed)) continue;
      taken.add(seed);
      const others = near.get(seed)!.filter((node) => !taken.has(node)).sort(byOrder);
      if (!others.length) continue;
      for (const node of others) {
        taken.add(node);
        gone.add(node);
      }
      seed.members = [seed, ...others].flatMap((node) => node.members);
      let x = 0;
      let y = 0;
      for (const { anchor } of seed.members) {
        x += anchor[0];
        y += anchor[1];
      }
      seed.at = [x / seed.members.length, y / seed.members.length];
    }
    let kept = 0;
    for (const node of nodes) if (!gone.has(node)) nodes[kept++] = node;
    nodes.length = kept;
  };
  for (let level = clusterZoom - step; level > zoom; level -= step) stepTo(level);
  stepTo(zoom);
  return nodes.filter((node) => node.members.length > 1).sort(byOrder);
}

/**
 * Groups at a zoom, on the zoom steps. Each city's projects gather at its
 * centre, in a pill carrying its name. Where pills would meet, they merge
 * into the smallest place holding both (an area, a county, a part of the
 * country), named for it and holding every project in it. The merging is
 * built level by level from the first grouped zoom down, so zooming out
 * only merges pills and zooming in only splits them. The other projects
 * group by distance, the same way; a group or dot that would lie under a
 * pill joins it if in its place, and otherwise stands clear.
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
  // The rest group by distance; a group or dot under a pill joins it.
  const taken = new Set(pills.flatMap((pill) => pill.members));
  let rest = byDistance(live.filter((entry) => !taken.has(entry)), zoom, step).map((group) => ({ ...group, size: circleSize(group.members.length) }));
  const grouped = new Set(rest.flatMap((group) => group.members));
  let loose = live
    .filter((entry) => !taken.has(entry) && !grouped.has(entry) && entry.isDotAt(zoom))
    // A dot and its halo.
    .map((entry) => ({ members: [entry], at: entry.anchor, size: 6 * 2 + 4 }));
  // One that joins widens the pill, so they're looked through again; those
  // left group as they did with it there.
  for (let round = 0; round < 4; round++) {
    let pill: Pill | undefined;
    const joins = [...rest, ...loose].find((group) => {
      pill = pills.find((pill) => under(pill, group.at, group.size));
      // Only what's in its place: a pill is renamed by meeting pills
      // alone, level by level, never by what lies under it at one zoom.
      return pill && group.members.every((entry) => chainOf(entry).includes(pill!.place));
    });
    if (!joins) break;
    pill!.members.push(...joins.members);
    rest = rest.filter((group) => group !== joins);
    loose = loose.filter((group) => group !== joins);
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
  // Groups the pills don't hold stand clear of them too.
  const restShown = rest.map(({ members, at: middle, size }) => {
    const clear = (x: number, y: number) => {
      for (const other of shown)
        if (Math.abs(x - other.x) < size / 2 + other.half + 4 && Math.abs(y - other.y) < size / 2 + pillHeight / 2 + 4) return false;
      return true;
    };
    // Where it stands, or else the nearest spot beside a pill that's
    // clear of them all.
    const x = middle[0] * scale;
    const y = middle[1] * scale;
    if (clear(x, y)) return { members, at: middle };
    let best: XY | null = null;
    let nearest = Infinity;
    for (const other of shown) {
      const dx = size / 2 + other.half + 5;
      const dy = size / 2 + pillHeight / 2 + 5;
      for (const spot of [[x, other.y - dy], [x, other.y + dy], [other.x - dx, y], [other.x + dx, y]] as XY[]) {
        const away = distance(spot, [x, y]);
        if (away >= nearest || !clear(...spot)) continue;
        nearest = away;
        best = spot;
      }
    }
    return { members, at: best ? ([best[0] / scale, best[1] / scale] as XY) : middle };
  });
  // A project alone is no group: it shows as its dot, and the city's
  // name as the base map's label beside it.
  const groups: Group[] = [
    ...pills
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
      })),
    ...restShown,
  ];
  // The open project's shape stays clear: a group that would sit on it
  // shows its projects one by one instead.
  return groups.filter(({ at, city }) => city || !keepClear || !boxContains(keepClear, at));
}
