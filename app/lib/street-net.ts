/**
 * Where streets meet and lie beside each other: the ways that share a
 * point, so a street's lines and bays stop where another crosses it and its
 * corners are rounded as kerbs are; a street that goes on from one way into
 * the next drawn as one, its kerbs led smoothly from the one's width to the
 * other's (`course`); and the kerbs near a place, so a sidewalk drawn beside
 * its street reaches it. Over every way read so far
 * (components/street-source.ts), as they come tile by tile, less what a plan
 * takes the place of (`hide`). Pure, as street-geometry.ts, which draws from
 * it, is.
 */
import { type KerbLine, cornerRadius, cornersOf, crossingShare } from "./street-corners";
import { type End, carriagewayOf, easing, halfEdges, jointEdges, lasting, leadOver, partingLead, runsOn } from "./street-course";
import { type Box, type Course, type Turn, edgesAlong, raised } from "./street-draw";
import type { StreetLine } from "./street-geometry";
import { type GroundLine, type Run, type Stretch, type W, heading, curved, lengthOf, nearest, placeAt, rightOf, slice, smoothed } from "./street-line";

/** What of a street's one side is left clear: its coloured strips, the lines along them, and parking; and where a slip road joins it there, its edge line dashed. */
export type SideGaps = { strips: readonly Stretch[]; lines: readonly Stretch[]; bays: readonly Stretch[]; joins: readonly Stretch[] };
/** The stretches along a street left clear, by what of it stops there. */
export type Gaps = {
  /** Raised strips and trees: none of OpenStreetMap's (its asphalt lies over them), a plan's where a street crosses it. */
  ground: readonly Stretch[];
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
};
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
/** The ways through a point: their arms, clockwise, and each that goes on in another as one street. */
export type Meeting = {
  arms: Arm[];
  /** Two ways of one street, end to end. */
  on: Map<Arm, Arm>;
  /** A street's way in two, one each way: each half's outer kerb follows on from the street's. */
  halves: Map<Arm, { whole: Arm; outer: "left" | "right" }>;
};
/** The grid roads are found by, some 40 m a cell in Norway. */
const cells = 2 ** 11;
const cellKey = (x: number, y: number) => x * 2 ** 20 + y;
const keyOf = ([lat, lng]: readonly [number, number]) => `${lat},${lng}`;

/** How far apart two ways of a street lie, at most, with nothing but a line between them, in metres. */
const hairline = 1.2;
/** How far out along its arms a junction's corners look, in metres. */
const kerbReach = 90;
const ranks = ["service", "living_street", "residential", "unclassified", "tertiary", "secondary", "primary", "trunk", "motorway"];
/** How much of a road it is, a driveway least; a street for buses is one, however it's tagged. */
const rank = ({ tags, minor }: StreetLine) => (minor ? 0 : Math.max(ranks.indexOf((tags.highway ?? "").replace("_link", "")), 2));
/** A crossing's stripes and the clear asphalt either side of them, in metres from its middle along the street. */
const zebraReach = 2.1;
/** How near a junction's mouth a crossing lies to be at it, in metres. */
const crossingNear = 9;
/** Half the width of a cycleway's way over a street, and a little clear of it, in metres. */
const rideReach = 1.9;
/** How far to each side of where two ways join their widths are evened out, in metres. */
const blend = 15;
const isMarkedCrossing = ({ tags }: StreetLine) =>
  (tags.footway === "crossing" || tags.cycleway === "crossing") && ["marked", "zebra", "uncontrolled", "traffic_signals", "controlled"].includes(tags.crossing ?? "");

export class StreetNet {
  private roads = new Map<number, StreetLine>();
  private known = new Set<number>();
  private spots = new Map<string, Spot[]>();
  private grid = new Map<number, Spot[]>();
  /** Points of marked crossings. */
  private zebras = new Set<string>();
  /** Points of cycleways of their own, with the ways each leaves there. */
  private rides = new Map<string, W[]>();
  /** Ends of ways with no carriageway, by point. */
  private feet = new Map<string, Foot[]>();
  /** Points of pedestrian streets, with how each lies there. */
  private walks = new Map<string, { dir: W; half: number }>();
  private hidden = new Map<number, readonly Stretch[]>();
  /** Worked out from the ways as they are; gone as any come. */
  private meetings = new Map<string, Meeting>();
  private courses = new Map<StreetLine, { run: Run; course?: Course }>();
  private sidewalks = new Map<StreetLine, { run: Run; course: Course }>();
  /** Roads a sidewalk drawn beside them has been led to the kerb of. */
  private walked = new Set<StreetLine>();
  private kerbs = new Map<StreetLine, { left: Run; right: Run }>();
  private kept = new Map<StreetLine, object>();
  /** The corners at a point. */
  private made = new Map<string, Corner[]>();

  add(line: StreetLine) {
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
  once<T extends object>(line: StreetLine, make: () => T): T {
    let known = this.kept.get(line) as T | undefined;
    if (!known) this.kept.set(line, (known = make()));
    return known;
  }

  private forget() {
    for (const known of [this.meetings, this.courses, this.sidewalks, this.walked, this.kerbs, this.made, this.kept]) if (known.size) known.clear();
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
  private meeting(key: string): Meeting | undefined {
    const known = this.meetings.get(key);
    if (known) return known;
    const here = this.spots.get(key);
    if (!here || here.length < 2) return undefined;
    const made = meetingOf(armsOf(here).filter((arm) => !this.hides(arm.line, arm.at + arm.ahead * 0.5)));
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

  /**
   * How far off an arm's kerbs lie at the point it goes on in another: as far
   * as the two do on average, but on a side where a street comes in, each its
   * own, the corner there rounding from the one to the other; not where a
   * cycle lane runs on past it.
   */
  private jointKerbs({ arms }: Meeting, arm: Arm, next: Arm): [left: number, right: number] {
    // Seen outward along the arm.
    const [mine, theirs] = [carriagewayOf(arm.line, arm.ahead === -1), carriagewayOf(next.line, next.ahead === 1)];
    const comes = (side: 1 | -1) => {
      const past = runsOn(mine, theirs, side === 1 ? "right" : "left");
      return arms.some((one) => one !== arm && one !== next && !one.line.minor && cross(arm.dir, one.dir) * side > 0.17 && !(past && rank(one.line) < Math.min(rank(arm.line), rank(next.line))));
    };
    const [here, there] = [this.widthsFrom(arm), this.widthsFrom(next)];
    const length = here.length + there.length;
    return [comes(-1) ? arm.left : (here.left + there.right) / length, comes(1) ? arm.right : (here.right + there.left) / length];
  }

  /** How one of a line's ends lies with the street it goes on in, if it does. */
  private endOf(line: StreetLine, ahead: 1 | -1): End | undefined {
    const met = this.meeting(keyOf(line.latlng[ahead === 1 ? 0 : line.latlng.length - 1]));
    const own = met?.arms.find((arm) => arm.line === line && arm.ends && arm.ahead === ahead);
    if (!met || !own) return undefined;
    const next = met.on.get(own);
    const half = met.halves.get(own);
    const other = next ?? half?.whole;
    if (!other) return undefined;
    /** Kerbs as they lie outward along an arm, as they lie along the line's own way. */
    const drawn = ([left, right]: readonly [number, number], outward: boolean): [number, number] => (outward === (ahead === 1) ? [-left, right] : [-right, left]);
    const mine = carriagewayOf(line);
    // The other's, seen along this line's way.
    const theirs = carriagewayOf(other.line, other.ahead === ahead);
    let edges: readonly number[];
    if (next) edges = jointEdges(mine, drawn(this.jointKerbs(met, own, next), true), theirs, drawn(this.jointKerbs(met, next, own), false), met.arms.filter((arm) => !arm.line.minor).length > 2);
    else edges = halfEdges(mine, theirs, (half!.outer === "left") === (ahead === 1) ? "left" : "right");
    // Cut where the two bend into each other; a half as the whole street is.
    const into: W = [-other.dir[0], -other.dir[1]];
    const mid = next ? heading([0, 0], [into[0] + own.dir[0], into[1] + own.dir[1]]) : into;
    const n = rightOf(mid);
    const scale = next ? Math.min(2.5, 1 / Math.max(0.4, dot(mid, own.dir))) : 1;
    const others = met.arms.filter((arm) => arm !== own && arm !== other && !(half && met.halves.has(arm)));
    const parted =
      !next &&
      partingLead(mine.edges, edges, lengthOf(line), (far) => {
        const { at } = placeAt(line, ahead === 1 ? far : lengthOf(line) - far);
        const from = line.points[ahead === 1 ? 0 : line.points.length - 1];
        const right = dot([at[0] - from[0], at[1] - from[1]], n) / line.perMetre;
        return ahead === 1 ? right : -right;
      });
    return {
      edges,
      hold: Math.max(0, ...others.map((arm) => Math.max(arm.left, arm.right) / Math.max(0.5, Math.abs(cross(own.dir, arm.dir))) + cornerRadius(own, arm))),
      ...(parted || { over: leadOver(mine.edges, edges, 30) }),
      turn: { n: ahead === 1 ? n : [-n[0], -n[1]], scale, ...(parted && { until: parted.over }) },
    };
  }

  /**
   * A road as it's drawn: its line with its bends rounded, but at the points
   * it shares with others, and how its strips lie along it where its kerbs
   * are led into those of the way it goes on in.
   */
  course(line: StreetLine): { run: Run; course?: Course } {
    const known = this.courses.get(line);
    if (known) return known;
    // A driveway that comes in on a bend doesn't make it a corner.
    const shared = (index: number) => this.spots.get(keyOf(line.latlng[index]))?.some((spot) => spot.line !== line && !spot.line.minor) ?? false;
    const [start, end] = [this.endOf(line, 1), this.endOf(line, -1)];
    const { shift, zones } = easing(carriagewayOf(line).edges, lengthOf(line), start, end);
    const made = {
      run: isRound(line) ? this.round(line) : smoothed(line, 1, shared, zones),
      ...((start || end) && { course: { shift, start: start?.turn, end: end?.turn, length: lengthOf(line) } }),
    };
    this.courses.set(line, made);
    return made;
  }

  /** A roundabout's line as the circle it is, on from way to way of it. */
  private round(line: StreetLine): Run {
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

  /** The stretches where a one-way street has the other way's right beside it, at a traffic line's breadth, and how broad the gap is at each few metres. */
  facing(line: StreetLine): { at: number; gap: number }[][] {
    if (!line.painted || !oneWay(line) || isRound(line) || line.lanes.some((lane) => lane.kind === "shoulder")) return [];
    const { run } = this.course(line);
    const out: { at: number; gap: number }[][] = [[]];
    const step = 3;
    // The other way's traffic is on a driver's left.
    const side = line.tags.oneway === "-1" ? 1 : -1;
    for (let at = 0; at <= lengthOf(line); at += step) {
      const { at: here, dir } = placeAt(run, at);
      const own = this.kerbsAt(line, at)[side === 1 ? 1 : 0];
      const right = rightOf(dir);
      const kerb: W = [here[0] + right[0] * own * line.perMetre, here[1] + right[1] * own * line.perMetre];
      let gap: number | undefined;
      this.near(kerb, kerb, 12 * line.perMetre, (other) => {
        if (other === line || gap !== undefined || other.layer !== line.layer || !other.painted || !oneWay(other)) return;
        const near = nearest(other, kerb);
        const against = dot(near.dir, dir) * (other.tags.oneway === "-1" ? -1 : 1) * (line.tags.oneway === "-1" ? -1 : 1);
        if (near.beyond || against > -0.97) return;
        const theirs = this.kerbsAt(other, near.along);
        const apart = near.offset > 0 ? near.offset - theirs[1] : theirs[0] - near.offset;
        if (Math.abs(apart) < hairline) gap = apart;
      });
      if (gap !== undefined) out[out.length - 1].push({ at, gap });
      else if (out[out.length - 1].length) out.push([]);
    }
    return out.filter((stretch) => stretch.length > 5);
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
      for (const arm of met.arms) {
        if (arm.line === line) continue;
        // Its own street going on: no gap for it.
        const [ahead, aside] = [dot(dir, arm.dir), cross(dir, arm.dir)];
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
            for (const one of [sides.left, sides.right]) for (const kind of [one.strips, one.lines, one.bays]) kind.push(reaching(out));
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
        if (rank(arm.line) >= rank(line)) side.strips.push([from, to]);
        mouths.push([from, to]);
      }
      // One that's not in the way the street goes on in ends short of the junction.
      const [end] = own;
      if (own.length > 1 || !mouths.length) continue;
      const next = met.on.get(end);
      const mine = carriagewayOf(line);
      const goes = next ? lasting(mine, carriagewayOf(next.line, next.ahead === end.ahead)) : new Set<number>();
      const before = line.lanes.findIndex((lane) => !raised(lane));
      for (const i of mine.strips.keys()) if (!goes.has(i)) pushTo(stops, before + i, [Math.min(...mouths.map(([from]) => from)), Math.max(...mouths.map(([, to]) => to))] as [number, number]);
    }
    // No scrap of a coloured lane between a crossing and the junction it's at: it ends at the crossing.
    for (const strips of [sides.left.strips, sides.right.strips, ...stops.values()])
      for (const gap of strips as [number, number][])
        for (const [from, to] of zebras) {
          if (from < gap[0] && to > gap[0] - crossingNear) gap[0] = from;
          if (to > gap[1] && from < gap[1] + crossingNear) gap[1] = to;
        }
    return { ground: [], paint, bays: [...sides.left.bays, ...sides.right.bays], ...sides, zebras, stops };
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
    const seen = new Set<string>();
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
        if (!made) this.made.set(key, (made = [...cornersOf(met, (arm, side) => this.kerbLine(arm, side), (road) => this.kerbed(road), [x, y])]));
        for (const corner of made) if (minor === undefined || minor === corner.minor) yield corner;
      }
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
  /** An arm's kerb on one side of it, outward from the junction. */
  private kerbLine({ line, ahead, at }: Arm, side: "left" | "right"): KerbLine {
    const kerb = this.kerbLines(line)[ahead === 1 ? side : side === "left" ? "right" : "left"];
    const points = slice(kerb, ahead === 1 ? at : Math.max(0, at - kerbReach), ahead === 1 ? Math.min(lengthOf(line), at + kerbReach) : at)?.points ?? [];
    return ahead === 1 ? points : [...points].reverse();
  }

  /** How far along a tunnel its mouths lie: the ends where it goes on in a road above ground. */
  portals(line: StreetLine): number[] {
    return [0, line.latlng.length - 1].filter((index) => this.spots.has(keyOf(line.latlng[index]))).map((index) => line.at[index]);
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
    this.near(at, at, 0, (line, index) => {
      if (line.layer !== layer) return;
      const [a, b] = [line.points[index], line.points[index + 1]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const span = dx * dx + dy * dy;
      const t = ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / span;
      if (t < 0 || t > 1) return;
      const along = line.at[index] + (line.at[index + 1] - line.at[index]) * t;
      const offset = (dx * (at[1] - a[1]) - dy * (at[0] - a[0])) / Math.sqrt(span) / line.perMetre;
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
  /** Where a tree by a road stands: one just inside its kerb, which we guess at, on the sidewalk past it. */
  beside(at: W, layer: number): W {
    const road = this.roadAt(at, layer);
    if (!road) return at;
    const [left, right] = [road.offset - road.kerbs[0], road.kerbs[1] - road.offset];
    if (Math.min(left, right) > 2.2) return at;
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

  /** Whether a place lies on a road's carriageway, or within `slack` metres of it. */
  onRoad(at: W, layer: number, slack: number) {
    let found = false;
    this.near(at, at, 0, (line, index) => {
      if (found || line.layer !== layer) return;
      const [a, b] = [line.points[index], line.points[index + 1]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const span = dx * dx + dy * dy;
      const t = ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / span;
      if (t < 0 || t > 1) return;
      const along = line.at[index] + (line.at[index + 1] - line.at[index]) * t;
      const offset = (dx * (at[1] - a[1]) - dy * (at[0] - a[0])) / Math.sqrt(span) / line.perMetre;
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
   * The stretches of a planned street that others cross or run into,
   * `half` metres from its middle to its edge: where its own strips stop.
   * Driveways cross a sidewalk that runs on, so they're left out.
   */
  crossing(line: GroundLine, half: number): Stretch[] {
    const out: Stretch[] = [];
    const take = (along: number, slant: number, road: StreetLine) => {
      const reach = Math.max(-road.kerbs[0], road.kerbs[1]) / Math.max(0.5, Math.abs(slant)) + 1;
      out.push([along - reach, along + reach]);
    };
    for (const { road, along, slant, at } of this.crossed(line)) if (!road.minor && !this.hides(road, at)) take(along, slant, road);
    // Those that end at it, on today's middle of the street rather than the plan's.
    const close = new Set<StreetLine>();
    for (let i = 0; i < line.points.length - 1; i++) this.near(line.points[i], line.points[i + 1], half * line.perMetre, (road) => close.add(road));
    for (const road of close) {
      if (road.minor || road.layer !== 0) continue;
      const last = road.points.length - 1;
      for (const [end, next] of [
        [0, 1],
        [last, last - 1],
      ]) {
        const near = nearest(line, road.points[end]);
        if (near.distance > half || near.beyond) continue;
        const slant = cross(near.dir, heading(road.points[end], road.points[next]));
        if (Math.abs(slant) > 0.5) take(near.along, slant, road);
      }
    }
    return joined(out);
  }

  /** The roads a line crosses, how far along it and along them, the way they run there and the sine of the angle from it to them. */
  private crossed(line: GroundLine): { road: StreetLine; along: number; at: number; dir: W; slant: number }[] {
    const out: { road: StreetLine; along: number; at: number; dir: W; slant: number }[] = [];
    for (let i = 0; i < line.points.length - 1; i++) {
      const [p, q] = [line.points[i], line.points[i + 1]];
      const dir = heading(p, q);
      const seen = new Set<string>();
      this.near(p, q, 0, (road, index) => {
        const share = crossingShare(p, q, road.points[index], road.points[index + 1]);
        if (share === undefined || seen.has(`${road.id}/${index}`)) return;
        seen.add(`${road.id}/${index}`);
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

const isRound = ({ tags }: StreetLine) => tags.junction === "roundabout" || tags.junction === "circular";
const oneWay = ({ tags }: StreetLine) => tags.oneway === "yes" || tags.oneway === "-1" || tags.junction === "roundabout";
/** Whether a one-way street's traffic leaves the point its arm goes out from. */
const leaves = ({ line, ahead }: Arm) => (ahead === 1) === (line.tags.oneway !== "-1");

/** Which of the ways that end at a point are one street going on: the straightest first, those of one name before others. */
function meetingOf(arms: Arm[]): Meeting {
  const on = new Map<Arm, Arm>();
  const halves: Meeting["halves"] = new Map();
  const ending = arms.filter((arm) => arm.ends);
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
    const parts = pairs.flatMap(({ a, b }) => (a === whole ? [b] : b === whole ? [a] : [])).filter((arm) => oneWay(arm.line));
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
  return { arms, on, halves };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
