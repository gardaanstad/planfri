/**
 * A street's strips as OpenStreetMap tags them: its lanes each way, bus and
 * cycle lanes, parking, sidewalks and their widths, read into a
 * cross-section (`lib/street.ts`) looking along the way as it's drawn. What
 * the tags leave out is left out (a street without `sidewalk` gets none),
 * and widths not tagged are what such a strip usually is on such a street,
 * marked as estimates (`about`).
 *
 * Pure: Gatebilde (`lib/street-geometry.ts`) and a section's "Hent fra
 * OpenStreetMap" both read ways through it, and specs test it with tags
 * alone.
 */
import { type Lane, type LaneDirection, carriageCentre, kindInfo, totalWidth, turned } from "./street";

export type Tags = Record<string, string | undefined>;

/** The roads that carry lanes, by how wide one of their lanes usually is. */
const laneWidth: Record<string, number> = {
  motorway: 3.5,
  motorway_link: 3.5,
  trunk: 3.5,
  trunk_link: 3.25,
  primary: 3.25,
  primary_link: 3.25,
  secondary: 3.25,
  secondary_link: 3.0,
  tertiary: 3.0,
  tertiary_link: 3.0,
  unclassified: 2.75,
  residential: 2.75,
  living_street: 3.0,
  service: 3.0,
  busway: 3.25,
  road: 3.0,
};
/** One the tram runs in, at least: tracks side by side lie that far apart. */
const railedWidth = 3.25;
/** A driveway or an alley, its one lane driven both ways. */
const serviceWidth = 3.5;
/** The roads whose lanes are painted: past these, only where tagged. */
const painted = /^(motorway|trunk|primary|secondary|tertiary)(_link)?$|^busway$/;
/** How wide a sidewalk usually is beside such a road. */
const sidewalkWidth: Record<string, number> = {
  primary: 3,
  secondary: 3,
  tertiary: 2.5,
};
/** Ways drawn on their own as one strip: footways, cycleways, tracks. */
const strips: Record<string, number> = {
  footway: 2,
  pedestrian: 6,
  path: 1.5,
  cycleway: 2.5,
  steps: 2,
};

/** A number of metres from a tag: `7`, `7.5`, `7,5 m`. */
function readMetres(value: string | undefined) {
  if (!value) return undefined;
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*(m|meter|metres?)?\s*$/i.exec(value);
  if (!match) return undefined;
  const metres = Number(match[1].replace(",", "."));
  return metres > 0 && metres < 100 ? metres : undefined;
}
/** A strip's width as tagged, else what such a one usually is, marked as an estimate. */
const widthOr = (tagged: number | undefined, usual: number): Pick<Lane, "width" | "about"> => (tagged === undefined ? { width: usual, about: true } : { width: tagged });
const readCount = (value: string | undefined) => {
  if (!value || !/^\d+$/.test(value.trim())) return undefined;
  const count = Number(value);
  return count <= 12 ? count : undefined;
};
/** A `|`-listed lane tag, as many values as lanes; none where it doesn't fit. */
const readList = (value: string | undefined, length: number) => {
  if (!value) return undefined;
  const list = value.split("|").map((part) => part.trim());
  return list.length === length ? list : undefined;
};

const yes = (value: string | undefined) => value === "yes" || value === "true" || value === "1";

type Side = "left" | "right";
/** A side's value of `key`: `key:left`, else `key:both`, else `key`. */
function sideTag(tags: Tags, key: string, side: Side, suffix = "") {
  return tags[`${key}:${side}${suffix}`] ?? tags[`${key}:both${suffix}`] ?? (suffix ? undefined : tags[key]);
}

/** Whether a road's lanes are painted on it: a side street's rarely are. */
export function lanesPainted(tags: Tags) {
  if (tags.lane_markings) return yes(tags.lane_markings);
  if (painted.test(tags.highway ?? "")) return true;
  return tags.highway === "unclassified" && (readCount(tags.lanes) ?? 0) >= 2;
}

/** The arrows painted in each way's lanes at its end (`turn:lanes`), from the left as they're driven. */
export type Turns = { forward?: string[]; backward?: string[] };
export function turnsOf(tags: Tags): Turns | undefined {
  const oneway = onewayOf(tags);
  const read = (value: string | undefined) => {
    const lanes = value?.split("|").map((lane) => lane.trim());
    return lanes?.some((lane) => lane && lane !== "none") ? lanes : undefined;
  };
  const forward = read(tags["turn:lanes:forward"] ?? (oneway === 1 ? tags["turn:lanes"] : undefined));
  const backward = read(tags["turn:lanes:backward"] ?? (oneway === -1 ? tags["turn:lanes"] : undefined));
  return forward || backward ? { ...(forward && { forward }), ...(backward && { backward }) } : undefined;
}

/**
 * What a way's direction is: `1` drawn the way it runs, `-1` against it,
 * `0` both ways.
 */
export function onewayOf(tags: Tags): 1 | -1 | 0 {
  const oneway = tags.oneway;
  if (oneway === "-1" || oneway === "reverse") return -1;
  if (yes(oneway)) return 1;
  if (oneway === "no") return 0;
  if (tags.junction === "roundabout" || tags.junction === "circular") return 1;
  if (tags.highway === "motorway" || tags.highway === "motorway_link") return 1;
  return 0;
}

/**
 * The way's strips, left to right looking along it as drawn, and where on
 * them its line lies: OpenStreetMap draws a road along its carriageway's
 * middle. None for a way Gatebilde doesn't draw.
 */
export function osmLanes(tags: Tags): { lanes: Lane[]; centre: number } | undefined {
  const highway = tags.highway;
  if (tags.railway === "tram") {
    const dir: LaneDirection = onewayOf(tags) === 1 ? "forward" : onewayOf(tags) === -1 ? "backward" : "both";
    const across = widthOr(readMetres(tags.width), 3);
    return { lanes: [{ kind: "tram", ...across, dir }], centre: across.width / 2 };
  }
  if (!highway) return undefined;
  if (highway in strips) return stripOf(highway, tags);
  if (!(highway in laneWidth)) return undefined;
  if (onewayOf(tags) !== -1) return roadLanes(highway, tags);
  // Driven against the way it's drawn: read as its drivers see it, then turned round.
  const { lanes, centre } = roadLanes(highway, drawnRound(tags));
  return { lanes: turned(lanes), centre: totalWidth(lanes) - centre };
}

const otherSide: Record<string, string> = { left: "right", right: "left", forward: "backward", backward: "forward" };
const otherWay: Record<string, string> = { yes: "-1", "-1": "yes", reverse: "yes" };
/** A way's tags were it drawn the other way: its sides and directions changed over. Lists of lanes are the drivers' already. */
const drawnRound = (tags: Tags): Tags =>
  Object.fromEntries(
    Object.entries(tags).map(([key, value = ""]) => {
      const [name, ...parts] = key.split(":");
      const turned = [name, ...parts.map((part) => otherSide[part] ?? part)].join(":");
      if (key === "oneway" || key.endsWith(":oneway")) return [turned, otherWay[value] ?? value];
      // `sidewalk=left`; a side in the value rather than the key.
      if (key === "sidewalk" || key === "footway") return [turned, otherSide[value] ?? value];
      return [turned, value];
    }),
  );

function stripOf(highway: string, tags: Tags) {
  const across = widthOr(readMetres(tags.width), readMetres(tags.est_width) ?? strips[highway]);
  const one: Lane =
    highway === "cycleway"
      ? {
          kind: "cycleway",
          ...across,
          dir: onewayOf(tags) === 0 ? "both" : onewayOf(tags) === 1 ? "forward" : "backward",
          ...(tags.foot === "designated" && tags.segregated !== "yes" && { shared: true }),
        }
      : highway === "path" && tags.bicycle === "designated"
        ? { kind: "cycleway", ...across, dir: "both", ...(tags.foot === "designated" && tags.segregated !== "yes" && { shared: true }) }
        : { kind: highway === "pedestrian" ? "plaza" : "walk", ...across };
  return { lanes: [one], centre: across.width / 2 };
}

function roadLanes(highway: string, tags: Tags) {
  const oneway = onewayOf(tags);
  const lane = laneWidth[highway];

  // How many lanes each way, as the tags count them or as such a road has.
  const total = readCount(tags.lanes) || undefined;
  const middle = oneway ? 0 : (readCount(tags["lanes:both_ways"]) ?? 0);
  let forward = readCount(tags["lanes:forward"]);
  let backward = readCount(tags["lanes:backward"]);
  if (oneway) {
    forward = total ?? (highway.startsWith("motorway") ? 2 : 1);
    backward = 0;
  } else if (forward === undefined || backward === undefined) {
    const left = total !== undefined ? Math.max(0, total - middle) : undefined;
    if (left === undefined && highway === "service" && forward === undefined && backward === undefined) {
      forward = 0;
      backward = 0;
    } else if (left === undefined) {
      forward ??= backward === undefined ? 1 : backward;
      backward ??= forward;
    } else if (forward !== undefined) backward = Math.max(0, left - forward);
    else if (backward !== undefined) forward = Math.max(0, left - backward);
    else if (left === 1) {
      // A single lane on a two-way street: shared, both ways.
      forward = 0;
      backward = 0;
    } else {
      forward = Math.ceil(left / 2);
      backward = left - forward;
    }
  }
  const single = !oneway && forward === 0 && backward === 0 && middle === 0;

  // Each way's lanes, from the middle outward, and what each is for.
  const kindOf = (direction: "forward" | "backward", count: number) => {
    const kinds: Lane["kind"][] = Array.from({ length: count }, () => (highway === "busway" ? "bus" : "car"));
    for (const key of ["bus:lanes", "psv:lanes"]) {
      const list =
        readList(tags[`${key}:${direction}`], count) ?? (oneway && direction === "forward" ? readList(tags[key], count) : undefined);
      list?.forEach((value, index) => {
        if (value === "designated" || value === "yes") kinds[index] = "bus";
      });
    }
    return kinds;
  };
  const widthsOf = (direction: "forward" | "backward", count: number) =>
    readList(tags[`width:lanes:${direction}`], count) ??
    (oneway && direction === "forward" ? readList(tags["width:lanes"], count) : undefined);

  // `busway:right=lane`: the outermost lane that side is the bus's, added
  // where the count has none to spare.
  const busway = (side: Side) => {
    const value = sideTag(tags, "busway", side) ?? tags[`bus:${side}`] ?? tags["bus:both"];
    return value === "lane" || value === "designated";
  };

  type Run = { kinds: Lane["kind"][]; widths?: string[] };
  const forwardRun: Run = { kinds: kindOf("forward", forward ?? 0), widths: widthsOf("forward", forward ?? 0) };
  const backwardRun: Run = { kinds: kindOf("backward", backward ?? 0), widths: widthsOf("backward", backward ?? 0) };
  if (busway("right") && !forwardRun.kinds.includes("bus")) {
    if (forwardRun.kinds.length > 1 || total !== undefined) forwardRun.kinds[forwardRun.kinds.length - 1] = "bus";
    else forwardRun.kinds.push("bus");
  }
  if (!oneway && busway("left") && !backwardRun.kinds.includes("bus")) {
    if (backwardRun.kinds.length > 1 || total !== undefined) backwardRun.kinds[backwardRun.kinds.length - 1] = "bus";
    else backwardRun.kinds.push("bus");
  }

  // Where the tram runs: in each way's innermost lane, unless the tags say
  // which lanes (`embedded_rails:lanes:backward=tram|`) or which way.
  const railsIn = (direction: "forward" | "backward", count: number) => {
    const list =
      readList(tags[`embedded_rails:lanes:${direction}`], count) ??
      (oneway && direction === "forward" ? readList(tags["embedded_rails:lanes"], count) : undefined);
    if (list) return list.map((value) => value.split(";").includes("tram"));
    const own = tags[`embedded_rails:${direction}`] ?? tags.embedded_rails;
    return Array.from({ length: count }, (_, index) => own === "tram" && index === 0);
  };
  // A street for buses alone (Storgata's `bus=designated` with cars kept out).
  const closed = ["no", "private", "destination", "delivery"];
  const transitOnly =
    ([tags.bus, tags.psv].includes("designated") || [tags.bus, tags.psv].includes("yes")) &&
    [tags.motor_vehicle, tags.motorcar, tags.vehicle, tags.access].some((value) => closed.includes(value ?? ""));
  const traffic = (run: Run, dir: LaneDirection, rails: boolean[]): Lane[] =>
    run.kinds.map((kind, index) => ({
      kind: transitOnly ? "bus" : kind,
      ...widthOr(readMetres(run.widths?.[index]), rails[index] ? Math.max(lane, railedWidth) : lane),
      dir,
      ...(rails[index] && { rails: true as const }),
    }));
  const middleLanes: Lane[] = Array.from({ length: middle }, () => ({ kind: "car", width: lane, about: true, dir: "both" }));
  const sides = { left: sideLanes(tags, highway, "left", oneway), right: sideLanes(tags, highway, "right", oneway) };
  const right = traffic(forwardRun, "forward", railsIn("forward", forwardRun.kinds.length));
  const left = traffic(backwardRun, "backward", railsIn("backward", backwardRun.kinds.length));
  // Some count the cycle lane among the lanes: the outermost, too narrow for
  // a car, is it, and its width the cycle lane's.
  for (const [run, { inner }] of [[right, sides.right], [left, sides.left]] as const) {
    const [last, cycle] = [run[run.length - 1], inner[0]];
    if (run.length < 2 || !cycle?.about || last.about || last.width > 2.25) continue;
    run.pop();
    cycle.width = last.width;
    delete cycle.about;
  }
  left.reverse();
  let carriage: Lane[] = single
    ? [{ kind: transitOnly ? "bus" : "car", width: Math.max(lane, serviceWidth), about: true, dir: "both", ...(tags.embedded_rails === "tram" && { rails: true as const }) }]
    : [...left, ...middleLanes, ...right];

  // A tagged carriageway width shares out over its lanes, past the cycle
  // lanes' own.
  const width = readMetres(tags["width:carriageway"]) ?? readMetres(tags.width);
  if (width && carriage.length && !forwardRun.widths && !backwardRun.widths) {
    const cycleLanes = [...sides.left.inner, ...sides.right.inner].reduce((sum, one) => sum + one.width, 0);
    const room = width - cycleLanes;
    const now = carriage.reduce((sum, one) => sum + one.width, 0);
    // Shared evenly it's known, but for what cycle lanes no one measured take of it.
    const guessed = [...sides.left.inner, ...sides.right.inner].some((one) => one.about);
    if (room > carriage.length * 2)
      carriage = carriage.map((one) => ({ ...one, width: round((one.width * room) / now), about: guessed || undefined }));
  }

  const lanes = [...[...sides.left.outer].reverse(), ...[...sides.left.inner].reverse(), ...carriage, ...sides.right.inner, ...sides.right.outer];
  const centre = carriageCentre(lanes);
  // A motorway's shoulders, past the lanes its line runs down the middle of.
  const walked = [...sides.left.outer, ...sides.right.outer].length > 0;
  const [inner, outer] = walked ? [noShoulder, noShoulder] : oneway ? shoulders(highway, tags) : tubeEdges(highway, tags);
  const shoulder = (across: Pick<Lane, "width" | "about">): Lane[] => (across.width ? [{ kind: "shoulder", ...across }] : []);
  return { lanes: [...shoulder(inner), ...lanes, ...shoulder(outer)], centre: centre + inner.width };
}

/** How wide the shoulders of a motorway or a trunk road's carriageway usually are, on its drivers' left and right, where not tagged: a motorway's broad to stop on. */
const noShoulder = { width: 0 };
/** A tunnel with both ways in one tube has room along its walls: what N500's T9,5 leaves two lanes of 3.5 m. */
const tubeEdges = (highway: string, tags: Tags): [Pick<Lane, "width" | "about">, Pick<Lane, "width" | "about">] =>
  tags.tunnel === "yes" && /^(trunk|primary|secondary)$/.test(highway) ? [{ width: 1.25, about: true }, { width: 1.25, about: true }] : [noShoulder, noShoulder];
function shoulders(highway: string, tags: Tags): [left: Pick<Lane, "width" | "about">, right: Pick<Lane, "width" | "about">] {
  const link = highway.endsWith("_link");
  const motorway = highway.startsWith("motorway") || (yes(tags.motorroad) && highway.startsWith("trunk"));
  const trunk = highway === "trunk" && (readCount(tags.lanes) ?? 0) >= 2;
  if (!motorway && !trunk) return [noShoulder, noShoulder];
  const none = (side: Side) => tags[`shoulder:${side}`] === "no" || tags.shoulder === "no" || (tags.shoulder !== undefined && tags.shoulder !== "both" && !yes(tags.shoulder) && tags.shoulder !== side);
  const width = (side: Side) => readMetres(tags[`shoulder:${side}:width`] ?? tags["shoulder:width"]);
  return [
    none("left") ? noShoulder : widthOr(width("left"), motorway ? 0.75 : 0.5),
    none("right") ? noShoulder : widthOr(width("right"), link ? 1.5 : tags.tunnel ? 1.75 : motorway ? 2.5 : 1),
  ];
}

const round = (metres: number) => Math.round(metres * 100) / 100;

/**
 * A side's strips beside the carriageway, from it outward: cycle lanes in
 * it (`inner`), then parking, cycle tracks and the sidewalk (`outer`).
 */
function sideLanes(tags: Tags, highway: string, side: Side, oneway: 1 | -1 | 0) {
  const inner: Lane[] = [];
  const outer: Lane[] = [];
  // Which way a cycle lane on this side runs, as the road's traffic does
  // unless tagged otherwise: towards the viewer on the left of a two-way.
  const cycleDir = (): LaneDirection => {
    const own = tags[`cycleway:${side}:oneway`] ?? tags["cycleway:both:oneway"];
    if (own === "no") return "both";
    if (own === "-1") return "backward";
    if (own === "yes") return "forward";
    if (oneway) return side === "left" && tags["oneway:bicycle"] === "no" ? "backward" : "forward";
    return side === "left" ? "backward" : "forward";
  };
  let cycle = sideTag(tags, "cycleway", side);
  // Old tagging: `cycleway=opposite_lane` on a one-way is a lane against it, on the left.
  if (tags.cycleway?.startsWith("opposite") && !tags[`cycleway:${side}`] && !tags["cycleway:both"])
    cycle = side === "left" ? tags.cycleway.replace("opposite_", "") : undefined;
  // A plain `cycleway=lane` on a one-way street is its right side's.
  if (oneway && tags.cycleway && !tags[`cycleway:${side}`] && !tags["cycleway:both"] && side === "left" && !tags.cycleway.startsWith("opposite"))
    cycle = undefined;
  const cycleWidth = readMetres(tags[`cycleway:${side}:width`] ?? tags["cycleway:both:width"]);
  if (cycle === "lane" || cycle === "opposite_lane")
    inner.push({ kind: "cycle", ...widthOr(cycleWidth, kindInfo.cycle.width), dir: cycleDir() });
  const track = cycle === "track" || cycle === "opposite_track";

  const parking = parkingOf(tags, side);
  if (parking) outer.push(parking);
  if (track) {
    const dir = cycleDir();
    outer.push({ kind: "cycleway", ...widthOr(cycleWidth, dir === "both" ? 3 : 2), dir });
  }
  const sidewalk = sidewalkOn(tags, side);
  if (sidewalk) {
    const tagged = readMetres(tags[`sidewalk:${side}:width`] ?? tags["sidewalk:both:width"] ?? tags["sidewalk:width"]);
    outer.push({ kind: "walk", ...widthOr(tagged, sidewalkWidth[highway] ?? 2) });
  }
  return { inner, outer };
}

function sidewalkOn(tags: Tags, side: Side) {
  const own = tags[`sidewalk:${side}`] ?? tags["sidewalk:both"];
  if (own) return own === "yes";
  const sidewalk = tags.sidewalk ?? tags.footway;
  return sidewalk === "both" || sidewalk === "yes" || sidewalk === side;
}

const parkingWidth = { parallel: 2, diagonal: 4.5, perpendicular: 5 } as const;
function parkingOf(tags: Tags, side: Side): Lane | undefined {
  // Today's tagging: where it is (`parking:right=lane`) and how it lies.
  const place = sideTag(tags, "parking", side);
  if (place && ["lane", "street_side", "on_kerb", "half_on_kerb", "shoulder"].includes(place)) {
    const orientation = sideTag(tags, "parking", side, ":orientation") as keyof typeof parkingWidth | undefined;
    const width = parkingWidth[orientation ?? "parallel"] ?? 2;
    return { kind: "parking", width: place === "half_on_kerb" ? width / 2 : width, about: true };
  }
  // The old: `parking:lane:right=parallel`.
  const old = tags[`parking:lane:${side}`] ?? tags["parking:lane:both"];
  if (old && old in parkingWidth) return { kind: "parking", width: parkingWidth[old as keyof typeof parkingWidth], about: true };
  if (old === "marked" || old === "yes" || place === "yes") return { kind: "parking", width: 2, about: true };
  return undefined;
}

/** The tags read here or in `lib/street-geometry.ts`; the server keeps only these. */
const laneTagKeys = [
  /^highway$/,
  /^railway$/,
  /^name$/,
  /^ref$/,
  /^area$/,
  /^oneway(:bicycle)?$/,
  /^junction$/,
  /^lanes(:.*)?$/,
  /^lane_markings$/,
  /^(bus|psv)(:lanes.*)?$/,
  /^busway(:.*)?$/,
  /^width(:.*)?$/,
  /^est_width$/,
  /^cycleway(:.*)?$/,
  /^sidewalk(:.*)?$/,
  /^footway$/,
  /^parking(:.*)?$/,
  /^embedded(_rails.*)?$/,
  /^foot$/,
  /^bicycle$/,
  /^(motor_vehicle|motorcar|vehicle|access)$/,
  /^crossing(:signals)?$/,
  /^covered$/,
  /^motorroad$/,
  /^shoulder(:.*)?$/,
  /^(tunnel|bridge):name$/,
  /^segregated$/,
  /^layer$/,
  /^bridge$/,
  /^tunnel$/,
  /^turn:lanes(:.*)?$/,
];
export const keepsTag = (key: string) => laneTagKeys.some((pattern) => pattern.test(key));
