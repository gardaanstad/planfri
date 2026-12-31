/**
 * Cross-sections (gatesnitt) as the research skill writes them, under
 * `crossSections` in its JSON (see `raw-input.ts`), and back:
 *
 * ```json
 * "crossSections": [
 *   {
 *     "name": "Ved Olaf Ryes plass",
 *     "at": "Olaf Ryes plass",
 *     "toward": "Sannergata",
 *     "before": "osm",
 *     "after": ["walk 3.5", "cycle 1.8 backward", "car ~3.25 backward", "car ~3.25 forward", "green 2 trees", "walk 3"],
 *     "source": "https://…/plan.pdf"
 *   }
 * ]
 * ```
 *
 * A strip is its kind, its width in metres (`~` before one no page or
 * measurement says) and what else it is: the way it runs, seen looking
 * along the section (`forward` away, `backward` towards, `both`), and
 * `trees`, `rails`, `shared` or `barrier`. A side that isn't only the ground
 * is `{ "ground": […], "levels": [{ "form", "name", "level", "tubes" }] }`.
 *
 * Where it's cut (`at`, `from`), the way it's looked along (`toward`) and
 * today's layout off the map (`"before": "osm"`) are made into places,
 * a `bearing` and strips by the research script's `check`; here, as sent,
 * they're those already.
 *
 * Sections with the `id` of one the project has change it, key by key; the
 * rest are new. Those the list leaves out stay: research adds sections and
 * corrects them, and never takes one away.
 */
import type { Point } from "./data";
import { inNorway } from "./geometry";
import {
  type CrossSection,
  type Deck,
  type Lane,
  type LaneDirection,
  type LaneKind,
  type SectionLayout,
  cleanLane,
  deckForms,
  deckId,
  deckInfo,
  hasLayout,
  kindInfo,
  laneKinds,
  layoutOf,
  sectionId,
  withLayout,
} from "./street";

const directions = ["forward", "backward", "both"] as const satisfies readonly LaneDirection[];
const flags = ["trees", "rails", "shared", "barrier"] as const satisfies readonly (keyof Lane)[];

/** "car ~3.25 forward". */
export const writeStrip = ({ kind, width, about, dir, ...rest }: Lane) =>
  [kind, `${about ? "~" : ""}${width}`, dir, ...flags.filter((flag) => rest[flag as keyof typeof rest])].filter(Boolean).join(" ");

/** The strip a text is, or what's wrong with it. */
export function readStrip(text: string): Lane | { error: string } {
  const [kind, across = "", ...rest] = text.trim().split(/\s+/);
  if (!laneKinds.includes(kind as LaneKind)) return { error: `Kjenner ikke feltet «${kind}» i «${text}»; velg blant ${laneKinds.join(", ")}` };
  const match = /^(~)?(\d+(?:[.,]\d+)?)m?$/.exec(across);
  if (!match) return { error: `Feltet «${text}» mangler bredden sin i meter` };
  const lane: Lane = { kind: kind as LaneKind, width: Number(match[2].replace(",", ".")), ...(match[1] && { about: true }) };
  for (const word of rest) {
    const dir = directions.find((one) => one === word);
    const flag = flags.find((one) => one === word);
    if (dir && kindInfo[lane.kind].directed) lane.dir = dir;
    // One such a strip can't have (trees in a median: that's a `green`) would be lost as it's stored.
    else if (flag && cleanLane({ ...lane, [flag]: true })[flag]) lane[flag] = true;
    else return { error: `Forstod ikke «${word}» i feltet «${text}»` };
  }
  return lane;
}

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const words = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);

function readStrips(value: unknown, warn: (what: string) => void): Lane[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    warn("Feltene må være en liste");
    return [];
  }
  return value.flatMap((item) => {
    const strip = typeof item === "string" ? readStrip(item) : { error: `Et felt er skrevet som tekst, ikke ${JSON.stringify(item)}` };
    if (!("error" in strip)) return [strip];
    warn(strip.error);
    return [];
  });
}

/** A depth or a height: `22`, or `"~22"` where it's an estimate. */
function readLevel(value: unknown) {
  const match = /^(~)?(\d+(?:[.,]\d+)?)$/.exec(String(value ?? "").trim());
  return match && { level: Number(match[2].replace(",", ".")), ...(match[1] && { about: true as const }) };
}

/** A side of a section as research has it; none where it says none. */
export function readLayout(value: unknown, warn: (what: string) => void): SectionLayout | undefined {
  if (!isObject(value)) {
    const lanes = readStrips(value, warn);
    return lanes.length ? { lanes, decks: [] } : undefined;
  }
  const lanes = readStrips(value.ground, warn);
  const decks = (Array.isArray(value.levels) ? value.levels : []).flatMap((item): Deck[] => {
    if (!isObject(item)) return [];
    const form = deckForms.find((one) => one === item.form);
    // How deep it lies is often said nowhere: then as such ones usually do.
    const depth = item.level === undefined && form ? { level: deckInfo[form].level, about: true as const } : readLevel(item.level);
    if (!form || !depth) {
      warn(form ? `Forstod ikke nivåets level «${String(item.level)}» (meter)` : `Et nivå trenger form: ${deckForms.join(", ")}`);
      return [];
    }
    const tubes = (Array.isArray(item.tubes) ? item.tubes : []).map((tube) => readStrips(tube, warn)).filter((tube) => tube.length);
    if (!tubes.length) {
      warn("Et nivå trenger feltene i hvert løp (tubes)");
      return [];
    }
    const name = words(item.name, 120);
    const offset = Number(item.offset);
    return [{ id: words(item.id, 42) ?? deckId(), form, ...(name && { name }), tubes, ...depth, ...(offset && { offset }) }];
  });
  return lanes.length || decks.length ? { lanes, decks } : undefined;
}

function writeLayout(layout: SectionLayout | undefined) {
  if (!layout) return undefined;
  const ground = layout.lanes.map(writeStrip);
  if (!layout.decks.length) return ground;
  const levels = layout.decks.map(({ id, form, name, tubes, level, about, offset }) => ({
    id,
    form,
    ...(name && { name }),
    level: about ? `~${level}` : level,
    ...(offset && { offset }),
    tubes: tubes.map((tube) => tube.map(writeStrip)),
  }));
  return { ...(ground.length && { ground }), levels };
}

/** A project's sections as research, read back by `readSections` as they are. */
export const writeSections = (sections: readonly CrossSection[] = []): Raw[] =>
  sections.filter(hasLayout).map((section) => {
    const { id, name, at, bearing, from, source, osm, nvdb, drawn } = section;
    const [before, after] = [writeLayout(layoutOf(section, "before")), writeLayout(layoutOf(section, "after"))];
    return {
      id,
      ...(name && { name }),
      ...(at && { at, bearing }),
      ...(from && { from }),
      ...(before && { before }),
      ...(osm && { osm }),
      ...(nvdb && { nvdb }),
      ...(after && { after }),
      ...(drawn && { drawn }),
      ...(source && { source }),
    };
  });

/** The keys a section in research may have. */
export const sectionKeys = ["id", "name", "at", "toward", "bearing", "from", "before", "after", "source", "osm", "nvdb", "drawn"];

/** What the research script makes of the words an agent wrote; until it has, there's nothing to read. */
const unmade = "Stedet eller gata i dag er ikke slått opp ennå; kjør research-skriptets check";

/**
 * The sections `value` makes of those a project has: each it names by id
 * changed, the others kept, and the new ones after them. A side left out
 * stands as it was, and one that's `null` is taken away. What it couldn't use
 * is told to `warn`, in Norwegian.
 */
export function readSections(value: unknown, had: readonly CrossSection[], warn: (what: string) => void): CrossSection[] {
  if (!Array.isArray(value)) {
    warn("Gatesnittene må være en liste");
    return [...had];
  }
  const out = [...had];
  for (const item of value) {
    if (!isObject(item)) continue;
    const id = words(item.id, 42);
    const index = out.findIndex((one) => one.id === id);
    const old: CrossSection | undefined = out[index];
    const called = words(item.name, 120) ?? old?.name;
    const say = (what: string) => warn(`Gatesnittet${called ? ` «${called}»` : ""}: ${what}`);
    const place = (key: "at" | "from"): Point | undefined => {
      const point = item[key];
      if (point === undefined) return undefined;
      if (inNorway(point)) return point;
      say(typeof point === "string" ? unmade : "stedet er ikke et punkt i Norge");
      return undefined;
    };
    const next: CrossSection = { ...(old ?? { id: id && /^x-[a-z0-9-]{1,40}$/.test(id) ? id : sectionId() }) };
    if (called) next.name = called;
    const at = place("at");
    const bearing = typeof item.bearing === "number" && item.bearing >= 0 && item.bearing <= 360 ? item.bearing : undefined;
    // A place and the way it's looked along go together.
    if (at && bearing !== undefined) Object.assign(next, { at, bearing });
    else if (at) say(unmade);
    const from = place("from");
    if (from) next.from = from;
    for (const side of ["before", "after"] as const) {
      const given = item[side];
      if (given === undefined) continue;
      // Said to be none: a road since built has no planned side left.
      if (given === null) {
        Object.assign(next, withLayout(side, undefined), side === "before" && { osm: undefined, nvdb: undefined });
        continue;
      }
      if (given === "osm") {
        say(unmade);
        continue;
      }
      const layout = readLayout(given, say);
      if (!layout) continue;
      Object.assign(next, withLayout(side, layout));
      if (side === "before") {
        const day = words(item.osm, 10);
        next.osm = day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
        next.nvdb = next.osm && item.nvdb === true ? true : undefined;
      }
    }
    if (item.drawn !== undefined) next.drawn = item.drawn === true ? true : undefined;
    const source = words(item.source, 2000);
    if (source && /^https:\/\/[^\s/]+\.\S+$/.test(source)) next.source = source;
    else if (source) say(`kilden må være en https-lenke: ${source}`);
    if (!hasLayout(next)) say("mangler felt, i dag (before) eller planlagt (after)");
    else if (index >= 0) out[index] = next;
    else out.push(next);
  }
  return out;
}
