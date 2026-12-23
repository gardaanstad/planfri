/**
 * The transit layer under the pointer, whichever engine draws it: a station
 * hovered is marked, and a press picks it; hovering a line names its lines
 * (in the speed view, its limit), and a press picks its stretch between the
 * stations either side; over track a project made, that's named first and all
 * of it marked; a railway being built is named as its project is, and a
 * press opens that. Vehicles, drawn over it all, come first. Each
 * engine says what it draws where (`TransitLookup`).
 */
import type { ListProject, Point } from "../lib/data";
import { reducedMotion } from "../lib/media";
import type { TransitMode } from "../lib/transit";
import { matchConstruction } from "../lib/transit-construction";
import { loadSections, sectionAt } from "../lib/transit-sections";
import type { TransitCover, TransitLayer, TransitStation, TransitView } from "./map-api";
import type { MapSurface } from "./map-surface";
import { mapTooltip } from "./map-tooltip";
import type { XY } from "./map-view";
import { constructionTooltip, historyTooltip, linesTooltip, madeTooltip, speedTooltip, stationTooltip } from "./transit-tooltips";
import type { showVehicles } from "./transit-vehicles";

/** What the transit layer answers the pointer with, under the projects and candidates. */
export type TransitPointer = {
  /** Says whether something of the layer is under it. */
  hover: (point: XY | null) => boolean;
  /** Whether a press there is the layer's: on a vehicle, a station or a line. */
  holds: (at: XY) => boolean;
  /** A press on the map where nothing over the layer took it. */
  press: (at: XY) => void;
  /** A press on a project or candidate: an open vehicle's card closes. */
  pressedOther: () => void;
};

/** What runs, or is being built, under a point. */
export type TransitLineAt = {
  mode: TransitMode;
  /** Every line on it, whichever of its strands the pointer is on; none in the speed view, nor on a railway being built. */
  lines: string[];
  /** Trips a weekday on it, both ways; 0 where they aren't counted. */
  trips: number;
  /** Its limit (km/t; 0 unknown), where the map gives one: in the speed view, and on a railway being built. */
  speed: number | null;
  /** Its entry in sections.json, where it runs. */
  section: number | null;
  /** A railway being built: its name, and its place in construction.json. */
  building: { name?: string; line: number | null } | null;
};

/** A railway in another year than this: its name, when it opened there, and when it closed, if it has. */
export type RailwayThen = { name: string | null; mode: TransitMode; opened: number | null; closed: number | null };

export type TransitLookup = {
  /** The project whose name on the map is under a point. */
  titleAt?: (point: XY) => string | null;
  /** What it colours the lines by. */
  view: () => TransitView | "rest";
  /** The railway under a point, by when it opened: in another year than this, as it was then. */
  historyAt?: (point: XY, reach: number) => RailwayThen | null;
  /** The station, and the line, within so many pixels of a point. */
  stationAt: (point: XY, reach: number) => TransitStation | null;
  lineAt: (point: XY, reach: number) => TransitLineAt | null;
  /** Whether the map shows the station's name. */
  named: (station: TransitStation) => boolean;
  /** The railways being built, once read. */
  construction: () => Parameters<typeof matchConstruction>[0] | null;
};

export function transitPointer(
  surface: MapSurface,
  lookup: TransitLookup,
  {
    now,
    vehicles,
    onStation,
    onMade,
    onPicked,
    onTitle,
  }: {
    /** The layer as it stands, and the base map's tone. */
    now: () => { transit: TransitLayer; tone: "light" | "dark" };
    vehicles: () => ReturnType<typeof showVehicles> | null;
    /** The station under the pointer, to mark, or none. */
    onStation: (id: string | null) => void;
    /** The project that made the track under the pointer, to mark all of it, or none. */
    onMade: (id: string | null) => void;
    /** The project whose name is under the pointer, to bring out, or none. */
    onTitle?: (id: string | null) => void;
    /** Where what's pressed lies, to keep clear of what shows it (`moveClear`). */
    onPicked: (point: Point | null) => void;
  },
): TransitPointer & { remove: () => void } {
  const { container } = surface;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const stationAt = (at: XY) => lookup.stationAt(at, coarse ? 18 : 10);
  const lineAt = (at: XY) => lookup.lineAt(at, coarse ? 10 : 4);

  // The project each railway being built is, matched once per list of projects.
  let matched: { projects: ListProject[]; lines: Map<number, string> } | null = null;
  const projectOf = (building: TransitLineAt["building"] | undefined) => {
    const { projects } = now().transit;
    if (building?.line == null || !projects) return null;
    if (matched?.projects !== projects) {
      const construction = lookup.construction();
      if (!construction) return null;
      matched = { projects, lines: matchConstruction(construction, projects) };
    }
    const id = matched.lines.get(building.line);
    return (id && projects.find((project) => project.id === id)) || null;
  };

  // What a tooltip names; none shows while the map moves. Lines are named
  // in the transit tip; a limit or a railway being built as a project is
  // (`plain`).
  type Named = { key: string; at: Point; content: (() => HTMLElement) | null; station?: string; made?: string; title?: string; plain?: boolean };
  let current: Named | null = null;
  let station: string | null = null;
  let made: string | null = null;
  let titled: string | null = null;
  let moving = false;
  const linesTip = mapTooltip(surface, { className: "transit-tip", offset: -12 });
  const plainTip = mapTooltip(surface, { className: "project-tooltip", offset: -10 });
  let tip = linesTip;
  const settle = () => {
    const show = moving ? null : current;
    if (show?.content) {
      const next = show.plain ? plainTip : linesTip;
      if (next !== tip) {
        tip.hide();
        tip = next;
      }
      tip.show(show.key, show.content, show.at);
    } else tip.hide();
    const under = current?.station ?? null;
    if (under !== station) onStation((station = under));
    const project = current?.made ?? null;
    if (project !== made) onMade((made = project));
    const title = current?.title ?? null;
    if (title !== titled) onTitle?.((titled = title));
  };
  const hoverOn = (next: Named | null) => {
    const same = next && next.key === current?.key;
    current = next;
    // The same: the tooltip follows the pointer along it.
    if (!same) settle();
    else if (!moving) tip.move(next.at);
  };
  const over = (what: "vehicle" | "transit" | null) => {
    container.classList.toggle("is-over-vehicle", what === "vehicle");
    container.classList.toggle("is-over-transit", what === "transit");
  };

  const hover = (point: XY | null) => {
    if (!point || moving || coarse) {
      vehicles()?.hover(null);
      over(null);
      hoverOn(null);
      return false;
    }
    // A vehicle under the pointer takes it: the lines beneath go quiet.
    if (vehicles()?.hover(point)) {
      over("vehicle");
      hoverOn(null);
      return true;
    }
    const named = under(point);
    hoverOn(named);
    return named !== null;
  };
  /** The station or line under the pointer, and what a tooltip says of it. */
  const under = (point: XY): Named | null => {
    const { transit, tone } = now();
    const title = lookup.titleAt?.(point);
    if (title) {
      over("transit");
      return { key: `title:${title}`, at: surface.unproject(point), content: null, title };
    }
    if (transit.year) {
      const then = lookup.historyAt?.(point, 4) ?? null;
      over(null);
      return then && { key: `then:${Object.values(then).join()}`, at: surface.unproject(point), content: () => historyTooltip(then), plain: true };
    }
    const speeds = lookup.view() === "speeds";
    const station = stationAt(point);
    // In the speed view, a station's limit too: on its line under the
    // pointer, or where the station sits on it.
    const line = station && !speeds ? null : (lineAt(point) ?? (station && lineAt(surface.project(station.point))));
    const project = projectOf(line?.building);
    over(station || line?.section != null || project ? "transit" : null);
    const at = surface.unproject(point);
    if (station) {
      const unnamed = !lookup.named(station);
      if (line?.speed == null || line.building)
        // A station the map leaves unnamed is named in a tooltip.
        return { key: `station:${station.id}`, at: station.point, content: unnamed ? () => stationTooltip(station) : null, station: station.id };
      const { speed } = line;
      return {
        key: `station:${station.id}:${speed}:${unnamed}`,
        // At the pointer, as along the line, not snapped to the station.
        at,
        // Over its limit, where the map leaves it unnamed.
        content: () => {
          const limit = speedTooltip(speed, tone);
          if (!unnamed) return limit;
          const tooltip = stationTooltip(station);
          limit.classList.add("mt-1.5");
          tooltip.append(limit);
          return tooltip;
        },
        station: station.id,
        plain: true,
      };
    }
    if (!line) {
      // Track with no trains in the timetable: whose it is, and how old.
      const then = lookup.historyAt?.(point, 4) ?? null;
      return then && { key: `then:${Object.values(then).join()}`, at, content: () => historyTooltip(then), plain: true };
    }
    if (line.building) {
      const { name } = line.building;
      const limit = speeds ? (line.speed ?? 0) : null;
      return {
        key: `building:${limit}:${project?.id ?? name ?? ""}`,
        at,
        content: () => constructionTooltip(limit, line.mode, name, project, tone),
        plain: true,
      };
    }
    // It's likely to be pressed next.
    loadSections().catch(() => {});
    const { speed, lines, trips } = line;
    const maker = line.section == null ? null : (transit.tracks?.madeBy(line.section, at) ?? null);
    const told = (key: string, content: () => HTMLElement, plain = false): Named => ({
      key: `${key}:${maker?.id ?? ""}`,
      at,
      content: () => (maker ? madeTooltip(maker, content()) : content()),
      made: maker?.id,
      plain,
    });
    if (speed != null) return told(`speed:${speed}`, () => speedTooltip(speed, tone), true);
    return lines.length ? told(`lines:${lines.join()}`, () => linesTooltip(lines, transit.lines, trips, maker ? null : (lookup.historyAt?.(point, 4) ?? null))) : null;
  };

  // Presses, counted: a stretch picked once its sections are in is dropped
  // if another press came first.
  let presses = 0;
  const press = (at: XY) => {
    const pressed = ++presses;
    if (vehicles()?.press(at)) return;
    const { transit } = now();
    const title = lookup.titleAt?.(at);
    if (title) return transit.onProject?.(title);
    // Another year has no timetable to open.
    if (transit.year) return;
    const station = stationAt(at);
    onPicked(station?.point ?? null);
    if (station) return transit.onSelect(station);
    const line = lineAt(at);
    // A railway being built opens its project.
    const project = projectOf(line?.building);
    if (project && transit.onProject) return transit.onProject(project.id);
    // A line that has the track to itself opens whole, others as the stretch
    // they share; so does track a project made, which its stretch tells of.
    const maker = line?.section != null && transit.tracks?.madeBy(line.section, surface.unproject(at));
    if (line?.lines.length === 1 && !maker) {
      onPicked(surface.unproject(at));
      return transit.onSelect({ kind: "line", id: line.lines[0] });
    }
    if (line?.section != null) {
      const { section, mode } = line;
      const point = surface.unproject(at);
      void loadSections()
        .then((sections) => {
          const stretch = pressed === presses && sectionAt(sections, section, mode, point);
          if (!stretch) return;
          onPicked(stretch.point);
          now().transit.onSelect(stretch);
        })
        .catch(() => {
          /* The line just isn't picked. */
        });
      return;
    }
    if (transit.selectedId) transit.onSelect(null);
  };

  // Tooltips go while the map pans or zooms.
  const moveStart = () => {
    moving = true;
    current = null;
    vehicles()?.hover(null);
    settle();
  };
  const moveEnd = () => {
    moving = false;
    settle();
  };
  // A vehicle's card first, and it alone, before the panel under it hears.
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || document.querySelector("dialog[open]") || !vehicles()?.close()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  surface.on("movestart", moveStart);
  surface.on("moveend", moveEnd);
  window.addEventListener("keydown", escape, true);
  return {
    hover,
    holds(at) {
      if (vehicles()?.over(at) || lookup.titleAt?.(at)) return true;
      if (now().transit.year) return false;
      if (stationAt(at)) return true;
      const line = lineAt(at);
      return Boolean(line && (line.section != null || projectOf(line.building)));
    },
    press,
    pressedOther: () => vehicles()?.close(),
    remove() {
      surface.off("movestart", moveStart);
      surface.off("moveend", moveEnd);
      window.removeEventListener("keydown", escape, true);
      linesTip.remove();
      plainTip.remove();
      over(null);
      if (station) onStation(null);
      if (made) onMade(null);
      if (titled) onTitle?.(null);
    },
  };
}

/** Leaves at full speed and settles gently. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;

/**
 * A station or stretch picked under what shows it (a sheet, a panel over the
 * map's edge) moves out beside it, or above it where there's no room beside
 * (phones).
 */
export function moveClear(surface: MapSurface, point: Point, cover: TransitCover) {
  const view = surface.container.getBoundingClientRect();
  const [x, y] = surface.project(point);
  const at = { x: x + view.left, y: y + view.top };
  const margin = 32;
  if (at.x < cover.left - margin || at.x > cover.right + margin || at.y < cover.top - margin || at.y > cover.bottom + margin) return;
  const beside = cover.right - cover.left < view.width * 0.6;
  // Out past the side of it with the more room.
  const toX = cover.left - view.left > view.right - cover.right ? cover.left - margin : cover.right + margin;
  const toY = cover.top - view.top > view.bottom - cover.bottom ? cover.top - margin : cover.bottom + margin;
  const [dx, dy] = beside ? [at.x - toX, 0] : [0, at.y - toY];
  const { width, height } = surface.view();
  surface.easeTo(surface.unproject([width / 2 + dx, height / 2 + dy]), surface.zoom(), { duration: reducedMotion() ? 0 : 350, easing: easeOut });
}
