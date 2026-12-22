import { expect, test } from "bun:test";
import { type StreetLine, streetTileMesh } from "../../app/lib/street-geometry";
import { type W, denser, lengthOf, placeAt, worldOf } from "../../app/lib/street-line";
import { StreetNet } from "../../app/lib/street-net";
import { type Way, e99, linesOf, paintAt, treesIn } from "../street-fixtures";

const { place, way } = e99;
const netOf = (ways: Way[]) => {
  const lines = linesOf(ways);
  const net = new StreetNet();
  for (const line of lines) net.add(line);
  return { lines, net };
};
/** A mesh of all that lies within some 150 m of the middle; a tile's 305. */
const meshOf = ({ lines, net }: { lines: StreetLine[]; net: StreetNet }, trees: number[] = [], within = 150) => {
  const [x, y] = worldOf(place(0, 0));
  const half = within * lines[0].perMetre;
  return streetTileMesh("t", [x - half, y - half, x + half, y + half], lines, net, { trees })!;
};
const street = { highway: "secondary", "sidewalk:both": "separate" };

test("a street that ends aslant in another is cut along it, no corner sticking out", () => {
  const drawn = netOf([way({ ...street, lanes: "2" }, [-120, 0], [0, 0], [120, 0]), way({ ...street, lanes: "4" }, [0, 0], [80, 100])]);
  const mesh = meshOf(drawn);
  // Its far corner, squared to itself, would lie some 5 m out past the other's kerb.
  expect(paintAt(mesh, place(5, -4.2))).not.toBe("asphalt");
  expect(paintAt(mesh, place(0, -2))).toBe("asphalt");
  expect(paintAt(mesh, place(22, 25))).toBe("asphalt");
});

test("a broad street's kerb is no further out, where it goes on narrower past a side street, than the side street's mouth", () => {
  const { lines, net } = netOf([way({ ...street, lanes: "4" }, [0, -120], [0, 0]), way({ ...street, lanes: "2" }, [0, 0], [0, 120]), way({ highway: "residential" }, [0, 0], [60, 80])]);
  const [broad, narrow] = lines;
  const [, right] = net.kerbsAt(broad, lengthOf(broad));
  expect(right).toBeLessThan(broad.kerbs[1] - 1);
  expect(right).toBeGreaterThanOrEqual(narrow.kerbs[1]);
  expect(net.kerbsAt(broad, 20)).toEqual(broad.kerbs);
  // One the tram runs in keeps its width: its rails lie out to the kerb.
  const railed = netOf([way({ ...street, lanes: "4", embedded_rails: "tram" }, [0, -120], [0, 0]), way({ ...street, lanes: "2" }, [0, 0], [0, 120]), way({ highway: "residential" }, [0, 0], [60, 80])]);
  expect(railed.net.kerbsAt(railed.lines[0], 120)[1]).toBeCloseTo(railed.lines[0].kerbs[1], 1);
});

test("a road that parts in its two ways keeps its lanes and width where they part, and no lines cross between them", () => {
  const fast = { highway: "trunk", maxspeed: "80" };
  const { lines, net } = netOf([way({ ...fast, lanes: "2" }, [0, -200], [0, 0]), way({ ...fast, lanes: "1", oneway: "yes" }, [0, 0], [6, 60], [8, 200]), way({ ...fast, lanes: "1", oneway: "yes" }, [-8, 200], [-6, 60], [0, 0])]);
  const [whole, on, back] = lines;
  const [left, right] = net.kerbsAt(whole, lengthOf(whole));
  expect(net.kerbsAt(on, 0)[1]).toBeCloseTo(right, 2);
  // Drawn towards the point, its right is the whole one's left.
  expect(net.kerbsAt(back, lengthOf(back))[1]).toBeCloseTo(-left, 2);
  // As broad as it is but for its kerbs' flaring a little on the way out.
  expect(right - whole.kerbs[1]).toBeGreaterThan(0);
  expect(right - whole.kerbs[1]).toBeLessThan(0.4);
  expect(net.kerbsAt(whole, 100)).toEqual(whole.kerbs);
  // Their edge lines on the side the other lies begin where they've come apart.
  const [none] = net.gaps(on).cuts!.left.none;
  expect(none[0]).toBeCloseTo(0, 1);
  expect(none[1]).toBeGreaterThan(2);
  expect(net.gaps(on).cuts!.right.none).toEqual([]);
  // Nothing of either stops at the other, as at a street that crosses.
  expect(net.gaps(on).paint).toEqual([]);
});

/** The sharpest a kerb turns within a metre, in degrees, along a stretch of a road as it's drawn. */
function sharpest(net: StreetNet, line: StreetLine, side: 0 | 1, from: number, to: number) {
  const { run } = net.course(line);
  const places: W[] = [];
  for (let at = from; at <= to; at += 1) {
    const { at: [x, y], dir } = placeAt(run, at);
    const by = net.kerbsAt(line, at)[side] * line.perMetre;
    places.push([x - dir[1] * by, y + dir[0] * by]);
  }
  const way = places.slice(1).map(([x, y], i) => Math.atan2(y - places[i][1], x - places[i][0]));
  return Math.max(...way.slice(1).map((turn, i) => Math.abs(((turn - way[i] + 3 * Math.PI) % (2 * Math.PI)) - Math.PI))) * (180 / Math.PI);
}

test("a street drawn way by way is one line through where they meet, seen from either, its bend there evened out", () => {
  // The same bend in a way's middle and where two meet, one drawn the other way round.
  const [whole] = [netOf([way(street, [-100, 0], [0, 0], [80, 60])])];
  const parted = netOf([way(street, [-100, 0], [0, 0]), way(street, [80, 60], [0, 0])]);
  const [first, second] = parted.lines;
  const drawn = [placeAt(parted.net.course(first).run, 100), placeAt(parted.net.course(second).run, 100)];
  const metres = ([a, b]: readonly { at: W }[]) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) / first.perMetre;
  expect(metres(drawn)).toBeLessThan(0.02);
  expect(metres([drawn[0], placeAt(whole.net.course(whole.lines[0]).run, 100)])).toBeLessThan(0.05);
  // Heading the same way, the one against the other.
  expect(drawn[0].dir[0] * drawn[1].dir[0] + drawn[0].dir[1] * drawn[1].dir[1]).toBeLessThan(-0.97);
  expect(sharpest(parted.net, first, 1, 85, 99)).toBeLessThan(12);
});

test("a road drawn all the way round to where it began has no corner there", () => {
  const ring = Array.from({ length: 25 }, (_, i): [number, number] => [40 * Math.cos((i * Math.PI) / 12), 40 * Math.sin((i * Math.PI) / 12)]);
  const { lines, net } = netOf([way(street, ...ring)]);
  const { run } = net.course(lines[0]);
  const middle = worldOf(place(0, 0));
  for (const [x, y] of run.points) expect(Math.abs(Math.hypot(x - middle[0], y - middle[1]) / lines[0].perMetre - 40)).toBeLessThan(1);
});

test("a side street ends where the street it meets is drawn, not at the corner it's mapped with", () => {
  const { lines, net } = netOf([way(street, [-60, -40], [0, 0], [-60, 40]), way({ highway: "residential" }, [0, 0], [80, 0])]);
  const [main, side] = lines;
  const bend = placeAt(net.course(main).run, main.at[1]).at;
  const [x, y] = net.course(side).run.points[0];
  expect(Math.hypot(x - bend[0], y - bend[1]) / side.perMetre).toBeLessThan(0.05);
  expect(Math.hypot(x - side.points[0][0], y - side.points[0][1]) / side.perMetre).toBeGreaterThan(0.5);
});

test("where a street parts in two, its kerbs flare out to either way without a corner, and its cycle lanes run on", () => {
  const two = { highway: "secondary", lanes: "2", cycleway: "lane" };
  const one = { highway: "secondary", lanes: "1", oneway: "yes", "cycleway:right": "lane" };
  const { lines, net } = netOf([way(two, [0, -100], [0, 0]), way(one, [0, 0], [10, 40], [10, 120]), way(one, [-10, 120], [-10, 40], [0, 0])]);
  const [whole, on, back] = lines;
  expect(sharpest(net, whole, 1, 85, 100)).toBeLessThan(6);
  expect(sharpest(net, on, 1, 1, 30)).toBeLessThan(6);
  const length = lengthOf(back);
  expect(sharpest(net, back, 1, length - 30, length - 1)).toBeLessThan(6);
  for (const line of [whole, on, back]) expect(net.gaps(line).paint).toEqual([]);
});

test("what's between a street's two ways is an island, round at its ends, and asphalt past them", () => {
  const one = { highway: "secondary", lanes: "1", oneway: "yes", "sidewalk:right": "separate" };
  const drawn = netOf([way({ ...street, lanes: "2" }, [0, -120], [0, -30]), way(one, [0, -30], [6, 0], [0, 30]), way(one, [0, 30], [-6, 0], [0, -30]), way({ ...street, lanes: "2" }, [0, 30], [0, 120])]);
  const mesh = meshOf(drawn);
  expect(paintAt(mesh, place(0, 0))).toBe("median");
  // In its tip the lanes are less than a metre and a half apart.
  const ground = Array.from({ length: 61 }, (_, i) => paintAt(mesh, place(0, i / 2)));
  const end = ground.findIndex((paint) => paint === "asphalt");
  expect(end).toBeGreaterThan(8);
  expect(end).toBeLessThan(50);
  expect(ground.slice(end).every((paint) => paint === "asphalt" || paint === "centre" || paint === "line")).toBe(true);
  expect(ground.slice(0, end - 1).every((paint) => paint === "median")).toBe(true);
  // A crossing goes through it at the height of the street.
  const crossed = netOf([...[[0, -120, 0, -30]].map(([a, b, c, d]) => way({ ...street, lanes: "2" }, [a, b], [c, d])), way(one, [0, -30], [6, 0], [0, 30]), way(one, [0, 30], [-6, 0], [0, -30]), way({ ...street, lanes: "2" }, [0, 30], [0, 120]), way({ highway: "footway", footway: "crossing", crossing: "zebra" }, [-12, 0], [-6, 0], [6, 0], [12, 0])]);
  const through = meshOf(crossed);
  expect(paintAt(through, place(0, 0))).toBe("walk");
  expect(paintAt(through, place(0, 3))).toBe("median");
});

test("a long strip between a street's two ways is grass where its trees stand, paved at its tips", () => {
  const one = { highway: "secondary", lanes: "1", oneway: "yes", "sidewalk:right": "separate" };
  const drawn = netOf([way({ ...street, lanes: "2" }, [0, -148], [0, -130]), way(one, [0, -130], [4, -110], [4, 110], [0, 130]), way(one, [0, 130], [-4, 110], [-4, -110], [0, -130]), way({ ...street, lanes: "2" }, [0, 130], [0, 148])]);
  const mesh = meshOf(drawn, [-60, -40, -20].flatMap((north) => place(0, north)), 305);
  expect(paintAt(mesh, place(1, -30))).toBe("green");
  expect(paintAt(mesh, place(1, -50))).toBe("green");
  expect(paintAt(mesh, place(1, 20))).toBe("median");
});

test("a coloured lane of a few metres, no part of a longer one, isn't painted", () => {
  const short = netOf([way({ ...street, lanes: "2" }, [0, -100], [0, 0]), way({ ...street, lanes: "2", cycleway: "lane" }, [0, 0], [0, 6]), way({ ...street, lanes: "2" }, [0, 6], [0, 100])]);
  const [, lane] = short.lines;
  const painted = (mesh: ReturnType<typeof meshOf>, north: number) => [-4.2, -3.6, -3, 3, 3.6, 4.2].some((east) => paintAt(mesh, place(east, north)) === "cycle");
  expect(lane.lanes.some(({ kind }) => kind === "cycle")).toBe(true);
  expect(painted(meshOf(short), 3)).toBe(false);
  // As long, but where the next has it too, it's one with that.
  const long = netOf([way({ ...street, lanes: "2" }, [0, -100], [0, 0]), way({ ...street, lanes: "2", cycleway: "lane" }, [0, 0], [0, 6]), way({ ...street, lanes: "2", cycleway: "lane" }, [0, 6], [0, 100])]);
  expect(painted(meshOf(long), 40)).toBe(true);
});

test("a bridge's sidewalks stop for the street it comes down to", () => {
  const drawn = netOf([way({ highway: "residential", "sidewalk:both": "yes", bridge: "yes", layer: "1" }, [0, 0], [0, 60]), way({ ...street, lanes: "2" }, [-100, 0], [0, 0], [100, 0])]);
  const [bridge] = drawn.lines;
  const east = bridge.kerbs[1] + 1;
  const mesh = meshOf(drawn);
  expect(paintAt(mesh, place(east, 40))).toBe("walk");
  expect(paintAt(mesh, place(east, 1.5))).toBe("asphalt");
});

test("an open road mapped as under the ground lies on it, but where something goes over", () => {
  const low = { highway: "secondary", lanes: "2", layer: "-1" };
  const { lines, net } = netOf([way(low, [-100, 0], [100, 0])]);
  expect(lines[0].layer).toBe(0);
  // What goes over it is read later, from another tile.
  const [over] = linesOf([way({ highway: "residential" }, [0, -80], [0, 80])]);
  net.add(over);
  expect(lines[0].layer).toBe(-1);
  // One that meets it doesn't.
  const met = netOf([way(low, [-100, 0], [0, 0], [100, 0]), way({ highway: "residential" }, [0, -80], [0, 0], [0, 80])]);
  expect(met.lines[0].layer).toBe(0);
});

test("a tree near a kerb stands past it, one with a lane on both sides in an island", () => {
  const drawn = netOf([way({ ...street, lanes: "4" }, [0, -140], [0, 140])]);
  const at = (east: number, north: number) => worldOf(place(east, north));
  const aside = ([x]: W, east: number) => Math.abs(x - at(east, 0)[0]) / drawn.lines[0].perMetre;
  expect(aside(drawn.net.beside(at(4, 0), 0), 4)).toBeGreaterThan(2);
  expect(drawn.net.beside(at(1, 0), 0)).toEqual(at(1, 0));
  // Those in a row out in the street stand in one strip.
  const mesh = meshOf(drawn, [...place(0.8, -8), ...place(0.8, 8)]);
  expect(paintAt(mesh, place(0.8, 0))).toBe("green");
  expect(paintAt(mesh, place(3, 0))).toBe("asphalt");
  // One by itself, with nothing there for it to stand in, is by the street.
  const stands = (trees: number[]) => treesIn(meshOf(drawn, trees)).map(([x]) => (x - at(0, 0)[0]) / drawn.lines[0].perMetre);
  expect(stands([...place(0.8, -8), ...place(0.8, 8)]).every((east) => Math.abs(east - 0.8) < 0.1)).toBe(true);
  expect(stands(place(0.8, 0))).toHaveLength(1);
  expect(stands(place(0.8, 0))[0]).toBeGreaterThan(drawn.lines[0].kerbs[1]);
});

test("a place asked for twice along a line is put in once", () => {
  const run = { points: [[0, 0], [10, 0]] as W[], at: [0, 10] };
  expect(denser(run, [4, 4, 4.05, 9.95]).at).toEqual([0, 4, 10]);
});

test("a roundabout's island lies over the asphalt round it, but under a road that goes through it", () => {
  const ring = Array.from({ length: 13 }, (_, i): [number, number] => [20 * Math.cos((i * Math.PI) / 6), 20 * Math.sin((i * Math.PI) / 6)]);
  const round = way({ highway: "primary", junction: "roundabout" }, ...ring);
  const [east] = [way({ ...street, lanes: "2" }, ring[0], [120, 0])];
  expect(paintAt(meshOf(netOf([round, east])), place(0, 0))).toBe("green");
  // A motorway under it in the open, on the same layer or a lower one.
  for (const layer of ["0", "-1"]) {
    const through = netOf([round, east, way({ highway: "motorway", lanes: "2", layer }, [2, -140], [2, 140])]);
    expect(paintAt(meshOf(through), place(0.9, 0))).toBe("asphalt");
    expect(paintAt(meshOf(through), place(-10, 0))).toBe("green");
  }
});

test("a tram's rails lie on its street's asphalt, however narrow that's mapped, and in a bed of their own out of it", () => {
  const drawn = netOf([way({ ...street, lanes: "1", oneway: "yes" }, [0, -140], [0, 40]), way({ railway: "tram" }, [1.8, -140], [1.8, 40], [30, 120])]);
  const mesh = meshOf(drawn);
  // The street's kerb is 1.6 m from its middle, the outer rail 2.5.
  expect(paintAt(mesh, place(2.8, -60))).toBe("asphalt");
  expect(paintAt(mesh, place(2.52, -60))).toBe("rail");
  expect(paintAt(mesh, place(23, 100))).toBe("track");
});

test("a bridge's parapet leaves off for a street that comes in on it", () => {
  const { lines, net } = netOf([way({ ...street, lanes: "2", bridge: "yes", layer: "1" }, [0, 0], [0, 100]), way({ ...street, lanes: "2" }, [0, -100], [0, 0]), way({ highway: "residential" }, [0, 0], [80, 0])]);
  const { left, right } = net.mouths(lines[0]);
  expect(left).toEqual([]);
  expect(right[0][1]).toBeGreaterThan(5);
});
