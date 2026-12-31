/**
 * Lines on a plane, in metres east and north of its middle, as a drawing's
 * roads are while they're edited (edit.ts): their points moved, several
 * lines that meet in one together; a line bent as a road bends; lines set
 * to meet where one is let go near another; and one laid between two as a
 * ramp is. Each gives new lines back. Pure.
 */
import type { Lane } from "../street";

export type Place = [east: number, north: number];

const samePlace = (a: Place, b: Place) => a[0] === b[0] && a[1] === b[1];
const decimetres = ([x, y]: Place): Place => [Math.round(x * 10) / 10 || 0, Math.round(y * 10) / 10 || 0];
export const apart = (a: Place, b: Place) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Whatever has a line of its own. */
type Lined = { id: string; line: Place[] };
/** What's driven along. */
type Driven = { line: Place[]; lanes: readonly Lane[] };

/** Every road's points that lie at a place put at another: those that meet there go on meeting. */
export const movedPoint = <R extends Lined>(roads: readonly R[], from: Place, to: Place): R[] =>
  roads.map((road) => (road.line.some((point) => samePlace(point, from)) ? { ...road, line: road.line.map((point) => (samePlace(point, from) ? decimetres(to) : point)) } : road));

/** The tightest a ramp is let turn as it's pulled, its radius in metres, unless it does so already. */
const tightest = 25;
/** The tightest a line turns, by the circle through each three points; endless where it's straight. */
export function tightestTurn(line: readonly Place[]) {
  let least = Infinity;
  for (let i = 1; i < line.length - 1; i++) {
    const [a, b, c] = [line[i - 1], line[i], line[i + 1]];
    const twice = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    // Folded back on itself, it's no wide turn however thin.
    const back = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0;
    if (twice > 1e-6) least = Math.min(least, back ? Math.min(apart(a, b), apart(b, c)) / 2 : (apart(a, b) * apart(b, c) * apart(a, c)) / (2 * twice));
    else if (back) least = 0;
  }
  return least;
}

/**
 * A stretch of a road with one end pulled: turned and stretched whole about
 * its other end (its first point), so it keeps its shape; straightened as
 * far as it takes not to turn tighter than a ramp can.
 */
function swung(line: readonly Place[], place: Place): Place[] {
  const [pivot, end] = [line[0], line[line.length - 1]];
  const [was, now] = [
    [end[0] - pivot[0], end[1] - pivot[1]],
    [place[0] - pivot[0], place[1] - pivot[1]],
  ];
  const square = was[0] ** 2 + was[1] ** 2;
  const [cos, sin] = [(was[0] * now[0] + was[1] * now[1]) / square, (was[0] * now[1] - was[1] * now[0]) / square];
  const turned = line.map(([x, y]): Place => {
    const [dx, dy] = [x - pivot[0], y - pivot[1]];
    return [pivot[0] + dx * cos - dy * sin, pivot[1] + dx * sin + dy * cos];
  });
  const least = Math.min(tightest, tightestTurn(line));
  const along = [0];
  for (let i = 1; i < turned.length; i++) along.push(along[i - 1] + apart(turned[i], turned[i - 1]));
  const straighter = (by: number) =>
    turned.map((point, i): Place => {
      const share = along[i] / (along[along.length - 1] || 1);
      return [point[0] + (pivot[0] + now[0] * share - point[0]) * by, point[1] + (pivot[1] + now[1] * share - point[1]) * by];
    });
  let by = 0;
  while (by < 1 && tightestTurn(straighter(by)) < least) by += 0.1;
  return straighter(Math.min(1, by)).map((point, i) => (i === 0 ? pivot : decimetres(i === line.length - 1 ? place : point)));
}

/** Whether a road ends at a place, rather than passing it or going round through it. */
export const endsAt = ({ line }: Pick<Lined, "line">, at: Place) => samePlace(line[0], at) !== samePlace(line[line.length - 1], at);

/**
 * A point of a road pulled to a place, the road following. An end takes all
 * of it along, as far as where it next meets another road (`swung`). A point
 * between takes those round it, as far as the points held on each side
 * (`from`, `to`, by their place in the line), less the further from it, so a
 * curve stays one; further, where it would turn too tight. Points where
 * roads meet stay, but for the one pulled. An end of a road longer than
 * `longest` metres takes only that much of it along, as a point between does.
 */
export function bentRoad<R extends Lined>(roads: readonly R[], own: string, index: number, [from, to]: [number, number], place: Place, longest = Infinity): R[] {
  const road = roads.find(({ id }) => id === own);
  if (!road) return [...roads];
  const start = road.line[index];
  const last = road.line.length - 1;
  const others = new Set(roads.filter(({ id }) => id !== own).flatMap(({ line }) => line.map(String)));
  /** Where it next meets another road from the point pulled, or its end. */
  const heldFrom = (step: 1 | -1) => {
    let at = index + step;
    while (at > 0 && at < last && !others.has(String(road.line[at]))) at += step;
    return Math.max(0, Math.min(last, at));
  };
  const along = [0];
  for (let i = 1; i < road.line.length; i++) along.push(along[i - 1] + apart(road.line[i], road.line[i - 1]));
  const withLine = (line: Place[]) => movedPoint(roads.map((one) => (one.id === own ? { ...one, line } : one)), start, place);
  const pivot = index === 0 ? heldFrom(1) : index === last ? heldFrom(-1) : undefined;
  if (pivot !== undefined && Math.abs(along[pivot] - along[index]) > longest) {
    const far = along.findIndex((at) => Math.abs(at - along[index]) <= longest);
    [from, to] = index === 0 ? [0, along.findLastIndex((at) => at <= longest) + 1] : [far - 1, last];
  } else if (pivot !== undefined && apart(road.line[pivot], start) > 1) {
    const [low, high] = [Math.min(index, pivot), Math.max(index, pivot)];
    const stretch = road.line.slice(low, high + 1);
    const made = index === 0 ? swung(stretch.reverse(), place).reverse() : swung(stretch, place);
    const line = [...road.line.slice(0, low), ...made, ...road.line.slice(high + 1)];
    // Roads that end there too go along; one it only meets on its way runs on as it did.
    return roads.map((one) => (one.id === own ? { ...one, line } : endsAt(one, start) ? movedPoint([one], start, place)[0] : one));
  }
  const bent = (from: number, to: number) =>
    road.line.map((point, i): Place => {
      if (i === index || i <= from || i >= to || others.has(String(point))) return point;
      const edge = i < index ? from : to;
      const share = 1 - Math.abs(along[i] - along[index]) / (Math.abs(along[edge] - along[index]) || 1);
      const pull = share * share * (3 - 2 * share);
      return decimetres([point[0] + (place[0] - start[0]) * pull, point[1] + (place[1] - start[1]) * pull]);
    });
  const least = Math.min(tightest, tightestTurn(road.line));
  const [first, end] = [index > 0 ? Math.min(from, heldFrom(-1)) : from, index < last ? Math.max(to, heldFrom(1)) : to];
  let best: { line: Place[]; turn: number } | undefined;
  for (let [low, high] = [from, to]; ; low = Math.max(first, low - 1), high = Math.min(end, high + 1)) {
    const line = bent(low, high);
    const turn = tightestTurn(line.with(index, place));
    if (!best || turn > best.turn) best = { line, turn };
    if (turn >= least || (low <= first && high >= end)) break;
  }
  return withLine(best.line);
}

/** Where a point let go near another road, on its level, meets it: a point of it, or a place along it; none past `within` metres. */
export function meets(roads: readonly Lined[], own: Pick<Lined, "id"> | undefined, at: Place, within: number): Place | undefined {
  let best: { at: Place; away: number; point?: boolean } | undefined;
  const take = (place: Place, away: number, point = false) => {
    if (away <= within && (!best || away < best.away)) best = { at: place, away, point };
  };
  for (const { id, line } of roads) {
    if (id === own?.id) continue;
    // A point there already before a place between two.
    for (const point of line) take(point, apart(point, at) * 0.6, true);
    for (let i = 0; i < line.length - 1; i++) {
      const [[ax, ay], [bx, by]] = [line[i], line[i + 1]];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((at[0] - ax) * dx + (at[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
      const place: Place = [ax + dx * t, ay + dy * t];
      take(place, apart(place, at));
    }
  }
  return best && (best.point ? best.at : decimetres(best.at));
}
/** The roads with a point put in each that passes a place, so what ends there meets it. */
export const joinedAt = <R extends Lined>(roads: readonly R[], own: string, at: Place): R[] =>
  roads.map((road) => {
    if (road.id === own || road.line.some((point) => samePlace(point, at))) return road;
    const i = road.line.findIndex((from, k) => {
      const to = road.line[k + 1];
      if (!to) return false;
      const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
      const t = ((at[0] - from[0]) * dx + (at[1] - from[1]) * dy) / (dx * dx + dy * dy || 1);
      return t > 0 && t < 1 && apart([from[0] + dx * t, from[1] + dy * t], at) < 0.2;
    });
    return i < 0 ? road : { ...road, line: [...road.line.slice(0, i + 1), at, ...road.line.slice(i + 1)] };
  });

/** A place on a road nearest another, and the ways traffic runs there. */
function placeOnRoad({ line, lanes }: Driven, at: Place): { at: Place; ways: Place[] } {
  let best = { away: Infinity, at: line[0], way: [0, 1] as Place };
  for (let i = 0; i < line.length - 1; i++) {
    const [[ax, ay], [bx, by]] = [line[i], line[i + 1]];
    const [dx, dy] = [bx - ax, by - ay];
    const length = Math.hypot(dx, dy) || 1;
    const t = Math.max(0, Math.min(1, ((at[0] - ax) * dx + (at[1] - ay) * dy) / length ** 2));
    const place: Place = [ax + dx * t, ay + dy * t];
    const away = apart(place, at);
    if (away < best.away) best = { away, at: place, way: [dx / length, dy / length] };
  }
  const { way } = best;
  const runs = (dir: string) => lanes.some((lane) => (lane.kind === "car" || lane.kind === "bus") && lane.dir === dir);
  const back: Place = [-way[0], -way[1]];
  return { at: decimetres(best.at), ways: runs("backward") ? (runs("forward") ? [way, back] : [back]) : [way] };
}
/** Some places along a road, clear of its ends. */
function placesAlong({ line }: Pick<Lined, "line">, count = 7): Place[] {
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1] + apart(line[i], line[i - 1]));
  return Array.from({ length: count }, (_, k): Place => {
    const at = ((k + 1) / (count + 1)) * along[along.length - 1];
    const i = Math.max(1, along.findIndex((one) => one >= at));
    const t = (at - along[i - 1]) / (along[i] - along[i - 1] || 1);
    return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
  });
}

/** What it costs a ramp to meet a road against its traffic rather than turn tight, in metres of its length. */
const wrongWay = 400;

/** A road, and where on it a ramp leaves or meets it; the best place for it where none is said. */
export type RampEnd = { road: string; at?: Place };
/** The line of a ramp from one road to another, off the first and onto the second along the way their traffic runs, turning as gently as it can. */
export function rampBetween(a: Driven, b: Driven, from: RampEnd, to: RampEnd): Place[] | undefined {
  const ends = (road: Driven, at?: Place) => (at ? [at] : placesAlong(road)).map((place) => placeOnRoad(road, place));
  let best: { line: Place[]; score: number } | undefined;
  for (const off of ends(a, from.at))
    for (const on of ends(b, to.at)) {
      const span = apart(off.at, on.at);
      if (span < 5) continue;
      for (const [out, against] of [...off.ways.map((way) => [way, 0] as const), ...off.ways.map(([x, y]) => [[-x, -y] as Place, wrongWay] as const)])
        for (const [into, head] of [...on.ways.map((way) => [way, 0] as const), ...on.ways.map(([x, y]) => [[-x, -y] as Place, wrongWay] as const)])
          for (const pull of [0.3, 0.45, 0.6, 0.85, 1.2]) {
            const [p1, p2]: Place[] = [
              [off.at[0] + out[0] * span * pull, off.at[1] + out[1] * span * pull],
              [on.at[0] - into[0] * span * pull, on.at[1] - into[1] * span * pull],
            ];
            const steps = 14;
            const line = Array.from({ length: steps + 1 }, (_, i): Place => {
              const t = i / steps;
              const u = 1 - t;
              return [0, 1].map((axis) => u ** 3 * off.at[axis] + 3 * u * u * t * p1[axis] + 3 * u * t * t * p2[axis] + t ** 3 * on.at[axis]) as Place;
            });
            const length = line.slice(1).reduce((sum, point, i) => sum + apart(point, line[i]), 0);
            // As wide a turn as a ramp needs, then as short a way; one that isn't placed is some way long.
            const score = -Math.max(0, tightest * 2 - tightestTurn(line)) * 20 - length - against - head - (from.at && to.at ? 0 : Math.max(0, 120 - span) * 3);
            if (!best || score > best.score) best = { line, score };
          }
    }
  return best?.line.map(decimetres);
}
