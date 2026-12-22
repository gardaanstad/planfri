import { expect, test } from "bun:test";
import { frequency } from "../../app/lib/entur";
import {
  buildTransit,
  type EnturLine,
  type EnturStopPlace,
  inNorway,
  type OsmRoute,
  type OsmTrack,
  splitNetwork,
} from "../../app/lib/transit-build";
import { packFeatures, unpackFeatures } from "../../app/lib/transit-pack";
import { sectionAt } from "../../app/lib/transit-sections";
import { frequencyColor, frequencyScale, transitModeColors } from "../../app/lib/transit";
import { nameRailways } from "../../app/lib/transit-railways";
import { projectsAlong, tripsInWords } from "../../app/lib/transit-routes";
import type { StationPoint } from "../../app/lib/transit-network";
import { plainer } from "../../app/components/gl-map/transit/whole";
import { LineGrid, place as placeNames } from "../../app/components/gl-map/transit/places";
import { countCrossings, orderStrands, type OrderChain, swapTargets } from "../../app/lib/transit-order";
import { decodePolyline, parseEstimatedTimetable, placeJourney, shapeOf } from "../../app/lib/transit-estimate";
import { buildSpeeds, tidyRuns, trackSpeed } from "../../app/lib/transit-speeds";
import { buildConstruction, matchConstruction } from "../../app/lib/transit-construction";
import { metresPerPixel, onward, shiftAt, snapNetwork, snapVehicle, strayedOff, wayBetween, worldPoint } from "../../app/lib/transit-snap";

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
  expect<unknown>(served.index.marks).toEqual([marks[0], marks[marks.length - 1]]);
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

test("a corridor says how many trips run it, and a line where it goes and how often", () => {
  const { network, routes } = buildTransit({
    lines: [
      line("TST:Line:A", "A", "rail", null, stations, route(west, middle, east), undefined, 40),
      // Past the middle without a stop, on the same track.
      line("TST:Line:B", "B", "rail", null, [stations[0], stations[2]], route(west, middle, east), undefined, 10),
    ],
    routes: [],
  });
  // Both ways, both lines: the one passing a station by counts between the two as well.
  for (const corridor of strands(network)) expect(corridor.properties.f).toBe(100);
  const names = (id: string) => routes.lines[id].slice(1).map((stop) => routes.stations[stop][1]);
  expect(routes.lines["TST:Line:A"][0]).toBe(80);
  expect(names("TST:Line:A")).toEqual(["Vest", "Midt", "Øst"]);
  expect(names("TST:Line:B")).toEqual(["Vest", "Øst"]);
  expect(tripsInWords(432)).toBe("ca. 12 i timen hver vei");
  expect(tripsInWords(8)).toBe("4 om dagen hver vei");
  expect(tripsInWords(0)).toBe("");
});

test("a frequency's colour goes from now and then to every other minute", () => {
  const scale = frequencyScale.light;
  expect(frequencyColor(0.1)).toBe(scale[0][1]);
  expect(frequencyColor(4)).toBe(scale[3][1]);
  expect(frequencyColor(60)).toBe(scale[scale.length - 1][1]);
  // None counted: the grey of what isn't known.
  expect(scale.map(([, color]) => color)).not.toContain(frequencyColor(0));
});

test("a railway is named where its track runs, a tunnel's name passed over", () => {
  const track = (id: number, name: string, from: LatLon, to: LatLon): OsmTrack => ({
    id,
    nodes: [id, id + 1],
    geometry: [from, to].map(([lat, lon]) => ({ lat, lon })),
    tags: { railway: "rail", name },
  });
  const points: [number, number][] = Array.from({ length: 41 }, (_, i) => [10.7 + i * 0.002, 59.92]);
  const railways = nameRailways(
    [{ id: 7, properties: { k: "e", m: "rail" }, geometry: { type: "LineString", coordinates: points } }],
    [track(1, "Prøvebanen", [59.92, 10.7], [59.92, 10.728]), track(3, "Prøvetunnelen", [59.92, 10.728], [59.92, 10.74]), track(5, "Andrebanen", [59.92, 10.74], [59.92, 10.78])],
  );
  expect(railways.map(([name, edge]) => [name, edge])).toEqual([
    ["Prøvebanen", 7],
    ["Andrebanen", 7],
  ]);
  // The first goes on through the tunnel, to where the second begins.
  expect(railways[0][3]).toBe(railways[1][2]);
});

test("a station's name stands clear of the lines, and the same from step to step", () => {
  // A line of five strands from west to east, its station's pill standing across it.
  const at = (x: number, y: number) => [100.5 + x / 4096, 100.5 + y / 4096];
  const strandsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ at: i - (n - 1) / 2 }));
  const line = { mode: "metro" as const, strands: strandsOf(5), points: [...at(-400, 0), ...at(400, 0)] };
  const station = (id: number, x: number, rank = 3): StationPoint => {
    const [wx, wy] = at(x, 0);
    return { id, stop: String(id), name: "Grønland", mode: "metro", rank, from: 0, strands: 5, shift: 0, bearing: 90, x: wx, y: wy };
  };
  const placed = (stations: StationPoint[], lines = [line]) =>
    placeNames({
      zoom: 12,
      cell: [100, 100],
      stations,
      pill: () => ({ spacing: 4, thickness: 6 }),
      names: stations.map((each) => ({ station: each, width: 60, height: 14, first: false, calls: 1 })),
      badges: [{ points: line.points, box: [99, 99, 101, 101], spacing: 520, width: 40, height: 15 }],
      lines: new LineGrid(lines),
      halfWidth: () => 10,
    });
  const { names, badges } = placed([station(1, 0)]);
  expect(names).toHaveLength(1);
  // Over it or under it, past the strands.
  expect(Math.abs(names[0].y) - 7).toBeGreaterThanOrEqual(10);
  // The line's badge beside the station, not on it.
  expect(badges).toHaveLength(1);
  expect(Math.abs(badges[0].x - 100.5) * 4096).toBeGreaterThan(20);
  // Two close by: the more important is named first, the other where there's room.
  const [first] = placed([station(1, 0), station(2, 20, 4)]).names;
  expect(first.name.station.id).toBe(2);
  // Hemmed in by lines on every side, it waits.
  const crowded = Array.from({ length: 13 }, (_, i) => ({ ...line, points: [...at(-400, (i - 6) * 14), ...at(400, (i - 6) * 14)] }));
  expect(placed([station(1, 0)], crowded).names).toHaveLength(0);
});

test("a line drawn plainer keeps its ends and its bends", () => {
  const wavy = Array.from({ length: 101 }, (_, i) => [i, i === 50 ? 10 : (i % 2) * 0.01]).flat();
  const plain = plainer(wavy, 0.1);
  expect(plain.slice(0, 2)).toEqual([0, 0]);
  expect(plain.slice(-2)).toEqual([100, 0]);
  expect(plain.length).toBeLessThan(wavy.length / 10);
  expect(plain.join()).toContain("50,10");
});

test("the transit projects along a line and by a station, those being built first", () => {
  const project = (id: string, categories: string[], status: "planned" | "construction", geometry: LatLon[]) =>
    ({ id, title: id, categories, status, geometry, geometryType: "line", year: "2030" }) as unknown as Parameters<typeof projectsAlong>[1][number];
  const projects = [
    project("langs", ["Jernbane"], "planned", [[59.9201, 10.705], [59.9201, 10.73]]),
    project("bygges", ["T-bane"], "construction", [[59.921, 10.718]]),
    project("vei", ["Vei"], "construction", [[59.92, 10.718]]),
    project("borte", ["Jernbane"], "planned", [[59.99, 10.718]]),
  ];
  expect(projectsAlong([west, middle, east], projects).map(({ id }) => id)).toEqual(["bygges", "langs"]);
  expect(projectsAlong([[59.9212, 10.718]], projects).map(({ id }) => id)).toEqual(["bygges", "langs"]);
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
  expect<unknown>(hops["TST:Line:L"]).toEqual([way("NSR:StopPlace:1", "NSR:StopPlace:2")]);
  expect<unknown>(hops["TST:Line:X"]).toEqual([way("NSR:StopPlace:1", "NSR:StopPlace:3")]);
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

  // The track on from it, for it to lie along: round the corner for the line
  // that goes there, to where the track ends, and back the way it came.
  const on = (heading: number, line: string, far: number) => onward(network, from, heading, line, far / metres);
  const [endX, endY] = at([60.009, 10.018]);
  const round = on(90, "M:2", 5000);
  expect(round.slice(0, 2)).toEqual([from.x, from.y]);
  expect(Math.hypot(round.at(-2)! - endX, round.at(-1)! - endY) * metres).toBeLessThan(1);
  expect(on(90, "M:1", 5000).at(-2)).toBeCloseTo(cx, 9);
  expect(on(270, "M:2", 5000).at(-2)).toBeCloseTo(at([60, 10])[0], 9);
});

test("a train its GPS has lost is put on its own line's track, unless it stands by another's", () => {
  const corridor = (path: LatLon[], line: string) => ({
    properties: { k: "e", m: "rail", n: 1, l0: `|${line}|` },
    geometry: { type: "LineString", coordinates: path.map(([lat, lon]) => [lon, lat]) },
  });
  // Two railways east, 3 km apart, the northern one 20 km long.
  const network = snapNetwork([
    corridor(route([60, 10], [60, 10.36]), "R:1"),
    corridor(route([59.973, 10], [59.973, 10.1]), "R:2"),
  ]);
  const put = (point: LatLon, line: string) => strayedOff(network, worldPoint(...point), point[0], line);
  // 2 km south of its tunnel, nearer the other railway: on its own, straight across.
  const lost = put([59.982, 10.09], "R:1")!;
  expect(lost.corridor).toBe(0);
  expect(lost.off).toBeCloseTo(2004, -2);
  expect(lost.x).toBeCloseTo(worldPoint(60, 10.09)[0], 4);
  expect(put([59.982, 10.09], "R:2")?.corridor).toBe(1);
  // In the yard by the other's station, 3 km from its own: there.
  expect(put([59.9715, 10.1], "R:1")?.corridor).toBe(1);
  // In Sweden, or on no railway's business here: left where it says it is.
  expect(put([59.9, 10.1], "R:1")).toBeNull();
  expect(put([59.9, 10.1], "R:3")).toBeNull();
});

test("the outline of Norway takes in its southern tip, not Denmark's or Sweden's coast", () => {
  const places: [string, number, number, boolean][] = [
    ["Kristiansand", 58.146, 7.988, true],
    ["Lindesnes", 57.98, 7.05, true],
    ["Arendal", 58.465, 8.77, true],
    ["Halden", 59.12, 11.38, true],
    ["Kirkenes", 69.72, 30.05, true],
    ["Hirtshals", 57.59, 9.96, false],
    ["Strömstad", 58.94, 11.17, false],
  ];
  for (const [name, lat, lon, inside] of places) expect([name, inNorway(lat, lon)]).toEqual([name, inside]);
});
