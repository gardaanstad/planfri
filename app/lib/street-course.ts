/**
 * How a road's strips lie where it goes on in another way: OpenStreetMap
 * cuts a street wherever a tag changes, so each way's lanes are led into
 * the next one's over some metres. A lane that goes on keeps on, one that
 * begins or ends there opens from nothing, as a turning lane is painted,
 * and the kerbs swing with them (`Course` in street-draw.ts). Used by
 * street-net.ts, which knows which ways go on in which. Pure.
 */
import { type Lane, laneOffsets, totalWidth, turned } from "./street";
import type { Course, Turn } from "./street-draw";
import type { StreetLine } from "./street-geometry";
import type { Stretch, W } from "./street-line";

/**
 * A line's end where it goes on in another way: where the edges of its
 * carriageway's strips lie there, in metres right of it, kept so for `hold`
 * metres (as far as a junction reaches) and led to its own over `over`
 * more, by `left` of the way still to go there where that's told; and how
 * the end is cut.
 */
export type End = Lead & { turn: Turn };
export type Lead = { edges: readonly number[]; hold: number; over: number; left?: (far: number) => number; /** How far aside each edge is on its way to there, for it to go through in one curve. */ lean?: readonly number[]; /** It takes longer than the way is, and goes on in the next one's (`Rest`). */ through?: true };
/** What's left, on a way further out, of how a ramp comes out of the road it parts from: out along the way (`ahead` 1), or against it. */
export type Rest = { ahead: 1 | -1; edges: readonly number[]; over: number; left: (far: number) => number };

/** One strip of a carriageway; `turn` the arrow painted in it, if any. */
type Strip = { lane: Lane; turn?: string };
/** A carriageway's strips from left to right, and their edges: one more than strips. */
export type Carriageway = { strips: Strip[]; edges: number[] };

const motor = new Set<Lane["kind"]>(["car", "bus"]);
const cycles = new Set<Lane["kind"]>(["cycle", "cycleway"]);
const moving = new Set<Lane["kind"]>(["car", "bus", "tram"]);

/** Each road's, as it's drawn and seen the other way: asked for at every end of it. */
const carriageways = new WeakMap<StreetLine, { own?: Carriageway; round?: Carriageway }>();
/** A road's carriageway as it's drawn, or seen the other way along it. */
export function carriagewayOf(line: StreetLine, round = false): Carriageway {
  let known = carriageways.get(line);
  if (!known) carriageways.set(line, (known = {}));
  return (known[round ? "round" : "own"] ??= readCarriageway(line, round));
}
function readCarriageway(line: StreetLine, round: boolean): Carriageway {
  const lanes = round ? turned(line.lanes) : line.lanes;
  const [left, right] = round ? [-line.kerbs[1], -line.kerbs[0]] : line.kerbs;
  const within = laneOffsets(lanes, round ? totalWidth(line.lanes) - line.centre : line.centre).filter(({ from, to }) => from >= left - 1e-6 && to <= right + 1e-6);
  const strips = within.map(({ lane }): Strip => ({ lane }));
  for (const way of ["forward", "backward"] as const) {
    const told = line.turns?.[way];
    // As its drivers see them: from their left.
    const dir = round ? (way === "forward" ? "backward" : "forward") : way;
    const those = strips.filter(({ lane }) => motor.has(lane.kind) && lane.dir === dir);
    if (told?.length !== those.length) continue;
    if (dir === "backward") those.reverse();
    for (const [i, strip] of those.entries()) strip.turn = told[i];
  }
  return { strips, edges: within.length ? [within[0].from, ...within.map(({ to }) => to)] : [left, right] };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** From 0 to 1, slow at both ends, as a kerb swings out. */
const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * A carriageway's edges with its kerbs moved: what's by them (cycle lanes,
 * parking) moves along, as wide as it is, and the lanes between share the
 * rest.
 */
function led({ strips, edges }: Carriageway, [left, right]: readonly [number, number]): number[] {
  const last = edges.length - 1;
  const [dl, dr] = [left - edges[0], right - edges[last]];
  const lanes = strips.flatMap(({ lane }, i) => (moving.has(lane.kind) ? [i] : []));
  let [l, r] = lanes.length ? [lanes[0], lanes[lanes.length - 1] + 1] : [0, last];
  // Room for the lanes between: else everything's squeezed alike.
  if (edges[r] + dr - edges[l] - dl < (edges[r] - edges[l]) * 0.55) [l, r] = [0, last];
  return edges.map((edge, i) => (i <= l ? edge + dl : i >= r ? edge + dr : mix(edges[l] + dl, edges[r] + dr, (edge - edges[l]) / (edges[r] - edges[l] || 1))));
}

/** How alike two strips are, for one to go on in the other: none at 0. */
function likeness(a: Strip, b: Strip) {
  // A cycle lane goes on in a cycleway, however each is told to be ridden.
  if (a.lane.kind !== b.lane.kind && cycles.has(a.lane.kind) && cycles.has(b.lane.kind)) return a.lane.dir === b.lane.dir ? 2 : 1;
  if (a.lane.dir !== b.lane.dir) return 0;
  const same = a.lane.kind === b.lane.kind;
  if (!same && !(motor.has(a.lane.kind) && motor.has(b.lane.kind))) return 0;
  // A lane for turning alone is more likely the one that's new.
  const turning = (strip: Strip) => Boolean(strip.turn && /left|right/.test(strip.turn) && !strip.turn.includes("through"));
  return (same ? 3 : 2) - (turning(a) !== turning(b) ? 1.5 : 0);
}

/**
 * Which strips of one carriageway go on in which of another, both from the
 * left, in order: those most alike, and of those as alike the ones that lie
 * nearest each other, so it's the same seen from either. `weigh`: how much
 * more it counts that one goes on in another, where not all can; 0 where it can't.
 */
export function goingOn({ strips: a, edges: at }: Carriageway, { strips: b, edges: to }: Carriageway, weigh: (i: number, j: number) => number = () => 1): [number, number][] {
  const like = (i: number, j: number) => {
    const alike = likeness(a[i], b[j]) * weigh(i, j);
    // Of two as near, the one on its drivers' left: a new one comes on their right.
    const leftmost = (i + j) * (a[i].lane.dir === "backward" ? 1 : -1) * 1e-4;
    return alike && Math.max(0.1, alike - 0.02 * Math.abs(at[i] + at[i + 1] - to[j] - to[j + 1]) + leftmost);
  };
  const best = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) {
      const one = like(i, j);
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], one ? one + best[i + 1][j + 1] : 0);
    }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    const one = like(i, j);
    if (one && best[i][j] === one + best[i + 1][j + 1]) out.push([i++, j++]);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return out;
}

/**
 * Where a carriageway's edges lie at the point it goes on in another, whose
 * kerbs lie at `there` as its own do at `kerbs`: the lanes that go on share
 * the width, each as wide as the two are on average, so both ways come to
 * the same places. At a junction one that doesn't go on ends there, as wide
 * as it is.
 */
export function jointEdges(own: Carriageway, kerbs: readonly [number, number], next: Carriageway, there: readonly [number, number], junction: boolean): number[] {
  const [here, beyond] = [led(own, kerbs), led(next, there)];
  const pairs = goingOn({ ...own, edges: here }, { ...next, edges: beyond });
  if (!pairs.length || (junction && (pairs.length < own.strips.length || pairs.length < next.strips.length))) return here;
  const widths = new Map(pairs.map(([i, j]) => [i, (here[i + 1] - here[i] + beyond[j + 1] - beyond[j]) / 2]));
  const share = (kerbs[1] - kerbs[0]) / [...widths.values()].reduce((sum, width) => sum + width, 0);
  let at = kerbs[0];
  return [at, ...own.strips.map((_, i) => (at += (widths.get(i) ?? 0) * share))];
}

/**
 * The same for one of two ways a street parts in: its lanes lie where the
 * whole street has them, those from its `outer` kerb in to where the traffic
 * goes the other way, or as many as it has.
 */
export function halfEdges(own: Carriageway, whole: Carriageway, outer: "left" | "right"): number[] {
  const inward = outer === "left" ? whole.strips : [...whole.strips].reverse();
  const way = own.strips.find(({ lane }) => motor.has(lane.kind))?.lane.dir;
  const other = inward.findIndex(({ lane }) => motor.has(lane.kind) && lane.dir !== way);
  // One way alone, each half has as many of its lanes as it has itself, what lies past the outermost with them.
  const lanes = inward.flatMap(({ lane }, i) => (motor.has(lane.kind) ? [i] : []));
  const count = other > 0 ? other : (lanes[Math.min(lanes.length, Math.max(1, laneCount(own))) - 1] ?? inward.length - 1) + 1;
  const first = outer === "left" ? 0 : whole.strips.length - count;
  const part: Carriageway = { strips: whole.strips.slice(first, first + count), edges: whole.edges.slice(first, first + count + 1) };
  // Just where the whole street has them: it's drawn as it is up to where it parts.
  return partEdges(own, part);
}

/**
 * Where a fast road's strips lie at the point it goes on in another: those
 * that go on where the two have them on average, as wide as they are on
 * average, so its lanes run on straight; one that begins or ends there is
 * closed up, to open or close over the metres past it. The same seen from
 * either.
 */
export function onwardEdges(own: Carriageway, next: Carriageway): number[] | undefined {
  const pairs = goingOn(own, next).filter(([i, j]) => motor.has(own.strips[i].lane.kind) || own.strips[i].lane.kind === next.strips[j].lane.kind);
  const lanes = pairs.filter(([i]) => motor.has(own.strips[i].lane.kind));
  if (!lanes.length) return undefined;
  const widths = new Map(pairs.map(([i, j]) => [i, (own.edges[i + 1] - own.edges[i] + next.edges[j + 1] - next.edges[j]) / 2]));
  let at = 0;
  const edges = [0, ...own.strips.map((_, i) => (at += widths.get(i) ?? 0))];
  const middle = (all: readonly number[], i: number) => (all[i] + all[i + 1]) / 2;
  const by = lanes.reduce((sum, [i, j]) => sum + (middle(own.edges, i) + middle(next.edges, j)) / 2 - middle(edges, i), 0) / lanes.length;
  return edges.map((edge) => edge + by);
}

/** The lanes of a carriageway that traffic runs in, by their places among its strips. */
const lanesOf = ({ strips }: Carriageway, dir?: Lane["dir"]) => strips.flatMap(({ lane }, i) => (motor.has(lane.kind) && (!dir || lane.dir === dir) ? [i] : []));
/** Where a road's strips lie where it's what's left of a broader one its ramps have parted from: its lanes on those of that one's that go on in them, a shoulder on its own where it's the outermost too, closed up where a ramp has left. */
export function ontoEdges(own: Carriageway, whole: Carriageway): number[] | undefined {
  const pairs = new Map(goingOn(own, whole).filter(([i]) => motor.has(own.strips[i].lane.kind)));
  if (!pairs.size) return undefined;
  const lanes = [...pairs];
  for (const [[i, j], by] of [
    [lanes[0], -1],
    [lanes[lanes.length - 1], 1],
  ] as const)
    if (own.strips[i + by]?.lane.kind === "shoulder" && whole.strips[j + by]?.lane.kind === "shoulder") pairs.set(i + by, j + by);
  let at = whole.edges[Math.min(...pairs.values())];
  return [at, ...own.strips.map((_, i) => (at = pairs.has(i) ? whole.edges[pairs.get(i)! + 1] : at))];
}
/** How many lanes it has for traffic, or for that one way alone. */
export const laneCount = (way: Carriageway, dir?: Lane["dir"]) => lanesOf(way, dir).length;
/**
 * Where the strips of one of the roads a fast one parts in lie at the point
 * they part: each of its lanes on the whole road's own, from the one that's
 * `first` from the left, the shoulders of the whole by the outermost. Lanes
 * it has more of than the whole are closed up on the side the others lie
 * (`inner`), and so are its shoulders there. Lanes of the whole that go on in
 * none of them (`spare`) end in it: its innermost is as broad as they are too.
 */
export function splitEdges(own: Carriageway, whole: Carriageway, first: number, inner: "left" | "right", spare = 0): number[] {
  const mine = lanesOf(own);
  const theirs = lanesOf(whole, own.strips[mine[0]]?.lane.dir);
  if (!theirs.length) return own.edges;
  const count = Math.min(mine.length, theirs.length);
  const from = inner === "left" ? mine.length - count : 0;
  /** The whole road's strip each of its lanes lies on. */
  const on = new Map(mine.slice(from, from + count).map((i, k) => [i, theirs[Math.min(theirs.length - 1, first + k)]]));
  const last = theirs.length - 1;
  if (!from && on.get(mine[0]) === theirs[0]) for (let k = 1; mine[from] - k >= 0 && theirs[0] - k >= 0; k++) on.set(mine[from] - k, theirs[0] - k);
  if (from + count === mine.length && on.get(mine[mine.length - 1]) === theirs[last]) for (let k = 1; mine[from + count - 1] + k < own.strips.length && theirs[last] + k < whole.strips.length; k++) on.set(mine[from + count - 1] + k, theirs[last] + k);
  const [start, end] = [on.get(mine[from])!, on.get(mine[from + count - 1])!];
  const lowest = Math.min(...on.keys());
  /** The strip of the whole the lanes that end reach to, on its inner side. */
  const reach = spare ? theirs[Math.max(0, Math.min(last, theirs.indexOf(inner === "left" ? start : end) + (inner === "left" ? -spare : spare)))] : undefined;
  let at = whole.edges[inner === "left" && reach !== undefined ? reach : Math.min(start, on.get(lowest) ?? start)];
  const edges = [
    at,
    ...own.strips.map((_, i) => {
      const strip = on.get(i);
      const innermost = inner === "right" && reach !== undefined && i === mine[from + count - 1];
      if (strip !== undefined) at = whole.edges[(innermost ? reach : strip) + 1];
      else if (i > mine[from + count - 1]) at = Math.max(at, whole.edges[(inner === "right" && reach !== undefined ? reach : end) + 1]);
      return at;
    }),
  ];
  // One with no shoulder of its own is as broad as the whole with its, there: no step in the asphalt's edge.
  const outmost = own.strips.length - 1;
  if (inner === "left" && mine[mine.length - 1] === outmost && on.get(outmost) === theirs[last]) edges[outmost + 1] = whole.edges[whole.edges.length - 1];
  if (inner === "right" && mine[0] === 0 && on.get(0) === theirs[0]) edges[0] = whole.edges[0];
  return edges;
}

/** Which of a carriageway's strips go on in the next one as what they are. */
export function lasting(own: Carriageway, next: Carriageway): Set<number> {
  return new Set(goingOn(own, next).flatMap(([i, j]) => (own.strips[i].lane.kind === next.strips[j].lane.kind ? [i] : [])));
}

/** Whether the outermost of what's coloured by a carriageway's kerb (a cycle or a bus lane) goes on as the same in the next, on its left or its right. */
export function runsOn(own: Carriageway, next: Carriageway, side: "left" | "right") {
  const outermost = ({ strips }: Carriageway) => strips.at(side === "left" ? 0 : -1)?.lane.kind;
  const kind = outermost(own);
  return (kind === "cycle" || kind === "bus") && kind === outermost(next);
}

/** Where strips lie so those that go on in others lie just where those do, the rest closed up between them. */
export function partEdges(own: Carriageway, next: Carriageway): number[] {
  const span = [next.edges[0], next.edges[next.edges.length - 1]] as const;
  const pairs = new Map(goingOn({ ...own, edges: led(own, span) }, next));
  if (!pairs.size) return led(own, span);
  let at = span[0];
  return [at, ...own.strips.map((_, i) => (at = i === own.strips.length - 1 ? span[1] : pairs.has(i) ? next.edges[pairs.get(i)! + 1] : at))];
}

const parting = new Set<Lane["kind"]>(["median", "buffer"]);
/**
 * Where the strips of one of a project's drawn roads lie at the point it goes
 * on in another whose strips are as they are there: those that go on lie on
 * that one's, so they run on straight, and what's new opens from nothing
 * between them or by the edge. What parts the ways is one thing, however
 * it's built.
 */
export function drawnEdges(own: Carriageway, next: Carriageway): number[] {
  const alike = ({ strips, edges }: Carriageway): Carriageway => ({ edges, strips: strips.map((strip) => (parting.has(strip.lane.kind) ? { ...strip, lane: { ...strip.lane, kind: "median" } } : strip)) });
  return partEdges(alike(own), alike(next));
}
/** Over how many metres a drawn road's strips are led from another's: some ten for each a lane moves aside where it's driven fast, five in town, and no less than `least`. */
export function drawnLead(own: readonly number[], joint: readonly number[], fast: boolean, least = 0) {
  const step = Math.max(...own.map((edge, i) => Math.abs(edge - joint[i])));
  return step < 0.02 ? 0 : Math.min(80, Math.max(8, least, step * (fast ? 10 : 5)));
}

/** The same for a street laid out from its sections, from the one's to where it comes half way to the next: some ten for each. `aside`: the most either's moves, for both to take as long over it. */
export const laidLead = (own: readonly number[], joint: readonly number[], aside = 0) => {
  const step = Math.max(aside, ...own.map((edge, i) => Math.abs(edge - joint[i])));
  return step < 0.02 ? 0 : Math.min(55, Math.max(8, step * 10));
};

/** How far a lane's side moves for each metre along the street, at most, as it's led aside; along a fast road, where a lane opens over some 60 m, far less. */
const [lead, fastLead] = [7, 17];
/** Over how many metres edges are led from a joint's to a line's own: `most` at most, a fast road's as many as it takes. */
export function leadOver(own: readonly number[], joint: readonly number[], most: number, fast = false) {
  const step = Math.max(...own.map((edge, i) => Math.abs(edge - joint[i])));
  return step < 0.02 ? 0 : fast ? Math.min(75, Math.max(10, step * fastLead)) : Math.min(most, Math.max(6, step * lead));
}

/** How far a kerb's moved out, in metres, so far out past the point its street parts at, or before it; `before` and `over` how far that goes on. */
export type Flare = { by: (far: number) => number; before: number; over: number; /** How far apart it's told, in metres. */ fine: number };
/** How far to each side a kerb's looked at to even it out, in shares of its spread, and how far that's felt before the point and past it. */
const [looked, back, on] = [2.5, 3, 6];
/**
 * A kerb that turns where a street parts in two, evened out as its line is
 * (street-spine.ts): `before` tells where it lies some metres back from the
 * point along the street, `past` out along the one of its ways it goes on
 * in, both as long as they are, `joint` where the two meet and `into` which
 * way the street heads there, and `out` how many units a metre is, less
 * than nothing where out is to the left.
 */
export function flareOf(before: (far: number) => W, past: (far: number) => W, [back1, past1]: readonly [number, number], joint: W, into: W, spread: number, out: number): Flare | undefined {
  const step = spread / 3;
  if (step < 0.3) return undefined;
  const [first, last] = [Math.floor(Math.min(back * spread, back1) / step), Math.floor(Math.min(on * spread, past1) / step)];
  const reach = Math.ceil((looked * spread) / step);
  const places: W[] = [];
  for (let k = -first; k <= last; k++) places.push(k < 0 ? before(-k * step) : k ? past(k * step) : joint);
  // On the inside of a turn those by the point lie past where it's cut: the kerb goes straight on to the first that doesn't.
  for (const [sign, end] of [[1, last], [-1, first]] as const) {
    const ahead = (k: number) => ((places[first + sign * k][0] - joint[0]) * into[0] + (places[first + sign * k][1] - joint[1]) * into[1]) * sign > 0;
    let k = 1;
    while (k < end && !ahead(k)) k++;
    if (k > end) continue;
    const to = places[first + sign * k];
    for (let j = 1; j < k; j++) places[first + sign * j] = [joint[0] + ((to[0] - joint[0]) * j) / k, joint[1] + ((to[1] - joint[1]) * j) / k];
  }
  /** On straight past either end. */
  const place = (i: number): W => {
    const end = i < 0 ? 0 : places.length - 1;
    if (i >= 0 && i <= end) return places[i];
    const [a, b] = [places[end], places[end ? end - 1 : 1]];
    const far = Math.abs(i - end);
    return [a[0] + (a[0] - b[0]) * far, a[1] + (a[1] - b[1]) * far];
  };
  const by = places.map((at, i) => {
    let [x, y, sum] = [0, 0, 0];
    for (let k = -reach; k <= reach; k++) {
      const weight = Math.exp(-((k * step) ** 2) / (2 * spread * spread));
      const one = place(i + k);
      x += (one[0] - at[0]) * weight;
      y += (one[1] - at[1]) * weight;
      sum += weight;
    }
    const [a, b] = [place(i - 1), place(i + 1)];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const aside = (-x * (b[1] - a[1]) + y * (b[0] - a[0])) / length / sum / out;
    // None at either end, where it's its own again.
    const left = Math.min(1, i / Math.max(1, first), (places.length - 1 - i) / Math.max(1, last * 0.6));
    return aside * left * left * (3 - 2 * left);
  });
  /** Where it's moved at all: what's less than that doesn't show. */
  const shows = (one: number) => Math.abs(one) > 0.03;
  const [from, to] = [by.findIndex(shows), by.findLastIndex(shows)];
  if (from < 0) return undefined;
  for (const i of by.keys()) if (i < from - 1 || i > to + 1) by[i] = 0;
  return {
    by: (far) => {
      const t = Math.max(0, Math.min(places.length - 1.001, far / step + first));
      const i = Math.floor(t);
      return by[i] + (by[i + 1] - by[i]) * (t - i);
    },
    fine: step * 1.5,
    before: Math.max(0, first - from + 1) * step,
    over: Math.max(0, to + 1 - first) * step,
  };
}

/** Over how many metres aside, about, a ramp's lane bends out of the road's. */
const ramped = 0.8;
/**
 * How one way of a street that parts in two is led out of the whole: its
 * kerb goes straight on while its line, drawn from the whole one's middle,
 * swings out to its own. `aside` tells how far right of the whole's line it
 * has come some metres out.
 */
export function partingLead(own: readonly number[], joint: readonly number[], length: number, aside: (far: number) => number): Pick<End, "over" | "left"> {
  const swing = swingOf(own, joint);
  if (Math.abs(swing) < 0.3) return { over: leadOver(own, joint, 30) };
  // It bends out with its line over a metre or two aside, not at a corner.
  const share = softly(swing, 0.45);
  const most = Math.min(length, 60);
  let out = 1;
  while (out < most * 0.6 && share(aside(out)) > 0.12) out++;
  const over = Math.min(length, out + 14);
  return { over, left: (far) => share(aside(far)) * (1 - ease((far - out) / (over - out || 1))) };
}
/** How much of a swing is left where what swings out has come some metres aside: all of it at first, none well past it, going from the one to the other over some `bend` metres. */
function softly(swing: number, bend: number) {
  const soft = (metres: number) => bend * Math.log1p(Math.exp(metres / bend));
  const [size, sign] = [Math.abs(swing), Math.sign(swing)];
  return (aside: number) => Math.max(0, Math.min(1, soft(size - aside * sign) / soft(size)));
}
const swingOf = (own: readonly number[], joint: readonly number[]) => (joint[0] + joint[joint.length - 1] - own[0] - own[own.length - 1]) / 2;
/** How far a ramp takes to come out of a fast road's lanes, at most, and by where its line has begun to, in metres. */
export const rampLead = 150;
const swung = 45;
/**
 * The same for a road a fast one parts in: its lanes go straight on in the
 * whole one's while its line swings out to them, and bend with it from
 * there, as they're driven, not at a corner. It may take it longer than the
 * way is, `from` metres out at its end to `to` at its other: then, where
 * there's a next one, it goes on in that (`through`). One whose line turns
 * back is led as it would be from any other, from where it is.
 */
export function rampLeadOf(own: readonly number[], joint: readonly number[], from: number, to: number, aside: (far: number) => number, next: boolean): (Pick<End, "over" | "left"> & { through?: true }) | undefined {
  const whole = leadOver(own, joint, 30, true);
  const plain = from ? undefined : { over: whole };
  const swing = swingOf(own, joint);
  if (Math.abs(swing) < 0.3) return plain;
  const share = softly(swing, ramped);
  const left = (far: number) => Math.max(0, share(aside(far)) * 1.02 - 0.02);
  /** From where it is, as from any other. */
  const given = () => {
    if (!from) return plain;
    const start = left(from);
    const over = Math.max(1, Math.min(to - from, Math.max(10, whole * start)));
    return { over, left: (at: number) => start * (1 - ease(at / over)) };
  };
  let least = 1;
  for (let far = Math.min(from, 2); far <= Math.min(to, rampLead); far += 1) {
    const now = left(far);
    if (now > least + 0.08 || (far > swung && now > 0.8)) return given();
    least = Math.min(least, now);
    if (now === 0) return far > from ? { over: far - from, left: (at) => left(from + at) } : undefined;
  }
  return next && to < rampLead ? { over: to - from, left: (at) => left(from + at), through: true } : given();
}

/**
 * How a road's strips are led from its own width into those of the ways it
 * goes on in. A way too short to come to its own width goes from the one
 * before to the one after.
 */
export function easing(own: readonly number[], length: number, start?: Lead, end?: Lead, rests: readonly Rest[] = []): { shift?: Course["shift"]; zones: Stretch[] } {
  if (!start?.over && !end?.over && !rests.length) return { zones: [] };
  const last = own.length - 1;
  const [a, b]: Lead[] = [start ?? { edges: own, hold: 0, over: 0 }, end ?? { edges: own, hold: 0, over: 0 }];
  // A ramp's comes out of its road's lanes over its own length, whatever the other end takes.
  const ramp = Boolean(a.through || b.through);
  const need = a.hold + (a.through ? 0 : a.over) + b.hold + (b.through ? 0 : b.over);
  const zones: Stretch[] = [];
  /** How much of the start's edges, and of the end's, a place has; the rest its own. */
  let ofStart: (at: number) => number;
  let ofEnd: (at: number) => number;
  /** How far on its way aside at each end it is, by its lean there. */
  let leaning: ((at: number, i: number) => number) | undefined;
  if (need <= length || !start || !end || ramp) {
    const k = Math.min(1, length / (need || 1));
    const [from, to] = [a.hold * k, length - b.hold * k];
    const [fromOver, toOver] = [a.through ? length : a.over * k, b.through ? length : b.over * k];
    if (fromOver) zones.push([from, from + fromOver]);
    if (toOver) zones.push([to - toOver, to]);
    const left = (told: End["left"], far: number, over: number) => (!over || far >= over ? 0 : told && k === 1 ? told(far) : 1 - ease(far / over));
    ofStart = (at) => (a.through ? a.left!(at) : left(a.left, at - from, fromOver));
    ofEnd = (at) => (b.through ? b.left!(length - at) : left(b.left, to - at, toOver));
    const [leanA, leanB] = [fromOver && !a.left ? a.lean : undefined, toOver && !b.left ? b.lean : undefined];
    const leant = (lean: readonly number[] | undefined, i: number, t: number) => (lean && t > 0 && t < 1 ? 1.5 * lean[i] * t * (1 - t) ** 2 : 0);
    if (leanA || leanB) leaning = (at, i) => leant(leanA, i, (at - from) / fromOver) + leant(leanB, i, (to - at) / toOver);
  } else {
    // On its way from the one to the other all along, all but straight: at once, or in and out of it, it's a jog in what's painted across the junction.
    zones.push([0, length]);
    ofEnd = (at) => mix(at / length, ease(at / length), 0.25);
    ofStart = (at) => 1 - ofEnd(at);
  }
  for (const { ahead, over } of rests) zones.push(ahead === 1 ? [0, Math.min(length, over)] : [Math.max(0, length - over), length]);
  const shift = (at: number, offset: number) => {
    // Asked some thousand times for a tile: most have no `rests`.
    const first = ofStart(at);
    const second = ofEnd(at);
    const more = rests.length ? rests.map((rest) => rest.left(rest.ahead === 1 ? at : length - at)) : undefined;
    if (!first && !second && !more?.some(Boolean)) return offset;
    const edge = (i: number) => own[i] + (a.edges[i] - own[i]) * first + (b.edges[i] - own[i]) * second + (more ? rests.reduce((sum, rest, k) => sum + (rest.edges[i] - own[i]) * more[k], 0) : 0) + (leaning ? leaning(at, i) : 0);
    if (offset <= own[0]) return offset + edge(0) - own[0];
    if (offset >= own[last]) return offset + edge(last) - own[last];
    let i = 0;
    while (offset > own[i + 1]) i++;
    return mix(edge(i), edge(i + 1), (offset - own[i]) / (own[i + 1] - own[i] || 1));
  };
  return { shift, zones };
}
