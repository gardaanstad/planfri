/**
 * Streets, roads and intersections for tests to work on, without a browser
 * or a database: the logic tests' (tests/logic/) and the specs' alike.
 */
import type { Point } from "../app/lib/data";
import type { JunctionArm, JunctionLayout } from "../app/lib/junction";
import type { CrossSection, Deck, Lane } from "../app/lib/street";
import { streetLine } from "../app/lib/street-geometry";
import { oneWay } from "../app/lib/street-levels";
import { type W, worldOf } from "../app/lib/street-line";
import { streetPaints } from "../app/lib/street-look";
import { type StreetMesh, cornerOf, roundBytes } from "../app/lib/street-mesh";

export const walk = (width = 2.5): Lane => ({ kind: "walk", width });
export const car = (dir: "forward" | "backward", width = 3): Lane => ({ kind: "car", width, dir });
export const green: Lane = { kind: "green", width: 20, trees: true };
export const street: Lane[] = [walk(), car("backward"), car("forward"), walk()];

/** A street rebuilt: its parking given to bicycles. */
export const section: CrossSection = {
  id: "x-0a1b2c3d",
  name: "Ved torget",
  at: [62.0005, 9.0],
  bearing: 0,
  before: [
    { kind: "walk", width: 2.5 },
    { kind: "parking", width: 2 },
    { kind: "car", width: 3, dir: "backward" },
    { kind: "car", width: 3, dir: "forward" },
    { kind: "parking", width: 2 },
    { kind: "walk", width: 2.5 },
  ],
  after: [
    { kind: "walk", width: 3.5 },
    { kind: "cycleway", width: 2, dir: "backward" },
    { kind: "car", width: 3, dir: "backward" },
    { kind: "car", width: 3, dir: "forward" },
    { kind: "cycleway", width: 2, dir: "forward" },
    { kind: "walk", width: 1.5 },
  ],
};

/** A bored tunnel of a tube each way. */
export const deck = (patch: Partial<Deck> = {}): Deck => ({ id: "d-1", form: "bore", tubes: [oneWay("backward", 3), oneWay("forward", 3)], level: 22, ...patch });

export const arm = (bearing: number, patch: Partial<JunctionArm> = {}): JunctionArm => ({ id: `a-${bearing}`, bearing, lanes: street, crossing: true, ...patch });
export const cross: JunctionLayout = { form: "cross", control: "right", radius: 6, arms: [0, 90, 180, 270].map((bearing) => arm(bearing)) };

export type Way = { id: number; tags: Record<string, string>; line: number[] };
export const linesOf = (ways: Way[]) => ways.map(({ id, tags, line }) => streetLine(id, tags, line)).filter((line) => line !== undefined);

/** Places by metres east and north of a spot, and OpenStreetMap's ways through them, as the server answers with them. */
function around([lat0, lng0]: Point, firstWay: number) {
  let next = firstWay;
  const place = (east: number, north: number): Point => [lat0 + north / 111_320, lng0 + east / (111_320 * Math.cos((lat0 * Math.PI) / 180))];
  const way = (tags: Record<string, string>, ...points: [number, number][]): Way => ({ id: next++, tags, line: points.flatMap(([east, north]) => place(east, north)) });
  return { place, way };
}

/** Round a town's street no other spec looks at. */
export const storgata = around([62.4, 9.6], 910_000_000);
/** Storgata north and south, met by Tverrgata at 0 and by a one-way Smuget from the east at 100. */
export const town = [
  storgata.way({ highway: "secondary", name: "Storgata", lanes: "2", sidewalk: "both" }, [0, -150], [0, 0]),
  storgata.way({ highway: "secondary", name: "Storgata", lanes: "3", "lanes:forward": "1", "lanes:backward": "2", "turn:lanes:backward": "left|through;right", sidewalk: "both" }, [0, 0], [0, 100]),
  storgata.way({ highway: "secondary", name: "Storgata", lanes: "2", sidewalk: "both" }, [0, 100], [0, 250]),
  storgata.way({ highway: "residential", name: "Tverrgata", lanes: "2", sidewalk: "both" }, [-120, 0], [0, 0], [120, 0]),
  storgata.way({ highway: "residential", name: "Smuget", oneway: "yes" }, [90, 100], [0, 100]),
  // A crossing of the south arm with lights, one of the north arm nobody says is painted, and a driveway, which makes no junction.
  storgata.way({ highway: "footway", footway: "crossing", crossing: "traffic_signals" }, [-6, -10], [6, -10]),
  storgata.way({ highway: "footway", footway: "crossing" }, [-6, 10], [6, 10]),
  storgata.way({ highway: "service", service: "driveway" }, [0, 180], [30, 180]),
];

/** Round a motorway no other spec looks at. */
export const e99 = around([62.6, 9.9], 920_000_000);
export const motorway = { highway: "motorway", lanes: "2", ref: "E99" };
/** A motorway north and south, Tverrveien over it on a bridge, a ramp each way on both sides; north of it all, a tunnel under Oververien. */
export const roads = [
  e99.way(motorway, [7, -400], [7, -150], [7, 150], [7, 400]),
  e99.way(motorway, [-7, 400], [-7, 150], [-7, -150], [-7, -400]),
  e99.way({ highway: "secondary", name: "Tverrveien", lanes: "2" }, [-200, 0], [-60, 0], [-20, 0]),
  e99.way({ highway: "secondary", name: "Tverrveien", lanes: "2", bridge: "yes", layer: "1" }, [-20, 0], [20, 0]),
  e99.way({ highway: "secondary", name: "Tverrveien", lanes: "2" }, [20, 0], [60, 0], [200, 0]),
  e99.way({ highway: "motorway_link" }, [7, -150], [30, -70], [60, 0]),
  e99.way({ highway: "motorway_link" }, [60, 0], [30, 70], [7, 150]),
  e99.way({ highway: "motorway_link" }, [-7, 150], [-30, 70], [-60, 0]),
  e99.way({ highway: "motorway_link" }, [-60, 0], [-30, -70], [-7, -150]),
  e99.way({ ...motorway, tunnel: "yes", layer: "-1", "tunnel:name": "Prøvetunnelen" }, [7, 400], [7, 900]),
  e99.way({ ...motorway, tunnel: "yes", layer: "-1", "tunnel:name": "Prøvetunnelen" }, [-7, 900], [-7, 400]),
  e99.way({ highway: "residential", name: "Oververien", lanes: "2", sidewalk: "both" }, [2, 450], [2, 850]),
];

/** What a mesh is painted at a place, the topmost, under its trees. */
export function paintAt(mesh: StreetMesh, point: [number, number]) {
  const [x, y] = worldOf(point);
  const { indices } = mesh;
  for (let i = indices.length - 3; i >= 0; i -= 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]].map((k): W => cornerOf(mesh, k).at);
    const side = (p: W, q: W) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const sides = [side(a, b), side(b, c), side(c, a)];
    if (sides.every((one) => one >= 0) || sides.every((one) => one <= 0)) return streetPaints[cornerOf(mesh, indices[i]).paint];
  }
  return undefined;
}

/** Where a mesh's trees stand, in world pixels. */
export function treesIn({ origin, unit, rounds }: StreetMesh): W[] {
  if (!rounds) return [];
  const view = new DataView(rounds.bytes.buffer, rounds.bytes.byteOffset);
  const places = Array.from({ length: rounds.bytes.length / roundBytes }, (_, i) => i * roundBytes);
  return places.flatMap((at): W[] => (streetPaints[view.getUint8(at + 4)] === "tree" ? [[origin[0] + (view.getInt16(at, true) + view.getUint8(at + 5) / 256) / unit, origin[1] + (view.getInt16(at + 2, true) + view.getUint8(at + 6) / 256) / unit]] : []));
}
