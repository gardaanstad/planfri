/**
 * What the editor of an interchange does to its roads (interchange-editor.tsx):
 * the common kinds to start from, laid along the road; its points moved,
 * several roads that meet in one together; roads set to meet where one is
 * let go near another; new ones. Each gives new roads back.
 */
import { type JunctionLayout, type JunctionRoad, type Place, motor, roadId } from "./junction";
import type { Lane } from "./street";
import { oneWay } from "./street-levels";

const radians = Math.PI / 180;
const samePlace = (a: Place, b: Place) => a[0] === b[0] && a[1] === b[1];
const decimetres = ([x, y]: Place): Place => [Math.round(x * 10) / 10 || 0, Math.round(y * 10) / 10 || 0];
export const apart = (a: Place, b: Place) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---------------------------------------------------------------------------
// Common kinds. Laid out with the main road straight ahead (`along`) and the
// other across it to the right (`aside`), then turned to where they run.

type Laid = [aside: number, along: number];
const straight = 300;
const across = 190;
/** From the main road's middle to the middle of each carriageway: half the median, its shoulder, a lane. */
const carriage = 5.25;
/** Where the ramps meet the other road, and how far it is a bridge. */
const terminal = 62;
const span = 24;

const street: Lane[] = [
  { kind: "shoulder", width: 1 },
  { kind: "car", width: 3.5, dir: "backward" },
  { kind: "car", width: 3.5, dir: "forward" },
  { kind: "shoulder", width: 1 },
];
const mainLanes = (): Lane[] => [{ kind: "shoulder", width: 0.75 }, ...oneWay("forward", 2).slice(1, -1), { kind: "shoulder", width: 2.75 }];
const rampLanes: Lane[] = [
  { kind: "shoulder", width: 0.5 },
  { kind: "car", width: 4, dir: "forward" },
  { kind: "shoulder", width: 1.5 },
];

export const interchangeKinds = ["diamond", "rounds", "clover"] as const;
export type InterchangeKind = (typeof interchangeKinds)[number];
export const kindNames: Record<InterchangeKind, string> = { diamond: "Ruterkryss", rounds: "Med rundkjøringer", clover: "Kløverblad" };

/** A curve through its corners, rounded: enough points to turn as a ramp does. */
function curve(points: readonly Laid[], steps = 5): Laid[] {
  const out: Laid[] = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [points[i - 1] ?? points[i], points[i], points[i + 1], points[i + 2] ?? points[i + 1]];
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const one = (axis: 0 | 1) =>
        0.5 * (2 * p1[axis] + (p2[axis] - p0[axis]) * t + (2 * p0[axis] - 5 * p1[axis] + 4 * p2[axis] - p3[axis]) * t ** 2 + (3 * p1[axis] - p0[axis] - 3 * p2[axis] + p3[axis]) * t ** 3);
      out.push(k === steps ? p2 : [one(0), one(1)]);
    }
  }
  return out;
}

/** An interchange of a common kind, its main road along a bearing, the other over it. */
export function interchange(kind: InterchangeKind, bearing: number): JunctionLayout {
  const [sin, cos] = [Math.sin(bearing * radians), Math.cos(bearing * radians)];
  const turned = ([aside, along]: Laid): Place => decimetres([along * sin + aside * cos, along * cos - aside * sin]);
  const road = (line: readonly Laid[], lanes: Lane[], more: Partial<JunctionRoad> = {}): JunctionRoad => ({ id: roadId(), line: line.map(turned), lanes: lanes.map((lane) => ({ ...lane })), level: 0, ...more });
  /** The same on the other carriageway: half a turn round. */
  const both = (make: (turn: (at: Laid) => Laid) => JunctionRoad[]) => [...make((at) => at), ...make(([aside, along]) => [-aside, -along])];
  const ramp = (line: readonly Laid[], turn: (at: Laid) => Laid) => road(line.map(turn), rampLanes, { ramp: true });

  // Where ramps leave and join each carriageway, as it's driven.
  const loop = 36;
  const [off, on] = kind === "clover" ? [-215, 215] : [-205, 205];
  const nodes: Laid[] = kind === "clover" ? [[carriage, off], [carriage, -loop], [carriage, loop], [carriage, on]] : [[carriage, off], [carriage, on]];
  const mains = both((turn) => [road(([[carriage, -straight], ...nodes, [carriage, straight]] as Laid[]).map(turn), mainLanes())]);

  const ring = 17;
  const stops: Laid[] = kind === "clover" ? [[loop, 0], [across - 25, 0]] : kind === "rounds" ? [[terminal - ring, 0]] : [[terminal, 0]];
  const cross = [
    road([[-span, 0], [0, 0], [span, 0]], street, { level: 1 }),
    ...both((turn) => {
      const inner = road(([[span, 0], ...stops, ...(kind === "rounds" ? [] : [[across, 0] as Laid])] as Laid[]).map(turn), street);
      return kind === "rounds" ? [inner, road(([[terminal + ring, 0], [across, 0]] as Laid[]).map(turn), street)] : [inner];
    }),
  ];
  if (kind === "clover")
    return layoutOf([
      ...mains,
      ...cross,
      ...both((turn) => {
        // Left by the right: past the crossing three quarters round, off the main road and onto it.
        const bend = loop - carriage;
        const round = (make: (sin: number, cos: number) => Laid, from: Laid, to: Laid) =>
          Array.from({ length: 13 }, (_, i): Laid => (i === 0 ? from : i === 12 ? to : make(Math.sin((i / 12) * 1.5 * Math.PI), Math.cos((i / 12) * 1.5 * Math.PI))));
        const end = across - 25;
        return [
          ramp(round((sin, cos) => [loop - bend * cos, loop + bend * sin], [carriage, loop], [loop, 0]), turn),
          ramp(round((sin, cos) => [loop + bend * sin, -loop + bend * cos], [loop, 0], [carriage, -loop]), turn),
          // And right, round the corner.
          ramp(curve([[carriage, off], [14, -150], [66, -66], [135, -16], [end, 0]]), turn),
          ramp(curve([[end, 0], [135, 16], [66, 66], [14, 150], [carriage, on]]), turn),
        ];
      }),
    ]);

  const circle = kind === "rounds";
  const down: Laid = circle ? [terminal - 6, -Math.round(Math.sqrt(ring ** 2 - 36) * 10) / 10] : [terminal, 0];
  const up: Laid = circle ? [terminal - 6, Math.round(Math.sqrt(ring ** 2 - 36) * 10) / 10] : [terminal, 0];
  return layoutOf([
    ...mains,
    ...cross,
    ...both((turn) => [
      ramp(curve([[carriage, off], [12, -150], [32, -80], down]), turn),
      ramp(curve([up, [32, 80], [12, 150], [carriage, on]]), turn),
      // Round it against the clock, through every road that meets it.
      ...(circle ? [road(ringPoints([terminal, 0], ring, [down, [terminal + ring, 0], up, [terminal - ring, 0]]).map(turn), [{ kind: "car", width: 6, dir: "forward" }])] : []),
    ]),
  ]);
}
const layoutOf = (roads: JunctionRoad[]): JunctionLayout => ({ form: "interchange", control: "yield", radius: 6, arms: [], roads });

/** Points round a circle against the clock, through some on it, closed. */
function ringPoints([cx, cy]: Laid, radius: number, through: readonly Laid[]): Laid[] {
  const angleOf = ([x, y]: Laid) => (Math.atan2(y - cy, x - cx) + 2 * Math.PI) % (2 * Math.PI);
  const all = [
    ...Array.from({ length: 16 }, (_, i): { angle: number; at: Laid } => {
      const angle = (i / 16) * 2 * Math.PI;
      return { angle, at: [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius] };
    }).filter(({ at }) => through.every((point) => Math.hypot(point[0] - at[0], point[1] - at[1]) > 3)),
    ...through.map((at) => ({ angle: angleOf(at), at })),
  ].sort((a, b) => a.angle - b.angle);
  return [...all, all[0]].map(({ at }) => at);
}

// ---------------------------------------------------------------------------
// Moving what's there.

/** Every road's points that lie at a place put at another: those that meet there go on meeting. */
export const movedPoint = (roads: readonly JunctionRoad[], from: Place, to: Place): JunctionRoad[] =>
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
export const endsAt = ({ line }: JunctionRoad, at: Place) => samePlace(line[0], at) !== samePlace(line[line.length - 1], at);

/**
 * A point of a road pulled to a place, the road following. An end takes all
 * of it along, as far as where it next meets another road (`swung`). A point
 * between takes those round it, as far as the points held on each side
 * (`from`, `to`, by their place in the line), less the further from it, so a
 * curve stays one; further, where it would turn too tight. Points where
 * roads meet stay, but for the one pulled.
 */
export function bentRoad(roads: readonly JunctionRoad[], own: string, index: number, [from, to]: [number, number], place: Place): JunctionRoad[] {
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
  const withLine = (line: Place[]) => movedPoint(roads.map((one) => (one.id === own ? { ...one, line } : one)), start, place);
  const pivot = index === 0 ? heldFrom(1) : index === last ? heldFrom(-1) : undefined;
  if (pivot !== undefined && apart(road.line[pivot], start) > 1) {
    const [low, high] = [Math.min(index, pivot), Math.max(index, pivot)];
    const stretch = road.line.slice(low, high + 1);
    const made = index === 0 ? swung(stretch.reverse(), place).reverse() : swung(stretch, place);
    const line = [...road.line.slice(0, low), ...made, ...road.line.slice(high + 1)];
    // Roads that end there too go along; one it only meets on its way runs on as it did.
    return roads.map((one) => (one.id === own ? { ...one, line } : endsAt(one, start) ? movedPoint([one], start, place)[0] : one));
  }
  const along = [0];
  for (let i = 1; i < road.line.length; i++) along.push(along[i - 1] + apart(road.line[i], road.line[i - 1]));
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
export function meets(roads: readonly JunctionRoad[], own: JunctionRoad, at: Place, within: number): Place | undefined {
  let best: { at: Place; away: number } | undefined;
  const take = (place: Place, away: number) => {
    if (away <= within && (!best || away < best.away)) best = { at: place, away };
  };
  for (const { id, line } of roads) {
    if (id === own.id) continue;
    // A point there already before a place between two.
    for (const point of line) take(point, apart(point, at) * 0.6);
    for (let i = 0; i < line.length - 1; i++) {
      const [[ax, ay], [bx, by]] = [line[i], line[i + 1]];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((at[0] - ax) * dx + (at[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
      const place: Place = [ax + dx * t, ay + dy * t];
      take(place, apart(place, at));
    }
  }
  return best && decimetres(best.at);
}
/** The roads with a point put in each that passes a place, so what ends there meets it. */
export const joinedAt = (roads: readonly JunctionRoad[], own: string, at: Place): JunctionRoad[] =>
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
function placeOnRoad({ line, lanes }: JunctionRoad, at: Place): { at: Place; ways: Place[] } {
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
  const runs = (dir: string) => lanes.some((lane) => motor(lane) && lane.dir === dir);
  const back: Place = [-way[0], -way[1]];
  return { at: decimetres(best.at), ways: runs("backward") ? (runs("forward") ? [way, back] : [back]) : [way] };
}
/** Some places along a road, clear of its ends. */
function placesAlong({ line }: JunctionRoad, count = 7): Place[] {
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
/**
 * A ramp from one road to another, off the first and onto the second along
 * the way their traffic runs, turning as gently as it can, and the two with
 * a point where it meets them.
 */
export function withRamp(roads: readonly JunctionRoad[], from: RampEnd, to: RampEnd): { roads: JunctionRoad[]; id: string } | undefined {
  const [a, b] = [from, to].map((end) => roads.find(({ id }) => id === end.road));
  if (!a || !b || a === b) return undefined;
  const ends = (road: JunctionRoad, at?: Place) => (at ? [at] : placesAlong(road)).map((place) => placeOnRoad(road, place));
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
  if (!best) return undefined;
  const line = best.line.map(decimetres);
  const level = a.level === b.level ? a.level : 0;
  const ramp: JunctionRoad = { id: roadId(), line, lanes: rampLanes.map((lane) => ({ ...lane })), level, ramp: true, ...(level < 0 && a.tunnel && b.tunnel && { tunnel: true }) };
  return { roads: [...joinedAt(joinedAt(roads, ramp.id, line[0]), ramp.id, line[line.length - 1]), ramp], id: ramp.id };
}

/** A new road in the part of the drawing with most room, to be pulled where it's to go. */
export function newRoad(roads: readonly JunctionRoad[], reach: number): JunctionRoad {
  const points = roads.flatMap(({ line }) => line);
  const [sx, sy] = ([[1, 1], [1, -1], [-1, -1], [-1, 1]] as const)
    .map((quarter) => ({ quarter, room: Math.min(...points.map(([x, y]) => apart([x, y], [quarter[0] * reach * 0.45, quarter[1] * reach * 0.45])), reach) }))
    .sort((a, b) => b.room - a.room)[0].quarter;
  const line = ([[0.2, 0.62], [0.42, 0.5], [0.52, 0.4], [0.62, 0.2]] as const).map(([x, y]) => decimetres([x * reach * sx, y * reach * sy]));
  return { id: roadId(), line, lanes: street.map((lane) => ({ ...lane })), level: 0 };
}
