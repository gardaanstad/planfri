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
import { clusterZoom, type Group, groupsAt, pillHeight } from "./map-groups";
import {
  areaInSight,
  boundsZoom,
  boxOf,
  lineInSight,
  padBox,
  type Pointer,
  pointOf,
  screenOf,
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

/** A project as drawn, with what's on screen for it and the state it's drawn in. */
type Entry = Drawn & {
  /** Its place in the order the projects came in. */
  order: number;
  /**
   * Focusable stand-ins over the shape and the dot, for the keyboard and
   * assistive technology: the shape's kept while the project is drawn, the
   * dot's only while the dot shows.
   */
  shapeButton: HTMLButtonElement | null;
  dotButton: HTMLButtonElement | null;
  shape: ShapeState;
  dotState: DotState;
};

const same = <State extends object>(a: State, b: State) => (Object.keys(a) as (keyof State)[]).every((key) => a[key] === b[key]);

/**
 * What draws the projects: the projects drawn, stacked in the order they
 * draw within their tiers (by status, then as they came), and each one's
 * state as it changes.
 */
export type ProjectSink = {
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
  /** The open project. */
  select: (id: string | null) => void;
  /** Drawn selected along with the open project: an open programme's sections. */
  selectGroup: (ids: ReadonlySet<string>) => void;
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
   * Finished railways whose track the map's network draws and outlines (gl-transit-layer.tsx):
   * they have no line of their own but while one's open, hovered or focused,
   * and leave the pointer to the network, which says who made it.
   */
  absorb: (ids: ReadonlySet<string>) => void;
  /** Feature state set afresh, after a style that came back new. */
  restate: () => void;
  destroy: () => void;
};

/** Projects as drawn, in the order they stack within their tiers: by status, then as they came. */
const stackedOf = (list: (Drawn & { order: number })[]) =>
  [...list].sort((a, b) => statusStack[a.project.status] - statusStack[b.project.status] || a.order - b.order);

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
  // Each project as drawn, in the order they came in, kept while the
  // project is unchanged so filtering touches only those that come and go.
  const drawn = new Map<string, Entry>();
  let selectedId = options.selected;
  let group: ReadonlySet<string> = options.group;
  let highlightedId = options.highlighted;
  let laidOut: LaidOut = options.laidOut;
  let absorbed: ReadonlySet<string> = options.absorbed;
  /** A line the network has, with none of its own for now. */
  const inNetwork = (id: string) => {
    const { project, toCome } = drawn.get(id) ?? {};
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
    if (entry.kind) sink.shape(entry.project.id, next);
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
  const setDot = (entry: Entry, next: DotState, force = false) => {
    if ((!force && same(entry.dotState, next)) || !sink.alive()) return;
    const appears = entry.dotState.tier === Tier.Hidden && next.tier !== Tier.Hidden;
    entry.dotState = next;
    sink.dot(entry.project.id, next);
    if (appears && placed && !force && !reducedMotion()) {
      appearing.set(entry.project.id, performance.now());
      sink.appear(entry.project.id, 0);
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
  const open = ({ project }: Entry, button: HTMLButtonElement | null) => {
    quietFocus(button);
    options.onSelect(project.id);
  };
  const standIn = (entry: Entry, part: "dot" | "shape", before: Element | null = null) => {
    const { id, title, status } = entry.project;
    const button = element("button", status === "proposed" ? "is-proposed" : "");
    button.type = "button";
    button.hidden = part === "shape";
    button.setAttribute("aria-label", `${title}, ${statuses[status].label}`);
    button.setAttribute(part === "dot" ? "data-project-dot" : "data-project-id", id);
    // Pressed as a button, it takes focus as the shape would.
    button.addEventListener("click", () => open(entry, button));
    // The keyboard's focus rings the shape or dot and names it, as a
    // pointer over it would; a press's focus shows neither.
    button.addEventListener("focus", ringFocus);
    button.addEventListener("blur", ringFocus);
    standIns.insertBefore(button, before);
    return button;
  };
  /**
   * The shapes' stand-ins not made yet, once the map is up and the page
   * idle, in the projects' order: zoomed out, hardly a shape shows, and
   * some hundreds of hidden buttons held the map's first view back.
   */
  let standInsLater = 0;
  const idle = typeof requestIdleCallback === "function";
  const makeStandIns = (deadline?: IdleDeadline) => {
    standInsLater = 0;
    if (!map.alive()) return;
    let next: Element | null = null;
    for (const entry of [...drawn.values()].reverse()) {
      if (entry.kind && !entry.shapeButton) {
        if (deadline && deadline.timeRemaining() < 1) return laterStandIns();
        entry.shapeButton = standIn(entry, "shape", next);
        entry.shapeButton.classList.toggle("is-selected", isSelected(entry.project.id));
      }
      next = entry.shapeButton ?? next;
    }
  };
  const laterStandIns = () => {
    standInsLater ||= idle ? requestIdleCallback(makeStandIns) : window.setTimeout(makeStandIns, 500);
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
    const entry: Entry = {
      ...drawnOf(project),
      order: order++,
      shapeButton: null,
      dotButton: null,
      shape: hiddenShape,
      dotState: hiddenDot,
    };
    if (entry.kind && placed) entry.shapeButton = standIn(entry, "shape");
    return entry;
  };
  const remove = (entry: Entry) => {
    if (pointedId === entry.project.id) pointedId = null;
    if (hovered?.drawn === entry) hovered = null;
    entry.shapeButton?.remove();
    entry.dotButton?.remove();
    appearing.delete(entry.project.id);
    sink.forget(entry.project.id);
  };

  /** Where each shown shape and dot lies, for its stand-in. */
  const layout = () => {
    const view = pane.viewFor(map.view());
    for (const entry of drawn.values()) {
      if (entry.shapeButton && !entry.shapeButton.hidden && entry.box) placeOverBox(view, entry.shapeButton, entry.box);
      if (entry.dotButton) {
        const [x, y] = screenOf(view, entry.anchor);
        const r = dotRadius(entry.dotState.grown);
        placeStandIn(entry.dotButton, x - r, y - r, r * 2, r * 2);
      }
    }
  };

  // What's under the pointer: a project's dot, its shape, or a district's
  // inside, among those shown.
  const candidates = function* () {
    for (const entry of drawn.values()) {
      const half = laidOut.get(entry.project.id);
      yield { drawn: entry, shape: entry.shape.tier || (showsShape(entry) && !inNetwork(entry.project.id) ? Tier.Base : Tier.Hidden), dot: entry.dotState.tier, grown: entry.dotState.grown, order: entry.order, half: typeof half === "number" ? half : 0 };
    }
  };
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
      const entry = previous.drawn as Entry;
      setShape(entry, { ...entry.shape, hovered: false });
      if (previous.part === "dot" || entry.kind === "line") unpoint(entry.project.id);
    }
    if (!hit || !at) {
      hoverTip.hide();
      return;
    }
    const entry = hit.drawn as Entry;
    if (!same) {
      if (hit.part !== "dot") setShape(entry, { ...entry.shape, hovered: true });
      // An alignment comes out as when open, the rest left as they are.
      if (hit.part === "dot" || entry.kind === "line") point(entry.project.id);
    }
    // Sticky: it follows the pointer, rather than pinning to the middle.
    if (entry === dismissed) hoverTip.hide();
    else hoverTip.show(entry.project.id, () => projectTooltip(entry.project), map.unproject(at));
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
   * while the map rests, so crossing one is no wait.
   */
  const groupings = new Map<number, Group[]>();
  const groupsOn = (zoom: number): Group[] => {
    let groups = groupings.get(zoom);
    if (!groups) groupings.set(zoom, (groups = groupsFor(zoom)));
    return groups;
  };
  const groupAhead = () => {
    if (typeof requestIdleCallback !== "function") return;
    for (const next of [stepAt() - step(), stepAt() + step()])
      if (!groupings.has(next))
        requestIdleCallback(() => {
          if (map.alive()) groupsOn(next);
        });
  };
  /** The groups on a zoom step, as the map would draw them there. */
  const groupsFor = (zoom: number): Group[] => {
    if (zoom >= clusterZoom) return [];
    // The open project's shape stays clear: a group that would sit on it
    // shows its projects one by one instead.
    const open = selectedId ? drawn.get(selectedId) : undefined;
    const keepClear = open && open.project.geometry.length > 1 ? padBox(boxOf(open.project.geometry), 0.15) : null;
    return groupsAt(zoom, {
      drawn: drawn.values(),
      apart: (entry) => isSelected(entry.project.id),
      step: step(),
      keepClear,
    });
  };
  const cluster = () => {
    window.clearTimeout(firstGrouping);
    firstGrouping = 0;
    groupOf.clear();
    // Grouped on the zoom step at or below where the map is: a group
    // splits once the map is in far enough for its parts to stand apart.
    const zoom = stepAt();
    groupedAt = zoom;
    const grouped = new Set<string>();
    const kept = new Set<string>();
    // The projects of a group that had focus and went (split, or drawn
    // afresh), for focus to stay with them.
    let lostFocus: string[] = [];
    const hadFocus = ({ marker }: GroupMarker, ids: string[]) => {
      if (marker.element.contains(document.activeElement)) lostFocus = ids;
    };
    for (const { members, at, city, hides } of groupsOn(zoom)) {
      const list = members.map((entry) => entry.project);
      const ids = list.map((project) => project.id);
      const key = [...ids].sort().join(" ");
      kept.add(key);
      const group = markers.place(key, list, city, at, (lost) => hadFocus(lost, ids));
      group.hides = hides ?? [];
      group.marker.element.classList.toggle("is-highlighted", ids.includes(highlightedId ?? ""));
      for (const id of ids) {
        grouped.add(id);
        groupOf.set(id, group);
      }
    }
    for (const [key, group] of [...markers.entries()])
      if (!kept.has(key)) {
        hadFocus(group, key.split(" "));
        markers.drop(key);
      }
    for (const entry of drawn.values()) {
      const ungrouped = !grouped.has(entry.project.id);
      const small = zoom < entry.dotZoom;
      // A project shows as its shape or its dot, never both.
      const shapeShown = ungrouped && !small && entry.kind !== null;
      const dotShown = ungrouped && small;
      if (shapeShown) entry.shapeButton ??= standIn(entry, "shape");
      if (entry.shapeButton) entry.shapeButton.hidden = !shapeShown;
      if (dotShown && !entry.dotButton) entry.dotButton = standIn(entry, "dot");
      else if (!dotShown && entry.dotButton) {
        entry.dotButton.remove();
        entry.dotButton = null;
      }
      if (!shapeShown && hovered?.drawn === entry && hovered.part !== "dot") hoverOn(null, null);
      if (!dotShown && hovered?.drawn === entry && hovered.part === "dot") hoverOn(null, null);
      drawAs(entry, shapeShown, dotShown);
    }
    // Focus on a group that went moves to the first of its projects (its
    // own group now, its dot or its shape), rather than out of the map.
    if (lostFocus.length) {
      const standing = (id: string) => {
        const { dotButton, shapeButton } = drawn.get(id) ?? {};
        return groupOf.get(id)?.marker.element ?? [dotButton, shapeButton].find((button) => button && !button.hidden);
      };
      (lostFocus.map(standing).find(Boolean) ?? map.canvas).focus({ preventScroll: true });
    }
    if (!placed) laterStandIns();
    placed = true;
    // New pills' marks wait for the page to lay them out.
    if (markers.sized()) options.onMarks(marks());
    layout();
  };
  /** The dots and groups as placed, for the base map's labels to keep clear of. */
  const marks = (): ProjectMarks => ({
    type: "FeatureCollection",
    cities: [...markers.values()].flatMap((group) => (group.city ? group.hides : [])),
    features: [
      ...markers.marks(),
      ...[...drawn.values()]
        .filter((entry) => entry.dotState.tier !== Tier.Hidden)
        .map((entry) => markAt(entry.dot, dotRadius(entry.dotState.grown) * 2 + 2)),
    ],
  });
  /** Whether a project is drawn over the rest: open, or hovered unless a proposal. */
  const isUp = (id: string, project: ListProject) =>
    isSelected(id) || (project.status !== "proposed" && (id === highlightedId || id === pointedId));
  /** Whether a project shows as its shape, if only as the street laid out along it. */
  const showsShape = (entry: Entry) => Boolean(entry.shapeButton && !entry.shapeButton.hidden);
  /** Sets a project's feature state for whether it shows, and how. */
  const drawAs = (
    entry: Entry,
    shapeShown = showsShape(entry),
    dotShown = entry.dotState.tier !== Tier.Hidden,
  ) => {
    const id = entry.project.id;
    const selected = isSelected(id);
    const emphasized = selected || id === highlightedId || id === pointedId;
    const up = isUp(id, entry.project);
    const focused = id === focusedId;
    const aside = !focused && laidOut.has(id) && !(laidOut.get(id) === "beside" && emphasized);
    // Hovered, an alignment or dot brightens too; open, it keeps its colour.
    const lit = emphasized && !selected;
    setShape(entry, {
      tier: !shapeShown || aside || inNetwork(id) ? Tier.Hidden : up ? Tier.Top : emphasized ? Tier.Raised : Tier.Base,
      selected,
      lit,
      emphasized,
      hovered: entry.shape.hovered,
      focused,
    });
    // A dot under the pointer keeps its size; open or its card hovered, it grows.
    const grown = selected || id === highlightedId;
    setDot(entry, {
      tier: !dotShown ? Tier.Hidden : up ? Tier.Top : Tier.Base,
      selected,
      lit,
      grown,
      focused,
    });
    for (const button of [entry.shapeButton, entry.dotButton]) button?.classList.toggle("is-selected", selected);
  };
  /**
   * The first zoom step from `from` on where a group no longer stands as
   * it is: a pill once no pill carries its name (Oslo's area gives way to
   * Oslo, which still holds most of it), a circle once its projects part.
   * With where it last stood, if it stood on past `from`.
   */
  const opening = (list: ListProject[], city: string | undefined, from: number) => {
    const ids = new Set(list.map((project) => project.id));
    const same = (group: Group) =>
      city
        ? group.city === city
        : group.members.length === ids.size && group.members.every((entry) => ids.has(entry.project.id));
    let at: XY | null = null;
    let zoom = from;
    for (; zoom < clusterZoom; zoom += step()) {
      const standing = groupsOn(zoom).find(same);
      if (!standing) break;
      at = standing.at;
    }
    return { zoom, at };
  };
  // Zooms in, at least a level, to where the group opens: framing its
  // projects if they show there, else on the spot it stood on until then.
  // In the part of the map no sheet covers.
  const zoomToGroup = (list: ListProject[], city?: string) => {
    let points = list.flatMap(projectPoints);
    // A city's pill (or its area's) frames the city, with its projects in
    // view; a county's or a region's frames its projects in its core, not
    // the mountains and forests around them, nor the odd project far out.
    const { extent, core } = city ? mapGroupFraming(city) : {};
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
    const open = opening(list, city, from);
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
    const entry = id ? drawn.get(id) : undefined;
    if (!id || !entry) return;
    drawAs(entry);
    // Opened, the panel names it: its tooltip goes until the pointer
    // comes back to it.
    if (isSelected(id) && hovered?.drawn === entry) {
      dismissed = entry;
      hoverTip.hide();
    }
    const marker = groupOf.get(id);
    // Inside a group, the group lights up in its place.
    marker?.marker.element.classList.toggle("is-highlighted", groupOf.get(highlightedId ?? "") === marker);
    if (!marker && entry.dotButton) layout();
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
  // Tab goes only to what's in sight: the map holds every project's
  // stand-in, most of them out of view, where focus would be lost from
  // sight for hundreds of presses. Told as the key goes down, so it follows
  // the panels too, and costs a pointer nothing.
  const tabStops = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || !placed) return;
    const view = map.view();
    const [x0, y0, x1, y1] = map.sight();
    const [left, top] = worldAt(view, [x0, y0]);
    const [right, bottom] = worldAt(view, [x1, y1]);
    const within = ([x, y]: XY) => x >= left && x <= right && y >= top && y <= bottom;
    const shows = ({ kind, box, world }: Entry) => {
      if (!box || box[0] > right || box[2] < left || box[1] > bottom || box[3] < top) return false;
      return (kind === "line" ? lineInSight(world, [left, top, right, bottom]) : areaInSight(world, [left, top, right, bottom])) > 0;
    };
    const take = (element: HTMLElement | null, taken: boolean) => {
      const index = taken ? 0 : -1;
      if (element && element.tabIndex !== index) element.tabIndex = index;
    };
    for (const entry of drawn.values()) {
      if (entry.shapeButton && !entry.shapeButton.hidden) take(entry.shapeButton, shows(entry));
      take(entry.dotButton, within(entry.anchor));
    }
    for (const { marker } of markers.values()) take(marker.element, within(worldOf(marker.at())));
  };
  window.addEventListener("keydown", tabStops, true);
  const placeHint = () => {
    const id = highlightedId ?? focusedId;
    const entry = id ? drawn.get(id) : undefined;
    if (!id || !entry || (id === selectedId && id !== focusedId)) {
      hintTip.hide();
      describe(null);
      return;
    }
    const { project } = entry;
    const marker = groupOf.get(id);
    const line = entry.kind === "line";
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
          const [x, y] = markerAt ?? screenOf(view, entry.anchor);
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
    } else at = entry.dot;
    // Clear of the marker or line the tooltip points at.
    const lift = marker
      ? (marker.size ?? pillHeight) / 2
      : dot
        ? dotRadius(true) + 1
        : line
          ? bandWeight(project, true) / 2
          : 2;
    hintTip.show(id, () => projectTooltip(project), at, { offset: -(lift + 4) });
    describe(id === focusedId ? (dot ? entry.dotButton : entry.shapeButton) : null);
  };
  /** Draws the projects afresh as their state changed. */
  const restyle = (...ids: (string | null)[]) => {
    for (const id of ids) style(id);
    placeHint();
  };
  const regroup = () => {
    cluster();
    placeHint();
  };
  // Regrouped as the zoom crosses a step; the stand-ins follow every move.
  const settled = () => {
    if (stepAt() !== groupedAt) cluster();
    else layout();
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

  return {
    pointer: {
      at: (at) => hitAt(worldAt(map.view(), at), map.zoom(), candidates(), reach),
      hover: hoverOn,
      press: ({ drawn, part }) => {
        const entry = drawn as Entry;
        if (part === "dot") options.onSelect(entry.project.id);
        else open(entry, entry.shapeButton);
      },
    },
    settling: () => settling !== 0,
    standInOf: (hit) => {
      const entry = hit.drawn as Entry;
      return hit.part === "dot" ? entry.dotButton : entry.shapeButton;
    },
    // Projects that stay keep their stand-ins; changed ones are drawn afresh.
    setProjects(projects) {
      const wanted = new Map(projects.map((project) => [project.id, project]));
      let changed = false;
      for (const [id, entry] of drawn)
        if (wanted.get(id) !== entry.project) {
          remove(entry);
          drawn.delete(id);
          changed = true;
        }
      const kept = drawn.size;
      const list = [...wanted.values()].map((project) => drawn.get(project.id) ?? add(project));
      changed ||= list.length > kept;
      // Grouping follows the order the projects come in; stacking goes by
      // kind and status (in the layers).
      const before = [...drawn.keys()].join();
      drawn.clear();
      list.forEach((entry, index) => {
        entry.order = index;
        drawn.set(entry.project.id, entry);
      });
      if (!changed && before === [...drawn.keys()].join()) return;
      groupings.clear();
      sink.setDrawn(stackedOf(list));
      // As the map comes up, the projects are grouped in a task after this
      // one, while MapLibre's worker cuts their tiles: two shorter tasks
      // rather than one long one, and nothing drawn any later. After that,
      // at once, so the groups never lag the projects drawn.
      if (placed) regroup();
      else firstGrouping ||= window.setTimeout(regroup);
    },
    select(id) {
      const previous = selectedId;
      selectedId = id;
      if (previous === id) return;
      groupings.clear();
      // The open project leaves its group, and a closed one may rejoin it.
      cluster();
      restyle(previous, id);
    },
    selectGroup(ids) {
      const previous = group;
      group = ids;
      if (!previous.size && !ids.size) return;
      groupings.clear();
      cluster();
      restyle(...previous, ...ids);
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
      for (const entry of drawn.values()) {
        setShape(entry, entry.shape, true);
        setDot(entry, entry.dotState, true);
      }
    },
    destroy() {
      cancelAnimationFrame(appearFrame);
      window.clearTimeout(firstGrouping);
      if (idle) cancelIdleCallback(standInsLater);
      else window.clearTimeout(standInsLater);
      modality.disconnect();
      window.removeEventListener("keydown", tabStops, true);
      map.off("moveend", settleSoon);
      hoverTip.remove();
      hintTip.remove();
      groupOf.clear();
      markers.destroy();
      window.clearTimeout(settling);
      standInsLayer.remove();
      if (sink.alive()) {
        for (const entry of drawn.values()) remove(entry);
        sink.setDrawn([]);
      }
      drawn.clear();
    },
  };
}
