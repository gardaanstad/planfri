/**
 * A street's cross-section (gatesnitt): its strips from one side to the
 * other, each a kind and a width in metres, as a regulation plan draws its
 * tverrprofil. A street project holds one or more (`Project.crossSections`),
 * each today's layout and the planned one, where along the street it's cut
 * and the way it's looked along. Gatebilde reads OpenStreetMap's
 * streets into the same strips (`lib/osm-lanes.ts`), so one drawing
 * (`components/street-section.tsx`) shows both.
 *
 * Strips run left to right as seen looking along the street (`bearing`);
 * a lane's direction is `forward` (away from the viewer, the way of
 * `bearing`) or `backward` (towards them). Traffic keeps right, so on an
 * ordinary two-way street the backward lanes are on the left.
 */
import { sectionLetter } from "./section-letter";
import type { Point } from "./data";

export const laneKinds = [
  "walk",
  "plaza",
  "platform",
  "edge",
  "cycle",
  "cycleway",
  "car",
  "bus",
  "tram",
  "parking",
  "green",
  "median",
  "buffer",
  "shoulder",
  "noise",
  "unknown",
] as const;
export type LaneKind = (typeof laneKinds)[number];
export type LaneDirection = "forward" | "backward" | "both";

export type Lane = {
  kind: LaneKind;
  /** Metres across, to a centimetre. */
  width: number;
  /** Its width is an estimate: neither a plan nor a measurement says it. */
  about?: true;
  /** For traffic: which way it runs (`both` for a two-way cycleway, a shared lane). */
  dir?: LaneDirection;
  /** A car or bus lane the tram runs in too. */
  rails?: true;
  /** A green strip with trees in it. */
  trees?: true;
  /** A cycleway walkers share: a gang- og sykkelvei. */
  shared?: true;
  /** A median or a divider with a guard rail in it. */
  barrier?: true;
};

/** What a road off the ground runs in or on: a tunnel through rock, a concrete one under a lid, a bridge. */
export const deckForms = ["bore", "box", "bridge"] as const;
export type DeckForm = (typeof deckForms)[number];
/**
 * A level of a section over or under its ground: a motorway under a lid
 * with a park on it, a tunnel in the rock, a bridge. A section may have
 * several, one over the other.
 */
export type Deck = {
  /** Its own, kept through edits and from today's layout to the planned: `d-` and eight hex digits. */
  id: string;
  form: DeckForm;
  /** "Høviktunnelen". */
  name?: string;
  /** Its tubes, or its spans side by side, from the left, each with its strips. */
  tubes: Lane[][];
  /** How far its carriageway lies under the ground, or a bridge's over it, in metres. */
  level: number;
  /** It isn't known: drawn as such ones usually lie, or as far apart as OpenStreetMap says they go over each other, and not told. */
  about?: true;
  /** How far its middle lies to the right of the ground's, in metres. */
  offset?: number;
};
/** A side of a section: the strips on the ground, and what's over and under them. */
export type SectionLayout = { lanes: Lane[]; decks: Deck[] };

/**
 * One cut across a street: how it lies today and how it's planned, each
 * left out where not known.
 */
export type CrossSection = {
  /** Its own, kept through edits: `x-` and eight hex digits. */
  id: string;
  /** Where it's cut, when the street changes along it: "Ved Olaf Ryes plass". */
  name?: string;
  /** Today's layout, on the ground, and its levels over and under it. */
  before?: Lane[];
  beforeDecks?: Deck[];
  /** The planned one. */
  after?: Lane[];
  afterDecks?: Deck[];
  /** A point on the street's middle where it's cut, `[lat, lng]`. */
  at?: Point;
  /** The way it's looked along, in degrees clockwise from north. */
  bearing?: number;
  /** Where along the line it takes over from the section before it: a tunnel's portal. Half way between the two where not said. */
  from?: Point;
  /** The page the plan's own cross-section is on, https. */
  source?: string;
  /** Today's read off OpenStreetMap, on this day (`2026-12-21`), not drawn by hand. */
  osm?: string;
  /** Its widths Statens vegvesen's measurements (NVDB), where they have them. */
  nvdb?: true;
  /** The planned one's cut from the project's map drawing, across all that's drawn there (map-drawing/section-cut.ts): it's on the page alone, and what's drawn is on the map. */
  drawn?: true;
};

/** The shares a street's width is divided into, in the order they're told. */
export const laneGroups = ["walk", "cycle", "transit", "car", "parking", "green", "other"] as const;
export type LaneGroup = (typeof laneGroups)[number];

type KindInfo = {
  /** Its name, in a sentence's middle: lower case; and of more than one, where that's another word. */
  name: string;
  plural?: string;
  group: LaneGroup;
  /** What a new one is wide. */
  width: number;
  /** Whether it carries traffic one way or the other. */
  directed?: boolean;
  /** The way a new one runs, where directed. */
  dir?: LaneDirection;
  /** Raised a kerb above the carriageway. */
  raised?: boolean;
  /** Paved for traffic: drawn as the carriageway, between its kerbs. */
  carriageway?: boolean;
};

export const kindInfo: Record<LaneKind, KindInfo> = {
  walk: { name: "fortau", group: "walk", width: 2.5, raised: true },
  plaza: { name: "gangareal", plural: "gangarealer", group: "walk", width: 6, raised: true },
  platform: { name: "plattform", plural: "plattformer", group: "transit", width: 3, raised: true },
  edge: { name: "kantsone", plural: "kantsoner", group: "walk", width: 1.5, raised: true },
  cycle: { name: "sykkelfelt", group: "cycle", width: 1.8, directed: true, dir: "forward", carriageway: true },
  cycleway: { name: "sykkelvei", plural: "sykkelveier", group: "cycle", width: 2.5, directed: true, dir: "forward", raised: true },
  car: { name: "kjørefelt", group: "car", width: 3.25, directed: true, dir: "forward", carriageway: true },
  bus: { name: "kollektivfelt", group: "transit", width: 3.25, directed: true, dir: "forward", carriageway: true },
  tram: { name: "trikkespor", group: "transit", width: 3.25, directed: true, dir: "forward", carriageway: true },
  parking: { name: "parkering", group: "parking", width: 2, carriageway: true },
  green: { name: "grøntrabatt", plural: "grøntrabatter", group: "green", width: 2, raised: true },
  median: { name: "midtdeler", plural: "midtdelere", group: "other", width: 1.5, raised: true },
  buffer: { name: "skillerabatt", plural: "skillerabatter", group: "other", width: 0.8, raised: true },
  shoulder: { name: "skulder", plural: "skuldre", group: "car", width: 2.75, carriageway: true },
  noise: { name: "støyskjerm", plural: "støyskjermer", group: "other", width: 0.5, raised: true },
  unknown: { name: "annet", group: "other", width: 1 },
};

type Named = Pick<Lane, "kind" | "trees" | "rails" | "dir" | "shared" | "barrier">;
/** A lane's name in a sentence, or of several like it. */
export function laneName(lane: Named, several = false) {
  const { name, plural = name } = kindInfo[lane.kind];
  if (lane.kind === "green" && lane.trees) return several ? "trerekker" : "trerekke";
  if (lane.rails) return `${name} med trikk`;
  if (lane.barrier) return `${several ? plural : name} med rekkverk`;
  if (lane.kind === "cycleway" && lane.shared) return several ? "gang- og sykkelveier" : "gang- og sykkelvei";
  if (lane.kind === "cycleway" && lane.dir === "both") return several ? "tosidige sykkelveier" : "tosidig sykkelvei";
  return several ? plural : name;
}

const compass = ["nord", "nordøst", "øst", "sørøst", "sør", "sørvest", "vest", "nordvest"];
/** The way a bearing points, by the compass. */
export const compassName = (bearing: number) => compass[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];

/** Its name as it stands alone, a capital first. */
export const kindLabel = (lane: Named) => {
  const name = laneName(lane);
  return name[0].toUpperCase() + name.slice(1);
};

export const groupLabel: Record<LaneGroup, string> = {
  walk: "Gående og opphold",
  cycle: "Sykkel",
  transit: "Kollektiv",
  car: "Biltrafikk",
  parking: "Parkering",
  green: "Grønt",
  other: "Annet",
};

/** The width all its strips take, to a centimetre. */
export function totalWidth(lanes: readonly Lane[]) {
  return Math.round(lanes.reduce((sum, lane) => sum + lane.width, 0) * 100) / 100;
}

/** The uses a strip is for: two where it's shared half and half, as a lane the tram runs in and a path for walkers and cyclists are. */
export const groupsOf = ({ kind, rails, shared }: Lane): readonly LaneGroup[] =>
  rails ? ["transit", kindInfo[kind].group] : shared ? ["walk", "cycle"] : [kindInfo[kind].group];

/** How a street's width is shared among its uses, in metres, every group. */
export function allocation(lanes: readonly Lane[]): Record<LaneGroup, number> {
  const shares = Object.fromEntries(laneGroups.map((group) => [group, 0])) as Record<LaneGroup, number>;
  for (const lane of lanes) {
    const groups = groupsOf(lane);
    for (const group of groups) shares[group] += lane.width / groups.length;
  }
  return shares;
}

/** The same as whole percents that add up to 100: those rounded furthest down get what's left over. */
export function percentages(shares: Record<LaneGroup, number>): Record<LaneGroup, number> {
  const total = laneGroups.reduce((sum, group) => sum + shares[group], 0) || 1;
  const exact = laneGroups.map((group) => ({ group, value: (shares[group] / total) * 100 }));
  const out = Object.fromEntries(exact.map(({ group, value }) => [group, Math.floor(value)])) as Record<LaneGroup, number>;
  const left = 100 - laneGroups.reduce((sum, group) => sum + out[group], 0);
  for (const { group } of exact.sort((a, b) => (b.value % 1) - (a.value % 1)).slice(0, left)) out[group]++;
  return out;
}

/** Metres as they're told, to a centimetre, so what's added and taken away adds up as it reads. */
const told = (width: number) => Math.round(width * 100) / 100;
/** How much more of the width each use gets, or less, in metres: 0 where it's as it was. */
export function allocationChange(before: readonly Lane[], after: readonly Lane[]): Record<LaneGroup, number> {
  const [was, is] = [allocation(before), allocation(after)];
  return Object.fromEntries(laneGroups.map((group) => [group, told(told(is[group]) - told(was[group]))])) as Record<LaneGroup, number>;
}
/** A change with its sign: "+0,6 m", "−4 m". */
export const changeText = (change: number, unit = "m", digits = 2) => `${change < 0 ? "−" : "+"}${metres(Math.abs(change), digits)} ${unit}`;

/** Metres as a Norwegian drawing writes them: "3,25", "12,5", "2". */
export function metres(width: number, digits = 2) {
  const rounded = Math.round(width * 10 ** digits) / 10 ** digits;
  return String(rounded).replace(".", ",");
}

/** A strip's width in a sentence: "2,5 m", "ca. 2,5 m" where it's an estimate. */
export const widthText = ({ width, about }: Pick<Lane, "width" | "about">) => `${about ? "ca. " : ""}${metres(width)} m`;
/** All of them together: an estimate where any of them is. */
export const totalText = (lanes: readonly Lane[]) => widthText({ width: Math.round(totalWidth(lanes) * 10) / 10, about: lanes.some((lane) => lane.about) || undefined });

/** A new lane of `kind`, as wide as one usually is. */
export function newLane(kind: LaneKind, dir?: LaneDirection): Lane {
  const info = kindInfo[kind];
  return { kind, width: info.width, ...(info.directed && { dir: dir ?? info.dir }), ...(kind === "green" && { trees: true }) };
}

/** An id of eight hex digits after a letter that says what of. */
export function shortId(prefix: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `${prefix}-${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
/** A new section's id. */
export const sectionId = () => shortId("x");
export const deckId = () => shortId("d");

/** As many levels as a section has over and under its ground, and tubes as a level has (community-rules.ts). */
export const mostDecks = 4;
export const mostTubes = 6;
/** How far a level may be from the ground, in metres. */
export const levelRange = { min: 1, max: 80 } as const;
/** What a new one is, beyond its lanes. */
export const deckInfo: Record<DeckForm, { name: string; level: number; /** How its level reads: "22 m ned". */ way: string; /** Where its traffic runs. */ where: string }> = {
  bore: { name: "Fjelltunnel", level: 18, way: "ned", where: "i tunnel" },
  box: { name: "Lokk", level: 8, way: "ned", where: "under lokk" },
  bridge: { name: "Bru", level: 6.5, way: "opp", where: "på bru" },
};

/**
 * The lane as stored: its width rounded to a centimetre and kept within
 * reason, flags only where they mean something.
 */
export function cleanLane(lane: Lane): Lane {
  const info = kindInfo[lane.kind];
  const width = Math.min(60, Math.max(0.1, Math.round(lane.width * 100) / 100));
  return {
    kind: lane.kind,
    width,
    ...(lane.about && { about: true }),
    ...(info.directed && lane.dir && { dir: lane.dir }),
    ...(lane.rails && (lane.kind === "car" || lane.kind === "bus") && { rails: true }),
    ...(lane.trees && lane.kind === "green" && { trees: true }),
    ...(lane.shared && lane.kind === "cycleway" && { shared: true }),
    ...(lane.barrier && takesBarrier(lane.kind) && { barrier: true }),
  };
}
/** Whether a guard rail stands in such a strip. */
export const takesBarrier = (kind: LaneKind) => kind === "median" || kind === "buffer";

function cleanDeck({ id, form, name, tubes, level, about, offset }: Deck): Deck {
  const called = name?.trim();
  const aside = Math.round((offset ?? 0) * 10) / 10;
  return {
    id,
    form,
    ...(called && { name: called }),
    tubes: tubes.filter((lanes) => lanes.length).map((lanes) => lanes.map(cleanLane)),
    level: Math.min(levelRange.max, Math.max(levelRange.min, Math.round(level * 10) / 10)),
    ...(about && { about }),
    ...(aside && { offset: aside }),
  };
}
const cleanDecks = (decks: readonly Deck[] = []) => decks.map(cleanDeck).filter(({ tubes }) => tubes.length);
const cleanPoint = ([lat, lng]: Point): Point => [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6];

export function cleanSection(section: CrossSection): CrossSection {
  const name = section.name?.trim();
  const source = section.source?.trim();
  const [beforeDecks, afterDecks] = [cleanDecks(section.beforeDecks), cleanDecks(section.afterDecks)];
  return {
    id: section.id,
    ...(name && { name }),
    ...(section.before?.length && { before: section.before.map(cleanLane) }),
    ...(beforeDecks.length && { beforeDecks }),
    ...(section.after?.length && { after: section.after.map(cleanLane) }),
    ...(afterDecks.length && { afterDecks }),
    ...(section.at && { at: cleanPoint(section.at) }),
    ...(section.bearing !== undefined && { bearing: Math.round((((section.bearing % 360) + 360) % 360) * 10) / 10 }),
    ...(section.from && section.at && { from: cleanPoint(section.from) }),
    ...(source && { source }),
    ...(section.osm && (section.before?.length || beforeDecks.length) && { osm: section.osm, ...(section.nvdb && { nvdb: section.nvdb }) }),
    ...(section.drawn && (section.after?.length || afterDecks.length) && { drawn: section.drawn }),
  };
}

const noLanes: Lane[] = [];
const noDecks: Deck[] = [];
/** One side of a section: its strips on the ground and its levels; none where neither is known. */
export function layoutOf(section: Pick<CrossSection, "before" | "beforeDecks" | "after" | "afterDecks">, side: "before" | "after"): SectionLayout | undefined {
  const lanes = section[side];
  const decks = section[side === "before" ? "beforeDecks" : "afterDecks"];
  return lanes?.length || decks?.length ? { lanes: lanes ?? noLanes, decks: decks ?? noDecks } : undefined;
}
/** The same put back in a section. */
export const withLayout = (side: "before" | "after", layout: SectionLayout | undefined): Partial<CrossSection> => ({
  [side]: layout?.lanes.length ? layout.lanes : undefined,
  [side === "before" ? "beforeDecks" : "afterDecks"]: layout?.decks.length ? layout.decks : undefined,
});
/** Whether a section shows anything: a layout, today's or planned. */
export const hasLayout = (section: CrossSection) => Boolean(layoutOf(section, "before") || layoutOf(section, "after"));

/** The two layouts of a project's first section that has both on the ground, if one does. */
export function comparedSection({ crossSections = [] }: { crossSections?: readonly CrossSection[] }) {
  for (const section of crossSections.filter(hasLayout)) {
    const [before, after] = [layoutOf(section, "before"), layoutOf(section, "after")];
    if (before?.lanes.length && after?.lanes.length) return { before, after };
  }
  return undefined;
}

/** The two uses whose width changes most, by half a metre or more: "+2 m grønt". */
export function largestChanges(before: SectionLayout, after: SectionLayout) {
  const change = allocationChange(before.lanes, after.lanes);
  return laneGroups
    .filter((group) => group !== "other" && Math.abs(change[group]) >= 0.5)
    .sort((a, b) => Math.abs(change[b]) - Math.abs(change[a]))
    .slice(0, 2)
    .map((group) => `${changeText(change[group], "m", 1)} ${groupLabel[group].toLowerCase()}`);
}

/**
 * The strips as the map lays them out: each one's edges, in metres from the
 * street's middle line (negative to the left as it's looked along), the
 * carriageway centred on it as OpenStreetMap draws a street.
 */
export function laneOffsets(lanes: readonly Lane[], centre = carriageCentre(lanes)) {
  let left = -centre;
  return lanes.map((lane) => {
    const from = left;
    left += lane.width;
    return { lane, from, to: left };
  });
}

/** Where the carriageway's middle lies from the section's left edge, in metres. */
export function carriageCentre(lanes: readonly Lane[]) {
  let first = -1;
  let last = -1;
  for (const [index, lane] of lanes.entries())
    if (kindInfo[lane.kind].carriageway) {
      if (first < 0) first = index;
      last = index;
    }
  if (first < 0) return totalWidth(lanes) / 2;
  let start = 0;
  for (let i = 0; i < first; i++) start += lanes[i].width;
  let end = start;
  for (let i = first; i <= last; i++) end += lanes[i].width;
  return (start + end) / 2;
}

const motor = (lane: Lane) => lane.kind === "car" || lane.kind === "bus";
/**
 * The colour of the line painted between two strips side by side, the first
 * on the left, as Norway paints them: yellow between the two ways, and by
 * the shoulder on a driver's left; white between lanes the same way and by
 * the one on the right.
 */
export function lineBetween(left: Lane, right: Lane): "white" | "yellow" | undefined {
  const traffic = (lane: Lane) => motor(lane) || lane.kind === "cycle";
  if (motor(left) && right.kind === "shoulder") return left.dir === "backward" ? "yellow" : "white";
  if (left.kind === "shoulder" && motor(right)) return right.dir === "forward" ? "yellow" : "white";
  if (!traffic(left) || !traffic(right)) return undefined;
  if (left.kind === "cycle" || right.kind === "cycle") return "white";
  return left.dir && right.dir && left.dir !== "both" && right.dir !== "both" && left.dir !== right.dir ? "yellow" : "white";
}

/** The section's lanes turned round, as seen looking the other way along it. */
export function turned(lanes: readonly Lane[]): Lane[] {
  const flip: Record<LaneDirection, LaneDirection> = { forward: "backward", backward: "forward", both: "both" };
  return [...lanes].reverse().map((lane) => (lane.dir ? { ...lane, dir: flip[lane.dir] } : lane));
}

/** A street's lanes by kind, those alike counted: "2 kjørefelt · sykkelfelt · fortau". */
export function lanesText(lanes: readonly Lane[]) {
  const counts = new Map<string, { lane: Lane; count: number }>();
  for (const lane of lanes) {
    if (lane.kind === "unknown") continue;
    const name = laneName(lane);
    const now = counts.get(name);
    if (now) now.count++;
    else counts.set(name, { lane, count: 1 });
  }
  // Parking on both sides is parking.
  return [...counts].map(([name, { lane, count }]) => (count > 1 && lane.kind !== "parking" ? `${count} ${laneName(lane, true)}` : name)).join(" · ");
}
/** What a street holds, in a few words: its lanes, then its width. */
export const laneSummary = (lanes: readonly Lane[]) => [lanesText(lanes), totalText(lanes)].filter(Boolean).join(" · ");

const ways = (lanes: readonly Lane[]) => lanes.filter(({ kind }) => kind === "car" || kind === "bus").length;
/** How far a level lies from the ground: "22 m ned"; nothing where no one has said. */
export const levelText = ({ form, level, about }: Pick<Deck, "form" | "level" | "about">) => (about ? undefined : `${metres(level, 1)} m ${deckInfo[form].way}`);
/** What a level is, in a few words: "Høviktunnelen · 3 + 3 kjørefelt · 22 m ned". */
export function deckSummary({ form, name, tubes, level, about }: Deck) {
  const counts = tubes.map(ways);
  return [name ?? deckInfo[form].name, counts.some(Boolean) ? `${counts.join(" + ")} kjørefelt` : tubes.map(laneSummary).join(" + "), levelText({ form, level, about })].filter(Boolean).join(" · ");
}
/** What a side of a section holds, on the ground and over and under it. */
export const layoutSummary = ({ lanes, decks }: SectionLayout) => [lanes.length && laneSummary(lanes), ...decks.map(deckSummary)].filter(Boolean).join("; ");
/** What lies between and beside a street's lanes and is seen in its drawing: left out of its caption. */
const quietKinds = new Set<LaneKind>(["shoulder", "noise", "median", "buffer"]);
/** The same short, where it's drawn beside: "3 + 3 kjørefelt i tunnel · 34 m på bakken", all in one form of level told together. */
export function layoutCaption({ lanes, decks }: SectionLayout) {
  if (!decks.length) return [lanesText(lanes.filter(({ kind }) => !quietKinds.has(kind))), totalText(lanes)].filter(Boolean).join(" · ");
  const forms = [...new Set(decks.map(({ form }) => form))];
  const running = forms.map((form) => {
    const tubes = decks.filter((deck) => deck.form === form).flatMap((deck) => deck.tubes);
    return `${tubes.some(ways) ? `${tubes.map(ways).join(" + ")} kjørefelt` : lanesText(tubes.flat())} ${deckInfo[form].where}`;
  });
  return [...running, lanes.length && `${totalText(lanes)} på bakken`].filter(Boolean).join(" · ");
}
/** A caption that breaks only between what it tells: never between a figure and what it's of, nor before the dot after it. */
export const unbroken = (text: string) => text.replace(/ca\. (?=\d)/g, "ca.\u00a0").replace(/(\d) (?=\p{L})/gu, "$1\u00a0").replaceAll(" · ", "\u00a0· ");
/** How many lanes run off the ground, in its tunnels and under its lids or on its bridges. */
export const lanesOff = (decks: readonly Deck[], where: "under" | "over") =>
  decks.filter(({ form }) => (form === "bridge") === (where === "over")).reduce((sum, { tubes }) => sum + tubes.flat().filter(({ kind }) => kindInfo[kind].directed).length, 0);

/** The most traffic lanes side by side one way: how big a road it is, whatever else runs beside it. */
function abreast(lanes: readonly Lane[]) {
  let most = 0;
  let row: Lane[] = [];
  for (const lane of lanes) {
    // What's past a strip that's raised is another road.
    row = kindInfo[lane.kind].carriageway ? [...row, lane] : [];
    for (const dir of ["forward", "backward"] as const) most = Math.max(most, row.filter((one) => motor(one) && one.dir === dir).length);
  }
  return most;
}
/**
 * The level the road itself runs in, which the project's line follows: the
 * one with most lanes abreast, the ground where they're alike, unless a
 * broad road off it has shoulders and what's on it none: a roundabout over
 * or under the road, or the like.
 */
export function mainDeck({ lanes, decks }: SectionLayout): Deck | undefined {
  const shouldered = (all: readonly Lane[]) => all.some(({ kind }) => kind === "shoulder");
  const [ground, plain] = [abreast(lanes), !shouldered(lanes)];
  return decks
    .map((deck) => ({ deck, count: Math.max(0, ...deck.tubes.map(abreast)) }))
    .map((one) => (one.count > 1 && one.count === ground && plain && one.deck.tubes.every(shouldered) ? { ...one, count: ground + 0.5 } : one))
    // With nothing on the ground it's off it, whatever runs there: a tram's tunnel.
    .reduce<{ deck?: Deck; count: number }>((a, b) => (b.count > a.count ? b : a), { count: lanes.length ? ground : -1 }).deck;
}

/** A side of a section turned round, as `turned` does its strips. */
export const turnedLayout = ({ lanes, decks }: SectionLayout): SectionLayout => ({
  lanes: turned(lanes),
  decks: decks.map((deck) => ({ ...deck, tubes: deck.tubes.map(turned).reverse(), ...(deck.offset && { offset: -deck.offset }) })),
});

export { sectionLetter };

/** A project's sections in a line, each by what its layouts hold. */
export function sectionsSummary(sections: readonly CrossSection[] | undefined) {
  if (!sections?.length) return "–";
  return sections
    .map((section, index) => {
      const [before, after] = [layoutOf(section, "before"), layoutOf(section, "after")];
      const layouts = [before && `i dag ${layoutSummary(before)}`, after && `planlagt ${layoutSummary(after)}`].filter(Boolean);
      return `Snitt ${sectionLetter(index)}: ${layouts.join("; ")}`;
    })
    .join(". ");
}

const parts = {
  before: "gata i dag",
  after: "planlagt gate",
  name: "navn",
  at: "sted",
  bearing: "retning",
  from: "strekning",
  source: "kilde",
} as const satisfies Partial<Record<keyof CrossSection, string>>;
/** What of a section a part's change shows in: a layout's levels with its strips. */
const partOf = (section: CrossSection, key: keyof typeof parts) => JSON.stringify(key === "before" || key === "after" ? layoutOf(section, key) : section[key]);
export type SectionChange = {
  id: string;
  was?: CrossSection;
  is?: CrossSection;
  /** The letter it had, or a new one's. */
  letter: string;
  /** What of it changed, of one there before and after. */
  parts: (keyof typeof parts)[];
};
/** The sections a change adds, takes away or touches, in their order. */
export function sectionChanges(before: readonly CrossSection[] = [], after: readonly CrossSection[] = []): SectionChange[] {
  const [olds, news] = [before.map(cleanSection), after.map(cleanSection)];
  return [...new Set([...olds, ...news].map(({ id }) => id))].flatMap((id) => {
    const [old, now] = [olds.findIndex((one) => one.id === id), news.findIndex((one) => one.id === id)];
    const [was, is] = [olds[old], news[now]] as (CrossSection | undefined)[];
    const changed = was && is ? (Object.keys(parts) as (keyof typeof parts)[]).filter((key) => partOf(was, key) !== partOf(is, key)) : [];
    if (was && is && !changed.length) return [];
    return [{ id, was, is, letter: sectionLetter(old < 0 ? now : old), parts: changed }];
  });
}
/** The same in words: "Snitt A: planlagt gate og kilde. Snitt B lagt til." */
export function sectionsChange(before: readonly CrossSection[] | undefined, after: readonly CrossSection[] | undefined) {
  const list = new Intl.ListFormat("nb");
  return sectionChanges(before, after)
    .map(({ was, is, letter, parts: changed }) => {
      if (!was) return `Snitt ${letter} lagt til.`;
      if (!is) return `Snitt ${letter} fjernet.`;
      return `Snitt ${letter}: ${list.format(changed.map((key) => parts[key]))}.`;
    })
    .join(" ");
}

type Streetish = { categories: readonly string[]; geometryType: "area" | "line"; crossSections?: CrossSection[] };
const isStreet = ({ categories }: Streetish) =>
  (categories.includes("Samferdsel") && !categories.some((c) => ["Jernbane", "T-bane", "Havn", "Luftfart"].includes(c))) ||
  categories.some((c) => ["Vei", "Sykkel og gange", "Sporvei", "Kollektiv"].includes(c));
/** Whether a project is a street the editor offers sections for: a line in a street's categories, or one that has them. */
export const takesSections = (project: Streetish) =>
  Boolean(project.crossSections?.length) || (project.geometryType === "line" && (isStreet(project) || project.categories.includes("Byrom og park")));

/** Whether the editor offers a map drawing: a line or an area in Samferdsel or Byutvikling, or one that has it. */
export const takesDrawing = ({ categories, mapDrawing }: Streetish & { mapDrawing?: unknown }) => Boolean(mapDrawing) || categories.includes("Samferdsel") || categories.includes("Byutvikling") || categories.includes("Byrom og park");

/** A road, street or cycleway drawn as a line, whose roads OpenStreetMap may have as coming. */
export const isBuiltAsRoad = ({ categories, geometryType, geometry }: Streetish & { geometry: readonly unknown[] }) =>
  geometryType === "line" && geometry.length > 1 && (categories.includes("Vei") || categories.includes("Sykkel og gange"));

/** A street or road drawn as a line that shows no section yet. */
export const lacksSections = (project: Streetish & { programme?: boolean; geometry: readonly unknown[] }) =>
  !project.programme && project.geometryType === "line" && project.geometry.length > 1 && takesSections(project) && !project.crossSections?.some(hasLayout);

/** Every street project's planned layouts, as `/api/gater/planer` serves them. */
export type StreetPlans = {
  projectId: string;
  title: string;
  /** None for an area. */
  line: Point[];
  /** Those with a planned layout. */
  sections: { id: string; at?: Point; bearing?: number; from?: Point; after?: Lane[]; afterDecks?: Deck[] }[];
  /** What's drawn on the map besides (map-drawing/model.ts): where it lies, and the version it's asked for by (`/api/gater/planer/<id>?v=`). */
  drawn?: { box: [south: number, west: number, north: number, east: number]; v: string };
}[];
