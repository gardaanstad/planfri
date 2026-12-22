import { expect, test } from "bun:test";
import type { Point } from "../../app/lib/data";
import { type Junction, type JunctionLayout, armSummary, cleanJunction, cleanLayout, crossingLegs, incoming, junctionFigures, junctionSummary, junctionsChange } from "../../app/lib/junction";
import { layoutBetween } from "../../app/lib/junction-between";
import { asRoundabout, copyLayout, hasRefuge, plainLayout, plainStarts, openings, steppedTo, turnedTo, withArrow, withRefuge, withSection } from "../../app/lib/junction-edit";
import { handlesOf, junctionMesh, junctionPaths, reachOf } from "../../app/lib/junction-geometry";
import { junctionsAlong, junctionsIn, readJunction } from "../../app/lib/junction-read";
import { junctionsRedrawn, offLine, redrawn } from "../../app/lib/line-redrawn";
import { type Lane, takesJunctions } from "../../app/lib/street";
import { groundLine, worldOf } from "../../app/lib/street-line";
import { arm, car, cross, linesOf, storgata, street, town, walk } from "../street-fixtures";

test("an intersection is summed up, compared and stored as what it is", () => {
  expect(junctionSummary(cross)).toBe("Kryss med høyreregel · 4 armer · 4 gangfelt");
  expect(junctionSummary({ ...cross, control: "signals", raised: true })).toBe("Lyskryss · opphøyd · 4 armer · 4 gangfelt");
  expect(junctionSummary(asRoundabout({ ...cross, raised: true }))).toBe("Rundkjøring · 4 armer · 4 gangfelt");
  expect(armSummary(arm(272, { name: "Torggata" }))).toBe("Torggata, vest · 2 fortau · 2 kjørefelt · 11 m · gangfelt");
  // What two layouts are compared by: a refuge splits the crossing.
  expect(Object.fromEntries(junctionFigures(cross).map(({ name, value }) => [name, value]))).toEqual({
    Gangfelt: "4",
    "Lengste gangfelt i ett": "6 m",
    "Kjørefelt inn": "4",
    Hjørneradius: "6 m",
  });
  expect(crossingLegs(withRefuge(street, true))).toEqual([3, 3]);
  // Its arms clockwise, its measures in range, nothing kept that means nothing.
  const stored = cleanLayout({ ...cross, radius: 80, island: 5, arms: [arm(-90, { name: " ", yields: undefined }), arm(370, { turns: ["", ""] })] });
  expect(stored).toEqual({
    form: "cross",
    control: "right",
    radius: 25,
    arms: [
      { id: "a-370", bearing: 10, lanes: street, crossing: true },
      { id: "a--90", bearing: 270, lanes: street, crossing: true },
    ],
  });
  // OpenStreetMap's day goes with today's layout.
  expect(cleanJunction({ id: "k-1", at: [59.12345678, 10], after: cross, osm: "2026-12-01" })).not.toHaveProperty("osm");
  const one: Junction = { id: "k-1", name: "Torggata", at: [60, 10], before: cross };
  expect(junctionsChange([one], [{ ...one, after: asRoundabout(cross), source: "https://example.no/plan" }, { ...one, id: "k-2" }])).toBe(
    "Kryss 1: planlagt kryss og kilde. Kryss 2 lagt til.",
  );
  expect(junctionsChange([one], [{ before: cross, at: [60, 10], name: "Torggata", id: "k-1" }])).toBe("");
  // Streets take them, as lines or as an area rebuilt; a park or a railway doesn't.
  expect(takesJunctions({ categories: ["Vei"], geometryType: "area" })).toBe(true);
  expect(takesJunctions({ categories: ["Byrom og park"], geometryType: "area" })).toBe(false);
  expect(takesJunctions({ categories: ["Samferdsel", "Jernbane"], geometryType: "line" })).toBe(false);
});

test("an intersection's arms are added, turned and given a section's strips", () => {
  // Turned near straight across from another it's set there; near one beside it, clear of that.
  const three = [arm(0), arm(100), arm(250)];
  expect(turnedTo(three, "a-100", 177)).toBe(180);
  expect(turnedTo(three, "a-100", 60.4)).toBe(60);
  expect(turnedTo(three, "a-100", 6)).toBe(15);
  expect(turnedTo(three, "a-100", 355)).toBe(345);
  // Near a way the street runs already it settles there first, and steps off it again.
  expect(turnedTo(three, "a-100", 174, [171.5])).toBe(171.5);
  expect(steppedTo([arm(90), arm(171.5, { id: "a-s" })], "a-s", 5, [171.5])).toBe(177);
  // One more: the street that ends there goes on, its lanes as seen from the other side.
  const tee: JunctionLayout = { ...cross, arms: [arm(0), arm(180), arm(270, { name: "Torggata", lanes: [walk(3), car("backward"), walk(1)] })] };
  expect(openings(tee)).toEqual([{ bearing: 90, name: "Torggata", lanes: [walk(1), car("forward"), walk(3)] }]);
  // With none that ends, an ordinary street in each wide gap, or in the widest there is.
  expect(openings({ arms: [arm(0), arm(180)] })).toEqual([{ bearing: 90 }, { bearing: 270 }]);
  expect(openings(cross)).toEqual([{ bearing: 45 }]);
  expect(openings({ arms: [0, 25, 50, 80, 105, 130, 160, 185, 210, 240, 265, 290, 320, 340].map((bearing) => arm(bearing)) })).toHaveLength(1);
  // A section looked along northward, on the arm north as it is and on the one south turned round.
  const planned: Lane[] = [walk(4), { kind: "cycleway", width: 2, dir: "backward" }, car("backward"), car("forward"), walk(1)];
  const [north, east, south] = withSection(copyLayout(cross), planned, 0).arms;
  expect(north.lanes).toEqual(planned);
  expect(east.lanes).toEqual(street);
  expect(south.lanes.map((lane) => `${lane.kind}${lane.dir ?? ""}`)).toEqual(["walk", "carbackward", "carforward", "cyclewayforward", "walk"]);
  // Arrows go on and off a lane one way at a time, in their order.
  const two = arm(0, { lanes: [car("backward"), car("backward"), car("forward")] });
  const turns = withArrow(two, 1, "right");
  expect(turns).toEqual(["", "right"]);
  expect(withArrow({ ...two, turns }, 1, "through")).toEqual(["", "through;right"]);
  expect(withArrow({ ...two, turns }, 1, "right")).toBeUndefined();
  expect(withArrow({ ...two, turns: ["slight_left", ""] }, 0, "left")).toBeUndefined();
  // A roundabout gives who crosses a refuge, where there's traffic both ways.
  const round = asRoundabout({ ...cross, arms: [arm(0), arm(120), arm(240, { lanes: [walk(), car("backward"), walk()] })] });
  expect(round.arms.map(({ lanes }) => hasRefuge(lanes))).toEqual([true, true, false]);
  // To start from where nothing's drawn: on the streets that run there, a T to each side, the one a street meets first.
  const starts = plainStarts(0, [{ bearing: 4, name: "Toftes gate" }, { bearing: 184, name: "Toftes gate" }, { bearing: 280, name: "Grüners gate" }]);
  expect(starts.map(({ name }) => name)).toEqual(["Kryss", "T-kryss mot vest", "T-kryss mot øst", "Rundkjøring"]);
  expect(starts[1].layout.arms.map(({ bearing, name }) => [bearing, name])).toEqual([[4, "Toftes gate"], [184, "Toftes gate"], [280, "Grüners gate"]]);
  expect(plainLayout(350).arms.map(({ bearing }) => bearing)).toEqual([350, 80, 170, 260]);
});

test("what's placed along a line goes with it as it's drawn anew, and back with it", () => {
  const line = [place(0, 0), place(0, 200)];
  const parts = [
    { id: "x-a", at: place(0, 50), bearing: 180 },
    { id: "x-b", at: place(0, 150), bearing: 0, from: place(0, 100) },
  ];
  const near = (at: Point, x: number, y: number) => expect(at).toEqual([expect.closeTo(place(x, y)[0], 5), expect.closeTo(place(x, y)[1], 5)]);
  // Beside the old one, each goes straight across to it; far off, as far along. Looked the way it was.
  const beside = [place(10, 0), place(10, 200)];
  const [a, b] = redrawn(line, beside, parts);
  near(a.at, 10, 50);
  near(b.from!, 10, 100);
  expect([a.bearing, b.bearing]).toEqual([180, 0]);
  // Drawn from nothing point by point, they wait for a line and take their place from where they were put.
  const [none, first, whole] = [[], [place(300, 0), place(300, 40)], [place(300, 0), place(300, 40), place(300, 400)]];
  const waiting = redrawn(beside, none, [a, b]);
  expect(waiting).toEqual([a, b]);
  const [c] = redrawn(first, whole, redrawn(none, first, waiting));
  near(c.at, 300, 100);
  // Undone, they're back to the letter.
  expect(redrawn(whole, line, redrawn(first, whole, redrawn(none, first, waiting)))).toEqual(parts);
  // One OpenStreetMap placed stays.
  const crossing: Junction = { id: "k-1", at: place(0, 100), before: cross };
  expect(junctionsRedrawn(line, whole, [{ ...crossing, osm: "2026-12-01" }])[0].at).toEqual(crossing.at);
  expect(offLine(whole, crossing)).toBe(true);
  expect(offLine(line, crossing)).toBe(false);
});

test("one layout slides into another where they're the same streets", () => {
  const wider: JunctionLayout = {
    ...cross,
    radius: 10,
    raised: true,
    arms: cross.arms.map((one) => ({ ...one, id: `${one.id}-new`, bearing: one.bearing + 10, lanes: [walk(4.5), { kind: "cycleway", width: 2, dir: "backward" }, car("backward"), car("forward"), walk()] })),
  };
  // Half way, with the old marks and the new to fade between.
  const [was, is] = layoutBetween(cross, wider, 0.5)!;
  expect([was.raised, is?.raised]).toEqual([undefined, true]);
  expect(is).toMatchObject({ radius: 8 });
  expect(is!.arms[0]).toMatchObject({ bearing: 5 });
  expect(is!.arms[0].lanes.map(({ kind, width }) => `${kind} ${width}`)).toEqual(["walk 3.5", "cycleway 1", "car 3", "car 3", "walk 2.5"]);
  // Marked the same, one is enough; there, it's the other.
  expect(layoutBetween(cross, { ...cross, radius: 10 }, 0.5)).toHaveLength(1);
  expect(layoutBetween(cross, { ...cross, radius: 10 }, 1)![0].radius).toBe(10);
  // The short way round, over north.
  const north = (bearing: number) => ({ ...cross, arms: [arm(bearing, { id: "a-n" }), arm(180)] });
  expect(layoutBetween(north(350), north(10), 0.5)![0].arms[0].bearing).toBe(360);
  // Not into a roundabout, nor with an arm more or another street.
  expect(layoutBetween(cross, asRoundabout(cross), 0.5)).toBeUndefined();
  expect(layoutBetween(cross, { ...cross, arms: cross.arms.slice(1) }, 0.5)).toBeUndefined();
  expect(layoutBetween({ ...cross, arms: [arm(0), arm(90)] }, { ...cross, arms: [arm(0), arm(150)] }, 0.5)).toBeUndefined();
});

test("any intersection draws whole, its corners round and its crossings clear of refuges", () => {
  const foot = arm(45, { lanes: [{ kind: "walk", width: 3 }] });
  const cycled: Lane[] = [walk(), { kind: "cycle", width: 1.8, dir: "backward" }, car("backward"), car("forward"), { kind: "cycle", width: 1.8, dir: "forward" }, walk()];
  const layouts: JunctionLayout[] = [
    cross,
    { ...cross, raised: true, control: "signals", radius: 1 },
    { ...cross, control: "yield", arms: [arm(0, { lanes: cycled }), arm(180, { lanes: cycled }), arm(200, { yields: true })] },
    { ...cross, radius: 25, arms: [arm(10), arm(25), arm(40), arm(300)] },
    { ...cross, arms: [arm(0), arm(0.1), foot] },
    { ...cross, arms: [arm(0, { lanes: [car("backward")] }), arm(180, { lanes: [car("forward", 0.3)] })] },
    { ...cross, arms: [foot, arm(200, { lanes: [walk()] })] },
    asRoundabout(cross),
    { ...asRoundabout(cross), island: 1, arms: [arm(0), arm(20), arm(200), foot] },
    { ...asRoundabout(cross), island: 40, radius: 25 },
  ];
  for (const layout of layouts) {
    const reach = reachOf(layout);
    expect(reach).toBeLessThanOrEqual(80);
    const paths = junctionPaths(layout, reach);
    expect(paths.length).toBeGreaterThan(0);
    for (const { d } of paths) expect(d).not.toMatch(/NaN|Infinity|undefined/);
  }
  // A corner is cut at its radius: the asphalt reaches less far into it the smaller that is.
  const outline = (radius: number) => {
    const asphalt = junctionPaths({ ...cross, radius }, 30).find(({ paint }) => paint === "asphalt")!;
    const points = [...asphalt.d.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)]);
    // How near its diagonal, north-east, the kerb comes to the middle's own corner at 3 m, 3 m.
    return Math.max(...points.filter(([x, y]) => Math.abs(x + y) < 0.6 && x > 0).map(([x]) => x));
  };
  expect(outline(1)).toBeLessThan(outline(8));
  // What's taken hold of on it: each arm's crossing, painted or not, and the corner that's squarest, its rounding's centre as far out as it's drawn.
  const { crossings, corner } = handlesOf(cross);
  expect(crossings).toHaveLength(4);
  expect(crossings[0]).toMatchObject({ from: expect.closeTo(9.4, 1), left: 3, right: 3 });
  expect(corner!.at).toEqual([expect.closeTo(3, 5), expect.closeTo(3, 5)]);
  expect(corner!.perRadius).toBeCloseTo(Math.SQRT2, 5);
  expect(handlesOf(asRoundabout(cross)).corner).toBeUndefined();
  expect(handlesOf({ ...cross, arms: [foot] }).crossings).toEqual([]);
  // The map's, in the same shape, as triangles.
  const mesh = junctionMesh("k", [60, 10], cross)!;
  expect(mesh.key).toBe("k");
  expect(junctionMesh("k", [60, 10], { ...cross, arms: [] })).toBeUndefined();
});

const { place, way } = storgata;

test("the intersections along a street, and how each lies, are read off OpenStreetMap", () => {
  const lines = linesOf(town);
  const along = junctionsAlong(lines, groundLine([place(0, -100), place(0, 240)]));
  expect(along.map(({ streets, along: metres }) => `${streets.join("/")} ${Math.round(metres / 10) * 10}`)).toEqual(["Tverrgata 100", "Smuget 200"]);
  // In an area, all the streets that meet, the nearest its middle first.
  const area = [place(-40, -40), place(40, -40), place(40, 40), place(-40, 40)];
  expect(junctionsIn(lines, area).map(({ streets }) => streets.toSorted())).toEqual([["Storgata", "Tverrgata"]]);

  const { at, layout } = readJunction(lines, worldOf(place(4, -3)))!;
  expect(at[0]).toBeCloseTo(place(0, 0)[0], 5);
  expect(layout.form).toBe("cross");
  // Lights at its crossing; its smaller street would give way without them.
  expect(layout.control).toBe("signals");
  expect(layout.arms.map(({ bearing, name }) => `${name} ${bearing}`)).toEqual(["Storgata 0", "Tverrgata 90", "Storgata 180", "Tverrgata 270"]);
  expect(layout.arms.map(({ crossing }) => Boolean(crossing))).toEqual([false, false, true, false]);
  // Storgata north comes in with two lanes, their arrows from the driver's left.
  const [north] = layout.arms;
  expect(incoming(north.lanes)).toHaveLength(2);
  expect(north.turns).toEqual(["left", "through;right"]);
  // Smuget's traffic comes in, none goes out.
  const tee = readJunction(lines, worldOf(place(0, 100)))!.layout;
  expect(tee.control).toBe("yield");
  const smuget = tee.arms.find(({ name }) => name === "Smuget")!;
  expect(smuget.yields).toBe(true);
  expect(smuget.lanes.filter(({ kind }) => kind === "car").map(({ dir }) => dir)).toEqual(["backward"]);
  expect(readJunction(lines, worldOf(place(0, 200)))).toBeUndefined();
});

test("a roundabout is read by its ring, a street in two carriageways as one arm", () => {
  const ring = Array.from({ length: 17 }, (_, i): [number, number] => [14 * Math.cos((i * Math.PI) / 8), 14 * Math.sin((i * Math.PI) / 8)]);
  const lines = linesOf([
    way({ highway: "secondary", junction: "roundabout", oneway: "yes" }, ...ring),
    way({ highway: "secondary", name: "Ringveien", lanes: "2" }, ring[4], [0, 120]),
    way({ highway: "secondary", name: "Ringveien", lanes: "2" }, ring[12], [0, -120]),
    // In and out apart, some way east, joined further off.
    way({ highway: "secondary", name: "Utfarten", oneway: "yes" }, ring[15], [40, -5], [120, -5]),
    way({ highway: "secondary", name: "Utfarten", oneway: "yes" }, [120, 5], [40, 5], ring[1]),
  ]);
  const { layout } = readJunction(lines, worldOf(place(0, 0)))!;
  expect(layout.form).toBe("roundabout");
  expect(layout.island).toBeGreaterThan(9);
  expect(layout.island).toBeLessThan(14);
  expect(layout.arms.map(({ name }) => name).toSorted()).toEqual(["Ringveien", "Ringveien", "Utfarten"]);
  const out = layout.arms.find(({ name }) => name === "Utfarten")!;
  expect(Math.abs(out.bearing - 90)).toBeLessThan(6);
});
