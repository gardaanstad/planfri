/**
 * Where streets meet and lie beside each other: the ways that share a
 * point, so a street's lines and bays stop where another crosses it and its
 * corners are rounded as kerbs are; a street that goes on from one way into
 * the next drawn as one, its kerbs led smoothly from the one's width to the
 * other's (`course`); and the kerbs near a place, so a sidewalk drawn beside
 * its street reaches it. Over every way read so far
 * (components/street-ways.ts), as they come tile by tile, less what a plan
 * takes the place of (`hide`). Pure, as street-geometry.ts, which draws from
 * it, is.
 */
import { onewayOf } from "./osm-lanes";
import { type KerbLine, cornerBeyond, cornerRadius, cornersOf, crossingShare } from "./street-corners";
import { laneOffsets, totalWidth } from "./street";
import { type End, carriagewayOf, drawnEdges, drawnLead, laidLead, easing, flareOf, goingOn, halfEdges, jointEdges, laneCount, lasting, leadOver, ontoEdges, onwardEdges, partingLead, rampLead, rampLeadOf, runsOn, splitEdges, type Flare, type Rest } from "./street-course";
import { type Box, type Course, type Turn, edgesAlong, raised } from "./street-draw";
import type { StreetLine } from "./street-geometry";
import { type Apart, type Moved, apartAlong, between, movedOut } from "./street-median";
import { type Spine, type Ties, spineOf } from "./street-spine";
import { type EdgeCuts, type Fan, type Gore, type Out, fanOf, footOn, goreOf, noCuts } from "./street-ramps";
import { type GroundLine, type Run, type Stretch, type W, cutWays, heading, curved, lengthOf, nearest, outside, placeAt, rightOf, slice, smoothed, stretchesWhere } from "./street-line";

/** What of a street's one side is left clear: its coloured strips, the lines along them, and parking; and where a slip road joins it there, its edge line dashed. */
export type SideGaps = { strips: readonly Stretch[]; lines: readonly Stretch[]; bays: readonly Stretch[]; joins: readonly Stretch[] };
/** The stretches along a street left clear, by what of it stops there. */
export type Gaps = {
  /** Raised strips and trees: none of OpenStreetMap's (its asphalt lies over them), a plan's where a street crosses it. */
  ground: readonly Stretch[];
  /** The same for one side's alone: a bridge's sidewalks at its foot. */
  feet?: { left: readonly Stretch[]; right: readonly Stretch[] };
  /** Coloured lanes, lines and arrows; with `left` and `right`, those down its middle alone. */
  paint: readonly Stretch[];
  /** Parking: a car's length short of a junction, and clear of driveways. */
  bays: readonly Stretch[];
  /** Each side's own, where they differ: a side street breaks only the strips on its side. */
  left?: SideGaps;
  right?: SideGaps;
  /** Under the stripes of its crossings. */
  zebras?: readonly Stretch[];
  /** Where a lane alone stops, by its place among the street's: a bus lane that ends at a junction. */
  stops?: ReadonlyMap<number, readonly Stretch[]>;
  /** What of a fast road's edges is another's where roads part from it. */
  cuts?: EdgeCuts;
  /** The lines right of its lanes, by their place among the street's strips, that part one for leaving or coming in on from the others. */
  marks?: ReadonlyMap<number, LaneMark>;
};
/** Where a line between two lanes is whole, and where it's broad and dashed. */
export type LaneMark = { solid: Stretch[]; broad: Stretch[] };
const noGaps: Gaps = { ground: [], paint: [], bays: [] };

/** A corner between two streets: the asphalt it adds, as a fan from its first point, and the edge of it a kerb runs along. */
export type Corner = { layer: number; asphalt: W[]; kerb?: W[]; perMetre: number; /** By a driveway, on the ground. */ minor: boolean };

/** A street leaving a junction one way, its kerbs measured outward from the junction. */
export type Arm = {
  line: StreetLine;
  /** Along the way it's drawn (1) or against it, and how far along it the junction is. */
  ahead: 1 | -1;
  at: number;
  /** The line ends here. */
  ends: boolean;
  dir: W;
  /** Its direction on the map, in radians, clockwise. */
  angle: number;
  /** Metres from its line to the kerb on each side, as it leaves. */
  left: number;
  right: number;
  /** How far it goes on straight, in metres. */
  straight: number;
};
type Spot = { line: StreetLine; index: number };
/** An end of a way with no carriageway, and its way from there. */
type Foot = { line: StreetLine; index: number; dir: W };
/** A roundabout's island, as `StreetNet.islandOf` tells it. */
export type Island = { at: W; first: StreetLine; edge: (inset: number) => W[]; reach: number; layer: number; /** The layer of the lowest road that goes through it, at whatever height; none where none does. */ through: () => number | undefined };
/** The ways through a point: their arms, clockwise, and each that goes on in another as one street. */
export type Meeting = {
  arms: Arm[];
  /** Two ways of one street, end to end. */
  on: Map<Arm, Arm>;
  /** A street's way in two, one each way: each half's outer kerb follows on from the street's; or a road a fast one parts in, with how many lanes of the others lie to each side of it, going out, and of the whole's how many end in it (`spare`). */
  halves: Map<Arm, { whole: Arm; outer: "left" | "right"; beside?: { left: number; right: number; spare?: number } }>;
  fan?: Fan;
};
/** The grid roads are found by, some 40 m a cell in Norway. */
const cells = 2 ** 11;
/** How far from its line a road's kerb lies, at most, in world pixels: some 16 m in Norway. A road at a place may have its line in the next cell. */
const halfRoad = 0.4 / cells;
/** The same in metres. */
const farKerb = 16;
const cellKey = (x: number, y: number) => x * 2 ** 20 + y;
/** A point as one number, by its whole millionths of a degree, as OpenStreetMap's come: no two within 60 degrees of each other have the same. */
type Key = number;
const keyOf = (point: readonly [number, number]): Key => Math.round(point[0] * 1e6) * 2 ** 26 + Math.round(point[1] * 1e6);

/** How far apart two ways of a street lie, at most, with nothing but a line between them, in metres. */
const hairline = 0.9;
/** Over how many metres to each side, about, a road's line is evened out: a street's, a driveway's, and one's driven fast. */
const [streetSpread, driveSpread, fastSpread] = [3, 1.6, 9];
/** How much more it's evened out for each metre from a way that's less so. */
const easy = 0.3;
/** The same for one of a street's two ways round a traffic island by a junction or a crossing, and how long such a one is at most: evened out as the rest, the island they bend round would be gone. */
const [roundIsland, shortWay] = [1.4, 40];
/** How far apart a fast road's two ways lie, at most, with a median between them that's told of, in metres. */
const broadMedian = 14;
/** The shortest median there is, in metres. */
const shortMedian = 20;
/** The least room between a fast road's two ways for a rail, in metres. */
const railRoom = 0.7;
/** How long a fast road is at least for a rail along it, unless it's a piece of a longer one, in metres. */
const shortest = 30;
/** How far in from the kerb a tree stands at least to stand in an island, with room for a lane between, in metres: nearer, it stands on the sidewalk. */
const islandRoom = 3.6;
/** How much of the way to a junction its corners take, in metres. */
const mouthCorner = 5;
/** How far apart two junctions lie for the streets of the one to have corners with the other's, in metres. */
const blockReach = 32;
/** How far out along its arms a junction's corners look, in metres. */
const kerbReach = 90;
const ranks = ["service", "living_street", "residential", "unclassified", "tertiary", "secondary", "primary", "trunk", "motorway"];
/** How much of a road it is, a driveway least; a street for buses is one, however it's tagged. */
const rank = ({ tags, minor }: StreetLine) => (minor ? 0 : Math.max(ranks.indexOf((tags.highway ?? "").replace("_link", "")), 2));
/** A crossing's stripes and the clear asphalt either side of them, in metres from its middle along the street. */
const zebraReach = 2.1;
/** How near a junction's mouth a crossing lies to be at it, in metres. */
const crossingNear = 9;
/** Over how many metres the median between a road's two ways opens from where they part before there's a rail down it. */
const opens = 22;
/** The shortest stretch of a line or a lane that's painted between two gaps in it, in metres. */
const scrap = 5;
/** How far short of the street it comes down to a bridge's sidewalk stops, in metres: about where the corner between the two begins. */
const footing = 1.8;
/** The shortest coloured lane there is by itself, in metres. */
const shortLane = 8;
/** Half the width of a cycleway's way over a street, and a little clear of it, in metres. */
const rideReach = 1.9;
/** How near an end of a planned street a side street's mouth may be for its coloured lanes to stop there already, in metres. */
const soonEnds = 30;
/** How long a bit of today's street by a plan's end may be for its coloured lanes to go, in metres. */
const leftBefore = 45;
/** How far to each side of where two ways join their widths are evened out, in metres. */
const blend = 15;
const isMarkedCrossing = ({ tags }: StreetLine) =>
  (tags.footway === "crossing" || tags.cycleway === "crossing") && ["marked", "zebra", "uncontrolled", "traffic_signals", "controlled"].includes(tags.crossing ?? "");

/** The largest roundabout a planned street may begin in, from its middle, in metres. */
const ringReach = 45;
export class StreetNet {
  private roads = new Map<number, StreetLine>();
  private known = new Set<number>();
  private spots = new Map<Key, Spot[]>();
  private grid = new Map<number, Spot[]>();
  /** Points of marked crossings. */
  private zebras = new Set<Key>();
  /** Points of cycleways of their own, with the ways each leaves there. */
  private rides = new Map<Key, W[]>();
  /** Ends of ways with no carriageway, by point. */
  private feet = new Map<Key, Foot[]>();
  /** Points of pedestrian streets, with how each lies there. */
  private walks = new Map<Key, { dir: W; half: number }>();
  private hidden = new Map<number, readonly Stretch[]>();
  /** Worked out from the ways as they are; gone as any come. */
  private meetings = new Map<Key, Meeting>();
  private courses = new Map<StreetLine, { run: Run; course?: Course }>();
  private sidewalks = new Map<StreetLine, { run: Run; course: Course }>();
  /** Roads a sidewalk drawn beside them has been led to the kerb of. */
  private walked = new Set<StreetLine>();
  private kerbs = new Map<StreetLine, { left: Run; right: Run }>();
  private kept = new Map<StreetLine, { drawn?: object; beds?: object; island?: object }>();
  /** The corners at a point. */
  private made = new Map<Key, Corner[]>();
  /** What each way of a road mapped as two has to its other, and how far it's moved for the median between. */
  private parted = new Map<StreetLine, { apart: Apart; moved?: Moved }>();
  private raw = new Map<StreetLine, { run: Run; course?: Course }>();
  private flares = new Map<StreetLine, Map<1 | -1, Flare | undefined>>();
  private leads = new Map<StreetLine, { start?: End; end?: End; rests: Rest[] }>();
  private spines = new Map<StreetLine, Spine>();
  private bare = new Map<StreetLine, Spine>();
  private laneSides = new Map<StreetLine, { left: Run; right: Run; shoulders: (at: number) => [number, number] }>();
  private stopped = new Map<StreetLine, Gaps>();
  /** The painted ground where roads part, by the point they do, and what it leaves of their edges. */
  private painted?: { gores: Map<Key, Gore[]>; cuts: Map<StreetLine, EdgeCuts> };

  /** Every way read, and the open roads among them mapped as under the ground. */
  private all = new Set<StreetLine>();
  private low = new Set<StreetLine>();

  /**
   * An open road mapped as under the ground (`layer=-1`, in a cutting) is
   * drawn on it but where something goes over it there: paving laid between
   * the streets would cover it else.
   */
  private raise(line: StreetLine) {
    if (this.all.has(line)) return;
    this.all.add(line);
    const told = (one: StreetLine) => one.sunk ?? one.layer;
    const over = (low: StreetLine, other: StreetLine) => other !== low && !other.tunnel && told(other) > told(low) && told(other) < 1 && crosses(low, other);
    if (line.road && !line.tunnel && told(line) < 0) {
      line.sunk = told(line);
      line.layer = [...this.all].some((other) => over(line, other)) ? line.sunk : 0;
      this.low.add(line);
    }
    for (const low of this.low) {
      if (low === line || low.layer !== 0 || !over(low, line)) continue;
      low.layer = low.sunk!;
      this.forget();
    }
  }

  add(line: StreetLine) {
    this.raise(line);
    if (isMarkedCrossing(line)) for (const point of line.latlng) this.zebras.add(keyOf(point));
    if (!line.road && !line.tunnel && !line.tags.railway && !this.known.has(line.id)) this.addFoot(line);
    if (!line.road || line.tunnel || this.roads.has(line.id)) return;
    this.roads.set(line.id, line);
    for (const [index, point] of line.latlng.entries()) pushTo(this.spots, keyOf(point), { line, index });
    for (let index = 0; index < line.points.length - 1; index++) for (const key of cellsOf(line.points[index], line.points[index + 1])) pushTo(this.grid, key, { line, index });
    this.forget();
  }

  /** A way with no carriageway: where it ends, where it goes over streets as a cycleway, and as a pedestrian street. */
  private addFoot(line: StreetLine) {
    this.known.add(line.id);
    for (const known of [this.sidewalks, this.kept]) if (known.size) known.clear();
    const last = line.points.length - 1;
    for (const index of [0, last]) pushTo(this.feet, keyOf(line.latlng[index]), { line, index, dir: heading(line.points[index], line.points[index ? last - 1 : 1]) });
    const cycles = line.lanes[0].kind === "cycleway";
    const plaza = line.tags.highway === "pedestrian";
    if (!cycles && !plaza) return;
    for (const [index, point] of line.latlng.entries())
      for (const other of [index - 1, index + 1]) {
        if (!line.points[other]) continue;
        const dir = heading(line.points[index], line.points[other]);
        if (cycles) pushTo(this.rides, keyOf(point), dir);
        else this.walks.set(keyOf(point), { dir, half: line.centre });
      }
  }

  /** Something worked out of a way as the streets are now, kept until any come. */
  once<T extends object>(line: StreetLine, what: "drawn" | "beds" | "island", make: () => T): T {
    let all = this.kept.get(line);
    if (!all) this.kept.set(line, (all = {}));
    return (all[what] ??= make()) as T;
  }

  private forget() {
    for (const known of [this.meetings, this.courses, this.sidewalks, this.walked, this.kerbs, this.made, this.kept, this.parted, this.raw, this.leads, this.flares, this.spines, this.bare, this.laneSides, this.stopped]) if (known.size) known.clear();
    this.painted = undefined;
  }

  /** What isn't drawn, by way: the stretches a plan takes the place of. */
  hide(hidden: ReadonlyMap<number, readonly Stretch[]>) {
    this.hidden = new Map(hidden);
    this.forget();
  }
  hiddenOn(line: StreetLine): readonly Stretch[] {
    return this.hidden.get(line.id) ?? [];
  }
  /** Whether a plan takes a way's place there. */
  hides(line: StreetLine, at: number) {
    const hidden = this.hidden.get(line.id);
    return Boolean(hidden?.some(([from, to]) => at >= from && at <= to));
  }

  /** The road segments in the cells a box touches, some more than once. */
  private near(a: W, b: W, pad: number, visit: (line: StreetLine, index: number) => void) {
    const [x0, x1] = [Math.floor((Math.min(a[0], b[0]) - pad) * cells), Math.floor((Math.max(a[0], b[0]) + pad) * cells)];
    const [y0, y1] = [Math.floor((Math.min(a[1], b[1]) - pad) * cells), Math.floor((Math.max(a[1], b[1]) + pad) * cells)];
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const here = this.grid.get(cellKey(x, y));
        if (here) for (const { line, index } of here) visit(line, index);
      }
  }

  // -------------------------------------------------------------------------
  // Streets that go on from way to way.

  /** The ways that meet at a point, where at least two do. */
  private meeting(key: Key): Meeting | undefined {
    const known = this.meetings.get(key);
    if (known) return known;
    const here = this.spots.get(key);
    if (!here || here.length < 2) return undefined;
    const all = armsOf(here);
    const shown = all.filter((arm) => !this.hides(arm.line, arm.at + arm.ahead * 0.5));
    // Where a drawn road has taken the rest of a street of today's, that one ends there.
    const cut = (arm: Arm) => !arm.ends && !arm.line.planned && shown.some(({ line }) => line.planned) && all.some((other) => other.line === arm.line && other !== arm && !shown.includes(other));
    const made = meetingOf(shown.map((arm) => (cut(arm) ? { ...arm, ends: true } : arm)));
    this.meetings.set(key, made);
    return made;
  }

  /**
   * How far off a street's kerbs lie the first of the way out along an arm,
   * from way to way, summed over the metres: what they're on average either
   * side of a point is where they lie at it, however short its ways are.
   */
  private widthsFrom(arm: Arm) {
    const sum = { left: 0, right: 0, length: 0 };
    let next: Arm | undefined = arm;
    while (next && sum.length < blend - 0.1) {
      const { line, ahead, left, right }: Arm = next;
      const length = Math.min(lengthOf(line), blend - sum.length);
      sum.left += left * length;
      sum.right += right * length;
      sum.length += length;
      const met: Meeting | undefined = this.meeting(keyOf(line.latlng[ahead === 1 ? line.latlng.length - 1 : 0]));
      const end: Arm | undefined = met?.arms.find((one) => one.line === line && one.ends && one.ahead !== ahead);
      next = end && met!.on.get(end);
    }
    return sum;
  }

  /** How far off a kerb lies at the start of an arm so short that it can't be led there from its far end, where it lies as its own: no further from that than it comes in so many metres. */
  private reached({ line, ahead, left, right }: Arm, side: 1 | -1, asked: number): number {
    const length = lengthOf(line);
    if (length > blend / 2) return asked;
    const met = this.meeting(keyOf(line.latlng[ahead === 1 ? line.latlng.length - 1 : 0]));
    const end = met?.arms.find((one) => one.line === line && one.ends && one.ahead !== ahead);
    if (!end || met!.on.has(end)) return asked;
    const own = side === 1 ? right : left;
    const most = 0.1 + length * 0.2;
    return Math.max(own - most, Math.min(own + most, asked));
  }

  /**
   * How far off an arm's kerbs lie at the point it goes on in another: as far
   * as the two do on average, but on a side where a street comes in, each its
   * own, the corner there rounding from the one to the other; not where a
   * cycle lane runs on past it.
   */
  private jointKerbs({ arms, halves }: Meeting, arm: Arm, next: Arm): [left: number, right: number] {
    // Seen outward along the arm.
    const [mine, theirs] = [carriagewayOf(arm.line, arm.ahead === -1), carriagewayOf(next.line, next.ahead === 1)];
    const comes = (side: 1 | -1) => {
      const past = runsOn(mine, theirs, side === 1 ? "right" : "left");
      return arms.filter((one) => one !== arm && one !== next && !one.line.minor && cross(arm.dir, one.dir) * side > 0.17 && !(past && rank(one.line) < Math.min(rank(arm.line), rank(next.line))));
    };
    const [here, there] = [this.widthsFrom(arm), this.widthsFrom(next)];
    const length = here.length + there.length;
    // Along the cut between the two, to the right of the way out.
    const cut = rightOf(heading([0, 0], [arm.dir[0] - next.dir[0], arm.dir[1] - next.dir[1]]));
    const kerb = (side: 1 | -1) => {
      const streets = comes(side);
      const [own, other] = side === 1 ? [arm.right, next.left] : [arm.left, next.right];
      if (!streets.length) return this.reached(arm, side, this.reached(next, side === 1 ? -1 : 1, ((side === 1 ? here.right : here.left) + (side === 1 ? there.left : there.right)) / length));
      // As broad as it is where that's no more, where it parts in others beside the next, or where the tram's rails lie out to it.
      if (own <= other + 0.1 || [...halves.values()].some(({ whole }) => whole === arm) || arm.line.lanes.some((lane) => lane.rails || lane.kind === "tram")) return own;
      // The broader: no further out than the mouth of the street that comes in hides its corner.
      const room = streets.map(({ dir, left, right }) => {
        const aside = cross(dir, cut) * side;
        return Math.abs(aside) < 1e-3 ? Infinity : aside > 0 ? right / aside : left / -aside;
      });
      return Math.min(own, Math.max(other, ...room));
    };
    return [kerb(-1), kerb(1)];
  }

  /** How one of a line's ends lies with the street it goes on in, if it does. */
  private endOf(line: StreetLine, ahead: 1 | -1): End | undefined {
    const met = this.meeting(keyOf(line.latlng[ahead === 1 ? 0 : line.latlng.length - 1]));
    const own = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead === ahead);
    if (!met || !own) return undefined;
    const next = met.on.get(own);
    const half = met.halves.get(own);
    const other = next ?? half?.whole;
    if (!other) return this.squared(met, own);
    /** Kerbs as they lie outward along an arm, as they lie along the line's own way. */
    const drawn = ([left, right]: readonly [number, number], outward: boolean): [number, number] => (outward === (ahead === 1) ? [-left, right] : [-right, left]);
    const mine = carriagewayOf(line);
    // The other's, seen along this line's way.
    const theirs = carriagewayOf(other.line, other.ahead === ahead);
    const fast = line.fast && other.line.fast;
    // One of a project's drawn roads going on in another, or in today's: all of the change is in the one of them, and the other as it is up to it.
    const isDrawn = Boolean(next && !met.fan && (line.planned || other.line.planned) && !isRound(line) && !isRound(other.line));
    const holds = isDrawn && this.holds(line, other.line);
    let edges: readonly number[];
    // A road with both ways its ramps part from: as broad as it is, and on from there in its middle lanes.
    if (next && met.fan?.whole === own) edges = mine.edges;
    else if (next && met.fan?.whole === next) edges = ontoEdges(mine, theirs) ?? mine.edges;
    else if (isDrawn) edges = holds ? mine.edges : drawnEdges(mine, theirs);
    else if (next) {
      edges =
        (fast && met.arms.filter((arm) => !arm.line.minor).length === 2 && onwardEdges(mine, theirs)) ||
        jointEdges(mine, drawn(this.jointKerbs(met, own, next), true), theirs, drawn(this.jointKerbs(met, next, own), false), met.arms.filter((arm) => !arm.line.minor).length > 2);
    } else if (half!.beside) edges = this.splitOf(line, ahead, other, half!.beside);
    else edges = halfEdges(mine, theirs, (half!.outer === "left") === (ahead === 1) ? "left" : "right");
    // Cut where the two bend into each other; a half as the whole street is.
    const into: W = next ? [-other.dir[0], -other.dir[1]] : this.inward(other);
    const mid = next ? heading([0, 0], [into[0] + own.dir[0], into[1] + own.dir[1]]) : into;
    const n = rightOf(mid);
    const others = met.fan ? [] : met.arms.filter((arm) => arm !== own && arm !== other && !(half && met.halves.has(arm)));
    const aside = this.asideOf(line, ahead, this.spine(line).place(ahead === 1 ? 0 : lengthOf(line)), n);
    const parted = !next && (half!.beside ? rampLeadOf(mine.edges, edges, 0, lengthOf(line), aside, this.goesOn(line, ahead)) : partingLead(mine.edges, edges, lengthOf(line), aside));
    return {
      edges,
      hold: Math.max(0, ...others.map((arm) => Math.max(arm.left, arm.right) / Math.max(0.5, Math.abs(cross(own.dir, arm.dir))) + cornerRadius(own, arm))),
      ...(parted || { over: isDrawn ? drawnLead(mine.edges, edges, fast, line.planned && other.line.planned ? 0 : 15) : leadOver(mine.edges, edges, 30, fast && !others.length) }),
      turn: next && !isRound(line) && !isRound(next.line) ? { n: rightOf(this.spine(line).dir(ahead === 1 ? 0 : lengthOf(line))), scale: 1 } : { n: ahead === 1 ? n : [-n[0], -n[1]], scale: next ? Math.min(2.5, 1 / Math.max(0.4, dot(mid, own.dir))) : 1, ...(parted && { until: parted.over }) },
    };
  }

  /** Whether a road's strips lie as they are to where it goes on in another, which are led out of them: today's, and of two that are drawn the narrower. */
  private holds(line: StreetLine, other: StreetLine) {
    if (Boolean(line.planned) !== Boolean(other.planned)) return !line.planned;
    const [own, theirs] = [line, other].map(({ kerbs }) => kerbs[1] - kerbs[0]);
    return Math.abs(own - theirs) > 0.01 ? own < theirs : line.id < other.id;
  }
  /** Which way a road's drawn at a point, towards it along one of its arms. */
  private inward({ line, ahead, at, dir }: Arm): W {
    if (isRound(line)) return [-dir[0], -dir[1]];
    const [x, y] = this.evened(line).dir(at);
    return [-x * ahead, -y * ahead];
  }
  /** How a street that ends in another is cut: along that one, not square, so neither of its corners sticks out past it; one that leaves it nearly along it is led out of it. */
  private squared(met: Meeting, own: Arm): End | undefined {
    const { arms } = met;
    const others = arms.filter((arm) => arm.line !== own.line && (own.line.minor || !arm.line.minor));
    let through: { way: W; straight: number } | undefined;
    for (const [i, a] of others.entries())
      for (const b of others.slice(i + 1)) {
        const straight = -dot(a.dir, b.dir);
        if (straight > 0.5 && (!through || straight > through.straight)) through = { way: a.line === b.line || met.on.get(a) === b ? this.inward(b) : heading([0, 0], [a.dir[0] - b.dir[0], a.dir[1] - b.dir[1]]), straight };
      }
    if (!through) return undefined;
    const right = rightOf(own.dir);
    const lean = dot(through.way, right);
    if (Math.abs(lean) > 0.999) return undefined;
    const { edges } = carriagewayOf(own.line);
    if (Math.abs(lean) < 0.55) {
      // Nearly along it, it's no end across it: it swings out of the other, its kerb there going on in the other's.
      const along = others.reduce((a, b) => (dot(b.dir, own.dir) > dot(a.dir, own.dir) ? b : a));
      if (dot(along.dir, own.dir) < 0.7) return undefined;
      const toRight = cross(along.dir, own.dir) > 0;
      const out = toRight ? own.left - along.left : own.right - along.right;
      if (out < 0.1) return undefined;
      const by = out * (toRight ? 1 : -1) * own.ahead;
      const led = edges.map((edge) => edge + by);
      return { edges: led, hold: 0, over: leadOver(edges, led, 30), turn: { n: own.ahead === 1 ? right : [-right[0], -right[1]], scale: 1 } };
    }
    const n: W = lean > 0 ? through.way : [-through.way[0], -through.way[1]];
    return { edges, hold: 0, over: 0, turn: { n: own.ahead === 1 ? n : [-n[0], -n[1]], scale: 1 / Math.abs(lean) } };
  }

  /** Whether a fast road is a piece of a longer one: at either end it goes on in another, or parts in ramps and the rest. */
  private leadsOn(line: StreetLine) {
    return [0, line.latlng.length - 1].some((index) => {
      const met = this.meeting(keyOf(line.latlng[index]));
      const end = met?.arms.find((arm) => arm.line === line && arm.ends);
      const next = end && (met!.on.get(end) ?? met!.halves.get(end)?.whole ?? (met!.fan?.whole === end ? met!.fan.parts[0] : undefined));
      return Boolean(next?.line.fast);
    });
  }
  /** Whether a road, drawn out from a point, goes on past its far end in another fast one its way. */
  private goesOn(line: StreetLine, ahead: 1 | -1) {
    const met = this.meeting(keyOf(line.latlng[ahead === 1 ? line.latlng.length - 1 : 0]));
    const end = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead !== ahead);
    const next = end && met!.on.get(end);
    return Boolean(next && next.line.fast && oneWay(next.line));
  }
  /** How far to the right of a road's way on from a point (`n` its right) a line that parts from it there has come, some metres out from its own end. */
  private asideOf(line: StreetLine, ahead: 1 | -1, from: W, n: W) {
    return (far: number) => {
      const at = this.spine(line).place(ahead === 1 ? far : lengthOf(line) - far);
      const right = dot([at[0] - from[0], at[1] - from[1]], n) / line.perMetre;
      return ahead === 1 ? right : -right;
    };
  }
  /** Where the lanes of a road a fast one parts in lie on that one's where they part, in metres right of its line: a way of it `ahead` out from there. */
  private splitOf(line: StreetLine, ahead: 1 | -1, whole: Arm, { left, right, spare: ending }: { left: number; right: number; spare?: number }) {
    const [mine, theirs] = [carriagewayOf(line), carriagewayOf(whole.line, whole.ahead === ahead)];
    // Seen along the line, the others' lanes lie the other way round where it's drawn towards the point.
    const [before, after] = ahead === 1 ? [left, right] : [right, left];
    const spare = Math.max(0, laneCount(theirs, dirOf(line)) - laneCount(mine));
    const edges = splitEdges(mine, theirs, before ? (after ? Math.min(before, spare) : spare) : 0, before ? "left" : "right", ending);
    // Moved with the road it parts from, unless it is itself.
    const by = this.moves(line) ? 0 : this.movedAt(whole.line, whole.at) * (whole.ahead === ahead ? -1 : 1);
    return by ? edges.map((edge) => edge + by) : edges;
  }
  /** What's left, on the ways past the first out of a fan, of how a ramp comes out of the road it parts from there. */
  private restsOn(line: StreetLine): Rest[] {
    if (!line.fast || !oneWay(line)) return [];
    return ([1, -1] as const).flatMap((ahead): Rest[] => {
      let [way, out, before]: [StreetLine, 1 | -1, number] = [line, ahead, 0];
      /** The ways between, and how each is drawn out from the fan. */
      const past: { way: StreetLine; out: 1 | -1 }[] = [];
      while (before < rampLead) {
        const met = this.meeting(keyOf(way.latlng[out === 1 ? 0 : way.latlng.length - 1]));
        const end = met?.arms.find((arm) => arm.line === way && arm.ends && arm.ahead === out);
        const half = end && met!.halves.get(end);
        if (half) {
          if (way === line || !half.beside) return [];
          const into = this.inward(half.whole);
          const from = this.spine(way).place(out === 1 ? 0 : lengthOf(way));
          let far = 0;
          /** How far each edge of the one before lies off its own, seen out from the fan. */
          let off: number[] = [];
          for (const { way: one, out } of [...past.reverse(), { way: line, out: ahead }]) {
            const start = far;
            const mine = carriagewayOf(one).edges;
            // One with a lane more, or less, is off by as much as the one before it.
            const same = !off.length || off.length === mine.length;
            const seen = out === 1 ? off : off.map((by) => -by).reverse();
            const edges = same ? this.splitOf(one, out, half.whole, half.beside) : mine.map((edge, i) => edge + (i === 0 ? seen[0] : i === mine.length - 1 ? seen[seen.length - 1] : seen[Math.floor(seen.length / 2) - 1] ?? seen[0]));
            const by = edges.map((edge, i) => edge - mine[i]);
            off = out === 1 ? by : by.map((one) => -one).reverse();
            const aside = this.asideOf(one, out, from, rightOf(into));
            const lead = rampLeadOf(carriagewayOf(one).edges, edges, start, start + lengthOf(one), (at) => aside(at - start), this.goesOn(one, out));
            if (one === line) return lead?.left ? [{ ahead, edges, over: lead.over, left: lead.left }] : [];
            // It has come out of it before this one.
            if (!lead?.through) return [];
            far += lengthOf(one);
          }
        }
        const next: Arm | undefined = end && met!.on.get(end);
        if (!next || !oneWay(next.line) || !next.line.fast) return [];
        // The next one out from the fan's side: it leads on to this one.
        [way, out] = [next.line, next.ahead === 1 ? -1 : 1];
        past.push({ way, out });
        before += lengthOf(way);
      }
      return [];
    });
  }

  /**
   * A road as it's drawn: its line with its bends rounded, but at the points
   * it shares with others, and how its strips lie along it where its kerbs
   * are led into those of the way it goes on in.
   */
  course(line: StreetLine): { run: Run; course?: Course } {
    const known = this.courses.get(line);
    if (known) return known;
    const raw = this.rawCourse(line);
    const moved = this.partedFrom(line)?.moved ?? this.clearOf(line);
    const made = moved ? { run: raw.run, course: { ...raw.course, length: lengthOf(line), shift: (at: number, offset: number) => (raw.course?.shift ? raw.course.shift(at, offset) : offset) + between(moved, at, ({ by }) => by) } } : raw;
    this.courses.set(line, made);
    return made;
  }
  /** The same before it's moved clear of the road's other way. */
  private rawCourse(line: StreetLine): { run: Run; course?: Course } {
    const known = this.raw.get(line);
    if (known) return known;
    const { start, end, rests } = this.leadsOf(line);
    const length = lengthOf(line);
    const flares = this.flaresOn(line);
    const { shift, zones } = easing(edgesOn(line), length, start, end, [...rests, ...flares.map((flare) => ({ ...flare, edges: spreadOut(line, flare.edges) }))]);
    const made = {
      run: isRound(line) ? this.round(line) : this.spine(line).run([...zones, ...flares.map(({ zone }) => zone), ...(this.moves(line) ? [[0, length] as [number, number]] : [])], line.fast ? 8 : 2),
      ...((start || end || shift) && { course: { shift, start: start?.turn, end: end?.turn, length: lengthOf(line) } }),
    };
    this.raw.set(line, made);
    return made;
  }

  /** One's end cut straight across it. */
  private square(line: StreetLine, ahead: 1 | -1): Turn {
    return { n: rightOf(this.spine(line).dir(ahead === 1 ? 0 : lengthOf(line))), scale: 1 };
  }
  /** How a road's strips are led at its ends, before its kerbs are rounded where it parts in two. */
  private leadsOf(line: StreetLine) {
    let known = this.leads.get(line);
    if (!known) {
      const [start, end] = ([1, -1] as const).map((ahead) => {
        const met = this.endOf(line, ahead);
        if (!line.laid) return met;
        // Laid out from its sections: where the one comes half way to the next, all its strips do.
        const told = ahead === 1 ? line.laid.start : line.laid.end;
        if (!told) return met && { ...met, edges: spreadOut(line, met.edges) };
        const lean = line.laid.leans?.[ahead === 1 ? "start" : "end"];
        return { edges: told, hold: 0, over: laidLead(edgesOn(line), told, lean?.aside), lean: lean?.by, turn: met?.turn ?? this.square(line, ahead) };
      });
      this.leads.set(line, (known = { start, end, rests: this.restsOn(line) }));
    }
    return known;
  }
  /**
   * How a kerb is rounded where a street parts in two, a part of it on
   * either side: the street's flares out before it parts, and its half's
   * goes on from there, as one is laid.
   */
  private flaresOn(line: StreetLine): (Rest & { zone: [from: number, to: number, fine: number] })[] {
    if (isRound(line)) return [];
    const length = lengthOf(line);
    const { edges } = carriagewayOf(line);
    const last = edges.length - 1;
    return ([1, -1] as const).flatMap((ahead) => {
      const met = this.meeting(keyOf(line.latlng[ahead === 1 ? 0 : line.latlng.length - 1]));
      const own = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead === ahead);
      if (!own || met!.fan) return [];
      return [...met!.halves].flatMap(([half, { whole, outer }]): ReturnType<StreetNet["flaresOn"]> => {
        if (half !== own && whole !== own) return [];
        const flare = this.flareAt(half, whole, outer);
        if (!flare) return [];
        // Its own left or right: the half is seen out from the point, the whole on towards it.
        const right = (outer === "right") === ((half === own) === (ahead === 1));
        const [kerb, inner] = [right ? edges[last] : edges[0], half === own ? (right ? edges[0] : edges[last]) : 0];
        const moved = edges.map((edge) => edge + (right ? 1 : -1) * Math.max(0, Math.min(1, (edge - inner) / (kerb - inner || 1))));
        const over = Math.min(length, half === own ? flare.over : flare.before);
        if (!over) return [];
        return [{ ahead, edges: moved, over, zone: ahead === 1 ? [0, over, flare.fine] : [length - over, length, flare.fine], left: (far) => flare.by(half === own ? far : -far) }];
      });
    });
  }
  /** How far out the outer kerb of one of a street's two ways lies, evened out along the two of them, off where it is by itself: by how far out along it, and back along the street (less than nothing). */
  private flareAt(half: Arm, whole: Arm, outer: "left" | "right"): Flare | undefined {
    if (isRound(half.line) || isRound(whole.line)) return undefined;
    let known = this.flares.get(half.line);
    if (!known) this.flares.set(half.line, (known = new Map()));
    if (known.has(half.ahead)) return known.get(half.ahead);
    /** Its kerb out along either from the point, as it's led there, and on straight past its end. */
    const kerbOf = ({ line, ahead }: Arm, right: boolean) => {
      const { start, end, rests } = this.leadsOf(line);
      const { edges } = carriagewayOf(line);
      const { shift } = easing(edgesOn(line), lengthOf(line), start, end, rests);
      const offset = right === (ahead === 1) ? edges[edges.length - 1] : edges[0];
      const spine = this.spine(line);
      const spot = (far: number): W => {
        const at = ahead === 1 ? far : lengthOf(line) - far;
        const [x, y] = spine.place(at);
        const n = rightOf(spine.dir(at));
        const by = (shift ? shift(at, offset) : offset) * line.perMetre;
        return [x + n[0] * by, y + n[1] * by];
      };
      return spot;
    };
    const spread = Math.min(half.line.fast ? 8 : 4, lengthOf(half.line) / 3, lengthOf(whole.line) / 3);
    // Where the two meet, as the half's cut there.
    const into = this.inward(whole);
    const out = rightOf(into);
    const { edges } = this.leadsOf(half.line)[half.ahead === 1 ? "start" : "end"] ?? { edges: edgesOn(half.line) };
    const first = half.line.laid ? edgesOn(half.line).findIndex((edge) => Math.abs(edge - half.line.kerbs[0]) < 1e-6) : 0;
    const by = (outer === "right") === (half.ahead === 1) ? edges[first + carriagewayOf(half.line).edges.length - 1] : edges[first];
    const [x, y] = this.spine(half.line).place(half.ahead === 1 ? 0 : lengthOf(half.line));
    const aside = by * half.ahead * half.line.perMetre;
    const flare = flareOf(kerbOf(whole, outer === "left"), kerbOf(half, outer === "right"), [lengthOf(whole.line), lengthOf(half.line)], [x + out[0] * aside, y + out[1] * aside], into, spread, half.line.perMetre * (outer === "right" ? 1 : -1));
    known.set(half.ahead, flare);
    return flare;
  }

  /** The line a road's drawn along, evened out, on through where it goes on in others, and from where the road an end of it lies on is drawn. */
  private spine(line: StreetLine): Spine {
    const known = this.spines.get(line);
    if (known) return known;
    const tie = (ahead: 1 | -1): W | undefined => {
      const met = this.meeting(keyOf(line.latlng[ahead === 1 ? 0 : line.latlng.length - 1]));
      const own = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead === ahead);
      const on = own && this.liesOn(met!, own);
      if (!on) return undefined;
      const [at, end] = [this.evened(on.line).place(on.at), line.points[ahead === 1 ? 0 : line.points.length - 1]];
      const off: W = [at[0] - end[0], at[1] - end[1]];
      return Math.hypot(...off) > 0.02 * line.perMetre ? off : undefined;
    };
    const [start, end] = [tie(1), tie(-1)];
    const made = start || end ? this.spineWith(line, { start, end }) : this.evened(line);
    this.spines.set(line, made);
    return made;
  }
  /** The arm of the road one of these ends on or parts from, that goes on past it; none where it goes on itself, or at a roundabout, drawn as it is. */
  private liesOn(met: Meeting, own: Arm): Arm | undefined {
    if (met.on.has(own)) return undefined;
    const half = met.halves.get(own);
    if (half) return isRound(half.whole.line) ? undefined : half.whole;
    return met.arms.find((arm) => arm.line !== own.line && !isRound(arm.line) && (own.line.minor || !arm.line.minor) && (!arm.ends || met.on.has(arm)));
  }
  /** The same by itself, wherever what it meets is drawn. */
  private evened(line: StreetLine): Spine {
    let known = this.bare.get(line);
    if (!known) this.bare.set(line, (known = this.spineWith(line, {})));
    return known;
  }
  /** Over how many metres a road's line is evened out. */
  private spreadOf(line: StreetLine): number {
    if (line.fast) return fastSpread;
    if (line.minor) return driveSpread;
    const parts = lengthOf(line) < shortWay && [0, line.latlng.length - 1].some((index) => [...(this.meeting(keyOf(line.latlng[index]))?.halves.keys() ?? [])].some((arm) => arm.line === line));
    return parts ? roundIsland : streetSpread;
  }
  private spineWith(line: StreetLine, ties: Ties): Spine {
    const own = this.spreadOf(line);
    /** The places on from one of its ends, as far as they're felt there, and how far off each way of them begins, with over how many metres that's evened out. */
    const onward = (ahead: 1 | -1) => {
      const points: W[] = [];
      const ways: { far: number; spread: number }[] = [];
      let far = 0;
      let [way, sign]: [StreetLine, 1 | -1] = [line, ahead];
      // One that comes back to itself goes on in itself, once round.
      const seen = new Set<StreetLine>();
      while (far < 6 * fastSpread) {
        const met = this.meeting(keyOf(way.latlng[sign === 1 ? way.latlng.length - 1 : 0]));
        const end = met?.arms.find((arm) => arm.line === way && arm.ends && arm.ahead !== sign);
        const on = end && met!.on.get(end);
        if (!on || isRound(on.line) || seen.has(on.line)) break;
        seen.add(on.line);
        ways.push({ far, spread: this.spreadOf(on.line) });
        points.push(...(on.ahead === 1 ? on.line.points.slice(1) : on.line.points.slice(0, -1).reverse()));
        far += lengthOf(on.line);
        [way, sign] = [on.line, on.ahead];
      }
      return { points, ways };
    };
    const [before, after] = [onward(-1), onward(1)];
    const length = lengthOf(line);
    // As each way of it is, going gently from the one's to the other's: the same from whichever it's asked.
    const spread = (at: number) => {
      let least = own + easy * Math.max(0, -at, at - length);
      for (const { far, spread } of before.ways) least = Math.min(least, spread + easy * Math.max(0, at + far));
      for (const { far, spread } of after.ways) least = Math.min(least, spread + easy * Math.max(0, length + far - at));
      return least;
    };
    return spineOf(line, { start: before.points, end: after.points }, spread, ties);
  }

  /** Ramps whose way clear of their road is being worked out: one asked for meanwhile is as it lies. */
  private clearing = new Set<StreetLine>();
  /**
   * How far a ramp is moved out from the road it parts from, where the two
   * have a lane each side by side: OpenStreetMap's lines may lie closer than
   * the lanes do, till they've parted.
   */
  private clearOf(line: StreetLine): Moved | undefined {
    if (!line.fast || !oneWay(line) || this.moves(line) || this.clearing.has(line)) return undefined;
    this.clearing.add(line);
    const { run, course } = this.rawCourse(line);
    const shift = course?.shift ?? ((_: number, offset: number) => offset);
    const length = lengthOf(line);
    const count = Math.max(1, Math.ceil(length / 4));
    const by = Array.from({ length: count + 1 }, () => 0);
    for (const ahead of [1, -1] as const) {
      const met = this.meeting(keyOf(line.latlng[ahead === 1 ? 0 : line.latlng.length - 1]));
      const own = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead === ahead);
      const fan = met?.fan;
      if (!own || !fan?.whole || !met!.halves.get(own)?.beside) continue;
      // Each lane goes one way alone.
      const mine = carriagewayOf(line);
      if (fan.parts.reduce((sum, arm) => sum + laneCount(carriagewayOf(arm.line)), 0) !== laneCount(carriagewayOf(fan.whole.line))) continue;
      const place = fan.parts.indexOf(own);
      for (const side of [1, -1] as const) {
        const other = fan.parts[place - side];
        if (!other || this.lesserOf(fan, side === 1 ? other : own, side === 1 ? own : other) !== own) continue;
        // Out from the point, it lies to the other's right (1) or left.
        const theirs = this.outward(other, side === 1 ? "right" : "left", "lanes", 150);
        const lanes = mine.strips.flatMap(({ lane }, i) => (lane.kind === "shoulder" ? [] : [i]));
        const drawn = side * ahead;
        const edge = drawn === 1 ? mine.edges[lanes[0]] : mine.edges[lanes[lanes.length - 1] + 1];
        for (let k = 0, start = 0; k <= count; k++) {
          const at = ahead === 1 ? (length * k) / count : length - (length * k) / count;
          const { at: here, dir } = placeAt(run, at);
          const right = rightOf(dir);
          const off = shift(at, edge) * line.perMetre;
          const spot: W = [here[0] + right[0] * off, here[1] + right[1] * off];
          const foot = footOn(theirs, spot, start);
          start = foot.index;
          const apart = (((spot[0] - foot.at[0]) * right[0] + (spot[1] - foot.at[1]) * right[1]) / line.perMetre) * drawn;
          if (apart > 1.5 || (length * k) / count > 120) break;
          const index = ahead === 1 ? k : count - k;
          by[index] = drawn * Math.max(Math.abs(by[index]), Math.min(4, -apart));
        }
      }
    }
    this.clearing.delete(line);
    if (!by.some((one) => Math.abs(one) > 0.05)) return undefined;
    for (let k = 0; k < 2; k++) for (let i = 1; i < by.length - 1; i++) by[i] = (by[i - 1] + 2 * by[i] + by[i + 1]) / 4;
    return by.map((one, k) => {
      const at = (length * k) / count;
      // Back where it lies by its ends, for the next way of it.
      return { at, by: one * Math.min(1, at / 8, (length - at) / 8) };
    });
  }
  /** Whose lanes the other's come out of, of two roads side by side in a fan: the ramp leaving a road, one for buses alone, or the one that turns off the most. */
  private lesserOf(fan: Fan, left: Arm, right: Arm) {
    const into = fan.whole ? ([-fan.whole.dir[0], -fan.whole.dir[1]] as W) : fan.parts[0].dir;
    const aside = ({ line: road, dir }: Arm) => (isLink(road) ? 4 : 0) + (road.lanes.some(({ kind }) => kind === "car") ? 0 : 2) + Math.abs(cross(into, dir));
    return aside(left) > aside(right) ? left : right;
  }

  /** Whether a road is one way of a fast one mapped as two, moved clear of the other where they'd touch. */
  private moves(line: StreetLine) {
    return line.fast && oneWay(line) && !(line.tags.highway ?? "").endsWith("_link");
  }
  /** How far a road's asphalt is from its other way's along it, where it's one of two, and how far it's moved for the median. */
  private partedFrom(line: StreetLine) {
    if (!line.painted || !oneWay(line) || isRound(line) || (!this.moves(line) && line.lanes.some((lane) => lane.kind === "shoulder"))) return undefined;
    let known = this.parted.get(line);
    if (known) return known;
    const moves = this.moves(line);
    // The other way's traffic is on a driver's left.
    const side = line.tags.oneway === "-1" ? 1 : -1;
    const kerbsOf = (one: StreetLine, at: number): [number, number] => {
      const shift = this.rawCourse(one).course?.shift;
      return shift ? [shift(at, one.kerbs[0]), shift(at, one.kerbs[1])] : one.kerbs;
    };
    const apart = apartAlong(
      line,
      (at) => kerbsOf(line, at)[side === 1 ? 1 : 0],
      (kerb, dir) => {
        let gap: number | undefined;
        /** How near the nearest that goes its way lies: past one, the other way isn't beside it. */
        let same = Infinity;
        const seen = new Set<StreetLine>();
        const right = rightOf(dir);
        this.near(kerb, kerb, (moves ? 16 : 12) * line.perMetre, (other) => {
          if (other === line || seen.has(other)) return;
          seen.add(other);
          // One of a bridge's two may start before the other.
          if (moves ? Math.abs(other.layer - line.layer) > 1 || !other.fast : other.layer !== line.layer || !other.painted || !oneWay(other)) return;
          const near = nearest(other, kerb);
          const along = dot(near.dir, dir) * (other.tags.oneway === "-1" ? -1 : 1) * (line.tags.oneway === "-1" ? -1 : 1);
          if (near.beyond || Math.abs(along) < 0.97) return;
          const theirs = moves && !this.moves(other) ? other.kerbs : kerbsOf(other, near.along);
          const by = near.offset > (theirs[0] + theirs[1]) / 2 ? near.offset - theirs[1] : theirs[0] - near.offset;
          if (along > 0 || (moves && !this.moves(other))) {
            const aside = ((near.foot[0] - kerb[0]) * right[0] + (near.foot[1] - kerb[1]) * right[1]) * side;
            if (moves && aside > 0 && by < same) same = by;
          } else if (gap === undefined || by < gap) gap = by;
        });
        return gap !== undefined && gap > same + 0.5 ? undefined : gap;
      },
    );
    this.parted.set(line, (known = { apart, moved: moves ? movedOut(apart, side, [this.partsAt(line, 0), this.partsAt(line, line.latlng.length - 1)]) : undefined }));
    return known;
  }
  /** Whether a road's other way parts from it at one of its ends, the two one road before that. */
  private partsAt(line: StreetLine, index: number) {
    const met = this.meeting(keyOf(line.latlng[index]));
    const end = met?.arms.find((arm) => arm.line === line && arm.ends);
    return Boolean(end && !met!.fan && met!.halves.has(end));
  }
  private movedAt(line: StreetLine, at: number) {
    const moved = this.moves(line) ? this.partedFrom(line)?.moved : undefined;
    return moved ? between(moved, at, ({ by }) => by) : 0;
  }

  /** A roundabout's line as the circle it is, on from way to way of it. */
  private round(line: StreetLine): Run {
    const circle = line.planned && circleOf(line);
    if (circle) return circle;
    const last = line.latlng.length - 1;
    const past = (index: number): W | undefined => {
      // One closed on itself goes on from its own other end.
      if (keyOf(line.latlng[0]) === keyOf(line.latlng[last])) return line.points[index ? 1 : last - 1];
      const met = this.meeting(keyOf(line.latlng[index]));
      const end = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead === (index ? -1 : 1));
      const next = end && met!.on.get(end);
      return next && isRound(next.line) ? next.line.points[next.ahead === 1 ? 1 : next.line.points.length - 2] : undefined;
    };
    return curved(line, past(0), past(last));
  }

  /** The stretches where a one-way road has the other way's beside it, and how broad the gap is at each few metres: a street's only where that's no more than a line, a fast road's (`median`) as far as there's one between them. */
  facing(line: StreetLine): { median: boolean; stretches: { at: number; gap: number }[][] } {
    const parted = this.partedFrom(line);
    if (!parted) return { median: false, stretches: [] };
    const median = this.moves(line);
    // A few metres of one by a junction in town have none.
    if (median && lengthOf(line) < shortest && !this.leadsOn(line)) return { median, stretches: [] };
    const out: { at: number; gap: number }[][] = [[]];
    for (const { at, gap } of parted.apart) {
      const now = gap !== undefined && (median ? gap + 2 * Math.abs(this.movedAt(line, at)) : gap);
      if (now !== false && (median ? now > railRoom && now < broadMedian : Math.abs(now) < hairline)) out[out.length - 1].push({ at, gap: now });
      else if (out[out.length - 1].length) out.push([]);
    }
    const lasts = (stretch: { at: number }[]) => {
      if (!median) return stretch.length > 3;
      if (stretch.length < 2) return false;
      // Not where the two only pass so near each other for some metres, bending apart; a short way of a longer one has its own all along.
      const [from, to] = [stretch[0].at, stretch[stretch.length - 1].at];
      return to - from >= shortMedian || (from <= 1 && to >= lengthOf(line) - 1);
    };
    return { median, stretches: out.filter(lasts) };
  }

  /** The ends of a fast road's way where its other way parts from it, as far as the median between them is still opening. */
  tapers(line: StreetLine): Stretch[] {
    const length = lengthOf(line);
    return ([1, -1] as const).flatMap((ahead): Stretch[] => {
      const met = this.meeting(keyOf(line.latlng[ahead === 1 ? 0 : line.latlng.length - 1]));
      const own = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead === ahead);
      if (!own || met!.fan || !met!.halves.has(own)) return [];
      return [ahead === 1 ? [0, opens] : [length - opens, length]];
    });
  }

  /** Whether a kerb runs along a road: a sidewalk lies along it, or along the way it goes on in. Those drawn beside it count once they've been laid out (`sidewalk`). */
  kerbed(line: StreetLine) {
    if (line.kerbed || this.walked.has(line)) return true;
    return [0, line.latlng.length - 1].some((index) => {
      const met = this.meeting(keyOf(line.latlng[index]));
      return met?.arms.some((arm) => arm.line === line && (met.on.get(arm)?.line.kerbed || met.halves.get(arm)?.whole.line.kerbed));
    });
  }

  /** A road's kerbs at a place along it, as they're drawn. */
  kerbsAt(line: StreetLine, at: number): [number, number] {
    const shift = this.course(line).course?.shift;
    return shift ? [shift(at, line.kerbs[0]), shift(at, line.kerbs[1])] : line.kerbs;
  }

  // -------------------------------------------------------------------------
  // Where they meet.

  /** What of a street stops where along it: at the streets it meets, those on one side only on that side. */
  gaps(line: StreetLine): Gaps {
    if (!line.road) return noGaps;
    let known = this.stopped.get(line);
    if (!known) this.stopped.set(line, (known = this.stopsOn(line)));
    return known;
  }
  /** Whether one of a road's coloured lanes goes on as the same in the next way of it, past its last point (1) or its first. */
  private runsOnPast(line: StreetLine, out: 1 | -1, strip: number): boolean {
    const met = this.meeting(keyOf(line.latlng[out === 1 ? line.latlng.length - 1 : 0]));
    const end = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead !== out);
    if (!end) return false;
    const next = met!.on.get(end) ?? met!.halves.get(end)?.whole;
    if (next) return lasting(carriagewayOf(line), carriagewayOf(next.line, next.ahead === end.ahead)).has(strip);
    return [...met!.halves].some(([half, { whole }]) => whole === end && lasting(carriagewayOf(line), carriagewayOf(half.line, half.ahead === end.ahead)).has(strip));
  }
  /** Where a bridge comes down to a street that crosses its end, as far as its sidewalks would lie over that one's carriageway, on each side. */
  private feetOf(line: StreetLine): { left: Stretch[]; right: Stretch[] } {
    const out = { left: [] as Stretch[], right: [] as Stretch[] };
    const length = lengthOf(line);
    const width = totalWidth(line.lanes);
    for (const index of [0, line.latlng.length - 1]) {
      const met = this.meeting(keyOf(line.latlng[index]));
      const own = met?.arms.find((arm) => arm.line === line && arm.ends && (arm.ahead === 1) === (index === 0));
      if (!own) continue;
      for (const arm of met!.arms) {
        const aside = cross(own.dir, arm.dir);
        if (arm.line === line || arm.line.minor || arm.line.layer >= line.layer || met!.on.get(own) === arm || Math.abs(aside) < 0.34) continue;
        // Seen along the line: its right is the other way round where it comes in to the point.
        const right = aside * own.ahead > 0;
        const outer = right ? width - line.centre : line.centre;
        const reach = Math.min(length, ((aside > 0 ? arm.left : arm.right) + outer * Math.max(0, dot(own.dir, arm.dir))) / Math.abs(aside) + footing);
        out[right ? "right" : "left"].push(own.ahead === 1 ? [0, reach] : [length - reach, length]);
      }
    }
    return out;
  }
  /** Whether a street's coloured lanes stop for one that comes in: today's for one as great, and for a planned one. A planned one's run on through, but over each other. */
  private breaks(other: StreetLine, line: StreetLine, at: number) {
    if (!line.planned || this.endsBy(line, at)) return Boolean(other.planned) || rank(other) >= rank(line);
    return Boolean(other.planned) && (rank(other) > rank(line) || (rank(other) === rank(line) && other.id > line.id));
  }
  /** Whether a street ends at a junction soon past one of its places, a roundabout's say. */
  private endsBy(line: StreetLine, at: number) {
    return ([1, -1] as const).some((out) => {
      if ((out === 1 ? lengthOf(line) - at : at) > soonEnds) return false;
      const met = this.meeting(keyOf(line.latlng[out === 1 ? line.latlng.length - 1 : 0]));
      const end = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead !== out);
      return Boolean(end && met!.arms.length > 2 && !met!.on.has(end) && !met!.halves.has(end));
    });
  }
  /** What of a street stops where, by the streets that meet it at its own points; some of it may lie past its ends. */
  private mouthsOn(line: StreetLine) {
    const paint: Stretch[] = [];
    const zebras: Stretch[] = [];
    const sideGaps = () => ({ strips: [] as Stretch[], lines: [] as Stretch[], bays: [] as Stretch[], joins: [] as Stretch[] });
    const sides = { left: sideGaps(), right: sideGaps() };
    const stops = new Map<number, Stretch[]>();
    for (const [index, point] of line.latlng.entries()) {
      const at = line.at[index];
      const key = keyOf(point);
      if (this.zebras.has(key)) {
        const over: Stretch = [at - zebraReach, at + zebraReach];
        paint.push(over);
        zebras.push(over);
        for (const side of [sides.left, sides.right]) {
          side.lines.push(over);
          side.bays.push([at - zebraReach - 2, at + zebraReach + 2]);
        }
      }
      if (this.ridden(line, index)) {
        // Where a cycleway goes over it, its own lines are broken for that one's.
        const over: Stretch = [at - rideReach, at + rideReach];
        paint.push(over);
        for (const side of [sides.left, sides.right]) side.lines.push(over);
      }
      const met = this.meeting(key);
      if (!met || met.arms.length < 3) continue;
      const own = met.arms.filter((arm) => arm.line === line);
      const along = own.find((arm) => arm.ahead === 1)?.dir;
      const back = own.find((arm) => arm.ahead === -1)?.dir;
      const dir: W | undefined = along ?? (back && [-back[0], -back[1]]);
      if (!dir) continue;
      const [left, right] = this.kerbsAt(line, at);
      const mouths: Stretch[] = [];
      // A bus lane of today's that ends in a planned street with bus lanes runs on into them, by way of what's left of today's before it.
      const busing = (one: StreetLine) => one.lanes.some(({ kind }) => kind === "bus");
      const toBuses = !line.planned && own.length === 1 && busing(line) && met.arms.some((arm) => arm.line !== line && busing(arm.line) && (arm.line.planned ? !this.endsBy(arm.line, arm.at) : arm.line.id >= cutWays || line.id >= cutWays));
      for (const arm of met.arms) {
        if (arm.line === line) continue;
        // One it parts from, or that parts from it, has its own way of it (`paintedOff`).
        if (met.fan && !arm.line.minor) continue;
        // Its own street going on: no gap for it.
        const [ahead, aside] = [dot(dir, arm.dir), cross(dir, arm.dir)];
        // The other of the two ways a street parts in: each goes on from it, nothing crossing.
        if (own.some((one) => met.halves.has(one) && met.halves.get(one)!.whole === met.halves.get(arm)?.whole)) continue;
        if (own.some((one) => met.on.get(one) === arm || met.halves.get(one)?.whole === arm || met.halves.get(arm)?.whole === one)) continue;
        if (Math.abs(aside) < 0.34) {
          // One that parts from it aslant, as a slip road does, or that it parts from.
          const beside = own.find((one) => dot(one.dir, arm.dir) > 0);
          if (!beside || arm.line.minor) continue;
          const joins = beside.ends && !met.on.has(beside) && !met.halves.has(beside);
          const { side, clear, out } = this.parting(beside, arm);
          const reaching = (far: number): Stretch => (beside.ahead === 1 ? [at, at + far] : [at - far, at]);
          if (joins) {
            // It's the lesser: nothing's painted on it until it's out of the other's lanes.
            paint.push(reaching(out));
            for (const one of [sides.left, sides.right]) for (const kind of [...(toBuses ? [] : [one.strips]), one.lines, one.bays]) kind.push(reaching(out));
          } else {
            const one = side * beside.ahead > 0 ? sides.right : sides.left;
            for (const kind of [one.joins, one.lines, one.bays]) kind.push(reaching(clear));
          }
          continue;
        }
        const side = aside > 0 ? sides.right : sides.left;
        // Its mouth in the kerb on its side, further along where it leaves aslant.
        const slant = Math.max(0.5, Math.abs(aside));
        const centre = ((aside > 0 ? right : -left) * ahead) / slant;
        const [before, after] = aside > 0 ? [arm.right, arm.left] : [arm.left, arm.right];
        const mouth = (past: number): Stretch => [at + centre - before / slant - past, at + centre + after / slant + past];
        // Past a driveway a street's lines run on; no one parks in front of it.
        if (arm.line.minor && !line.minor) {
          side.bays.push(mouth(1));
          continue;
        }
        const [from, to] = mouth(1.5);
        paint.push([Math.min(from, at - before - 1.5), Math.max(to, at + after + 1.5)]);
        side.lines.push([from, to]);
        side.bays.push(mouth(5));
        // A cycle or bus lane runs on past a lesser street, its line broken.
        if (!toBuses && this.breaks(arm.line, line, at)) side.strips.push([from, to]);
        mouths.push([from, to]);
      }
      // One that's not in the way the street goes on in ends short of the junction.
      const [end] = own;
      if (own.length > 1 || !mouths.length) continue;
      const next = met.on.get(end);
      const mine = carriagewayOf(line);
      const goes = next ? lasting(mine, carriagewayOf(next.line, next.ahead === end.ahead)) : new Set<number>();
      const before = line.lanes.findIndex((lane) => !raised(lane));
      for (const [i, { lane }] of mine.strips.entries()) if (!goes.has(i) && !(toBuses && lane.kind === "bus")) pushTo(stops, before + i, [Math.min(...mouths.map(([from]) => from)), Math.max(...mouths.map(([, to]) => to))] as [number, number]);
    }
    return { paint, zebras, sides, stops };
  }
  /** The same where the mouth is on past an end of a drawn road that's cut into short ways, in the next of them. */
  private mouthsPast(line: StreetLine): { paint: Stretch[]; left: SideGaps[]; right: SideGaps[] } {
    const out = { paint: [] as Stretch[], left: [] as SideGaps[], right: [] as SideGaps[] };
    for (const sign of [1, -1] as const) {
      let [way, outwards, far]: [StreetLine, 1 | -1, number] = [line, sign, 0];
      while (far < 25) {
        const met = this.meeting(keyOf(way.latlng[outwards === 1 ? way.latlng.length - 1 : 0]));
        const end = met?.arms.find((arm) => arm.line === way && arm.ends && arm.ahead !== outwards);
        const next = end && met!.on.get(end);
        if (!next || !next.line.planned || next.line === line) break;
        const { paint, sides } = this.mouthsOn(next.line);
        const length = lengthOf(next.line);
        // As it lies along this one: past its end, or before its start.
        const seen = ([from, to]: Stretch): Stretch => {
          const [a, b] = next.ahead === 1 ? [from, to] : [length - to, length - from];
          return sign === 1 ? [lengthOf(line) + far + a, lengthOf(line) + far + b] : [-far - b, -far - a];
        };
        const own = (gaps: SideGaps): SideGaps => ({ strips: gaps.strips.map(seen), lines: gaps.lines.map(seen), bays: gaps.bays.map(seen), joins: gaps.joins.map(seen) });
        const turned = (next.ahead === 1) !== (sign === 1);
        out.paint.push(...paint.map(seen));
        out.left.push(own(turned ? sides.right : sides.left));
        out.right.push(own(turned ? sides.left : sides.right));
        far += length;
        [way, outwards] = [next.line, next.ahead];
      }
    }
    return out;
  }
  private stopsOn(line: StreetLine): Gaps {
    const { paint, zebras, sides, stops } = this.mouthsOn(line);
    if (line.planned) {
      const past = this.mouthsPast(line);
      paint.push(...past.paint);
      for (const side of ["left", "right"] as const) for (const one of past[side]) for (const kind of ["strips", "lines", "bays", "joins"] as const) sides[side][kind].push(...one[kind]);
    }
    // Nor of anything painted between two streets some metres apart, as those are that come in aslant from either side.
    for (const kind of [paint, sides.left.lines, sides.right.lines, sides.left.strips, sides.right.strips]) {
      kind.sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < kind.length; i++) if (kind[i][0] > kind[i - 1][1] && kind[i][0] - kind[i - 1][1] < scrap) kind[i] = [kind[i - 1][1], kind[i][1]];
    }
    // No scrap of a coloured lane between a crossing and the junction it's at: it ends at the crossing.
    for (const strips of [sides.left.strips, sides.right.strips, ...stops.values()])
      for (const gap of strips as [number, number][])
        for (const [from, to] of zebras) {
          if (from < gap[0] && to > gap[0] - crossingNear) gap[0] = from;
          if (to > gap[1] && from < gap[1] + crossingNear) gap[1] = to;
        }
    const mine = carriagewayOf(line);
    const before = line.lanes.findIndex((lane) => !raised(lane));
    const across = (line.kerbs[0] + line.kerbs[1]) / 2;
    const length = lengthOf(line);
    const halts = (i: number): Stretch[] => [...((mine.edges[i] + mine.edges[i + 1]) / 2 < across ? sides.left : sides.right).strips, ...(stops.get(before + i) ?? [])];
    // Two bus lanes side by side, one each way, end on one line.
    for (let i = 1; i < mine.strips.length; i++) {
      if (mine.strips[i - 1].lane.kind !== "bus" || mine.strips[i].lane.kind !== "bus") continue;
      const [a, b] = [halts(i - 1), halts(i)];
      const near = (one: Stretch, all: readonly Stretch[]) => all.some(([from, to]) => from < one[1] + scrap && to > one[0] - scrap);
      for (const one of b) if (near(one, a)) pushTo(stops, before + i - 1, [one[0], one[1]]);
      for (const one of a) if (near(one, b)) pushTo(stops, before + i, [one[0], one[1]]);
    }
    // What's left of today's street up to a plan it goes on in, without the plan having such a lane: a short bit is no lane's.
    const onIn = line.planned || length > leftBefore ? undefined : [0, line.latlng.length - 1].flatMap((index) => { const met = this.meeting(keyOf(line.latlng[index])); const end = met?.arms.find((arm) => arm.line === line && arm.ends); const next = end && met!.on.get(end); return next?.line.planned ? [lasting(mine, carriagewayOf(next.line, next.ahead === end!.ahead))] : []; })[0];
    // Nor one of a few metres that's no part of a longer one.
    for (const [i, { lane }] of mine.strips.entries()) {
      if (lane.kind !== "cycle" && lane.kind !== "bus") continue;
      if (onIn && !onIn.has(i)) pushTo(stops, before + i, [-1, length + 1]);
      for (const [from, to] of outside({ points: [], at: [0, length] }, halts(i)))
        if (to - from < (from < 0.5 || to > length - 0.5 ? shortLane : shortLane * 1.5) && !(from < 0.5 && this.runsOnPast(line, -1, i)) && !(to > length - 0.5 && this.runsOnPast(line, 1, i))) pushTo(stops, before + i, [from, to]);
    }
    return { ground: [], ...(line.layer > 0 && { feet: this.feetOf(line) }), paint, bays: [...sides.left.bays, ...sides.right.bays], ...sides, zebras, stops, ...(line.fast && { cuts: this.cutsOn(line), marks: this.marksOn(line) }) };
  }

  // -------------------------------------------------------------------------
  // Fast roads that part and run together.

  /** A fast road's lane edges as they're drawn, and how broad its shoulders are along it. */
  private laneEdges(line: StreetLine) {
    let known = this.laneSides.get(line);
    if (!known) {
      const { run, course } = this.course(line);
      const { strips, edges } = carriagewayOf(line);
      const lanes = strips.flatMap(({ lane }, i) => (lane.kind === "shoulder" ? [] : [i]));
      const [from, to] = [edges[lanes[0] ?? 0], edges[(lanes.at(-1) ?? strips.length - 1) + 1]];
      const shift = course?.shift ?? ((_: number, offset: number) => offset);
      const [left, right] = edgesAlong(run, line.perMetre, (i) => [shift(run.at[i], from), shift(run.at[i], to)], course);
      this.laneSides.set(
        line,
        (known = { left: { points: left, at: run.at }, right: { points: right, at: run.at }, shoulders: (at) => [shift(at, from) - shift(at, line.kerbs[0]), shift(at, line.kerbs[1]) - shift(at, to)] }),
      );
    }
    return known;
  }
  /** One side's edge of a road, its lanes' or its asphalt's, out from a point along an arm and on from way to way of it, or till the next junction (`alone`). */
  private outward(arm: Arm, side: "left" | "right", of: "lanes" | "kerb", most: number, alone = false): Out[] {
    const out: Out[] = [];
    let [next, far]: [Arm | undefined, number] = [arm, 0];
    const seen = new Set<StreetLine>();
    while (next && far < most && !seen.has(next.line)) {
      const { line, ahead, at }: Arm = next;
      seen.add(line);
      const own = (side === "left") === (ahead === 1) ? "left" : "right";
      const edge = (of === "kerb" ? this.kerbLines(line) : this.laneEdges(line))[own];
      const { shoulders } = this.laneEdges(line);
      const piece = slice(edge, ahead === 1 ? at : 0, ahead === 1 ? lengthOf(line) : at);
      if (!piece) break;
      const places = piece.points.map((place, i) => ({ place, along: piece.at[i] }));
      if (ahead === -1) places.reverse();
      for (const { place, along } of places) out.push({ at: place, far: far + Math.abs(along - at), arm: next, along, shoulder: shoulders(along)[own === "left" ? 0 : 1] });
      far += ahead === 1 ? lengthOf(line) - at : at;
      const met: Meeting | undefined = this.meeting(keyOf(line.latlng[ahead === 1 ? line.latlng.length - 1 : 0]));
      const end: Arm | undefined = met?.arms.find((one) => one.line === line && one.ends && one.ahead !== ahead);
      const fan: Fan | undefined = met?.fan;
      // As far as nothing else comes in, where that's asked for.
      if (!end || (alone && met!.arms.length > 2)) break;
      if (fan?.whole === end) next = fan.parts.at(side === "left" ? 0 : -1);
      // Into the road it's a part of, where it's the outermost on this side.
      else if (fan && met!.halves.has(end)) next = fan.parts.at(side === "left" ? -1 : 0) === end ? fan.whole : undefined;
      else {
        next = met!.on.get(end);
        if (next || alone) continue;
        // Where it's no one street, on along the one that bounds the same ground, if that goes its way.
        const { arms } = met!;
        const beside: Arm = arms[(arms.indexOf(end) + (side === "left" ? 1 : arms.length - 1)) % arms.length];
        if (beside !== end && !beside.line.minor && dot(beside.dir, end.dir) < -0.7) next = beside;
      }
    }
    return out;
  }

  /** The painted ground between the roads that part, of all there are, and what of their edges it's instead of. */
  private paintedOff() {
    if (this.painted) return this.painted;
    const [gores, cuts] = [new Map<Key, Gore[]>(), new Map<StreetLine, EdgeCuts>()];
    const cutsOf = (line: StreetLine) => {
      let known = cuts.get(line);
      if (!known) cuts.set(line, (known = noCuts()));
      return known;
    };
    /** The stretches of the ways out along an edge between two distances. */
    const along = (out: readonly Out[], from: number, to: number, visit: (line: StreetLine, ahead: 1 | -1, stretch: Stretch) => void) => {
      for (const arm of new Set(out.map((one) => one.arm))) {
        const own = out.filter((one) => one.arm === arm);
        const start = own[0].far;
        const [a, b] = [Math.max(from, start), Math.min(to, own[own.length - 1].far)];
        if (b - a < 0.05) continue;
        const at = (far: number) => arm.at + arm.ahead * (far - start);
        visit(arm.line, arm.ahead, arm.ahead === 1 ? [at(a), at(b)] : [at(b), at(a)]);
      }
    };
    const seen = new Set<Key>();
    for (const line of this.roads.values()) {
      if (!line.fast) continue;
      for (const point of line.latlng) {
        const key = keyOf(point);
        if (seen.has(key)) continue;
        seen.add(key);
        const met = this.meeting(key);
        const fan = met?.fan;
        if (met && !fan && met.halves.size === 2) {
          // The two ways a road parts in, side by side at first: no edge lines between them till they've come apart, where they'd cross.
          const pair = [...met.halves].sort(([, a], [, b]) => (a.outer === b.outer ? 0 : a.outer === "left" ? -1 : 1)).map(([arm]) => arm);
          const [a, b] = [this.outward(pair[0], "right", "lanes", 90), this.outward(pair[1], "left", "lanes", 90)];
          const apart = goreOf(pair[0], pair[1], a, b, pair[0].line.perMetre)?.between.find(({ wide }) => wide > 0.6)?.far ?? 0;
          for (const [out, arm] of [[a, pair[0]], [b, pair[1]]] as const)
            along(out, 0, apart, (way, ahead, stretch) => {
              const side = cutsOf(way)[(arm === pair[0]) === (ahead === 1) ? "right" : "left"];
              side.none.push(stretch);
              side.plain.push(stretch);
            });
        }
        if (!fan) continue;
        for (const [i, left] of fan.parts.slice(0, -1).entries()) {
          const right = fan.parts[i + 1];
          const [a, b] = [this.outward(left, "right", "lanes", 200), this.outward(right, "left", "lanes", 240)];
          const gore = goreOf(left, right, a, b, left.line.perMetre);
          if (!gore) continue;
          pushTo(gores, key, gore);
          // Whose lanes the other's come out of: the road that goes on, the ramp leaving it.
          const lesser = this.lesserOf(fan, left, right);
          for (const [out, arm, until] of [
            [a, left, gore.left.until],
            [b, right, gore.right.until],
          ] as const) {
            const inner = (ahead: 1 | -1) => ((arm === left) === (ahead === 1) ? "right" : "left");
            along(out, 0, until, (way, ahead, stretch) => cutsOf(way)[inner(ahead)].none.push(stretch));
            along(out, 0, until, (way, ahead, stretch) => cutsOf(way)[inner(ahead)].plain.push(stretch));
            if (gore.from < 3) continue;
            along(out, 0, gore.from, (way, ahead, stretch) => (arm === lesser ? cutsOf(way).merged.push(stretch) : cutsOf(way)[inner(ahead)].dashed.push(stretch)));
          }
        }
      }
    }
    return (this.painted = { gores, cuts });
  }
  /** What of a fast road's edges is another's: where the two part, and where a drawn ramp lies in the lanes of the road it leaves or joins without a point the two share. */
  private cutsOn(line: StreetLine): EdgeCuts | undefined {
    const told = this.paintedOff().cuts.get(line);
    if (!line.planned || isRound(line)) return told;
    const { run, course } = this.course(line);
    const length = lengthOf(line);
    const shift = course?.shift ?? ((_: number, offset: number) => offset);
    const { strips, edges } = carriagewayOf(line);
    const lanes = strips.flatMap(({ lane }, i) => (lane.kind === "shoulder" ? [] : [i]));
    if (!lanes.length) return told;
    const out = noCuts();
    for (const [side, edge] of [["left", edges[lanes[0]]], ["right", edges[lanes[lanes.length - 1] + 1]]] as const) {
      /** The drawn roads whose lanes its own edge lies in there. */
      const within = (at: number) => {
        const { at: here, dir } = placeAt(run, at);
        const right = rightOf(dir);
        const by = shift(at, edge) * line.perMetre;
        const place: W = [here[0] + right[0] * by, here[1] + right[1] * by];
        const found = new Set<StreetLine>();
        this.near(place, place, halfRoad, (other) => {
          if (other === line || found.has(other) || !other.planned || !other.fast || other.layer !== line.layer || isRound(other)) return;
          const foot = nearest(other, place);
          if (foot.beyond || Math.abs(dot(foot.dir, dir)) < 0.7) return;
          const [from, to] = this.kerbsAt(other, foot.along);
          if (foot.offset > from + 0.3 && foot.offset < to - 0.3) found.add(other);
        });
        return found;
      };
      const lesser = (other: StreetLine) => isLink(line) !== isLink(other) ? isLink(line) : line.id < other.id;
      if (isLink(line)) out[side].none.push(...stretchesWhere(length, 2, 0.3, (at) => [...within(at)].some(lesser)));
      else out[side].dashed.push(...stretchesWhere(length, 2, 0.3, (at) => [...within(at)].some((other) => isLink(other))));
      out[side].plain.push(...stretchesWhere(length, 2, 0.3, (at) => within(at).size > 0));
    }
    if (!out.left.none.length && !out.right.none.length && !out.left.dashed.length && !out.right.dashed.length && !out.left.plain.length && !out.right.plain.length) return told;
    if (told) for (const side of ["left", "right"] as const) for (const kind of ["none", "dashed", "plain"] as const) out[side][kind].push(...told[side][kind]);
    return { ...out, merged: [...out.merged, ...(told?.merged ?? [])] };
  }
  /** The painted ground where roads of these part inside a box, each once. */
  *gores(roads: Iterable<StreetLine>, [west, north, east, south]: Box): Generator<Gore> {
    const seen = new Set<Key>();
    for (const line of roads) {
      if (!line.fast) continue;
      for (const [index, point] of line.latlng.entries()) {
        const [x, y] = line.points[index];
        if (x < west || x >= east || y < north || y >= south) continue;
        const key = keyOf(point);
        if (seen.has(key)) continue;
        seen.add(key);
        yield* this.paintedOff().gores.get(key) ?? [];
      }
    }
  }

  /** Which lines between a road's lanes part one that leaves it, or has come in on it, from the others, past one of its ends: the strip to their left, and how far past the end the roads part. */
  private partedPast(line: StreetLine, out: 1 | -1, within: number): { after: number; far: number }[] {
    const met = this.meeting(keyOf(line.latlng[out === 1 ? line.latlng.length - 1 : 0]));
    const end = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead !== out);
    if (!end) return [];
    const mine = carriagewayOf(line);
    const lanes = mine.strips.flatMap(({ lane }, i) => (lane.kind === "car" || lane.kind === "bus" ? [i] : []));
    if (met!.fan?.whole === end) {
      const counts = met!.fan.parts.map((arm) => laneCount(carriagewayOf(arm.line)));
      if (out === -1) counts.reverse();
      // Each lane goes one way alone: else it's not told where the one ends.
      if (counts.reduce((sum, count) => sum + count, 0) !== lanes.length) return [];
      return counts.slice(0, -1).map((_, i) => ({ after: lanes[counts.slice(0, i + 1).reduce((sum, count) => sum + count, 0) - 1], far: 0 }));
    }
    const next = met!.on.get(end);
    const left = next && within - lengthOf(next.line);
    if (!next || !next.line.fast || !oneWay(next.line)) return [];
    const round = next.ahead !== end.ahead ? false : true;
    const theirs = carriagewayOf(next.line, round);
    const pairs = new Map(goingOn(mine, theirs).map(([i, j]) => [j, i]));
    // Its own far end, however it's drawn.
    const beyond = left! > -lengthOf(next.line) ? this.partedPast(next.line, next.ahead, left!) : [];
    return beyond.flatMap(({ after, far }) => {
      const seen = round ? theirs.strips.length - 2 - after : after;
      const [a, b] = [pairs.get(seen), pairs.get(seen + 1)];
      return a !== undefined && b === a + 1 && far + lengthOf(next.line) < within ? [{ after: a, far: far + lengthOf(next.line) }] : [];
    });
  }
  /** The lines along a one-way fast road that part a lane for leaving it or coming in on it from the others: whole the last or first metres, then broad and dashed. */
  private marksOn(line: StreetLine): ReadonlyMap<number, LaneMark> {
    const out = new Map<number, LaneMark>();
    if (!oneWay(line)) return out;
    const drives = line.tags.oneway === "-1" ? -1 : 1;
    const length = lengthOf(line);
    for (const way of [1, -1] as const) {
      const leaving = way === drives;
      const [whole, broad] = leaving ? [30, 190] : [24, 140];
      for (const { after, far } of this.partedPast(line, way, broad)) {
        let mark = out.get(after);
        if (!mark) out.set(after, (mark = { solid: [], broad: [] }));
        const reach = (from: number, to: number): Stretch => (way === 1 ? [length - to, length - from] : [from, to]);
        if (far < whole) mark.solid.push(reach(0, whole - far));
        mark.broad.push(reach(Math.max(0, whole - far), broad - far));
      }
    }
    return out;
  }

  /**
   * How two roads that leave a junction close beside each other part: on
   * which side of the one the other lies (1 its right, going out), how far
   * out its kerb there is `clear` of the other, and how far out its middle
   * is `out` of the other's carriageway.
   */
  private parting(arm: Arm, other: Arm) {
    const { run } = this.course(arm.line);
    const most = Math.min(kerbReach, arm.ahead === 1 ? lengthOf(arm.line) - arm.at : arm.at);
    const [kerbs, theirs] = [arm.line.kerbs, other.line.kerbs];
    let side: 1 | -1 = 1;
    let out: number | undefined;
    for (let far = 0; far < most; far += 3) {
      const { at } = placeAt(run, arm.at + arm.ahead * far);
      const near = nearest(other.line, at);
      if (near.beyond) break;
      // Which way the other lies, seen going out from the junction.
      const to: W = [near.foot[0] - at[0], near.foot[1] - at[1]];
      if (near.distance > 0.5) side = cross(arm.dir, to) > 0 ? 1 : -1;
      const own = (side === 1) === (arm.ahead === 1) ? kerbs[1] : -kerbs[0];
      const reach = near.offset > 0 ? theirs[1] : -theirs[0];
      if (out === undefined && near.distance > reach) out = far;
      if (near.distance > own + reach) return { side, clear: far, out: out ?? far };
    }
    return { side, clear: most, out: out ?? most };
  }

  /**
   * How far past the end of a way (`sign` 1: the one it's drawn to) the
   * street goes on before it comes to a junction: none where it ends at one.
   */
  toJunction(line: StreetLine, sign: 1 | -1) {
    let far = 0;
    let way = line;
    let out: 1 | -1 = sign;
    // Nothing painted for a junction is farther off than this.
    while (far < 80) {
      const last = out === 1 ? way.latlng.length - 1 : 0;
      const met = this.meeting(keyOf(way.latlng[last]));
      const end = met?.arms.find((arm) => arm.line === way && arm.ends && arm.ahead !== out);
      const next = end && met!.on.get(end);
      if (!next || this.isJunction(way, last)) return far;
      way = next.line;
      out = next.ahead;
      const inside = way.at.slice(1, -1).filter((_, i) => this.isJunction(way, i + 1));
      if (inside.length) return far + (out === 1 ? inside[0] : lengthOf(way) - inside[inside.length - 1]);
      far += lengthOf(way);
    }
    return far;
  }
  /** Whether other streets meet a road at one of its points, not driveways alone. */
  private isJunction(line: StreetLine, index: number) {
    const met = this.meeting(keyOf(line.latlng[index]));
    return Boolean(met && met.arms.filter((arm) => !arm.line.minor).length > 2);
  }

  /** The corners where the given roads meet others inside a box, each once: with a driveway on the ground (`minor`), without, or all. */
  *corners(roads: Iterable<StreetLine>, [west, north, east, south]: Box, minor?: boolean): Generator<Corner> {
    const seen = new Set<Key>();
    for (const line of roads)
      for (const [index, point] of line.latlng.entries()) {
        const [x, y] = line.points[index];
        if (x < west || x >= east || y < north || y >= south) continue;
        const key = keyOf(point);
        if (seen.has(key)) continue;
        seen.add(key);
        const met = this.meeting(key);
        if (!met) continue;
        let made = this.made.get(key);
        if (!made) this.made.set(key, (made = [...cornersOf(met, (arm, side, far) => this.kerbLine(arm, side, far), (road) => this.kerbed(road), [x, y]), ...this.cornersBeyond(met, [x, y])]));
        for (const corner of made) if (minor === undefined || minor === corner.minor) yield corner;
      }
  }

  /**
   * The corners between a junction's streets and those of the next one along
   * the way between them, where their kerbs meet before they come to it: two
   * arms of a roundabout side by side, or two streets that leave another a
   * few metres apart. Followed round the block, each to the next clockwise.
   */
  private *cornersBeyond({ arms }: Meeting, at: W): Generator<Corner> {
    for (const [i, from] of arms.entries()) {
      let next: Arm | undefined = arms[(i + 1) % arms.length];
      let far = 0;
      for (let steps = 0; steps < 3 && next && next.line !== from.line; steps++) {
        const beyond = this.nextMeeting(next, blockReach - far);
        if (!beyond) break;
        far += beyond.far;
        const { met, index } = beyond;
        const { line, ahead }: Arm = next;
        const back = met.arms.findIndex((arm) => arm.line === line && arm.ahead !== ahead && arm.at === line.at[index]);
        next = back < 0 ? undefined : met.arms[(back + 1) % met.arms.length];
        if (!next || next.line === from.line) break;
        const made = cornerBeyond(from, next, this.kerbLine(from, "right"), this.kerbLine(next, "left"), at, blockReach);
        if (made) yield { ...made, kerb: this.kerbed(from.line) || this.kerbed(next.line) ? made.kerb : undefined };
      }
    }
  }
  /** How far it is along a road, out from one of its places, to where the corners of the next junction begin; none within some metres. */
  roomBefore(line: StreetLine, at: number, ahead: 1 | -1): number {
    const from = line.at.reduce((best, one, index) => (Math.abs(one - at) < Math.abs(line.at[best] - at) ? index : best), 0);
    const next = this.nextMeeting({ line, ahead, at: line.at[from] } as Arm, 40);
    if (!next) return Infinity;
    const broad = next.met.arms.filter((arm) => arm.line !== line && next.met.on.get(arm)?.line !== line).map(({ left, right }) => Math.max(left, right));
    return Math.max(0, next.far - Math.max(0, ...broad) - mouthCorner);
  }
  /** Where a bridge's parapet leaves off by its ends, on each side of it, for a street that comes in there and its corner. */
  mouths(line: StreetLine): { left: Stretch[]; right: Stretch[] } {
    const out = { left: [] as Stretch[], right: [] as Stretch[] };
    for (const [index, point] of line.latlng.entries()) {
      const met = this.meeting(keyOf(point));
      const own = met?.arms.find((arm) => arm.line === line);
      if (!met || !own || met.fan) continue;
      const along: W = own.ahead === 1 ? own.dir : [-own.dir[0], -own.dir[1]];
      for (const arm of met.arms) {
        const aside = cross(along, arm.dir);
        if (arm.line === line || met.on.get(own) === arm || Math.abs(aside) < 0.34) continue;
        const reach = Math.max(arm.left, arm.right) / Math.max(0.5, Math.abs(aside)) + cornerRadius(own, arm);
        out[aside > 0 ? "right" : "left"].push([line.at[index] - reach, line.at[index] + reach]);
      }
    }
    return out;
  }
  /** The next junction out along an arm, where that's within some metres, and which of its way's points it's at. */
  private nextMeeting({ line, ahead, at }: Arm, within: number): { met: Meeting; index: number; far: number } | undefined {
    for (let index = line.at.indexOf(at) + ahead; line.latlng[index]; index += ahead) {
      const far = Math.abs(line.at[index] - at);
      if (far > within) return undefined;
      const met = this.meeting(keyOf(line.latlng[index]));
      if (met && met.arms.length > 2) return { met, index, far };
    }
    return undefined;
  }

  /** A road's two kerbs as they're drawn, with how far along it each of their points lies. */
  private kerbLines(line: StreetLine): { left: Run; right: Run } {
    let known = this.kerbs.get(line);
    if (!known) {
      const { run, course } = this.course(line);
      const [left, right] = edgesAlong(run, line.perMetre, (i) => this.kerbsAt(line, run.at[i]), course);
      this.kerbs.set(line, (known = { left: { points: left, at: run.at }, right: { points: right, at: run.at } }));
    }
    return known;
  }
  /** An arm's kerb on one side of it, outward from the junction; a fast road's on from way to way, where another parts from it. */
  private kerbLine(arm: Arm, side: "left" | "right", far?: "nose" | "swing"): KerbLine {
    // One that's drawn may be cut into short ways by what changes along it.
    far ??= arm.line.planned && !isRound(arm.line) && arm.line.road ? "swing" : undefined;
    if (far) return this.outward(arm, side, "kerb", far === "nose" ? 200 : 45, far === "swing").flatMap(({ at }, i, all) => (i && at[0] === all[i - 1].at[0] && at[1] === all[i - 1].at[1] ? [] : [at]));
    const { line, ahead, at } = arm;
    const kerb = this.kerbLines(line)[ahead === 1 ? side : side === "left" ? "right" : "left"];
    const points = slice(kerb, ahead === 1 ? at : Math.max(0, at - kerbReach), ahead === 1 ? Math.min(lengthOf(line), at + kerbReach) : at)?.points ?? [];
    return unfolded(ahead === 1 ? points : [...points].reverse(), line.perMetre);
  }

  /** How far along a tunnel its mouths lie: the ends where it goes on in a road above ground. */
  portals(line: StreetLine): number[] {
    return [0, line.latlng.length - 1].filter((index) => this.spots.has(keyOf(line.latlng[index]))).map((index) => line.at[index]);
  }

  /** The road out of a tunnel's mouth at one of its ends: where along it that is, and the way out. */
  outOf(line: StreetLine, at: number): { line: StreetLine; at: number; ahead: 1 | -1 } | undefined {
    const here = this.spots.get(keyOf(line.latlng[at ? line.latlng.length - 1 : 0]));
    const out = here?.find(({ line: road, index }) => !road.minor && (index === 0 || index === road.latlng.length - 1));
    return out && { line: out.line, at: out.line.at[out.index], ahead: out.index ? -1 : 1 };
  }
  /** At which of its ends the grass along a road comes in to it: where it goes up on a bridge, on in a road that has none, or into another at a junction. */
  verged(line: StreetLine): [start: boolean, end: boolean] {
    const stops = (index: number) => {
      const met = this.meeting(keyOf(line.latlng[index]));
      const end = met?.arms.find((arm) => arm.line === line && arm.ends);
      if (!met || !end) return !this.spots.get(keyOf(line.latlng[index]))?.some((spot) => spot.line !== line) && (Boolean(line.planned) || !this.outside(line, index));
      const next = met.on.get(end)?.line ?? met.halves.get(end)?.whole.line;
      if (next) return !next.green;
      const halves = [...met.halves].flatMap(([arm, { whole }]) => (whole === end ? [arm.line] : []));
      if (halves.length) return !halves.some((half) => half.green);
      return met.fan ? !met.arms.some((arm) => arm !== end && arm.line.green) : !met.arms.some((arm) => isRound(arm.line));
    };
    return [stops(0), stops(line.latlng.length - 1)];
  }
  /** Whether a road ends in a tunnel's mouth there, or where no more of it has been read: a drawn one is read whole, and ends where it does. */
  private outside(line: StreetLine, index: number) {
    return this.spots.get(keyOf(line.latlng[index]))?.length === 1;
  }

  /** Which of a bridge's ends are its own, not where it goes on in another. */
  bridgeEnds(line: StreetLine): { start: boolean; end: boolean } {
    const own = (index: number) => {
      const key = keyOf(line.latlng[index]);
      const met = this.meeting(key);
      const end = met?.arms.find((arm) => arm.line === line && arm.ends);
      const next = end && (met!.on.get(end) ?? met!.halves.get(end)?.whole);
      if (next) return next.line.layer < line.layer;
      const others = [...(this.spots.get(key) ?? []), ...(this.feet.get(key) ?? [])];
      return !others.some((one) => one.line !== line && one.line.layer >= line.layer);
    };
    return { start: own(0), end: own(line.latlng.length - 1) };
  }

  /** A roundabout's middle, in world pixels, the first of its ways, the layer it's on, what goes through its island, and the island's edge, `inset` metres in from the asphalt round it; none for one not all read, or that doesn't close. */
  islandOf(line: StreetLine): Island | undefined {
    return this.once(line, "island", () => ({ island: this.islandIn(line) })).island;
  }
  private islandIn(line: StreetLine): Island | undefined {
    const ways: { line: StreetLine; ahead: 1 | -1 }[] = [];
    let way: { line: StreetLine; ahead: 1 | -1 } | undefined = { line, ahead: 1 };
    while (way && !ways.some((one) => one.line === way!.line)) {
      ways.push(way);
      const { line: one, ahead }: { line: StreetLine; ahead: 1 | -1 } = way;
      const met: Meeting | undefined = this.meeting(keyOf(one.latlng[ahead === 1 ? one.latlng.length - 1 : 0]));
      const end: Arm | undefined = met?.arms.find((arm) => arm.line === one && arm.ends && arm.ahead !== ahead);
      const next: Arm | undefined = end && met!.on.get(end);
      way = next && isRound(next.line) ? { line: next.line, ahead: next.ahead } : undefined;
    }
    const [first, last] = [line.latlng[0], line.latlng[line.latlng.length - 1]];
    if (!way && keyOf(first) !== keyOf(last)) return undefined;
    const points = ways.flatMap(({ line: one, ahead }) => (ahead === 1 ? this.course(one).run.points : [...this.course(one).run.points].reverse()).slice(0, -1));
    // The middle of its area, from its first point, so what's left of the numbers is where it lies.
    const [ox, oy] = points[0];
    let [area, x, y] = [0, 0, 0];
    for (const [i, [px, py]] of points.entries()) {
      const [qx, qy] = points[(i + 1) % points.length];
      const part = (px - ox) * (qy - oy) - (qx - ox) * (py - oy);
      area += part;
      x += (px + qx - 2 * ox) * part;
      y += (py + qy - 2 * oy) * part;
    }
    if (!area) return undefined;
    const at: W = [ox + x / (3 * area), oy + y / (3 * area)];
    // Its middle lies to the right of the way it's followed, where that goes clockwise.
    const inner = area > 0 ? 1 : -1;
    const edge = (inset: number) =>
      ways.flatMap(({ line: one, ahead }) => {
        const { run, course } = this.course(one);
        const side = inner * ahead;
        const [left, right] = edgesAlong(run, one.perMetre, (i) => [this.kerbsAt(one, run.at[i])[0] - inset, this.kerbsAt(one, run.at[i])[1] + inset], course);
        const points = side > 0 ? right : left;
        return (ahead === 1 ? points : [...points].reverse()).slice(0, -1);
      });
    const reaches = edge(0).map((point) => Math.hypot(point[0] - at[0], point[1] - at[1]) / line.perMetre);
    // On its ways' lowest layer: some of them may be bridges.
    const layer = Math.min(...ways.map((one) => one.line.layer));
    const through = () => {
      const ring = edge(2.5);
      // A dozen places round it, and in towards its middle.
      const within = ring.filter((_, i) => i % Math.max(1, Math.floor(ring.length / 12)) === 0).flatMap((point) => [0, 0.35, 0.7, 1].map((share): W => [at[0] + (point[0] - at[0]) * share, at[1] + (point[1] - at[1]) * share]));
      const lowest = Math.min(...within.map((point) => this.lowestRoad(point)));
      return lowest === Infinity ? undefined : lowest;
    };
    return { at, edge, layer, through, reach: Math.min(...reaches), first: ways.reduce((a, b) => (b.line.id < a.line.id ? b : a)).line };
  }
  /** The planned road that runs through a roundabout's island, as a busway does. */
  throughIsland({ at, reach, layer }: Island): StreetLine | undefined {
    let through: StreetLine | undefined;
    this.near(at, at, halfRoad, (line) => {
      if (through || !line.planned || line.layer !== layer || isRound(line)) return;
      const { distance, along } = nearest(line, at);
      if (distance < reach * 0.7 && along > reach && lengthOf(line) - along > reach) through = line;
    });
    return through;
  }
  /** Whether a roundabout lies on a road with grass along it: one of those that meet it is. */
  onGreen(line: StreetLine) {
    return line.layer === 0 && !line.kerbed && !line.tags.bridge && line.latlng.some((point) => this.spots.get(keyOf(point))?.some((spot) => spot.line.green && spot.line.layer === 0));
  }

  /** The ends of a road where what comes to them gives way: at a roundabout, and where a ramp ends in a road; how far along it they are, and the way there. */
  givesWay(line: StreetLine): { at: number; way: 1 | -1 }[] {
    if (line.minor || !line.road || line.tunnel || isRound(line)) return [];
    return ([1, -1] as const).flatMap((way) => {
      if (oneWay(line) && way !== (line.tags.oneway === "-1" ? -1 : 1)) return [];
      const met = this.meeting(keyOf(line.latlng[way === 1 ? line.latlng.length - 1 : 0]));
      const end = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead !== way);
      // Not where it goes on, or parts in its two ways.
      if (!end || met!.fan || met!.on.has(end) || met!.halves.has(end) || [...met!.halves.values()].some(({ whole }) => whole === end)) return [];
      const ring = met!.arms.some((arm) => isRound(arm.line));
      const others = met!.arms.filter((arm) => arm !== end && !arm.line.minor);
      // A drawn road that ends in another that goes on past it, where no one walks.
      const yields = Boolean(line.planned) && line.fast && others.length > 1 && others.some((arm) => arm.line.fast && !isLink(arm.line) && (!arm.ends || met!.on.has(arm)));
      // A planned street buses or trams run in has the right of way of what comes in on it.
      const transit = others.length > 1 && others.some((arm) => arm.line.laid && arm.line !== line && (!arm.ends || met!.on.has(arm)) && arm.line.lanes.some(({ kind, rails }) => kind === "bus" || kind === "tram" || rails));
      if (!ring && !yields && !transit && !(isLink(line) && line.fast && others.length > 1 && others.some((arm) => !isLink(arm.line)))) return [];
      return [{ at: way === 1 ? lengthOf(line) : 0, way }];
    });
  }

  /** Whether a cycleway goes over a road at one of its points, from one side to the other. */
  private ridden(line: StreetLine, index: number) {
    const ways = this.rides.get(keyOf(line.latlng[index]));
    if (!ways || ways.length < 2 || line.minor) return false;
    const dir = index ? heading(line.points[index - 1], line.points[index]) : heading(line.points[0], line.points[1]);
    const sides = ways.map((way) => cross(dir, way));
    return sides.some((side) => side > 0.5) && sides.some((side) => side < -0.5);
  }

  /** How a path's or a cycleway's ends are cut where it goes on in another: none where it ends, or where more than two meet. */
  footEnds(line: StreetLine): Pick<Course, "start" | "end"> {
    const cut = (index: number): Turn | undefined => {
      const here = this.feet.get(keyOf(line.latlng[index]));
      if (here?.length !== 2 || here[0].line === here[1].line) return undefined;
      const [own, other] = here[0].line === line ? here : [here[1], here[0]];
      const mid = heading([0, 0], [own.dir[0] - other.dir[0], own.dir[1] - other.dir[1]]);
      const straight = dot(mid, own.dir);
      // Doubling back, they lie over each other as they are.
      if (straight < 0.45) return undefined;
      const n = rightOf(mid);
      return { n: index ? [-n[0], -n[1]] : n, scale: 1 / straight };
    };
    return { start: cut(0), end: cut(line.latlng.length - 1) };
  }
  /** The ends of a path or a cycleway that others meet at an angle, to be rounded together there. */
  footMeets(line: StreetLine): W[] {
    return [0, line.latlng.length - 1].flatMap((index) => {
      const here = this.feet.get(keyOf(line.latlng[index]));
      if (!here || here.length < 2) return [];
      return here.some((a) => here.every((b) => a === b || dot(a.dir, b.dir) > -0.8)) ? [line.points[index]] : [];
    });
  }

  /**
   * The stretch of a way that's drawn: a path that ends on a driveway stops
   * at its edge, a street that ends in a pedestrian street at that one's.
   */
  drawnTo(line: StreetLine): Stretch {
    const last = line.latlng.length - 1;
    const cut = (index: number) => {
      const key = keyOf(line.latlng[index]);
      const dir = heading(line.points[index], line.points[index ? last - 1 : 1]);
      const by = (half: number, way: W) => half / Math.max(0.5, Math.abs(cross(dir, way)));
      const roads = this.spots.get(key);
      if (line.road) {
        const square = this.walks.get(key);
        return square && roads?.length === 1 ? by(square.half, square.dir) : 0;
      }
      if (!roads?.length || roads.some((road) => !road.line.minor || road.line.layer !== line.layer) || (this.feet.get(key)?.length ?? 0) > 1) return 0;
      return Math.max(...roads.map(({ line: road, index: at }) => by((road.kerbs[1] - road.kerbs[0]) / 2, heading(road.points[Math.max(0, at - 1)], road.points[at ? at : 1]))));
    };
    const [from, to] = [cut(0), lengthOf(line) - cut(last)];
    return to - from > 0.5 ? [from, to] : [0, lengthOf(line)];
  }

  /**
   * How far off the nearest kerb lies on each side of a way at a place on
   * it where it heads `dir`, in metres: of the roads that run along it, on
   * its layer, within `reach`.
   */
  kerbsBeside(way: StreetLine, at: W, dir: W, reach: number): { left?: number; right?: number; roads: StreetLine[] } {
    const right = rightOf(dir);
    const out: { left?: number; right?: number; roads: StreetLine[] } = { roads: [] };
    // The widest street's kerb lies some 15 m from its line.
    this.near(at, at, 18 * way.perMetre, (line, index) => {
      if (line.layer !== way.layer) return;
      const [ax, ay] = line.points[index];
      const dx = line.points[index + 1][0] - ax;
      const dy = line.points[index + 1][1] - ay;
      // Beside this stretch of it, and going its way: most aren't, so asked first.
      const span = dx * dx + dy * dy;
      const t = ((at[0] - ax) * dx + (at[1] - ay) * dy) / span;
      if (t < 0 || t > 1) return;
      const same = dx * dir[0] + dy * dir[1];
      if (same * same < 0.81 * span) return;
      const along = line.at[index] + (line.at[index + 1] - line.at[index]) * t;
      if (this.hides(line, along)) return;
      const offset = ((ax + dx * t - at[0]) * right[0] + (ay + dy * t - at[1]) * right[1]) / line.perMetre;
      const [left, far] = this.kerbsAt(line, along);
      const from = same > 0 ? offset + left : offset - far;
      const to = same > 0 ? offset + far : offset - left;
      if (from > 0 && from <= reach) out.right = Math.min(out.right ?? Infinity, from);
      if (to < 0 && -to <= reach) out.left = Math.min(out.left ?? Infinity, -to);
      if ((from > 0 && from <= reach) || (to < 0 && -to <= reach)) out.roads.push(line);
    });
    return out;
  }

  /**
   * A sidewalk drawn beside its street: OpenStreetMap gives its middle, not
   * its width, so it's widened to the kerb where that's within `reach` metres,
   * as a sidewalk lies, rather than a gap left that no one knows of.
   */
  sidewalk(line: StreetLine, bend: number, reach: number): { run: Run; course: Course } {
    const known = this.sidewalks.get(line);
    if (known) return known;
    // Looked at every few metres, as kerbs come and go.
    const run = smoothed(line, bend, undefined, [[0, lengthOf(line)]], 5);
    const half = line.centre;
    // Well in under the asphalt, so no sliver shows between them where the kerb swings.
    const under = 0.6;
    const edges = run.points.map((at, i): [number, number] => {
      const { left, right, roads } = this.kerbsBeside(line, at, heading(run.points[Math.max(0, i - 1)], run.points[Math.min(run.points.length - 1, i + 1)]), half + reach);
      for (const road of roads) this.walked.add(road);
      return [-Math.max(half, (left ?? 0) + under), Math.max(half, (right ?? 0) + under)];
    });
    let near = 0;
    const shift = (at: number, offset: number) => {
      // Asked in order along it, mostly.
      while (near > 0 && run.at[near] > at) near--;
      while (near < run.at.length - 2 && run.at[near + 1] < at) near++;
      const [a, b] = [edges[near], edges[Math.min(near + 1, edges.length - 1)]];
      const side = offset < 0 ? 0 : 1;
      return mix(a[side], b[side], Math.max(0, Math.min(1, (at - run.at[near]) / ((run.at[near + 1] ?? at) - run.at[near] || 1))));
    };
    const made = { run, course: { shift, length: lengthOf(line), ...this.footEnds(line) } };
    this.sidewalks.set(line, made);
    return made;
  }

  /** The road at a place: how far along it that is, how far right of its line, and its way there. */
  private roadAt(at: W, layer: number) {
    let found: { line: StreetLine; along: number; offset: number; dir: W; kerbs: [number, number] } | undefined;
    this.near(at, at, halfRoad, (line, index) => {
      if (line.layer !== layer) return;
      const [a, b] = [line.points[index], line.points[index + 1]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const span = dx * dx + dy * dy;
      const t = ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / span;
      if (t < 0 || t > 1) return;
      const along = line.at[index] + (line.at[index + 1] - line.at[index]) * t;
      const offset = (dx * (at[1] - a[1]) - dy * (at[0] - a[0])) / Math.sqrt(span) / line.perMetre;
      if (Math.abs(offset) > farKerb) return;
      const kerbs = this.kerbsAt(line, along);
      if (offset < kerbs[0] || offset > kerbs[1] || this.hides(line, along)) return;
      if (!found || Math.abs(offset) < Math.abs(found.offset)) found = { line, along, offset, dir: heading(a, b), kerbs };
    });
    return found;
  }
  /** Which way the road at a place runs. */
  roadDir(at: W, layer: number): W | undefined {
    return this.roadAt(at, layer)?.dir;
  }
  /** Where a tree by a road stands: one too near its kerb, which we guess at, for a lane between them (`room`), on the sidewalk past it. */
  beside(at: W, layer: number, room = islandRoom): W {
    const road = this.roadAt(at, layer);
    if (!road) return at;
    const [left, right] = [road.offset - road.kerbs[0], road.kerbs[1] - road.offset];
    if (Math.min(left, right) > room) return at;
    const by = left < right ? -left - 0.7 : right + 0.7;
    const out = rightOf(road.dir);
    const moved: W = [at[0] + out[0] * by * road.line.perMetre, at[1] + out[1] * by * road.line.perMetre];
    // Between two ways side by side there's no sidewalk there: it stands where it is.
    return this.roadAt(moved, layer) ? at : moved;
  }
  /** Whether a street or a marked crossing goes through between two places on a road. */
  passes(a: W, b: W, layer: number) {
    const steps = 4;
    for (let k = 0; k <= steps; k++) {
      const at: W = [a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps];
      const road = this.roadAt(at, layer);
      if (!road || this.gaps(road.line).paint.some(([from, to]) => road.along > from && road.along < to)) return true;
    }
    return false;
  }

  /** The lowest layer one of today's roads lies in at a place; endless where there's none: a planned one ends at a roundabout, however broad. */
  private lowestRoad(at: W): number {
    const layers = new Set<number>();
    this.near(at, at, halfRoad, ({ layer, planned }) => !planned && layers.add(layer));
    return Math.min(...[...layers].filter((layer) => this.onRoad(at, layer, 0, true)));
  }

  /** Whether a place on the ground lies in one of today's streets, with its sidewalks, or in a corner of it; driveways aside, and those among `but`. */
  inStreet(at: W, but?: Pick<ReadonlyMap<StreetLine, unknown>, "has">) {
    let found = false;
    const seen = new Set<StreetLine>();
    this.near(at, at, halfRoad, (line) => {
      if (found || line.planned || line.minor || line.layer !== 0 || seen.has(line) || but?.has(line)) return;
      seen.add(line);
      const { offset, beyond, along } = nearest(line, at);
      if (beyond || this.hides(line, along)) return;
      const width = totalWidth(line.lanes);
      found = offset > Math.min(-line.centre, line.kerbs[0] - 2.5) && offset < Math.max(width - line.centre, line.kerbs[1] + 2.5);
    });
    return found;
  }
  /** Whether a place lies on a road's carriageway, or within `slack` metres of it. */
  onRoad(at: W, layer: number, slack: number, todays = false) {
    let found = false;
    this.near(at, at, halfRoad, (line, index) => {
      if (found || line.layer !== layer || (todays && line.planned)) return;
      const [a, b] = [line.points[index], line.points[index + 1]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const span = dx * dx + dy * dy;
      const t = ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / span;
      if (t < 0 || t > 1) return;
      const along = line.at[index] + (line.at[index + 1] - line.at[index]) * t;
      const offset = (dx * (at[1] - a[1]) - dy * (at[0] - a[0])) / Math.sqrt(span) / line.perMetre;
      // Most aren't near it, so asked first.
      if (Math.abs(offset) > farKerb + slack) return;
      const [left, right] = this.kerbsAt(line, along);
      found = offset > left - slack && offset < right + slack && !this.hides(line, along);
    });
    return found;
  }

  /** Whether the traffic that comes to a place on a road, along it (1) or against it, has come some way since the last junction; not where that's not known. */
  comesFar(line: StreetLine, at: number, sign: 1 | -1) {
    const far = 14;
    const end = sign === 1 ? at : lengthOf(line) - at;
    if (line.latlng.some((_, index) => (at - line.at[index]) * sign > 0.5 && (at - line.at[index]) * sign < far && this.isJunction(line, index))) return false;
    // Its own way starts closer than that: on along the one before, if it's one street.
    if (end >= far) return true;
    const before = this.meeting(keyOf(line.latlng[sign === 1 ? 0 : line.latlng.length - 1]));
    const own = before?.arms.find((arm) => arm.line === line && arm.ends);
    const next = own && before!.on.get(own);
    return Boolean(next && before!.arms.length === 2 && lengthOf(next.line) > far - end);
  }

  /** The stretches of a way, a crossing, that lie over a road's carriageway, and the way the road runs there. */
  carriagewaysUnder(line: StreetLine): { from: number; to: number; dir: W; roads: { road: StreetLine; at: number }[] }[] {
    const out: { from: number; to: number; dir: W; roads: { road: StreetLine; at: number }[] }[] = [];
    for (const { road, along, slant, at } of this.crossed(line)) {
      if (this.hides(road, at)) continue;
      // The road runs to the crossing's right (`slant` positive) or left, its own right behind or ahead.
      const [left, right] = this.kerbsAt(road, at);
      const [before, after] = slant > 0 ? [right, -left] : [-left, right];
      const share = 1 / Math.max(0.35, Math.abs(slant));
      // The way the street runs there, not a short piece of it by the junction.
      const [back, on] = [placeAt(road, Math.max(0, at - 9)).at, placeAt(road, Math.min(lengthOf(road), at + 9)).at];
      const dir = heading(back, on);
      out.push({ from: along - before * share, to: along + after * share, dir, roads: [{ road, at }] });
    }
    const joined: typeof out = [];
    for (const one of out.sort((a, b) => a.from - b.from)) {
      const last = joined.at(-1);
      // Less than a stripe between two is no island.
      if (last && one.from <= last.to + 0.6) {
        last.to = Math.max(last.to, one.to);
        last.roads.push(...one.roads);
      }
      else joined.push(one);
    }
    return joined;
  }

  /**
   * The stretches of a planned street that others come in on, on each side
   * of it: where its own strips there stop. It reaches `left` and `right`
   * metres out from its line. Driveways cross a sidewalk that runs on, so
   * they're left out. And where it comes out of a roundabout that it begins
   * or ends in the middle of (`from`, `to`).
   */
  crossing(line: GroundLine, left: number, right: number): { left: Stretch[]; right: Stretch[]; from?: number; to?: number } {
    const out: { left: Stretch[]; right: Stretch[] } = { left: [], right: [] };
    let [from, to]: (number | undefined)[] = [];
    const take = (along: number, slant: number, road: StreetLine, sides: readonly ("left" | "right")[]) => {
      const reach = Math.max(-road.kerbs[0], road.kerbs[1]) / Math.max(0.5, Math.abs(slant)) + 1;
      for (const side of sides) out[side].push([along - reach, along + reach]);
    };
    for (const { road, along, slant, at } of this.crossed(line)) {
      if (road.minor || this.hides(road, at)) continue;
      // Round it to the left, as it's driven: what's inside is on that side.
      if (isRound(road)) {
        if (slant < 0 && along < ringReach) from = Math.max(from ?? 0, along);
        if (slant > 0 && lengthOf(line) - along < ringReach) to = Math.min(to ?? Infinity, along);
      }
      // One that ends just past the middle comes in on the other side alone.
      const [behind, ahead] = slant > 0 ? (["left", "right"] as const) : (["right", "left"] as const);
      const half = Math.min(left, right);
      take(along, slant, road, [...(at > half ? [behind] : []), ...(lengthOf(road) - at > half ? [ahead] : [])]);
    }
    // Those that end at it, on today's middle of the street rather than the plan's.
    const close = new Set<StreetLine>();
    const widest = Math.max(left, right);
    for (let i = 0; i < line.points.length - 1; i++) this.near(line.points[i], line.points[i + 1], widest * line.perMetre, (road) => close.add(road));
    for (const road of close) {
      if (road.minor || road.layer !== 0) continue;
      const last = road.points.length - 1;
      for (const [end, next] of [
        [0, 1],
        [last, last - 1],
      ]) {
        const near = nearest(line, road.points[end]);
        if (near.beyond || near.offset > right || near.offset < -left) continue;
        const slant = cross(near.dir, heading(road.points[end], road.points[next]));
        if (Math.abs(slant) > 0.5) take(near.along, slant, road, [slant > 0 ? "right" : "left"]);
      }
    }
    return { left: joined(out.left), right: joined(out.right), ...(from !== undefined && { from }), ...(to !== undefined && { to }) };
  }

  /** The roads a line crosses, how far along it and along them, the way they run there and the sine of the angle from it to them. */
  private crossed(line: GroundLine): { road: StreetLine; along: number; at: number; dir: W; slant: number }[] {
    const out: { road: StreetLine; along: number; at: number; dir: W; slant: number }[] = [];
    for (let i = 0; i < line.points.length - 1; i++) {
      const [p, q] = [line.points[i], line.points[i + 1]];
      const dir = heading(p, q);
      const seen = new Set<number>();
      this.near(p, q, 0, (road, index) => {
        const share = crossingShare(p, q, road.points[index], road.points[index + 1]);
        // By its way's number and its place on it: a way has 2000 points at most.
        const segment = road.id * 2048 + index;
        if (share === undefined || seen.has(segment)) return;
        seen.add(segment);
        const runs = heading(road.points[index], road.points[index + 1]);
        const slant = cross(dir, runs);
        // One that runs along it, more than across it, is the same street.
        if (Math.abs(slant) < 0.5) return;
        const met: W = [p[0] + (q[0] - p[0]) * share, p[1] + (q[1] - p[1]) * share];
        const [a, b] = [road.points[index], road.points[index + 1]];
        const part = Math.hypot(met[0] - a[0], met[1] - a[1]) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
        out.push({ road, along: line.at[i] + (line.at[i + 1] - line.at[i]) * share, at: road.at[index] + (road.at[index + 1] - road.at[index]) * part, dir: runs, slant });
      });
    }
    return out;
  }
}

/** A drawn roundabout as the circle its places lie on, to within what they're rounded to; none where it's another shape. */
function circleOf({ points, at, perMetre }: StreetLine): Run | undefined {
  const last = points.length - 1;
  if (last < 6 || Math.hypot(points[0][0] - points[last][0], points[0][1] - points[last][1]) > 0.01 * perMetre) return undefined;
  // By how far round it each lies on, not by how many there are.
  let [x, y, sum] = [0, 0, 0];
  for (let i = 1; i <= last; i++) {
    const far = at[i] - at[i - 1];
    x += ((points[i][0] + points[i - 1][0]) / 2) * far;
    y += ((points[i][1] + points[i - 1][1]) / 2) * far;
    sum += far;
  }
  const middle: W = [x / sum, y / sum];
  const reaches = points.map(([px, py]) => Math.hypot(px - middle[0], py - middle[1]));
  const reach = reaches.reduce((all, one) => all + one, 0) / reaches.length;
  if (reaches.some((one) => Math.abs(one - reach) > 0.45 * perMetre)) return undefined;
  const run: Run = { points: [], at: [] };
  const angles = points.map(([px, py]) => Math.atan2(py - middle[1], px - middle[0]));
  for (let i = 1; i <= last; i++) {
    let turn = angles[i] - angles[i - 1];
    turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
    const count = Math.max(1, Math.ceil((Math.abs(turn) * reach) / perMetre / 0.8));
    for (let k = i > 1 ? 1 : 0; k <= count; k++) {
      const angle = angles[i - 1] + (turn * k) / count;
      run.points.push([middle[0] + Math.cos(angle) * reach, middle[1] + Math.sin(angle) * reach]);
      run.at.push(at[i - 1] + ((at[i] - at[i - 1]) * k) / count);
    }
  }
  return run;
}

/** The edges a road's strips are led by: its carriageway's, or of one laid out from a project's sections all of them, whose sidewalks and green change along it too. */
function edgesOn(line: StreetLine): readonly number[] {
  if (!line.laid) return carriagewayOf(line).edges;
  const strips = laneOffsets(line.lanes, line.centre);
  return [strips[0].from, ...strips.map(({ to }) => to)];
}
/** Edges told of its carriageway alone as those of all its strips: what's past the kerbs moves with them. */
function spreadOut(line: StreetLine, told: readonly number[]): readonly number[] {
  const all = edgesOn(line);
  const { edges } = carriagewayOf(line);
  if (!line.laid || all.length === told.length) return told;
  const first = all.findIndex((edge) => Math.abs(edge - edges[0]) < 1e-6);
  const last = first + edges.length - 1;
  return all.map((edge, i) => (i < first ? edge + told[0] - edges[0] : i > last ? edge + told[told.length - 1] - edges[edges.length - 1] : told[i - first]));
}

/** Whether a way goes over another somewhere, meeting it at none of its points. */
function crosses(low: StreetLine, other: StreetLine) {
  const [a, b] = [low.extent, other.extent];
  if (b[0] > a[2] || b[2] < a[0] || b[1] > a[3] || b[3] < a[1]) return false;
  const points = new Set(low.latlng.map(keyOf));
  if (other.latlng.some((point) => points.has(keyOf(point)))) return false;
  for (let i = 1; i < low.points.length; i++) for (let j = 1; j < other.points.length; j++) if (crossingShare(low.points[i - 1], low.points[i], other.points[j - 1], other.points[j]) !== undefined) return true;
  return false;
}

/** A kerb from a slanted end, without the places by it that lie behind it: the cut may reach further along than they do. */
function unfolded(points: W[], perMetre: number): W[] {
  const [first] = points;
  const on = points.find(([x, y]) => Math.hypot(x - first[0], y - first[1]) > 5 * perMetre) ?? points[points.length - 1];
  if (points.length < 3 || on === first) return points;
  const dir = heading(first, on);
  const start = points.findIndex(([x, y], i) => i > 0 && (x - first[0]) * dir[0] + (y - first[1]) * dir[1] > 0.3 * perMetre);
  return start > 1 ? [first, ...points.slice(start)] : points;
}

/** Stretches that overlap, as one. */
function joined(stretches: Stretch[]) {
  const out: Stretch[] = [];
  for (const [from, to] of stretches.sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

const dot = (a: W, b: W) => a[0] * b[0] + a[1] * b[1];
const cross = (a: W, b: W) => a[0] * b[1] - a[1] * b[0];

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const here = map.get(key);
  if (here) here.push(value);
  else map.set(key, [value]);
}

function* cellsOf(a: W, b: W): Generator<number> {
  const [x0, x1] = [Math.floor(Math.min(a[0], b[0]) * cells), Math.floor(Math.max(a[0], b[0]) * cells)];
  const [y0, y1] = [Math.floor(Math.min(a[1], b[1]) * cells), Math.floor(Math.max(a[1], b[1]) * cells)];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) yield cellKey(x, y);
}

/** The arms of the ways through a point, clockwise. */
function armsOf(spots: readonly Spot[]): Arm[] {
  const arms: Arm[] = [];
  for (const { line, index } of spots)
    for (const ahead of [1, -1] as const) {
      const next = line.points[index + ahead];
      if (!next) continue;
      const dir = heading(line.points[index], next);
      const [left, right] = line.kerbs;
      // Straight on for as long as it turns no more than some 7 degrees.
      let straight = 0;
      for (let i = index; line.points[i + ahead] && dot(dir, heading(line.points[i], line.points[i + ahead])) > 0.992; i += ahead)
        straight += Math.abs(line.at[i + ahead] - line.at[i]);
      arms.push({
        line,
        ahead,
        at: line.at[index],
        ends: !line.points[index - ahead],
        dir,
        angle: Math.atan2(dir[1], dir[0]),
        left: ahead === 1 ? -left : right,
        right: ahead === 1 ? right : -left,
        straight,
      });
    }
  return arms.sort((a, b) => a.angle - b.angle);
}

export const isRound = ({ tags }: StreetLine) => tags.junction === "roundabout" || tags.junction === "circular";
const isLink = ({ tags }: StreetLine) => (tags.highway ?? "").endsWith("_link");
/** The way a one-way road's traffic goes, along it as it's drawn. */
const dirOf = (line: StreetLine): "forward" | "backward" => (line.tags.oneway === "-1" ? "backward" : "forward");
const oneWay = ({ tags }: StreetLine) => onewayOf(tags) !== 0;
/** Whether a one-way street's traffic leaves the point its arm goes out from. */
const leaves = ({ line, ahead }: Arm) => (ahead === 1) === (line.tags.oneway !== "-1");

/** Which of the ways that end at a point are one street going on: the straightest first, those of one name before others. */
function meetingOf(arms: Arm[]): Meeting {
  const on = new Map<Arm, Arm>();
  const halves: Meeting["halves"] = new Map();
  const fan = fanOf(arms, oneWay, isRound);
  if (fan?.whole)
    for (const [i, part] of fan.parts.entries()) {
      if (!part.ends || !oneWay(part.line)) continue;
      const count = (parts: Arm[]) => parts.reduce((sum, one) => sum + laneCount(carriagewayOf(one.line)), 0);
      const spare = laneCount(carriagewayOf(fan.whole.line)) - count(fan.parts);
      // Those that go on in none end in the broadest, the one furthest from the ramps.
      const main = fan.parts.reduce((a, b) => (count([b]) > count([a]) || (count([b]) === count([a]) && !isLink(b.line) && isLink(a.line)) ? b : a));
      const ends = spare > 0 && part === main && oneWay(fan.whole.line) && (i === 0 || i === fan.parts.length - 1) ? spare : 0;
      halves.set(part, { whole: fan.whole, outer: i ? "right" : "left", beside: { left: count(fan.parts.slice(0, i)), right: count(fan.parts.slice(i + 1)), ...(ends && { spare: ends }) } });
    }
  const ending = arms.filter((arm) => arm.ends && !halves.has(arm) && !(fan?.whole === arm && oneWay(arm.line)));
  const pairs: { a: Arm; b: Arm; score: number }[] = [];
  for (const [i, a] of ending.entries())
    for (const b of ending.slice(i + 1)) {
      const straight = -dot(a.dir, b.dir);
      // Two ways alone at a point are one street however it bends there, short of doubling back.
      const round = a.line.tags.junction && a.line.tags.junction === b.line.tags.junction;
      if (straight < (arms.length === 2 || round ? 0.35 : 0.88) || (arms.length > 2 && a.line.minor !== b.line.minor)) continue;
      const same = (a.line.tags.name && a.line.tags.name === b.line.tags.name) || (a.line.tags.ref && a.line.tags.ref === b.line.tags.ref);
      pairs.push({ a, b, score: straight + (round ? 1 : 0) + (same ? 0.2 : 0) + (a.line.tags.highway === b.line.tags.highway ? 0.1 : 0) });
    }
  // A street that parts in two, one way each, or two one-way streets that
  // run together into one: both go on from it.
  for (const whole of ending) {
    let parts = pairs.flatMap(({ a, b }) => (a === whole ? [b] : b === whole ? [a] : [])).filter((arm) => oneWay(arm.line));
    // With nothing else there, one in and one out part from it further aslant too.
    if (parts.length < 2 && arms.filter((arm) => !arm.line.minor).length === 3 && !whole.line.minor && !oneWay(whole.line)) {
      const others = ending.filter((arm) => arm !== whole && oneWay(arm.line) && arm.line.tags.highway === whole.line.tags.highway && -dot(arm.dir, whole.dir) > 0.6);
      if (others.length === 2 && leaves(others[0]) !== leaves(others[1])) parts = others;
    }
    if (parts.length !== 2 || halves.has(whole)) continue;
    const through = parts.filter((part) => leaves(part) !== leaves(whole)).length;
    if (oneWay(whole.line) ? through !== 2 || whole.line.tags.junction : through === 0) continue;
    // To the left of the way it goes on, as it leaves the whole street, or to the right.
    const into: W = [-whole.dir[0], -whole.dir[1]];
    const [a, b] = parts.sort((one, other) => cross(into, one.dir) - cross(into, other.dir));
    if (cross(a.dir, b.dir) < 0.02) continue;
    halves.set(a, { whole, outer: "left" });
    halves.set(b, { whole, outer: "right" });
  }
  for (const { a, b } of pairs.sort((one, other) => other.score - one.score)) {
    if (on.has(a) || on.has(b) || halves.has(a) || halves.has(b)) continue;
    on.set(a, b);
    on.set(b, a);
  }
  return { arms, on, halves, ...(fan && { fan }) };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
