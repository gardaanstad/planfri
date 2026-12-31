/**
 * What of a street the map shows beside the page, kept outside React so the
 * project's page and the explorer's map share it without threading props
 * through both: the open project's sections, its roads where they're
 * drawn, and whether they show today's layout or the planned,
 * which the map lays along the project's line; what of it was chosen to show, which its address keeps;
 * and asks to bring a place on it into view.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Point, Status } from "./data";
import type { MapDrawing } from "./map-drawing/model";
import { sectionLetter } from "./section-letter";
import type { CrossSection } from "./street";

export type SectionSide = "before" | "after";

export type OpenStreet = {
  projectId: string;
  /** Its title, that says which road it's about. */
  title?: string;
  /** Where its project stands, as it's edited: the colour it's outlined in. Else as the map has it. */
  status?: Status;
  /** The project's line, `[lat, lng]`; a planned layout is laid along it. */
  line: Point[];
  sections: CrossSection[];
  /** The section shown on the page. */
  current: number;
  /** Its roads as they'll lie, where they're drawn: they show as planned in place of its sections. */
  drawing?: MapDrawing;
  side: SectionSide;
};

/** The streets open, the last opened last: a project's page, and over it the editor of a new one. */
let open: readonly OpenStreet[] = [];
const listeners = new Set<() => void>();
const nothing: Omit<OpenStreet, "projectId"> = { line: [], sections: [], current: 0, side: "after" };

/**
 * What of a project's street its page or an editor of a part of it has now,
 * over what was there; with neither sections nor roads left, none of it, and
 * the one it was opened over shows again.
 */
export function setOpenStreet(projectId: string, part: Partial<Omit<OpenStreet, "projectId">>) {
  const at = open.findIndex((one) => one.projectId === projectId);
  const was = open[at] ?? { projectId, ...nothing };
  const now = { ...was, ...part };
  const gone = !now.sections.length && !now.drawing;
  if (at < 0 ? gone : !gone && (Object.keys(now) as (keyof OpenStreet)[]).every((key) => now[key] === was[key])) return;
  if (gone) open = open.filter((_, i) => i !== at);
  else open = at < 0 ? [...open, now] : open.map((one, i) => (i === at ? now : one));
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** The street open on top; or a project's own, for the map its line is drawn on. */
export function useOpenStreet(projectId?: string) {
  const read = () => (projectId === undefined ? open.at(-1) : open.find((one) => one.projectId === projectId));
  return useSyncExternalStore(subscribe, read, () => undefined);
}

/**
 * What of a project's street its reader chose to show: a section, today's
 * layout. Nothing chosen, its first and the planned.
 */
export type StreetChoice = { section?: number; side?: "before" };
const choices = new Map<string, StreetChoice>();
const choosers = new Set<() => void>();
const noChoice: StreetChoice = {};
export const streetChoice = (projectId: string) => choices.get(projectId) ?? noChoice;
/** Chooses, over what was chosen before; with nothing given, all as at first. */
export function chooseStreet(projectId: string, choice?: StreetChoice) {
  const was = streetChoice(projectId);
  const now = choice ? { ...was, ...choice } : noChoice;
  if (now.section === was.section && now.side === was.side) return;
  choices.set(projectId, now);
  for (const listener of choosers) listener();
}
export function onStreetChosen(listener: () => void) {
  choosers.add(listener);
  return () => void choosers.delete(listener);
}
export const useStreetChoice = (projectId: string) =>
  useSyncExternalStore(
    onStreetChosen,
    () => streetChoice(projectId),
    () => noChoice,
  );

/** The same in an address: `snitt=b`, `vis=idag`. */
export function streetChoiceIn(params: Pick<URLSearchParams, "get">): StreetChoice {
  const letter = params.get("snitt")?.toLowerCase() ?? "";
  return {
    section: /^[a-z]$/.test(letter) ? letter.charCodeAt(0) - 97 : undefined,
    side: params.get("vis") === "idag" ? "before" : undefined,
  };
}
export const streetChoiceParams = ({ section, side }: StreetChoice): [name: string, value: string][] => [
  ...(section ? [["snitt", sectionLetter(section).toLowerCase()] as [string, string]] : []),
  ...(side ? [["vis", "idag"] as [string, string]] : []),
];

/** Asks for a place on a street, where a section's cut: the map comes in close over it, or over the corners of all that's asked for. */
const requests = new Set<(places: Point[]) => void>();
export function showOnMap(places: Point[]) {
  for (const listener of requests) listener(places);
}
export function onShowOnMap(listener: (places: Point[]) => void) {
  requests.add(listener);
  return () => void requests.delete(listener);
}

/**
 * A part of a street edited, for the map its project is drawn on: `bring`
 * comes in close over it, once for each and not where it's well in view;
 * `follow` pans along as it's moved; `ask`, pressed for, always comes.
 */
export type DrawnPart = { projectId: string; id: string; places: Point[]; how: "bring" | "follow" | "ask" };
const shown = new Set<(part: DrawnPart) => void>();
export function showOnDrawing(part: DrawnPart) {
  for (const listener of shown) listener(part);
}
export function onShowOnDrawing(listener: (part: DrawnPart) => void) {
  shown.add(listener);
  return () => void shown.delete(listener);
}

/** A mark of a street's pressed on the map: a section's letter, or where it takes over from the one before. */
export type StreetMark = { projectId: string; kind: "section" | "takeover"; id: string };
const presses = new Set<(mark: StreetMark) => void>();
export function pressMark(mark: StreetMark) {
  for (const listener of presses) listener(mark);
}
function onMarkPressed(listener: (mark: StreetMark) => void) {
  presses.add(listener);
  return () => void presses.delete(listener);
}
/** Hears the marks of one project's street pressed. */
export function useMarkPressed(projectId: string, onPress: (mark: StreetMark) => void) {
  const latest = useRef(onPress);
  useEffect(() => {
    latest.current = onPress;
  });
  useEffect(() => onMarkPressed((mark) => mark.projectId === projectId && latest.current(mark)), [projectId]);
}

/** A mark dragged on the map its project is drawn on, along the line: where it's held, and the way the line heads there. */
export type MarkMove = { mark: StreetMark; at: Point; bearing?: number; /** `drop` as it's let go there, `cancel` where the drag is given up. */ phase: "move" | "drop" | "cancel" };
const moves = new Set<(move: MarkMove) => void>();
export function moveMark(move: MarkMove) {
  for (const listener of moves) listener(move);
}
/** Hears the marks of one project's street dragged. */
export function useMarkMoved(projectId: string, onMove: (move: MarkMove) => void) {
  const latest = useRef(onMove);
  useEffect(() => {
    latest.current = onMove;
  });
  useEffect(() => {
    const listener = (move: MarkMove) => move.mark.projectId === projectId && latest.current(move);
    moves.add(listener);
    return () => void moves.delete(listener);
  }, [projectId]);
}
