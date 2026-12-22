/**
 * An interchange from above, to scale: its roads (`JunctionRoad`) as streets
 * are drawn (street-geometry.ts), joined where they meet, those over others
 * with rails along them, those in tunnels showing through. On the map as a
 * mesh, on a page as paths, broader lines there, as a lane is a few pixels
 * wide. Pure.
 */
import type { Point } from "./data";
import { type JunctionLayout, type JunctionRoad, farthestRoad } from "./junction";
import { type Tags } from "./osm-lanes";
import { laneOffsets } from "./street";
import { type Box, type Ground, MeshBuilder, PathBuilder, band, raised } from "./street-draw";
import { type StreetLine, extentOf, layStreets } from "./street-geometry";
import { type W, metresPerWorld, worldOf } from "./street-line";
import { orderOf, planLayer } from "./street-look";
import { StreetNet } from "./street-net";

/** Where a layout is drawn: its middle and how long a metre is there, in world pixels; `lift` layers over the map's own. */
type Spot = { at: W; perMetre: number; lift?: number };
const everywhere: Box = [-Infinity, -Infinity, Infinity, Infinity];

/** A road's edges, in metres to the right of its line. */
export function roadEdges({ lanes }: Pick<JunctionRoad, "lanes">): [left: number, right: number] {
  const strips = laneOffsets(lanes, roadCentre(lanes));
  return [strips[0].from, strips[strips.length - 1].to];
}
/** Where a road's line runs, from its strips' left edge: down the middle of its traffic lanes, as OpenStreetMap draws one. */
export function roadCentre(lanes: JunctionRoad["lanes"]) {
  const strips = laneOffsets(lanes, 0);
  const traffic = strips.filter(({ lane }) => lane.kind === "car" || lane.kind === "bus");
  const [first, last] = traffic.length ? [traffic[0], traffic[traffic.length - 1]] : [strips[0], strips[strips.length - 1]];
  return (first.from + last.to) / 2;
}

/** The roads as the map's streets are read, for the same drawing and the same corners. */
function linesOf(roads: readonly JunctionRoad[], { at, perMetre, lift = 0 }: Spot): StreetLine[] {
  return roads.flatMap((road, id): StreetLine[] => {
    if (road.line.length < 2 || !road.lanes.length) return [];
    const along = [0];
    for (let i = 1; i < road.line.length; i++) along.push(along[i - 1] + Math.hypot(road.line[i][0] - road.line[i - 1][0], road.line[i][1] - road.line[i - 1][1]));
    const centre = roadCentre(road.lanes);
    const strips = laneOffsets(road.lanes, centre);
    const carriage = strips.filter(({ lane }) => !raised(lane));
    const edges = carriage.length ? carriage : strips;
    const points = road.line.map(([east, north]): W => [at[0] + east * perMetre, at[1] - north * perMetre]);
    const ways = new Set(road.lanes.flatMap((lane) => ((lane.kind === "car" || lane.kind === "bus") && lane.dir ? [lane.dir] : [])));
    const oneway = ways.size !== 1 || ways.has("both") ? undefined : ways.has("forward") ? "yes" : "-1";
    const [first, last] = [road.line[0], road.line[road.line.length - 1]];
    const round = Boolean(oneway && first[0] === last[0] && first[1] === last[1]);
    const fast = !round && !road.lanes.some((lane) => lane.kind === "walk");
    const tags: Tags = { ...(round && { junction: "roundabout" }), highway: road.ramp ? "motorway_link" : "primary", ...(oneway && { oneway }), ...(road.level > 0 && { bridge: "yes" }) };
    return [
      {
        id,
        tags,
        points,
        extent: extentOf(points),
        at: along,
        perMetre,
        // Those that share a point meet there.
        latlng: road.line.map(([east, north]): Point => [north, east]),
        lanes: road.lanes,
        centre,
        layer: road.level + lift,
        level: road.level,
        ...(road.tunnel && { tunnel: "bore" as const }),
        road: carriage.length > 0,
        minor: false,
        kerbs: [edges[0].from, edges[edges.length - 1].to],
        kerbed: road.lanes.some((lane) => lane.kind === "walk"),
        painted: true,
        fast,
        ...(fast && road.level === 0 && !road.tunnel && { green: true as const }),
      },
    ];
  });
}

function drawRoads(ground: Ground, roads: readonly JunctionRoad[], spot: Spot, bold = 1, outlined = false) {
  const lines = linesOf(roads, spot);
  const net = new StreetNet();
  for (const line of lines) net.add(line);
  // Edged in the plan's colour, under every road's own asphalt.
  if (outlined) for (const line of lines) if (!line.tunnel) band(ground, orderOf(line.layer, "ground"), line, line.perMetre, line.kerbs[0] - 0.7, line.kerbs[1] + 0.7, "outline");
  layStreets(ground, everywhere, lines, net, bold);
}

/** A project's planned interchange on the map, over today's streets. */
export function interchangeMesh(key: string, at: Point, { roads = [] }: JunctionLayout) {
  const middle = worldOf(at);
  const mesh = new MeshBuilder();
  drawRoads(mesh, roads, { at: middle, perMetre: 1 / metresPerWorld(at[0]), lift: planLayer + 3 }, 1, true);
  return mesh.empty ? undefined : mesh.build(key);
}

/** A spot in the world of no matter where, for drawing on a page: the net that joins roads looks them up by it. */
const anywhere: Spot = { at: [1, 1], perMetre: 2 ** -16 };
/** The roads as paths in metres from the middle, lowest first, their lines `bold` times as broad as painted. */
export function interchangePaths(roads: readonly JunctionRoad[], bold: number) {
  const paths = new PathBuilder();
  const { at, perMetre } = anywhere;
  const placed = (points: readonly W[]) => points.map(([x, y]): W => [(x - at[0]) / perMetre, (y - at[1]) / perMetre]);
  const ground: Ground = {
    strip: (order, left, right, paint) => paths.strip(order, placed(left), placed(right), paint),
    fan: (order, points, paint) => paths.fan(order, placed(points), paint),
  };
  drawRoads(ground, roads, anywhere, bold);
  return paths.paths();
}

/** How far out up and down an interchange is shown, in metres: all of it, in a drawing a little wider than tall. */
export function interchangeReach({ roads = [] }: Pick<JunctionLayout, "roads">) {
  const far = Math.max(0, ...roads.flatMap(({ line }) => line.map(([x, y]) => Math.max(Math.abs(x) * 0.86, Math.abs(y)))));
  return Math.min(farthestRoad, Math.max(60, far));
}
