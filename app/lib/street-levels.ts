/**
 * The levels of a section (`Deck`) as built: how high and wide a tunnel, a
 * lid or a bridge is round its lanes, where its tubes lie beside each other,
 * and how several are stacked in a drawing. A bored tunnel's inside is
 * N500's normal profile for its width (T9,5, T14 …). In metres. Pure.
 */
import type { Project } from "./data";
import { type CrossSection, type Deck, type DeckForm, type Lane, type SectionLayout, deckId, deckInfo, totalWidth } from "./street";

/** Between two tubes: rock left standing, the wall they share, the air between two bridges. */
const between: Record<DeckForm, number> = { bore: 10, box: 0.8, bridge: 1.2 };
/** A lid's walls and roof, and how high it is inside; a bridge's slab; a tunnel's lining. */
export const boxWall = 0.8;
export const boxRoof = 1.2;
export const boxInside = 5.2;
export const bridgeSlab = 1.3;
export const lining = 0.45;

/**
 * N500's table of tunnel profiles: the total width, and how high over the
 * carriageway the roof's arc has its centre (below it for the widest). The
 * walls are arcs of 4.79 m, their centres 1.57 m up.
 */
const profiles: [width: number, roofAt: number][] = [
  [5.5, 3.171],
  [7.5, 2.481],
  [8.5, 1.981],
  [9.5, 1.213],
  [10.5, 0.664],
  [12.5, -0.466],
  [14, -1.294],
  [18, -3.6],
];
const wall = { radius: 4.79, up: 1.57 };
export type TunnelProfile = {
  width: number;
  /** The walls' arcs: how far out from the middle their centres lie (past it for a narrow one), how high, and their radius. */
  wall: { out: number; up: number; radius: number };
  roof: { up: number; radius: number };
  /** From the carriageway to the crown. */
  height: number;
};
export function tunnelProfile(width: number): TunnelProfile {
  const wide = Math.min(profiles[profiles.length - 1][0], Math.max(profiles[0][0], width));
  const at = Math.max(1, profiles.findIndex(([one]) => one >= wide));
  const [[w0, r0], [w1, r1]] = [profiles[at - 1], profiles[at]];
  const roofAt = r0 + ((r1 - r0) * (wide - w0)) / (w1 - w0);
  // The walls meet the carriageway's edges.
  const out = width / 2 - Math.sqrt(wall.radius ** 2 - wall.up ** 2);
  const apart = Math.hypot(out, wall.up - roofAt);
  // The roof touches the walls from outside them where it's the wider arc.
  const radius = out >= 0 ? wall.radius + apart : wall.radius - apart;
  return { width, wall: { out, ...wall }, roof: { up: roofAt, radius }, height: roofAt + radius };
}
/** The profile's outline from the carriageway's left edge over the crown to its right, up positive; `more` outside it. */
export function tunnelOutline(width: number, more = 0): [x: number, up: number][] {
  const { wall: side, roof } = tunnelProfile(width);
  // Where a wall's arc gives over to the roof's: on the line through both centres.
  const meet = side.out >= 0 ? Math.atan2(side.up - roof.up, side.out) : Math.atan2(roof.up - side.up, -side.out);
  const foot = Math.asin(-side.up / side.radius);
  const right: [number, number][] = [];
  for (let k = 0; k <= 10; k++) {
    const angle = foot + ((meet - foot) * k) / 10;
    right.push([side.out + Math.cos(angle) * (side.radius + more), side.up + Math.sin(angle) * (side.radius + more)]);
  }
  for (let k = 1; k <= 10; k++) {
    const angle = meet + ((Math.PI / 2 - meet) * k) / 10;
    right.push([Math.cos(angle) * (roof.radius + more), roof.up + Math.sin(angle) * (roof.radius + more)]);
  }
  return [...right.map(([x, up]): [number, number] => [-x, up]), ...right.slice(0, -1).reverse()];
}
/** "T14": the profile a tube is called by. */
export const profileName = (lanes: readonly Lane[]) => `T${String(Math.round(totalWidth(lanes) * 2) / 2).replace(".", ",")}`;

/** A level's tubes, each by where its left edge lies from the level's middle. */
export function tubesOf({ form, tubes }: Pick<Deck, "form" | "tubes">): { lanes: Lane[]; from: number; width: number }[] {
  const widths = tubes.map(totalWidth);
  let from = -(widths.reduce((sum, width) => sum + width, 0) + between[form] * (tubes.length - 1)) / 2;
  return tubes.map((lanes, i) => {
    const spot = { lanes, from, width: widths[i] };
    from += widths[i] + between[form];
    return spot;
  });
}
/** How far to each side of its middle a level reaches, its walls too. */
export function deckReach(deck: Pick<Deck, "form" | "tubes">) {
  const half = -(tubesOf(deck)[0]?.from ?? 0);
  return half + (deck.form === "box" ? boxWall : deck.form === "bore" ? 0.6 : 0.3);
}
/** How far over its carriageway a level reaches, and how far under. */
export function deckRise({ form, tubes }: Pick<Deck, "form" | "tubes">): { over: number; under: number } {
  if (form === "bridge") return { over: 0, under: bridgeSlab };
  if (form === "box") return { over: boxInside + boxRoof, under: boxWall };
  return { over: Math.max(...tubes.map((lanes) => tunnelProfile(totalWidth(lanes)).height)) + lining, under: 0.7 };
}
export const under = ({ form }: Pick<Deck, "form">) => form !== "bridge";

/** As much ground between two levels as is drawn; more is left out, with a mark for it. */
const mostGround = 5;
export type Stack = {
  /** Where each level is drawn, in metres under the ground, over it negative. */
  at: Map<string, number>;
  /** How far up and down it all reaches. */
  up: number;
  down: number;
  /** Where ground is left out, in the same metres. */
  cuts: number[];
};
/** Stacks a section's levels: `cover` is the least ground over the topmost under it, `foot` the room left under each for what's written there. */
export function stackOf(decks: readonly Deck[], cover: number, foot = 0): Stack {
  const at = new Map<string, number>();
  const cuts: number[] = [];
  let up = 0;
  for (const deck of decks.filter((one) => !under(one))) {
    at.set(deck.id, -Math.min(deck.level, 9));
    up = Math.max(up, Math.min(deck.level, 9));
  }
  // From the ground down, each as far under the one over it as it is.
  let real = 0;
  let drawn = 0;
  for (const deck of decks.filter(under).sort((a, b) => a.level - b.level)) {
    const rise = deckRise(deck);
    const gap = deck.level - rise.over - real;
    let shown = gap;
    // Side by side with one before it, it lies as far from that as it does.
    if (drawn === 0) shown = Math.max(gap, cover);
    else if (gap >= 0) shown = Math.max(gap - foot, 0.6);
    const most = mostGround + (drawn === 0 ? cover : 0);
    if (gap > most + 1) {
      shown = most;
      cuts.push(drawn + (drawn === 0 ? cover : 0) + mostGround / 2);
    }
    const place = drawn + shown + rise.over;
    at.set(deck.id, place);
    real = Math.max(real, deck.level + rise.under);
    drawn = Math.max(drawn, place + rise.under + foot);
  }
  return { at, up, down: drawn, cuts };
}

const cars = (dir: "forward" | "backward", count: number): Lane[] => Array.from({ length: count }, () => ({ kind: "car", width: 3.5, dir }));
/** A carriageway one way between its shoulders. */
export const oneWay = (dir: "forward" | "backward", count: number, shoulder = 1.75): Lane[] => [{ kind: "shoulder", width: shoulder }, ...cars(dir, count), { kind: "shoulder", width: shoulder }];
/** A new level as such a one usually is: two tubes with two lanes each, or a bridge with a lane each way. */
export const newDeck = (form: DeckForm): Deck => ({
  id: deckId(),
  form,
  tubes: form === "bridge" ? [[{ kind: "shoulder", width: 1 }, ...cars("backward", 1), ...cars("forward", 1), { kind: "shoulder", width: 1 }]] : [oneWay("backward", 2), oneWay("forward", 2)],
  level: deckInfo[form].level,
});
/** The same layout with nothing shared, to change. */
export const copyOf = ({ lanes, decks }: SectionLayout): SectionLayout => ({
  lanes: lanes.map((lane) => ({ ...lane })),
  decks: decks.map((deck) => ({ ...deck, tubes: deck.tubes.map((tube) => tube.map((lane) => ({ ...lane }))) })),
});

/**
 * A road taken under the ground: its traffic lanes in a tube each way, under
 * a lid or in the rock, and where they were, trees; what lay beside them
 * stays.
 */
export function buriedRoad({ lanes, decks }: SectionLayout, form: "bore" | "box"): SectionLayout {
  const traffic = (lane: Lane) => lane.kind === "car" || lane.kind === "bus";
  const carriage = lanes.map((lane) => traffic(lane) || lane.kind === "shoulder" || lane.kind === "median" || lane.kind === "buffer" || lane.kind === "noise" || lane.kind === "parking");
  const [first, last] = [lanes.findIndex(traffic), lanes.findLastIndex(traffic)];
  if (first < 0) return { lanes: [...lanes], decks: [...decks, newDeck(form)] };
  let [from, to] = [first, last];
  while (carriage[from - 1]) from--;
  while (carriage[to + 1]) to++;
  const tubes = (["backward", "forward"] as const).flatMap((dir) => {
    const own = lanes.filter((lane) => traffic(lane) && lane.dir === dir);
    return own.length ? [[{ kind: "shoulder", width: 1.75 } as Lane, ...own.map((lane): Lane => ({ ...lane, width: Math.max(3.5, lane.width) })), { kind: "shoulder", width: 1.75 } as Lane]] : [];
  });
  const freed = Math.round(totalWidth(lanes.slice(from, to + 1)) * 10) / 10;
  return {
    lanes: [...lanes.slice(0, from), { kind: "green", width: freed, trees: true }, ...lanes.slice(to + 1)],
    decks: [...decks, { id: deckId(), form, tubes: tubes.length ? tubes : newDeck(form).tubes, level: deckInfo[form].level }],
  };
}

/** Whether a road's sections are worth a profile along it: it leaves the ground somewhere. */
export const hasLevels = (sections: readonly CrossSection[]) => sections.some((section) => section.beforeDecks?.length || section.afterDecks?.length);
/** Whether a project's a road rather than a street, whose layouts then come first where it's edited. */
export const isRoad = ({ title, crossSections = [] }: Pick<Project, "title" | "crossSections">) =>
  /\bE\s?\d+|\bR(iks)?v\b\.?\s?\d+|motorve[ig]|tunnel/i.test(title) || hasLevels(crossSections) || crossSections.some(({ before = [], after = [] }) => [...before, ...after].some(({ kind }) => kind === "shoulder"));
