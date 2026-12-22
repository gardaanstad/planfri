import { describe, expect, test } from "bun:test";
import { allFamilies, lineFamilies, SnapNetwork, type XY } from "../../app/lib/osm-snap";

// A small patch of world: cells of 1e-4, points joining within 1e-8.
const network = () => new SnapNetwork(1e-4, 1e-8);

const o = 0.5;

const at = (x: number, y: number): XY => [o + x * 1e-5, o + y * 1e-5];

describe("the snapping network", () => {
  test("a route follows the line it's on, keeping to lines as major", () => {
    const net = network();
    // A motorway curving north between two points; a footway cuts across.
    net.addLine([at(0, 0), at(5, -4), at(10, -5), at(15, -4), at(20, 0)], "road", 3);
    net.addLine([at(0, 0), at(20, 0)], "road", 0);
    const from = net.nearest(at(0.2, -0.1), 1e-5, { families: lineFamilies })!;
    const to = net.nearest(at(19.8, -0.1), 1e-5, { families: lineFamilies, prefer: from })!;
    expect(from.node).toBeDefined();
    // Both ends meet the footway too; preferring the motorway keeps to it.
    const path = net.route({ ...from, rank: 3 }, { ...to, rank: 3 }, 1)!;
    expect(path).toHaveLength(4);
    expect(path[1]).toEqual(at(10, -5));
    // From a footway, the footway is the way.
    expect(net.route({ ...from, rank: 0 }, { ...to, rank: 0 }, 1)).toEqual([at(20, 0)]);
    // Too long a way round is no way.
    expect(net.route({ ...from, rank: 3 }, { ...to, rank: 3 }, 21e-5)).toBeNull();
  });

  test("corners win over the line near them; points along a curve don't", () => {
    const net = network();
    net.addLine([at(0, 0), at(10, 0.2), at(20, 0)], "rail", 3);
    net.addLine([at(20, 0), at(20, 10)], "rail", 3);
    // Near a gentle bend: a spot on the line, under the pointer.
    const bend = net.nearest(at(7, 1), 2e-5, { families: lineFamilies })!;
    expect(bend.node).toBeUndefined();
    expect(bend.at[0]).toBeCloseTo(at(7, 0)[0], 6);
    // Near a turn: the corner itself.
    const corner = net.nearest(at(19.5, 0.5), 2e-5, { families: lineFamilies })!;
    expect(corner.at).toEqual(at(20, 0));
    // Outlines are for areas only.
    const outline = network();
    outline.addLine([at(0, 0), at(10, 0), at(10, 10), at(0, 0)], "area", 0);
    expect(outline.nearest(at(5, 1), 2e-5, { families: lineFamilies })).toBeNull();
    expect(outline.nearest(at(5, 1), 2e-5, { families: allFamilies })).not.toBeNull();
  });

  test("a line stopping on another joins it, and routes don't change family", () => {
    const net = network();
    net.addLine([at(0, 0), at(20, 0)], "road", 2);
    // Ends on the first line without sharing a point with it.
    const ends = net.addLine([at(10, 10), at(10, 1e-4)], "road", 2);
    net.join(ends);
    const from = net.nearest(at(0, 0), 1e-5, { families: lineFamilies })!;
    const to = net.nearest(at(10, 10), 1e-5, { families: lineFamilies })!;
    expect(net.route(from, to, 1)).toEqual([at(10, 1e-4), at(10, 10)]);
    net.addLine([at(0, 5), at(5, 5)], "rail", 3);
    const rail = net.nearest(at(5, 5), 1e-5, { families: lineFamilies })!;
    expect(net.route(from, rail, 1)).toBeNull();
  });
});
