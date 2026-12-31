/**
 * A map drawing (karttegning, map-drawing/model.ts) as the research skill
 * writes it, under `mapDrawing` in its JSON (see `raw-input.ts`), and back:
 *
 * ```json
 * "mapDrawing": {
 *   "source": "https://…/plan.pdf",
 *   "roads": [{ "id": "r-rampe-nord", "kind": "main", "ramp": true, "strips": ["shoulder 0.5", "car 4 forward", "shoulder 1.5"], "path": [[59.9, 10.6], …] }],
 *   "areas": [{ "id": "f-plassen", "surface": "paving", "ring": [[59.9, 10.6], …] }],
 *   "lines": [{ "id": "l-gangfelt", "kind": "crossing", "path": [[59.9, 10.6], [59.9, 10.6]] }],
 *   "things": [{ "id": "t-tre", "kind": "tree", "at": [59.9, 10.6] }],
 *   "views": [{ "name": "Strandkrysset", "at": [59.9, 10.6], "reach": 150 }],
 *   "gone": [{ "way": 123, "name": "Gamleveien" }],
 *   "remove": ["r-gammel-rampe"]
 * }
 * ```
 *
 * An agent says its places by what they're beside, and the script's `check`
 * makes them into these (map-drawing/recipe.ts); here, as sent, they're those
 * already. An element with the `id` of one there changes it, key by key; the
 * rest are new. What's left out stays, and `remove` takes away, `"*"` all of
 * it. Pure.
 */
import type { Point } from "./data";
import { inNorway } from "./geometry";
import {
  type DrawingView,
  type DrawnArea,
  type DrawnLine,
  type DrawnRoad,
  type DrawnThing,
  type ElementList,
  type LineKind,
  type MapDrawing,
  type RoadKind,
  type Surface,
  type ThingKind,
  cleanDrawing,
  elementLists,
  lineKinds,
  mostRoads,
  roadKinds,
  surfaces,
  thingKinds,
  usualLanes,
  withSections,
} from "./map-drawing/model";
import { readStrip, writeStrip } from "./research-sections";
import type { CrossSection, Lane } from "./street";

export type Raw = Record<string, unknown>;
export const isObject = (value: unknown): value is Raw => Boolean(value) && typeof value === "object" && !Array.isArray(value);
/** The letter each sort of element's id begins with. */
export const letters = { roads: "r", areas: "f", lines: "l", things: "t" } as const satisfies Record<ElementList, string>;
/** A word as an id has it: "Rampe nord-vest" → "rampe-nord-vest". */
export const slugged = (text: string) =>
  text.trim().toLocaleLowerCase("nb").replace(/æ/g, "ae").replace(/ø/g, "o").replace(/å/g, "a").normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36);
/** The id of an element called so. */
export const idOf = (letter: string, called: string) => (new RegExp(`^${letter}-[a-z0-9-]{1,40}$`).test(called) ? called : `${letter}-${slugged(called) || "uten-navn"}`);

/** What the research script makes of the words an agent wrote; until it has, there's nothing to read. */
const unmade = "Stedet er ikke slått opp ennå; kjør research-skriptets check";

/** Strips as text; what's wrong is told. */
export function stripsOf(value: unknown, warn: (what: string) => void): Lane[] | undefined {
  if (!Array.isArray(value)) {
    warn(`"strips" er en liste med felt: ["car 3.25 backward", "car 3.25 forward"]`);
    return undefined;
  }
  const lanes = value.flatMap((item) => {
    const strip = typeof item === "string" ? readStrip(item) : { error: `Et felt er skrevet som tekst, ikke ${JSON.stringify(item)}` };
    if (!("error" in strip)) return [strip];
    warn(strip.error);
    return [];
  });
  return lanes.length ? lanes : undefined;
}

const choices: Record<ElementList, { key: string; of: readonly string[] }> = {
  roads: { key: "kind", of: roadKinds },
  areas: { key: "surface", of: surfaces },
  lines: { key: "kind", of: lineKinds },
  things: { key: "kind", of: thingKinds },
};
const nouns: Record<ElementList, string> = { roads: "Veien", areas: "Flaten", lines: "Linjen", things: "Tingen" };

/** The drawing a project has once `value` is laid over what it had; what couldn't be used is told to `warn`, in Norwegian. */
export function readDrawing(value: unknown, had: MapDrawing | undefined, sections: readonly CrossSection[], warn: (what: string) => void): MapDrawing | undefined {
  if (value === null) return undefined;
  if (!isObject(value)) {
    warn("Karttegningen må være et objekt med roads, areas, lines og things");
    return had;
  }
  const away = new Set(Array.isArray(value.remove) ? value.remove.filter((one) => typeof one === "string") : []);
  const kept = <T extends { id: string }>(all: readonly T[] = []) => (away.has("*") ? [] : all.filter(({ id }) => !away.has(id)));
  const point = (at: unknown, say: (what: string) => void): Point | undefined => {
    if (inNorway(at)) return at;
    say(Array.isArray(at) && at.length === 2 && at.every((one) => typeof one === "number") ? "stedet er ikke et punkt i Norge" : unmade);
    return undefined;
  };
  const points = (all: unknown, least: number, say: (what: string) => void): Point[] | undefined => {
    if (!Array.isArray(all)) return void say(unmade);
    const line = all.map((at) => point(at, () => {}));
    if (line.some((at) => !at)) return void say(unmade);
    if (line.length < least) return void say(`trenger ${least} punkter eller flere`);
    return line as Point[];
  };
  const number = (one: unknown) => (typeof one === "number" && Number.isFinite(one) ? one : undefined);

  /** Each of a list read over the one it names; new ones after those there were. */
  function read<T extends { id: string }>(list: ElementList, before: readonly T[] | undefined, make: (item: Raw, was: T | undefined, say: (what: string) => void) => Omit<T, "id"> | undefined): T[] {
    const out = kept(before);
    const items = (value as Raw)[list];
    if (items === undefined) return out;
    if (!Array.isArray(items)) {
      warn(`Karttegningens ${list} må være en liste`);
      return out;
    }
    for (const item of items) {
      if (!isObject(item) || typeof item.id !== "string") {
        warn(`Karttegningens ${list}: ${unmade}`);
        continue;
      }
      const id = idOf(letters[list], item.id);
      const say = (what: string) => warn(`${nouns[list]} «${id}»: ${what}`);
      const index = out.findIndex((one) => one.id === id);
      const { key, of } = choices[list];
      if (item[key] !== undefined && !of.includes(item[key] as string)) {
        say(`kjenner ikke ${key} «${String(item[key])}»; velg blant ${of.join(", ")}`);
        continue;
      }
      const made = make(item, out[index], say);
      if (!made) continue;
      // What's said to be none goes.
      const whole = { id, ...Object.fromEntries(Object.entries<unknown>({ ...out[index], ...made }).filter(([key, one]) => key !== "id" && one !== undefined && one !== null && one !== false)) } as T;
      if (index >= 0) out[index] = whole;
      else out.push(whole);
    }
    return out;
  }
  /** Those keys given, as they are. */
  const given = (item: Raw, keys: readonly string[]) => Object.fromEntries(keys.flatMap((key) => (item[key] === undefined ? [] : [[key, item[key]]])));

  const roads = read<DrawnRoad>("roads", had?.roads, (item, was, say) => {
    const line = item.path === undefined ? was?.line : points(item.path, 2, say);
    if (!line) return item.path === undefined ? void say(`mangler "path"`) : undefined;
    const kind = (item.kind as RoadKind | undefined) ?? was?.kind ?? "street";
    const section = typeof item.section === "string" ? sections.find(({ id }) => id === item.section)?.id : undefined;
    if (typeof item.section === "string" && !section) say(`fant ikke gatesnittet «${item.section}»`);
    const strips = item.strips === undefined ? undefined : stripsOf(item.strips, say);
    const tunnel = item.tunnel === true ? "bore" : item.tunnel;
    if (tunnel && tunnel !== "bore" && tunnel !== "box") return void say(`"tunnel" er "bore" (i fjell) eller "box" (under lokk, i betong)`);
    return {
      ...given({ ...item, tunnel }, ["name", "ramp", "tunnel"]),
      kind,
      line,
      lanes: strips ?? was?.lanes ?? usualLanes(kind, item.ramp === true),
      // Strips of its own take the place of a section's.
      section: section ?? (strips || item.section === null ? undefined : was?.section),
      level: item.level === null ? 0 : (number(item.level) ?? was?.level ?? 0),
    } as Omit<DrawnRoad, "id">;
  });
  const areas = read<DrawnArea>("areas", had?.areas, (item, was, say) => {
    const ring = item.ring === undefined ? was?.ring : points(item.ring, 3, say);
    if (!ring) return item.ring === undefined ? void say(`mangler "ring"`) : undefined;
    return { ...given(item, ["name", "over", "level"]), surface: (item.surface as Surface | undefined) ?? was?.surface ?? "paving", ring };
  });
  const lines = read<DrawnLine>("lines", had?.lines, (item, was, say) => {
    const line = item.path === undefined ? was?.line : points(item.path, 2, say);
    const kind = (item.kind as LineKind | undefined) ?? was?.kind;
    if (!line || !kind) return item.path === undefined || !kind ? void say(`mangler ${kind ? `"path"` : `"kind"`}`) : undefined;
    return { ...given(item, ["width", "every", "level"]), kind, line };
  });
  const things = read<DrawnThing>("things", had?.things, (item, was, say) => {
    const at = item.at === undefined ? was?.at : point(item.at, say);
    const kind = (item.kind as ThingKind | undefined) ?? was?.kind;
    if (!at || !kind) return item.at === undefined || !kind ? void say(`mangler ${kind ? `"at"` : `"kind"`}`) : undefined;
    return { ...given(item, ["bearing", "size", "level"]), kind, at };
  });

  // Views by their names: one said again takes the place of the one there.
  const views: DrawingView[] = kept(had?.views);
  for (const item of Array.isArray(value.views) ? value.views : []) {
    if (!isObject(item) || typeof item.name !== "string" || !item.name.trim()) {
      warn(`Et utsnitt trenger "name", "at" og "reach"`);
      continue;
    }
    const name = item.name.trim();
    const at = point(item.at, (what) => warn(`Utsnittet «${name}»: ${what}`));
    if (!at) continue;
    const index = views.findIndex((view) => view.id === item.id || view.name === name);
    const view = { id: views[index]?.id ?? idOf("v", typeof item.id === "string" ? item.id : name), name, at, reach: number(item.reach) ?? views[index]?.reach ?? 80 };
    if (index >= 0) views[index] = view;
    else views.push(view);
  }
  const gone = new Map((away.has("*") ? [] : (had?.gone ?? [])).filter(({ way }) => !away.has(`w${way}`)).map((one) => [one.way, one]));
  for (const item of Array.isArray(value.gone) ? value.gone : []) {
    const way = typeof item === "number" ? item : isObject(item) ? number(item.way) : undefined;
    if (!way) warn(`Gater som tas bort: ${unmade}`);
    else gone.set(way, { way, ...(isObject(item) && typeof item.name === "string" && { name: item.name }) });
  }
  const source = typeof value.source === "string" ? value.source.trim() : undefined;
  if (source && !/^https:\/\/[^\s/]+\.\S+$/.test(source)) warn(`Karttegningens kilde må være en https-lenke: ${source}`);
  if (roads.length > mostRoads) warn(`Karttegningen har ${roads.length} veier; høyst ${mostRoads}`);
  const osm = typeof value.osm === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.osm) ? value.osm : had?.osm;
  const from = source && /^https:/.test(source) ? source : value.source === null ? undefined : had?.source;
  return cleanDrawing(withSections({ roads, areas, lines, things, views, gone: [...gone.values()], ...(osm && { osm }), ...(from && { source: from }) }, sections));
}

const defined = (entries: Raw) => Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));
/** A project's drawing as research, read back by `readDrawing` as it is; those named alone, where some are. */
export function writeDrawing(drawing: MapDrawing | undefined, only?: ReadonlySet<string>): Raw | undefined {
  if (!drawing) return undefined;
  const some = <T extends { id: string }>(all: readonly T[] | undefined, write: (one: T) => Raw) => {
    const list = (all ?? []).filter(({ id }) => !only || only.has(id));
    return list.length ? list.map((one) => defined(write(one))) : undefined;
  };
  const { source, osm, roads, areas, lines, things, views, gone } = drawing;
  return defined({
    source,
    osm,
    roads: some(roads, ({ id, name, kind, ramp, lanes, section, level, tunnel, line }) => ({ id, name, kind, ramp, ...(section ? { section } : { strips: lanes.map(writeStrip) }), ...(level && { level }), tunnel, path: line })),
    areas: some(areas, ({ ring, ...area }) => ({ ...area, ring })),
    lines: some(lines, ({ line, ...one }) => ({ ...one, path: line })),
    things: some(things, (thing) => ({ ...thing })),
    views: views?.map((view) => ({ ...view })),
    gone: gone?.map((one) => ({ ...one })),
  });
}
/** What takes a drawing from what it was to what it is: the elements new and changed, and those to remove. */
export function drawingStep(was: MapDrawing | undefined, is: MapDrawing): Raw {
  const before = new Map(elementLists.flatMap((list) => (was?.[list] ?? []).map((one: { id: string }) => [one.id, JSON.stringify(one)] as const)));
  const after = elementLists.flatMap((list): readonly { id: string }[] => is[list] ?? []);
  const now = new Set(after.map(({ id }) => id));
  const changed = new Set(after.filter((one) => before.get(one.id) !== JSON.stringify(one)).map(({ id }) => id));
  const { views = [], gone = [], source, osm, ...rest } = writeDrawing(is, changed)!;
  // A key one had and has no more is said to be none, or it would stay.
  const old = writeDrawing(was) ?? {};
  for (const list of elementLists)
    for (const one of (rest[list] ?? []) as Raw[]) {
      const before = (old[list] as Raw[] | undefined)?.find(({ id }) => id === one.id);
      for (const key of Object.keys(before ?? {})) if (!(key in one) && key !== "strips") one[key] = null;
    }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const newViews = (views as DrawingView[]).filter((view) => !was?.views?.some((one) => same(one, view)));
  const newGone = (gone as { way: number }[]).filter((one) => !was?.gone?.some((other) => same(other, one)));
  const remove = [
    ...[...before.keys()].filter((id) => !now.has(id)),
    ...(was?.views ?? []).filter(({ id }) => !is.views?.some((view) => view.id === id)).map(({ id }) => id),
    ...(was?.gone ?? []).filter(({ way }) => !is.gone?.some((one) => one.way === way)).map(({ way }) => `w${way}`),
  ];
  return { ...(source !== was?.source && { source: source ?? null }), ...(osm !== was?.osm && { osm }), ...rest, ...(newViews.length && { views: newViews }), ...(newGone.length && { gone: newGone }), ...(remove.length && { remove }) };
}
