/**
 * A map drawing written as a recipe, which is how agents draw: they read and
 * name well, and place badly, so a place is said by what it's beside rather
 * than by a coordinate, and is worked out here from the project's line, its
 * sections, today's streets and the plan drawings put on the map. What comes
 * out is the plain elements `readDrawing` takes (research-drawing.ts), which is
 * what's sent. `.agents/skills/research/map-drawing.md` is the guide to it.
 *
 * **Places**: `[lat, lng]`; the name of one of the recipe's `places`; or
 *
 * - `{ "on": line, "along": how far }`, a line being `"line"` (the
 *   project's), a road drawn here by its `as` or `id`, or one of today's
 *   streets by its name, number or way (`"w123"`);
 * - `{ "cross": [line, line] }`, where two meet, the one `near` a place;
 * - `{ "from": place }`;
 * - `{ "plan": name, "px": [x, y] }`, a spot on one of the recipe's `plans`;
 *
 * each with any of `right`, `ahead` (as the line heads, or `bearing`),
 * `north` and `east` in metres. `right` is also `"kerb"`, `"edge"` or
 * `"strip 3"`, less or more some metres (`"kerb +1.5"`), and `"-kerb"` on the
 * left.
 *
 * **How far along**: metres, `"40 %"`, `"0.35 km"`, `"start"`, `"end"`, a line that
 * crosses it (`"Markveien"`, `"Markveien -20"`), or a place, by the nearest.
 *
 * **Paths**: a list of places, stretches of a line (`{ "follow", "from",
 * "to", "right" }`), and `{ "ahead": 50 }` and `{ "turn": 90, "radius": 40 }`
 * on from the place before. Pure.
 */
import type { Point, Status } from "../data";
import { inNorway } from "../geometry";
import { type Raw, drawingStep, idOf, isObject, letters, readDrawing, slugged, stripsOf, writeDrawing } from "../research-drawing";
import { writeStrip } from "../research-sections";
import type { CrossSection, Lane, LaneKind } from "../street";
import { type StreetLine, isCrossing } from "../street-geometry";
import { type GroundLine, type W, bearingOf, bearingsApart, denser, heading, lengthOf, nearest, placeAt, rightOf } from "../street-line";
import type { StreetWay } from "../street-tiles";
import { curvedThrough } from "./edit";
import { edgesOf } from "./lines";
import { type Beside, comingRoads, thinned } from "./from-osm";
import { drawingFrom } from "./from-sections";
import { beside, between, crossingOf, groundAt, moved, runOf, segmentsMeet, stretchOf, wayOf } from "./ground";
import { type DrawnRoad, type MapDrawing, type RoadKind, isPaved, lineInfo, mostPoints, oneWayOf, placeKey, placeOf, roadKinds, samePlace, thingInfo, usualLanes, withSections } from "./model";
import { type StampArm, type StampKind, type Stamped, armOut, bay, builtOut, crossroads, headingRound, interchange, interchangeKinds, laidIn, metAt, parkingBays, ramp, roundabout, square, stampNames, stampParts, stopAt, treeRows } from "./stamps";
import { type StripAt, type Track, chained, drawnTrack, edgeOf, flipped, lineTrack, roadTrack, streetTracks } from "./tracks";

export type RecipeContext = {
  /** The project's line; its first point for one that has none. */
  line: readonly Point[];
  status?: Status;
  sections?: readonly CrossSection[];
  had?: MapDrawing;
  /** Today's streets round it. */
  streets?: readonly StreetLine[];
  /** Its plan drawings put on the map: where a spot in their pixels lies. */
  plans?: Record<string, (px: [number, number]) => Point>;
  /** The roads OpenStreetMap has as coming there, for `"start": "osm"`, and the day they were read. */
  coming?: readonly StreetWay[];
  /** The other projects' lines there, whose roads are left to them. */
  beside?: readonly Beside[];
  day?: string;
};
export type Resolved = {
  drawing?: MapDrawing;
  /** What's to be sent: the plain elements, those new and changed alone. */
  step: Raw;
  warnings: string[];
  /** What was made of it that an agent should know: which streets a road meets, where a place came out. */
  said: string[];
  /** The ids of what the recipe made or changed. */
  made: Set<string>;
  /** The places it named, where they came out. */
  places: { name: string; at: Point }[];
};

/** A place worked out: where it is, the way it heads there if it's on a line, and the drawn road it's a point of. */
type Spot = { at: W; dir?: W; track?: Track; along?: number; joins?: string };
class Wrong extends Error {}
const wrong = (what: string): never => {
  throw new Wrong(what);
};
const list = (all: Iterable<string>, most = 14) => {
  const names = [...new Set(all)];
  return names.slice(0, most).join(", ") + (names.length > most ? " …" : "");
};
const asked = (value: unknown) => {
  const text = JSON.stringify(value) ?? "ingenting";
  return text.length > 90 ? `${text.slice(0, 90)}…` : text;
};
const compass: Record<string, number> = { north: 0, nord: 0, northeast: 45, nordøst: 45, east: 90, øst: 90, southeast: 135, sørøst: 135, south: 180, sør: 180, southwest: 225, sørvest: 225, west: 270, vest: 270, northwest: 315, nordvest: 315 };
const numeric = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const match = typeof value === "string" && /^([+-−]?\s*\d+(?:[.,]\d+)?)\s*m?$/.exec(value.trim());
  return match ? Number(match[1].replace(/\s/g, "").replace("−", "-").replace(",", ".")) : undefined;
};
const metres = (item: Raw, key: string, or = 0): number => (item[key] === undefined ? or : (numeric(item[key]) ?? wrong(`"${key}" er meter, ikke ${asked(item[key])}`)));

/** How near a street of today's a drawn one passes to meet it where that ends or bends, in metres, and over how many it's led there. */
const [seats, seating] = [2.5, 25];
/** How near each other two lines come where they meet without crossing, in metres. */
const nearly = 14;

export function drawRecipe(value: unknown, context: RecipeContext): Resolved {
  const { line, sections = [], had, streets = [], plans = {}, status = "planned" } = context;
  const warnings: string[] = [];
  const said: string[] = [];
  const nothing: Resolved = { drawing: had, step: {}, warnings, said, made: new Set(), places: [] };
  if (value === null || !isObject(value)) {
    if (value !== null) warnings.push(`"mapDrawing" er et objekt med roads, areas, lines, things, stamps, places, views, gone og remove`);
    return value === null ? { ...nothing, drawing: undefined } : nothing;
  }
  const raw = value;
  const ground = groundAt(line[0] ?? placesOf(raw)[0] ?? [60, 10]);
  /** Runs what reads one item, and tells what's wrong with it. */
  const tell = <T>(of: string, read: () => T): T | undefined => {
    try {
      return read();
    } catch (error) {
      if (!(error instanceof Wrong)) throw error;
      warnings.push(`${of}: ${error.message}`);
      return undefined;
    }
  };
  const items = (key: string): Raw[] => {
    if (raw[key] === undefined) return [];
    if (!Array.isArray(raw[key])) warnings.push(`"${key}" er en liste`);
    return (Array.isArray(raw[key]) ? (raw[key] as unknown[]) : []).filter(isObject);
  };
  for (const key of Object.keys(raw)) if (!recipeKeys.includes(key)) warnings.push(`Ukjent nøkkel "${key}"; en karttegning har ${recipeKeys.join(", ")}`);

  // What it's drawn over: what the project has, or what OpenStreetMap or its sections say to start with.
  let base: MapDrawing | undefined = Array.isArray(raw.remove) && raw.remove.includes("*") ? undefined : had;
  if (raw.start !== undefined) {
    const fromOsm = raw.start === "osm" || raw.start === "osm-all";
    const coming = fromOsm ? comingRoads(context.coming ?? [], line, status, context.day ?? "", raw.start === "osm" ? context.beside : []) : undefined;
    const started = coming ? coming.drawing : raw.start === "sections" ? drawingFrom(line, sections) : undefined;
    for (const { title, roads } of coming?.left ?? []) said.push(`${roads.length} of the roads there run along «${title}» and are left to it ("start": "osm-all" takes them too)`);
    if (!fromOsm && raw.start !== "sections") warnings.push(`"start" er "osm" (det OpenStreetMap har under bygging), "osm-all" (også det som hører til prosjektene ved siden av) eller "sections" (gatesnittene)`);
    else if (!started) warnings.push(fromOsm ? "OpenStreetMap har ingen vei under bygging eller planlagt langs prosjektets linje" : "Prosjektet har ingen planlagte gatesnitt å begynne med");
    // The same roads get the same ids each time it's read.
    else base = { ...base, ...started, roads: [...(base?.roads ?? []).filter(({ id }) => !started.roads.some((road) => markOf("r", road.line) === id)), ...started.roads.map((road) => ({ ...road, id: markOf("r", road.line) }))] };
  }

  // -------------------------------------------------------------------- lines
  const projectLine = line.length > 1 ? lineTrack(ground, line, sections) : undefined;
  const roadItems = new Map<string, Raw>();
  /** The roads there are as they're written: one said again just so is left as it lies. */
  const standing = new Map(((writeDrawing(base)?.roads ?? []) as Raw[]).map((road) => [road.id as string, road]));
  const namedRoads = new Set<string>();
  for (const [i, item] of items("roads").entries()) {
    const name = String(item.id ?? item.as ?? "");
    if (!name) warnings.push(`Vei ${i + 1} trenger "as": et navn den går under i oppskriften`);
    else if (namedRoads.has(idOf("r", name))) warnings.push(`To veier heter «${name}»; gi hver sin "as"`);
    else {
      const id = idOf("r", name);
      namedRoads.add(id);
      const was = standing.get(id);
      const own = was ? Object.fromEntries(Object.entries(item).filter(([key, value]) => key === "id" || key === "as" || JSON.stringify(value) !== JSON.stringify(was[key]))) : item;
      if (!was || Object.keys(own).some((key) => key !== "id" && key !== "as")) roadItems.set(id, own);
    }
  }
  /** Roads worked out, whole: cut where they change after. */
  const traced = new Map<string, Track | undefined>();
  const tracing = new Set<string>();
  /** Points a road must have, for what's placed on it to meet it. */
  const joins: { road: string; at: W }[] = [];
  const streetsNamed = new Map<string, Track[]>();
  const named = (name: string): Track[] => {
    if (!streetsNamed.has(name)) streetsNamed.set(name, streetTracks(ground, streets, name));
    return streetsNamed.get(name)!;
  };

  function roadNamed(name: string): Track | undefined {
    const id = idOf("r", name);
    if (roadItems.has(id)) return trace(id);
    const there = base?.roads.find((road) => road.id === id) ?? base?.roads.find((road) => road.name === name);
    return there && drawnTrack(ground, name, there);
  }
  /** The lines a name may mean, the likeliest first. */
  function tracks(name: unknown, not?: Track): Track[] {
    if (typeof name !== "string" || !name.trim()) return wrong(`${asked(name)} er ikke navnet på en linje: "line", en vei i oppskriften eller en gate i dag`);
    if (/^(line|linja|linjen)$/i.test(name.trim())) return projectLine ? [projectLine] : wrong(`prosjektet er ikke tegnet som en linje`);
    // One of a street's own name is, in what it's said by itself, today's street.
    const own = idOf("r", name);
    const found = named(name);
    if (!found.length || !(tracing.has(own) || not?.road === own)) {
      const road = roadNamed(name);
      if (road) return [road];
    }
    if (found.length) return found;
    const about = [...roadItems.values()].map((item) => String(item.as ?? item.id)).concat((base?.roads ?? []).map(({ id }) => id));
    return wrong(`fant ingen linje «${name}». Tegnede veier: ${list(about) || "ingen"}. Gater i dag her: ${list(streets.filter(({ road }) => road).map(({ tags, id }) => tags.name ?? tags.ref ?? `w${id}`), 30) || "ingen lest"}`);
  }
  /** The one of them nearest a place. */
  const nearestOf = (all: readonly Track[], at?: W) => (at && all.length > 1 ? [...all].sort((a, b) => nearest(a.run, at).distance - nearest(b.run, at).distance)[0] : all[0]);

  /** The strips a road has before it's drawn: its own, its section's, those it had, or the usual. */
  function lanesFor(id: string, item: Raw, points: readonly W[]): { lanes: Lane[]; section?: string } {
    const own = item.strips === undefined ? undefined : stripsOf(item.strips, (what) => warnings.push(`Veien «${id}»: ${what}`));
    if (own) return { lanes: own };
    const was = base?.roads.find((road) => road.id === id);
    const name = item.section === undefined ? was?.section : item.section;
    const section = typeof name === "string" ? sections.find((one) => one.id === name || one.name?.toLocaleLowerCase("nb") === name.toLocaleLowerCase("nb")) : undefined;
    if (typeof item.section === "string" && !section) wrong(`fant ikke gatesnittet «${item.section}»; prosjektet har ${list(sections.map(({ id, name }) => (name ? `«${name}»` : id))) || "ingen"}`);
    const usual = was?.lanes ?? usualLanes(kindFor(item, was) ?? "street", item.ramp === true);
    if (!section || points.length < 2) return { lanes: usual };
    const [road] = withSections({ roads: [{ id, kind: "street", line: points.map(ground.from), lanes: usual, section: section.id, level: levelOf(item, was), ...(item.tunnel ? { tunnel: item.tunnel === "box" ? "box" : "bore" } : {}) }] }, sections).roads;
    return { lanes: road.lanes, section: section.id };
  }
  /** A road as it's laid out: what it is all along, and what it is where it changes. */
  type LaidOut = { plain: DrawnRoad; run: GroundLine; stops: number[]; at: (along: number) => DrawnRoad; meets: string[] };
  const laidOut = new Map<string, LaidOut>();
  /** Places on it read off a plan or given: where its middle runs, whatever its strips do there. */
  const readAt = new Map<string, W[]>();
  function trace(id: string): Track | undefined {
    if (traced.has(id)) return traced.get(id);
    const item = roadItems.get(id)!;
    if (tracing.has(id)) wrong(`«${id}» er sagt ut fra seg selv, gjennom de andre veiene`);
    tracing.add(id);
    try {
      const was = base?.roads.find((road) => road.id === id);
      const points = item.left !== undefined || item.right !== undefined ? undefined : item.path === undefined ? was?.line.map(ground.to) : pathOf(item.path, { curve: item.curve === true, ramp: item.ramp === true ? id : undefined, id });
      const kerbs = points ? undefined : betweenKerbs(id, item);
      const middle = points ?? kerbs?.points ?? wrong(`mangler "path"`);
      const { lanes, section } = kerbs?.lanes ? { lanes: kerbs.lanes, section: undefined } : lanesFor(id, item, middle);
      const tunnel = item.tunnel === true ? "bore" : (item.tunnel ?? was?.tunnel);
      const plain: DrawnRoad = {
        id,
        ...((item.name ?? was?.name) ? { name: String(item.name ?? was?.name) } : {}),
        kind: kindFor(item, was) ?? (section && lanes.some(({ kind }) => kind === "shoulder") ? "main" : "street"),
        ...((item.ramp ?? was?.ramp) && { ramp: true }),
        line: [],
        lanes,
        ...(section && { section }),
        level: levelOf(item, was),
        ...(tunnel ? { tunnel: tunnel as DrawnRoad["tunnel"] } : {}),
      };
      // Its changes are said along it as it runs without them.
      const first = roadTrack(id, middle, lanes, plain.level, id);
      traced.set(id, first);
      const changes = changesOf(id, item, plain, first);
      const { at, stops, shift } = changing(plain, changes, lengthOf(first.run));
      const dense = runOf(denser(first.run, stops.flatMap((stop) => Array.from({ length: 13 }, (_, i) => stop + (i - 6) * 5)).filter((along) => shift(along) || shift(along + 5) || shift(along - 5))).points);
      const bent = changes.some(({ shifts }) => shifts) ? runOf(beside(dense, shift)) : first.run;
      const onBent = (along: number) => nearest(bent, placeAt(first.run, along).at).along;
      // It's met by today's streets where it runs on the ground, but for a motorway or a ramp.
      const meets: string[] = [];
      const given = Array.isArray(item.path) && item.path.every((one) => inNorway(one)) && !item.curve;
      const streeted = plain.kind !== "motorway" && !plain.ramp && (item.path !== undefined || Boolean(kerbs)) && !given;
      const back = (along: number) => nearest(first.run, placeAt(bent, along).at).along;
      const run = streeted ? runOf(seatedOn(bent.points, (along) => at(back(along)).level === 0 && !at(back(along)).tunnel, meets)) : bent;
      const spots = stops.map((along) => nearest(run, placeAt(bent, onBent(along)).at).along);
      const own = (along: number) => at(nearest(first.run, placeAt(run, along).at).along);
      laidOut.set(id, { plain, run, stops: spots, at: own, meets });
      traced.set(id, {
        ...roadTrack(id, run.points, lanes, plain.level, id),
        ...(changes.length && { strips: (along: number) => roadTrack(id, run.points, own(along).lanes, 0, id).strips(along) }),
      });
      return traced.get(id);
    } catch (error) {
      traced.delete(id);
      throw error;
    } finally {
      tracing.delete(id);
    }
  }
  /** One of a road's changes: from where to where, what it is there, how far its strips take to change, and how far aside its middle goes for an edge to stay where it was. */
  type Change = { from: number; to: number; over: Partial<DrawnRoad>; taper?: number; keep?: Kept; shifts: boolean };
  function changesOf(id: string, item: Raw, plain: DrawnRoad, track: Track): Change[] {
    return (Array.isArray(item.changes) ? item.changes : []).filter(isObject).map((change) => {
      const from = alongOf(change.at ?? change.from ?? "start", [track])[1];
      const to = change.to === undefined ? lengthOf(track.run) : alongOf(change.to, [track])[1];
      if (to - from < 0.5) wrong(`en endring går fra ${Math.round(from)} til ${Math.round(to)} m, bakover langs veien`);
      const rest = Object.fromEntries(Object.entries(change).filter(([key]) => !["at", "from", "to"].includes(key)));
      for (const key of Object.keys(rest)) if (!changeKeys.includes(key)) wrong(`en endring kan ikke ha "${key}"; den har from, to, ${changeKeys.join(", ")}`);
      if (change.keep !== undefined && !["left", "right", "middle"].includes(String(change.keep))) wrong(`"keep" er kanten som ligger fast: "left", "right" eller "middle"`);
      const level = change.level ?? (change.tunnel ? -1 : undefined);
      const strips = change.strips || change.section ? lanesFor(id, rest, track.run.points) : undefined;
      // Where its path was read off a plan by there, that's where the middle is.
      const read = (readAt.get(id) ?? []).some((at) => {
        const { along } = nearest(track.run, at);
        return along > from - blend && along < to + blend && along > 1 && along < lengthOf(track.run) - 1;
      });
      const keep = (change.keep as Kept | undefined) ?? (strips && !read ? keptIn(plain.lanes, strips.lanes) : "middle");
      const shifts = Boolean(strips) && Math.abs(asideFor(plain.lanes, strips!.lanes, keep)) > 0.05;
      const taper = change.over === undefined ? (shifts ? 2 * blend : undefined) : metres(change, "over");
      return {
        from,
        to,
        ...(taper && { taper: Math.min(taper, (to - from) / 2) }),
        keep,
        shifts,
        over: { ...(strips && { lanes: strips.lanes, section: strips.section }), ...(level !== undefined && { level: levelOf({ level }) }), ...(change.tunnel !== undefined && { tunnel: change.tunnel === true ? "bore" : change.tunnel || undefined }), ...(change.kind ? { kind: kindFor(change) } : {}), ...(change.name ? { name: String(change.name) } : {}) } as Partial<DrawnRoad>,
      };
    });
  }
  /** What a road is at a distance along it, where that changes, and how far aside its middle goes. */
  function changing(plain: DrawnRoad, changes: readonly Change[], length: number) {
    const [starts, ends] = [(change: Change) => change.from < 0.5, (change: Change) => change.to > length - 0.5];
    /** Where along a change its strips are another row: a few times, for what's new to come in little by little and the edge that's kept to lie still. */
    const steps = ({ taper = 0 }: Change) => {
      const count = !taper ? 0 : taper < 18 ? Math.max(1, Math.floor(taper / 6)) : Math.max(3, Math.round(taper / 20));
      return Array.from({ length: count }, (_, i) => (taper * (i + 0.5)) / count);
    };
    /** How far a change has come there, 0 to 1. */
    const share = (change: Change, along: number) => {
      const own = steps(change);
      if (!own.length) return 1;
      const passed = (by: number) => own.filter((step) => by >= step).length / own.length;
      return Math.min(starts(change) ? 1 : passed(along - change.from), ends(change) ? 1 : passed(change.to - along));
    };
    const inside = ({ from, to }: Change, along: number) => along >= from && along < to;
    const at = (along: number): DrawnRoad =>
      changes.reduce((road, change) => {
        if (!inside(change, along)) return road;
        const [{ lanes, section, ...rest }, part] = [change.over, share(change, along)];
        return { ...road, ...rest, ...(lanes && part > 0 && { lanes: part < 1 ? lanesBetween(plain.lanes, lanes, part) : lanes, section: part < 1 ? undefined : section }) };
      }, plain);
    const stops = [...new Set(changes.flatMap((change) => {
      const { from, to } = change;
      const own = steps(change);
      const others = Object.keys(change.over).some((key) => key !== "lanes" && key !== "section");
      return [...(own.length && !others ? [] : [from, to]), ...own.flatMap((by) => [...(starts(change) ? [] : [from + by]), ...(ends(change) ? [] : [to - by])])];
    }))].filter((along) => along > 0.5 && along < length - 0.5).sort((a, b) => a - b);
    // Each piece as far aside as keeps its edge, led over from one to the next as the streets lead the kerbs.
    const edges = [0, ...stops, length];
    const aside = edges.slice(1).map((to, i) => {
      const middle = (edges[i] + to) / 2;
      const change = changes.findLast((one) => one.shifts && inside(one, middle));
      return change ? asideFor(plain.lanes, at(middle).lanes, change.keep ?? "middle") : 0;
    });
    const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
    const shift = (along: number) =>
      stops.reduce((sum, stop, i) => {
        const lead = Math.min(blend, (stop - edges[i]) / 2, (edges[i + 2] - stop) / 2);
        return sum + (aside[i + 1] - aside[i]) * ease((along - stop + lead) / (2 * lead));
      }, aside[0]);
    return { at, stops, shift };
  }
  /** A road between its kerbs: its middle, and with both of them its strips as broad as there's room for. */
  function betweenKerbs(id: string, item: Raw): { points: W[]; lanes?: Lane[] } | undefined {
    if (item.left === undefined && item.right === undefined) return undefined;
    if (item.path !== undefined) wrong(`si "path", eller kantene "left" og "right", ikke begge deler`);
    const [left, right] = (["left", "right"] as const).map((side) => (item[side] === undefined ? undefined : runOf(pathOf(item[side], { curve: item.curve === true, id }))));
    const some = left ?? right!;
    // A strip marked * is the one that gives: "car 3.5 forward *".
    const given: number[] = [];
    const strips = Array.isArray(item.strips) ? item.strips.map((strip, i) => (typeof strip === "string" && /\*\s*$/.test(strip) ? (given.push(i), strip.replace(/\*\s*$/, "").trim()) : strip)) : undefined;
    const { lanes } = lanesFor(id, strips ? { ...item, strips } : item, some.points);
    const carriage = (of: readonly Lane[]) => {
      const placed = roadTrack("", some.points, of, 0, id).strips(0)!;
      return edgeOf(placed, "kerb");
    };
    if (!left || !right) return { points: beside(some, () => -carriage(lanes)[left ? 0 : 1]), ...(given.length && { lanes }) };
    const dense = runOf(denser(left, Array.from({ length: Math.floor(lengthOf(left) / 10) }, (_, i) => (i + 1) * 10)).points);
    const across = dense.points.map((at) => nearest(right, at)).filter(({ beyond }) => beyond < 1).map(({ distance }) => distance).sort((a, b) => a - b);
    const room = across[across.length >> 1] ?? wrong(`"left" og "right" ligger ikke ved siden av hverandre`);
    if (across[across.length - 1] - across[0] > 0.8) said.push(`${id} is ${across[0].toFixed(1)}–${across[across.length - 1].toFixed(1)} m between its kerbs, drawn as ${room.toFixed(1)}: "changes" for the stretch that's broader`);
    const [from, to] = carriage(lanes);
    const widest = Math.max(...lanes.map(({ kind, width }) => (kind === "car" || kind === "bus" ? width : 0)));
    const gives = given.length ? given : lanes.flatMap(({ kind, width }, i) => ((kind === "car" || kind === "bus") && width > widest - 0.05 ? [i] : []));
    const slack = (room - (to - from)) / Math.max(1, gives.length);
    const fitted = lanes.map((lane, i) => (gives.includes(i) ? { ...lane, width: Math.round((lane.width + slack) * 100) / 100, about: true as const } : lane));
    if (fitted.some(({ width }) => width < 0.3)) wrong(`det er ${room.toFixed(1)} m mellom kantene, og feltene tar ${(to - from).toFixed(1)}`);
    const edge = carriage(fitted);
    return { points: beside(dense, () => -edge[0]), lanes: fitted };
  }

  // ------------------------------------------------------------------- places
  const placeItems = isObject(raw.places) ? raw.places : {};
  const placed = new Map<string, Spot>();
  const placing = new Set<string>();
  function place(of: unknown): Spot {
    if (typeof of === "string") {
      if (placed.has(of)) return placed.get(of)!;
      if (placeItems[of] === undefined) return wrong(`fant ikke stedet «${of}» i "places"${Object.keys(placeItems).length ? ` (${list(Object.keys(placeItems))})` : ""}. Et sted er [lat, lng], { "on": …, "along": … }, { "cross": […, …] } eller { "from": … }`);
      if (placing.has(of)) wrong(`stedet «${of}» er sagt ut fra seg selv`);
      placing.add(of);
      try {
        placed.set(of, place(placeItems[of]));
      } finally {
        placing.delete(of);
      }
      return placed.get(of)!;
    }
    if (inNorway(of)) return { at: ground.to(of) };
    if (Array.isArray(of)) return wrong(`${asked(of)} er ikke et punkt i Norge, [lat, lng]`);
    if (!isObject(of)) return wrong(`${asked(of)} er ikke et sted`);
    let spot: Spot;
    if (of.on !== undefined) {
      const all = tracks(of.on);
      const near = of.near === undefined ? undefined : place(of.near).at;
      const track = nearestOf(all, near ?? (isObject(of.along) || Array.isArray(of.along) ? placeIn(of.along) : undefined));
      if (of.along === undefined) wrong(`{ "on": ${asked(of.on)} } trenger "along": hvor langs den`);
      const [on, along] = alongOf(of.along, all.length > 1 && !near ? all : [track]);
      const { at, dir } = placeAt(on.run, along);
      spot = { ...seated(on, at), dir, track: on, along };
    } else if (of.cross !== undefined) {
      const two = Array.isArray(of.cross) && of.cross.length === 2 ? of.cross : wrong(`"cross" er to linjer: ["Markveien", "Grüners gate"]`);
      const near = of.near === undefined ? undefined : place(of.near).at;
      const [first, second] = two.map((name) => tracks(name));
      const met = meetingOf(first, second, near);
      if (!met) return wrong(`${asked(two[0])} og ${asked(two[1])} møtes ikke her`);
      const { along } = nearest(met.track.run, met.at);
      spot = { ...seated(met.track, met.at, met.other), dir: placeAt(met.track.run, along).dir, track: met.track, along };
    } else if (of.plan !== undefined) {
      const known = plans[String(of.plan)] ?? wrong(`fant ikke plantegningen «${String(of.plan)}» i "plans"${Object.keys(plans).length ? ` (${list(Object.keys(plans))})` : ""}`);
      const px = Array.isArray(of.px) && of.px.length === 2 && of.px.every((one) => typeof one === "number") ? (of.px as [number, number]) : wrong(`"px" er et sted på tegningen: [x, y]`);
      spot = { at: ground.to(known(px)) };
    } else if (of.from !== undefined || of.at !== undefined) spot = { ...place(of.from ?? of.at) };
    else return wrong(`${asked(of)} mangler "on", "cross", "from" eller "plan"`);

    if (!["right", "ahead", "north", "east", "metres"].some((key) => of[key] !== undefined)) return of.bearing === undefined ? spot : { ...spot, dir: wayOf(bearing(of.bearing, spot)) };
    const dir = of.bearing === undefined ? spot.dir : wayOf(bearing(of.bearing, spot));
    const [ahead, north, east] = [metres(of, "ahead") + metres(of, "metres"), metres(of, "north"), metres(of, "east")];
    const right = of.right === undefined ? 0 : offsetOf(of.right, spot.track, spot.along);
    if ((ahead || right) && !dir) wrong(`"ahead" og "right" trenger en retning: et sted på en linje, eller "bearing"`);
    let at = spot.at;
    // On along the line itself where it's on one, round its bends.
    if (ahead && of.bearing === undefined && spot.track && spot.along !== undefined && spot.along + ahead >= 0 && spot.along + ahead <= lengthOf(spot.track.run)) {
      const on = placeAt(spot.track.run, spot.along + ahead);
      spot = { ...spot, dir: on.dir, along: spot.along + ahead };
      at = moved(on.at, rightOf(on.dir), right);
    } else if (dir) at = moved(moved(at, dir, ahead), rightOf(dir), right);
    const still = !right && !north && !east && of.bearing === undefined;
    return { at: [at[0] + east, at[1] - north], ...((spot.dir ?? dir) && { dir: of.bearing === undefined ? (spot.dir ?? dir) : dir }), track: spot.track, along: spot.along, ...(still && spot.track?.road && { joins: spot.track.road }) };
  }
  const placeIn = (of: unknown) => {
    const inner = isObject(of) && of.at !== undefined && of.plus !== undefined ? of.at : of;
    return typeof inner === "string" ? undefined : place(inner).at;
  };
  /** A place on a line: one of its own points where that's as good, which others may meet it in. */
  function seated(track: Track, at: W, other?: Track): Spot {
    const near = [...track.run.points, ...(other?.run.points ?? [])].filter((one) => between(one, at) < (track.street || other?.street ? 0.6 : 0.15)).sort((a, b) => between(a, at) - between(b, at));
    // One both have before one that's only the one's.
    const both = near.find((one) => track.run.points.some((p) => between(p, one) < 0.05) && other?.run.points.some((p) => between(p, one) < 0.05));
    return { at: both ?? near[0] ?? at, ...(track.road && { joins: track.road }) };
  }
  /** Where any two of some lines meet: nearest a place, else nearest the project's line. */
  function meetingOf(first: readonly Track[], second: readonly Track[], near?: W) {
    const all = first.flatMap((track) => second.flatMap((other) => {
      const at = track === other ? undefined : crossingOf(track.run, other.run, nearly, near ?? projectLine?.run.points[Math.floor(projectLine.run.points.length / 2)]);
      return at ? [{ at, track, other }] : [];
    }));
    const off = ({ at }: { at: W }) => (near ? between(at, near) : projectLine ? nearest(projectLine.run, at).distance : 0);
    return all.sort((a, b) => off(a) - off(b))[0];
  }
  function bearing(of: unknown, spot?: Spot): number {
    const plain = numeric(of) ?? (typeof of === "string" ? compass[of.trim().toLocaleLowerCase("nb").replace(/[\s-]/g, "")] : undefined);
    if (plain !== undefined) return ((plain % 360) + 360) % 360;
    if (isObject(of) && of.toward !== undefined && spot) return bearingOf(heading(spot.at, place(of.toward).at));
    return wrong(`${asked(of)} er ingen retning: grader fra nord, en himmelretning, eller { "toward": sted }`);
  }
  /** How far right of a line: in metres, or by its strips. */
  function offsetOf(of: unknown, track?: Track, along = 0): number {
    const plain = numeric(of);
    if (plain !== undefined) return plain;
    const match = typeof of === "string" ? /^(-)?\s*(kerb|edge|strip\s*(\d+))\s*([+-]\s*\d+(?:[.,]\d+)?)?\s*m?$/i.exec(of.trim().replace("−", "-")) : null;
    if (!match) return wrong(`"right" er meter, "kerb", "edge" eller "strip 3", gjerne med +1.5, og "-kerb" til venstre; ikke ${asked(of)}`);
    const strips = track?.strips(along) ?? wrong(`"${of}" trenger en linje med kjente felt; si det i meter`);
    const more = match[4] ? Number(match[4].replace(/\s/g, "").replace(",", ".")) : 0;
    if (match[3]) {
      const strip = strips[Number(match[3]) - 1] ?? wrong(`linjen har ${strips.length} felt der: ${strips.map(({ lane }, i) => `${i + 1} ${lane.kind}`).join(", ")}`);
      return (strip.from + strip.to) / 2 + more;
    }
    const [left, right] = edgeOf(strips, match[2].toLowerCase() as "kerb" | "edge");
    return match[1] ? left - more : right + more;
  }
  /** How far along a line, and on which of several of the same name. */
  function alongOf(of: unknown, all: readonly Track[]): [Track, number] {
    const [track] = all;
    const length = lengthOf(track.run);
    const by = (at: W, plus = 0): [Track, number] => {
      const on = nearestOf(all, at);
      return [on, clamped(nearest(on.run, at).along + plus, on)];
    };
    const plain = numeric(of);
    if (plain !== undefined) return plain < 0 || plain > length + 1 ? wrong(`${plain} m er utenfor «${track.name}», som er ${Math.round(length)} m`) : [track, plain];
    if (isObject(of) && of.at !== undefined && of.plus !== undefined) {
      const [on, along] = alongOf(of.at, all);
      return [on, clamped(along + metres(of, "plus"), on)];
    }
    if (typeof of === "string") {
      const text = of.trim();
      const share = /^(\d+(?:[.,]\d+)?)\s*(%|km)$/.exec(text);
      if (share) return [track, clamped(Number(share[1].replace(",", ".")) * (share[2] === "%" ? length / 100 : 1000), track)];
      if (/^start$/i.test(text)) return [track, 0];
      if (/^(end|slutt)$/i.test(text)) return [track, length];
      const [, name, more] = /^(.*?)(?:\s+([+-−]\s*\d+(?:[.,]\d+)?)\s*m?)?$/.exec(text)!;
      const plus = numeric(more) ?? 0;
      if (placeItems[name] !== undefined) return by(place(name).at, plus);
      const others = tracks(name, track);
      const met = meetingOf(all, others) ?? wrong(`«${name}» møter ikke «${track.name}» her${crossedBy(track)}`);
      return [met.track, clamped(nearest(met.track.run, met.at).along + plus, met.track)];
    }
    return by(place(of).at);
  }
  const clamped = (along: number, { run, name }: Track) => (along < -1 || along > lengthOf(run) + 1 ? wrong(`${Math.round(along)} m er utenfor «${name}», som er ${Math.round(lengthOf(run))} m`) : Math.max(0, Math.min(lengthOf(run), along)));
  const crossedBy = ({ run, street, name }: Track) => {
    const names = streets.flatMap((one) => (one.road && one.tags.name && !street?.includes(one) && one.tags.name !== name && nearest(run, ground.to(one.latlng[0])).distance < nearly ? [one.tags.name] : []));
    return names.length ? `; disse gjør: ${list(names)}` : "";
  };

  // -------------------------------------------------------------------- paths
  type PathWays = { curve?: boolean; /** The road this is the line of, where what it ends on is to lead into it. */ ramp?: string; id?: string };
  function pathOf(of: unknown, { curve = false, ramp: slip, id }: PathWays = {}): W[] {
    const all = Array.isArray(of) && !inNorway(of) ? of : [of];
    let out: W[] = [];
    const spots: (Spot | undefined)[] = [];
    let dir: W | undefined;
    const add = (at: W, spot?: Spot) => {
      if (out.length && between(out[out.length - 1], at) < 0.05) return;
      out.push(at);
      spots.push(spot);
    };
    for (const item of all) {
      if (isObject(item) && item.follow !== undefined) {
        const piece = followed(item);
        for (const [i, at] of piece.at.entries()) add(at, i === 0 || i === piece.at.length - 1 ? piece.ends : undefined);
        dir = out.length > 1 ? heading(out[out.length - 2], out[out.length - 1]) : dir;
      } else if (isObject(item) && item.on === undefined && item.from === undefined && item.cross === undefined && item.plan === undefined && (item.turn !== undefined || item.ahead !== undefined)) {
        // On from the last place, the way it was going.
        const here = out[out.length - 1] ?? wrong(`"ahead" og "turn" går videre fra stedet før; begynn med et sted`);
        const way = dir ?? spots[0]?.dir ?? wrong(`"ahead" og "turn" trenger en retning: begynn med et sted på en linje, eller med "bearing"`);
        if (item.turn === undefined) {
          add(moved(here, way, metres(item, "ahead")));
          dir = way;
          continue;
        }
        const [degrees, radius] = [metres(item, "turn"), metres(item, "radius")];
        if (radius < 1) wrong(`"turn" trenger "radius" i meter`);
        const side = degrees < 0 ? -1 : 1;
        const middle = moved(here, rightOf(way), side * radius);
        const steps = Math.max(2, Math.ceil((Math.abs(degrees) * Math.PI * radius) / 180 / Math.max(2, radius / 9)));
        const start = moved(middle, here, 0);
        for (let k = 1; k <= steps; k++) {
          const turn = ((degrees * k) / steps) * (Math.PI / 180);
          const [x, y] = [here[0] - start[0], here[1] - start[1]];
          add([middle[0] + x * Math.cos(turn) - y * Math.sin(turn), middle[1] + x * Math.sin(turn) + y * Math.cos(turn)]);
        }
        dir = wayOf(bearingOf(way) + degrees);
      } else {
        const spot = place(item);
        add(spot.at, spot);
        dir = out.length > 1 ? heading(out[out.length - 2], out[out.length - 1]) : spot.dir;
      }
    }
    if (out.length < 2) wrong(`"path" trenger to steder eller flere`);
    if (id) for (const spot of spots) if (spot?.joins && spot.joins !== id) joins.push({ road: spot.joins, at: spot.at });
    if (id) readAt.set(id, [...(readAt.get(id) ?? []), ...spots.flatMap((spot) => (spot && !spot.track ? [spot.at] : []))]);
    if (curve) {
      const ends = slip ? led(out, spots[0], spots[spots.length - 1]) : out;
      out = curvedThrough(ends) as W[];
    }
    return out;
  }
  /** A ramp's places with one more by each end, for it to leave the road there along it and come in on it so. */
  function led(points: readonly W[], first?: Spot, last?: Spot): W[] {
    const lead = (end: W, next: W, spot?: Spot): W[] => {
      if (!spot?.dir || !spot.track || !spot.joins) return [];
      // Off and onto a carriageway; an ordinary road it meets as a street does another.
      if (!oneWayOf((spot.track.strips(spot.along ?? 0) ?? []).map(({ lane }) => lane))) return [];
      const far = between(end, next);
      const [ahead, aside] = [(next[0] - end[0]) * spot.dir[0] + (next[1] - end[1]) * spot.dir[1], (next[0] - end[0]) * -spot.dir[1] + (next[1] - end[1]) * spot.dir[0]];
      if (far < 30 || Math.abs(ahead) < far * 0.35 || Math.abs(aside) < 3) return [];
      const by = Math.min(45, far * 0.4);
      return [moved(moved(end, spot.dir, Math.sign(ahead) * by), rightOf(spot.dir), Math.sign(aside) * Math.min(1.6, Math.abs(aside) * 0.15))];
    };
    return [points[0], ...lead(points[0], points[1], first), ...points.slice(1, -1), ...lead(points[points.length - 1], points[points.length - 2], last), points[points.length - 1]];
  }
  /** A stretch of a line, as far to its right as it says. */
  function followed(item: Raw): { at: W[]; ends?: Spot; track: Track } {
    const all = tracks(item.follow);
    // The one of its name that's by both ends, where they're places.
    const hints = [item.from, item.to].flatMap((of) => (isObject(of) || Array.isArray(of) || (typeof of === "string" && placeItems[of] !== undefined) ? [placeIn(of) ?? place(of).at] : []));
    const off = ({ run }: Track) => hints.reduce((sum, at) => sum + nearest(run, at).distance, 0);
    let track = hints.length ? [...all].sort((a, b) => off(a) - off(b))[0] : all[0];
    if (hints.length > 1 && all.length > 1 && off(track) > 60) said.push(`${track.name} is in ${all.length} parts today, and none runs by both ends of what follows it: follow each by itself, or "line"`);
    const end = (of: unknown, or: "start" | "end", on: readonly Track[]) => alongOf(of ?? or, on);
    let from: number;
    if (typeof item.from === "string" && all.length > 1) [track, from] = end(item.from, "start", all);
    else [, from] = end(item.from, "start", [track]);
    const [, to] = end(item.to, "end", [track]);
    const run = stretchOf(track.run, from, to) ?? wrong(`strekningen av «${track.name}» fra ${Math.round(from)} til ${Math.round(to)} m er tom`);
    if (item.right === undefined) return { at: run.points, track, ...(track.road && { ends: { at: run.points[0], joins: track.road } }) };
    const lead = Array.isArray(item.right);
    const offset = (of: unknown, along: number) => offsetOf(of, track, from > to ? from - along : from + along);
    const length = lengthOf(run);
    const dense = runOf(denser(run, Array.from({ length: Math.floor(length / 8) }, (_, i) => (i + 1) * 8)).points);
    // Right of the line as it runs itself, whichever way this goes along it.
    const back = from > to ? -1 : 1;
    const by = lead
      ? (along: number) => {
          const [a, b] = item.right as unknown[];
          const share = along / length;
          return offset(a, 0) + (offset(b, length) - offset(a, 0)) * share * share * (3 - 2 * share);
        }
      : (along: number) => offset(item.right, along);
    return { at: beside(dense, (along) => back * by(along)), track };
  }

  // -------------------------------------------------------------------- roads
  const kindFor = (item: Raw, was?: DrawnRoad): RoadKind | undefined => {
    if (item.kind !== undefined && !roadKinds.includes(item.kind as RoadKind)) wrong(`kjenner ikke "kind": ${asked(item.kind)}; velg blant ${roadKinds.join(", ")}`);
    if (item.kind !== undefined || was) return (item.kind as RoadKind | undefined) ?? was?.kind;
    const lanes = item.strips === undefined ? undefined : stripsOf(item.strips, () => {});
    if (!lanes) return item.ramp ? "main" : undefined;
    const has = (...kinds: LaneKind[]) => lanes.some(({ kind }) => kinds.includes(kind));
    if (!has("car", "bus", "tram")) return "path";
    return has("shoulder") && !has("walk") ? "main" : "street";
  };
  function levelOf(item: Raw, was?: DrawnRoad): number {
    if (item.level !== undefined && !Number.isInteger(item.level)) wrong(`"level" er et helt tall: 1 på bru, -1 under, ikke ${asked(item.level)}`);
    return (item.level as number | undefined) ?? (item.tunnel ? -1 : (was?.level ?? 0));
  }
  /** The points of today's streets drawn roads are led through, which stay as their lines are thinned. */
  const meetsKeys = new Set<string>();
  const drawn = new Map<string, DrawnRoad>((base?.roads ?? []).map((road) => [road.id, road]));
  const made = new Set<string>();
  for (const [id, item] of roadItems) {
    const of = `Veien «${String(item.as ?? item.id)}»`;
    for (const key of Object.keys(item)) if (!roadKeys.includes(key)) warnings.push(`${of}: ukjent nøkkel "${key}"; en vei har ${roadKeys.join(", ")}`);
    tell(of, () => {
      trace(id);
      const { run, stops: cuts, at: ownAt, meets } = laidOut.get(id)!;
      const stops = [0, ...cuts.filter((along) => along > 0.5 && along < lengthOf(run) - 0.5).sort((a, b) => a - b), lengthOf(run)];
      const lined = item.path !== undefined || item.left !== undefined || item.right !== undefined;
      // Drawn anew, the pieces it was in go; changed by its id, it's that piece alone.
      if (lined && (item.id === undefined || item.changes !== undefined)) for (const key of [...drawn.keys()]) if (new RegExp(`^${id}-\\d+$`).test(key) && !namedRoads.has(key)) drawn.delete(key);
      drawn.delete(id);
      const was = lined || stops.length > 2 ? undefined : base?.roads.find((road) => road.id === id);
      let piece = 0;
      const next = () => {
        do piece++;
        while (piece > 1 && (drawn.has(`${id}-${piece}`) || namedRoads.has(`${id}-${piece}`)));
        return piece > 1 ? `${id}-${piece}` : id;
      };
      for (const [i, to] of stops.slice(1).entries()) {
        const points = stretchOf(run, stops[i], to)?.points;
        if (!points) continue;
        const thin = was?.line ?? thinned(points.map(ground.from), (point) => meetsKeys.has(placeKey(point)));
        // A line of more points than one may have is several, end to end.
        for (let k = 0; k < thin.length - 1; k += mostPoints - 1) {
          const own = ownAt((stops[i] + to) / 2);
          const part = next();
          drawn.set(part, { ...own, id: part, line: thin.slice(k, k + mostPoints), lanes: own.lanes.map((lane) => ({ ...lane })) });
          made.add(part);
        }
      }
      if (meets.length) said.push(`${id} meets ${list(meets)}`);
    });
  }

  /** The points of today's streets that drawn roads were led through. */
  function seatedOn(points: readonly W[], open: (along: number) => boolean, meets: string[]): W[] {
    const run = runOf(points);
    const length = lengthOf(run);
    const [xs, ys] = [run.points.map(([x]) => x), run.points.map(([, y]) => y)];
    const box = [Math.min(...xs) - 5, Math.min(...ys) - 5, Math.max(...xs) + 5, Math.max(...ys) + 5];
    const nodes: { along: number; at: W; offset: number }[] = [];
    for (const street of streets) {
      if (!street.road || street.tunnel || street.layer !== 0) continue;
      const own = street.latlng.map(ground.to);
      for (const [i, at] of own.entries()) {
        if (at[0] < box[0] || at[0] > box[2] || at[1] < box[1] || at[1] > box[3]) continue;
        const foot = nearest(run, at);
        // Its ends lie where they're said to.
        if (foot.distance > seats || foot.along < 5 || foot.along > length - 5 || !open(foot.along)) continue;
        const way = heading(own[Math.max(0, i - 1)], own[Math.min(own.length - 1, i + 1)]);
        if (Math.abs(way[0] * foot.dir[1] - way[1] * foot.dir[0]) < 0.4 || nodes.some((one) => Math.abs(one.along - foot.along) < 1)) continue;
        nodes.push({ along: foot.along, at, offset: foot.offset });
        if (!street.minor) meets.push(street.tags.name ?? street.tags.ref ?? `w${street.id}`);
      }
    }
    if (!nodes.length) return [...points];
    nodes.sort((a, b) => a.along - b.along);
    for (const { at } of nodes) meetsKeys.add(placeKey(ground.from(at)));
    // Led over to each in good time, and on from the one to the next.
    const offsetAt = (along: number) => {
      const next = nodes.findIndex((one) => one.along >= along);
      const [a, b] = [nodes[next < 0 ? nodes.length - 1 : next - 1], next < 0 ? undefined : nodes[next]];
      const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
      if (a && b && b.along - a.along < 2 * seating) return a.offset + (b.offset - a.offset) * ease((along - a.along) / (b.along - a.along));
      const held = ease(along / 5) * ease((length - along) / 5);
      return held * ((a ? a.offset * ease(1 - (along - a.along) / seating) : 0) + (b ? b.offset * ease(1 - (b.along - along) / seating) : 0));
    };
    const stops = nodes.flatMap(({ along }) => [-20, -14, -8, 0, 8, 14, 20].map((by) => along + by)).filter((along) => along > 1 && along < length - 1);
    const dense = runOf(denser(run, stops).points);
    const bent = beside(dense, offsetAt);
    return bent.flatMap((at, i) => {
      const node = nodes.find(({ along }) => Math.abs(along - dense.at[i]) < 0.3);
      if (node) return [node.at];
      // Clear of a place it's led through, for it to run straight there.
      return i && i < bent.length - 1 && nodes.some(({ along }) => Math.abs(along - dense.at[i]) < 4) ? [] : [at];
    });
  }

  let drawing: MapDrawing = { ...base, roads: [...drawn.values()] };
  // What was placed on a road is a point of it; and those that cross on one plane meet there.
  for (const { road, at } of joins) {
    const own = drawing.roads.filter(({ id }) => id === road || new RegExp(`^${road}-\\d+$`).test(id));
    const met = metAt(own, [ground.from(at)]);
    drawing = { ...drawing, roads: drawing.roads.map((one) => met[own.indexOf(one)] ?? one) };
  }
  drawing = { ...drawing, roads: crossed(drawing.roads, made, said) };

  // ------------------------------------------------------------------- stamps
  const after = (name: string) => drawing.roads.find(({ id }) => id === idOf("r", name));
  /** Ways out from a place: along the drawn roads and today's streets there, or as they're said. */
  function armsAt(spot: Spot, of: unknown, reach: number, level = 0, through = new Set<string>()): (StampArm & { bearing: number })[] {
    type Out = StampArm & { bearing: number };
    const outward = (track: Track): Out[] => {
      const foot = nearest(track.run, spot.at);
      if (foot.distance > 6) return [];
      if (track.road) through.add(track.road);
      return ([1, -1] as const).flatMap((way): Out[] => {
        const run = stretchOf(track.run, foot.along, way > 0 ? Math.min(lengthOf(track.run), foot.along + reach) : Math.max(0, foot.along - reach));
        if (!run || lengthOf(run) < 8) return [];
        const strips = track.strips(foot.along + way * 6) ?? [];
        const lanes = (way > 0 ? strips : flipped(strips)).map(({ lane }) => lane);
        const highway = track.street?.[0].tags.highway ?? "";
        const kind: RoadKind | undefined = track.road ? drawing.roads.find(({ id }) => id === track.road)?.kind : /^(motorway)/.test(highway) ? "motorway" : /^(trunk|primary)/.test(highway) ? "main" : /^service/.test(highway) ? "access" : "street";
        return lanes.length ? [{ line: [ground.from(spot.at), ...run.points.slice(1).map(ground.from)], lanes, kind, name: track.street ? track.street[0].tags.name : drawing.roads.find(({ id }) => id === track.road)?.name, there: true, bearing: bearingOf(placeAt(run, Math.min(12, lengthOf(run) / 2)).dir) }] : [];
      });
    };
    const drawnHere = () => drawing.roads.filter((road) => road.level === level && !road.tunnel && road.kind !== "path").flatMap((road) => outward(drawnTrack(ground, road.id, road)));
    if (of === undefined) {
      // The project's own street as it's planned, where no road's drawn for it.
      const roads = drawnHere();
      const planned = projectLine && !level ? outward(projectLine).filter((one) => roads.every((other) => bearingsApart(other.bearing, one.bearing) > 25)) : [];
      const own = [...roads, ...planned];
      const near = streets.filter((one) => one.road && !one.minor && one.layer === 0 && !one.tunnel && nearest(runOf(one.latlng.map(ground.to)), spot.at).distance < 3);
      const byName = new Map(near.map((one) => [one.tags.name ?? `w${one.id}`, one]));
      const today = [...byName.keys()].flatMap((name) => chained(ground, streets.filter((one) => one.road && one.layer === 0 && (one.tags.name ?? `w${one.id}`) === name), name)).flatMap((track) => outward(track));
      // One of today's a drawn road takes the place of isn't there.
      const all = [...own, ...today.filter((one) => own.every((other) => bearingsApart(other.bearing, one.bearing) > 25))];
      if (all.length < 2) wrong(`fant ${all.length ? "bare én gate" : "ingen gater"} å møtes der; si "arms"`);
      return all.sort((a, b) => a.bearing - b.bearing);
    }
    if (!Array.isArray(of)) return wrong(`"arms" er en liste: navn på veier og gater, eller { "bearing", "strips" }`);
    return of.flatMap((arm) => {
      if (typeof arm === "string") {
        const own = after(arm);
        const found = (own ? [drawnTrack(ground, arm, own)] : tracks(arm)).flatMap((track) => outward(track));
        return found.length ? found : wrong(`«${arm}» går ikke gjennom stedet`);
      }
      if (!isObject(arm)) return wrong(`en arm er navnet på en vei, eller { "bearing", "strips" }`);
      const way = bearing(arm.bearing, spot);
      const lanes = arm.strips === undefined ? usualLanes((arm.kind as RoadKind) ?? "street") : (stripsOf(arm.strips, wrong) ?? []);
      return [{ ...armOut(ground.from(spot.at), way, lanes, metres(arm, "length", reach), { kind: kindFor(arm) ?? "street", ...(arm.name ? { name: String(arm.name) } : {}) }), bearing: way }];
    }).sort((a, b) => a.bearing - b.bearing);
  }
  /** Which arms are meant: by name, or by the way they go. */
  const which = (of: unknown, arms: readonly { name?: string; bearing: number }[]): boolean | number[] => {
    if (of === undefined || typeof of === "boolean") return of ?? true;
    if (!Array.isArray(of)) return wrong(`si hvilke armer med navn eller himmelretning: ["Grüners gate", "north"]`);
    return of.flatMap((one) => {
      const named = arms.flatMap((arm, i) => (arm.name === one ? [i] : []));
      if (named.length) return named;
      const way = bearing(one);
      return [arms.map((arm, i) => ({ i, off: bearingsApart(arm.bearing, way) })).sort((a, b) => a.off - b.off)[0].i];
    });
  };
  /** A stretch for what lies along a line: its points and how far out from it. */
  const alongside = (item: Raw) => {
    const all = tracks(item.on ?? item.follow ?? wrong(`mangler "on": linjen det ligger langs`));
    const hint = isObject(item.at) || Array.isArray(item.at) ? place(item.at).at : undefined;
    const track = nearestOf(all, hint);
    let [from, to] = [0, lengthOf(track.run)];
    if (item.along !== undefined || item.at !== undefined) {
      const [on, middle] = alongOf(item.along ?? item.at, all.length > 1 && !hint ? all : [track]);
      const half = metres(item, "length", 0) / 2;
      if (!half) wrong(`"along" trenger "length": hvor langt det er`);
      return { track: on, from: Math.max(0, middle - half), to: Math.min(lengthOf(on.run), middle + half), middle };
    }
    if (item.from !== undefined) from = alongOf(item.from, [track])[1];
    if (item.to !== undefined) to = alongOf(item.to, [track])[1];
    if (to < from) [from, to] = [to, from];
    return { track, from, to, middle: (from + to) / 2 };
  };
  const pointsOf = ({ run }: Track) => run.points.map(ground.from);
  const lanesIn = (item: Raw, key: string) => (item[key] === undefined ? undefined : stripsOf(item[key], wrong));
  function stamped(item: Raw, kind: StampKind, ids: (letter: string, part: string) => string): Stamped {
    const [m, on] = [(key: string, or?: number) => (item[key] === undefined ? or : metres(item, key)), (key: string) => (item[key] === undefined ? undefined : Boolean(item[key]))];
    const defined = <T extends object>(options: T) => Object.fromEntries(Object.entries(options).filter(([, one]) => one !== undefined)) as { [K in keyof T]: Exclude<T[K], undefined> };
    if (kind === "roundabout") {
      const spot = place(item.at);
      const radius = m("radius") ?? (m("diameter") ?? 34) / 2;
      const reach = m("reach", 24)!;
      const through = new Set<string>();
      const arms = armsAt(spot, item.arms, radius + reach + 12, m("level", 0), through);
      if (through.size) said.push(`${String(item.as ?? "roundabout")} cuts ${list(through)} ${Math.round(radius + reach)} m from its middle, and draws them on in from there`);
      return roundabout(ground.from(spot.at), defined({ cuts: [...through], radius, lanes: m("lanes"), width: m("width"), arms, reach, islands: on("islands"), crossings: on("crossings"), surface: item.surface as never, kind: kindFor(item), name: item.name ? String(item.name) : undefined, level: m("level") }) as Parameters<typeof roundabout>[1], ids);
    }
    if (kind === "crossroads") {
      const spot = place(item.at);
      const arms = armsAt(spot, item.arms, 45, m("level", 0));
      const yields = item.yields === undefined ? undefined : which(item.yields, arms);
      return crossroads(ground.from(spot.at), defined({ arms, crossings: which(item.crossings, arms), signals: on("signals"), stop: item.stop === undefined ? undefined : which(item.stop, arms), yields: yields === true ? arms.map((_, i) => i) : yields || undefined, corner: m("corner"), level: m("level") }) as Parameters<typeof crossroads>[1], ids);
    }
    if (kind === "ramp") {
      const end = (key: "from" | "to") => {
        const of = item[key];
        const spot = isObject(of) && of.on !== undefined && of.along !== undefined ? place(of) : undefined;
        const name = isObject(of) ? of.on : of;
        const track = spot?.track ?? nearestOf(tracks(name));
        if (spot && track.road) rampJoins.push({ road: track.road, at: spot.at });
        return { road: { line: pointsOf(track), lanes: (track.strips(spot?.along ?? lengthOf(track.run) / 2) ?? []).map(({ lane }) => lane) }, ...(spot && { at: ground.from(spot.at) }) };
      };
      const out = ramp(end("from"), end("to"), defined({ lanes: lanesIn(item, "strips"), kind: kindFor(item), level: m("level") }) as Parameters<typeof ramp>[2], ids);
      return out.roads.length ? out : wrong(`fant ingen rampe mellom dem: er de for nær hverandre?`);
    }
    if ((interchangeKinds as readonly string[]).includes(kind)) {
      const spot = place(item.at);
      // As the road there lies, and with its lanes.
      const own = spot.track && spot.along !== undefined && item.bearing === undefined ? spot.track : undefined;
      const half = own && item.main === undefined ? carriagesOf(own.strips(spot.along!)) : undefined;
      const way = item.bearing === undefined ? (spot.dir ? bearingOf(spot.dir) : wrong(`trenger "bearing": veien hovedveien går`)) : bearing(item.bearing, spot);
      return interchange(ground.from(spot.at), kind as (typeof interchangeKinds)[number], defined({ bearing: own ? bearingOf(headingRound(own.run, spot.along!, 20)) : way, line: own && pointsOf(own), across: item.across === undefined ? undefined : bearing(item.across, spot), main: lanesIn(item, "main") ?? half?.main, cross: lanesIn(item, "cross"), ramp: lanesIn(item, "ramp"), kind: kindFor(item), median: m("median") ?? half?.median, radius: m("radius"), apart: m("apart"), reach: m("reach"), crossReach: m("crossReach"), over: item.over === "main" ? "main" : undefined }) as Parameters<typeof interchange>[2], ids);
    }
    if (kind === "square") return square(ringOf(item).map(ground.from), defined({ surface: item.surface as never, name: item.name ? String(item.name) : undefined, trees: m("trees"), benches: m("benches"), fountain: on("fountain"), inset: m("inset"), level: m("level") }), ids);
    const { track, from, to, middle } = alongside(item);
    if (kind === "trees") {
      const offsets = (Array.isArray(item.right) ? item.right : [item.right ?? wrong(`"right" sier hvor trerekkene står: ["-strip 2", 6]`)]).map((one) => offsetOf(one, track, middle));
      const sides = [...streets.filter((one) => one.road && !one.minor && !track.street?.includes(one)).flatMap((one) => {
        const met = one.layer === 0 ? crossingOf(track.run, runOf(one.latlng.map(ground.to)), 6) : undefined;
        return met && Math.abs(one.kerbs[1] - one.kerbs[0]) > 2 ? [{ at: ground.from(met), reach: (one.kerbs[1] - one.kerbs[0]) / 2 + 6 }] : [];
      }), ...drawing.roads.filter(({ id, level }) => id !== track.road && !level).flatMap((road) => {
        const met = crossingOf(track.run, runOf(road.line.map(ground.to)), 6);
        return met ? [{ at: ground.from(met), reach: 9 }] : [];
      })];
      return treeRows({ line: pointsOf(track), from, to, offsets, every: m("every", 8), gaps: sides }, ids);
    }
    const offset = offsetOf(item.right ?? "kerb", track, middle);
    const where = { line: pointsOf(track), from, to, offset };
    if (kind === "stop") return stopAt(where, defined({ width: m("width"), shelter: on("shelter"), bench: on("bench"), surface: item.surface as never, level: m("level") }), ids);
    if (kind === "parking") return parkingBays(where, defined({ angle: item.angle === 90 ? (90 as const) : undefined, depth: m("depth"), every: m("every"), cars: on("cars"), surface: item.surface as never }), ids);
    if (kind === "bay") return bay(where, defined({ depth: m("depth"), taper: m("taper"), surface: item.surface as never, bus: on("bus") }), ids);
    return builtOut(where, defined({ depth: m("depth"), slant: m("slant"), surface: item.surface as never, tree: on("tree") }), ids);
  }
  const rampJoins: { road: string; at: W }[] = [];
  for (const [i, item] of items("stamps").entries()) {
    const kind = String(item.stamp) as StampKind;
    const of = `Stempelet «${String(item.as ?? item.stamp ?? i + 1)}»`;
    if (!(kind in stampNames)) {
      warnings.push(`${of}: "stamp" er ett av ${Object.keys(stampNames).join(", ")}`);
      continue;
    }
    for (const key of Object.keys(item)) if (!stampKeys[kind].includes(key) && !["stamp", "as"].includes(key)) warnings.push(`${of}: ukjent nøkkel "${key}"; ${kind} har ${stampKeys[kind].join(", ")}`);
    const as = slugged(String(item.as ?? `${kind}-${i + 1}`)).slice(0, 26);
    tell(of, () => {
      const made_ = stamped(item, kind, (letter, part) => `${letter}-${as}-${part}`);
      // What it made before goes, where it's laid again.
      const own = new RegExp(`^[rflt]-${as}-(${stampParts.join("|")})-\\d+$`);
      const without = <T extends { id: string }>(all: readonly T[] = []) => all.filter(({ id }) => !own.test(id));
      const whole = { ...drawing, roads: without(drawing.roads), areas: without(drawing.areas), lines: without(drawing.lines), things: without(drawing.things) };
      const before = new Map(whole.roads.map((road) => [road.id, road]));
      drawing = laidIn(whole, made_, (road, piece) => `${road.id.slice(0, 38)}-${piece}`);
      for (const { road, at } of rampJoins.splice(0)) drawing = { ...drawing, roads: drawing.roads.map((one) => (one.id === road ? metAt([one], [ground.from(at)])[0] : one)) };
      for (const road of drawing.roads) if (before.get(road.id) !== road) made.add(road.id);
      for (const one of [...made_.areas, ...made_.lines, ...made_.things]) made.add(one.id);
    });
  }

  // ------------------------------------------------------- areas, lines, things
  /** A place as one by the nearest road, drawn or today's, that has traffic: which way what stands there faces. */
  function besideRoad({ at }: Spot): Spot | undefined {
    const near = (run: GroundLine) => {
      const foot = nearest(run, at);
      return foot.distance < 15 && foot.beyond < 2 ? foot : undefined;
    };
    const own = [...drawing.roads.filter(({ kind, tunnel }) => kind !== "path" && !tunnel).map((road) => drawnTrack(ground, road.id, road)), ...(projectLine && near(projectLine.run) && projectLine.strips(nearest(projectLine.run, at).along) ? [projectLine] : [])];
    const all = [...own, ...streets.filter((one) => one.road && !one.tunnel).map((street) => chained(ground, [street], `w${street.id}`)[0])].flatMap((track, i) => {
      const foot = near(track.run);
      // A drawn one before today's under it.
      return foot ? [{ track, foot, off: foot.distance + (i < own.length ? 0 : 4) }] : [];
    });
    const [best] = all.sort((a, b) => a.off - b.off);
    return best && { at, dir: best.foot.dir, track: best.track, along: best.foot.along };
  }
  /** Whether a place in a row along a street is out in one that crosses it. */
  const inSideStreet = ({ at, dir }: { at: W; dir: W }) =>
    streets.some((one) => {
      if (!one.road || one.layer !== 0 || one.tunnel) return false;
      const foot = nearest(runOf(one.latlng.map(ground.to)), at);
      return !foot.beyond && foot.offset > one.kerbs[0] - 0.5 && foot.offset < one.kerbs[1] + 0.5 && Math.abs(foot.dir[0] * dir[0] + foot.dir[1] * dir[1]) < 0.7;
    });
  function ringOf(item: Raw): W[] {
    if (item.ring === undefined) {
      const spot = place(item.at ?? wrong(`mangler "ring", eller "at" med "radius" eller "size"`));
      const radius = numeric(item.radius);
      if (radius) return Array.from({ length: 24 }, (_, i) => moved(spot.at, wayOf(i * 15), radius));
      const size = Array.isArray(item.size) && item.size.length === 2 ? item.size.map(numeric) : wrong(`"at" trenger "radius", eller "size": [bredde, lengde]`);
      const [wide, long] = size.map((one) => (one ?? wrong(`"size" er meter`)) / 2);
      const ahead = item.bearing === undefined ? (spot.dir ?? wayOf(0)) : wayOf(bearing(item.bearing, spot));
      return [[-wide, -long], [wide, -long], [wide, long], [-wide, long]].map(([right, on]) => moved(moved(spot.at, rightOf(ahead), right), ahead, on));
    }
    // A strip along a line, from one offset to another.
    if (isObject(item.ring) && item.ring.between !== undefined) {
      const { between: sides, ...rest } = item.ring;
      const [a, b] = Array.isArray(sides) && sides.length === 2 ? sides : wrong(`"between" er to avstander fra linjen: ["kerb", "kerb +4"]`);
      return [...followed({ ...rest, right: a }).at, ...followed({ ...rest, right: b }).at.reverse()];
    }
    const ring = pathOf(item.ring);
    if (item.curve !== true || ring.length < 3) return ring;
    // Round through its corners, the first and last like the others.
    const [last, before] = [ring.length - 1, ring.slice(-2)];
    const round = curvedThrough([...before, ...ring, ring[0], ring[1]]) as W[];
    const [from, to] = [round.findIndex((at) => at === ring[0]), round.findLastIndex((at) => at === ring[0])];
    return last && to > from ? round.slice(from, to) : ring;
  }
  const plain: Record<"areas" | "lines" | "things", Raw[]> = { areas: [], lines: [], things: [] };
  const extras: { list: keyof typeof plain; keys: string[]; read: (item: Raw, was: Raw | undefined) => Raw | Raw[] }[] = [
    {
      list: "areas",
      keys: ["name", "surface", "ring", "curve", "over", "level", "at", "radius", "size", "bearing"],
      read: (item, was) => ({ ...pick(item, ["name", "surface", "over", "level"]), ...((item.ring ?? item.at) !== undefined || !was ? { ring: tidy(ringOf(item)).map(ground.from) } : {}) }),
    },
    {
      list: "lines",
      keys: ["kind", "path", "across", "way", "island", "width", "every", "level", "curve"],
      read(item, was) {
        const more = pick(item, ["kind", "width", "every", "level"]);
        if (item.kind !== undefined && !(String(item.kind) in lineInfo)) wrong(`kjenner ikke "kind": ${asked(item.kind)}; velg blant ${Object.keys(lineInfo).join(", ")}`);
        if (item.across !== undefined) {
          // From kerb to kerb, or over the lanes that run one way.
          const spot = place(item.across);
          const strips = spot.track?.strips(spot.along ?? 0) ?? wrong(`"across" er et sted på en linje med kjente felt: { "on": …, "along": … }`);
          const over = strips.filter(({ lane }) => (item.way ? (lane.kind === "car" || lane.kind === "bus" || lane.kind === "cycle") && lane.dir === item.way : isPaved(lane)));
          if (!over.length) wrong(item.way ? `ingen felt går ${String(item.way)} der` : `ingen kjørebane der å krysse`);
          const ahead = headingRound(spot.track!.run, spot.along ?? 0);
          const at = (right: number, on = 0) => ground.from(moved(moved(spot.at, rightOf(ahead), right), ahead, on));
          const [left, right] = [over[0].from, over[over.length - 1].to];
          if (item.island === undefined) return { ...more, path: [at(left), at(right)] };
          // A refuge between the two ways: its halves on either side of who crosses, and the crossing in two.
          const wide = item.island === true ? 2 : metres(item, "island");
          const drives = (dir: string) => over.filter(({ lane }) => (lane.kind === "car" || lane.kind === "bus") && lane.dir === dir);
          const [back, forth] = [drives("backward"), drives("forward")];
          const middle = back.length && forth.length ? (back[back.length - 1].to + forth[0].from) / 2 : (left + right) / 2;
          const half = Number(more.width ?? was?.width ?? lineInfo.crossing.width) / 2;
          const own = slugged(String(item.as ?? item.id ?? "gangfelt"));
          for (const [i, side] of [-1, 1].entries()) {
            const [near, far] = [side * (half + 0.2), side * (half + 3)];
            const id = `f-${own}-island-${i + 1}`;
            plain.areas.push({ id, surface: "island", ring: [at(middle - wide / 2, near), at(middle - wide / 2, far - side * 0.7), at(middle, far), at(middle + wide / 2, far - side * 0.7), at(middle + wide / 2, near)] });
            made.add(id);
          }
          return [{ ...more, path: [at(left), at(middle - wide / 2)] }, { ...more, path: [at(middle + wide / 2), at(right)] }];
        }
        if (item.path === undefined && was) return more;
        return { ...more, path: pathOf(item.path ?? wrong(`mangler "path" eller "across"`), { curve: item.curve === true }).map(ground.from) };
      },
    },
    {
      list: "things",
      keys: ["kind", "at", "path", "every", "bearing", "size", "level"],
      read(item, was) {
        if (item.kind !== undefined && !(String(item.kind) in thingInfo)) wrong(`kjenner ikke "kind": ${asked(item.kind)}; velg blant ${Object.keys(thingInfo).join(", ")}`);
        const kind = String(item.kind ?? was?.kind);
        const info = thingInfo[kind as keyof typeof thingInfo];
        const more = pick(item, ["kind", "size", "level"]);
        const faced = (said: Spot): Raw => {
          if (!info?.turns) return {};
          if (item.bearing !== undefined) return { bearing: Math.round(bearing(item.bearing, said) * 10) / 10 };
          const spot = said.track ? said : (besideRoad(said) ?? said);
          if (!spot.dir) return {};
          const strips = spot.track?.strips(spot.along ?? 0);
          const offset = spot.track ? nearest(spot.track.run, spot.at).offset : 0;
          // What's driven faces as its lane runs; what's sat on or waited in faces the street.
          if (info.group !== "furniture") return { bearing: Math.round(bearingOf(spot.dir) + (strips?.find(({ from, to }) => offset > from && offset < to)?.lane.dir === "backward" ? 180 : 0)) % 360 };
          return { bearing: Math.round(bearingOf(moved([0, 0], rightOf(spot.dir), offset > 0 ? -1 : 1))) % 360 };
        };
        if (item.path !== undefined) {
          const run = runOf(pathOf(item.path));
          const every = metres(item, "every", 10);
          const count = Math.max(1, Math.floor(lengthOf(run) / Math.max(1, every)));
          return Array.from({ length: count + 1 }, (_, i) => placeAt(run, (lengthOf(run) - count * every) / 2 + i * every))
            .filter((spot) => !inSideStreet(spot))
            .map((spot) => ({ ...more, ...faced(spot), at: ground.from(spot.at) }));
        }
        if (item.at === undefined && was) return { ...more, ...(item.bearing !== undefined && { bearing: Math.round(bearing(item.bearing) * 10) / 10 }) };
        const spots = Array.isArray(item.at) && !inNorway(item.at) ? item.at : [item.at ?? wrong(`mangler "at"`)];
        const all = spots.map((one) => {
          const spot = place(one);
          return { ...more, ...faced(spot), at: ground.from(spot.at) };
        });
        return all.length > 1 ? all : all[0];
      },
    },
  ];
  for (const { list: key, keys, read } of extras)
    for (const [i, item] of items(key).entries()) {
      const name = item.id ?? item.as;
      const of = `${{ areas: "Flaten", lines: "Linjen", things: "Tingen" }[key]} «${String(name ?? item.kind ?? item.surface ?? i + 1)}»`;
      for (const one of Object.keys(item)) if (!keys.includes(one) && one !== "as" && one !== "id") warnings.push(`${of}: ukjent nøkkel "${one}"; velg blant as, ${keys.join(", ")}`);
      tell(of, () => {
        const id = name === undefined ? undefined : idOf(letters[key], String(name));
        const was = (base?.[key] ?? []).find((one) => one.id === id) as Raw | undefined;
        const got = read(item, was);
        // As many as it is now: those of a longer row before go.
        if (id && Array.isArray(got)) drawing = { ...drawing, [key]: drawing[key]?.filter((one) => !new RegExp(`^${id}-\\d+$`).test(one.id)) };
        for (const [k, one] of (Array.isArray(got) ? got : [got]).entries()) {
          const own = id === undefined ? markOf(letters[key], [one.kind ?? one.surface, one.ring ?? one.path ?? one.at]) : k ? `${id}-${k + 1}` : id;
          plain[key].push({ id: own, ...one });
          made.add(own);
        }
      });
    }

  const views = items("views").flatMap((item) => {
    const got = tell(`Utsnittet «${String(item.name)}»`, () => ({ ...pick(item, ["id", "name", "reach"]), at: ground.from(place(item.at).at) }));
    return got ? [got] : [];
  });
  const gone = (Array.isArray(raw.gone) ? raw.gone : []).flatMap((item): Raw[] => {
    const way = typeof item === "number" ? item : typeof item === "string" && /^w\d+$/.test(item) ? Number(item.slice(1)) : isObject(item) && typeof item.way === "number" ? item.way : undefined;
    if (way) return [{ way, ...((isObject(item) ? item.name : undefined) ?? streets.find(({ id }) => id === way)?.tags.name ? { name: (isObject(item) ? item.name : undefined) ?? streets.find(({ id }) => id === way)?.tags.name } : {}) }];
    // The ways of a street between two places, or the one by a place.
    return tell(`Gaten som tas bort ${asked(item)}`, () => {
      if (!isObject(item) || typeof item.street !== "string") return wrong(`si en vei ("w123"), eller { "street": navn, "from": …, "to": … } eller { "street", "at": sted }`);
      const all = named(item.street);
      const told = (one: StreetLine) => `w${one.id}${one.tags.name ? ` ${one.tags.name}` : ""}`;
      const round = (at: W, reach = 60) =>
        streets.map((one) => ({ one, off: nearest(runOf(one.latlng.map(ground.to)), at).distance })).filter(({ off }) => off < reach).sort((a, b) => a.off - b.off).slice(0, 8).map(({ one, off }) => `${told(one)} (${Math.round(off)} m)`).join(", ") || "ingen";
      if (!all.length) return wrong(`ingen gate i dag heter «${item.street}»${item.at === undefined ? "" : `. Veier der: ${round(place(item.at).at)}`}`);
      if (item.at !== undefined) {
        const { at } = place(item.at);
        const [best] = all.flatMap(({ street = [] }) => street).map((one) => ({ one, off: nearest(runOf(one.latlng.map(ground.to)), at).distance })).sort((a, b) => a.off - b.off);
        if (best.off > 40) return wrong(`«${item.street}» er ${Math.round(best.off)} m unna. Veier der: ${round(at)}`);
        said.push(`gone: ${told(best.one)}`);
        return [{ way: best.one.id, ...(best.one.tags.name && { name: best.one.tags.name }) }];
      }
      const ends = [item.from, item.to].map((of) => {
        if (of === undefined) return undefined;
        const [on, along] = alongOf(of, all);
        return placeAt(on.run, along).at;
      });
      // By how much of each way lies along the stretch, on whichever of the street's lines it is.
      const taken = all.flatMap((track) => {
        const [a, b] = ends.map((at, i) => (at ? nearest(track.run, at).along : i ? lengthOf(track.run) : 0)).sort((x, y) => x - y);
        return (track.street ?? []).map((one) => {
          const own = [one.latlng[0], one.latlng[one.latlng.length - 1]].map((point) => nearest(track.run, ground.to(point)).along).sort((x, y) => x - y);
          const length = own[1] - own[0];
          return { one, length, part: Math.min(own[1], b) - Math.max(own[0], a), stretch: b - a };
        });
      }).filter(({ part, length, stretch }) => part > 1 && (part > length * 0.5 || part > stretch * 0.5));
      if (!taken.length) return wrong(`ingen av «${item.street}»s veier ligger der${ends[0] ? `. Veier der: ${round(ends[0])}` : ""}`);
      said.push(`gone: ${taken.map(({ one, part, length }) => `${told(one)}${length - part > 5 ? ` (whole: ${Math.round(length - part)} of its ${Math.round(length)} m lie outside what you said)` : ""}`).join(", ")}`);
      return taken.map(({ one }): Raw => ({ way: one.id, ...(one.tags.name && { name: one.tags.name }) }));
    }) ?? [];
  });

  // A crossing drawn by one there is today takes its place.
  const crossings = [...(drawing.lines ?? []).filter(({ id, kind }) => made.has(id) && (kind === "crossing" || kind === "cyclecrossing")).map(({ line }) => line), ...plain.lines.filter(({ kind }) => kind === "crossing" || kind === "cyclecrossing").map(({ path }) => path as Point[])];
  if (crossings.length)
    for (const one of streets.filter(isCrossing)) {
      const own = runOf(one.latlng.map(ground.to));
      if (own.points.length < 2) continue;
      const { at, dir } = placeAt(own, lengthOf(own) / 2);
      const taken = crossings.some((path) => {
        const foot = nearest(runOf(path.map(ground.to)), at);
        return foot.distance < 8 && Math.abs(foot.dir[0] * dir[0] + foot.dir[1] * dir[1]) > 0.8;
      });
      if (taken) gone.push({ way: one.id });
    }

  // All of it as it's sent, read as it will be read there.
  const written = writeDrawing(drawing) ?? {};
  const merged: Raw = {
    ...written,
    roads: drawing.roads.map(({ id, name, kind, ramp: slip, lanes, section, level, tunnel, line }) => ({ id, name: name ?? null, kind, ramp: slip ?? null, ...(section ? { section } : { strips: lanes.map(writeStrip) }), level, tunnel: tunnel ?? null, path: line.map(placeOf) })),
    ...Object.fromEntries((["areas", "lines", "things"] as const).map((key) => [key, [...((written[key] as Raw[] | undefined) ?? []), ...plain[key]]])),
    views,
    gone,
    ...(raw.source !== undefined && { source: raw.source }),
    ...(Array.isArray(raw.remove) && { remove: removed(raw.remove, drawing, warnings) }),
  };
  // Read over nothing but the views and what's gone, which are added to.
  const is = readDrawing({ ...merged, remove: undefined }, base && { roads: [], views: base.views, gone: base.gone, osm: drawing.osm, source: base.source }, sections, (what) => warnings.push(what));
  const left = is && Array.isArray(merged.remove) ? readDrawing({ remove: merged.remove }, is, sections, () => {}) : is;
  if (left) for (const key of ["roads", "areas", "lines", "things"] as const) for (const { id } of left[key] ?? []) if (!(base?.[key] ?? []).some((one) => one.id === id)) made.add(id);
  const placesMade = Object.keys(placeItems).flatMap((name) => {
    const spot = tell(`Stedet «${name}»`, () => place(name));
    return spot ? [{ name, at: ground.from(spot.at) }] : [];
  });
  return {
    drawing: left,
    step: left ? drawingStep(had, left) : { remove: ["*"] },
    warnings: [...new Set(warnings)],
    said,
    made,
    places: placesMade,
  };
}

const recipeKeys = ["source", "osm", "start", "plans", "places", "roads", "stamps", "areas", "lines", "things", "views", "gone", "remove"];
const changeKeys = ["strips", "section", "level", "tunnel", "kind", "name", "keep", "over"];
/** Over how far to each side of where strips change the streets lead the kerbs from the one to the other, in metres (street-net.ts). */
const blend = 15;
const roadKeys = ["id", "as", "name", "kind", "ramp", "strips", "section", "path", "left", "right", "curve", "level", "tunnel", "changes"];
const alongKeys = ["on", "along", "at", "length", "from", "to", "right"];
/** What each stamp takes. */
export const stampKeys: Record<StampKind, string[]> = {
  roundabout: ["at", "radius", "diameter", "lanes", "width", "arms", "reach", "islands", "crossings", "surface", "kind", "name", "level"],
  crossroads: ["at", "arms", "crossings", "signals", "stop", "yields", "corner", "level"],
  ramp: ["from", "to", "strips", "kind", "level"],
  ...(Object.fromEntries(interchangeKinds.map((kind) => [kind, ["at", "bearing", "across", "main", "cross", "ramp", "kind", "median", "radius", "apart", "reach", "crossReach", "over"]])) as Record<(typeof interchangeKinds)[number], string[]>),
  stop: [...alongKeys, "width", "shelter", "bench", "surface", "level"],
  trees: [...alongKeys, "every"],
  parking: [...alongKeys, "angle", "depth", "every", "cars", "surface"],
  bay: [...alongKeys, "depth", "taper", "surface", "bus"],
  buildout: [...alongKeys, "depth", "slant", "surface", "tree"],
  square: ["ring", "at", "radius", "size", "bearing", "surface", "name", "trees", "benches", "fountain", "inset", "level"],
};

const pick = (item: Raw, keys: readonly string[]): Raw => Object.fromEntries(keys.flatMap((key) => (item[key] === undefined ? [] : [[key, item[key]]])));
/** An outline without the points that say nothing. */
const tidy = (ring: readonly W[]): W[] => ring.filter((at, i) => between(at, ring[(i + 1) % ring.length]) > 0.05);
/** An id read off what the element is, the same each time for the same. */
export function markOf(letter: string, of: unknown) {
  let mark = 2166136261;
  for (const char of JSON.stringify(of)) mark = Math.imul(mark ^ char.charCodeAt(0), 16777619);
  return `${letter}-${(mark >>> 0).toString(16).padStart(8, "0")}`;
}
type Kept = "left" | "right" | "middle";
const alike = (a: Lane, b: Lane) => a.kind === b.kind && a.dir === b.dir;
/** How many strips two rows of them share from the left and from the right. */
function shared(a: readonly Lane[], b: readonly Lane[], same: (a: Lane, b: Lane) => boolean): [left: number, right: number] {
  const most = Math.min(a.length, b.length);
  let [left, right] = [0, 0];
  while (left < most && same(a[left], b[left])) left++;
  while (right < most - left && same(a[a.length - 1 - right], b[b.length - 1 - right])) right++;
  return [left, right];
}
/** The side a road stays put on where its strips change: the one more of them go on along, as broad as they were; neither where they're as many. */
export function keptIn(a: readonly Lane[], b: readonly Lane[]): Kept {
  const same = (one: Lane, other: Lane) => alike(one, other) && one.width === other.width;
  const left = shared(a, b, same)[0];
  const right = shared([...a].reverse(), [...b].reverse(), same)[0];
  return left > right ? "left" : right > left ? "right" : "middle";
}
/** How far right the middle of its traffic goes for that side to lie where it did. */
export function asideFor(a: readonly Lane[], b: readonly Lane[], keep: Kept): number {
  const side = keep === "left" ? 0 : 1;
  return keep === "middle" ? 0 : edgesOf(a)[side] - edgesOf(b)[side];
}
/** Strips on their way from one row to another: those both have growing or narrowing, the rest coming or going. */
export function lanesBetween(a: readonly Lane[], b: readonly Lane[], share: number): Lane[] {
  const [left, right] = shared(a, b, alike);
  const mixed = (one: Lane, other: Lane): Lane => ({ ...other, width: Math.round((one.width + (other.width - one.width) * share) * 100) / 100 });
  const part = (lanes: readonly Lane[], by: number) => lanes.slice(left, lanes.length - right).flatMap((lane) => (lane.width * by < 0.25 ? [] : [{ ...lane, width: Math.round(lane.width * by * 100) / 100 }]));
  return [...b.slice(0, left).map((lane, i) => mixed(a[i], lane)), ...part(a, 1 - share), ...part(b, share), ...b.slice(b.length - right).map((lane, i) => mixed(a[a.length - right + i], lane))];
}

/** A road's carriageway driven ahead, and how far it lies from the other, where it has one each way. */
function carriagesOf(strips: readonly StripAt[] | undefined): { main: Lane[]; median: number } | undefined {
  const lanes = strips ?? [];
  const drives = (dir: string) => ({ lane }: StripAt) => (lane.kind === "car" || lane.kind === "bus") && lane.dir === dir;
  const [first, last] = [lanes.findIndex(drives("forward")), lanes.findLastIndex(drives("backward"))];
  if (first < 0 || last < 0 || last > first || lanes.slice(last + 1, first).every(({ lane }) => isPaved(lane))) return undefined;
  let [from, to, before] = [first, first, last];
  while (from > 0 && isPaved(lanes[from - 1].lane)) from--;
  while (to < lanes.length - 1 && isPaved(lanes[to + 1].lane)) to++;
  while (before < from - 1 && isPaved(lanes[before + 1].lane)) before++;
  return { main: lanes.slice(from, to + 1).map(({ lane }) => lane), median: lanes[from].from - lanes[before].to };
}

/** The first coordinates written anywhere in a recipe: where it is, for a project with no line. */
export function placesOf(value: unknown): Point[] {
  if (inNorway(value)) return [value];
  if (Array.isArray(value)) return value.flatMap(placesOf);
  return isObject(value) ? Object.values(value).flatMap(placesOf) : [];
}

/** What's to be removed, by id: a road's or a stamp's name takes all it was drawn as. */
function removed(names: readonly unknown[], drawing: MapDrawing, warnings: string[]): string[] {
  const all = (["roads", "areas", "lines", "things", "views"] as const).flatMap((list): { id: string }[] => drawing[list] ?? []).map(({ id }) => id);
  return names.flatMap((name) => {
    if (typeof name !== "string") return [];
    if (name === "*" || /^w\d+$/.test(name) || all.includes(name)) return name === "*" ? [] : [name];
    const parts = new RegExp(`^[rfltv]-${slugged(name)}(-(${stampParts.join("|")}))?(-\\d+)?$`);
    const those = all.filter((id) => parts.test(id));
    if (!those.length) warnings.push(`"remove": fant ikke «${name}»`);
    return those;
  });
}

/** Drawn roads on the ground, or on one bridge, that cross with no point of their own there are given one: they meet. Not a motorway, which crosses nothing. */
function crossed(roads: readonly DrawnRoad[], made: ReadonlySet<string>, said: string[]): DrawnRoad[] {
  if (!roads.length) return [];
  const ground = groundAt(roads[0].line[0]);
  const all = roads.map((road) => {
    const points = road.line.map(ground.to);
    const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
    return { road, points, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const places = new Map<DrawnRoad, Point[]>();
  const meet = (road: DrawnRoad, at: Point) => places.set(road, [...(places.get(road) ?? []), at]);
  for (const [i, a] of all.entries())
    for (const b of all.slice(i + 1)) {
      if ((!made.has(a.road.id) && !made.has(b.road.id)) || a.road.level !== b.road.level || a.road.tunnel !== b.road.tunnel) continue;
      if (a.box[0] > b.box[2] + 1 || a.box[2] < b.box[0] - 1 || a.box[1] > b.box[3] + 1 || a.box[3] < b.box[1] - 1) continue;
      const shared = a.road.line.filter((point) => b.road.line.some((other) => samePlace(other, point))).map(ground.to);
      // One that ends on the other.
      for (const [one, other] of [[a, b], [b, a]])
        for (const end of [one.road.line[0], one.road.line[one.road.line.length - 1]]) if (!shared.some((at) => between(at, ground.to(end)) < 2) && nearest(runOf(other.points), ground.to(end)).distance < 0.3) meet(other.road, end);
      if (a.road.kind === "motorway" && !a.road.ramp) continue;
      if (b.road.kind === "motorway" && !b.road.ramp) continue;
      for (let k = 0; k < a.points.length - 1; k++)
        for (let j = 0; j < b.points.length - 1; j++) {
          const at = segmentsMeet(a.points[k], a.points[k + 1], b.points[j], b.points[j + 1]);
          if (!at || shared.some((one) => between(one, at) < 2)) continue;
          shared.push(at);
          const point = ground.from(at);
          meet(a.road, point);
          meet(b.road, point);
          if (a.road.kind !== "path" && b.road.kind !== "path") said.push(`${a.road.id} and ${b.road.id} cross on one plane: they meet there (give one "level": 1 where it's a bridge)`);
        }
    }
  return roads.map((road) => (places.has(road) ? metAt([road], places.get(road)!)[0] : road));
}
