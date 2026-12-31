import { expect, test } from "bun:test";
import type { Point } from "../../app/lib/data";
import { type Deck, type Lane, type SectionLayout, mainDeck, turnedLayout } from "../../app/lib/street";
import { type Parts, isFast, meeting, partsOf, roadWithin } from "../../app/lib/street-joint";
import { oneWay } from "../../app/lib/street-levels";
import { worldOf } from "../../app/lib/street-line";
import { planMesh, planStretches } from "../../app/lib/street-plan";
import { laid, layings } from "../../app/lib/street-replaced";
import { readTile } from "../../app/lib/street-store";
import { tileWorld } from "../../app/lib/street-tiles";
import { car, deck, e99, green, paintAt, street, treesIn, walk } from "../street-fixtures";

const { place, way } = e99;
const shoulder = (width = 1): Lane => ({ kind: "shoulder", width });
const grass = (width: number, trees?: true): Lane => ({ kind: "green", width, ...(trees && { trees }) });
const path: Lane = { kind: "cycleway", width: 4, dir: "both" };
const lanes = (dir: "forward" | "backward", count: number) => Array.from({ length: count }, () => car(dir, 3.5));
const ground = (...all: (Lane | Lane[])[]): SectionLayout => ({ lanes: all.flat(), decks: [] });
const ramp = (dir: "forward" | "backward") => [shoulder(), car(dir, 3.5), shoulder()];

/** A motorway with a ramp to each side and a local road on a bridge down its middle, then under a lid with the local road on it. */
const motorway = [shoulder(3), ...lanes("backward", 4), shoulder(), { kind: "median", width: 3 } as Lane, shoulder(), ...lanes("forward", 4), shoulder(3)];
const bridge: Deck = { id: "d-b", form: "bridge", level: 7, tubes: [[shoulder(), car("backward", 3.5), car("forward", 3.5), shoulder()]] };
const open: SectionLayout = { ...ground(ramp("backward"), grass(3), motorway, grass(3), ramp("forward"), grass(15), path), decks: [bridge] };
const lid: SectionLayout = {
  ...ground(grass(30, true), shoulder(), lanes("backward", 2), { kind: "median", width: 4 }, lanes("forward", 2), shoulder(), grass(20, true), path),
  decks: [deck({ form: "box", level: 8, tubes: [oneWay("backward", 4), oneWay("forward", 4)] })],
};
const tunnel: SectionLayout = { lanes: [], decks: [deck()] };
const plain = ground(grass(3), motorway, grass(3));
const road = ground(walk(), { kind: "cycle", width: 1.8, dir: "backward" }, car("backward"), car("forward"), { kind: "cycle", width: 1.8, dir: "forward" }, walk());

test("a road's own lanes are told from the roads beside it, and a motorway from a street", () => {
  expect(roadWithin(open.lanes)).toEqual([4, 17]);
  // A street is all of it, whatever parts its lanes; so is a road with as many lanes in each part.
  expect(roadWithin([walk(), car("backward"), grass(2), { kind: "bus", width: 3, dir: "backward" }, { kind: "bus", width: 3, dir: "forward" }, grass(2), car("forward"), walk()])).toEqual([1, 7]);
  expect([open, lid, tunnel, plain].map(isFast)).toEqual([true, true, true, true]);
  expect([ground(street), road, ground(walk(), shoulder(0.25), car("backward"), car("forward"), shoulder(0.25), walk())].map(isFast)).toEqual([false, false, false]);
  // A roundabout over a road: as many lanes as that has, but none of its shoulders.
  const under = deck({ form: "box", tubes: [oneWay("backward", 2), oneWay("forward", 2)] });
  expect(mainDeck({ lanes: [...lanes("backward", 2), green, ...lanes("forward", 2)], decks: [under] })).toBe(under);
  // And a tram's tunnel with nothing over it is where it runs.
  const tram = deck({ tubes: [[{ kind: "tram", width: 3.6, dir: "backward" }, { kind: "tram", width: 3.6, dir: "forward" }]] });
  expect(mainDeck({ lanes: [], decks: [tram] })).toBe(tram);
});

test("two stretches meet in one place, whatever levels they're on", () => {
  const all = [open, lid, tunnel, plain, road, ground(street), ...[open, lid].map(turnedLayout)].map(partsOf);
  const rising = (edges: readonly number[]) => edges.every((edge, i) => !i || edge >= edges[i - 1] - 1e-6);
  const outer = (parts: Parts, meet: ReturnType<typeof meeting>[0]) => [meet.ground[0] + (meet.left?.by ?? 0), meet.ground[parts.ground.strips.length] - (meet.right?.by ?? 0)];
  for (const a of all)
    for (const b of all) {
      const [ofA, ofB] = meeting(a, b);
      // Seen from either it's the same, no strip turned inside out.
      const back = meeting(b, a);
      for (const [one, other] of [[ofA, back[1]!], [ofB!, back[0]]]) {
        expect(one.ground.map((edge) => edge.toFixed(3))).toEqual(other.ground.map((edge) => edge.toFixed(3)));
        expect(rising(one.ground) && rising(one.road)).toBe(true);
      }
      expect([ofA.road[0], ofA.road.at(-1)!]).toEqual([expect.closeTo(ofB!.road[0], 3), expect.closeTo(ofB!.road.at(-1)!, 3)]);
      // A corner's cut never reaches in past what's beyond it.
      if (!a.ground.strips.length || !b.ground.strips.length) continue;
      const [[a0, a1], [b0, b1]] = [outer(a, ofA), outer(b, ofB!)];
      if (ofA.left) expect(a0).toBeLessThanOrEqual(-ofA.left.to + 1e-6);
      if (ofB!.right) expect(b1).toBeGreaterThanOrEqual(ofB!.right.to - 1e-6);
      // With no corner to either, they're as broad.
      if (!ofA.left && !ofB!.left && !ofA.loops.length && !ofB!.loops.length) expect(a0).toBeCloseTo(b0, 3);
      if (!ofA.right && !ofB!.right && !ofA.loops.length && !ofB!.loops.length) expect(a1).toBeCloseTo(b1, 3);
    }
});

test("a road on a lid parts round the portal, into the ramps and onto the bridge", () => {
  const line: Point[] = [place(0, 0), place(0, 800)];
  const stretches = planStretches(line, [
    { id: "a", at: place(0, 150), bearing: 0, from: place(0, 0), after: open.lanes, afterDecks: open.decks },
    { id: "b", at: place(0, 500), bearing: 0, from: place(0, 400), after: lid.lanes, afterDecks: lid.decks },
    { id: "c", at: place(0, 750), bearing: 0, from: place(0, 700), after: plain.lanes },
  ]);
  const [south, middle, north] = stretches.map((stretch) => planMesh(stretch.section.id, stretch)!);
  const [before, on] = [partsOf(open), partsOf(lid)];
  const [ofOpen, ofLid] = meeting(before, on);
  // The ramps go on in the lid's outer lanes, its inner ones on the bridge.
  const at = (edges: readonly number[], i: number) => (edges[i] + edges[i + 1]) / 2;
  const [left, right] = [at(ofOpen.ground, 1), at(ofOpen.ground, 19)];
  expect(ofLid!.ground[2]).toBeCloseTo(ofOpen.ground[1], 3);
  expect([left, right].map(Math.sign)).toEqual([-1, 1]);
  for (const x of [left, right]) {
    expect(paintAt(south, place(x, 395))).toBe("asphalt");
    expect(paintAt(middle, place(x, 405))).toBe("asphalt");
  }
  expect(paintAt(middle, place(1.5, 403))).toBe("asphalt");
  // Between them the park lies over the portal, with nothing of the motorway's lanes on it, trees clear of its edge.
  for (const x of [-12, 12]) {
    expect(paintAt(middle, place(x, 405))).toBe("green");
    expect(paintAt(south, place(x, 380))).toBe("asphalt");
  }
  const world = [worldOf(place(0, 400))[1], worldOf(place(0, 401))[1]];
  const perMetre = world[0] - world[1];
  const trees = treesIn(middle);
  expect(trees.length).toBeGreaterThan(40);
  for (const [, y] of trees) expect(world[0] - y).toBeGreaterThan(4 * perMetre);
  // The road into the lid's mouth grows dark, and out of it.
  expect(paintAt(south, place(-14, 398))).toBe("mouth");
  expect(paintAt(north, place(-14, 702))).toBe("mouth");
  // Where nothing takes it on it turns: asphalt, then the park, before the lid ends.
  const [turnedAt] = [at(on.ground.edges, 4)];
  expect(paintAt(middle, place(turnedAt, 690))).toBe("asphalt");
  expect(paintAt(middle, place(turnedAt, 697))).toBe("green");
});

test("what a plan ends is closed: a rounded corner, its outline on in to the tunnel", () => {
  const line: Point[] = [place(0, 0), place(0, 600)];
  const stretches = planStretches(line, [
    { id: "a", at: place(0, 100), bearing: 0, after: ground(motorway, grass(18), path).lanes },
    { id: "b", at: place(0, 500), bearing: 0, from: place(0, 300), afterDecks: tunnel.decks },
  ]);
  const mesh = planMesh("a", stretches[0])!;
  const edge = partsOf(stretches[0].layout).ground.edges.at(-1)!;
  // Its path runs up to it, but not into the corner.
  expect(paintAt(mesh, place(edge - 1, 270))).toBe("cycleway");
  expect(paintAt(mesh, place(edge - 1, 299))).toBeUndefined();
  // Across its end lies the outline, from the corner to the portal.
  expect(paintAt(mesh, place(edge - 15, 299.9))).toBe("outline");
  // A sidewalk only one of two streets has comes in to nothing, no corner to it.
  const [narrow, broad] = [ground([car("backward"), car("forward"), walk()]), ground(street)].map(partsOf);
  const [ofNarrow, ofBroad] = meeting(narrow, broad);
  expect(ofBroad!.left).toBeUndefined();
  expect(ofBroad!.ground[0]).toBeCloseTo(ofNarrow.ground[0], 3);
  expect(ofBroad!.ground[1]).toBeCloseTo(ofBroad!.ground[0], 3);
});

test("a street's name goes with it where a plan takes its place, and stays where the plan is that street", () => {
  const [x, y] = worldOf(place(0, 0));
  const tile = { x: Math.floor(x / tileWorld), y: Math.floor(y / tileWorld) };
  const plans = laid(layings({ title: "E99 Prøvevik–Testnes", line: [place(0, -100), place(0, 100)], sections: [{ at: place(0, 0), bearing: 0, after: plain.lanes }] }));
  const ways = [
    way({ highway: "trunk", ref: "E 99", name: "Gamleveien" }, [-60, -100], [-60, 100]),
    way({ highway: "residential", name: "Samme vei" }, [2, -100], [2, 100]),
    way({ highway: "residential", name: "Naboveien" }, [90, -100], [90, 100]),
  ];
  const { unnamed = [] } = readTile(tile, { ways, trees: [] }, plans).mesh()!;
  expect([...new Set(unnamed.map(({ name }) => name))]).toEqual(["Gamleveien"]);
});
