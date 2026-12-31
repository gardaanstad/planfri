/**
 * The projects on the map, whichever engine draws it: what's drawn for each
 * and in what state (`ProjectSink`: feature state on MapLibre's layers of
 * map-projects.ts, or the map's own renderer's draw list), the groups'
 * markers (map-groups.ts), their stand-ins for the keyboard, the projects' tooltips,
 * and what answers the pointer over them. Plain TypeScript: the map
 * component makes one per style and forwards its props to it.
 */
import { categoryLabels, finishYear, type ListProject, type Point, statuses } from "../lib/data";
import { standingLabel } from "../lib/timeline";
import { projectPoints } from "../lib/project-filters";
import { isUncertain } from "../lib/time-travel";
import { extentContains, extentPoints, mapGroupFraming } from "../lib/places";
import { reducedMotion } from "../lib/media";
import type { ProjectMarks } from "./base-style";
import {
  bandWeight,
  type DotState,
  dotRadius,
  type Drawn,
  drawnOf,
  hiddenDot,
  hiddenShape,
  hitAt,
  type Hit,
  type ShapeState,
  statusStack,
  Tier,
} from "./map-projects";
import { element, nameAnd } from "./map-dom";
import { type GroupMarker, groupMarkers, markAt } from "./map-group-markers";
import { underNames } from "./gl-map/sizes";
import { clusterZoom, type Group, groupsAt, pillHeight } from "./map-groups";
import {
  areaInSight,
  boundsZoom,
  boxContains,
  boxOf,
  lineInSight,
  padBox,
  type Pointer,
  pointOf,
  screenOf,
  type View,
  worldAt,
  worldOf,
  type XY,
} from "./map-view";
import { mapTooltip } from "./map-tooltip";
import { placeOverBox, placeStandIn, standInLayer, standInPane } from "./map-stand-ins";
import type { MapSurface } from "./map-surface";
import type { LaidOut } from "./street-view-layer";

/** Focus as a press gives it: no ring shown, nothing scrolled. */
export const quietFocus = (element: HTMLElement | null | undefined) =>
  element?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);

/** MapLibre's flyTo's own easing, gentler, for a group's zoom. */
const groupEase = (t: number) => 1 - (1 - t) ** 1.5;

const projectTooltip = (project: ListProject) =>
  nameAnd(
    project.title,
    [categoryLabels(project.categories).join(", "), standingLabel(project) + (isUncertain(project) ? " (usikkert)" : ""), finishYear(project)]
      .filter(Boolean)
      .join(" · "),
  );

/** A project on the map, with what's on screen for it and the state it's drawn in. */
type Entry = {
  drawn: Drawn;
  /** Its place in the order the projects came in. */
  order: number;
  /** What of it the map shows, if it's in no group: its shape or its dot, never both. */
  shown: "shape" | "dot" | null;
  /** A focusable stand-in over that, for the keyboard and assistive technology, while it's in view. */
  standIn: HTMLButtonElement | null;
  shape: ShapeState;
  dotState: DotState;
};

const same = <State extends object>(a: State, b: State) => {
  for (const key in a) if (a[key] !== b[key]) return false;
  return true;
};
/** Which attribute a stand-in names its project by. */
const standsBy = { shape: "data-project-id", dot: "data-project-dot" } as const;

/**
 * What draws the projects: the projects drawn, stacked in the order they
 * draw within their tiers (by status, then as they came), and each one's
 * state as it changes.
 */
export type ProjectSink = {
  /** It draws an alignment as itself however far out, with none in a group or as a dot. */
  linesFar?: boolean;
  setDrawn: (list: readonly Drawn[]) => void;
  /** A shape's state; only projects with a shape (`kind`) have one. */
  shape: (id: string, state: ShapeState) => void;
  dot: (id: string, state: DotState) => void;
  /** A dot fading in as it appears, from 0 to 1. */
  appear: (id: string, progress: number) => void;
  /** A project gone: its state goes with it. */
  forget: (id: string) => void;
  /** Whether the map is still there to draw on. */
  alive: () => boolean;
};

export type ProjectLayer = {
  /** What's under the pointer, and what a press or hover on one does. */
  pointer: Pointer<Hit>;
  /** The stand-in a hit project takes focus on, as a focusable shape would. */
  standInOf: (hit: Hit) => HTMLButtonElement | null;
  /** The projects to draw, in the order they group in. */
  setProjects: (projects: ListProject[]) => void;
  /** The map came to rest and the groups and stand-ins haven't followed yet (for tests). */
  settling: () => boolean;
  /** The open project, and those drawn selected along with it: an open programme's sections. */
  select: (id: string | null, group: ReadonlySet<string>) => void;
  /** Drawn as the selected one, e.g. while its list card is hovered. */
  highlight: (id: string | null) => void;
  /**
   * Those whose street is laid out on the map (street-layer.ts): their
   * lines, which would lie over its middle, aren't drawn. They answer the
   * pointer as before, and the keyboard's focus rings them. Nor are those
   * that run along such a street, but while one's open or hovered.
   */
  layOut: (ids: LaidOut) => void;
  /**
   * Finished railways whose track the map's network draws (gl-transit-layer.tsx):
   * they have no line of their own but while one's open, hovered or focused,
   * and leave the pointer to the network, which says who made it.
   */
  absorb: (ids: ReadonlySet<string>) => void;
  /** Feature state set afresh, after a style that came back new. */
  restate: () => void;
  destroy: () => void;
};

/** Projects as drawn, in the order they stack within their tiers: by status, then as they came. */
const stackedOf = (list: Entry[]) =>
  [...list].sort((a, b) => statusStack[a.drawn.project.status] - statusStack[b.drawn.project.status] || a.order - b.order).map(({ drawn }) => drawn);

export function createProjectLayer(
  map: MapSurface,
  sink: ProjectSink,
  options: {
    selected: string | null;
    group: ReadonlySet<string>;
    highlighted: string | null;
    laidOut: LaidOut;
    absorbed: ReadonlySet<string>;
    onSelect: (id: string) => void;
    /** The dots and groups as now placed, for the base map's labels to keep clear of. */
    onMarks: (marks: ProjectMarks) => void;
  },
): ProjectLayer {
  // Each project, in the order they came in, kept while the project is
  // unchanged so filtering touches only those that come and go.
  const entries = new Map<string, Entry>();
  let selectedId = options.selected;
  let group: ReadonlySet<string> = options.group;
  let highlightedId = options.highlighted;
  let laidOut: LaidOut = options.laidOut;
  let absorbed: ReadonlySet<string> = options.absorbed;
  /** Whether a zoom step is one where the projects have their far look. */
  const isFar = (zoom: number | null) => sink.linesFar === true && zoom !== null && underNames(zoom);
  /** A line the network has, with none of its own for now. */
  const inNetwork = (id: string) => {
    const { project, toCome } = entries.get(id)?.drawn ?? {};
    // Far out it's a stretch of its own colour over the network's.
    if (isFar(groupedAt)) return false;
    if (project?.status !== "completed" || toCome || !absorbed.has(id) || id === focusedId) return false;
    // Open, the network draws its track whole; brought out for a moment, or as one of a programme's, it has a line of its own.
    return id === selectedId || (!group.has(id) && id !== highlightedId && id !== pointedId);
  };
  // The alignment or dot under the pointer, drawn as its card's hover draws it.
  let pointedId: string | null = null;

  const standInsLayer = standInLayer(map.container, { hook: true });
  const pane = standInPane(standInsLayer);
  const standIns = pane.element;
  // Lines and districts take the pointer within this of their line: a
  // finger lands within 24px of the line either side.
  const reach = window.matchMedia("(pointer: coarse)").matches ? 24 : 9;
  const hoverTip = mapTooltip(map, { className: "project-tooltip", opacity: 0.9 });
  // A hovered card's project, or one focused from the keyboard.
  const hintTip = mapTooltip(map, { className: "project-tooltip", opacity: 0.9 });
  let focusedId: string | null = null;
  let order = 0;

  const setShape = (entry: Entry, next: ShapeState, force = false) => {
    if ((!force && same(entry.shape, next)) || !sink.alive()) return;
    entry.shape = next;
    if (entry.drawn.kind) sink.shape(entry.drawn.project.id, next);
  };
  // Dots fade in as they appear, as shapes collapse into them on zooming
  // out: each a little later in its fade, frame by frame.
  const appearing = new Map<string, number>();
  let appearFrame = 0;
  const fadeIn = () => {
    appearFrame = 0;
    if (!sink.alive()) return;
    const now = performance.now();
    for (const [id, start] of appearing) {
      const t = Math.min(1, (now - start) / 160);
      if (t >= 1) appearing.delete(id);
      sink.appear(id, 1 - (1 - t) ** 2);
    }
    if (appearing.size) appearFrame = requestAnimationFrame(fadeIn);
  };
  // Whether the projects have been placed once: the dots placed first, as
  // the map comes up, show at once rather than fading in.
  let placed = false;
  /** Being grouped as the map zooms. */
  let regrouping = false;
  const setDot = (entry: Entry, next: DotState, force = false) => {
    if ((!force && same(entry.dotState, next)) || !sink.alive()) return;
    const appears = entry.dotState.tier === Tier.Hidden && next.tier !== Tier.Hidden;
    entry.dotState = next;
    const { id } = entry.drawn.project;
    sink.dot(id, next);
    // As the map zooms, at once: a fade has every project's draws told anew each frame.
    if (appears && placed && !regrouping && !force && !reducedMotion()) {
      appearing.set(id, performance.now());
      sink.appear(id, 0);
      appearFrame ||= requestAnimationFrame(fadeIn);
    }
  };

  const isSelected = (id: string) => id === selectedId || group.has(id);
  // An alignment or dot under the pointer comes out as its card's hover
  // brings it out, the rest left as they are.
  const point = (id: string) => {
    if (pointedId === id) return;
    const previous = pointedId;
    pointedId = id;
    restyle(previous, id);
  };
  const unpoint = (id: string) => {
    if (pointedId !== id) return;
    pointedId = null;
    restyle(id);
  };
  // Focus comes back to a project's stand-in once it closes; a pointer shows no ring.
  const open = ({ drawn, standIn }: Entry) => {
    quietFocus(standIn);
    options.onSelect(drawn.project.id);
  };
  const makeStandIn = (entry: Entry, before: Element | null) => {
    const { id, title, status } = entry.drawn.project;
    const button = element("button", status === "proposed" ? "is-proposed" : "");
    button.type = "button";
    button.setAttribute("aria-label", `${title}, ${statuses[status].label}`);
    button.classList.toggle("is-selected", isSelected(id));
    // Pressed as a button, it takes focus as the shape would.
    button.addEventListener("click", () => open(entry));
    // The keyboard's focus rings the shape or dot and names it, as a
    // pointer over it would; a press's focus shows neither.
    button.addEventListener("focus", ringFocus);
    button.addEventListener("blur", ringFocus);
    standIns.insertBefore(button, before);
    return button;
  };
  /** A stand-in over its shape or dot. */
  const placeOver = ({ drawn, shown, standIn, dotState }: Entry, view: View) => {
    if (!standIn) return;
    if (shown === "shape") return drawn.box && placeOverBox(view, standIn, drawn.box);
    const [x, y] = screenOf(view, drawn.anchor);
    const r = dotRadius(dotState.grown);
    placeStandIn(standIn, x - r, y - r, r * 2, r * 2);
  };
  /**
   * The stand-ins, for what the map shows in the view and nothing else:
   * some hundreds of projects had one each, all but a few out of sight, and
   * every one was the page's to style and place as the map came to rest.
   * In the projects' order, for Tab to go through them in; one with focus
   * stays, wherever the map goes.
   */
  const placeStandIns = () => {
    dropLater();
    if (!map.alive()) return;
    const now = map.view();
    const view = pane.viewFor(now);
    const [left, top] = worldAt(now, [0, 0]);
    const [right, bottom] = worldAt(now, [now.width, now.height]);
    const inView = ({ drawn, shown }: Entry) => {
      if (shown === "dot") return boxContains([left, top, right, bottom], drawn.anchor);
      const { box } = drawn;
      return box !== null && box[0] <= right && box[2] >= left && box[1] <= bottom && box[3] >= top;
    };
    let next: Element | null = null;
    for (const entry of [...entries.values()].reverse()) {
      const { shown } = entry;
      if (!shown || !(inView(entry) || (entry.standIn && entry.standIn === document.activeElement))) {
        entry.standIn?.remove();
        entry.standIn = null;
        continue;
      }
      const button: HTMLButtonElement = (entry.standIn ??= makeStandIn(entry, next));
      if (!button.hasAttribute(standsBy[shown])) {
        button.removeAttribute(standsBy[shown === "dot" ? "shape" : "dot"]);
        button.setAttribute(standsBy[shown], entry.drawn.project.id);
      }
      placeOver(entry, view);
      next = button;
    }
  };
  // The first, once the map is up and the page idle: they'd hold the map's first view back.
  let standInsLater = 0;
  const idle = typeof requestIdleCallback === "function";
  const laterStandIns = () => {
    standInsLater ||= idle ? requestIdleCallback(placeStandIns, { timeout: 500 }) : window.setTimeout(placeStandIns, 200);
  };
  const dropLater = () => {
    if (idle) cancelIdleCallback(standInsLater);
    else window.clearTimeout(standInsLater);
    standInsLater = 0;
  };
  // Whether the focused stand-in is the keyboard's, ringed and named;
  // read again as focus moves and as the keyboard comes into use.
  const ringFocus = () => {
    const active = document.activeElement;
    const owner =
      active instanceof HTMLButtonElement && active.parentElement === standIns
        ? (active.getAttribute("data-project-id") ?? active.getAttribute("data-project-dot"))
        : null;
    const next =
      // The page's own word for it (web/head.ts), not `:focus-visible`: focus
      // a press left here (`quietFocus`) never becomes that by a key alone.
      owner && !document.documentElement.hasAttribute("data-pointer") ? owner : null;
    if (next === focusedId) return;
    const previous = focusedId;
    focusedId = next;
    style(previous);
    style(next);
    placeHint();
  };
  const modality = new MutationObserver(() => requestAnimationFrame(ringFocus));
  modality.observe(document.documentElement, { attributes: true, attributeFilter: ["data-pointer"] });
  const add = (project: ListProject): Entry => {
    return { drawn: drawnOf(project), order: order++, shown: null, standIn: null, shape: hiddenShape, dotState: hiddenDot };
  };
  const remove = ({ drawn, standIn }: Entry) => {
    const { id } = drawn.project;
    if (pointedId === id) pointedId = null;
    if (hovered?.drawn === drawn) hovered = null;
    standIn?.remove();
    appearing.delete(id);
    sink.forget(id);
  };

  // What's under the pointer: a project's dot, its shape, or a district's
  // inside, among those shown.
  const candidates = function* () {
    for (const { drawn, shown, shape, dotState, order } of entries.values()) {
      if (!shown) continue;
      const { id } = drawn.project;
      const half = laidOut.get(id);
      yield { drawn, shape: shape.tier || (shown === "shape" && !inNetwork(id) ? Tier.Base : Tier.Hidden), dot: dotState.tier, grown: dotState.grown, order, half: typeof half === "number" ? half : 0, ...(typeof half === "function" && { lies: half }) };
    }
  };
  const entryOf = (drawn: Drawn) => entries.get(drawn.project.id)!;
  let hovered: Hit | null = null;
  // A project opened under the pointer, whose tooltip waits for the
  // pointer to leave it and come back.
  let dismissed: Drawn | null = null;
  const hoverOn = (hit: Hit | null, at: XY | null) => {
    const previous = hovered;
    const same = previous && hit && previous.drawn === hit.drawn && previous.part === hit.part;
    hovered = hit;
    if (hit?.drawn !== dismissed) dismissed = null;
    if (previous && !same) {
      const entry = entryOf(previous.drawn);
      setShape(entry, { ...entry.shape, hovered: false });
      if (previous.part === "dot" || previous.drawn.kind === "line") unpoint(previous.drawn.project.id);
    }
    if (!hit || !at) {
      hoverTip.hide();
      return;
    }
    const { project, kind } = hit.drawn;
    if (!same) {
      const entry = entryOf(hit.drawn);
      if (hit.part !== "dot") setShape(entry, { ...entry.shape, hovered: true });
      // An alignment comes out as when open, the rest left as they are.
      if (hit.part === "dot" || kind === "line") point(project.id);
    }
    // Sticky: it follows the pointer, rather than pinning to the middle.
    if (hit.drawn === dismissed) hoverTip.hide();
    else hoverTip.show(project.id, () => projectTooltip(project), map.unproject(at));
  };

  const markers = groupMarkers(map, { onPress: (list, city) => zoomToGroup(list, city), onSized: () => options.onMarks(marks()) });
  // The group each grouped project is drawn in, as of the last grouping.
  const groupOf = new Map<string, GroupMarker>();
  // The zoom step last grouped at.
  let groupedAt: number | null = null;
  const step = () => map.limits().snap || 1;
  const stepAt = () => Math.floor(map.zoom() / step() + 1e-6) * step();
  // The first grouping, waiting for a task of its own (see setProjects).
  let firstGrouping = 0;
  /**
   * The groups at each zoom step, for the projects there are and those
   * open: kept until either changes, and the steps either side worked out
   * while the map rests, so crossing one is no wait. Those with nothing
   * open are kept while something is, as it closes again.
   */
  const atRest = new Map<number, Group[]>();
  let groupings = atRest;
  const groupAfresh = () => {
    groupings = selectedId || group.size ? new Map() : atRest;
  };
  const groupsOn = (zoom: number): Group[] => {
    let groups = groupings.get(zoom);
    if (!groups) groupings.set(zoom, (groups = groupsFor(zoom)));
    return groups;
  };
  let ahead = 0;
  /** Every step's groups are worked out ahead, one an idle moment, the nearest first: crossing one as the map zooms is no wait. */
  const groupAhead = () => {
    if (ahead || !idle) return;
    const { min } = map.limits();
    const now = stepAt();
    const next = Array.from({ length: Math.ceil((clusterZoom - min) / step()) }, (_, i) => min + i * step())
      .filter((zoom) => !groupings.has(zoom))
      .sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
    if (next === undefined) return;
    ahead = requestIdleCallback(() => {
      ahead = 0;
      if (!map.alive()) return;
      groupsOn(next).forEach(listOf);
      groupAhead();
    });
  };
  /** The groups on a zoom step, as the map would draw them there. */
  const groupsFor = (zoom: number): Group[] => {
    if (zoom >= clusterZoom) return [];
    // The open project's shape stays clear: a group that would sit on it
    // shows its projects one by one instead.
    const open = selectedId ? entries.get(selectedId)?.drawn.project : undefined;
    const keepClear = open && open.geometry.length > 1 ? padBox(boxOf(open.geometry), 0.15) : null;
    return groupsAt(zoom, {
      drawn: [...entries.values()].map(({ drawn }) => drawn).filter((drawn) => !sink.linesFar || drawn.kind !== "line"),
      apart: ({ project }) => isSelected(project.id),
      step: step(),
      keepClear,
    });
  };
  /** A group's projects: one list for each, as those at rest come back. */
  const lists = new WeakMap<Group, ListProject[]>();
  const listOf = (group: Group) => {
    let list = lists.get(group);
    if (!list) lists.set(group, (list = group.members.map(({ project }) => project)));
    return list;
  };
  /** `at`: the zoom step grouped on; `moving`: the map isn't at rest, and what only rest needs waits for it. */
  const cluster = (at = stepAt(), moving = false) => {
    window.clearTimeout(firstGrouping);
    firstGrouping = 0;
    groupOf.clear();
    // Grouped on the zoom step at or below where the map is: a group
    // splits once the map is in far enough for its parts to stand apart.
    const zoom = at;
    // Between the far look and the map's own, what the network has of them changes hands.
    const turned = isFar(groupedAt) !== isFar(zoom);
    groupedAt = zoom;
    const grouped = new Set<string>();
    const kept = new Set<GroupMarker>();
    for (const grouping of groupsOn(zoom)) {
      const list = listOf(grouping);
      const group = markers.place(grouping.city, list, grouping.at);
      kept.add(group);
      group.hides = grouping.hides;
      group.marker.element.classList.toggle("is-highlighted", highlightedId !== null && group.ids.includes(highlightedId));
      for (const { id } of list) {
        grouped.add(id);
        groupOf.set(id, group);
      }
    }
    // The projects of a group that had focus and went, for focus to stay with them.
    let lostFocus: string[] = [];
    for (const group of [...markers.values()])
      if (!kept.has(group)) {
        if (group.marker.element.contains(document.activeElement)) lostFocus = group.ids;
        markers.drop(group);
      }
    for (const entry of entries.values()) {
      const { drawn } = entry;
      const shown = grouped.has(drawn.project.id) ? null : !(sink.linesFar && drawn.kind === "line") && drawn.isDotAt(zoom) ? "dot" : drawn.kind && "shape";
      if (shown === entry.shown && !turned) continue;
      entry.shown = shown;
      if (hovered?.drawn === drawn) hoverOn(null, null);
      drawAs(entry);
    }
    if (!placed) laterStandIns();
    else if (!moving) placeStandIns();
    placed = true;
    // Focus on a group that went moves to the first of its projects (its
    // own group now, its dot or its shape), rather than out of the map.
    if (lostFocus.length) {
      const standing = (id: string) => groupOf.get(id)?.marker.element ?? entries.get(id)?.standIn;
      (lostFocus.map(standing).find(Boolean) ?? map.canvas).focus({ preventScroll: true });
    }
    // New pills' marks wait for the page to lay them out.
    if (markers.sized()) options.onMarks(marks());
  };
  /** The dots and groups as placed, for the base map's labels to keep clear of. */
  const marks = (): ProjectMarks => ({
    type: "FeatureCollection",
    cities: [...markers.values()].flatMap((group) => group.hides),
    features: [
      ...markers.marks(),
      ...[...entries.values()]
        .filter((entry) => entry.dotState.tier !== Tier.Hidden && !isFar(groupedAt))
        .map((entry) => markAt(entry.drawn.dot, dotRadius(entry.dotState.grown) * 2 + 2)),
    ],
  });
  /** Whether a project is drawn over the rest: open, or hovered unless a proposal. */
  const isUp = (id: string, project: ListProject) =>
    isSelected(id) || (project.status !== "proposed" && (id === highlightedId || id === pointedId));
  /** Sets a project's feature state for whether it shows, and how. */
  const drawAs = (entry: Entry) => {
    const { project } = entry.drawn;
    const { id } = project;
    const selected = isSelected(id);
    const emphasized = selected || id === highlightedId || id === pointedId;
    const up = isUp(id, project);
    const focused = id === focusedId;
    const aside = !focused && laidOut.has(id) && !(laidOut.get(id) === "beside" && emphasized);
    // Hovered, an alignment or dot brightens too; open, it keeps its colour.
    const lit = emphasized && !selected;
    setShape(entry, {
      // Its street laid out along it, or its track the network's, it's drawn as that.
      tier: entry.shown !== "shape" || aside || inNetwork(id) ? Tier.Hidden : up ? Tier.Top : emphasized ? Tier.Raised : Tier.Base,
      selected,
      lit,
      emphasized,
      hovered: entry.shape.hovered,
      focused,
    });
    // A dot under the pointer keeps its size; open or its card hovered, it grows.
    const grown = selected || id === highlightedId;
    setDot(entry, {
      tier: entry.shown !== "dot" ? Tier.Hidden : up ? Tier.Top : Tier.Base,
      selected,
      lit,
      grown,
      focused,
    });
    entry.standIn?.classList.toggle("is-selected", selected);
  };
  /**
   * The first zoom step from `from` on where no group carries the place's
   * name (Oslo's area gives way to Oslo, which still holds most of it). With
   * where it last stood, if it stood on past `from`.
   */
  const opening = (city: string, from: number) => {
    let at: XY | null = null;
    let zoom = from;
    for (; zoom < clusterZoom; zoom += step()) {
      const standing = groupsOn(zoom).find((group) => group.city === city);
      if (!standing) break;
      at = standing.at;
    }
    return { zoom, at };
  };
  // Zooms in, at least a level, to where the group opens: framing its
  // projects if they show there, else on the spot it stood on until then.
  // In the part of the map no sheet covers.
  const zoomToGroup = (list: ListProject[], city: string) => {
    let points = list.flatMap(projectPoints);
    // A city's pill (or its area's) frames the city, with its projects in
    // view; a county's or a region's frames its projects in its core, not
    // the mountains and forests around them, nor the odd project far out.
    const { extent, core } = mapGroupFraming(city);
    if (extent) points.push(...extentPoints(extent));
    if (core && points.some((point) => extentContains(core, point)))
      points = points.filter((point) => extentContains(core, point));
    const box = boxOf(points);
    const view = map.view();
    const [left, top, right, bottom] = map.sight();
    const topLeft: XY = [48 + left, 48 + top];
    const bottomRight: XY = [48 + view.width - right, 48 + view.height - bottom];
    const limits = map.limits();
    const snap = step();
    const now = map.zoom();
    const fits = boundsZoom(view, box, [topLeft[0] + bottomRight[0], topLeft[1] + bottomRight[1]], limits);
    const from = Math.min(Math.max(fits, Math.ceil((now + 1) / snap - 1e-6) * snap), limits.max);
    const open = opening(city, from);
    const zoom = Math.min(open.zoom, limits.max);
    const scale = 2 ** zoom;
    // Along each side, the box's middle where it fits; where it doesn't,
    // the spot the group stood on, as much of the box kept in view as fits.
    const middleOf = (side: 0 | 1, room: number) => {
      const low = box[side];
      const high = box[side + 2];
      const half = room / scale / 2;
      if (!open.at || high - low <= 2 * half) return (low + high) / 2;
      return Math.min(Math.max(open.at[side], low + half), high - half);
    };
    const center = pointOf([
      middleOf(0, view.width - topLeft[0] - bottomRight[0]) + (bottomRight[0] - topLeft[0]) / 2 / scale,
      middleOf(1, view.height - topLeft[1] - bottomRight[1]) + (bottomRight[1] - topLeft[1]) / 2 / scale,
    ]);
    if (reducedMotion()) map.jumpTo(center, zoom);
    else
      map.flyTo(center, zoom, {
        // Longer the further in, and never long.
        duration: Math.min(700, 340 + 60 * (zoom - now)),
        easing: groupEase,
      });
  };
  const style = (id: string | null) => {
    const entry = id ? entries.get(id) : undefined;
    if (!id || !entry) return;
    drawAs(entry);
    // Opened, the panel names it: its tooltip goes until the pointer
    // comes back to it.
    if (isSelected(id) && hovered?.drawn === entry.drawn) {
      dismissed = entry.drawn;
      hoverTip.hide();
    }
    const marker = groupOf.get(id);
    // Inside a group, the group lights up in its place.
    marker?.marker.element.classList.toggle("is-highlighted", groupOf.get(highlightedId ?? "") === marker);
    // A dot brought out is larger.
    if (entry.shown === "dot") placeOver(entry, pane.viewFor(map.view()));
  };
  // A hovered card's project shows its tooltip centred over it: over the
  // group it sits in, its dot, the midpoint of its line or the top of its
  // area, kept on the map for an area larger than the view. Only while
  // most of it is in sight, not off the map or under a panel over it. A
  // project focused from the keyboard is named the same way.
  // The focused stand-in is described by the tooltip naming its project,
  // as a screen reader reads it out.
  const describe = (button: HTMLButtonElement | null) => {
    for (const other of standIns.querySelectorAll("[aria-describedby]"))
      if (other !== button) other.removeAttribute("aria-describedby");
    button?.setAttribute("aria-describedby", hintTip.element.id);
  };
  // Tab goes only to what's in sight: the map runs on under the list and
  // the sheets, and a shape's box reaches past what's drawn, where focus
  // would be lost from sight. Told as the key goes down, so it follows the
  // panels too, and costs a pointer nothing.
  const tabStops = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || !placed) return;
    if (standInsLater) placeStandIns();
    const view = map.view();
    const [x0, y0, x1, y1] = map.sight();
    const [left, top] = worldAt(view, [x0, y0]);
    const [right, bottom] = worldAt(view, [x1, y1]);
    const within = ([x, y]: XY) => x >= left && x <= right && y >= top && y <= bottom;
    const shows = ({ drawn: { kind, world, anchor }, shown }: Entry) =>
      shown === "dot" ? within(anchor) : (kind === "line" ? lineInSight(world, [left, top, right, bottom]) : areaInSight(world, [left, top, right, bottom])) > 0;
    const take = (element: HTMLElement, taken: boolean) => {
      const index = taken ? 0 : -1;
      if (element.tabIndex !== index) element.tabIndex = index;
    };
    for (const entry of entries.values()) if (entry.standIn) take(entry.standIn, shows(entry));
    for (const { marker } of markers.values()) take(marker.element, within(worldOf(marker.at())));
  };
  window.addEventListener("keydown", tabStops, true);
  const placeHint = () => {
    const id = highlightedId ?? focusedId;
    const entry = id ? entries.get(id) : undefined;
    if (!id || !entry || (id === selectedId && id !== focusedId)) {
      hintTip.hide();
      describe(null);
      return;
    }
    const { project, kind, anchor } = entry.drawn;
    const marker = groupOf.get(id);
    const line = kind === "line";
    const dot = entry.dotState.tier !== Tier.Hidden;
    const point = Boolean(marker) || dot;
    const area = !point && !line;
    const view = map.view();
    const inSight = map.sight();
    const pixels = point ? [] : projectPoints(project).map((at) => screenOf(view, worldOf(at)));
    const groupAt = marker && marker.marker.at();
    const markerAt: XY | null = groupAt ? screenOf(view, worldOf(groupAt)) : null;
    const shown = point
      ? (() => {
          const [x, y] = markerAt ?? screenOf(view, anchor);
          return x >= inSight[0] && x <= inSight[2] && y >= inSight[1] && y <= inSight[3];
        })()
      : line
        ? lineInSight(pixels, inSight) > 0.5
        : areaInSight(pixels, inSight) > 0.5;
    if (!shown) {
      hintTip.hide();
      describe(null);
      return;
    }
    let at: Point;
    if (groupAt) at = groupAt;
    else if (area) {
      // An area's top, within the part of it in sight.
      const clamped = pixels.map(([x, y]): XY => [
        Math.min(Math.max(x, inSight[0]), inSight[2]),
        Math.min(Math.max(y, inSight[1]), inSight[3]),
      ]);
      const xs = clamped.map(([x]) => x);
      const top = Math.min(...clamped.map(([, y]) => y));
      at = pointOf(worldAt(view, [(Math.min(...xs) + Math.max(...xs)) / 2, top]));
    } else at = entry.drawn.dot;
    // Clear of the marker or line the tooltip points at.
    const lift = marker
      ? pillHeight / 2
      : dot
        ? dotRadius(true) + 1
        : line
          ? bandWeight(project, true) / 2
          : 2;
    hintTip.show(id, () => projectTooltip(project), at, { offset: -(lift + 4) });
    describe(id === focusedId ? entry.standIn : null);
  };
  /** Draws the projects afresh as their state changed. */
  const restyle = (...ids: (string | null)[]) => {
    for (const id of ids) style(id);
    placeHint();
  };
  const regroup = () => {
    cluster();
    placeHint();
    groupAhead();
  };
  // Regrouped as the zoom crosses a step; the stand-ins follow every move.
  const settled = () => {
    if (stepAt() !== groupedAt) cluster();
    else placeStandIns();
    placeHint();
    groupAhead();
  };
  // In a task of its own once the map comes to rest, not in the frame it
  // does: there, on a phone, it held that frame back by 40–90 ms, the
  // groups and markers left where they were a frame before.
  let settling = 0;
  const settleSoon = () => {
    window.clearTimeout(settling);
    settling = window.setTimeout(() => {
      settling = 0;
      if (map.alive()) settled();
    });
  };
  map.on("moveend", settleSoon);
  /** Grouped as the map zooms, halfway from one step to the next; a little past it, so a hand held still there doesn't flicker. */
  const zooming = () => {
    if (groupedAt === null || !placed) return;
    const zoom = map.zoom();
    if (Math.abs(zoom - groupedAt) <= step() * 0.6) return;
    const next = Math.max(map.limits().min, Math.round(zoom / step()) * step());
    // Past where any group is, dots and shapes wait for rest as before.
    if (next === groupedAt || (next >= clusterZoom && groupedAt >= clusterZoom)) return;
    regrouping = true;
    cluster(next, true);
    regrouping = false;
  };
  map.on("zoom", zooming);

  return {
    pointer: {
      at: (at) => hitAt(worldAt(map.view(), at), map.zoom(), candidates(), reach),
      hover: hoverOn,
      press: ({ drawn, part }) => {
        if (part === "dot") options.onSelect(drawn.project.id);
        else open(entryOf(drawn));
      },
    },
    settling: () => settling !== 0,
    standInOf({ drawn }) {
      const entry = entryOf(drawn);
      // Pressed before the map came to rest.
      if (!entry.standIn) placeStandIns();
      return entry.standIn;
    },
    // Projects that stay keep their stand-ins; changed ones are drawn afresh.
    setProjects(projects) {
      const wanted = new Map(projects.map((project) => [project.id, project]));
      let changed = false;
      for (const [id, entry] of entries)
        if (wanted.get(id) !== entry.drawn.project) {
          remove(entry);
          entries.delete(id);
          changed = true;
        }
      const kept = entries.size;
      const list = [...wanted.values()].map((project) => entries.get(project.id) ?? add(project));
      changed ||= list.length > kept;
      // Grouping follows the order the projects come in; stacking goes by
      // kind and status (in the layers).
      const before = [...entries.keys()].join();
      entries.clear();
      list.forEach((entry, index) => {
        entry.order = index;
        entries.set(entry.drawn.project.id, entry);
      });
      if (!changed && before === [...entries.keys()].join()) return;
      atRest.clear();
      groupAfresh();
      sink.setDrawn(stackedOf(list));
      // As the map comes up, the projects are grouped in a task after this
      // one, while MapLibre's worker cuts their tiles: two shorter tasks
      // rather than one long one, and nothing drawn any later. After that,
      // at once, so the groups never lag the projects drawn.
      if (placed) regroup();
      else firstGrouping ||= window.setTimeout(regroup);
    },
    select(id, ids) {
      const before = new Set([selectedId, ...group]);
      const now = new Set([id, ...ids]);
      const alike = id === selectedId && now.size === before.size && [...now].every((one) => before.has(one));
      selectedId = id;
      group = ids;
      if (alike) return;
      groupAfresh();
      // The open project leaves its group, and a closed one may rejoin it.
      cluster();
      restyle(...new Set([...before, ...now]));
    },
    highlight(id) {
      const previous = highlightedId;
      highlightedId = id;
      if (previous !== id) restyle(previous, id);
    },
    layOut(ids) {
      const previous = laidOut;
      laidOut = ids;
      for (const id of new Set([...previous.keys(), ...ids.keys()])) if (previous.get(id) !== ids.get(id)) style(id);
    },
    absorb(ids) {
      const previous = absorbed;
      absorbed = ids;
      for (const id of new Set([...previous, ...ids])) if (previous.has(id) !== ids.has(id)) style(id);
    },
    // After a style that came back new, every feature's state again.
    restate() {
      for (const entry of entries.values()) {
        setShape(entry, entry.shape, true);
        setDot(entry, entry.dotState, true);
      }
    },
    destroy() {
      cancelAnimationFrame(appearFrame);
      window.clearTimeout(firstGrouping);
      dropLater();
      modality.disconnect();
      window.removeEventListener("keydown", tabStops, true);
      map.off("moveend", settleSoon);
      map.off("zoom", zooming);
      if (ahead) cancelIdleCallback(ahead);
      hoverTip.remove();
      hintTip.remove();
      groupOf.clear();
      markers.destroy();
      window.clearTimeout(settling);
      standInsLayer.remove();
      if (sink.alive()) {
        for (const entry of entries.values()) remove(entry);
        sink.setDrawn([]);
      }
      entries.clear();
    },
  };
}
