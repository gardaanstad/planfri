/**
 * The projects on the map, once its style is in: what's drawn for each and
 * in what state (feature state on the layers of map-projects.ts), the
 * groups' markers (map-groups.ts), their stand-ins for the keyboard, the
 * tooltips, and what answers the pointer over them. Plain TypeScript: the
 * map component makes one per style and forwards its props to it.
 */
import maplibregl from "maplibre-gl";
import { categoryLabels, finishYear, type ListProject, type Point, statuses } from "../lib/data";
import { standingLabel } from "../lib/timeline";
import { projectPoints } from "../lib/project-filters";
import { isUncertain } from "../lib/time-travel";
import { extentPoints, inMapGroup, mapGroupExtent, mapGroupKind } from "../lib/places";
import { reducedMotion } from "../lib/media";
import type { ProjectMarks } from "./map-style";
import {
  appearState,
  bandWeight,
  type DotState,
  dotFeature,
  dotRadius,
  dotSource,
  type Drawn,
  drawnOf,
  emptyCollection,
  featureState,
  hitAt,
  type Hit,
  shapeFeature,
  type ShapeState,
  shapeSource,
  statusStack,
  Tier,
} from "./map-projects";
import { circleSize, clusterZoom, type Group, groupsAt, pillHeight } from "./map-groups";
import {
  areaInSight,
  type Box,
  boundsZoom,
  boxOf,
  glZoom,
  limitsOf,
  lineInSight,
  mapAlive,
  padBox,
  type Pointer,
  pointOf,
  screenOf,
  viewOf,
  worldAt,
  worldOf,
  type XY,
  zoomOf,
} from "./map-view";
import { mapTooltip } from "./map-tooltip";
import { placeOverBox, placeStandIn, standInLayer } from "./map-stand-ins";

/** Focus as a press gives it: no ring shown, nothing scrolled. */
export const quietFocus = (element: HTMLElement | null | undefined) =>
  element?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);

/** MapLibre's flyTo's own easing, gentler, for a group's zoom. */
const groupEase = (t: number) => 1 - (1 - t) ** 1.5;

const clusterLabel = (count: number, city?: string) => {
  const projects = `${count} ${count === 1 ? "prosjekt" : "prosjekter"}`;
  return city ? `${projects} ${inMapGroup(city)}` : projects;
};
/** A group's count and what to do about it, over the balloon (desktop). */
function clusterTooltip(count: number, city?: string) {
  const tooltip = document.createElement("div");
  const title = document.createElement("strong");
  title.className = "block text-ui font-semibold";
  title.textContent = clusterLabel(count, city);
  const meta = document.createElement("span");
  meta.className = "mt-0.5 block text-xs text-muted";
  meta.textContent = "Zoom inn for å se dem";
  tooltip.append(title, meta);
  return tooltip;
}
function projectTooltip(project: ListProject) {
  const tooltip = document.createElement("div");
  const title = document.createElement("strong");
  title.className = "block text-ui font-semibold";
  title.textContent = project.title;
  const meta = document.createElement("span");
  meta.className = "mt-0.5 block text-xs text-muted";
  meta.textContent = [
    categoryLabels(project.categories).join(", "),
    standingLabel(project) + (isUncertain(project) ? " (usikkert)" : ""),
    finishYear(project),
  ]
    .filter(Boolean)
    .join(" · ");
  tooltip.append(title, meta);
  return tooltip;
}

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

/** A group's marker, and what it was made for. */
type GroupMarker = {
  marker: maplibregl.Marker;
  /** The place it's named after, if a pill. */
  city: string | undefined;
  /** The places' names the pill stands for, kept off the base map. */
  hides: string[];
  /** A circle's width and height; a pill's is read off the page. */
  size: number | null;
  /** A pill's box as the page last laid it out, once it has. */
  box: { width: number; height: number } | null;
};

export type ProjectData = { shapes: GeoJSON.FeatureCollection; dots: GeoJSON.FeatureCollection };

export type ProjectLayer = {
  /** What's under the pointer, and what a press or hover on one does. */
  pointer: Pointer<Hit>;
  /** The stand-in a hit project takes focus on, as a focusable shape would. */
  standInOf: (hit: Hit) => HTMLButtonElement | null;
  /** The projects to draw, in the order they group in. */
  setProjects: (projects: ListProject[]) => void;
  /** The open project. */
  select: (id: string | null) => void;
  /** Drawn selected along with the open project: an open programme's sections. */
  selectGroup: (ids: ReadonlySet<string>) => void;
  /** Drawn as the selected one, e.g. while its list card is hovered. */
  highlight: (id: string | null) => void;
  /** Feature state set afresh, after a style that came back new. */
  restate: () => void;
  /** The sources' data as last given to the map, for a style set afresh to carry. */
  readonly data: ProjectData;
  destroy: () => void;
};

export const emptyProjectData = (): ProjectData => ({ shapes: emptyCollection(), dots: emptyCollection() });

/** The sources' data for projects as drawn, in the order they stack within their tiers. */
function dataOf(list: (Drawn & { order: number })[]): ProjectData {
  const stacked = [...list].sort(
    (a, b) => statusStack[a.project.status] - statusStack[b.project.status] || a.order - b.order,
  );
  return {
    shapes: { type: "FeatureCollection", features: stacked.flatMap((entry) => shapeFeature(entry) ?? []) },
    dots: { type: "FeatureCollection", features: stacked.map(dotFeature) },
  };
}

export function createProjectLayer(
  map: maplibregl.Map,
  options: {
    selected: string | null;
    group: ReadonlySet<string>;
    highlighted: string | null;
    onSelect: (id: string) => void;
    /** Pixels along the left and the bottom that lie under something over the map. */
    leftInset: () => number;
    bottomInset: () => number;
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
  // The alignment or dot under the pointer, drawn as its card's hover draws it.
  let pointedId: string | null = null;
  let data = emptyProjectData();

  const standIns = standInLayer(map, { hook: true });
  // Lines and districts take the pointer within this of their line: a
  // finger lands within 24px of the line either side.
  const reach = window.matchMedia("(pointer: coarse)").matches ? 24 : 9;
  const hoverTip = mapTooltip(map, { className: "project-tooltip", opacity: 0.9 });
  // A hovered card's project, or one focused from the keyboard.
  const hintTip = mapTooltip(map, { className: "project-tooltip", opacity: 0.9 });
  const groupTip = mapTooltip(map, { className: "project-tooltip", opacity: 0.9 });
  let focusedId: string | null = null;
  let order = 0;

  const sameShape = (a: ShapeState, b: ShapeState) =>
    a.tier === b.tier &&
    a.selected === b.selected &&
    a.lit === b.lit &&
    a.emphasized === b.emphasized &&
    a.hovered === b.hovered &&
    a.focused === b.focused;
  const sameDot = (a: DotState, b: DotState) =>
    a.tier === b.tier && a.selected === b.selected && a.lit === b.lit && a.grown === b.grown && a.focused === b.focused;
  const setShape = (entry: Entry, next: ShapeState, force = false) => {
    if ((!force && sameShape(entry.shape, next)) || !mapAlive(map)) return;
    entry.shape = next;
    if (entry.kind) map.setFeatureState({ source: shapeSource, id: entry.project.id }, featureState(next));
  };
  // Dots fade in as they appear, as shapes collapse into them on zooming
  // out: each a little later in its fade, frame by frame.
  const appearing = new Map<string, number>();
  let appearFrame = 0;
  const fadeIn = () => {
    appearFrame = 0;
    if (!mapAlive(map)) return;
    const now = performance.now();
    for (const [id, start] of appearing) {
      const t = Math.min(1, (now - start) / 160);
      if (t >= 1) appearing.delete(id);
      map.setFeatureState({ source: dotSource, id }, appearState(1 - (1 - t) ** 2));
    }
    if (appearing.size) appearFrame = requestAnimationFrame(fadeIn);
  };
  // Whether the projects have been placed once: the dots placed first, as
  // the map comes up, show at once rather than fading in.
  let placed = false;
  const setDot = (entry: Entry, next: DotState, force = false) => {
    if ((!force && sameDot(entry.dotState, next)) || !mapAlive(map)) return;
    const appears = entry.dotState.tier === Tier.Hidden && next.tier !== Tier.Hidden;
    entry.dotState = next;
    const state = featureState(next);
    if (appears && placed && !force && !reducedMotion()) {
      appearing.set(entry.project.id, performance.now());
      Object.assign(state, appearState(0));
      appearFrame ||= requestAnimationFrame(fadeIn);
    }
    map.setFeatureState({ source: dotSource, id: entry.project.id }, state);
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
  const select = (entry: Entry, part: Hit["part"]) => {
    // Focus comes back here when the project closes; a pointer shows no ring.
    const button = part === "dot" ? entry.dotButton : entry.shapeButton;
    quietFocus(button);
    options.onSelect(entry.project.id);
  };
  const label = (project: ListProject) => `${project.title}, ${statuses[project.status].label}`;
  const standIn = (entry: Entry, part: "dot" | "shape") => {
    const button = document.createElement("button");
    button.type = "button";
    button.hidden = part === "shape";
    button.setAttribute("aria-label", label(entry.project));
    button.setAttribute(part === "dot" ? "data-project-dot" : "data-project-id", entry.project.id);
    if (entry.project.status === "proposed") button.classList.add("is-proposed");
    // Pressed as a button, it takes focus as the shape would, so focus
    // comes back to it once the project closes.
    button.addEventListener("click", () => {
      quietFocus(button);
      options.onSelect(entry.project.id);
    });
    // The keyboard's focus rings the shape or dot and names it, as a
    // pointer over it would; a press's focus shows neither.
    button.addEventListener("focus", ringFocus);
    button.addEventListener("blur", ringFocus);
    standIns.append(button);
    return button;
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
      owner && !document.documentElement.hasAttribute("data-pointer") && active!.matches(":focus-visible")
        ? owner
        : null;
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
      shape: { tier: Tier.Hidden, selected: false, lit: false, emphasized: false, hovered: false, focused: false },
      dotState: { tier: Tier.Hidden, selected: false, lit: false, grown: false, focused: false },
    };
    if (entry.kind) entry.shapeButton = standIn(entry, "shape");
    return entry;
  };
  const remove = (entry: Entry) => {
    if (pointedId === entry.project.id) pointedId = null;
    if (hovered?.drawn === entry) hovered = null;
    entry.shapeButton?.remove();
    entry.dotButton?.remove();
    appearing.delete(entry.project.id);
    if (entry.kind) map.removeFeatureState({ source: shapeSource, id: entry.project.id });
    map.removeFeatureState({ source: dotSource, id: entry.project.id });
  };

  /** Where each shown shape and dot lies, for its stand-in. */
  const layout = () => {
    const view = viewOf(map);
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
    for (const entry of drawn.values())
      yield { drawn: entry, shape: entry.shape.tier, dot: entry.dotState.tier, grown: entry.dotState.grown, order: entry.order };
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
    else {
      const lngLat = map.unproject(at);
      hoverTip.show(entry.project.id, () => projectTooltip(entry.project), [lngLat.lat, lngLat.lng]);
    }
  };

  // Group markers by their members; an unchanged group keeps its marker.
  const groupMarkers = new Map<string, GroupMarker>();
  // The group each grouped project is drawn in, as of the last grouping.
  const groupOf = new Map<string, GroupMarker>();
  // The zoom step last grouped at.
  let groupedAt: number | null = null;
  const step = () => map.getZoomSnap() || 1;
  const stepAt = () => Math.floor(zoomOf(map) / step() + 1e-6) * step();
  // The first grouping, waiting for a task of its own (see setProjects).
  let firstGrouping = 0;
  /** The groups on a zoom step, as the map would draw them there. */
  const groupsOn = (zoom: number): Group[] => {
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
    let lostFocus: string[] | null = null;
    for (const { members, at, city, hides } of groupsOn(zoom)) {
      const list = members.map((entry) => entry.project);
      const key = list
        .map((project) => project.id)
        .sort()
        .join(" ");
      kept.add(key);
      for (const project of list) grouped.add(project.id);
      let marker = groupMarkers.get(key);
      // A group gaining or losing its city's name is drawn afresh.
      if (marker && marker.city !== city) {
        if (marker.marker.getElement().contains(document.activeElement)) lostFocus = list.map((project) => project.id);
        dropMarker(marker);
        marker = undefined;
      }
      const where = pointOf(at);
      if (!marker) {
        marker = groupMarker(list, city, key);
        groupMarkers.set(key, marker);
      }
      for (const project of list) groupOf.set(project.id, marker);
      const now = marker.marker.getLngLat();
      if (now.lat !== where[0] || now.lng !== where[1]) marker.marker.setLngLat([where[1], where[0]]);
      marker.hides = hides ?? [];
      marker.marker
        .getElement()
        .classList.toggle(
          "is-highlighted",
          list.some((project) => project.id === highlightedId),
        );
    }
    for (const [key, marker] of groupMarkers)
      if (!kept.has(key)) {
        if (groupTip.key === key) groupTip.hide();
        if (marker.marker.getElement().contains(document.activeElement)) lostFocus = key.split(" ");
        dropMarker(marker);
        groupMarkers.delete(key);
      }
    for (const entry of drawn.values()) {
      const ungrouped = !grouped.has(entry.project.id);
      const small = zoom < entry.dotZoom;
      // A project shows as its shape or its dot, never both.
      const shapeShown = ungrouped && !small && entry.kind !== null;
      const dotShown = ungrouped && small;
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
    if (lostFocus) {
      const shown = (button: HTMLButtonElement | null | undefined) => (button && !button.hidden ? button : null);
      const next =
        lostFocus
          .map(
            (id) =>
              groupOf.get(id)?.marker.getElement() ?? shown(drawn.get(id)?.dotButton) ?? shown(drawn.get(id)?.shapeButton),
          )
          .find(Boolean) ?? map.getCanvas();
      next.focus({ preventScroll: true });
    }
    placed = true;
    // New pills' marks wait for the page to lay them out (see pillSizes).
    if (![...groupMarkers.values()].some((group) => group.city && !group.box)) options.onMarks(marks());
    layout();
  };
  /** The dots and groups as placed, for the base map's labels to keep clear of. */
  const marks = (): ProjectMarks => {
    const mark = ([lat, lng]: Point, size: number): ProjectMarks["features"][number] => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lng, lat] },
      properties: { size },
    });
    // A pill, wider than tall, is marked by a row of squares its height.
    const pillMarks = ({ marker, box }: GroupMarker) => {
      if (!box?.height) return [];
      const lngLat = marker.getLngLat();
      const at = map.project(lngLat);
      const steps = Math.max(1, Math.ceil(box.width / box.height));
      const span = box.width - box.height;
      return Array.from({ length: steps }, (_, index) => {
        const spot = map.unproject([at.x + (steps > 1 ? -span / 2 + (span * index) / (steps - 1) : 0), at.y]);
        return mark([spot.lat, spot.lng], box.height);
      });
    };
    const cities: string[] = [];
    return {
      type: "FeatureCollection",
      cities,
      features: [
        ...[...groupMarkers.values()].flatMap((group) => {
          const { marker, city, hides, size } = group;
          if (!city) {
            const lngLat = marker.getLngLat();
            return [mark([lngLat.lat, lngLat.lng], size ?? 0)];
          }
          cities.push(...hides);
          return pillMarks(group);
        }),
        ...[...drawn.values()]
          .filter((entry) => entry.dotState.tier !== Tier.Hidden)
          .map((entry) => mark(entry.dot, dotRadius(entry.dotState.grown) * 2 + 2)),
      ],
    };
  };
  // Pills' sizes, as the page lays them out: measuring them as they're
  // made would have the page laid out there and then, in the middle of
  // the map's work, and again once it's done. Their marks follow.
  const pillOf = new WeakMap<Element, GroupMarker>();
  const pillSizes = new ResizeObserver((records) => {
    let changed = false;
    for (const { target, borderBoxSize } of records) {
      const group = pillOf.get(target);
      const size = borderBoxSize[0];
      if (!group || !size) continue;
      const box = { width: size.inlineSize, height: size.blockSize };
      if (group.box && group.box.width === box.width && group.box.height === box.height) continue;
      group.box = box;
      changed = true;
    }
    if (changed && mapAlive(map)) options.onMarks(marks());
  });
  const dropMarker = ({ marker }: GroupMarker) => {
    const inner = marker.getElement().firstElementChild;
    if (inner) pillSizes.unobserve(inner);
    marker.remove();
  };
  /** A group's marker: a count in a circle, or a place's name and count in a pill. */
  const groupMarker = (list: ListProject[], city: string | undefined, key: string): GroupMarker => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = city ? "project-cluster is-named" : "project-cluster";
    const inner = document.createElement("span");
    let size: number | null = null;
    if (city) {
      const name = document.createElement("b");
      name.textContent = city;
      const badge = document.createElement("i");
      badge.textContent = String(list.length);
      inner.append(name, badge);
    } else {
      size = circleSize(list.length);
      button.style.width = button.style.height = `${size}px`;
      inner.textContent = String(list.length);
    }
    button.append(inner);
    button.setAttribute("aria-label", clusterLabel(list.length, city));
    button.setAttribute("data-cluster", key);
    if (city) button.setAttribute("data-city", city);
    const marker = new maplibregl.Marker({ element: button, anchor: "center" });
    // Over the groups north of it, as markers stack.
    const lat = list.reduce((sum, project) => sum + project.center[0], 0) / list.length;
    button.style.zIndex = String(Math.round((90 - lat) * 100));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      zoomToGroup(list, city);
    });
    // A pill is centred on its point; the tooltip clears its top.
    const showTip = () =>
      groupTip.show(key, () => clusterTooltip(list.length, city), [marker.getLngLat().lat, marker.getLngLat().lng], {
        offset: city ? -18 : -4,
      });
    const hideTip = () => {
      if (groupTip.key === key) groupTip.hide();
    };
    button.addEventListener("mouseenter", showTip);
    button.addEventListener("mouseleave", hideTip);
    button.addEventListener("focus", () => {
      if (button.matches(":focus-visible")) showTip();
    });
    button.addEventListener("blur", hideTip);
    // Placed before it's added, so it never shows at the corner.
    const where = list.length ? list[0].center : ([0, 0] as Point);
    marker.setLngLat([where[1], where[0]]).addTo(map);
    const group: GroupMarker = { marker, city, hides: [], size, box: null };
    if (city) {
      pillOf.set(inner, group);
      pillSizes.observe(inner);
    }
    return group;
  };
  /** Whether a project is drawn over the rest: open, or hovered unless a proposal. */
  const isUp = (id: string, project: ListProject) =>
    isSelected(id) || (project.status !== "proposed" && (id === highlightedId || id === pointedId));
  /** Sets a project's feature state for whether it shows, and how. */
  const drawAs = (
    entry: Entry,
    shapeShown = entry.shape.tier !== Tier.Hidden,
    dotShown = entry.dotState.tier !== Tier.Hidden,
  ) => {
    const id = entry.project.id;
    const selected = isSelected(id);
    const emphasized = selected || id === highlightedId || id === pointedId;
    const up = isUp(id, entry.project);
    const focused = id === focusedId;
    // Hovered, an alignment or dot brightens too; open, it keeps its colour.
    const lit = emphasized && !selected;
    setShape(entry, {
      tier: !shapeShown ? Tier.Hidden : up ? Tier.Top : emphasized ? Tier.Raised : Tier.Base,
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
    const points = list.flatMap(projectPoints);
    // A city's pill (or its area's) frames the city, with its projects in
    // view; a county's or a part of the country's frames its projects, not
    // the mountains and forests around them.
    const kind = city ? mapGroupKind(city) : undefined;
    const extent = city && (kind === "city" || kind === "area") ? mapGroupExtent(city) : undefined;
    if (extent) points.push(...extentPoints(extent));
    const box = boxOf(points);
    const topLeft: XY = [48 + options.leftInset(), 48];
    const bottomRight: XY = [48, 48 + options.bottomInset()];
    const limits = limitsOf(map);
    const snap = step();
    const now = zoomOf(map);
    const view = viewOf(map);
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
    if (reducedMotion()) map.jumpTo({ center: [center[1], center[0]], zoom: glZoom(zoom) });
    else
      map.flyTo({
        center: [center[1], center[0]],
        zoom: glZoom(zoom),
        // Longer the further in, and never long.
        duration: Math.min(700, 340 + 60 * (zoom - now)),
        curve: 1.42,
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
    marker?.marker
      .getElement()
      .classList.toggle("is-highlighted", groupOf.get(highlightedId ?? "") === marker);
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
    const view = viewOf(map);
    const inSight: Box = [
      Math.min(options.leftInset(), view.width),
      0,
      view.width,
      Math.max(0, view.height - options.bottomInset()),
    ];
    const pixels = point ? [] : projectPoints(project).map((at) => screenOf(view, worldOf(at)));
    const groupAt = marker && marker.marker.getLngLat();
    const markerAt: XY | null = groupAt ? screenOf(view, worldOf([groupAt.lat, groupAt.lng])) : null;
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
    if (groupAt) at = [groupAt.lat, groupAt.lng];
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
  };
  map.on("moveend", settled);

  return {
    pointer: {
      at: (at) => hitAt(worldAt(viewOf(map), at), zoomOf(map), candidates(), reach),
      hover: hoverOn,
      press: (hit) => {
        const entry = hit.drawn as Entry;
        if (hit.part === "dot") options.onSelect(entry.project.id);
        else select(entry, hit.part);
      },
    },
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
      data = dataOf(list);
      map.getSource<maplibregl.GeoJSONSource>(shapeSource)?.setData(data.shapes);
      map.getSource<maplibregl.GeoJSONSource>(dotSource)?.setData(data.dots);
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
      // The open project leaves its group, and a closed one may rejoin it.
      cluster();
      restyle(previous, id);
    },
    selectGroup(ids) {
      const previous = group;
      group = ids;
      if (!previous.size && !ids.size) return;
      cluster();
      restyle(...previous, ...ids);
    },
    highlight(id) {
      const previous = highlightedId;
      highlightedId = id;
      if (previous !== id) restyle(previous, id);
    },
    // After a style that came back new, every feature's state again.
    restate() {
      for (const entry of drawn.values()) {
        setShape(entry, entry.shape, true);
        setDot(entry, entry.dotState, true);
      }
    },
    get data() {
      return data;
    },
    destroy() {
      cancelAnimationFrame(appearFrame);
      window.clearTimeout(firstGrouping);
      modality.disconnect();
      pillSizes.disconnect();
      map.off("moveend", settled);
      hoverTip.remove();
      hintTip.remove();
      groupTip.remove();
      groupOf.clear();
      for (const { marker } of groupMarkers.values()) marker.remove();
      standIns.remove();
      data = emptyProjectData();
      if (mapAlive(map)) {
        for (const entry of drawn.values()) remove(entry);
        map.getSource<maplibregl.GeoJSONSource>(shapeSource)?.setData(data.shapes);
        map.getSource<maplibregl.GeoJSONSource>(dotSource)?.setData(data.dots);
      }
      drawn.clear();
    },
  };
}
