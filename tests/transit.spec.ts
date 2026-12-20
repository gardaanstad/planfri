import { expect, type Page } from "@playwright/test";
import { test } from "./support";
import { frequency } from "../app/lib/entur";
import {
  buildTransit,
  type EnturLine,
  type EnturStopPlace,
  type OsmRoute,
  type OsmTrack,
  splitNetwork,
} from "../app/lib/transit-build";
import { packFeatures, unpackFeatures } from "../app/lib/transit-pack";
import { sectionAt } from "../app/components/transit-state";
import { transitModeColors } from "../app/lib/transit";
import { countCrossings, orderStrands, type OrderChain, swapTargets } from "../app/lib/transit-order";
import { decodePolyline, parseEstimatedTimetable, placeJourney, shapeOf } from "../app/lib/transit-estimate";
import { buildSpeeds, tidyRuns, trackSpeed } from "../app/lib/transit-speeds";
import { buildConstruction, matchConstruction } from "../app/lib/transit-construction";
import { metresPerPixel, shiftAt, snapNetwork, snapVehicle, wayBetween, worldPoint } from "../app/lib/transit-snap";

type LatLon = [number, number];

/** Google's encoded polyline, as Entur writes `pointsOnLink`. */
function encode(points: LatLon[]) {
  let out = "";
  let last = [0, 0];
  const value = (n: number) => {
    let v = n < 0 ? ~(n << 1) : n << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lat, lon] of points) {
    const next = [Math.round(lat * 1e5), Math.round(lon * 1e5)];
    value(next[0] - last[0]);
    value(next[1] - last[1]);
    last = next;
  }
  return out;
}

/** Points every ~50 m from one place to the next, through each. */
function route(...corners: LatLon[]): LatLon[] {
  const points: LatLon[] = [corners[0]];
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1], corners[i]];
    const metres = Math.hypot((b[0] - a[0]) * 111_000, (b[1] - a[1]) * 55_000);
    const steps = Math.max(1, Math.round(metres / 50));
    for (let k = 1; k <= steps; k++)
      points.push([a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps]);
  }
  return points;
}

/** The route moved `metres` north: the other track. */
const shifted = (points: LatLon[], metres: number) =>
  points.map(([lat, lon]): LatLon => [lat + metres / 111_000, lon]);

const place = (id: string, name: string, [latitude, longitude]: LatLon): EnturStopPlace => ({
  id,
  name,
  latitude,
  longitude,
  parent: null,
});

/** A line running one pattern, each way, ten times a day unless `daily` says. */
function line(
  id: string,
  code: string,
  mode: string,
  colour: string | null,
  stops: EnturStopPlace[],
  path: LatLon[],
  back = path,
  daily = 10,
): EnturLine {
  const runs = Array.from({ length: daily }, (_, i) => ({ id: `${id}:${i}` }));
  const pattern = (places: EnturStopPlace[], points: LatLon[], suffix: string) => ({
    id: `${id}:${suffix}`,
    weekday: runs,
    saturday: [],
    pointsOnLink: { points: encode(points) },
    quays: places.map((stopPlace) => ({ stopPlace })),
  });
  return {
    id,
    publicCode: code,
    name: code,
    transportMode: mode,
    presentation: colour ? { colour, textColour: "FFFFFF" } : null,
    journeyPatterns: [
      pattern(stops, path, "out"),
      pattern([...stops].reverse(), [...back].reverse(), "in"),
    ],
  };
}

// A straight line east through three stations in Oslo, about 1 km apart.
const west: LatLon = [59.92, 10.7];
const middle: LatLon = [59.92, 10.718];
const east: LatLon = [59.92, 10.736];
const stations = [
  place("NSR:StopPlace:1", "Vest stasjon", west),
  place("NSR:StopPlace:2", "Midt", middle),
  place("NSR:StopPlace:3", "Øst", east),
];
const strands = (network: ReturnType<typeof buildTransit>["network"]) =>
  network.features.filter((feature) => feature.properties.k === "e");
/** A corridor piece's colours from north to south, whichever way it was drawn. */
const northToSouth = (feature: ReturnType<typeof strands>[number]) => {
  const points = feature.geometry.coordinates as [number, number][];
  const colors = Array.from({ length: Number(feature.properties.n) }, (_, i) => feature.properties[`c${i}`]);
  // Slot 0 is the left: north going east.
  return points[points.length - 1][0] > points[0][0] ? colors : colors.reverse();
};

test("the network is served packed, its marks without what the map doesn't read, and reads back the same", () => {
  const { network } = buildTransit({
    lines: [line("TST:Line:A", "A", "metro", "8DC63F", stations, route(west, middle, east))],
    routes: [],
  });
  const served = splitNetwork(network);
  // Stations and names leave their lines to the index, and a station its own stop.
  for (const mark of served.marks.features) {
    expect(mark.properties.l).toBeUndefined();
    expect(mark.properties.id).toBeUndefined();
    expect(mark.properties.p).toBeTruthy();
  }
  const marks = network.features.filter((feature) => feature.properties.k !== "e").map((feature) => feature.id);
  expect(served.index.marks).toEqual([marks[0], marks[marks.length - 1]]);
  expect(Object.keys(served.index.lines)).toEqual(["TST:Line:A"]);
  // Packed, each file reads back as the GeoJSON it was, ids and all.
  for (const collection of [served.edges, served.marks]) {
    const packed = JSON.parse(JSON.stringify(packFeatures(collection)));
    expect(unpackFeatures(packed).features).toEqual(collection.features);
    expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(collection).length);
  }
});

test("lines on a double track draw as one corridor, side by side", () => {
  const track = route(west, middle, east);
  const { network, index } = buildTransit({
    lines: [
      // Each runs out on one track and back on the other, 8 m apart.
      line("TST:Line:A", "A", "metro", "8DC63F", stations, track, shifted(track, 8)),
      line("TST:Line:B", "B", "metro", "DF2027", stations, shifted(track, 8), track),
    ],
    routes: [],
  });
  const corridors = strands(network);
  expect(corridors).toHaveLength(1);
  const [corridor] = corridors;
  expect(corridor.properties.n).toBe(2);
  expect([corridor.properties.c0, corridor.properties.c1].sort()).toEqual(["#8dc63f", "#df2027"]);
  // A badge names both.
  expect(corridor.properties.b).toBe("A~8dc63f,B~df2027");
  // Each station sits on it, a pill across both strands.
  const placed = network.features.filter((feature) => feature.properties.k === "s");
  expect(placed.map((feature) => feature.properties.name).sort()).toEqual(["Midt", "Vest", "Øst"]);
  for (const station of placed) {
    expect(station.properties.n).toBe(2);
    // Across a corridor running east–west: turned to its bearing, 90° or
    // 270°, the same for a pill.
    expect(Math.abs((Number(station.properties.a) % 180) - 90)).toBeLessThan(10);
    const [lon, lat] = station.geometry.coordinates as [number, number];
    expect(Math.abs(lat - 59.92)).toBeLessThan(0.0002);
    expect(lon).toBeGreaterThan(10.69);
  }
  expect(index.lines.map((entry) => entry.code)).toEqual(["A", "B"]);
});

test("trains and trams sharing a way draw as one line, in their mode's colour", () => {
  const track = route(west, middle, east);
  for (const [mode, color] of [
    ["rail", transitModeColors.rail],
    ["tram", transitModeColors.tram],
  ] as const) {
    const { network, index } = buildTransit({
      lines: [
        line("TST:Line:A", "A", mode, "8DC63F", stations, track, shifted(track, 8)),
        line("TST:Line:B", "B", mode, "DF2027", stations, shifted(track, 8), track),
      ],
      routes: [],
    });
    const [corridor, ...more] = strands(network);
    expect(more).toHaveLength(0);
    expect(corridor.properties.n).toBe(1);
    expect(corridor.properties.c0).toBe(color);
    expect(corridor.properties.l0).toBe("|TST:Line:A|TST:Line:B|");
    for (const station of network.features.filter((feature) => feature.properties.k === "s"))
      expect(station.properties.n).toBe(1);
    expect(index.lines.map((entry) => entry.color)).toEqual([color, color]);
  }
});

test("a line takes its colour from OpenStreetMap, nearby and of its mode", () => {
  const track = route(west, middle, east);
  const routes: OsmRoute[] = [
    {
      id: 1,
      tags: { type: "route", route: "subway", ref: "1", colour: "#0073db" },
      bounds: { minlat: 59.9, minlon: 10.6, maxlat: 59.95, maxlon: 10.8 },
    },
    // Another network's line 1, far away.
    {
      id: 2,
      tags: { type: "route", route: "subway", ref: "1", colour: "#ff00ff" },
      bounds: { minlat: 63.4, minlon: 10.3, maxlat: 63.5, maxlon: 10.5 },
    },
    // A tram 2 here, not a metro.
    {
      id: 3,
      tags: { type: "route", route: "tram", ref: "2", colour: "#00ff00" },
      bounds: { minlat: 59.9, minlon: 10.6, maxlat: 59.95, maxlon: 10.8 },
    },
  ];
  const { index } = buildTransit({
    lines: [
      line("TST:Line:1", "1", "metro", "EC700C", stations, track),
      line("TST:Line:2", "2", "metro", "EC700C", stations, shifted(track, 30)),
    ],
    routes,
  });
  const colors = Object.fromEntries(index.lines.map((entry) => [entry.code, entry.color]));
  expect(colors).toEqual({ "1": "#0073db", "2": "#ec700c" });
});

test("at a fork, each line keeps to the side it leaves by", () => {
  const north: LatLon = [59.928, 10.75];
  const south: LatLon = [59.912, 10.75];
  const fork = route(west, middle);
  const { network } = buildTransit({
    lines: [
      line(
        "TST:Line:N",
        "N",
        "metro",
        "0054A6",
        [stations[0], stations[1], place("NSR:StopPlace:4", "Nord", north)],
        [...fork, ...route(middle, north).slice(1)],
      ),
      line(
        "TST:Line:S",
        "S",
        "metro",
        "DF2027",
        [stations[0], stations[1], place("NSR:StopPlace:5", "Sør", south)],
        [...fork, ...route(middle, south).slice(1)],
      ),
    ],
    routes: [],
  });
  const shared = strands(network).find((feature) => feature.properties.n === 2)!;
  expect(shared).toBeTruthy();
  const points = shared.geometry.coordinates as [number, number][];
  const eastward = points[points.length - 1][0] > points[0][0];
  // Slot 0 is the left, along the line's direction: north going east.
  expect(shared.properties.c0).toBe(eastward ? "#0054a6" : "#df2027");
});

test("a branch leaves its bundle from its strand's place, then eases to the middle", () => {
  const north: LatLon = [59.928, 10.75];
  const south: LatLon = [59.912, 10.75];
  const fork = route(west, middle);
  const { network } = buildTransit({
    lines: [
      line("TST:Line:N", "N", "metro", "0054A6", [stations[0], stations[1], place("NSR:StopPlace:4", "Nord", north)], [...fork, ...route(middle, north).slice(1)]),
      line("TST:Line:S", "S", "metro", "DF2027", [stations[0], stations[1], place("NSR:StopPlace:5", "Sør", south)], [...fork, ...route(middle, south).slice(1)]),
    ],
    routes: [],
  });
  const near = ([lon, lat]: [number, number]) =>
    Math.abs(lat - middle[0]) < 0.0003 && Math.abs(lon - middle[1]) < 0.0006;
  const shiftAtFork = (color: string) => {
    const pieces = strands(network).filter((feature) => feature.properties.c0 === color && feature.properties.n === 1);
    const at = pieces.find((piece) => {
      const points = piece.geometry.coordinates as [number, number][];
      return near(points[0]) || near(points[points.length - 1]);
    })!;
    const points = at.geometry.coordinates as [number, number][];
    // Along the branch, away from the fork, its left is the low side.
    const leaving = near(points[0]) ? 1 : -1;
    // The piece reaching furthest from the fork: the bundle's middle again.
    const reach = (piece: (typeof pieces)[number]) =>
      Math.max(
        ...(piece.geometry.coordinates as [number, number][]).map(([lon, lat]) =>
          Math.hypot(lat - middle[0], (lon - middle[1]) / 2),
        ),
      );
    const far = pieces.reduce((best, piece) => (reach(piece) > reach(best) ? piece : best));
    return { across: leaving * Number(at.properties.o ?? 0), far: Number(far?.properties.o ?? 0) };
  };
  // The northern line ran on the bundle's left going east, and leaves to
  // the left; the southern on the right. Each starts half a strand out.
  expect(shiftAtFork("#0054a6")).toEqual({ across: -0.5, far: 0 });
  expect(shiftAtFork("#df2027")).toEqual({ across: 0.5, far: 0 });
});

test("a branch leaves a junction along the trunk, as track leaves a switch, then curves away", () => {
  const north: LatLon = [59.928, 10.75];
  const { network } = buildTransit({
    lines: [
      line("TST:Line:T", "T", "rail", "8DC63F", stations, route(west, middle, east)),
      line("TST:Line:N", "N", "rail", "0054A6", [stations[0], stations[1], place("NSR:StopPlace:4", "Nord", north)], [...route(west, middle), ...route(middle, north).slice(1)]),
    ],
    routes: [],
  });
  // The junction: where the shared corridor ends, east of the west station.
  const shared = strands(network).find((feature) => String(feature.properties.l0).split("|").length === 4)!;
  const ends = shared.geometry.coordinates as [number, number][];
  const junction = ends[0][0] > ends[ends.length - 1][0] ? ends[0] : ends[ends.length - 1];
  // The branch's points, from the junction out.
  const pieces = strands(network).filter((feature) => feature.properties.l0 === "|TST:Line:N|");
  const points = pieces.flatMap((piece) => piece.geometry.coordinates as [number, number][]);
  const from = (p: [number, number]) => Math.hypot(p[1] - junction[1], (p[0] - junction[0]) / 2);
  points.sort((a, b) => from(a) - from(b));
  expect(from(points[0])).toBeLessThan(0.00001);
  // Degrees north of east, east–west distances shrunk to true metres.
  const bearing = (from: [number, number], to: [number, number]) =>
    (Math.atan2(to[1] - from[1], (to[0] - from[0]) * 0.5) * 180) / Math.PI;
  // The trunk's own heading as it reaches the junction.
  const before = ends[0] === junction ? ends[1] : ends[ends.length - 2];
  const trunk = bearing(before, junction);
  // The branch's first few dozen metres carry on along it; then it turns
  // north-east, to its own course.
  const start = points.find((p) => from(p) > 0.0004)!;
  expect(Math.abs(bearing(points[0], start) - trunk)).toBeLessThan(6);
  expect(bearing(points[0], points[points.length - 1])).toBeGreaterThan(trunk + 10);
});

test("a rare line is left out where a busier one runs, and drawn where it runs alone", () => {
  const track = route(west, middle, east);
  const away: LatLon = [59.935, 10.736];
  const { network, report } = buildTransit({
    lines: [
      line("TST:Line:B", "B", "metro", "8DC63F", stations, track),
      // A train a day each way, on the same track.
      line("TST:Line:R", "R", "metro", "44C8F5", stations, shifted(track, 5), shifted(track, 5), 1),
      // Another, on a branch of its own.
      line("TST:Line:Q", "Q", "metro", "F58220", [stations[2], place("NSR:StopPlace:6", "Borte", away)], route(east, away), route(east, away), 1),
    ],
    routes: [],
  });
  const colors = strands(network).flatMap((feature) =>
    Array.from({ length: Number(feature.properties.n) }, (_, i) => feature.properties[`c${i}`]),
  );
  expect(colors).toContain("#8dc63f");
  expect(colors).not.toContain("#44c8f5");
  expect(colors).toContain("#f58220");
  expect(report).toContain("1 rare lines left out where busier ones run");
});

test("frequencies read as a timetable would put them", () => {
  const day = 12 * 60;
  // Every 15 minutes from 7 to 19.
  expect(frequency({ count: 48, span: 705 }, day)).toBe("hvert 15. min");
  // Every 7½ minutes rounds to the nearest a timetable keeps.
  expect(frequency({ count: 96, span: 712 }, day)).toBe("hvert 8. min");
  expect(frequency({ count: 12, span: 660 }, day)).toBe("hver time");
  expect(frequency({ count: 6, span: 600 }, day)).toBe("annenhver time");
  // Only now and then, or only in the rush hours: counted.
  expect(frequency({ count: 2, span: 400 }, day)).toBe("2 avganger");
  expect(frequency({ count: 8, span: 180 }, day)).toBe("8 avganger");
});

test("a line passing a station without stopping still runs through it", () => {
  const track = route(west, middle, east);
  const { network } = buildTransit({
    lines: [
      line("TST:Line:L", "L", "metro", "8DC63F", stations, track),
      // The express stops only at the ends, on a track 40 m off.
      line("TST:Line:X", "X", "metro", "44C8F5", [stations[0], stations[2]], shifted(track, 40)),
    ],
    routes: [],
  });
  const corridors = strands(network);
  expect(corridors).toHaveLength(1);
  expect(corridors[0].properties.n).toBe(2);
  const middleStation = network.features.find(
    (feature) => feature.properties.k === "s" && feature.properties.name === "Midt",
  )!;
  expect(middleStation.properties.n).toBe(2);
});

test("a station's name comes with it out in the country, and a zoom later among others", () => {
  // Three stations 1 km apart, then one 10 km on.
  const far: LatLon = [59.92, 10.916];
  const { network } = buildTransit({
    lines: [
      line(
        "TST:Line:L",
        "L",
        "metro",
        "8DC63F",
        [...stations, place("NSR:StopPlace:4", "Langt ute", far)],
        route(west, middle, east, far),
      ),
    ],
    routes: [],
  });
  const zoom = (kind: string, name: string) =>
    network.features.find((feature) => feature.properties.k === kind && feature.properties.name === name)!
      .properties.z;
  expect(zoom("t", "Midt")).toBe(Number(zoom("s", "Midt")) + 1);
  expect(zoom("t", "Langt ute")).toBe(zoom("s", "Langt ute"));
});

test("a corridor names the stations each line runs it between, and the stops it runs from and to", () => {
  const track = route(west, middle, east);
  const { network, sections } = buildTransit({
    lines: [
      line("TST:Line:L", "L", "metro", "8DC63F", stations, track),
      line("TST:Line:X", "X", "metro", "44C8F5", [stations[0], stations[2]], shifted(track, 40)),
    ],
    routes: [],
  });
  const [corridor] = strands(network);
  const h = corridor.properties.h as number;
  const named = sections.corridors[h].map(([line, x, y, ...hops]) => [
    sections.lines[line],
    sections.stations[x][1],
    sections.stations[y][1],
    hops.map((stop) => sections.stops[stop]),
  ]);
  // The local train stops at Midt; the express passes it by, on its hop
  // from end to end. Each hop runs from the first station's side.
  expect(named.sort()).toEqual([
    ["TST:Line:L", "Midt", "Øst", ["NSR:StopPlace:2", "NSR:StopPlace:3"]],
    ["TST:Line:L", "Vest", "Midt", ["NSR:StopPlace:1", "NSR:StopPlace:2"]],
    ["TST:Line:X", "Midt", "Øst", ["NSR:StopPlace:1", "NSR:StopPlace:3"]],
    ["TST:Line:X", "Vest", "Midt", ["NSR:StopPlace:1", "NSR:StopPlace:3"]],
  ]);

  // Pressed between Vest and Midt: each line's own hop there, turned to
  // run from Vest's side.
  const section = sectionAt(sections, h, "metro", [west[0] + 0.0002, (west[1] + middle[1]) / 2])!;
  expect(section.ends.map((end) => end.name).sort()).toEqual(["Midt", "Vest"]);
  const fromWest = section.ends[0].name === "Vest";
  const hops = Object.fromEntries(section.lines.map((l) => [l.id, l.hops]));
  const way = (a: string, b: string) => (fromWest ? [a, b] : [b, a]);
  expect(hops["TST:Line:L"]).toEqual([way("NSR:StopPlace:1", "NSR:StopPlace:2")]);
  expect(hops["TST:Line:X"]).toEqual([way("NSR:StopPlace:1", "NSR:StopPlace:3")]);
});

test("a boat drawn straight across land follows OpenStreetMap's ferry route around it", () => {
  const quay: LatLon = [60, 5];
  const across: LatLon = [60, 5.1];
  // The ferry runs north round a headland, mapped as two ways whose ends
  // nearly meet.
  let node = 0;
  const way = (id: number, points: LatLon[]): OsmTrack => ({
    id,
    nodes: points.map(() => ++node),
    geometry: points.map(([lat, lon]) => ({ lat, lon })),
    tags: { route: "ferry" },
  });
  const ferries = [
    way(1, route(quay, [60.03, 5.02], [60.03, 5.05])),
    way(2, route([60.0305, 5.05], [60.03, 5.08], across)),
  ];
  const boat = line(
    "TST:Line:F",
    "F",
    "water",
    null,
    [place("NSR:StopPlace:10", "Kaia", quay), place("NSR:StopPlace:11", "Over", across)],
    [quay, across],
  );
  const furthest = (network: ReturnType<typeof buildTransit>["network"]) =>
    Math.max(
      ...strands(network).flatMap((feature) =>
        feature.geometry.type === "LineString" ? feature.geometry.coordinates.map(([, lat]) => lat) : [],
      ),
    );
  expect(furthest(buildTransit({ lines: [boat], routes: [] }).network)).toBeLessThan(60.001);
  expect(furthest(buildTransit({ lines: [boat], routes: [], ferries }).network)).toBeGreaterThan(60.025);
});

test("the speed view reads each corridor as one line, at the faster track beside it, a gap taking its neighbours' limit", () => {
  // Two lines on a double track, both ways a few metres either side.
  const path = route(west, east);
  const lines = [
    line("TST:Line:R1", "R1", "rail", null, stations, path),
    line("TST:Line:R2", "R2", "rail", null, [stations[0], stations[2]], path),
  ];
  const { network } = buildTransit({ lines, routes: [] });
  let node = 0;
  const track = (id: number, from: number, to: number, north: number, maxspeed?: string): OsmTrack => {
    const points = shifted(route([59.92, from], [59.92, to]), north);
    return {
      id,
      nodes: points.map(() => ++node),
      geometry: points.map(([lat, lon]) => ({ lat, lon })),
      tags: { railway: "rail", ...(maxspeed ? { maxspeed } : {}) },
    };
  };
  const tracks = [
    // West: 130 one way, 120 the other; then a bridge with nothing tagged.
    track(1, 10.7, 10.709, 3, "130"),
    track(2, 10.7, 10.709, -3, "120"),
    track(3, 10.709, 10.711, 3),
    track(4, 10.709, 10.711, -3),
    track(5, 10.711, 10.727, 3, "130"),
    track(6, 10.711, 10.727, -3, "120"),
    // East: 60 both ways, one with its unit spelled out.
    track(7, 10.727, 10.736, 3, "60"),
    track(8, 10.727, 10.736, -3, "60 km/h"),
    // A track crossing the corridor counts for nothing.
    { id: 9, nodes: [++node, ++node], geometry: [{ lat: 59.915, lon: 10.72 }, { lat: 59.925, lon: 10.72 }], tags: { railway: "rail", maxspeed: "20" } },
  ];
  const { speeds } = buildSpeeds(network.features, tracks);
  expect(speeds.features.map((feature) => feature.properties.v)).toEqual([130, 60]);
  expect(new Set(speeds.features.map((feature) => feature.properties.m))).toEqual(new Set(["rail"]));
  // Where the limit changes, near where the tracks change.
  const [fast] = speeds.features;
  const change = fast.geometry.coordinates[fast.geometry.coordinates.length - 1][0];
  expect(Math.abs(change - 10.727)).toBeLessThan(0.0006);
  // Without tracks nearby, no limit is known.
  expect(buildSpeeds(network.features, []).speeds.features.map((feature) => feature.properties.v)).toEqual([0]);
});

test("a track's speed limit reads its tags, and a stretch too short to see gives way to its neighbours", () => {
  expect(trackSpeed({ maxspeed: "80" })).toBe(80);
  expect(trackSpeed({ maxspeed: "50 mph" })).toBe(80);
  expect(trackSpeed({ "maxspeed:forward": "100", "maxspeed:backward": "110" })).toBe(110);
  expect(trackSpeed({ maxspeed: "60;80" })).toBe(80);
  expect(trackSpeed({ maxspeed: "signals" })).toBe(0);
  expect(trackSpeed(undefined)).toBe(0);
  // Every 20 m: 1 km at 100, a crossover's 100 m at 40, 1 km at 100, then 400 m at 40.
  const samples = [
    ...Array.from({ length: 50 }, () => 100),
    ...Array.from({ length: 5 }, () => 40),
    ...Array.from({ length: 50 }, () => 100),
    ...Array.from({ length: 20 }, () => 40),
  ].map((speed, k) => ({ d: k * 20, speed }));
  expect(tidyRuns(samples, "rail").map((run) => run.speed)).toEqual([100, 40]);
});

test("a railway being built is one line for its tracks, at the limit it's built for, and named by the project drawn along it", () => {
  let node = 0;
  const way = (points: LatLon[], tags: Record<string, string>, nodes = points.map(() => ++node)): OsmTrack => ({
    id: node,
    nodes,
    geometry: points.map(([lat, lon]) => ({ lat, lon })),
    tags: { railway: "construction", ...tags },
  });
  const path = route(west, east);
  const half = path.length >> 1;
  // One track mapped as two ways meeting at a node, the other beside it.
  const first = way(path.slice(0, half + 1), { construction: "rail", maxspeed: "250", name: "Nybanen" });
  const second = way(path.slice(half), { construction: "rail", maxspeed: "250" }, [
    first.nodes[first.nodes.length - 1],
    ...path.slice(half + 1).map(() => ++node),
  ]);
  const beside = way(shifted(path, 5), { construction: "rail", maxspeed: "250" });
  // A platform being built is no track; one abroad is left out.
  const platform = way(shifted(path, 20), { construction: "platform" });
  const abroad = way(route([59.3, 12.6], [59.3, 12.7]), { construction: "rail", maxspeed: "200" });
  const { construction } = buildConstruction([first, second, beside, platform, abroad]);
  expect(new Set(construction.features.map((feature) => feature.properties.c))).toEqual(new Set([0]));
  expect(construction.features.map((feature) => feature.properties.v)).toEqual([250]);
  expect(construction.features[0].properties).toMatchObject({ m: "rail", n: "Nybanen", t: 1 });

  const project = (id: string, points: LatLon[], categories: string[], status = "construction") => ({
    id,
    geometry: points,
    geometryType: "line" as const,
    categories,
    status,
  });
  // Drawn by hand a little off the track, along it.
  const drawn = shifted([west, middle, east], 60);
  const matched = matchConstruction(construction.features, [
    project("road", drawn, ["Samferdsel", "Vei"]),
    project("elsewhere", route([60.5, 11], [60.5, 11.1]), ["Samferdsel", "Jernbane"]),
    project("proposed", drawn, ["Samferdsel", "Jernbane"], "proposed"),
    project("being-built", drawn, ["Samferdsel", "Jernbane"]),
  ]);
  expect(matched.get(0)).toBe("being-built");
  expect(matchConstruction(construction.features, [project("road", drawn, ["Vei"])]).size).toBe(0);
});

test("lines crossing at a slant keep to their own ways, and pass each other's stations by", () => {
  // As at Bryn: the express's tunnel crosses the local line at its middle
  // station at a slant, within a corridor's reach of it for a few hundred
  // metres and far from it either side.
  const southWest: LatLon = [59.916, 10.7];
  const northEast: LatLon = [59.924, 10.736];
  const { network } = buildTransit({
    lines: [
      line("TST:Line:L", "L", "metro", "8DC63F", stations, route(west, middle, east)),
      line(
        "TST:Line:X",
        "X",
        "metro",
        "44C8F5",
        [place("NSR:StopPlace:7", "Sørvest", southWest), place("NSR:StopPlace:8", "Nordøst", northEast)],
        route(southWest, northEast),
      ),
    ],
    routes: [],
  });
  // No stretch draws both.
  for (const corridor of strands(network)) expect(corridor.properties.n).toBe(1);
  const middleStation = network.features.find(
    (feature) => feature.properties.k === "s" && feature.properties.name === "Midt",
  )!;
  expect(middleStation.properties.n).toBe(1);
  expect(middleStation.properties.l).toBe("|TST:Line:L|");
});

test("lines keep their places through junctions, each branching off on its own side", () => {
  const north: LatLon = [59.928, 10.73];
  const southEast: LatLon = [59.912, 10.75];
  const far: LatLon = [59.92, 10.76];
  const { network, report } = buildTransit({
    lines: [
      // Turns north at Midt.
      line("TST:Line:A", "A", "metro", "0054A6", [...stations.slice(0, 2), place("NSR:StopPlace:4", "Nord", north)], route(west, middle, north)),
      // Turns south at Øst.
      line("TST:Line:B", "B", "metro", "DF2027", [...stations, place("NSR:StopPlace:5", "Sørøst", southEast)], route(west, middle, east, southEast)),
      // Runs on east.
      line("TST:Line:C", "C", "metro", "8DC63F", [...stations, place("NSR:StopPlace:6", "Fjern", far)], route(west, middle, east, far)),
    ],
    routes: [],
  });
  expect(report).toContain("crossings: ferry 0, rail 0, metro 0, tram 0, cable 0");
  // West of Midt, the line turning north runs north, the one turning south
  // south; east of it, the same two keep their sides.
  const orders = new Set(
    strands(network)
      .filter((feature) => Number(feature.properties.n) > 1)
      .map((feature) => northToSouth(feature).join(" ")),
  );
  expect(orders).toEqual(new Set(["#0054a6 #8dc63f #df2027", "#8dc63f #df2027"]));
});

test("two lines that must cross cross once, where one branches off, not on the way", () => {
  // A comes in from the north-west and leaves to the south-east, B the
  // other way round: they cross once. C ends at Midt, so the corridor is
  // cut there, but no line branches off: neither crosses there.
  const northWest: LatLon = [59.928, 10.685];
  const southWest: LatLon = [59.912, 10.685];
  const northEast: LatLon = [59.928, 10.75];
  const southEast: LatLon = [59.912, 10.75];
  const { network, report } = buildTransit({
    lines: [
      line("TST:Line:A", "A", "metro", "0054A6", [place("NSR:StopPlace:7", "Nordvest", northWest), ...stations, place("NSR:StopPlace:5", "Sørøst", southEast)], route(northWest, west, middle, east, southEast)),
      line("TST:Line:B", "B", "metro", "DF2027", [place("NSR:StopPlace:8", "Sørvest", southWest), ...stations, place("NSR:StopPlace:9", "Nordøst", northEast)], route(southWest, west, middle, east, northEast)),
      line("TST:Line:C", "C", "metro", "8DC63F", stations.slice(0, 2), route(west, middle)),
    ],
    routes: [],
  });
  expect(report).toContain("crossings: ferry 0, rail 0, metro 1, tram 0, cable 0");
  // A and B lie the same way round on both sides of Midt.
  const sides = strands(network)
    .filter((feature) => Number(feature.properties.n) > 1)
    .map((feature) => northToSouth(feature).filter((color) => color !== "#8dc63f"));
  expect(sides.length).toBeGreaterThan(1);
  expect(new Set(sides.map((side) => side.join()))).toEqual(new Set([sides[0].join()]));
});

test("strands crossing on through a node are ordered apart, or else swap over as they come in", () => {
  const strand = (color: string, line: number) => ({ color, lines: [line] });
  // Two corridors running on east through n, the second with the strands
  // the other way round.
  const chains: OrderChain[] = [
    { ends: ["p", "n"], angles: [0, Math.PI], bearing: 0, length: 1000, strands: [strand("#a", 0), strand("#b", 1)] },
    { ends: ["n", "q"], angles: [0, Math.PI], bearing: 0, length: 500, strands: [strand("#b", 1), strand("#a", 0)] },
  ];
  expect(countCrossings(chains)).toBe(1);
  // As they are, the longer of the two swaps its strands as it reaches n.
  expect(swapTargets(chains)).toEqual([[null, [1, 0]], [null, null]]);
  orderStrands(chains, () => 0);
  expect(countCrossings(chains)).toBe(0);
  expect(chains.map((chain) => chain.strands.map((s) => s.color))).toEqual([
    ["#a", "#b"],
    ["#a", "#b"],
  ]);
  expect(swapTargets(chains)).toEqual([[null, null], [null, null]]);
});

// The live layer, with Entur answered from fixtures.
const now = Date.now();
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const departures = {
  data: {
    stopPlace: {
      id: "NSR:StopPlace:6488",
      name: "Grønland",
      estimatedCalls: [
        {
          realtime: true,
          cancellation: false,
          date: "2026-01-05",
          stopPositionInPattern: 1,
          aimedDepartureTime: at(2),
          expectedDepartureTime: at(4),
          destinationDisplay: { frontText: "Vestli" },
          quay: { publicCode: "1" },
          serviceJourney: {
            id: "RUT:ServiceJourney:1",
            line: { id: "RUT:Line:5", publicCode: "5", transportMode: "metro", presentation: { colour: "EC700C" } },
          },
        },
        {
          realtime: false,
          cancellation: true,
          date: "2026-01-05",
          stopPositionInPattern: 3,
          aimedDepartureTime: at(6),
          expectedDepartureTime: at(6),
          destinationDisplay: { frontText: "Kolsås" },
          quay: { publicCode: "2" },
          serviceJourney: {
            id: "RUT:ServiceJourney:2",
            line: { id: "RUT:Line:3", publicCode: "3", transportMode: "metro", presentation: { colour: "EC700C" } },
          },
        },
        {
          realtime: true,
          cancellation: false,
          date: "2026-01-05",
          stopPositionInPattern: 5,
          aimedDepartureTime: at(40),
          expectedDepartureTime: at(40),
          destinationDisplay: { frontText: "Bergkrystallen" },
          quay: { publicCode: "1" },
          serviceJourney: {
            id: "RUT:ServiceJourney:3",
            line: { id: "RUT:Line:4", publicCode: "4", transportMode: "metro", presentation: { colour: "EC700C" } },
          },
        },
      ],
    },
  },
};
// A weekday's departures from Grønland, 7 to 19: line 5 every 15 minutes
// each way, line 3 every 7½ east (most to Mortensrud, some turning at
// Helsfyr), and line 4 twice.
const grønland = "NSR:StopPlace:6488";
const tøyen = "NSR:StopPlace:6473";
const jernbanetorget = "NSR:StopPlace:3990";
const patterns: Record<string, string[]> = {
  "5E": [jernbanetorget, grønland, tøyen],
  "5W": [tøyen, grønland, jernbanetorget],
  "3M": [jernbanetorget, grønland, tøyen],
  "3H": [jernbanetorget, grønland, tøyen],
  "4E": [grønland, tøyen],
  // From Tøyen, west through Grønland.
  "5T": [tøyen, grønland, jernbanetorget],
};
function calls(
  pattern: string,
  line: string,
  destination: string,
  count: number,
  every: number,
  from = 0,
  stop = grønland,
) {
  return Array.from({ length: count }, (_, i) => ({
    aimedDepartureTime: new Date(Date.UTC(2026, 11, 2, 6, from + i * every)).toISOString(),
    destinationDisplay: { frontText: destination },
    quay: { stopPlace: { id: stop } },
    serviceJourney: {
      id: `RUT:ServiceJourney:${pattern}-${i}`,
      journeyPattern: { id: `RUT:JourneyPattern:${pattern}` },
      line: { id: `RUT:Line:${line}`, publicCode: line, transportMode: "metro", presentation: { colour: "EC700C" } },
    },
  }));
}
const day = {
  data: {
    stopPlace: {
      estimatedCalls: [
        ...calls("5E", "5", "Vestli", 48, 15),
        ...calls("5W", "5", "Sognsvann", 48, 15),
        ...calls("3M", "3", "Mortensrud", 49, 15),
        ...calls("3H", "3", "Helsfyr", 47, 15, 7),
        ...calls("4E", "4", "Bergkrystallen", 2, 300),
      ],
    },
  },
};
// Tøyen's, west: line 5 every 15 minutes.
const tøyenDay = {
  data: { stopPlace: { estimatedCalls: calls("5T", "5", "Sognsvann", 48, 15, 2, tøyen) } },
};
// Line 5's trip from Grønland: left Tøyen, two minutes late on to Vestli.
const tripCall = (id: string, name: string, minutes: number, late = 2, left = false) => ({
  realtime: true,
  cancellation: false,
  forBoarding: true,
  forAlighting: true,
  requestStop: false,
  aimedArrivalTime: at(minutes - late),
  expectedArrivalTime: at(minutes),
  actualArrivalTime: left ? at(minutes) : null,
  aimedDepartureTime: at(minutes - late),
  expectedDepartureTime: at(minutes),
  actualDepartureTime: left ? at(minutes) : null,
  destinationDisplay: { frontText: "Vestli" },
  quay: { publicCode: "1", stopPlace: { id, name } },
  situations: [],
});
const trip = {
  data: {
    serviceJourney: {
      id: "RUT:ServiceJourney:1",
      line: {
        id: "RUT:Line:5",
        name: "Sognsvann - Vestli",
        publicCode: "5",
        transportMode: "metro",
        presentation: { colour: "EC700C" },
        operator: { name: "Sporveien" },
      },
      operator: { name: "Sporveien" },
      estimatedCalls: [
        tripCall("NSR:StopPlace:58404", "Tøyen", 1, 2, true),
        tripCall("NSR:StopPlace:6488", "Grønland", 4),
        tripCall("NSR:StopPlace:3", "Hasle", 9),
        tripCall("NSR:StopPlace:4", "Vestli", 30),
      ],
    },
  },
};
/**
 * The base map, blank: the transit layer is drawn by it, but its streets,
 * fetched from OpenFreeMap and drawn by software WebGL, only slow the specs.
 * Station names go without their glyphs.
 */
async function blankBasemap(page: Page) {
  await page.route("https://tiles.openfreemap.org/**", (route) =>
    new URL(route.request().url()).pathname.startsWith("/styles/")
      ? route.fulfill({
          json: {
            version: 8,
            sources: {},
            layers: [{ id: "background", type: "background" }],
            glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
          },
        })
      : route.fulfill({ status: 404 }),
  );
}
async function entur(page: Page) {
  await blankBasemap(page);
  await page.route("https://api.entur.io/journey-planner/v3/graphql", (route) => {
    const query = String(route.request().postDataJSON()?.query ?? "");
    if (query.includes("estimatedCalls(date")) return route.fulfill({ json: trip });
    // The line's next departures, each with its pattern's stops.
    if (query.includes("journeyPattern { quays"))
      return route.fulfill({
        json: {
          data: {
            stopPlace: {
              estimatedCalls: departures.data.stopPlace.estimatedCalls.slice(0, 1).flatMap((call) =>
                [0, 10, 20].map((minutes) => ({
                  ...call,
                  aimedDepartureTime: at(2 + minutes),
                  expectedDepartureTime: at(4 + minutes),
                  serviceJourney: {
                    ...call.serviceJourney,
                    id: minutes ? `RUT:ServiceJourney:1-${minutes}` : call.serviceJourney.id,
                    journeyPattern: {
                      quays: ["NSR:StopPlace:58404", "NSR:StopPlace:6488", "NSR:StopPlace:3"].map((id) => ({
                        stopPlace: { id },
                      })),
                    },
                  },
                })),
              ),
            },
          },
        },
      });
    // The stops of one trip of each pattern, asked for by alias.
    if (query.includes("serviceJourney(id")) {
      const data: Record<string, unknown> = {};
      for (const [, alias, trip] of query.matchAll(/(t\d+): serviceJourney\(id: "([^"]+)"\)/g)) {
        const pattern = trip.replace("RUT:ServiceJourney:", "").replace(/-\d+$/, "");
        data[alias] = { quays: patterns[pattern].map((id) => ({ stopPlace: { id } })) };
      }
      return route.fulfill({ json: { data } });
    }
    const { id } = route.request().postDataJSON()?.variables ?? {};
    if (query.includes("startTime")) return route.fulfill({ json: id === tøyen ? tøyenDay : day });
    return route.fulfill({ json: departures });
  });
  // A train of line 5 east of Grønland, a little late, and a bus north of
  // it, followed over Entur's socket: everything at once, then nothing new.
  const now = Date.now() / 1000;
  const vehicles = [
    {
      vehicleId: "1",
      mode: "METRO",
      line: { lineRef: "RUT:Line:5", publicCode: "5", presentation: null },
      location: { latitude: 59.9128, longitude: 10.7672 },
      bearing: 90,
      lastUpdatedEpochSecond: now,
      delay: 120,
      destinationName: "Vestli",
      originName: "Sognsvann",
      occupancyStatus: "MANY_SEATS_AVAILABLE",
    },
    {
      vehicleId: "2",
      mode: "BUS",
      line: { lineRef: "RUT:Line:31", publicCode: "31", presentation: { colour: "E60000" } },
      location: { latitude: 59.914, longitude: 10.76 },
      bearing: 0,
      lastUpdatedEpochSecond: now,
      delay: 0,
      destinationName: "Tonsenhagen",
      originName: "Fornebu",
      occupancyStatus: null,
    },
  ];
  // A tram reporting no position of its own, placed by its timetable.
  await page.route("**/api/transit/estimated", (route) =>
    route.fulfill({
      json: {
        vehicles: [
          {
            id: "RUT:~tram-1",
            line: "RUT:Line:17",
            code: "17",
            mode: "tram",
            color: "#0b91ef",
            lat: 59.9115,
            lon: 10.7565,
            bearing: 90,
            updated: now * 1000,
            delay: 0,
            destination: "Rikshospitalet",
            origin: "Grefsen stasjon",
            occupancy: null,
            estimated: { lat: 59.9115, lon: 10.7565, in: 0 },
          },
        ],
      },
    }),
  );
  await page.routeWebSocket("wss://api.entur.io/realtime/v2/vehicles/subscriptions", (socket) =>
    socket.onMessage((message) => {
      const { id, type } = JSON.parse(String(message));
      if (type === "connection_init") socket.send(JSON.stringify({ type: "connection_ack" }));
      if (type === "subscribe")
        socket.send(JSON.stringify({ id, type: "next", payload: { data: { vehicles } } }));
    }),
  );
}

/** Where a place is on the map, from the view's centre and zoom in the address. */
/** Turns the transit layer on from Visninger, as it's on for a visit only. */
async function transitOn(page: Page) {
  await page.getByRole("button", { name: "Visninger", exact: true }).click();
  await page.getByRole("switch", { name: "Kollektivtransport" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-project-map]")).toHaveAttribute("data-transit", "");
}

async function onMap(page: Page, latitude: number, longitude: number) {
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  const [lat, lng, zoom] = new URL(page.url()).searchParams.get("kart")!.split(",").map(Number);
  const world = 256 * 2 ** zoom;
  const y = (at: number) => Math.log(Math.tan(Math.PI / 4 + (at * Math.PI) / 360)) / (2 * Math.PI);
  return {
    x: view.x + view.width / 2 + ((longitude - lng) / 360) * world,
    y: view.y + view.height / 2 - (y(latitude) - y(lat)) * world,
  };
}

test("a trip that reports no position is placed along its path by its live times", () => {
  // Three stops on an L: east 1 km, then north 1 km. It left the first at
  // 12:00:30 (half a minute late), is due at the second at 12:02 and the
  // third at 12:04.
  const [a, b, c]: LatLon[] = [
    [60, 10],
    [60, 10.018],
    [60.009, 10.018],
  ];
  const path = route(a, b, c);
  expect(decodePolyline(encode(path))).toHaveLength(path.length);
  const iso = (minutes: number) => new Date(Date.UTC(2026, 11, 1, 11, 0, minutes * 60)).toISOString();
  const call = (kind: "Recorded" | "Estimated", quay: string, order: number, name: string, times: string) =>
    `<${kind}Call><StopPointRef>${quay}</StopPointRef><Order>${order}</Order><StopPointName>${name}</StopPointName>${
      kind === "Estimated" ? "<DestinationDisplay>Nord &amp; Ned</DestinationDisplay>" : ""
    }${times}</${kind}Call>`;
  const xml = `<Siri><EstimatedVehicleJourney><LineRef>RUT:Line:31</LineRef><FramedVehicleJourneyRef><DatedVehicleJourneyRef>RUT:ServiceJourney:x</DatedVehicleJourneyRef></FramedVehicleJourneyRef><VehicleRef>bus-1</VehicleRef><RecordedCalls>${call(
    "Recorded",
    "NSR:Quay:1",
    1,
    "Vest",
    `<AimedDepartureTime>${iso(0)}</AimedDepartureTime><ActualDepartureTime>${iso(0.5)}</ActualDepartureTime>`,
  )}</RecordedCalls><EstimatedCalls>${call(
    "Estimated",
    "NSR:Quay:2",
    2,
    "Hjørnet",
    `<AimedArrivalTime>${iso(1.5)}</AimedArrivalTime><ExpectedArrivalTime>${iso(2)}</ExpectedArrivalTime><AimedDepartureTime>${iso(1.5)}</AimedDepartureTime><ExpectedDepartureTime>${iso(2)}</ExpectedDepartureTime>`,
  )}${call("Estimated", "NSR:Quay:3", 3, "Nord", `<AimedArrivalTime>${iso(4)}</AimedArrivalTime><ExpectedArrivalTime>${iso(4)}</ExpectedArrivalTime>`)}</EstimatedCalls></EstimatedVehicleJourney></Siri>`;
  const [journey] = parseEstimatedTimetable(xml);
  expect(journey).toMatchObject({ trip: "RUT:ServiceJourney:x", line: "RUT:Line:31", vehicle: "bus-1" });
  expect(journey.calls.map((stop) => stop.delay)).toEqual([30, 30, 0]);
  expect(journey.calls[1].destination).toBe("Nord & Ned");
  const shape = shapeOf(
    decodePolyline(encode(path)),
    [a, b, c].map(([latitude, longitude], i) => ({ id: `NSR:Quay:${i + 1}`, latitude, longitude })),
  );
  const at = (minutes: number) => placeJourney(journey, shape, Date.parse(iso(minutes)));
  // Not yet left, then halfway along the first leg, heading east.
  expect(at(0.25)).toBeNull();
  const east = at(1.25)!;
  expect(east.lat).toBeCloseTo(60, 4);
  expect(east.lon).toBeCloseTo(10.009, 3);
  expect(east.bearing).toBeCloseTo(90, 0);
  expect(east.next.name).toBe("Hjørnet");
  expect(east.next.delay).toBe(30);
  // A quarter of the way up the second, heading north; then done.
  const north = at(2.5)!;
  expect(north.lat).toBeCloseTo(60.00225, 4);
  expect(north.lon).toBeCloseTo(10.018, 4);
  expect(north.bearing).toBeCloseTo(0, 0);
  expect(at(4.5)).toBeNull();
});

test("a live vehicle near its line is put on its strand, and glides along the track", () => {
  const corridor = (mode: string, path: LatLon[], ...strands: string[]) => ({
    properties: {
      k: "e",
      m: mode,
      n: strands.length,
      ...Object.fromEntries(strands.map((lines, i) => [`l${i}`, `|${lines}|`])),
    },
    geometry: { type: "LineString", coordinates: path.map(([lat, lon]) => [lon, lat]) },
  });
  const corner: LatLon = [60, 10.018];
  // Two metro lines side by side 1 km east, then one of them 1 km north;
  // two tram lines in parallel streets 50 m apart.
  const tramA = route([60.02, 10], [60.02, 10.018]);
  const network = snapNetwork([
    corridor("metro", route([60, 10], corner), "M:1", "M:2"),
    corridor("metro", route(corner, [60.009, 10.018]), "M:2"),
    corridor("tram", tramA, "T:11"),
    corridor("tram", shifted(tramA, 50), "T:12"),
  ]);
  const metres = metresPerPixel(60);
  const at = ([lat, lon]: LatLon) => worldPoint(lat, lon);
  const snap = (point: LatLon, mode: "metro" | "tram", line: string, estimated = false) =>
    snapVehicle(network, at(point), point[0], { mode, line, estimated, bearing: 90 });

  // 20 m south of the bundle, half way along: on it, each line on its own
  // strand, the first left (north) of the way the corridor runs, the second right.
  const south = shifted([[60, 10.009]], -20)[0];
  const second = snap(south, "metro", "M:2")!;
  expect(second.corridor).toBe(0);
  expect(second.off).toBeCloseTo(20, 0);
  expect(second.heading).toBeCloseTo(90, 0);
  expect(shiftAt(network, second, "M:2")[1]).toBeCloseTo(0.5, 2);
  expect(shiftAt(network, snap(south, "metro", "M:1")!, "M:1")[1]).toBeCloseTo(-0.5, 2);
  // Far off, in a depot: left be, unless placed by a timetable, whose paths stray further.
  const far = shifted([[60, 10.009]], -100)[0];
  expect(snap(far, "metro", "M:2")).toBeNull();
  expect(snap(far, "metro", "M:2", true)?.corridor).toBe(0);
  // Between two streets, nearer the other line's: still on its own.
  const between = shifted([[60.02, 10.009]], 15)[0];
  expect(snap(between, "tram", "T:12")?.corridor).toBe(3);
  expect(snap(between, "tram", "T:11")?.corridor).toBe(2);

  // From 100 m before the corner to 100 m past it: round the corner, not across.
  const from = snap([60, 10.018 - 100 / 55_800], "metro", "M:2")!;
  const to = snap([60 + 100 / 111_320, 10.018], "metro", "M:2")!;
  const straight = Math.hypot(from.x - to.x, from.y - to.y);
  const way = wayBetween(network, from, to, "M:2", straight * 3)!;
  expect(way.length * metres).toBeGreaterThan(190);
  expect(way.length * metres).toBeLessThan(210);
  const [cx, cy] = at(corner);
  const points = Array.from({ length: way.points.length / 2 }, (_, i) => [way.points[i * 2], way.points[i * 2 + 1]]);
  expect(points.some(([x, y]) => Math.hypot(x - cx, y - cy) * metres < 1)).toBe(true);
  // On its strand in the bundle, then alone in the middle.
  expect(way.shifts[1]).toBeCloseTo(0.5, 2);
  expect(way.shifts[way.shifts.length - 2]).toBeCloseTo(0, 5);
  expect(way.shifts[way.shifts.length - 1]).toBeCloseTo(0, 5);
  // Nothing short enough: no way.
  expect(wayBetween(network, from, to, "M:2", straight)).toBeNull();
});

test("the transit layer turns on from the layer menu, and a station shows its departures", async ({
  page,
}) => {
  // Drawn by the base map, which specs leave out unless they ask.
  await page.addInitScript(() => localStorage.setItem("planfri:basemap", "on"));
  await entur(page);
  // Centred on Grønland's station.
  await page.goto("/?kart=59.91279,10.76017,15");
  const map = page.locator("[data-project-map]");
  await expect(map).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
  await page.getByRole("button", { name: "Visninger", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "Kollektivtransport" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(map).toHaveAttribute("data-transit", "");
  await expect(page.locator("[data-mode-on]")).toBeVisible();
  // It clears the map for itself: the list steps aside and projects go off,
  // and its bar brings them back together.
  const sidebar = page.locator("[data-sidebar-mode]");
  const transitBar = page.getByRole("group", { name: "Kollektivtransport" });
  const projectsBox = transitBar.getByRole("checkbox", { name: "Prosjekter" });
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "collapsed");
  await expect(projectsBox).toHaveAttribute("aria-checked", "false");
  await projectsBox.click();
  await expect(projectsBox).toHaveAttribute("aria-checked", "true");
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "normal");
  await projectsBox.click();
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "collapsed");
  await expect(map).toHaveAttribute("data-transit-network", "loaded", { timeout: 20_000 });
  await expect(map).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
  // Entur is credited.
  await expect(page.locator("[data-map-attribution]")).toContainText("Rutedata Entur");

  // A press on the station opens its board.
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  const board = page.getByRole("region", { name: "Avganger fra Grønland" });
  await expect(board).toBeVisible();
  const rows = board.locator("[data-departure]");
  await expect(rows).toHaveCount(3);
  // Late: the expected time, the timetable's struck through.
  await expect(rows.nth(0)).toContainText("Vestli");
  await expect(rows.nth(0)).toContainText("4 min");
  await expect(rows.nth(0).locator("s")).toBeVisible();
  await expect(rows.nth(0)).toContainText("Plattform 1");
  await expect(rows.nth(1)).toContainText("Innstilt");
  // Further out, the time of day.
  await expect(rows.nth(2)).toContainText(/\d{2}:\d{2}/);

  // A departure opens its whole trip: when it's there, every stop on from
  // here, those before folded away, and the line's next departures.
  await rows.nth(0).getByRole("button").click();
  const tripView = page.locator("[data-transit-trip]");
  await expect(tripView.getByRole("heading", { name: "Vestli" })).toBeFocused();
  await expect(tripView).toContainText("Fra Grønland");
  await expect(tripView).toContainText("Ankomst Vestli");
  await expect(tripView).toContainText("26 min");
  await expect(tripView).toContainText("2 min forsinket");
  await expect(tripView).toContainText("Sognsvann – Vestli");
  const stops = tripView.locator("[data-trip-stop]");
  await expect(stops).toHaveCount(3);
  await expect(stops.nth(0)).toHaveAttribute("aria-current", "location");
  await tripView.getByRole("button", { name: /1 stopp før/ }).click();
  await expect(stops).toHaveCount(4);
  await expect(stops.nth(0)).toContainText("Tøyen");
  // The vehicle has left Tøyen, on its way here.
  await expect(stops.nth(0).locator("[data-trip-vehicle]")).toBeAttached();
  const others = tripView.locator("[data-other-departure]");
  await expect(others).toHaveCount(3);
  await expect(others.nth(0)).toHaveAttribute("aria-current", "true");
  await tripView.getByRole("button", { name: "Tilbake" }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).getByRole("button")).toBeFocused();

  // Every line from here and how often it leaves, on a weekday: one row a
  // direction, trains turning short counted with the rest going that way.
  await board.getByRole("tab", { name: "Linjer" }).click();
  await expect(board.getByRole("tab", { name: "Linjer" })).toHaveAttribute("aria-selected", "true");
  const services = board.locator("[data-line-service]");
  await expect(services).toHaveCount(4);
  await expect(services.nth(0)).toContainText("Mortensrud");
  await expect(services.nth(0)).toContainText("også Helsfyr");
  await expect(services.nth(0)).toContainText("hvert 8. min");
  await expect(services.nth(1)).toContainText("Bergkrystallen");
  await expect(services.nth(1)).toContainText("2 avganger");
  await expect(services.nth(2)).toContainText("Sognsvann");
  await expect(services.nth(2)).toContainText("hvert 15. min");
  await expect(services.nth(3)).toContainText("Vestli");
  await expect(board).toContainText("hverdager kl. 7–19");
  // A press keeps the line out on the map, a second lets it go.
  const line = services.nth(2).getByRole("button");
  await line.click();
  await expect(line).toHaveAttribute("aria-pressed", "true");
  await line.click();
  await expect(line).toHaveAttribute("aria-pressed", "false");
  await board.getByRole("tab", { name: "Avganger" }).click();
  await expect(rows).toHaveCount(3);
  // Escape closes it, as does ✕.
  await page.keyboard.press("Escape");
  await expect(board).toBeHidden();
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  await expect(board).toBeVisible();
  await board.getByRole("button", { name: "Lukk avganger", exact: true }).click();
  await expect(board).toBeHidden();

  // Turned off, the list and the projects come back.
  await page.getByRole("button", { name: "Visninger", exact: true }).click();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(map).not.toHaveAttribute("data-transit", "");
  await expect(page.locator("[data-mode-on]")).toHaveCount(0);
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "normal");

  // On for this visit only: a page loaded afresh opens without it, the
  // list and the projects back as they were before it.
  await transitOn(page);
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "collapsed");
  await page.reload();
  await expect(map).not.toHaveAttribute("data-transit", "");
  await expect(page.locator("[data-mode-on]")).toHaveCount(0);
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "normal");
  await page.getByRole("button", { name: "Kartlag", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Prosjekter" })).toHaveAttribute("aria-checked", "true");
});

test("vehicles open their cards, and the transit bar draws the lines by line or by speed and hides the vehicles", async ({
  page,
}) => {
  // Drawn by the base map, which specs leave out unless they ask.
  await page.addInitScript(() => localStorage.setItem("planfri:basemap", "on"));
  await entur(page);
  // Centred on Grønland's station.
  await page.goto("/?kart=59.91279,10.76017,15");
  const map = page.locator("[data-project-map]");
  await transitOn(page);
  await expect(map).toHaveAttribute("data-transit", "");
  await expect(map).toHaveAttribute("data-transit-network", "loaded", { timeout: 20_000 });
  await expect(map).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  const board = page.getByRole("region", { name: "Avganger fra Grønland" });

  // Vehicles, buses too this close in. A press opens a vehicle's card:
  // where it's going, how late, how full.
  await expect(map.locator(".transit-vehicles")).toHaveAttribute("data-vehicles", "3");
  const train = await onMap(page, 59.9128, 10.7672);
  await page.mouse.click(train.x, train.y);
  const vehicle = page.getByRole("group", { name: "T-bane 5 mot Vestli" });
  await expect(vehicle).toBeVisible();
  await expect(vehicle).toContainText("mot Vestli");
  await expect(vehicle).toContainText("fra Sognsvann");
  await expect(vehicle).toContainText("2 min forsinket");
  await expect(vehicle).toContainText("God plass");
  await vehicle.getByRole("button", { name: "Lukk", exact: true }).click();
  await expect(vehicle).toBeHidden();
  const bus = await onMap(page, 59.914, 10.76);
  await page.mouse.click(bus.x, bus.y);
  const busCard = page.getByRole("group", { name: "Buss 31 mot Tonsenhagen" });
  await expect(busCard).toContainText("fra Fornebu");
  // Escape closes it.
  await page.keyboard.press("Escape");
  await expect(busCard).toBeHidden();
  // One placed by its timetable says so.
  const tram = await onMap(page, 59.9115, 10.7565);
  await page.mouse.click(tram.x, tram.y);
  const tramCard = page.getByRole("group", { name: "Trikk 17 mot Rikshospitalet" });
  await expect(tramCard).toContainText("posisjon beregnet fra rutetiden");
  await page.keyboard.press("Escape");
  await expect(tramCard).toBeHidden();

  // Its bar draws the lines by what runs on them or by their speed limits,
  // one at a time, and shows the vehicles apart; the lines always show.
  // Hidden vehicles go from the map.
  const transitBar = page.getByRole("group", { name: "Kollektivtransport" });
  const vehiclesSwitch = transitBar.getByRole("checkbox", { name: "Kjøretøy" });
  const linesView = transitBar.getByRole("radio", { name: "Linjer" });
  const speedView = transitBar.getByRole("radio", { name: "Fartsgrenser" });
  await expect(vehiclesSwitch).toHaveAttribute("aria-checked", "true");
  await expect(linesView).toHaveAttribute("aria-checked", "true");
  await expect(speedView).toHaveAttribute("aria-checked", "false");
  await vehiclesSwitch.click();
  await expect(vehiclesSwitch).toHaveAttribute("aria-checked", "false");
  await expect(map.locator(".transit-vehicles")).toHaveCount(0);
  await speedView.click();
  await expect(speedView).toHaveAttribute("aria-checked", "true");
  await expect(linesView).toHaveAttribute("aria-checked", "false");
  // Arrows step between the two, as in any radio group.
  await page.keyboard.press("ArrowLeft");
  await expect(linesView).toHaveAttribute("aria-checked", "true");
  await expect(linesView).toBeFocused();
  await vehiclesSwitch.click();
  await expect(map.locator(".transit-vehicles")).toHaveAttribute("data-vehicles", "3");
  await expect(map).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  await expect(board).toBeVisible();
  await page.keyboard.press("Escape");

  // Its bar turns it off.
  await transitBar.getByRole("button", { name: "Slå av kollektivtransport" }).click();
  await expect(transitBar).toBeHidden();
  await expect(map).not.toHaveAttribute("data-transit", "");
});

test("vehicles still draw after the base map is switched and back", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("planfri:basemap", "on"));
  await entur(page);
  await page.goto("/?kart=59.91279,10.76017,15");
  const map = page.locator("[data-project-map]");
  await transitOn(page);
  const vehicles = map.locator(".transit-vehicles");
  await expect(map).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
  await expect(vehicles).toHaveAttribute("data-vehicles", "3");
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  // The frames the vehicles' own layer has drawn, not its labels' count.
  const frames = async () => Number((await vehicles.getAttribute("data-frames-drawn")) ?? 0);
  // Drawn again as the map is dragged a little.
  const drawsOnDrag = async () => {
    const before = await frames();
    const from = { x: view.x + view.width - 200, y: view.y + 200 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 40, from.y + 20, { steps: 5 });
    await page.mouse.up();
    await expect.poll(frames).toBeGreaterThan(before);
  };
  await drawsOnDrag();
  const layers = page.getByRole("group", { name: "Kartlag" });
  for (const name of ["OpenStreetMap", "Oversiktskart"]) {
    await page.getByRole("button", { name: "Kartlag", exact: true }).click();
    await layers.getByRole("button", { name, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(map).toHaveAttribute("data-map-style", name === "OpenStreetMap" ? "osm" : "standard");
    await expect(map).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
    await drawsOnDrag();
  }
  await expect(vehicles).toHaveAttribute("data-vehicles", "3");
});

test("a press on a line shows the lines running that stretch, and how often each way", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("planfri:basemap", "on"));
  await entur(page);
  // On the metro between Grønland and Tøyen.
  await page.goto("/?kart=59.9126,10.76328,16");
  const map = page.locator("[data-project-map]");
  await transitOn(page);
  await expect(map).toHaveAttribute("data-transit-network", "loaded", { timeout: 20_000 });
  await expect(map).toHaveAttribute("data-basemap", "idle", { timeout: 20_000 });
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  const panel = page.getByRole("region", { name: /^Strekningen (Tøyen – Grønland|Grønland – Tøyen)$/ });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("hverdager kl. 7–19");
  // Each way, the lines leaving one end with the other next.
  const east = panel.getByRole("list", { name: "Mot Tøyen" }).locator("[data-line-service]");
  await expect(east).toHaveCount(3);
  await expect(east.nth(0)).toContainText("Mortensrud");
  await expect(east.nth(0)).toContainText("hvert 8. min");
  await expect(east.nth(1)).toContainText("Bergkrystallen");
  await expect(east.nth(2)).toContainText("Vestli");
  await expect(east.nth(2)).toContainText("hvert 15. min");
  const west = panel.getByRole("list", { name: "Mot Grønland" }).locator("[data-line-service]");
  await expect(west).toHaveCount(1);
  await expect(west.nth(0)).toContainText("Sognsvann");
  await expect(west.nth(0)).toContainText("hvert 15. min");
  // Lines drawn there that don't run in the window are named.
  await expect(panel).toContainText("Kjører ikke hverdager kl. 7–19: 1, 2");
  await panel.getByRole("button", { name: "Lukk strekning", exact: true }).click();
  await expect(panel).toBeHidden();
});
