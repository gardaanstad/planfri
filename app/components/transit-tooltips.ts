/**
 * The transit layer's tooltips, for whichever map draws it: a station the
 * map leaves unnamed, the lines under the pointer, a stretch's speed
 * limit, a railway being built and its project.
 */
import "./transit-map.css";
import {
  lineName,
  speedColor,
  textOn,
  type TransitLine,
  type TransitMode,
  transitModeLabels,
} from "../lib/transit";
import { cx } from "../lib/cn";
import { once } from "../lib/once";
import { tripsInWords } from "../lib/transit-routes";
import { finishYear, type ListProject } from "../lib/data";
import type { TransitStation } from "./map-api";
import type { RailwayThen } from "./transit-pointer";
import { element, nameAnd } from "./map-dom";

/** A station whose name the map leaves out: its name and what calls there. */
export const stationTooltip = ({ name, mode }: TransitStation) => nameAnd(name, transitModeLabels[mode]);

/** A line's code on its colour, as its badge. */
export function lineChip(className: string, code: string, color: string) {
  const chip = element("span", cx("inline-flex h-5 min-w-8 shrink-0 items-center justify-center rounded-sm px-1.5 text-2xs font-semibold tabular-nums", className), code);
  chip.style.background = color;
  chip.style.color = textOn(color);
  return chip;
}

const lineOrder = once(() => new Intl.Collator("nb", { numeric: true }));
/** The lines under the pointer: each one's code and name, by code; and how often they run, together; and the track's own name and age. */
export function linesTooltip(ids: string[], lines: Map<string, TransitLine> | null, trips = 0, then: RailwayThen | null = null) {
  const known = ids.flatMap((id) => lines?.get(id) ?? []).sort((a, b) => lineOrder().compare(a.code, b.code));
  const rows = known.slice(0, 6).map((line) =>
    element(
      "div",
      "flex items-center gap-2",
      lineChip("", line.code || transitModeLabels[line.mode], line.color),
      element("span", "min-w-0 truncate text-xs text-ink", lineName(line) || transitModeLabels[line.mode]),
    ),
  );
  const often = tripsInWords(trips);
  // Whose track it is, and how old: Hovedbanen, åpnet 1854.
  const track = then?.name && then.opened && `${then.name}, åpnet ${then.opened}`;
  const notes = [track, known.length > 6 && `og ${known.length - 6} til`, often && often[0].toUpperCase() + often.slice(1)];
  return element("div", "flex max-w-72 flex-col gap-1", ...rows, ...notes.flatMap((note) => (note ? element("span", "text-xs text-muted", note) : [])));
}

/** A railway in another year than this: its name, and the years it opened and, if it has, closed. */
export const historyTooltip = ({ name, mode, opened, closed }: RailwayThen) =>
  nameAnd(name ?? transitModeLabels[mode], closed ? `${opened}–${closed}, nedlagt` : opened ? `Åpnet ${opened}` : transitModeLabels[mode]);

/** A limit after a dot of its colour, or that none is known. */
function limit<Tag extends "strong" | "span">(tag: Tag, className: string, dotSize: string, kmh: number, tone: "light" | "dark") {
  const dot = element("span", cx(dotSize, "shrink-0 rounded-full"));
  dot.style.background = speedColor(kmh, tone);
  return element(tag, className, dot, kmh ? `${kmh} km/t` : "Fartsgrense ikke registrert");
}

/** The speed limit under the pointer, in the speed view, as a project's name is shown. */
export const speedTooltip = (kmh: number, tone: "light" | "dark") =>
  limit("strong", "flex items-center gap-2 whitespace-nowrap text-ui font-semibold tabular-nums", "size-2.5", kmh, tone);

/** The project that made the track under the pointer, and when it opened, over what else is said of it. */
export function madeTooltip(project: Pick<ListProject, "title" | "status" | "year">, rest: HTMLElement) {
  const head = nameAnd(project.title, ["Ferdigstilt", finishYear(project)].filter(Boolean).join(" "));
  head.classList.add("mb-1.5", "border-b", "border-border", "pb-1.5");
  return element("div", "max-w-72", head, rest);
}

/** Where a project being built stands, in a few words: when it opens, if it's known. */
function standing(project: Pick<ListProject, "status" | "year">) {
  const year = finishYear(project);
  switch (project.status) {
    case "construction":
      return year ? `Åpner ${year}` : "Under bygging";
    case "completed":
      return year ? `Åpnet ${year}` : "Ferdigstilt";
    case "planned":
      return year ? `Planlegges, ferdig ${year}` : "Planlegges";
    default:
      return "Foreslått";
  }
}

/**
 * A railway being built, as a project's name is shown: the project Planfri
 * has for it (or the line's name), then in the speed view the limit it's
 * built for, else what will run on it, and when it opens.
 */
export function constructionTooltip(
  kmh: number | null,
  mode: TransitMode,
  name: string | undefined,
  project: Pick<ListProject, "title" | "status" | "year"> | null,
  tone: "light" | "dark",
) {
  const what = kmh == null ? transitModeLabels[mode] : limit("span", "inline-flex items-center gap-1.5", "size-2", kmh, tone);
  const tooltip = nameAnd(project?.title ?? name ?? "Bane under bygging", what, ` · ${project ? standing(project) : "Under bygging"}`);
  tooltip.lastElementChild!.className = "mt-0.5 flex items-center gap-1 whitespace-nowrap text-xs text-muted tabular-nums";
  return tooltip;
}
