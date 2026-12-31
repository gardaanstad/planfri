/**
 * What looks wrong in a map drawing, for the agent who drew it to look at
 * again (`check` and `draw` in scripts/research.ts): advice, as the source may
 * well say so. In English, as the script speaks. Pure.
 */
import type { Point } from "../data";
import type { CrossSection } from "../street";
import type { StreetLine } from "../street-geometry";
import { type GroundLine, type Stretch, type W, lengthOf, nearest, placeAt } from "../street-line";
import { between, groundAt, runOf, segmentsMeet } from "./ground";
import { edgesOf } from "./lines";
import { type DrawnRoad, type MapDrawing, isRing, lineInfo, oneWayOf, placesIn, thingInfo } from "./model";
import { type Track, drawnTrack, edgeOf, lineTrack } from "./tracks";

const names = (all: readonly string[], most = 5) => all.slice(0, most).join(", ") + (all.length > most ? ` and ${all.length - most} more` : "");
const metres = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(1)} km` : value < 10 ? `${value.toFixed(1)} m` : `${Math.round(value)} m`);

/** The tightest each sort of road bends, its radius in metres (N100, and a little). */
const tightest = ({ kind, ramp }: Pick<DrawnRoad, "kind" | "ramp">) => (ramp ? (kind === "motorway" || kind === "main" ? 25 : 12) : kind === "motorway" ? 250 : kind === "main" ? 50 : kind === "street" ? 7 : 3);
/** The tightest a line bends over some metres rather than from one point to the next, and where. */
function bend(run: GroundLine, step: number): { radius: number; at: W } {
  let tight = { radius: Infinity, at: run.points[0] };
  for (let along = step; along < lengthOf(run) - step; along += 3) {
    const [a, b, c] = [along - step, along, along + step].map((at) => placeAt(run, at).at);
    const twice = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    const radius = twice < 1e-6 ? Infinity : (between(a, b) * between(b, c) * between(a, c)) / (2 * twice);
    if (radius < tight.radius) tight = { radius, at: b };
  }
  return tight;
}

export function adviceOn(drawing: MapDrawing, { line, sections = [], streets = [], replaced, made }: { line: readonly Point[]; sections?: readonly CrossSection[]; streets?: readonly StreetLine[]; /** The stretches of today's streets the drawing takes the place of, by way. */ replaced?: ReadonlyMap<number, readonly Stretch[]>; /** Those to look at; all of them where not said. */ made?: ReadonlySet<string> }): string[] {
  const out: string[] = [];
  const { roads, areas = [], lines = [], things = [] } = drawing;
  const ground = groundAt(line[0] ?? placesIn(drawing)[0] ?? [60, 10]);
  const mine = ({ id }: { id: string }) => !made || made.has(id);
  const drawn = roads.map((road) => ({ road, track: drawnTrack(ground, road.id, road), points: road.line.map(ground.to) }));
  const today = streets.filter((one) => one.road && !one.tunnel).map((street) => ({ street, run: runOf(street.latlng.map(ground.to)) }));
  /** Today's street isn't there any more at a distance along it. */
  const gone = (street: StreetLine, along: number) => Boolean(replaced?.get(street.id)?.some(([from, to]) => along > from - 1 && along < to + 1));
  const project = line.length > 1 ? lineTrack(ground, line, sections) : undefined;
  const said = (at: W) => ground.from(at).map((value) => value.toFixed(5)).join(", ");

  for (const { road, track, points } of drawn.filter(({ road }) => mine(road))) {
    // Ends that meet nothing though there's something to meet.
    if (!isRing(road)) {
      for (const [i, end] of [points[0], points[points.length - 1]].entries()) {
        const others = drawn.filter((other) => other.road !== road);
        if (others.some(({ points }) => points.some((at) => between(at, end) < 0.06))) continue;
        const way = placeAt(track.run, i ? lengthOf(track.run) : 0).dir;
        // On one of today's, or on in it: into its end, or along it.
        if (today.some(({ street, run }) => {
          const foot = nearest(run, end);
          return foot.distance < 0.4 || (foot.offset > street.kerbs[0] - 1 && foot.offset < street.kerbs[1] + 1 && foot.beyond < 6 && Math.abs(foot.dir[0] * way[0] + foot.dir[1] * way[1]) > 0.8);
        })) continue;
        // The project's own street, laid out from its sections, is led to what ends by it.
        const own = project && nearest(project.run, end);
        if (own && own.distance < 2.5 && !own.beyond && project.strips(own.along)) continue;
        const [near] = [
          ...others.map(({ road: other, track }) => ({ name: other.id, line: other.id, level: other.level, ...nearest(track.run, end) })),
          ...today.filter(({ street, run }) => !street.minor && !gone(street, nearest(run, end).along)).map(({ street, run }) => ({ name: `today's ${street.tags.name ?? `w${street.id}`}`, line: street.tags.name ?? `w${street.id}`, level: street.layer, ...nearest(run, end) })),
        ].filter(({ level }) => level === road.level).sort((a, b) => a.distance - b.distance);
        const reach = road.kind === "path" ? 4 : 12;
        // Not one side by side with it, as a motorway's two ways end.
        if (near && Math.abs(near.dir[0] * way[0] + near.dir[1] * way[1]) < 0.9 && near.distance < reach) out.push(`${road.id} ${i ? "ends" : "begins"} ${metres(near.distance)} from ${near.name} without meeting it: ${i ? "end" : "begin"} it there, { "on": "${near.line}", "along": … }, or leave it if it doesn't`);
      }
      const { radius, at } = bend(track.run, road.ramp || road.kind === "motorway" || road.kind === "main" ? 14 : 5);
      if (radius < tightest(road)) out.push(`${road.id} bends with a radius of ${metres(radius)} by ${said(at)}, tight for ${road.ramp ? "a ramp" : `a ${road.kind}`} (${tightest(road)} m): ${road.line.length < 6 ? `more places along it, and "curve": true` : "read its places again there, or fewer of them"}`);
    }
    // Strips the wrong way round.
    const cars = road.lanes.filter(({ kind, dir }) => (kind === "car" || kind === "bus") && (dir === "forward" || dir === "backward"));
    const [first, last] = [cars[0]?.dir, cars[cars.length - 1]?.dir];
    if (first === "forward" && last === "backward") out.push(`${road.id} is driven on the left: its strips run left to right looking along its path, "backward" on the left. Turn the strips round, or the path`);
    if (isRing(road)) {
      const area = points.reduce((sum, [x, y], i) => sum + x * points[(i + 1) % points.length][1] - points[(i + 1) % points.length][0] * y, 0);
      // Clockwise on the ground is above 0 with y down.
      if ((area > 0) === (oneWayOf(road.lanes) === "forward")) out.push(`${road.id} is driven clockwise: a roundabout goes against the clock`);
    }
    if (road.kind === "motorway" && cars.length > 1 && !oneWayOf(road.lanes)) out.push(`${road.id} is a motorway with both ways in one: draw each carriageway as a road of its own, for ramps to leave the right one`);
  }

  // Two on one plane, one over the other.
  for (const [i, a] of drawn.entries())
    for (const b of drawn.slice(i + 1)) {
      if ((a.road.kind === "path") !== (b.road.kind === "path")) continue;
      if ((!mine(a.road) && !mine(b.road)) || a.road.level !== b.road.level || a.road.tunnel !== b.road.tunnel || isRing(a.road) || isRing(b.road)) continue;
      const shared = a.points.filter((at) => b.points.some((other) => between(at, other) < 0.06));
      const [left, right] = edgesOf(b.road.lanes);
      const half = (edgesOf(a.road.lanes)[1] - edgesOf(a.road.lanes)[0]) / 2;
      let over = 0;
      let where: W | undefined;
      for (let along = 2; along < lengthOf(a.track.run); along += 4) {
        const { at, dir } = placeAt(a.track.run, along);
        const foot = nearest(b.track.run, at);
        const lap = Math.min(foot.offset + half, right) - Math.max(foot.offset - half, left);
        // Side by side in the mouth where they part, as they should.
        const parting = shared.some((one) => between(one, at) < (a.road.ramp || b.road.ramp ? 110 : 25));
        if (foot.beyond || parting || lap < 1.2 || Math.abs(foot.dir[0] * dir[0] + foot.dir[1] * dir[1]) < 0.9) continue;
        over += 4;
        where ??= at;
      }
      if (over >= 16) out.push(`${a.road.id} and ${b.road.id} lie over each other for ${metres(over)}, from ${said(where!)}: move one aside ("right"), give it another "level", or leave one out`);
    }

  // Over and under: room to climb, and a bridge long enough.
  for (const up of drawn)
    for (const down of drawn) {
      if (up.road.level <= down.road.level || (!mine(up.road) && !mine(down.road)) || up.road.tunnel) continue;
      const at = meeting(up.points, down.points);
      if (!at) continue;
      const along = nearest(up.track.run, at).along;
      const span = Math.min(along, lengthOf(up.track.run) - along);
      const half = Math.max(...edgesOf(down.road.lanes).map(Math.abs));
      if (up.road.level > 0 && span < half && !shared(up.points, down.points)) out.push(`${up.road.id} is a bridge over ${down.road.id} that ends ${metres(span)} from its middle, on its lanes: let it begin and end ${metres(half + 4)} from there or more`);
      // A road that goes on from the bridge and meets the one under it right after.
      for (const next of drawn) {
        if (next === up || next === down || next.road.level !== down.road.level || next.road.level === up.road.level) continue;
        const [from, meets] = [up.points.find((one) => next.points.some((other) => between(one, other) < 0.06)), down.points.find((one) => next.points.some((other) => between(one, other) < 0.06))];
        if (!from || !meets) continue;
        const climb = Math.abs(nearest(next.track.run, from).along - nearest(next.track.run, meets).along) + Math.abs(along - nearest(up.track.run, from).along);
        if (climb < 70) out.push(`${next.road.id} goes from ${down.road.id} up over it in ${metres(climb)}: a road needs some 80 m or more to climb the 6 m`);
      }
    }

  // What's painted across a road, where there's none, or along it.
  const tracks: Track[] = [...drawn.map(({ track }) => track), ...(project ? [project] : [])];
  const roadAt = (at: W, level = 0) => {
    const all = carried(at, level);
    // Where a road's drawn it's that that's there, not the street laid out or today's under it.
    const own = all.filter(({ track }) => track.road && roads.find(({ id }) => id === track.road)?.kind !== "path");
    return own.length ? own : all;
  };
  const carried = (at: W, level: number) =>
    [...tracks, ...today.filter(({ street }) => street.layer === 0).map(({ street, run }): Track => ({ name: street.tags.name ?? "", run, level: street.layer, street: [street], strips: () => street.lanes.map((lane, i, all) => ({ lane, from: all.slice(0, i).reduce((sum, one) => sum + one.width, -street.centre), to: all.slice(0, i + 1).reduce((sum, one) => sum + one.width, -street.centre) })) }))]
      .filter((track) => track.level === level)
      .flatMap((track) => {
        const foot = nearest(track.run, at);
        const way = track.street?.[0];
        const strips = foot.beyond > 1 || foot.distance > 40 || (way && gone(way, foot.along)) ? undefined : track.strips(foot.along);
        if (!strips?.length) return [];
        const [left, right] = edgeOf(strips, "kerb");
        return foot.offset > left - 1 && foot.offset < right + 1 ? [{ track, foot, left, right, strips }] : [];
      })
      .sort((a, b) => a.foot.distance - b.foot.distance);
  for (const one of lines.filter(mine)) {
    if (!["crossing", "cyclecrossing", "stop", "yield"].includes(one.kind)) continue;
    const run = runOf(one.line.map(ground.to));
    const { at, dir } = placeAt(run, lengthOf(run) / 2);
    const [on] = roadAt(at, one.level);
    if (!on) out.push(`${one.id} (${lineInfo[one.kind].name}) isn't over any carriageway: say it as "across": { "on": …, "along": … }`);
    else if (Math.abs(on.foot.dir[0] * dir[0] + on.foot.dir[1] * dir[1]) > 0.6) out.push(`${one.id} (${lineInfo[one.kind].name}) runs along ${on.track.name || "the street"}, not across it`);
    else if (one.kind === "crossing" && lengthOf(run) < (on.right - on.left) * 0.6 && !refuge(run, on.strips, on.track)) out.push(`${one.id} reaches ${metres(lengthOf(run))} of ${on.track.name || "the street"}'s ${metres(on.right - on.left)} from kerb to kerb`);
  }
  /** Whether each end of a crossing is by a kerb, an island or a median, or another crossing goes on there. */
  function refuge(run: GroundLine, strips: readonly { lane: { kind: string }; from: number; to: number }[], track: Track) {
    return [run.points[0], run.points[run.points.length - 1]].every((end) => {
      const { offset } = nearest(track.run, end);
      return (
        offset < strips[0].to + 1.5 ||
        offset > strips[strips.length - 1].from - 1.5 ||
        strips.some(({ lane, from, to }) => ["median", "buffer", "green", "walk", "edge"].includes(lane.kind) && offset > from - 1.5 && offset < to + 1.5) ||
        areas.some(({ surface, over, ring }) => {
          if (!over && surface !== "island" && surface !== "platform") return false;
          const corners = ring.map(ground.to);
          return within(end, corners) || nearest(runOf([...corners, corners[0]]), end).distance < 3;
        }) ||
        lines.some(({ kind, line }) => (kind === "crossing" || kind === "cyclecrossing") && [line[0], line[line.length - 1]].some((point) => between(ground.to(point), end) < 6 && between(ground.to(point), end) > 0.01))
      );
    });
  }
  // What stands where cars drive.
  const standing = [
    ...things.filter(mine).filter(({ kind, level = 0 }) => !level && ["green", "furniture"].includes(thingInfo[kind].group) && kind !== "signal").map(({ id, at }) => ({ id, at: ground.to(at) })),
    ...lines.filter(mine).filter(({ kind, level = 0 }) => !level && (kind === "trees" || kind === "hedge")).flatMap(({ id, line }) => {
      const run = runOf(line.map(ground.to));
      return Array.from({ length: Math.ceil(lengthOf(run) / 8) }, (_, i) => ({ id, at: placeAt(run, i * 8 + 1).at }));
    }),
  ];
  const drivenOn = standing.filter(({ at }) => {
    // On an area laid over the street, it's off it.
    if (areas.some(({ ring }) => within(at, ring.map(ground.to)))) return false;
    const [on] = roadAt(at);
    return on && on.foot.offset > on.left + 0.3 && on.foot.offset < on.right - 0.3 && on.strips.some(({ lane, from, to }) => on.foot.offset > from && on.foot.offset < to && ["car", "bus", "tram", "cycle"].includes(lane.kind));
  });
  const ids = [...new Set(drivenOn.map(({ id }) => id))];
  if (ids.length) out.push(`${names(ids)} ${ids.length > 1 ? "stand" : "stands"} in the lanes: "right": "edge" or "strip N" puts ${ids.length > 1 ? "them" : "it"} beside`);

  // What's laid along a street and out over one that crosses it.
  for (const area of areas.filter(mine)) {
    // Under the streets it does no harm, and an island or a kerb is meant to lie in them.
    if (area.level || !area.over || area.surface !== "asphalt" || drawn.some(({ road, points }) => isRing(road) && within(ground.to(area.ring[0]), points))) continue;
    const over = area.ring.map(ground.to).flatMap((at) =>
      today.filter(({ street, run }) => {
        const foot = nearest(run, at);
        if (street.layer || street.minor || foot.beyond || gone(street, foot.along) || foot.offset < street.kerbs[0] + 1 || foot.offset > street.kerbs[1] - 1) return false;
        const along = project && nearest(project.run, at);
        // The project's own is another street once it's built.
        return !along || along.distance > 40 || Math.abs(along.dir[0] * foot.dir[0] + along.dir[1] * foot.dir[1]) < 0.7;
      }).map(({ street }) => street.tags.name ?? `w${street.id}`),
    );
    if (over.length) out.push(`${area.id} lies out in ${names([...new Set(over)])}: end it before, or say what it's to be there`);
  }

  // Far from it all.
  if (project) {
    const far = [...roads, ...areas, ...lines, ...things].filter(mine).flatMap((one) => {
      const places = "at" in one ? [one.at] : "ring" in one ? one.ring : one.line;
      const off = Math.min(...places.map((at) => nearest(project.run, ground.to(at)).distance));
      return off > 600 ? [{ id: one.id, off }] : [];
    });
    if (far.length) out.push(`${names(far.map(({ id }) => id))} lie${far.length > 1 ? "" : "s"} ${metres(Math.min(...far.map(({ off }) => off)))} or more from the project's line: is the place right?`);
  }
  return few(out);
}
/** A few of each sort: what's wrong in twenty places is one thing to look at. */
function few(all: readonly string[]) {
  const counts = new Map<string, number>();
  const sort = (said: string) => said.replace(/[rflt]-[a-z0-9-]+|today's \S+|[\d.,]+ ?(k?m)?/g, "").slice(0, 60);
  const kept = all.filter((said) => {
    const count = (counts.get(sort(said)) ?? 0) + 1;
    counts.set(sort(said), count);
    return count <= 3;
  });
  return kept.length < all.length ? [...kept, `and ${all.length - kept.length} more of the same`] : kept;
}

const shared = (a: readonly W[], b: readonly W[]) => a.some((at) => b.some((other) => between(at, other) < 0.06));
function meeting(a: readonly W[], b: readonly W[]): W | undefined {
  for (let i = 0; i < a.length - 1; i++)
    for (let k = 0; k < b.length - 1; k++) {
      const at = segmentsMeet(a[i], a[i + 1], b[k], b[k + 1]);
      if (at) return at;
    }
  return undefined;
}
const within = ([x, y]: W, ring: readonly W[]) =>
  ring.reduce((odd, [ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !odd : odd;
  }, false);
