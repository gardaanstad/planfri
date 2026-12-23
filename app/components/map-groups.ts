/**
 * Projects too close to tell apart on the map, grouped: a count in a ring,
 * or a place's name, as the map writes it, with its count in a ring beside it. Pure: in world pixels at
 * zoom 0, distances at zoom z scaled by 2^z.
 */
import { mapGroupKind, mapGroups, placeCenter } from "../lib/places";
import { type Status, statuses } from "../lib/data";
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

const add = (a: XY, b: XY): XY => [a[0] + b[0], a[1] + b[1]];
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
  const all = [...drawn];
  const eligible = (entry: Drawn, level: number) => {
    // The open project stands on its own; a hovered one lights up its
    // group instead.
    if (apart(entry)) return false;
    // An alignment long enough on screen shows as itself.
    const { box, kind } = entry;
    return !(
      kind === "line" &&
      box &&
      level >= entry.dotZoom &&
      Math.hypot(box[2] - box[0], box[3] - box[1]) * 2 ** level > clusterLineExtent
    );
  };

  /** The smallest place in both chains, if any. */
  const common = (a: string[], b: string[]) => a.find((place) => b.includes(place));
  /** A place's chain from the place up, as a member's chain has it. */
  const chainFrom = (place: string, members: Iterable<Drawn>) => {
    for (const entry of members) {
      const chain = chainOf(entry);
      const at = chain.indexOf(place);
      if (at >= 0) return chain.slice(at);
    }
    return [place];
  };

  // Groups are built zoom step by zoom step from the first grouped level
  // down, each level merging the groups of the one above. Zooming out only
  // merges groups and zooming in only splits them, and a group sits at the
  // mean of its members, so the same group is always in the same place.
  const byDistance = (taken: ReadonlySet<Drawn>) => {
    const levels: number[] = [];
    for (let level = clusterZoom - step; level > zoom; level -= step) levels.push(level);
    levels.push(zoom);
    type Node = { members: Drawn[]; at: XY };
    let nodes: Node[] = [];
    const placed = new Set<Drawn>();
    for (const level of levels) {
      for (const entry of all)
        if (!taken.has(entry) && !placed.has(entry) && eligible(entry, level)) {
          placed.add(entry);
          nodes.push({ members: [entry], at: entry.anchor });
        }
      const radius = clusterRadius / 2 ** level;
      const used = new Set<Node>();
      const merged: Node[] = [];
      for (const seed of nodes) {
        if (used.has(seed)) continue;
        const near = nodes.filter((node) => !used.has(node) && distance(node.at, seed.at) <= radius);
        for (const node of near) used.add(node);
        const members = near.flatMap((node) => node.members);
        const sum = members.reduce<XY>((total, entry) => add(total, entry.anchor), [0, 0]);
        merged.push({ members, at: [sum[0] / members.length, sum[1] / members.length] });
      }
      nodes = merged;
    }
    return nodes.filter((node) => node.members.length > 1);
  };

  type Pill = {
    place: string;
    chain: string[];
    members: Set<Drawn>;
    at: XY;
    /** The cities it was built from, and where: their labels may go. */
    seeds: { city: string; at: XY }[];
  };
  const live = all.filter((entry) => eligible(entry, zoom));
  const byCity = new Map<string, Drawn[]>();
  for (const entry of live) {
    const city = chainOf(entry)[0];
    if (!city || mapGroupKind(city) !== "city") continue;
    byCity.set(city, [...(byCity.get(city) ?? []), entry]);
  }
  let pills: Pill[] = [];
  for (const [city, members] of byCity) {
    const center = placeCenter(city);
    if (!center) continue;
    const at = worldOf(center);
    if (keepClear && boxContains(keepClear, at)) continue;
    pills.push({ place: city, chain: chainFrom(city, members), members: new Set(members), at, seeds: [{ city, at }] });
  }
  const overlaps = (a: Pill, b: Pill, scale: number) => {
    const dx = (a.at[0] - b.at[0]) * scale;
    const dy = (a.at[1] - b.at[1]) * scale;
    // As wide as with a two-digit count, whatever they hold.
    return (
      Math.abs(dx) < (pillWidth(a.place, 10) + pillWidth(b.place, 10)) / 2 + 6 &&
      Math.abs(dy) < pillHeight + 6
    );
  };
  /** Pills merged into the place, holding every project in it. */
  const mergeInto = (place: string, merged: Pill[]): Pill => {
    const weight = (pill: Pill) => Math.max(1, pill.members.size);
    const total = merged.reduce((sum, pill) => sum + weight(pill), 0);
    const sum = merged.reduce<XY>(
      (at, pill) => add(at, [pill.at[0] * weight(pill), pill.at[1] * weight(pill)]),
      [0, 0],
    );
    const members = new Set(merged.flatMap((pill) => [...pill.members]));
    for (const entry of live) if (chainOf(entry).includes(place)) members.add(entry);
    return {
      place,
      chain: chainFrom(place, members),
      members,
      at: [sum[0] / total, sum[1] / total],
      seeds: merged.flatMap((pill) => pill.seeds),
    };
  };
  for (let level = clusterZoom - step; level >= zoom - 1e-9; level -= step) {
    const scale = 2 ** level;
    for (let merging = true; merging; ) {
      merging = false;
      pills.sort((a, b) => b.members.size - a.members.size || a.place.localeCompare(b.place));
      search: for (const a of pills)
        for (const b of pills) {
          if (a === b || !overlaps(a, b, scale)) continue;
          const place = common(a.chain, b.chain);
          // A whole part of the country only once most of it is in view.
          if (!place || (mapGroupKind(place) === "part" && level > partZoom)) continue;
          const inside = pills.filter((pill) => pill.chain.includes(place));
          const merged = mergeInto(place, inside);
          pills = [...pills.filter((pill) => !inside.includes(pill)), merged];
          merging = true;
          break search;
        }
    }
  }
  const scale = 2 ** zoom;
  const under = (pill: Pill, at: XY, size: number) => {
    const dx = (at[0] - pill.at[0]) * scale;
    const dy = (at[1] - pill.at[1]) * scale;
    return (
      Math.abs(dx) < pillWidth(pill.place, pill.members.size) / 2 + size / 2 + 4 &&
      Math.abs(dy) < pillHeight / 2 + size / 2 + 4
    );
  };
  // The rest group by distance; a group or dot under a pill joins it.
  let rest: { members: Drawn[]; at: XY }[] = [];
  for (let round = 0; round < 4; round++) {
    const taken = new Set(pills.flatMap((pill) => [...pill.members]));
    rest = byDistance(taken);
    const grouped = new Set(rest.flatMap((group) => group.members));
    const loose = live
      .filter((entry) => !taken.has(entry) && !grouped.has(entry) && zoom < entry.dotZoom)
      // A dot and its halo.
      .map((entry) => ({ members: [entry], at: entry.anchor, size: 6 * 2 + 4 }));
    const candidates = [...rest.map((group) => ({ ...group, size: circleSize(group.members.length) })), ...loose];
    let changed = false;
    for (const group of candidates) {
      const pill = pills.find((pill) => under(pill, group.at, group.size));
      if (!pill) continue;
      // Only what's in its place: a pill is renamed by meeting pills
      // alone, level by level, never by what lies under it at one zoom.
      if (!group.members.every((entry) => chainOf(entry).includes(pill.place))) continue;
      for (const entry of group.members) pill.members.add(entry);
      changed = true;
      break;
    }
    if (!changed) break;
  }
  // Pills that would still meet, with no place in common short of a part
  // of the country, stand apart: the smaller steps up or down, clear of
  // the larger, as labels do.
  const shown = new Map<Pill, XY>();
  const box = (pill: Pill, at: XY) => ({
    at: [at[0] * scale, at[1] * scale] as XY,
    half: pillWidth(pill.place, pill.members.size) / 2,
  });
  for (const pill of [...pills].sort((a, b) => b.members.size - a.members.size)) {
    let at = pill.at;
    for (const [other, there] of shown) {
      const a = box(pill, at);
      const b = box(other, there);
      const dx = a.at[0] - b.at[0];
      const dy = a.at[1] - b.at[1];
      if (Math.abs(dx) >= a.half + b.half + 4 || Math.abs(dy) >= pillHeight + 4) continue;
      const down = dy > 0 || (dy === 0 && pill.place > other.place) ? 1 : -1;
      at = [at[0], (b.at[1] + down * (pillHeight + 4)) / scale];
    }
    shown.set(pill, at);
  }
  // Groups the pills don't hold stand clear of them too.
  const restShown = rest.map((group) => {
    const size = circleSize(group.members.length);
    // Where it stands, or else the nearest spot beside a pill that's
    // clear of them all.
    const from: XY = [group.at[0] * scale, group.at[1] * scale];
    const clear = (p: XY) =>
      [...shown].every(([other, there]) => {
        const b = box(other, there);
        return (
          Math.abs(p[0] - b.at[0]) >= size / 2 + b.half + 4 ||
          Math.abs(p[1] - b.at[1]) >= size / 2 + pillHeight / 2 + 4
        );
      });
    let at = group.at;
    if (!clear(from)) {
      const spots = [...shown].flatMap(([other, there]): XY[] => {
        const b = box(other, there);
        const dx = size / 2 + b.half + 5;
        const dy = size / 2 + pillHeight / 2 + 5;
        return [
          [from[0], b.at[1] - dy],
          [from[0], b.at[1] + dy],
          [b.at[0] - dx, from[1]],
          [b.at[0] + dx, from[1]],
        ];
      });
      const best = spots.filter(clear).sort((a, b) => distance(a, from) - distance(b, from))[0];
      if (best) at = [best[0] / scale, best[1] / scale];
    }
    return { ...group, at };
  });
  // A project alone is no group: it shows as its dot, and the city's
  // name as the base map's label beside it.
  const groups: Group[] = [
    ...pills
      .filter((pill) => pill.members.size > 1)
      .map((pill) => ({
        members: [...pill.members],
        at: shown.get(pill) ?? pill.at,
        city: pill.place,
        // The labels of the cities under it go; others it holds stay.
        hides: pill.seeds
          .filter(({ at }) => {
            const dx = (at[0] - pill.at[0]) * scale;
            const dy = (at[1] - pill.at[1]) * scale;
            return Math.abs(dx) < pillWidth(pill.place, pill.members.size) / 2 + 24 && Math.abs(dy) < 28;
          })
          .map(({ city }) => city),
      })),
    ...restShown,
  ];
  // The open project's shape stays clear: a group that would sit on it
  // shows its projects one by one instead.
  return groups.filter(({ at, city }) => city || !keepClear || !boxContains(keepClear, at));
}
