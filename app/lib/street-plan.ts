/**
 * A project's planned road, drawn as one road from end to end: each
 * section's layout along the stretch of the project's line it holds
 * (`planStretches`), flowing into the next one's on every level
 * (street-joint.ts), within one outline in its project's colour that closes
 * where the plan does. A road in a tunnel or under a lid shows through the
 * ground, its mouths dark; one on a bridge lies over with its shadow. Drawn
 * with street-draw.ts, as OpenStreetMap's streets are. Pure: specs and the
 * page share it.
 */
import type { Point } from "./data";
import { type Lane, type SectionLayout, layoutOf, lineBetween, turnedLayout } from "./street";
import { type Course, type Ground, MeshBuilder, type StreetMesh, band, bar, dashes, darkness, edgesAlong, kerbWidth, layCast, layStreet, outlineWidth, parts, plant, raised, raisedPaintOf, ribbon, shape } from "./street-draw";
import { type Corner, type Loop, type Meeting, type Parts, type Row, type Strip, armEdges, asideOf, deckOf, isFast, isUnder, meeting, partsOf, withGaps } from "./street-joint";
import { boxWall } from "./street-levels";
import { type Run, type Stretch, type W, bearingOf, denser, distinct, groundLine, heading, lengthOf, opposed, placeAt, pointOf, rightOf, sectionStretches, slice, smoothed } from "./street-line";
import { type StreetPhase, castOrder, orderOf, planLayer } from "./street-look";
import type { StreetNet } from "./street-net";

// ---------------------------------------------------------------------------
// The stretches

/** A section's planned layout and the stretch of its project's line it covers. */
export type PlanStretch<S> = {
  section: S;
  /** Its layout as seen the way the line runs, whichever way the section's looked along. */
  layout: SectionLayout;
  /** The stretch, its bends rounded as a road's are. */
  line: Point[];
  /** What it goes on in at its start and its end, seen the same way; none where the plan ends or doesn't say. */
  before?: SectionLayout;
  after?: SectionLayout;
  /** The way the whole line heads where the stretch meets the next, which both are cut square to. */
  heads?: { start?: W; end?: W };
  /** The ends of the stretch where the road goes under the ground or comes up. */
  portals: ("start" | "end")[];
};
type Placed = { at?: Point; from?: Point; after?: SectionLayout["lanes"]; afterDecks?: SectionLayout["decks"]; bearing?: number; drawn?: true };

/** A road for traffic alone, marked as one. */
const shouldered = (lanes: readonly Lane[]) => lanes.some((lane) => lane.kind === "shoulder");

/** How far a drawn line's bends may be rounded off it, and how far to each side of them, in metres: a fast road's, and a street's. */
const [sweeping, turning] = [{ most: 9, longest: 260 }, { most: 3, longest: 30 }];
/** How much a bend turns from one of its points to the next, in radians: finer than a street's, as a broad road's edge shows it more. */
const fineness = 0.02;

/**
 * Which stretch of a project's line each section's planned layout covers
 * (`sectionStretches`). One without a planned layout leaves its stretch as
 * it is. A section not placed on the map covers the whole line when it's
 * the only one, else none.
 */
export function planStretches<S extends Placed>(points: readonly Point[], given: readonly S[]): PlanStretch<S>[] {
  // One cut from the map drawing shows what's on the map already.
  const sections = given.some(({ drawn }) => drawn) ? given.filter(({ drawn }) => !drawn) : given;
  const latlng = distinct(points);
  if (latlng.length < 2) return [];
  const line = groundLine(latlng);
  const layouts = new Map(sections.map((section) => [section, layoutOf(section, "after")]));
  const under = (layout: SectionLayout | undefined) => Boolean(layout && isUnder(deckOf(partsOf(layout))));
  const drawn = sections.filter((section) => layouts.get(section));
  const bends = drawn.some((section) => isFast(layouts.get(section)!)) ? sweeping : turning;
  const run = smoothed(line, bends.most, undefined, [], undefined, bends.longest, fineness);
  if (drawn.length === 1 && !drawn[0].at) {
    const layout = layouts.get(drawn[0])!;
    return [{ section: drawn[0], layout, line: run.points.map(pointOf), portals: under(layout) ? ["start", "end"] : [] }];
  }
  const all = sectionStretches(line, sections).map(({ section, dir, from, to }) => {
    const layout = layouts.get(section);
    // Which way the line heads where the section's cut, not from end to end: it may bend right round.
    const back = section.bearing !== undefined && opposed(bearingOf(dir), section.bearing);
    return { section, from, to, layout: layout && back ? turnedLayout(layout) : layout };
  });
  const headsAt = (at: number) => heading(placeAt(run, at - 1).at, placeAt(run, at + 1).at);
  return all.flatMap(({ section, from, to, layout }, i): PlanStretch<S>[] => {
    const piece = layout && slice(run, from, to);
    if (!piece) return [];
    const [before, after] = [all[i - 1]?.layout, all[i + 1]?.layout];
    return [
      {
        section,
        layout,
        line: piece.points.map(pointOf),
        ...(before && { before }),
        ...(after && { after }),
        ...((before || after) && { heads: { ...(before && { start: headsAt(from) }), ...(after && { end: headsAt(to) }) } }),
        portals: under(layout) ? [...(under(before) ? [] : (["start"] as const)), ...(under(after) ? [] : (["end"] as const))] : [],
      },
    ];
  });
}

/** Where other streets, of those read so far, come in on a planned one, by its side; none on a fast road, which nothing crosses on the ground. */
export type Crossed = { left: readonly Stretch[]; right: readonly Stretch[]; /** Where it comes out of a roundabout its line begins or ends in. */ from?: number; to?: number };
export function planCrossings(points: readonly Point[], layout: SectionLayout, net: StreetNet): Crossed {
  if (!layout.lanes.length || isFast(layout)) return { left: [], right: [] };
  const { edges } = partsOf(layout).ground;
  const line = groundLine(distinct(points));
  const crossed = net.crossing(line, -edges[0], edges[edges.length - 1]);
  if (layout.lanes.some((lane) => !raised(lane))) return crossed;
  // One for those on foot and on bicycles ends at the kerb of the road it comes to, not at its middle.
  const length = lengthOf(line);
  const past = (at: (far: number) => number) => { let far = 0; while (far < Math.min(20, length / 3) && net.onRoad(placeAt(line, at(far)).at, 0, 0.2)) far += 0.5; return far; };
  const [from, to] = [past((far) => far), past((far) => length - far)];
  return { ...crossed, ...(from && { from: Math.max(from, crossed.from ?? 0) }), ...(to && { to: Math.min(length - to, crossed.to ?? length) }) };
}

// ---------------------------------------------------------------------------
// How its strips flow along a stretch

/** What lies round a planned stretch: where other streets come in on it, and the stretches something drawn takes the place of, with the strips it goes on in on either side, seen its way. */
export type PlanRound = { crossed?: Crossed; taken?: readonly PlanTaken[] };
export type PlanTaken = { from: number; to: number; before?: readonly Lane[]; after?: readonly Lane[] };

/** Where a row's edges lie at one end of a span, and over how many metres they come to it. */
type End = { edges: readonly number[]; over: number; left?: Corner; right?: Corner; loops?: readonly Loop[]; /** How far aside each edge goes on as it goes over it (`Meeting`). */ lean?: ReadonlyMap<number, number> };
type Span = { from: number; to: number; start?: End; end?: End };

/** From 0 to 1, slow at both ends, as a road swings aside. */
const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** How far from its own place an edge lies some of the way (0–1) from an end, where it's `there`, leaving that already on its way `lean` metres aside. */
const aside = (there: number, own: number, lean: number, t: number) => (there - own) * (1 - ease(t)) + 1.5 * lean * t * (1 - t) ** 2;
/** A quarter round: from 0 to 1 as something rounds off to its whole width. */
const rounded = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : Math.sqrt(1 - (1 - t) ** 2));
/** Over how many metres a road is led aside for each metre, at least and at most: a fast one's, and a street's. */
const [fastLead, streetLead] = [{ each: 32, least: 24, most: 320 }, { each: 12, least: 10, most: 70 }];
/** The least a corner is rounded over, and how far from a joint lanes that end there have turned, in metres. */
const [cornerOver, setback] = [5, 6];

/** Where a row's edges lie along a stretch, and where its line needs places closer together for them to look round. */
class Flow {
  readonly zones: Stretch[] = [];
  readonly places: number[] = [];
  /** Worked out once for a place: every strip asks at the same ones. */
  private known = new Map<number, readonly number[]>();

  /** Between which places each span's as it is by itself: most of a long one. */
  private still: Stretch[];

  constructor(
    readonly row: Row,
    private readonly spans: readonly Span[],
  ) {
    this.still = spans.map(({ from, to, start, end }) => {
      const reach = (told: End | undefined) => {
        if (!told) return 0;
        const turns = (told.loops ?? []).map((loop) => {
          const { outer, inner } = this.turnOf(loop, told.edges, to - from);
          return Math.max(outer[0] + outer[1], inner ? inner[0] + inner[1] : 0);
        });
        const corners = [told.left, told.right].map((one) => (one ? this.cornerReach(one, to - from) : 0));
        // By where its lanes turn too, which may be led aside on their way there.
        return Math.max(told.over, 0.02, ...turns, ...corners);
      };
      return [from + reach(start), to - reach(end)];
    });
    for (const { from, to, start, end } of spans)
      for (const [told, at, way] of [
        [start, from, 1],
        [end, to, -1],
      ] as const) {
        if (!told) continue;
        const stretch = (near: number, far: number): Stretch => (way === 1 ? [at + near, Math.min(to, at + far)] : [Math.max(from, at - far), at - near]);
        if (told.over && told.edges.some((edge, i) => Math.abs(edge - row.edges[i]) > 0.02)) this.zones.push(stretch(0, told.over));
        // Closest where they turn most.
        const round = (near: number, reach: number) => {
          let last = -1;
          for (let k = 0; k <= 12; k++) {
            const far = reach * (1 - Math.cos((k * Math.PI) / 24));
            // Any closer, and the first of all would be left out for them.
            if (far - last > 0.15) this.places.push(at + way * (near + (last = far)));
          }
        };
        for (const one of [told.left, told.right]) if (one) round(0, this.cornerReach(one, to - from));
        for (const loop of told.loops ?? []) {
          const turn = this.turnOf(loop, told.edges, to - from);
          round(turn.outer[0], turn.outer[1]);
          if (turn.inner) round(turn.inner[0], turn.inner[1]);
        }
      }
  }

  private cornerReach = ({ by }: Corner, length: number) => Math.min(Math.max(by, cornerOver), length * 0.4);
  /** How far from the joint lanes that turn there begin to and over how far, on the outside and round what's between them. */
  private turnOf({ from, to, island }: Loop, edges: readonly number[], length: number) {
    const half = (edges[to] - edges[from]) / 2;
    const reach = Math.min(half, length * 0.35);
    const inside = island === undefined ? undefined : (edges[island + 1] - edges[island]) / 2;
    return { outer: [setback, reach] as const, ...(inside !== undefined && { inner: [setback + half - inside, Math.min(Math.max(inside, 1.5), length * 0.35)] as const }) };
  }
  /** Where nothing's left of it, all of it having turned back before its end. */
  gone(): Stretch[] {
    const all = this.row.strips.length;
    return this.spans.flatMap(({ from, to, start, end }) => [
      ...(start?.loops?.some((loop) => loop.from === 0 && loop.to === all) ? [[from, from + setback] as Stretch] : []),
      ...(end?.loops?.some((loop) => loop.from === 0 && loop.to === all) ? [[to - setback, to] as Stretch] : []),
    ]);
  }
  /** The lanes that turn, and where. */
  turns(): { from: number; to: number; along: Stretch }[] {
    return this.spans.flatMap(({ from, to, start, end }) =>
      ([[start, from, 1], [end, to, -1]] as const).flatMap(([told, at, way]) =>
        (told?.loops ?? []).map((loop) => {
          const far = setback + this.turnOf(loop, told!.edges, to - from).outer[1];
          return { from: loop.from, to: loop.to, along: (way === 1 ? [at, at + far] : [at - far, at]) as Stretch };
        }),
      ),
    );
  }

  /** Every edge's place some way along. */
  at(at: number): readonly number[] {
    const { edges: own } = this.row;
    if (this.still.some(([from, to]) => at >= from && at <= to)) return own;
    const known = this.known.get(at);
    if (known) return known;
    const edges = [...own];
    const span = this.spans.find((one) => at >= one.from - 0.01 && at <= one.to + 0.01);
    if (span) {
      const length = span.to - span.from;
      const ends = [
        [span.start, at - span.from],
        [span.end, span.to - at],
      ] as const;
      for (const [told, far] of ends) {
        if (!told) continue;
        const t = told.over ? Math.min(1, far / told.over) : far < 0.01 ? 0 : 1;
        if (t < 1) for (const [i, there] of told.edges.entries()) edges[i] += aside(there, own[i], told.lean?.get(i) ?? 0, t);
      }
      for (const [told, far] of ends)
        for (const loop of told?.loops ?? []) {
          const { from, to, island } = loop;
          const { outer, inner } = this.turnOf(loop, told!.edges, length);
          const close = (a: number, b: number, [near, over]: readonly [number, number]) => {
            const [middle, half] = [(edges[a] + edges[b]) / 2, ((edges[b] - edges[a]) / 2) * rounded((far - near) / over)];
            for (let i = a; i <= b; i++) edges[i] = Math.max(middle - half, Math.min(middle + half, edges[i]));
          };
          if (island !== undefined && inner && far < inner[0] + inner[1]) close(island, island + 1, inner);
          if (far < outer[0] + outer[1]) close(from, to, outer);
        }
      for (const [told, far] of ends)
        for (const [one, side] of [
          [told?.left, -1],
          [told?.right, 1],
        ] as const) {
          if (!one) continue;
          const reach = this.cornerReach(one, length);
          if (far >= reach) continue;
          const last = side === 1 ? edges.length - 1 : 0;
          const most = side * edges[last] - one.by * (1 - rounded(far / reach));
          for (const [i, edge] of edges.entries()) if (side * edge > most) edges[i] = side * most;
        }
    }
    this.known.set(at, edges);
    return edges;
  }
  /** Where what's `offset` metres right of the line on the row's own is, some way along. */
  readonly shift = (at: number, offset: number) => {
    const { edges: own } = this.row;
    const edges = this.at(at);
    if (edges === own) return offset;
    const last = own.length - 1;
    if (offset <= own[0]) return edges[0] + offset - own[0];
    if (offset >= own[last]) return edges[last] + offset - own[last];
    let i = 0;
    while (i < last - 1 && offset > own[i + 1] + 1e-9) i++;
    return edges[i] + ((edges[i + 1] - edges[i]) * (offset - own[i])) / (own[i + 1] - own[i] || 1);
  };
  /** Its outermost edge on a side. */
  outer(at: number, side: 1 | -1) {
    return this.at(at)[side === 1 ? this.row.edges.length - 1 : 0];
  }
  /** How wide its strips are from one to past another, and the middle of them. */
  wide(at: number, from: number, to = from + 1) {
    return this.at(at)[to] - this.at(at)[from];
  }
  middle(at: number, strip: number) {
    return (this.at(at)[strip] + this.at(at)[strip + 1]) / 2;
  }
}

// ---------------------------------------------------------------------------
// Drawing it

/** Draws the outline along places on the ground, outside or along what it's of. */
function stroke(ground: Ground, order: number, points: readonly W[], perMetre: number) {
  const at = [0];
  const kept = [points[0]];
  for (const point of points.slice(1)) {
    const last = kept[kept.length - 1];
    const far = Math.hypot(point[0] - last[0], point[1] - last[1]) / perMetre;
    if (far < 0.05) continue;
    kept.push(point);
    at.push(at[at.length - 1] + far);
  }
  if (kept.length > 1) band(ground, order, { points: kept, at }, perMetre, -outlineWidth / 2, outlineWidth / 2, "outline");
}

/** All a stretch is drawn with. */
type Stage = {
  mesh: MeshBuilder;
  perMetre: number;
  length: number;
  /** The stretch with its places as close as what lies along it needs. */
  run: Run;
  /** How its ends are cut. */
  course: Course;
};

/** How far a bridge's parapet reaches past its lanes, in metres. */
const parapet = 0.4;
/** How far the walls to each side of a tunnel's mouth reach out of it, in metres. */
const wings = 22;

/**
 * A project's planned stretch, over today's streets and outlined, so it
 * reads as drawn, not as built. Its line is the road itself: the level with
 * most traffic runs along it, the others where they lie from that. In a
 * city its sidewalks, green and lines stop where other streets come in on it
 * (`planCrossings`), as they will. It's left out where something drawn takes
 * its place (`taken`), and led into that.
 */
export function planMesh(key: string, { layout, line: points, before, after, heads }: Pick<PlanStretch<unknown>, "layout" | "line" | "before" | "after" | "heads">, { crossed = { left: [], right: [] }, taken = [] }: PlanRound = {}): StreetMesh | undefined {
  const line = groundLine(distinct(points));
  if (line.points.length < 2 || !(layout.lanes.length || layout.decks.length)) return undefined;
  const length = lengthOf(line);
  const { perMetre } = line;
  const [prior, next] = [before && partsOf(before), after && partsOf(after)];
  const own = withGaps(partsOf(layout), [prior, next]);
  const [start, end] = [meeting(own, prior)[0], meeting(own, next)[0]];
  const fast = isFast(layout);

  const inner = taken.filter(({ from, to }) => to > 0 && from < length).sort((a, b) => a.from - b.from);
  /** How a row's edges come to where they're told at an end, over as many metres as that takes. */
  const led = (row: Row, edges: readonly number[], rest?: Meeting, least = false): End => {
    const { each, least: shortest, most } = fast && !least ? fastLead : streetLead;
    const aside = Math.max(rest?.aside ?? 0, asideOf(row.edges, edges));
    return { edges, over: aside < 0.02 ? 0 : Math.min(most, Math.max(shortest, aside * each)), left: rest?.left, right: rest?.right, loops: rest?.loops, lean: rest?.lean };
  };
  const flowOf = (row: Row, of: (meeting: Meeting) => readonly number[], ground = false) => {
    const spans: Span[] = [];
    let from = 0;
    /** What's not on the ground has no corners, but goes on as it does. */
    const rest = (meeting: Meeting): Meeting => (ground ? meeting : { ...meeting, left: undefined, right: undefined, loops: [], lean: row === own.road ? meeting.roadLean : new Map() });
    let first: End | undefined = led(row, of(start), rest(start));
    if (ground)
      for (const { from: near, to: far, before, after } of inner) {
        if (near > from) spans.push({ from, to: near, start: first, ...(before && { end: led(row, armEdges(row, before), undefined, true) }) });
        from = Math.max(from, far);
        first = after && led(row, armEdges(row, after), undefined, true);
      }
    if (from < length) spans.push({ from, to: length, start: first, end: led(row, of(end), rest(end)) });
    // Both ends in the room there is.
    for (const span of spans) {
      const [a, b] = [span.start?.over ?? 0, span.end?.over ?? 0];
      const share = Math.min(1, (span.to - span.from) / (a + b || 1));
      if (share < 1) for (const key of ["start", "end"] as const) if (span[key]) span[key] = { ...span[key], over: span[key].over * share };
    }
    return new Flow(row, spans);
  };

  const ground = own.ground.strips.length ? flowOf(own.ground, (one) => one.ground, true) : undefined;
  const deck = deckOf(own);
  const road = deck && flowOf(own.road, (one) => one.road);
  const others = own.others.map(({ row, deck }, i) => ({ deck, flow: flowOf(row, (one) => one.others[i]) }));
  const flows = [ground, road, ...others.map(({ flow }) => flow)].flatMap((flow) => flow ?? []);

  const mesh = new MeshBuilder();
  // As close as what swings aside looks round: some twenty places over a long lead, a few over a street's.
  const spread = ([a, b]: Stretch) => {
    const count = Math.ceil(Math.min(20, (b - a) / 2));
    return Array.from({ length: count + 1 }, (_, k) => a + ((b - a) * k) / count);
  };
  const steps = flows.flatMap(({ zones }) => zones.flatMap(spread));
  const cuts = [...crossed.left, ...crossed.right].flatMap(([a, b]) => [a, b]);
  // By the ends, where they're cut square to the next, its parapets come out and its mouths' walls come down.
  const ends = [heads?.start ? [2, 6, 12] : [], heads?.end ? [2, 6, 12] : []].flatMap((all, i) => all.map((far) => (i ? length - far : far)));
  const run = denser(line, [...steps, ...cuts, ...flows.flatMap(({ places }) => places), ...ends].filter((at) => at > 0 && at < length));
  const cut = (dir: W | undefined, along: W) => (dir ? { n: rightOf(dir), scale: 1 / Math.max(0.5, dir[0] * along[0] + dir[1] * along[1]), until: 12 } : undefined);
  const course: Course = { length, start: cut(heads?.start, placeAt(line, 0).dir), end: cut(heads?.end, placeAt(line, length).dir) };
  const stage: Stage = { mesh, perMetre, length, run, course };

  const under = taken.map(({ from, to }): Stretch => [from, to]);
  if (!before && crossed.from) under.push([0, crossed.from]);
  if (!after && crossed.to) under.push([crossed.to, length]);
  // What's on a lid lies on its roof, which shows where that turns back or ends.
  if (ground && deck?.form === "box") for (const piece of parts(run, inner.map(({ from, to }): Stretch => [from, to]))) band(mesh, order("ground"), piece, perMetre, own.road.edges[0] - boxWall, own.road.edges[own.road.edges.length - 1] + boxWall, "green", course);
  if (ground) layGround(stage, ground, own, { crossed, under, fast });
  if (ground) outlineGround(stage, ground, own, { start, end }, { crossed, under });

  // On other levels too it's left out where something drawn has its place, which it goes on in there: neither lands nor comes up.
  for (const part of parts(run, inner.map(({ from, to }): Stretch => [from, to]))) {
    const piece = { ...stage, run: part };
    const [first, last] = [part.at[0] < 0.01, lengthOf(part) > length - 0.01];
    for (const { deck, flow } of others)
      if (isUnder(deck)) laySeen(piece, flow, ground, { start: first && !flowsOn(deck, prior), end: last && !flowsOn(deck, next) }, deck.form === "box");
      else layBridge(piece, flow, deck.level, { start: first && Boolean(prior && isUnder(deckOf(prior))), end: last && Boolean(next && isUnder(deckOf(next))) });
    if (!deck || !road) continue;
    if (isUnder(deck)) laySeen(piece, road, ground, { start: first && !isUnder(prior && deckOf(prior)), end: last && !isUnder(next && deckOf(next)) }, deck.form === "box");
    else layBridge(piece, road, deck.level, { start: first && (!prior || !deckOf(prior)), end: last && (!next || !deckOf(next)) }, { start: first ? reachOf(prior && meeting(prior, own)[0], road.at(0)) : {}, end: last ? reachOf(next && meeting(next, own)[0], road.at(length)) : {} });
  }
  /** Its strips that go on in each tube beyond an end, from one to past another. */
  const into = (flow: Flow, beyond: Parts, side: "start" | "end") => {
    const [here, there] = [flow.at(side === "start" ? 0 : length), meeting(beyond, own)[0].road];
    return tubesIn(beyond.road).flatMap(([a, b]) => {
      const inside = flow.row.strips.flatMap((_, i) => (here[i + 1] - here[i] > 0.05 && here[i] > there[a] - 0.5 && here[i + 1] < there[b] + 0.5 ? [i] : []));
      return inside.length ? [[inside[0], inside[inside.length - 1] + 1]] : [];
    });
  };
  // Its mouths, where it's up from under the ground this side of an end.
  const open = deck ? road : ground;
  if (open && !isUnder(deck))
    for (const [beyond, side] of [
      [prior, "start"],
      [next, "end"],
    ] as const)
      if (beyond && isUnder(deckOf(beyond)) && !inner.some(({ from, to }) => (side === "start" ? from <= 0 : to >= length))) layMouths(stage, open, into(open, beyond, side), side, deck ? planLayer + 1 : planLayer);
  return mesh.empty ? undefined : mesh.build(key);
}
/** Whether a level goes on in the like of it there. */
const flowsOn = (deck: Parts["others"][number]["deck"], beyond: Parts | undefined) => Boolean(beyond?.others.some((other) => isUnder(other.deck) === isUnder(deck)));

type Laid = { crossed: Crossed; under: readonly Stretch[]; fast: boolean };
const order = (phase: StreetPhase, layer = planLayer) => orderOf(layer, phase);

/** All on the ground: its strips, the ground where they part, trees, and the corners where streets come in. */
function layGround({ mesh, perMetre, length, run, course: cut }: Stage, flow: Flow, { ground: { strips, edges } }: Parts, { crossed, under, fast }: Laid) {
  const course: Course = { ...cut, shift: flow.shift };
  const stops = [...crossed.left, ...crossed.right, ...under];
  /** Roads beside this one that run into it, where there's little left of them, and lanes that turn, where they do. */
  const shut = new Map<number, Stretch[]>();
  const closing: [number, number][] = [];
  for (const [a, b] of waysIn({ strips, edges })) {
    const closed = grown((at) => 1.3 - flow.wide(at, a, b)).map((piece): Stretch => [piece.at[0], lengthOf(piece)]);
    if (!closed.length || edges[b] - edges[a] < 1.3) continue;
    for (let i = a; i < b; i++) shut.set(i, closed);
    if (strips[a - 1]?.kind === "green" && strips[b]?.kind === "green") closing.push([a, b]);
  }
  for (const { from, to, along } of flow.turns()) for (let i = from; i < to; i++) shut.set(i, [...(shut.get(i) ?? []), along]);
  const side = (gaps: readonly Stretch[]) => ({ strips: [...gaps, ...under], lines: [...gaps, ...under], bays: [...gaps, ...under], joins: [] });
  for (const piece of parts(run, under))
    layStreet(mesh, {
      layer: planLayer,
      run: piece,
      course,
      perMetre,
      // Its trees are planted by how broad it is where they stand.
      lanes: strips.map((lane) => ({ ...lane, trees: undefined })),
      centre: -edges[0],
      gaps: { ground: [], paint: stops, bays: stops, feet: crossed, left: side(crossed.left), right: side(crossed.right) },
      kerbed: !fast,
      fast,
      painted: true,
      length,
      shut,
    });

  for (const [i, strip] of strips.entries()) {
    const within = strips.slice(0, i).some((lane) => !raised(lane)) && strips.slice(i + 1).some((lane) => !raised(lane));
    if (strip.gap) layGap(i);
    // What's paved between two ways is grass where they've come well apart.
    else if (within && (strip.kind === "median" || strip.kind === "buffer")) layLawn(i, Math.max(4.5, strip.width + 1.5), 0.9);
  }
  // Grass to both sides of one that's as good as gone is one lawn.
  for (const [a, b] of closing)
    for (const piece of grown((at) => 0.4 - flow.wide(at, a, b)))
      ribbon(mesh, order("paint"), piece, perMetre, (k) => {
        // Over the kerbs to both sides of it.
        const by = flow.wide(piece.at[k], a, b) < 0.4 ? kerbWidth * 1.2 : 0;
        const edges = flow.at(piece.at[k]);
        return [edges[a] - by, edges[by ? b : a] + by];
      }, "green", course);
  // A cycleway goes on in its colour over the streets that cross it, where it has no carriageway beside it.
  if (!strips.some((lane) => !raised(lane)))
    for (const [i, strip] of strips.entries())
      if (strip.kind === "cycleway")
        for (const [from, to] of [...crossed.left, ...crossed.right])
          for (const piece of parts(run, [[-1, from - 0.05], [to + 0.05, length + 1], ...under])) ribbon(mesh, order("paint"), piece, perMetre, (k) => [flow.at(piece.at[k])[i], flow.at(piece.at[k])[i + 1]], raisedPaintOf(strip)!, course);
  if (!fast) for (const [gaps, right] of [[crossed.left, false], [crossed.right, true]] as const) for (const gap of gaps) layCorners(gap, right);
  plantTrees();

  /** Grass in a strip where it's broader than `from`, `inset` from its edges, its ends round; or the kerb round it. */
  function layLawn(i: number, from: number, inset: number, paint: "green" | "kerb" = "green") {
    const half = (at: number) => {
      const [now, least] = [flow.wide(at, i) / 2 - inset, from / 2 - inset];
      return now > least ? Math.sqrt(now * now - least * least) : 0;
    };
    for (const piece of grown(half))
      ribbon(mesh, order("paint"), piece, perMetre, (k) => {
        const [middle, by] = [flow.middle(piece.at[k], i), half(piece.at[k])];
        return [middle - by, middle + by];
      }, paint, course);
  }
  /** The parts of the run where something has any width. */
  function grown(half: (at: number) => number): Run[] {
    const out: Run[] = [];
    let from = -1;
    for (let k = 0; k <= run.at.length; k++) {
      const wide = k < run.at.length && half(run.at[k]) > 0;
      if (wide && from < 0) from = Math.max(0, k - 1);
      if (wide || from < 0) continue;
      const piece = slice(run, run.at[from], run.at[Math.min(k, run.at.length - 1)]);
      if (piece) out.push(piece);
      from = -1;
    }
    return out;
  }
  /** Where a road's lanes go on to either side: a line between them till they part, then an edge line along each, and past a nose the ground between. */
  function layGap(i: number) {
    const [before, after] = [strips[i - 1], strips[i + 1]];
    if (!before || !after) return;
    const clear = [...stops, ...(shut.get(i - 1) ?? []), ...(shut.get(i + 1) ?? [])];
    const shown = (wide: (at: number) => number) => grown(wide).flatMap((piece) => parts(piece, clear));
    const half = 0.09;
    for (const piece of shown((at) => 0.3 - flow.wide(at, i)))
      dashes(mesh, order("lines"), piece, perMetre, [edges[i] - half, edges[i] + half], fast ? [3, 9] : [3, 3], lineBetween(before, after) === "yellow" ? "centre" : "line", course);
    for (const piece of shown((at) => flow.wide(at, i) - 0.3))
      for (const [edge, by] of [[i, -0.35], [i + 1, 0.35]] as const)
        ribbon(mesh, order("lines"), piece, perMetre, (k) => {
          const at = flow.at(piece.at[k])[edge] + by;
          return [at - half, at + half];
        }, before.dir === after.dir ? "line" : "centre", course);
    layLawn(i, 1.4, 0, "kerb");
    layLawn(i, 1.4, kerbWidth);
  }
  /** The street that comes in on a side rounds its corners into the carriageway, over the sidewalk. */
  function layCorners([from, to]: Stretch, right: boolean) {
    // Into a cycleway's edge, where that's all it has.
    const driven = strips.some((lane) => !raised(lane));
    const rolls = driven ? (lane: Lane) => !raised(lane) : (lane: Lane) => lane.kind === "cycleway";
    const kerb = right ? strips.findLastIndex(rolls) + 1 : strips.findIndex(rolls);
    if (kerb < 0) return;
    const outer = right ? edges.length - 1 : 0;
    const sign = right ? 1 : -1;
    for (const [edge, away] of [[from, -1], [to, 1]] as const) {
      // From the kerb of the street that comes in, by a cycleway.
      const at = driven ? edge : edge - away * 0.95;
      if (at <= 0.5 || at >= length - 0.5 || under.some(([a, b]) => at > a && at < b)) continue;
      const reach = Math.min(5, Math.max(driven ? 0 : 3, sign * (flow.at(at)[outer] - flow.at(at)[kerb])));
      if (reach < 0.6) continue;
      const piece = slice(denser(run, Array.from({ length: 9 }, (_, k) => at + away * reach * (1 - Math.cos((k * Math.PI) / 16)))), Math.min(at, at + away * reach), Math.max(at, at + away * reach));
      if (!piece) continue;
      const out = (k: number) => sign * reach * (1 - rounded(Math.abs(piece.at[k] - at) / reach));
      for (const [phase, past, paint] of [["kerb", kerbWidth, "kerb"], ["asphalt", 0, "asphalt"]] as const)
        ribbon(mesh, order(phase), piece, perMetre, (k) => {
          const inside = flow.at(piece.at[k])[kerb];
          return [inside, inside + out(k) + sign * past].sort((a, b) => a - b) as [number, number];
        }, paint, course);
    }
  }
  /** Trees in what grows: a row down a narrow strip, scattered as in a park where it's broad. */
  function plantTrees() {
    /** Clear of the wall over a portal, and of what's beyond. */
    const margin = 4.5;
    const planted = strips.some((lane) => lane.trees);
    if (!planted) return;
    const step = 9;
    const clear = (at: number, right: boolean) => ![...(right ? crossed.right : crossed.left), ...under].some(([from, to]) => at > from - 2 && at < to + 2);
    for (const [i, strip] of strips.entries()) {
      // And in the ground that opens between lanes, as in what's beside them.
      if (!strip.trees && !strip.gap && strip.kind !== "median") continue;
      for (let k = 0; k * step + margin < length - margin; k++) {
        const seed = hash(i, k);
        const at = k * step + margin;
        const [a, b] = flow.at(at).slice(i, i + 2);
        if (b - a < (strip.trees ? 1.5 : 9) || !clear(at, a > 0)) continue;
        const stand = (offset: number, along: number, seed: number) => {
          const { at: here, dir } = placeAt(run, along);
          const out = rightOf(dir);
          plant(mesh, planLayer, [here[0] + out[0] * offset * perMetre, here[1] + out[1] * offset * perMetre], perMetre, seed);
        };
        const rows = Math.floor((b - a - 1.5) / 7);
        if (rows < 2) {
          stand((a + b) / 2, at, k);
          continue;
        }
        const room = (b - a - 5) / rows;
        for (let row = 0; row < rows; row++) {
          const [x, y, z] = [hash(seed, row, 1), hash(seed, row, 2), hash(seed, row, 3)].map((n) => (n % 1000) / 1000);
          if (z > 0.72) continue;
          const along = Math.max(margin, Math.min(length - margin, at + (x - 0.5) * step * 0.8));
          const [near, far] = flow.at(along).slice(i, i + 2);
          const offset = a + 2.5 + room * (row + 0.15 + y * 0.7);
          if (offset > near + 2.3 && offset < far - 2.3) stand(offset, along, seed + row);
        }
      }
    }
  }
}
/** A whole number that looks like none in particular, the same each time for the same. */
function hash(...of: readonly number[]) {
  let h = 2166136261;
  for (const one of of) h = Math.imul(h ^ (one + 0x9e3779b9), 16777619) ^ (h >>> 13);
  return (h ^ (h >>> 16)) >>> 0;
}

/** How far out what's beyond an end reaches there on each side, where that's not where this does. */
type Reach = { left?: number; right?: number };
function reachOf(beyond: Meeting | undefined, edges: readonly number[]): Reach {
  if (!beyond?.ground.length) return {};
  // What turns back there doesn't come that far.
  if (beyond.loops.some(({ from, to }) => from === 0 || to === beyond.ground.length - 1)) return {};
  const [left, right] = [beyond.ground[0] + (beyond.left?.by ?? 0), beyond.ground[beyond.ground.length - 1] - (beyond.right?.by ?? 0)];
  return { ...(Math.abs(left - edges[0]) > 0.6 && { left }), ...(Math.abs(right - edges[edges.length - 1]) > 0.6 && { right }) };
}
/** Where the outline goes on to straight across an end. */
function faceAt({ perMetre, length, run, course }: Stage, side: 1 | -1, at: number, { left, right }: Reach): W[] {
  const to = side === 1 ? right : left;
  const piece = to === undefined ? undefined : slice(run, Math.max(0, at - 0.5), Math.min(length, at + 0.5));
  if (!piece) return [];
  const [edge] = edgesAlong(piece, perMetre, () => [to! + (side * outlineWidth) / 2, 0], course);
  return at ? edge.slice(-1) : edge.slice(0, 1);
}

/** The outline round what a stretch has on the ground, closed at its ends in to where what's beyond has its own. */
function outlineGround(stage: Stage, flow: Flow, own: Parts, ends: { start: Meeting; end: Meeting }, { crossed, under }: Pick<Laid, "crossed" | "under">) {
  const { mesh, perMetre, length, run, course } = stage;
  const roof = deckOf(own)?.form === "box" ? own.road.edges : undefined;
  for (const side of [-1, 1] as const) {
    // As far out as the lid under it all, at least.
    const least = roof ? side * roof[side === 1 ? roof.length - 1 : 0] + boxWall : -Infinity;
    const out = (at: number) => side * (Math.max(side * flow.outer(at, side), least) + outlineWidth / 2);
    const gaps = [...(side === 1 ? crossed.right : crossed.left), ...under, ...(roof ? [] : flow.gone())];
    for (const piece of parts(run, gaps)) {
      const [points] = edgesAlong(piece, perMetre, (k) => [out(piece.at[k]), out(piece.at[k])], course);
      const face = (at: number, told: Meeting) => faceAt(stage, side, at, { left: told.left && -told.left.to, right: told.right?.to });
      stroke(mesh, order("outline"), [...(piece.at[0] < 0.01 ? face(0, ends.start) : []), ...points, ...(lengthOf(piece) > length - 0.01 ? face(length, ends.end) : [])], perMetre);
    }
  }
}

/** A bridge along the road: its shadow, its lanes and its parapets; the road itself outlined. */
function layBridge(stage: Stage, flow: Flow, level: number, lands: { start: boolean; end: boolean }, meets?: { start: Reach; end: Reach }) {
  const { mesh, perMetre, length, run, course: cut } = stage;
  const layer = planLayer + 1;
  const { strips, edges } = flow.row;
  const course: Course = { ...cut, shift: flow.shift };
  /** Its parapets come out from the road's edge where it leaves the ground. */
  const past = (at: number) => parapet * Math.min(1, lands.start ? at / 6 : 1, lands.end ? (length - at) / 6 : 1);
  layCast(mesh, castOrder(layer), run, perMetre, [edges[0] - parapet, edges[edges.length - 1] + parapet], Math.min(2.2, level / 4), { ...lands, length }, course);
  for (const [from, to] of tubesIn(flow.row)) {
    const lanes = strips.slice(from, to);
    layStreet(mesh, { layer, run, course, perMetre, lanes, centre: -edges[from], gaps: { ground: [], paint: [], bays: [] }, kerbed: false, fast: shouldered(lanes), painted: true, length });
    for (const [edge, sign] of [[from, -1], [to, 1]] as const)
      ribbon(mesh, order("paint", layer), run, perMetre, (k) => {
        const [at, by] = [flow.at(run.at[k])[edge], sign * past(run.at[k])];
        return [at + Math.min(0, by), at + Math.max(0, by)];
      }, "wall", course);
  }
  if (!meets) return;
  for (const side of [-1, 1] as const) {
    const out = (at: number) => flow.outer(at, side) + side * (past(at) + outlineWidth / 2);
    const [points] = edgesAlong(run, perMetre, (k) => [out(run.at[k]), out(run.at[k])], course);
    stroke(mesh, order("outline"), [...faceAt(stage, side, 0, meets.start), ...points, ...faceAt(stage, side, length, meets.end)], perMetre);
  }
}
/** Strips from one to past another, over and over, those that part them left out. */
function runsOf({ strips }: Row, parting: (lane: Strip) => boolean): [from: number, to: number][] {
  const out: [number, number][] = [];
  for (const [i, lane] of strips.entries()) {
    if (parting(lane)) continue;
    const last = out.at(-1);
    if (last?.[1] === i) last[1] = i + 1;
    else out.push([i, i + 1]);
  }
  return out;
}
/** A level's tubes or spans. */
const tubesIn = (row: Row) => runsOf(row, (lane) => Boolean(lane.apart));
/** A road's carriageways. */
const waysIn = (row: Row) => runsOf(row, raised);

/** A road under the ground, seen through it: its edges dashed, but under other roads, and a wall across it where it comes up; its width too, faintly, where nothing's planned on the ground. */
function laySeen({ mesh, perMetre, length, run, course: cut }: Stage, flow: Flow, over: Flow | undefined, comesUp: { start: boolean; end: boolean }, lid: boolean) {
  const course: Course = { ...cut, shift: flow.shift };
  const { edges } = flow.row;
  const spans = lid ? [[0, edges.length - 1] as const] : tubesIn(flow.row);
  if (!over) for (const [from, to] of spans) band(mesh, order("ground"), run, perMetre, edges[from], edges[to], "tunnel", course);
  const last = edges.length - 1;
  // Nor by a mouth, where all on the lid has turned back and its own outline runs along it.
  const bare = lid && over ? over.gone() : [];
  const covered = (edge: number) => (at: number) => {
    if (bare.some(([from, to]) => at > from - 6 && at < to + 6)) return true;
    const [here, offset] = [over!.at(at), flow.at(at)[edge]];
    return over!.row.strips.some((lane, i) => !raised(lane) && offset > here[i] - 0.5 && offset < here[i + 1] + 0.5);
  };
  for (const edge of new Set(spans.flat())) {
    const outer = edge === 0 || edge === last;
    dashes(mesh, order("paint"), run, perMetre, [edges[edge] - 0.15, edges[edge] + 0.15], outer ? [6, 4] : [4, 8], outer ? "outline" : "portal", course, undefined, over && covered(edge));
  }
  for (const [comes, at] of [[comesUp.start, 0], [comesUp.end, length]] as const) {
    if (!comes) continue;
    const { at: place, dir } = placeAt(run, at);
    const told = at ? course.end : course.start;
    const way: W = told ? [told.n[1], -told.n[0]] : dir;
    for (const [from, to] of spans) shape(mesh, order("outline"), place, way, perMetre, bar([0, flow.at(at)[from] - 0.8], [0, flow.at(at)[to] + 0.8], 0.7), "wall");
  }
}

/** The road on its way down into a tunnel's mouths beyond an end: each of its ways growing dark between two walls. */
function layMouths({ mesh, perMetre, length, run, course }: Stage, flow: Flow, ways: readonly (readonly number[])[], end: "start" | "end", layer: number) {
  const at = end === "start" ? 0 : length;
  const out = (far: number) => (end === "start" ? slice(run, 0, far) : slice(run, length - far, length));
  const share = Math.min(1, length / 40);
  for (const [a, b] of ways) {
    for (const far of darkness) {
      const piece = out(far * share);
      if (piece) ribbon(mesh, order("lines", layer), piece, perMetre, (k) => [flow.at(piece.at[k])[a], flow.at(piece.at[k])[b]], "mouth", course);
    }
    const wall = out(wings * share);
    if (wall)
      for (const [edge, sign] of [[a, -1], [b, 1]] as const)
        ribbon(mesh, order("detail", layer), wall, perMetre, (k) => {
          // Lower the farther out, as the ground comes down to the road.
          const [inside, thick] = [flow.at(wall.at[k])[edge], sign * (0.7 - (0.5 * Math.abs(wall.at[k] - at)) / (wings * share))];
          return [inside + Math.min(0, thick), inside + Math.max(0, thick)];
        }, "wall", course);
  }
}
