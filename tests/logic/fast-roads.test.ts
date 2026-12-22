import { expect, test } from "bun:test";
import { fastRoad, keepsTag, osmLanes } from "../../app/lib/osm-lanes";
import { laneOffsets } from "../../app/lib/street";
import { type StreetLine, streetTileMesh } from "../../app/lib/street-geometry";
import { lengthOf, worldOf } from "../../app/lib/street-line";
import { castOrder, orderOf, phaseMinZoom, phaseOfOrder, vergeOrder } from "../../app/lib/street-look";
import { StreetNet } from "../../app/lib/street-net";
import { type Way, e99, linesOf, paintAt } from "../street-fixtures";

const { place, way } = e99;
const motorway = { highway: "motorway", oneway: "yes" };
const netOf = (ways: Way[]) => {
  const lines = linesOf(ways);
  const net = new StreetNet();
  for (const line of lines) net.add(line);
  return { lines, net };
};
/** A mesh of all that lies within some 300 m of the middle. */
const meshOf = (lines: StreetLine[], net: StreetNet) => {
  const [x, y] = worldOf(place(0, 0));
  const half = 300 * lines[0].perMetre;
  return streetTileMesh("t", [x - half, y - half, x + half, y + half], lines, net)!;
};

test("which roads are drawn as fast ones, and what's kept of their tags", () => {
  expect(fastRoad({ highway: "motorway_link" })).toBe(true);
  expect(fastRoad({ highway: "secondary", maxspeed: "80" })).toBe(true);
  expect(fastRoad({ highway: "secondary", maxspeed: "50" })).toBe(false);
  // A trunk road mapped as its two ways: not where it's a town's street, or people walk.
  expect(fastRoad({ highway: "trunk", oneway: "yes", foot: "no", name: "Drammensveien" })).toBe(true);
  expect(fastRoad({ highway: "trunk", oneway: "yes", foot: "no", name: "Dronning Eufemias gate" })).toBe(false);
  expect(fastRoad({ highway: "trunk", oneway: "yes" })).toBe(false);
  expect(["60", "50", "none"].map((speed) => keepsTag("maxspeed", speed))).toEqual([true, false, false]);
  expect(keepsTag("placement", "right_of:1")).toBe(true);
  // A road with both ways has its shoulders past a white line, out of town.
  const kinds = (tags: Record<string, string>) => osmLanes(tags)!.lanes.map(({ kind, width }) => `${kind}${width}`).join(" ");
  expect(kinds({ highway: "primary", lanes: "2", maxspeed: "80" })).toBe("shoulder1 car3.25 car3.25 shoulder1");
  expect(kinds({ highway: "primary", lanes: "2" })).toBe("car3.25 car3.25");
  // The line lies where it's told to on the lanes: down the right of the first of three.
  expect(osmLanes({ ...motorway, lanes: "3", placement: "right_of:1" })!.centre).toBe(4.25);
  expect(osmLanes({ ...motorway, lanes: "3", placement: "transition" })!.centre).toBe(6);
  // Buses let into every lane have none of their own.
  expect(kinds({ highway: "secondary", oneway: "yes", lanes: "2", "psv:lanes": "yes|yes" })).toBe("car3.25 car3.25");
  expect(kinds({ highway: "secondary", oneway: "yes", lanes: "2", "psv:lanes": "yes|designated" })).toBe("car3.25 bus3.25");
});

test("a ramp leaves from the outermost lane, the ground between painted off to a nose", () => {
  const { lines, net } = netOf([
    way({ ...motorway, lanes: "3" }, [0, -400], [0, 0]),
    way({ ...motorway, lanes: "2" }, [0, 0], [-1.75, 60], [-1.75, 400]),
    way({ highway: "motorway_link", lanes: "1" }, [0, 0], [5, 60], [14, 120], [60, 280]),
  ]);
  const [whole, on, ramp] = lines;
  // Where they part, each has the lanes of the whole that go on in it, and nothing between.
  expect(net.kerbsAt(whole, lengthOf(whole))).toEqual(whole.kerbs);
  const [left, right] = [net.kerbsAt(on, 0), net.kerbsAt(ramp, 0)];
  expect(left[0]).toBeCloseTo(whole.kerbs[0], 1);
  expect([left[1], right[0]]).toEqual([expect.closeTo(1.75, 1), expect.closeTo(1.75, 1)]);
  expect(right[1]).toBeCloseTo(whole.kerbs[1], 1);
  // Each its own width some way on.
  expect(net.kerbsAt(on, 200)).toEqual(on.kerbs);
  expect(net.kerbsAt(ramp, 200)).toEqual(ramp.kerbs);

  // The line that parts the ramp's lane is whole at last, broad and dashed before.
  const mark = net.gaps(whole).marks!.get(2)!;
  const end = lengthOf(whole);
  expect(mark.solid).toEqual([[expect.closeTo(end - 30, 1), expect.closeTo(end, 1)]]);
  expect(mark.broad).toEqual([[expect.closeTo(end - 190, 1), expect.closeTo(end - 30, 1)]]);

  const mesh = meshOf(lines, net);
  const [gore] = net.gores(lines, mesh.box);
  expect(gore.left.arm.line).toBe(on);
  expect(gore.right.arm.line).toBe(ramp);
  // From no breadth to its nose, some metres of it, broader all the way.
  const wide = gore.between.map((one) => one.wide);
  expect(wide.at(-1)!).toBeGreaterThan(3.5);
  expect(wide.every((one, i) => !i || one > wide[i - 1] - 0.05)).toBe(true);
  // Grass past the nose, and along the road.
  expect(paintAt(mesh, place(7, 110))).toBe("verge");
  expect(paintAt(mesh, place(-9, 200))).toBe("verge");
  expect(paintAt(mesh, place(-20, 200))).toBeUndefined();
});

test("a fast road's two ways have a median between them, however close they're mapped", () => {
  const { lines, net } = netOf([way({ ...motorway, lanes: "2" }, [4, -300], [4, 300]), way({ ...motorway, lanes: "2" }, [-4, 300], [-4, -300])]);
  const [north, south] = lines;
  // They'd overlap by half a metre as they lie: each is moved out as far.
  const [a, b] = [net.kerbsAt(north, 300)[0], net.kerbsAt(south, 300)[0]];
  expect(a).toBeCloseTo(b, 2);
  expect(8 + a + b).toBeCloseTo(1.2, 1);
  const { median, stretches } = net.facing(north);
  expect(median).toBe(true);
  expect(stretches).toHaveLength(1);
  const mesh = meshOf(lines, net);
  expect(paintAt(mesh, place(0, 10))).toBe("guard");
  // A street's two ways are left where they are, a double yellow line between.
  const street = netOf([way({ highway: "secondary", oneway: "yes", lanes: "2" }, [3.25, -300], [3.25, 300]), way({ highway: "secondary", oneway: "yes", lanes: "2" }, [-3.25, 300], [-3.25, -300])]);
  expect(street.net.kerbsAt(street.lines[0], 300)).toEqual(street.lines[0].kerbs);
  expect(street.net.facing(street.lines[0]).median).toBe(false);
});

test("a road with both ways keeps its middle lanes past a ramp, and gives way where one ends", () => {
  const road = { highway: "trunk", maxspeed: "80" };
  const { lines, net } = netOf([
    way({ ...road, lanes: "3", "lanes:forward": "2", "lanes:backward": "1" }, [0, -300], [0, 0]),
    way({ ...road, lanes: "2" }, [0, 0], [0, 300]),
    way({ highway: "trunk_link", oneway: "yes", lanes: "1" }, [0, 0], [6, 50], [30, 110], [90, 150]),
    way({ highway: "secondary", lanes: "2" }, [90, 60], [90, 150], [90, 260]),
  ]);
  const [whole, on, ramp, street] = lines;
  const yellow = (line: StreetLine, at: number) => {
    const middle = laneOffsets(line.lanes, line.centre).find(({ lane }) => lane.dir === "forward")!.from;
    return net.course(line).course?.shift?.(at, middle) ?? middle;
  };
  // The line between the two ways goes straight on.
  expect(yellow(on, 0)).toBeCloseTo(yellow(whole, lengthOf(whole)), 1);
  expect(net.kerbsAt(ramp, 0)[1]).toBeCloseTo(whole.kerbs[1], 1);
  expect(net.givesWay(ramp)).toEqual([{ at: lengthOf(ramp), way: 1 }]);
  expect(net.givesWay(street)).toEqual([]);
});

test("a bridge's shadow lies over all that's under it, and grass under the rest", () => {
  expect(castOrder(1)).toBeGreaterThan(orderOf(0, "leaves"));
  expect(castOrder(1)).toBeLessThan(orderOf(1, "ground"));
  expect(vergeOrder).toBeLessThan(orderOf(-2, "ground"));
  for (const order of [castOrder(1), vergeOrder]) expect(phaseMinZoom[phaseOfOrder(order)]).toBe(0);
  const { lines, net } = netOf([
    way({ ...motorway, lanes: "2" }, [0, -300], [0, 300]),
    way({ highway: "secondary", lanes: "2" }, [-200, 0], [-60, 0]),
    way({ highway: "secondary", lanes: "2", bridge: "yes", layer: "1" }, [-60, 0], [60, 0]),
    way({ highway: "secondary", lanes: "2" }, [60, 0], [200, 0]),
  ]);
  expect(net.bridgeEnds(lines[2])).toEqual({ start: true, end: true });
  const mesh = meshOf(lines, net);
  // To its south, on the road under it; none to its north.
  expect(paintAt(mesh, place(1, -4.3))).toBe("cast");
  expect(paintAt(mesh, place(1, 4.6))).toBe("asphalt");
});
