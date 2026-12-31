/**
 * How a planned road goes on from one of its sections into the next. A
 * section says how the road lies where it's cut; between two cuts it goes
 * from the one to the other, on every level at once: the motorway's lanes
 * into its tunnel's tubes, a road on a lid out round the portal into the
 * ramps beside it, a path on beside them all. So each strip of the one is
 * found in the other whatever it runs on, and where the two meet
 * (`meeting`) both are told the same places. What only one of them has ends
 * there: a lane closes, a ramp runs into the road, a road over a lid turns,
 * and grass and paths stop at a rounded corner. In metres, right of the
 * project's line. Pure; street-plan.ts draws with it.
 */
import { type Deck, type Lane, type SectionLayout, carriageCentre, kindInfo, laneOffsets, mainDeck, totalWidth } from "./street";
import { type Carriageway, goingOn, partEdges } from "./street-course";
import { boxWall, deckReach, tubesOf } from "./street-levels";

/** A strip of a planned road's ground; a `gap`: where it parts, of no width to speak of till then; `apart`: what's between a level's tubes. */
export type Strip = Lane & { gap?: true; apart?: true };
/** Strips side by side and where their edges lie: one more than strips. */
export type Row = { strips: Strip[]; edges: number[] };

/** A side of a section taken apart: the road itself, which the project's line runs down the middle of, and the ground it's on or that's over or under it. */
export type Parts = {
  layout: SectionLayout;
  /** All on the ground, from the left. */
  ground: Row;
  /** The road itself, its tubes one row with what's between them. */
  road: Row;
  /** Where the road is among the ground's strips, or the level it runs on instead. */
  on: readonly [from: number, to: number] | Deck;
  /** Levels over the road or under it, each a row. */
  others: { deck: Deck; row: Row }[];
};

const motor = new Set<Lane["kind"]>(["car", "bus"]);
const paved = (lane: Lane) => Boolean(kindInfo[lane.kind].carriageway);
/** What goes on being what it is up to where it stops, rather than close: what grows, and what's walked or cycled on. */
const lasts = new Set<Lane["kind"]>(["walk", "plaza", "platform", "edge", "cycleway", "green", "unknown"]);
/** What parts a road's ways, one as good as another. */
const parting = new Set<Lane["kind"]>(["median", "buffer", "green", "noise"]);
/** What takes up the room there is. */
const gives = (lane: Lane) => lane.kind === "green" || lane.kind === "unknown";

const rowOf = (lanes: readonly Strip[], left: number): Row => ({ strips: [...lanes], edges: [left, ...laneOffsets(lanes, -left).map(({ to }) => to)] });
/** A level's tubes in one row, the rock, the wall or the air between them a strip too. */
function deckRow(deck: Deck, middle: number): Row {
  const tubes = tubesOf(deck);
  const lanes = tubes.flatMap(({ lanes, from }, i): Strip[] => {
    const before = i && tubes[i - 1];
    return [...(before ? [{ kind: "median" as const, width: from - before.from - before.width, apart: true as const }] : []), ...lanes];
  });
  return rowOf(lanes, middle + tubes[0].from);
}

/**
 * Which strips on the ground are the road itself: from its first
 * carriageway to its last, but for a road with several lanes abreast, which
 * roads with fewer run beside, its ramps and the local ones.
 */
export function roadWithin(lanes: readonly Lane[]): [from: number, to: number] {
  const runs: { from: number; to: number; forward: number; backward: number }[] = [];
  for (const [i, lane] of lanes.entries()) {
    if (!paved(lane)) continue;
    const last = runs.at(-1);
    const run = last?.to === i ? last : (runs.push({ from: i, to: i, forward: 0, backward: 0 }), runs[runs.length - 1]);
    run.to = i + 1;
    if (motor.has(lane.kind) && (lane.dir === "forward" || lane.dir === "backward")) run[lane.dir]++;
  }
  if (!runs.length) return [0, lanes.length];
  const most = { forward: Math.max(...runs.map((run) => run.forward)), backward: Math.max(...runs.map((run) => run.backward)) };
  if (Math.max(most.forward, most.backward) < 2) return [runs[0].from, runs[runs.length - 1].to];
  const own = runs.filter((run) => (most.forward && run.forward === most.forward) || (most.backward && run.backward === most.backward));
  return [own[0].from, own[own.length - 1].to];
}

const shouldered = (lanes: readonly Lane[]) => lanes.some(({ kind }) => kind === "shoulder");
/** Whether it's a road for traffic alone, marked and laid out as one: it has shoulders, and no sidewalk or cycle lane by its kerb. */
export function isFast({ lanes, decks }: SectionLayout) {
  const [from, to] = roadWithin(lanes);
  const kerbed = (lane: Lane | undefined) => Boolean(lane && ["walk", "plaza", "platform", "edge", "cycleway"].includes(lane.kind));
  const street = kerbed(lanes[from - 1]) || kerbed(lanes[to]) || lanes.slice(from, to).some(({ kind }) => kind === "cycle" || kind === "parking" || kind === "tram");
  return !street && (shouldered(lanes) || decks.some(({ tubes }) => tubes.some(shouldered)));
}

/** How far to the right of the project's line the ground's middle lies: the line runs down the road itself, on whichever level that is. */
function groundMiddle(layout: SectionLayout) {
  const main = mainDeck(layout);
  if (main) return -(main.offset ?? 0);
  const [from, to] = roadWithin(layout.lanes);
  const width = (lanes: readonly Lane[]) => totalWidth(lanes);
  return totalWidth(layout.lanes) / 2 - width(layout.lanes.slice(0, from)) - width(layout.lanes.slice(from, to)) / 2;
}

/** How far right of the project's line a level's middle lies that isn't the road's own: over or under that, where its section doesn't say. */
const deckMiddle = ({ offset }: Deck, middle: number) => (offset === undefined ? 0 : middle + offset);

/** A side of a section taken apart, its strips where they lie from the project's line. */
export function partsOf(layout: SectionLayout): Parts {
  const middle = groundMiddle(layout);
  const main = mainDeck(layout);
  const ground = rowOf(layout.lanes, middle - totalWidth(layout.lanes) / 2);
  const others = layout.decks.filter((deck) => deck !== main).map((deck) => ({ deck, row: deckRow(deck, deckMiddle(deck, middle)) }));
  if (main) return { layout, ground, road: deckRow(main, 0), on: main, others };
  const [from, to] = roadWithin(layout.lanes);
  return { layout, ground, road: { strips: ground.strips.slice(from, to), edges: ground.edges.slice(from, to + 1) }, on: [from, to], others };
}
const isGround = (on: Parts["on"]): on is readonly [number, number] => Array.isArray(on);
/** The level the road itself runs on, where that's not the ground. */
export const deckOf = ({ on }: Parts): Deck | undefined => (isGround(on) ? undefined : (on as Deck));
export const isUnder = (deck: Deck | undefined) => Boolean(deck && deck.form !== "bridge");

/** A corner where what's beyond a joint is narrower: how much of the ground's side is rounded off, the rest of the way in a straight edge to where what's beyond has its own. */
export type Corner = { by: number; to: number };
/** Lanes that end at a joint in a turn, by their first strip and the one past their last, and what's in the middle of it. */
export type Loop = { from: number; to: number; island?: number };
/** Where one side of a joint lies at it. */
export type Meeting = {
  ground: number[];
  road: number[];
  others: number[][];
  left?: Corner;
  right?: Corner;
  loops: Loop[];
  /** The strips on the ground that part from the one before them there. */
  parting?: number[];
  /** Which way each edge on the ground is on its way as it goes over the joint, for it to go through in one curve: how far aside it goes on, away from the joint; none where it's in place by then. */
  lean: Map<number, number>;
  /** The same of the road's own, where it's off the ground on both sides. */
  roadLean: Map<number, number>;
  /** How far aside the most of either side goes to the other, for both to take as long over it. */
  aside: number;
};

/** How large a corner is rounded, and how much broader what goes on may be for it to come in with no corner, in metres. */
const [broad, tapers] = [12, 5];
/** What's this much broader than what's beyond, in metres, has a corner. */
const least = 0.3;

const carriageway = ({ strips, edges }: Row): Carriageway => ({ strips: strips.map((lane) => ({ lane })), edges });
const mean = (a: number, b: number) => (a + b) / 2;
/** Which strips of one row go on in which of another, of those that `may`. */
function pairsOf(a: Row, b: Row, may: (i: number, j: number) => boolean = () => true): [number, number][] {
  const whole = ({ strips, edges }: Row) => {
    const kept = strips.flatMap((strip, i) => (strip.gap ? [] : [i]));
    return { kept, way: { strips: kept.map((i) => ({ lane: strips[i] })), edges: [edges[0], ...kept.map((i) => edges[i + 1])] } };
  };
  const [one, other] = [whole(a), whole(b)];
  // What moves along it before what lies between.
  const weight = ({ kind }: Lane) => (kindInfo[kind].directed || kind === "walk" ? 3 : 1);
  return goingOn(one.way, other.way, (i, j) => (may(one.kept[i], other.kept[j]) ? weight(one.way.strips[i].lane) : 0)).map(([i, j]) => [one.kept[i], other.kept[j]]);
}
/** The same of two roads, whatever parts their lanes: a median, grass, the rock between two tubes. */
const acrossRoads = (a: Row, b: Row) => {
  const plain = ({ strips, edges }: Row): Row => ({ edges, strips: strips.map((lane) => (parting.has(lane.kind) ? { kind: "median", width: lane.width } : lane)) });
  return pairsOf(plain(a), plain(b));
};
/**
 * How wide each strip of two rows is where they meet, by the pairs that go
 * on in each other: those as wide as they are on average; what lies between
 * two of them on both sides, but isn't alike, in the room the two have on
 * average, one taking the other's place; what only one has, closed up.
 */
function widthsAt(a: readonly { lane: Strip; width: number }[], b: readonly { lane: Strip; width: number }[], pairs: readonly (readonly [number, number])[], swaps: (lanes: readonly Strip[]) => boolean): [number[], number[]] {
  const out: [number[], number[]] = [a.map(() => 0), b.map(() => 0)];
  let [i, j] = [0, 0];
  for (const [p, q] of [...pairs, [a.length, b.length] as const]) {
    const between = [a.slice(i, p), b.slice(j, q)] as const;
    const [wideA, wideB] = between.map((some) => some.reduce((sum, { width }) => sum + width, 0));
    if (wideA && wideB && between.every((some) => swaps(some.map(({ lane }) => lane)))) {
      for (let k = i; k < p; k++) out[0][k] = (a[k].width / wideA) * mean(wideA, wideB);
      for (let k = j; k < q; k++) out[1][k] = (b[k].width / wideB) * mean(wideA, wideB);
    }
    if (p < a.length) out[0][p] = out[1][q] = mean(a[p].width, b[q].width);
    [i, j] = [p + 1, q + 1];
  }
  return out;
}
/** Where two roads' strips lie as each comes half way to the other, all of it where the lanes that go on are. */
function halfway(a: Row, b: Row): [a: number[], b: number[], pairs: [number, number][]] {
  const pairs = acrossRoads(a, b);
  const told = ({ strips, edges }: Row) => strips.map((lane, i) => ({ lane, width: edges[i + 1] - edges[i] }));
  const middle = ({ edges }: Row, i = 0, j = edges.length - 1) => (edges[i] + edges[j]) / 2;
  const [ofA, ofB] = widthsAt(told(a), told(b), pairs, () => true).map((widths) => {
    let at = 0;
    return [0, ...widths.map((width) => (at += width))];
  });
  const lanes = pairs.filter(([i]) => paved(a.strips[i]));
  const by = lanes.length
    ? lanes.reduce((sum, [i, j]) => sum + mean(middle(a, i, i + 1), middle(b, j, j + 1)) - middle({ strips: [], edges: ofA }, i, i + 1), 0) / lanes.length
    : mean(middle(a), middle(b)) - ofA[ofA.length - 1] / 2;
  return [ofA.map((edge) => edge + by), ofB.map((edge) => edge + by), pairs];
}
/** How an edge both sides have leans over a joint: as far as the one that goes the least aside goes on, where it's the same way through; a pinch or a bulge is in place there. */
function lean(leans: readonly [Map<number, number>, Map<number, number>], [i, j]: readonly [number, number], [ownA, ownB]: readonly [number, number], at: number) {
  const [toA, toB] = [ownA - at, ownB - at];
  const most = toA * toB < 0 ? Math.min(Math.abs(toA), Math.abs(toB)) : 0;
  leans[0].set(i, most * Math.sign(toA));
  leans[1].set(j, most * Math.sign(toB));
}
/**
 * Where a row's edges lie as it goes into another just where that lies:
 * each strip that goes on on its own there, the lanes' edges first, what's
 * between them taking up what's left, and one that doesn't closed up.
 */
function into(own: Row, next: Row): number[] {
  const pairs = new Map(acrossRoads(own, next));
  const last = own.strips.length;
  const span = [next.edges[0], next.edges[next.edges.length - 1]];
  if (!pairs.size) return own.edges.map((edge) => span[0] + ((edge - own.edges[0]) / (own.edges[last] - own.edges[0] || 1)) * (span[1] - span[0]));
  const lane = (i: number) => motor.has(own.strips[i].kind);
  let at = span[0];
  return own.edges.map((_, i) => {
    if (!i || i === last) return i ? span[1] : span[0];
    const [before, after] = [pairs.get(i - 1), pairs.get(i)];
    const [from, to] = [before === undefined ? undefined : next.edges[before + 1], after === undefined ? undefined : next.edges[after]];
    const told = from === undefined ? to : to === undefined || (lane(i - 1) && !lane(i)) ? from : lane(i) && !lane(i - 1) ? to : mean(from, to);
    // One that closes does so by the lane after it.
    return (at = Math.max(at, told ?? at));
  });
}

/** A strip told outward from the road, to either side of it. */
type Out = { lane: Strip; index: number; width: number; outer: number };
/** Strips from one place in a row out to its left or right edge. */
function outward({ strips, edges }: Row, first: number, side: 1 | -1): Out[] {
  const out: Out[] = [];
  for (let i = first; i >= 0 && i < strips.length; i += side) out.push({ lane: strips[i], index: i, width: edges[i + 1] - edges[i], outer: side * edges[side === 1 ? i + 1 : i] });
  return out;
}
/**
 * Lays two sides' strips outward from the road's edge there, `at`: those
 * that go on in each other in one place, as wide as the two are on average,
 * what grows taking up what room is left; one that's in but one of them
 * closed up. Past the last that goes on, what lasts keeps its place. With
 * `parted`, the road lies between them (a portal), and what's next to the
 * first side's road stays there.
 */
function sideBySide(a: readonly Out[], b: readonly Out[], pairs: readonly (readonly [number, number])[], from: number, parted: boolean) {
  const [outA, outB] = [new Map<number, number>(), new Map<number, number>()];
  let [atA, atB] = [from, from];
  /** Where the second's first strip begins. */
  let inner = from;
  let [i, j] = [0, 0];
  // A path may take a lawn's place, but a ramp that ends runs into the road.
  const [widthsA, widthsB] = widthsAt(a, b, pairs, (lanes) => !parted && !lanes.some(paved));
  for (const [k, [p, q]] of pairs.entries()) {
    atB = atA;
    for (; i < p; i++) outA.set(a[i].index, (atA += parted && !k && !paved(a[i].lane) ? a[i].width : widthsA[i]));
    if (parted) atB = atA;
    if (!k) inner = atA;
    for (; j < q; j++) outB.set(b[j].index, (atB += widthsB[j]));
    const width = mean(a[p].width, b[q].width);
    const grows = gives(a[p].lane) && gives(b[q].lane);
    /** As far out as it's told, with some of it left. */
    const reach = (outer: number) => Math.max(atA + Math.min(1, width), outer);
    // The outermost by a portal ends where each has its own: the lid's a plate of its own.
    if (grows && parted && k === pairs.length - 1) [atA, atB] = [reach(a[p].outer), reach(b[q].outer)];
    else atA = atB = grows ? reach(mean(a[p].outer, b[q].outer)) : atA + width;
    outA.set(a[p].index, atA);
    outB.set(b[q].index, atB);
    [i, j] = [p + 1, q + 1];
  }
  const rest = (all: readonly Out[], start: number, at: number, out: Map<number, number>, keeps: boolean) => {
    let edge = at;
    for (const { lane, index, width, outer } of all.slice(start)) {
      if (gives(lane)) edge = Math.max(edge + Math.min(1, width), outer);
      else if (keeps || lasts.has(lane.kind)) edge += width;
      out.set(index, edge);
    }
    return edge;
  };
  return { a: outA, b: outB, inner, ends: [rest(a, i, atA, outA, false), rest(b, j, atB, outB, parted)] as const };
}

/** The runs of lanes among some strips that go on in nothing, each to end in a turn: two ways with something between them are one. */
function loopsIn({ strips }: Row, from: number, to: number, goesOn: (index: number) => boolean): Loop[] {
  const alone = (i: number): boolean => (strips[i]?.gap ? i > from && alone(i - 1) && i + 1 < to && alone(i + 1) : paved(strips[i]) && !goesOn(i));
  const runs: Loop[] = [];
  for (let i = from; i < to; i++) {
    if (!alone(i)) continue;
    const last = runs.at(-1);
    if (last?.to === i) last.to = i + 1;
    else runs.push({ from: i, to: i + 1 });
  }
  const way = ({ from, to }: Loop) => new Set(strips.slice(from, to).flatMap((lane) => (motor.has(lane.kind) && lane.dir ? [lane.dir] : [])));
  const out: Loop[] = [];
  for (const run of runs) {
    const last = out.at(-1);
    // One way out and the other back, round what's between them.
    if (last && last.island === undefined && run.from === last.to + 1 && way(last).size === 1 && way(run).size === 1 && [...way(last)][0] !== [...way(run)][0]) {
      last.island = last.to;
      last.to = run.to;
    } else out.push({ ...run });
  }
  return out.filter((run) => way(run).size > 0);
}

const own = ({ ground, road, others }: Parts): Meeting => ({ ground: [...ground.edges], road: [...road.edges], others: others.map(({ row }) => [...row.edges]), loops: [], lean: new Map(), roadLean: new Map(), aside: 0 });
/** The most any edge of a row is moved. */
export const asideOf = (own: readonly number[], there: readonly number[]) => Math.max(0, ...own.map((edge, i) => Math.abs(edge - there[i])));
const corner = (outer: number, to: number, most: number): Corner | undefined => (outer - to > least ? { by: Math.min(outer - to, most), to } : undefined);
/** How far out the road reaches on a side, its lid's walls with it. */
const roadSide = (parts: Parts, edges: readonly number[], side: 1 | -1) => (side === 1 ? edges[edges.length - 1] : -edges[0]) + (deckOf(parts)?.form === "box" ? boxWall : 0);

const whole = (parts: Parts): Parts => ({ ...parts, on: [0, parts.ground.strips.length], road: parts.ground });
/** A road on the ground with what's beside it that goes on with it in a tunnel or over a bridge: a path there is the road's. */
function withPaths(a: Parts, b: Parts): Parts {
  if (!isGround(a.on) || isGround(b.on) || b.ground.strips.length) return a;
  const [from, to] = a.on;
  const goes = acrossRoads(a.ground, b.road).flatMap(([i]) => (lasts.has(a.ground.strips[i].kind) && !gives(a.ground.strips[i]) ? [i] : []));
  const on = [Math.min(from, ...goes), Math.max(to, ...goes.map((i) => i + 1))] as const;
  return { ...a, on, road: { strips: a.ground.strips.slice(...on), edges: a.ground.edges.slice(on[0], on[1] + 1) } };
}

/** Where a road and what it goes on in lie as they meet, the one seen from each side; `next` none where the plan ends, or doesn't say. */
export function meeting(a: Parts, b: Parts | undefined): [Meeting, Meeting | undefined] {
  if (!b) {
    const ofA = own(a);
    alone(a, ofA, undefined);
    return [ofA, undefined];
  }
  [a, b] = [withPaths(a, b), withPaths(b, a)];
  // One without a carriageway is the other's all across.
  if (isGround(a.on) && isGround(b.on) && ![a, b].every(({ road }) => road.strips.some(paved))) [a, b] = [whole(a), whole(b)];
  const [ofA, ofB] = [own(a), own(b)];
  const [onA, onB] = [deckOf(a), deckOf(b)];

  // The road itself. Its lanes run straight on into a tunnel or onto a
  // bridge, which stay as they are; else each comes half way to the other.
  if (Boolean(onA) === Boolean(onB)) {
    let pairs;
    [ofA.road, ofB.road, pairs] = halfway(a.road, b.road);
    for (const [i, j] of pairs) for (const k of [0, 1]) lean([ofA.roadLean, ofB.roadLean], [i + k, j + k], [a.road.edges[i + k], b.road.edges[j + k]], ofA.road[i + k]);
  } else if (onB) ofA.road = into(a.road, b.road);
  else ofB.road = into(b.road, a.road);

  // What's over or under it on both sides.
  for (const [i, { deck, row }] of a.others.entries()) {
    const j = b.others.findIndex((other) => isUnder(other.deck) === isUnder(deck));
    if (j < 0) continue;
    [ofA.others[i], ofB.others[j]] = halfway(row, b.others[j].row);
  }

  if (isGround(a.on) && isGround(b.on)) beside(a, ofA, b, ofB);
  else if (isGround(a.on) && b.ground.strips.length) round(a, ofA, b, ofB);
  else if (isGround(b.on) && a.ground.strips.length) round(b, ofB, a, ofA);
  else if (a.ground.strips.length && b.ground.strips.length) {
    let pairs;
    [ofA.ground, ofB.ground, pairs] = halfway(a.ground, b.ground);
    for (const [i, j] of pairs) for (const k of [0, 1]) lean([ofA.lean, ofB.lean], [i + k, j + k], [a.ground.edges[i + k], b.ground.edges[j + k]], ofA.ground[i + k]);
  } else {
    alone(a, ofA, b);
    alone(b, ofB, a);
  }
  // Going straight through, both sides are the same curve.
  if (ofA.lean.size) ofA.aside = ofB.aside = Math.max(asideOf(a.ground.edges, ofA.ground), asideOf(b.ground.edges, ofB.ground));
  else if (onA && onB) ofA.aside = ofB.aside = Math.max(asideOf(a.road.edges, ofA.road), asideOf(b.road.edges, ofB.road));
  return [ofA, ofB];
}

/** Two on the ground both: the roads in one, and what's to each side of them. */
function beside(a: Parts, ofA: Meeting, b: Parts, ofB: Meeting) {
  const [[a0, a1], [b0, b1]] = [a.on, b.on] as [[number, number], [number, number]];
  ofA.ground.splice(a0, a1 - a0 + 1, ...ofA.road);
  ofB.ground.splice(b0, b1 - b0 + 1, ...ofB.road);
  // The road's own edges are the ground's.
  for (const [i, by] of ofA.roadLean) ofA.lean.set(a0 + i, by);
  for (const [j, by] of ofB.roadLean) ofB.lean.set(b0 + j, by);
  for (const side of [-1, 1] as const) {
    const [outA, outB] = [outward(a.ground, side === 1 ? a1 : a0 - 1, side), outward(b.ground, side === 1 ? b1 : b0 - 1, side)];
    const edge = side === 1 ? ofA.road[ofA.road.length - 1] : -ofA.road[0];
    const pairs = across(outA, outB, side);
    const laid = sideBySide(outA, outB, pairs, edge, false);
    const key = side === 1 ? "right" : "left";
    const [endA, endB] = laid.ends;
    for (const [of, own, end, other] of [
      [ofA, laid.a, endA, endB],
      [ofB, laid.b, endB, endA],
    ] as const) {
      // A little more than what's beyond comes in to it; much more has a corner.
      if (end - other > tapers) of[key] = corner(end, other, broad);
      else if (end > other) for (const [index, at] of own) own.set(index, Math.min(at, other));
      set(of.ground, own, side);
    }
    const far = side === 1 ? 1 : 0;
    for (const [p, q] of pairs) {
      const [i, j] = [outA[p].index + far, outB[q].index + far];
      lean([ofA.lean, ofB.lean], [i, j], [a.ground.edges[i], b.ground.edges[j]], ofA.ground[i]);
    }
  }
}
/** Pairs of strips told outward that go on in each other. */
function across(a: readonly Out[], b: readonly Out[], side: 1 | -1) {
  const row = (all: readonly Out[]): Row => {
    const some = side === 1 ? all : [...all].reverse();
    return { strips: some.map(({ lane }) => lane), edges: some.length ? [side === 1 ? some[0].outer - some[0].width : -some[0].outer, ...some.map(({ outer, width }) => (side === 1 ? outer : width - outer))] : [0] };
  };
  const pairs = pairsOf(row(a), row(b));
  return side === 1 ? pairs : pairs.map(([i, j]): [number, number] => [a.length - 1 - i, b.length - 1 - j]).reverse();
}
/** Outer edges put in place among a row's. */
function set(edges: number[], outer: ReadonlyMap<number, number>, side: 1 | -1) {
  for (const [index, at] of outer) edges[side === 1 ? index + 1 : index] = side * at;
}

/**
 * A road on the ground, `a`, that goes on under or over what `b` has on the
 * ground: what's beside the road goes on to either side of the portal, what
 * runs on a bridge over it goes on between those, and between them all lies
 * the ground over the portal.
 */
function round(a: Parts, ofA: Meeting, b: Parts, ofB: Meeting) {
  const [a0, a1] = a.on as [number, number];
  ofA.ground.splice(a0, a1 - a0 + 1, ...ofA.road);
  const over = isUnder(deckOf(b)) ? a.others.find(({ deck }) => !isUnder(deck)) : undefined;
  const count = b.ground.strips.length;
  // All that may go on over there, in one row.
  const spots: { of: "left" | "over" | "right"; index: number }[] = [
    ...Array.from({ length: a0 }, (_, index) => ({ of: "left" as const, index })),
    ...(over?.row.strips ?? []).map((_, index) => ({ of: "over" as const, index })),
    ...Array.from({ length: a.ground.strips.length - a1 }, (_, i) => ({ of: "right" as const, index: a1 + i })),
  ];
  const lanes = spots.map(({ of, index }) => (of === "over" ? over!.row.strips[index] : a.ground.strips[index]));
  /** A path or a lawn goes on on its own side of the road; lanes part wherever they lie. */
  const sameSide = (i: number, j: number) => {
    const middle = (b.ground.edges[j] + b.ground.edges[j + 1]) / 2;
    return paved(lanes[i]) || spots[i].of === "over" || spots[i].of === (middle < 0 ? "left" : "right");
  };
  const pairs = pairsOf(rowOf(lanes, -totalWidth(lanes) / 2), b.ground, sameSide).map(([i, j]) => ({ ...spots[i], j }));
  const goes = new Set(pairs.map(({ j }) => j));
  const [lefts, overs, rights] = (["left", "over", "right"] as const).map((of) => pairs.filter((pair) => pair.of === of));
  /** Lanes that go on in nothing, side by side with one that does, close up to it. */
  const spread = (from: number, step: 1 | -1) => {
    let i = from;
    while (b.ground.strips[i + step] && paved(b.ground.strips[i + step]) && !goes.has(i + step)) i += step;
    return i;
  };
  const closed = new Set<number>();
  const upTo = (from: number, step: 1 | -1) => {
    const to = paved(b.ground.strips[from]) ? spread(from, step) : from;
    for (let i = from; i !== to; i += step) closed.add(i + step);
    return to;
  };
  /** The last strip on the left that goes round there, and the first on the right: past the ends where none does. */
  const p = lefts.length ? upTo(lefts[lefts.length - 1].j, 1) : -1;
  const q = rights.length ? upTo(rights[0].j, -1) : count;
  let [start, end] = [b.ground.edges[0], b.ground.edges[count]];
  ofB.loops = loopsIn(b.ground, 0, count, (i) => goes.has(i) || closed.has(i));
  /** The outermost there turns back before the joint. */
  const turns = (index: number) => ofB.loops.some(({ from, to }) => index >= from && index < to);
  for (const side of [-1, 1] as const) {
    const outA = outward(a.ground, side === 1 ? a1 : a0 - 1, side);
    const outB = side === 1 ? outward(b.ground, q, side) : outward(b.ground, p, side);
    const own = side === 1 ? rights : lefts;
    const told = own.map(({ index, j }): [number, number] => [outA.findIndex((one) => one.index === index), outB.findIndex((one) => one.index === j)]).sort((x, y) => x[0] - y[0]);
    const edge = roadSide(b, ofB.road, side);
    const laid = sideBySide(outA, outB, told, edge, true);
    set(ofA.ground, laid.a, side);
    set(ofB.ground, laid.b, side);
    const outerB = turns(side === 1 ? count - 1 : 0) ? edge : outB.length ? laid.ends[1] : Math.max(edge, side * b.ground.edges[side === 1 ? count : 0]);
    // What grows reaches in over the portal, as far as it did.
    if (outB.length && !gives(outB[0].lane)) {
      if (side === 1) ofB.ground[q] = end = laid.inner;
      else ofB.ground[p + 1] = start = -laid.inner;
    }
    const key = side === 1 ? "right" : "left";
    ofA[key] = corner(laid.ends[0], outerB, broad);
    ofB[key] = corner(outerB, laid.ends[0], broad);
  }
  // Between them: what goes on over the bridge there, and else the ground over the portal.
  ofB.parting = [];
  if (!overs.length && p >= 0 && q === p + 1 && q < count) ofB.parting.push(q);
  if (overs.length && over) {
    const [first, last] = [upTo(overs[0].j, -1), upTo(overs[overs.length - 1].j, 1)];
    if (p >= 0 && first === p + 1) ofB.parting.push(first);
    if (q < count && last === q - 1) ofB.parting.push(q);
    const edges = ofA.others[a.others.indexOf(over)];
    const at = new Map(overs.map(({ index, j }) => [j, index]));
    let edge = edges[overs[0].index];
    for (let j = first; j <= last; j++) {
      ofB.ground[j] = edge;
      const on = at.get(j);
      if (on !== undefined) edge = edges[on + 1];
      ofB.ground[j + 1] = edge;
    }
  }
  for (let j = p + 1; j <= q; j++) ofB.ground[j] = Math.max(start, Math.min(end, ofB.ground[j]));
  for (let j = p + 2; j < q; j++) ofB.ground[j] = Math.max(ofB.ground[j - 1], ofB.ground[j]);
}

/** One that goes on in nothing on the ground: all of it, or all but the road itself, ends there. */
function alone(a: Parts, ofA: Meeting, next: Parts | undefined) {
  const count = a.ground.strips.length;
  if (!count) return;
  if (!isGround(a.on)) {
    ofA.loops = loopsIn(a.ground, 0, count, () => false);
    for (const [key, side] of [["left", -1], ["right", 1]] as const) {
      const last = side === 1 ? count : 0;
      if (!ofA.loops.some(({ from, to }) => from === last || to === last)) ofA[key] = corner(side * a.ground.edges[last], roadSide(a, ofA.road, side), broad);
    }
    return;
  }
  const [a0, a1] = a.on;
  ofA.ground.splice(a0, a1 - a0 + 1, ...ofA.road);
  for (const side of [-1, 1] as const) {
    const out = outward(a.ground, side === 1 ? a1 : a0 - 1, side);
    if (!next) {
      // Where the plan ends a street goes on in today's, and so does what runs beside a road; the rest is the plan's.
      if (isFast(a.layout) && out.length && !out.some(({ lane }) => paved(lane))) ofA[side === 1 ? "right" : "left"] = corner(out[out.length - 1].outer, side * a.road.edges[side === 1 ? a.road.edges.length - 1 : 0], broad);
      continue;
    }
    const edge = roadSide(next, ofA.road, side);
    const laid = sideBySide(out, [], [], edge, true);
    set(ofA.ground, laid.a, side);
    ofA[side === 1 ? "right" : "left"] = corner(laid.ends[0], edge, broad);
  }
}

/** As good as none, but enough to tell one side of it from the other. */
const gapWidth = 0.002;
/** Where a strip of the ground parts at one of its ends, the one before it and it going on to either side: the row with a gap there, which has no width of its own. */
export function withGaps(parts: Parts, ends: readonly (Parts | undefined)[]): Parts {
  if (isGround(parts.on) || !parts.ground.strips.length) return parts;
  const at = new Set(ends.flatMap((next) => (next && meeting(parts, next)[0].parting) ?? []));
  if (!at.size) return parts;
  const lanes = parts.ground.strips.flatMap((lane, i): Strip[] => (at.has(i) ? [{ kind: "green", width: gapWidth, gap: true }, lane] : [lane]));
  return { ...parts, ground: rowOf(lanes, parts.ground.edges[0]) };
}

/** How far to each side of the project's line a layout reaches, on all its levels, in metres. */
export function layoutReach(layout: SectionLayout): [left: number, right: number] {
  const middle = groundMiddle(layout);
  const half = totalWidth(layout.lanes) / 2;
  const main = mainDeck(layout);
  const spans = [
    ...(half ? [[middle - half, middle + half]] : []),
    ...layout.decks.map((deck) => {
      const at = deck === main ? 0 : deckMiddle(deck, middle);
      return [at - deckReach(deck), at + deckReach(deck)];
    }),
  ];
  return [Math.min(...spans.map(([from]) => from)), Math.max(...spans.map(([, to]) => to))];
}
/** The same of its ground alone; none where it's all under the ground or over it. */
export function groundReach(layout: SectionLayout): [left: number, right: number] | undefined {
  const [middle, half] = [groundMiddle(layout), totalWidth(layout.lanes) / 2];
  return half ? [middle - half, middle + half] : undefined;
}
/** Where another road's strips lie beside the road's own, its carriageway's middle on its line. */
export const armEdges = (row: Row, lanes: readonly Lane[]) => partEdges(carriageway(row), carriageway(rowOf(lanes, -carriageCentre(lanes))));
